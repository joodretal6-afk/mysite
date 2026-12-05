/* hq-magic.js — live-data "magic" layer for the 3D HQ (/admin/hq).
 *
 * Classic script (no imports). On load it registers ONE module:
 *   (window.__hqMods = window.__hqMods || []).push({ name:"magic", init(ctx), tick(dt, t), dispose() })
 * The integrator must call init(window.__hqSalesCtx) once the scene is ready (window.__hq.ready),
 * then tick(dt, t) every frame (dt seconds, clamped; t = elapsed seconds), and dispose() on exit.
 *
 * ctx helpers used: THREE, scene, camera (required); canvasTex (optional), SND (optional, {chime,fanfare}),
 *   toast (optional), esc (optional). Also reads window.__hq.roomsInfo() and window.__hq.settings().quality.
 *
 * Server feed (polled every 5s, all fields optional):
 *   GET /admin/f-api/hq/magic/feed ->
 *   { events:[{type,at,entity_id,page_id,data}],        // order.created, order.status {data.status: delivered|cancelled}
 *     kpi:{ <deptId>:{label,value,unit,trend} },       // trend: number (+/-) or "up"/"down"
 *     today:{orders,sales,target}, health:'good'|'warn'|'bad',
 *     fame:{ record_sales | best_day_sales, is_record } }
 *
 * Effects: (1) order light-trails Sales→Warehouse→Shipping→Accounting doors (pooled Points, additive glow+trail),
 * delivered = green burst, cancelled = red fade; (2) hologram KPI board above each dept door (redrawn only on change,
 * pulses); (3) confetti + chime when today's sales cross target / new record; (4) mood lighting by Amman time + health.
 * Quality: low = fewer orbs/trail/particles. No per-frame allocations; everything disposed in dispose().
 */
(function () {
  "use strict";
  var FEED = "/admin/f-api/hq/magic/feed";
  var CZ = 3, DOOR_Y = 2.2;

  function Magic() {
    var self = this, ctx, THREE, scene, group, timer = 0, alive = false;
    var Q = "high", ORBS, TRAIL, PARTS;
    var doors = {}, roomsById = {};
    // orbs
    var orbPts, orbPos, orbCol, orbs = [];
    // particles (bursts + confetti)
    var parPts, parPos, parCol, pv, plife, pmax, pNext = 0;
    // holograms
    var holos = {};
    // lights
    var hemi = null, amb = null, baseHemi, baseGround, baseAmb, lastHemiSet, lastAmbSet, tint, tintTarget, tmpC, moodT = 99;
    var health = "good";
    var seen = new Set(), firstPoll = true, lastSales = null, lastTarget = null, celebrated = {};
    var glowTex = null, owned = [];
    var audioCtx = null;

    function quality() { try { return (window.__hq && window.__hq.settings().quality) || "high"; } catch (e) { return "high"; } }

    function makeGlow() {
      var c = document.createElement("canvas"); c.width = c.height = 64;
      var g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.25, "rgba(255,255,255,.75)");
      gr.addColorStop(0.6, "rgba(255,255,255,.15)"); gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      var t = new THREE.CanvasTexture(c); owned.push(t); return t;
    }

    function pointsLayer(n, size) {
      var geo = new THREE.BufferGeometry();
      var pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      for (var i = 0; i < n; i++) pos[i * 3 + 1] = -999;
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
      var mat = new THREE.PointsMaterial({ size: size, map: glowTex, vertexColors: true, transparent: true,
        depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
      var p = new THREE.Points(geo, mat); p.frustumCulled = false; p.renderOrder = 5;
      owned.push(geo, mat); group.add(p);
      return { pts: p, pos: pos, col: col };
    }

    // ---------- doors / route ----------
    function findDoors() {
      var info = [];
      try { info = window.__hq.roomsInfo() || []; } catch (e) {}
      info.forEach(function (r) {
        roomsById[r.id] = r;
        if (r.id === "corridor" || r.id === "reception" || /^lounge/.test(r.id)) return;
        var side = (r.z0 + r.z1) / 2 > 0 ? 1 : -1;
        doors[r.id] = { x: (r.x0 + r.x1) / 2, z: side * CZ, side: side };
      });
    }
    var ROUTE = ["sales", "warehouse", "shipping", "accounting"];
    function routePts() {
      // corridor polyline: start at sales door, run along z=0 between doors, end at accounting door
      var out = [];
      for (var i = 0; i < ROUTE.length; i++) {
        var d = doors[ROUTE[i]]; if (!d) continue;
        if (out.length) out.push([d.x, 0]);
        else out.push([d.x, d.z], [d.x, 0]);
        if (i === ROUTE.length - 1) out.push([d.x, d.z]);
        else out.push([d.x, d.z * 0.55], [d.x, 0]); // dip toward each door
      }
      return out;
    }
    var ROUTE_PTS = null, ROUTE_LEN = [], ROUTE_TOTAL = 0;
    function buildRoute() {
      ROUTE_PTS = routePts(); ROUTE_LEN = [0]; ROUTE_TOTAL = 0;
      for (var i = 1; i < ROUTE_PTS.length; i++) {
        var a = ROUTE_PTS[i - 1], b = ROUTE_PTS[i];
        ROUTE_TOTAL += Math.hypot(b[0] - a[0], b[1] - a[1]); ROUTE_LEN.push(ROUTE_TOTAL);
      }
    }
    var _rp = [0, 0];
    function sampleRoute(dist) {
      var P = ROUTE_PTS, L = ROUTE_LEN;
      if (!P || P.length < 2) { _rp[0] = 0; _rp[1] = 0; return _rp; }
      if (dist <= 0) { _rp[0] = P[0][0]; _rp[1] = P[0][1]; return _rp; }
      for (var i = 1; i < P.length; i++) {
        if (dist <= L[i]) {
          var seg = L[i] - L[i - 1] || 1, k = (dist - L[i - 1]) / seg;
          _rp[0] = P[i - 1][0] + (P[i][0] - P[i - 1][0]) * k; _rp[1] = P[i - 1][1] + (P[i][1] - P[i - 1][1]) * k; return _rp;
        }
      }
      var e = P[P.length - 1]; _rp[0] = e[0]; _rp[1] = e[1]; return _rp;
    }

    // ---------- orbs ----------
    function spawnOrb(id, color) {
      if (!ROUTE_PTS || ROUTE_PTS.length < 2) return;
      var o = null;
      for (var i = 0; i < orbs.length; i++) if (!orbs[i].on) { o = orbs[i]; break; }
      if (!o) { o = orbs[0]; for (i = 1; i < orbs.length; i++) if (orbs[i].d > o.d) o = orbs[i]; }
      o.on = true; o.d = -Math.random() * 3; o.id = id; o.fade = 0; o.state = 0;
      o.r = color[0]; o.g = color[1]; o.b = color[2];
      o.speed = Math.max(4, ROUTE_TOTAL / 14); // whole trip ~14s
    }
    function orbFor(id) { for (var i = 0; i < orbs.length; i++) if (orbs[i].on && orbs[i].id === id) return orbs[i]; return null; }
    function updateOrbs(dt, t) {
      var pos = orbPos, col = orbCol, any = false;
      for (var i = 0; i < orbs.length; i++) {
        var o = orbs[i], base = i * TRAIL;
        if (!o.on) { if (o.dirty) { for (var k = 0; k < TRAIL; k++) pos[(base + k) * 3 + 1] = -999; o.dirty = false; any = true; } continue; }
        o.dirty = true; any = true;
        if (o.state === 2) { o.fade += dt * 0.8; if (o.fade >= 1) { o.on = false; continue; } }
        else {
          o.d += o.speed * dt;
          if (o.d >= ROUTE_TOTAL) {
            o.d = ROUTE_TOTAL;
            if (o.state === 0) { o.state = 1; o.hold = 0; }
            o.hold += dt; if (o.hold > 25) o.state = 2; // linger at accounting until status or timeout
          }
        }
        var bright = o.state === 2 ? 1 - o.fade : 1, bob = Math.sin(t * 6 + i) * 0.06;
        for (var k2 = 0; k2 < TRAIL; k2++) {
          var dd = Math.max(0, o.d - k2 * 0.35), p = sampleRoute(dd), j = (base + k2) * 3;
          pos[j] = p[0]; pos[j + 1] = (o.d < 0 ? -999 : DOOR_Y + bob * (1 - k2 / TRAIL)); pos[j + 2] = p[1];
          var f = bright * Math.pow(1 - k2 / TRAIL, 1.6) * (k2 === 0 ? 1.6 : 1);
          col[j] = o.r * f; col[j + 1] = o.g * f; col[j + 2] = o.b * f;
        }
      }
      if (any) { orbPts.geometry.attributes.position.needsUpdate = true; orbPts.geometry.attributes.color.needsUpdate = true; }
    }

    // ---------- particles ----------
    function burst(x, y, z, n, r, g, b, speed, conf) {
      n = Math.min(n, pmax);
      for (var i = 0; i < n; i++) {
        var j = pNext; pNext = (pNext + 1) % pmax;
        var a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, s = speed * (0.4 + Math.random() * 0.8), q = Math.sqrt(1 - u * u);
        parPos[j * 3] = x; parPos[j * 3 + 1] = y; parPos[j * 3 + 2] = z;
        pv[j * 3] = Math.cos(a) * q * s; pv[j * 3 + 1] = Math.abs(u) * s * (conf ? 1.6 : 1) + (conf ? 2 : 0); pv[j * 3 + 2] = Math.sin(a) * q * s;
        if (conf) { var h = Math.random(); tmpC.setHSL(h, 0.9, 0.6); parCol[j * 3] = tmpC.r; parCol[j * 3 + 1] = tmpC.g; parCol[j * 3 + 2] = tmpC.b; }
        else { parCol[j * 3] = r; parCol[j * 3 + 1] = g; parCol[j * 3 + 2] = b; }
        plife[j * 2] = conf ? 3.5 : 1.4; plife[j * 2 + 1] = plife[j * 2];
      }
      parLive += n;
    }
    var parActive = false, parLive = 0;
    function updateParticles(dt) {
      if (parLive <= 0 && !parActive) return;   // ⚡ ما في ولا جزيء حي — ما بنلف على البفر
      var any = false, live = 0;
      for (var j = 0; j < pmax; j++) {
        var L = plife[j * 2]; if (L <= 0) continue;
        any = true; L -= dt; plife[j * 2] = L;
        if (L <= 0) { parPos[j * 3 + 1] = -999; continue; }
        live++;
        var k = j * 3, drag = 1 - 1.2 * dt;
        pv[k] *= drag; pv[k + 2] *= drag; pv[k + 1] -= 4.5 * dt;
        parPos[k] += pv[k] * dt; parPos[k + 1] += pv[k + 1] * dt; parPos[k + 2] += pv[k + 2] * dt;
        if (parPos[k + 1] < 0.03) { parPos[k + 1] = 0.03; pv[k + 1] = 0; pv[k] *= 0.5; pv[k + 2] *= 0.5; }
        var f = Math.min(1, L / (plife[j * 2 + 1] * 0.5)) * 0.25 + 0.75 * Math.min(1, L);
        var fade = dt * (1 - f) * 2; // gentle color decay
        parCol[k] = Math.max(0, parCol[k] - fade); parCol[k + 1] = Math.max(0, parCol[k + 1] - fade); parCol[k + 2] = Math.max(0, parCol[k + 2] - fade);
      }
      if (any || parActive) { parPts.geometry.attributes.position.needsUpdate = true; parPts.geometry.attributes.color.needsUpdate = true; }
      parActive = any; parLive = live;
    }

    // ---------- holograms ----------
    function fmt(v) {
      if (v == null || v === "") return "—";
      if (typeof v === "number") return Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : (Math.round(v * 10) / 10).toString();
      return String(v);
    }
    function drawHolo(h, k) {
      var g = h.g, W = 512, Hh = 192;
      g.clearRect(0, 0, W, Hh);
      var gr = g.createLinearGradient(0, 0, 0, Hh);
      gr.addColorStop(0, "rgba(40,190,255,.28)"); gr.addColorStop(1, "rgba(20,80,160,.10)");
      g.fillStyle = gr; g.fillRect(4, 4, W - 8, Hh - 8);
      g.strokeStyle = "rgba(120,230,255,.9)"; g.lineWidth = 4; g.strokeRect(4, 4, W - 8, Hh - 8);
      g.fillStyle = "rgba(140,235,255,.18)"; for (var y = 8; y < Hh; y += 6) g.fillRect(6, y, W - 12, 1);
      g.textAlign = "center"; g.direction = "rtl";
      g.fillStyle = "#bff4ff"; g.font = "bold 34px Tahoma, Arial";
      g.fillText(String(k.label || h.name || h.id).slice(0, 26), W / 2, 50);
      var tr = k.trend, up = (typeof tr === "number" ? tr > 0 : tr === "up"), dn = (typeof tr === "number" ? tr < 0 : tr === "down");
      g.fillStyle = "#ffffff"; g.font = "bold 72px Tahoma, Arial";
      g.fillText(fmt(k.value) + (k.unit ? " " + k.unit : ""), W / 2, 135);
      if (up || dn) {
        g.fillStyle = up ? "#5dff9a" : "#ff6b6b"; g.font = "bold 30px Tahoma, Arial";
        g.fillText((up ? "▲" : "▼") + (typeof tr === "number" ? " " + fmt(Math.abs(tr)) + "%" : ""), W / 2, 175);
      }
      h.tex.needsUpdate = true;
    }
    function ensureHolo(id) {
      if (holos[id]) return holos[id];
      var d = doors[id]; if (!d) return null;
      var c = document.createElement("canvas"); c.width = 512; c.height = 192;
      var tex = new THREE.CanvasTexture(c); if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      var mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      var geo = new THREE.PlaneGeometry(1.8, 0.675);
      var m = new THREE.Mesh(geo, mat);
      m.position.set(d.x, DOOR_Y + 0.75, d.z - d.side * 0.35);
      m.rotation.y = d.side > 0 ? Math.PI : 0;
      m.renderOrder = 6; group.add(m); owned.push(tex, mat, geo);
      var h = { id: id, mesh: m, mat: mat, tex: tex, g: c.getContext("2d"), key: "", pulse: 0, ph: Math.random() * 6 };
      holos[id] = h; return h;
    }
    function updateKpis(kpi) {
      if (!kpi || typeof kpi !== "object") return;
      Object.keys(kpi).forEach(function (id) {
        var k = kpi[id]; if (!k || typeof k !== "object") return;
        var h = ensureHolo(id); if (!h) return;
        var key = [k.label, k.value, k.unit, k.trend].join("|");
        if (key === h.key) return;
        var first = !h.key; h.key = key; drawHolo(h, k);
        if (!first) h.pulse = 1;
      });
    }
    function updateHolos(dt, t) {
      for (var id in holos) {
        var h = holos[id];
        if (h.pulse > 0) h.pulse = Math.max(0, h.pulse - dt * 0.7);
        var s = 1 + h.pulse * 0.25 * Math.abs(Math.sin(t * 10));
        h.mesh.scale.set(s, s, s);
        h.mesh.position.y = DOOR_Y + 0.75 + Math.sin(t * 1.3 + h.ph) * 0.04;
        h.mat.opacity = 0.78 + Math.sin(t * 2.1 + h.ph) * 0.08 + h.pulse * 0.2;
      }
    }

    // ---------- sound ----------
    function soundOn() {
      try {
        var a = JSON.parse(localStorage.getItem("hq-audio") || "null");
        if (a && (a.muted || a.master === 0 || a.sfx === 0)) return false;
      } catch (e) {}
      return true;
    }
    function chime(big) {
      if (!soundOn()) return;
      var S = ctx.SND || window.SND;
      try { if (S) { if (big && S.fanfare) return S.fanfare(); if (S.chime) return S.chime(); } } catch (e) {}
      try {
        if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
        var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        if (!audioCtx) audioCtx = new AC();
        var now = audioCtx.currentTime, notes = big ? [523, 659, 784, 1047] : [784, 1175];
        notes.forEach(function (f, i) {
          var o = audioCtx.createOscillator(), g = audioCtx.createGain();
          o.type = "sine"; o.frequency.value = f;
          g.gain.setValueAtTime(0, now + i * 0.12); g.gain.linearRampToValueAtTime(0.12, now + i * 0.12 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.9);
          o.connect(g); g.connect(audioCtx.destination); o.start(now + i * 0.12); o.stop(now + i * 0.12 + 1);
        });
      } catch (e) {}
    }

    // ---------- celebrations ----------
    function celebrate(kind, msg) {
      var day = new Date().toISOString().slice(0, 10), key = kind + ":" + day;
      if (celebrated[key]) return; celebrated[key] = 1;
      try { if (localStorage.getItem("hq-magic-" + key)) return; localStorage.setItem("hq-magic-" + key, "1"); } catch (e) {}
      var n = Q === "low" ? 120 : Q === "ultra" ? 600 : 320;
      var pts = [doors.sales, doors.accounting, doors.executive].filter(Boolean);
      var cam = ctx.camera.position;
      burst(cam.x + Math.sin(-ctx.camera.rotation.y) * -2.5, 2.6, cam.z - Math.cos(ctx.camera.rotation.y) * 2.5, Math.round(n * 0.5), 1, 1, 1, 4, true);
      pts.forEach(function (d) { burst(d.x, DOOR_Y + 0.6, d.z * 0.5, Math.round(n * 0.5 / pts.length), 1, 1, 1, 4, true); });
      chime(true);
      if (ctx.toast) try { ctx.toast(msg); } catch (e) {}
    }
    function checkToday(today, fame) {
      if (today && typeof today.sales === "number") {
        var tg = typeof today.target === "number" && today.target > 0 ? today.target : null;
        if (tg && lastSales != null && lastSales < tg && today.sales >= tg) celebrate("target", "🎯 وصلنا هدف المبيعات اليوم! " + fmt(today.sales) + " من " + fmt(tg) + " — يعطيكم العافية يا شباب");
        if (tg && firstPoll && today.sales >= tg) celebrated["target:" + new Date().toISOString().slice(0, 10)] = 1; // already hit before page open: don't spam
        lastSales = today.sales; lastTarget = tg;
      }
      if (fame && today && typeof today.sales === "number") {
        var rec = fame.record_sales != null ? fame.record_sales : fame.best_day_sales;
        if ((fame.is_record || (typeof rec === "number" && rec > 0 && today.sales > rec)) && !firstPoll)
          celebrate("record", "🏆 رقم قياسي جديد! مبيعات اليوم " + fmt(today.sales) + " — أعلى من أي يوم قبل");
      }
    }

    // ---------- mood ----------
    function ammanHour() {
      try {
        var s = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Amman", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
        var p = s.split(":"); return (+p[0] % 24) + (+p[1]) / 60;
      } catch (e) { var d = new Date(); return d.getHours() + d.getMinutes() / 60; }
    }
    function computeMood() {
      var h = ammanHour(), r, g, b, k;
      if (h >= 5 && h < 7.5) { r = 1.0; g = 0.86; b = 0.92; k = 0.92; }       // dawn: rosy
      else if (h >= 7.5 && h < 16) { r = 1.0; g = 1.0; b = 1.0; k = 1.0; }    // day: neutral
      else if (h >= 16 && h < 18.5) { r = 1.08; g = 0.9; b = 0.72; k = 0.97; } // golden hour
      else { r = 0.78; g = 0.84; b = 1.08; k = 0.82; }                         // night: cool blue
      if (health === "warn") { r *= 1.06; g *= 0.94; b *= 0.8; }
      else if (health === "bad") { r *= 1.1; g *= 0.82; b *= 0.66; }
      tintTarget.setRGB(r * k, g * k, b * k);
    }
    function updateMood(dt) {
      moodT += dt; if (moodT > 10) { moodT = 0; computeMood(); }
      // theme changed by applyTheme(): recapture base colors
      if (hemi && lastHemiSet && !hemi.color.equals(lastHemiSet)) { baseHemi.copy(hemi.color); baseGround.copy(hemi.groundColor); tint.setRGB(1, 1, 1); }
      if (amb && lastAmbSet && !amb.color.equals(lastAmbSet)) { baseAmb.copy(amb.color); }
      var a = Math.min(1, dt * 0.5);
      tint.r += (tintTarget.r - tint.r) * a; tint.g += (tintTarget.g - tint.g) * a; tint.b += (tintTarget.b - tint.b) * a;
      if (hemi) { hemi.color.copy(baseHemi).multiply(tint); hemi.groundColor.copy(baseGround).multiply(tint); lastHemiSet.copy(hemi.color); }
      if (amb) { amb.color.copy(baseAmb).multiply(tint); lastAmbSet.copy(amb.color); }
    }

    // ---------- feed ----------
    function handleEvents(evs) {
      if (!Array.isArray(evs)) return;
      var fresh = [];
      evs.forEach(function (e) {
        if (!e || !e.type) return;
        var key = e.type + "|" + (e.entity_id || "") + "|" + (e.at || "") + "|" + ((e.data && e.data.status) || "");
        if (seen.has(key)) return; seen.add(key); fresh.push(e);
      });
      if (seen.size > 3000) { var keep = Array.from(seen).slice(-1500); seen = new Set(keep); }
      if (firstPoll) fresh = fresh.slice(-2); // don't replay history; just a taste
      fresh.forEach(function (e) {
        var st = e.data && (e.data.status || e.data.to);
        if (e.type === "order.created") spawnOrb(e.entity_id, [1.0, 0.78, 0.25]);
        else if (e.type === "order.status" || e.type === "order.updated") {
          var o = orbFor(e.entity_id), acc = doors.accounting, x, z;
          if (o) { var p = sampleRoute(Math.max(0, o.d)); x = p[0]; z = p[1]; } else if (acc) { x = acc.x; z = acc.z * 0.6; } else return;
          if (st === "delivered") { burst(x, DOOR_Y, z, Q === "low" ? 30 : 80, 0.3, 1.0, 0.45, 3, false); if (o) { o.r = 0.3; o.g = 1; o.b = 0.45; o.state = 2; o.fade = 0; } }
          else if (st === "cancelled" || st === "canceled") { burst(x, DOOR_Y, z, Q === "low" ? 14 : 36, 1.0, 0.2, 0.2, 1.2, false); if (o) { o.r = 1; o.g = 0.2; o.b = 0.2; o.state = 2; o.fade = 0; } }
        }
      });
    }
    function poll() {
      if (!alive || document.hidden) return;
      fetch(FEED, { credentials: "same-origin", cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !alive) return;
        window.__hqFeed = { data: j, at: Date.now() };   // 🔗 مشترك مع life/roof (بدل ما كل واحد يعمل poll)
        try { dispatchEvent(new CustomEvent("hq-feed", { detail: j })); } catch (e) {}
        if (j.health && j.health !== health) { health = j.health; moodT = 99; }
        try { handleEvents(j.events); } catch (e) {}
        try { updateKpis(j.kpi); } catch (e) {}
        try { checkToday(j.today, j.fame); } catch (e) {}
        firstPoll = false;
      }).catch(function () {});
    }

    // ---------- lifecycle ----------
    self.init = function (c) {
      if (alive) return;
      ctx = c || window.__hqSalesCtx; if (!ctx || !ctx.THREE || !ctx.scene) return;
      THREE = ctx.THREE; scene = ctx.scene; alive = true;
      Q = quality();
      ORBS = Q === "low" ? 8 : Q === "ultra" ? 32 : 20;
      TRAIL = Q === "low" ? 4 : Q === "ultra" ? 12 : 9;
      PARTS = Q === "low" ? 220 : Q === "ultra" ? 1400 : 700;
      group = new THREE.Group(); group.name = "hq-magic"; scene.add(group);
      tmpC = new THREE.Color(); tint = new THREE.Color(1, 1, 1); tintTarget = new THREE.Color(1, 1, 1);
      glowTex = makeGlow();
      findDoors(); buildRoute();
      var L = pointsLayer(ORBS * TRAIL, 0.55); orbPts = L.pts; orbPos = L.pos; orbCol = L.col;
      for (var i = 0; i < ORBS; i++) orbs.push({ on: false, d: 0, id: null, r: 1, g: 1, b: 1, state: 0, fade: 0, hold: 0, speed: 5, dirty: false });
      var P = pointsLayer(PARTS, 0.22); parPts = P.pts; parPos = P.pos; parCol = P.col;
      pmax = PARTS; pv = new Float32Array(PARTS * 3); plife = new Float32Array(PARTS * 2);
      scene.traverse(function (o) { if (o.isHemisphereLight && !hemi && !/^roof/.test(o.name)) hemi = o; else if (o.isAmbientLight && !amb) amb = o; });
      if (hemi) { baseHemi = hemi.color.clone(); baseGround = hemi.groundColor.clone(); lastHemiSet = hemi.color.clone(); }
      if (amb) { baseAmb = amb.color.clone(); lastAmbSet = amb.color.clone(); }
      computeMood();
      poll(); timer = setInterval(poll, Q === "low" ? 15000 : 9000);
    };
    self.tick = function (dt, t) {
      if (!alive) return;
      if (!(dt > 0)) dt = 0.016; if (dt > 0.05) dt = 0.05;
      t = t || 0;
      updateOrbs(dt, t); updateParticles(dt); updateHolos(dt, t); updateMood(dt);
    };
    self.dispose = function () {
      if (!alive) return; alive = false;
      clearInterval(timer);
      if (hemi && baseHemi) { hemi.color.copy(baseHemi); hemi.groundColor.copy(baseGround); }
      if (amb && baseAmb) amb.color.copy(baseAmb);
      if (group && group.parent) group.parent.remove(group);
      owned.forEach(function (o) { try { o.dispose(); } catch (e) {} });
      owned = []; orbs = []; holos = {}; doors = {}; seen = new Set();
      if (audioCtx) try { audioCtx.close(); } catch (e) {} audioCtx = null;
    };
    // debug helpers
    self.state = function () { return { alive: alive, q: Q, orbs: orbs.filter(function (o) { return o.on; }).length, holos: Object.keys(holos), health: health, route: ROUTE_PTS && ROUTE_PTS.length }; };
    self.test = function (kind) {
      if (kind === "order") spawnOrb("test" + Date.now(), [1, 0.78, 0.25]);
      else if (kind === "confetti") { var k = "test" + Date.now(); celebrate(k, "🎉 تجربة احتفال"); }
      else if (kind === "deliver" && doors.accounting) burst(doors.accounting.x, DOOR_Y, doors.accounting.z * 0.6, 80, 0.3, 1, 0.45, 3, false);
    };
  }

  var mod = new Magic();
  var entry = { name: "magic", init: mod.init, tick: mod.tick, dispose: mod.dispose, state: mod.state, test: mod.test };
  window.__hqMagic = entry;
  (window.__hqMods = window.__hqMods || []).push(entry);
})();
