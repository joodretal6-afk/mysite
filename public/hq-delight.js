/* hq-delight.js — "Delight & morale" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"delight", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, renderer, toast, esc,
 *         interact, QUALITY, reception, rooms, GOLD, H, EYE, teleport).
 *   also reads window.__hq: settings().quality, roomsInfo(), ready; shared feed window.__hqFeed + "hq-feed" event.
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi, today:{orders,sales,target,record?}, health, fame:{page,customer,ad}, events:[...] }
 *
 * 10 features (all procedural geometry + canvasTex, Arabic RTL, QUALITY-scaled, disposable):
 *  1 milestone fireworks over the building when today.sales crosses today.target (one burst/crossing)
 *  2 confetti cannon near the executive office (interact E) + auto-confetti on a record day
 *  3 aquarium with procedural swimming fish in the lounge
 *  4 zen garden (raked sand + stones) in a corner
 *  5 lanterns (فوانيس) along the corridor that light up (interact toggle + auto at night)
 *  6 trophy/records shelf near reception filled from feed.fame (3D trophies, not flat frames)
 *  7 interactive whiteboard with rotating motivational Arabic quotes (interact to write next)
 *  8 coffee machine that pours a cup with steam when you interact
 *  9 jukebox with a visual equalizer (optional WebAudio tones behind an OFF-by-default toggle)
 * 10 "pulse of the company" glowing orb in the atrium that breathes with today.sales vs target
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "delight" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : String(v == null ? "—" : v); }
  function isNight() { try { var h = new Date().getHours(); return h >= 18 || h < 7; } catch (e) { return false; } }

  /* ---- small builder helpers (bound to S) ---- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85 }, o || {})); S.disp.push(m); return m; }
  function basic(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); (parent || S.root).add(o); return o; }
  function tex(w, h, draw) {
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    var t = new S.T.CanvasTexture(cv); try { t.colorSpace = S.T.SRGBColorSpace; } catch (e) {}
    S.disp.push(t); S.canvases.push({ cv: cv, tex: t });
    if (draw) { try { draw(cv.getContext("2d"), cv); } catch (e) {} t.needsUpdate = true; }
    return { cv: cv, tex: t, redraw: function (fn) { try { fn(cv.getContext("2d"), cv); } catch (e) {} t.needsUpdate = true; } };
  }
  function interact(m, fn, lbl) { try { if (S.ctx.interact) S.ctx.interact(m, fn, lbl); } catch (e) {} }
  function toast(msg) { try { S.ctx.toast && S.ctx.toast(msg); } catch (e) {} }

  /* find a room (from roomsInfo) matching a predicate, else null */
  function room(pred) {
    for (var i = 0; i < S.rooms.length; i++) { try { if (pred(S.rooms[i])) return S.rooms[i]; } catch (e) {} }
    return null;
  }
  function roomById() {
    var ids = Array.prototype.slice.call(arguments);
    return room(function (r) { return ids.indexOf(r.id) >= 0; });
  }
  function rc(r) { return { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, side: r.z0 > 0 ? 1 : (r.side === "s" ? 1 : -1) }; }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE;
    S = {
      ctx: ctx, T: T, low: q() === "low", root: new T.Group(), disp: [], ui: [], canvases: [],
      feed: null, timer: 0, t: 0, rooms: [], tmp: new T.Vector3(),
      fireworks: [], confetti: [], lastRatio: null, firedTarget: false, recordDay: null,
      fish: [], lanternsOn: isNight(), lanterns: [], steam: [], eqBars: [], audio: null, audioOn: false
    };
    S.root.name = "hq-delight";
    ctx.scene.add(S.root);
    try { S.rooms = (window.__hq.roomsInfo() || []).filter(function (r) { return r && r.x0 != null; }); } catch (e) { S.rooms = []; }
    S.rec = ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };

    safe(buildFireworksRig); safe(buildConfetti); safe(buildAquarium); safe(buildZen);
    safe(buildLanterns); safe(buildTrophyShelf); safe(buildWhiteboard); safe(buildCoffee);
    safe(buildJukebox); safe(buildPulseOrb);

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(fetchFeed, 10000);
  };
  function safe(fn) { try { fn(); } catch (e) { /* defensive: one feature failing must not kill the module */ } }

  /* ============ 1. MILESTONE FIREWORKS ============ */
  var fwTexCache = null;
  function sparkTex() {
    if (fwTexCache) return fwTexCache;
    var r = tex(64, 64, function (c) {
      var g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.3, "rgba(255,255,255,.8)");
      g.addColorStop(1, "rgba(255,255,255,0)"); c.fillStyle = g; c.fillRect(0, 0, 64, 64);
    });
    fwTexCache = r.tex; return r.tex;
  }
  function buildFireworksRig() {
    // center above the whole building
    var cx = (S.rec.x0 + S.rec.x1) / 2, cz = 0;
    if (S.rooms.length) {
      var xs = S.rooms.map(function (r) { return (r.x0 + r.x1) / 2; });
      cx = xs.reduce(function (a, b) { return a + b; }, 0) / xs.length;
    }
    S.fwCenter = { x: cx, z: cz, y: (S.ctx.H || 3.2) + 6 };
    S.fwGroup = new S.T.Group(); S.root.add(S.fwGroup);
  }
  function launchFirework(color) {
    if (!S.fwGroup) return;
    var n = S.low ? 36 : 110, T = S.T;
    var pos = new Float32Array(n * 3), col = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    var base = new T.Color(color || (0x66ccff + ((Math.random() * 0xffffff) | 0)));
    var cx = S.fwCenter.x + (Math.random() - 0.5) * 8, cy = S.fwCenter.y + (Math.random() - 0.5) * 3, cz = S.fwCenter.z + (Math.random() - 0.5) * 8;
    for (var i = 0; i < n; i++) {
      var th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), sp = 2 + Math.random() * 3;
      vel[i * 3] = Math.sin(ph) * Math.cos(th) * sp; vel[i * 3 + 1] = Math.cos(ph) * sp; vel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
      pos[i * 3] = cx; pos[i * 3 + 1] = cy; pos[i * 3 + 2] = cz;
      var cc = base.clone().offsetHSL((Math.random() - 0.5) * 0.1, 0, (Math.random() - 0.5) * 0.3);
      col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b;
    }
    var g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3));
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    var m = new T.PointsMaterial({ size: S.low ? 0.35 : 0.5, map: sparkTex(), vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending });
    var pts = new T.Points(g, m); S.fwGroup.add(pts);
    S.fireworks.push({ pts: pts, g: g, m: m, vel: vel, life: 0, max: 1.6 });
  }
  function tickFireworks(dt) {
    for (var k = S.fireworks.length - 1; k >= 0; k--) {
      var f = S.fireworks[k]; f.life += dt;
      var p = f.g.getAttribute("position").array, v = f.vel, drag = Math.pow(0.9, dt * 60);
      for (var i = 0; i < v.length; i += 3) {
        v[i] *= drag; v[i + 1] = v[i + 1] * drag - 3.2 * dt; v[i + 2] *= drag;
        p[i] += v[i] * dt; p[i + 1] += v[i + 1] * dt; p[i + 2] += v[i + 2] * dt;
      }
      f.g.getAttribute("position").needsUpdate = true;
      f.m.opacity = Math.max(0, 1 - f.life / f.max);
      if (f.life >= f.max) {
        S.fwGroup.remove(f.pts); try { f.g.dispose(); f.m.dispose(); } catch (e) {}
        S.fireworks.splice(k, 1);
      }
    }
  }
  function celebrateTarget() {
    toast("🎆 مبروك! تجاوزنا هدف اليوم 🎉");
    var delays = S.low ? [0, 400] : [0, 350, 700, 1050];
    delays.forEach(function (d) { S.timers = S.timers || []; var id = setTimeout(function () { if (S) launchFirework(); }, d); S.timers = S.timers || []; S.timers.push(id); });
  }

  /* ============ 2. CONFETTI CANNON ============ */
  function buildConfetti() {
    var ex = roomById("executive") || room(function (r) { return /exec/.test(r.id); });
    var p = ex ? rc(ex) : { x: (S.rec.x0 + S.rec.x1) / 2, z: 0, side: -1 };
    var cz = ex ? (p.side > 0 ? ex.z0 - 0.9 : ex.z1 + 0.9) : 0;
    // small cannon body in the corridor by the executive door
    var body = mesh(geo(new S.T.CylinderGeometry(0.16, 0.22, 0.8, 12)), mat(0x8c2b3a, { metalness: 0.4, roughness: 0.4 }), p.x, 0.6, cz);
    body.rotation.x = p.side > 0 ? -0.5 : 0.5;
    mesh(geo(new S.T.TorusGeometry(0.2, 0.04, 8, 16)), mat(S.ctx.GOLD || 0xd4af37, { metalness: 0.8, roughness: 0.3 }), p.x, 1.0, cz);
    var lbl = sprite("🎉 مدفع الكونفيتي", "#ffd36b"); if (lbl) { lbl.position.set(p.x, 1.5, cz); lbl.scale.set(1.6, 0.4, 1); }
    S.confCannon = { x: p.x, y: 1.1, z: cz };
    interact(body, function () { fireConfetti(S.confCannon); toast("🎉 كونفيتي!"); }, "أطلق الكونفيتي");
  }
  function fireConfetti(origin) {
    var n = S.low ? 50 : 160, T = S.T, o = origin || S.confCannon || { x: 0, y: 2, z: 0 };
    var cols = [0xff5d8f, 0xffd166, 0x06d6a0, 0x4cc9f0, 0xb388ff];
    for (var i = 0; i < n; i++) {
      var c = cols[(Math.random() * cols.length) | 0];
      var g = S.confGeo || (S.confGeo = geo(new T.PlaneGeometry(0.06, 0.09)));
      var m = new T.MeshBasicMaterial({ color: c, side: T.DoubleSide, transparent: true });
      var p = new T.Mesh(g, m); S.disp.push(m);
      p.position.set(o.x, o.y, o.z);
      S.root.add(p);
      S.confetti.push({
        p: p, m: m,
        v: new T.Vector3((Math.random() - 0.5) * 3, 3 + Math.random() * 3, (Math.random() - 0.5) * 3),
        spin: new T.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6), life: 0, max: 2.8 + Math.random()
      });
    }
  }
  function tickConfetti(dt) {
    for (var k = S.confetti.length - 1; k >= 0; k--) {
      var c = S.confetti[k]; c.life += dt;
      c.v.y -= 4 * dt; c.v.multiplyScalar(Math.pow(0.95, dt * 60));
      c.p.position.x += c.v.x * dt; c.p.position.y += c.v.y * dt; c.p.position.z += c.v.z * dt;
      c.p.rotation.x += c.spin.x * dt; c.p.rotation.y += c.spin.y * dt; c.p.rotation.z += c.spin.z * dt;
      c.m.opacity = Math.max(0, 1 - c.life / c.max);
      if (c.life >= c.max || c.p.position.y < 0.02) {
        S.root.remove(c.p); try { c.m.dispose(); } catch (e) {} S.confetti.splice(k, 1);
      }
    }
  }

  /* ============ 3. AQUARIUM WITH FISH ============ */
  function buildAquarium() {
    var lr = room(function (r) { return /lounge|lobby|break|rest|staff/.test(r.id); }) || S.rooms[0];
    var p = lr ? rc(lr) : { x: (S.rec.x0 + S.rec.x1) / 2, z: (S.rec.z0 + S.rec.z1) / 2 - 2, side: -1 };
    var T = S.T, W = 1.8, Hh = 0.9, D = 0.7, y = 0.95;
    var grp = new T.Group(); grp.position.set(p.x, 0, p.z); S.root.add(grp);
    // stand
    mesh(geo(new T.BoxGeometry(W + 0.1, 0.5, D + 0.1)), mat(0x5a3b28), 0, 0.25, 0, grp);
    // water (translucent)
    var water = mesh(geo(new T.BoxGeometry(W, Hh, D)), new T.MeshStandardMaterial({ color: 0x1b7fb0, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.1 }), 0, y, 0, grp);
    S.disp.push(water.material);
    // glass frame edges
    var fm = mat(0x223333, { metalness: 0.6, roughness: 0.3 });
    mesh(geo(new T.BoxGeometry(W + 0.05, 0.05, D + 0.05)), fm, 0, y + Hh / 2, 0, grp);
    mesh(geo(new T.BoxGeometry(W + 0.05, 0.05, D + 0.05)), fm, 0, y - Hh / 2, 0, grp);
    // sand + a couple of rocks
    mesh(geo(new T.BoxGeometry(W - 0.05, 0.08, D - 0.05)), mat(0xd9c38a), 0, y - Hh / 2 + 0.06, 0, grp);
    for (var r = 0; r < 3; r++) mesh(geo(new T.DodecahedronGeometry(0.06 + Math.random() * 0.05, 0)), mat(0x6b6b6b), (Math.random() - 0.5) * (W - 0.3), y - Hh / 2 + 0.1, (Math.random() - 0.5) * (D - 0.2), grp);
    // fish
    var nf = S.low ? 3 : 7, cols = [0xff8c42, 0xffd166, 0x4cc9f0, 0xf25f5c, 0xf0f0f0];
    var fishGeo = geo(new T.SphereGeometry(0.07, S.low ? 6 : 10, S.low ? 5 : 8));
    for (var i = 0; i < nf; i++) {
      var fg = new T.Group();
      var col = cols[i % cols.length];
      var b = mesh(fishGeo, mat(col, { roughness: 0.5 }), 0, 0, 0, fg); b.scale.set(1.4, 0.8, 0.6);
      var tail = mesh(geo(new T.ConeGeometry(0.05, 0.08, 4)), mat(col, { roughness: 0.5 }), -0.1, 0, 0, fg); tail.rotation.z = Math.PI / 2;
      grp.add(fg);
      S.fish.push({ g: fg, phase: Math.random() * 6.28, speed: 0.4 + Math.random() * 0.5, radius: 0.25 + Math.random() * 0.4, yb: y - 0.1 + Math.random() * 0.3, cx: (Math.random() - 0.5) * 0.4, cz: (Math.random() - 0.5) * 0.2, tail: tail, box: { W: W, D: D } });
    }
    var lbl = sprite("🐠 حوض الاسترخاء", "#9fe6ff"); if (lbl) { lbl.position.set(p.x, y + Hh / 2 + 0.35, p.z); lbl.scale.set(1.5, 0.38, 1); grp.add(lbl); lbl.position.set(0, y + Hh / 2 + 0.35, 0); }
    S.aqY = y;
  }
  function tickFish(dt) {
    for (var i = 0; i < S.fish.length; i++) {
      var f = S.fish[i]; f.phase += dt * f.speed;
      var x = f.cx + Math.cos(f.phase) * f.radius, z = f.cz + Math.sin(f.phase * 1.3) * (f.box.D * 0.25);
      var y = f.yb + Math.sin(f.phase * 0.7) * 0.08;
      var px = f.g.position.x;
      f.g.position.set(x, y, z);
      f.g.rotation.y = Math.atan2(0, 0) + (x < px ? Math.PI : 0) + Math.sin(f.phase) * 0.2;
      f.g.rotation.y = -f.phase - Math.PI / 2;
      if (!S.low && f.tail) f.tail.rotation.y = Math.sin(f.phase * 8) * 0.5;
    }
  }

  /* ============ 4. ZEN GARDEN ============ */
  function buildZen() {
    // a quiet corner: far end of corridor
    var maxX = -10, minZ = 0;
    S.rooms.forEach(function (r) { if (r.x1 > maxX) maxX = r.x1; });
    var x = (S.ctx.XEND != null ? S.ctx.XEND : maxX) - 1.6, z = 3.2;
    var T = S.T, W = 2.2, D = 1.4;
    var grp = new T.Group(); grp.position.set(x, 0, z); S.root.add(grp);
    // wooden border
    mesh(geo(new T.BoxGeometry(W + 0.12, 0.12, D + 0.12)), mat(0x6b4a2f), 0, 0.06, 0, grp);
    // raked sand texture
    var sand = tex(256, 160, function (c, cv) {
      c.fillStyle = "#e8ddc5"; c.fillRect(0, 0, cv.width, cv.height);
      c.strokeStyle = "rgba(170,150,110,.55)"; c.lineWidth = 2;
      for (var yy = 10; yy < cv.height; yy += 12) {
        c.beginPath();
        for (var xx = 0; xx <= cv.width; xx += 8) c.lineTo(xx, yy + Math.sin(xx * 0.08) * 4);
        c.stroke();
      }
    });
    var sp = mesh(geo(new T.PlaneGeometry(W, D)), new T.MeshStandardMaterial({ map: sand.tex, roughness: 1 }), 0, 0.13, 0, grp);
    S.disp.push(sp.material); sp.rotation.x = -Math.PI / 2;
    // stones
    var stoneM = mat(0x555a5e, { roughness: 0.9 });
    [[-0.6, 0.2, 0.18], [0.5, -0.3, 0.14], [0.1, 0.35, 0.1]].forEach(function (s) {
      var st = mesh(geo(new T.DodecahedronGeometry(s[2], 0)), stoneM, s[0], 0.13 + s[2] * 0.4, s[1], grp); st.scale.y = 0.7;
    });
    // tiny rake
    mesh(geo(new T.CylinderGeometry(0.015, 0.015, 0.8, 6)), mat(0x8a5a3c), W / 2 - 0.1, 0.4, -D / 2 + 0.1, grp).rotation.z = 0.5;
    var lbl = sprite("🧘 ركن الهدوء", "#dfe9c8"); if (lbl) { lbl.position.set(0, 0.9, 0); lbl.scale.set(1.3, 0.34, 1); grp.add(lbl); }
  }

  /* ============ 5. LANTERNS (فوانيس) ============ */
  function buildLanterns() {
    var T = S.T, CZ = S.ctx.CZ != null ? S.ctx.CZ : 2.6;
    var x0 = S.ctx.X0 != null ? S.ctx.X0 : S.rec.x1, x1 = S.ctx.XEND != null ? S.ctx.XEND : x0 + 24;
    var n = S.low ? 4 : 8, Hc = S.ctx.H || 3.2;
    var glass = new T.MeshStandardMaterial({ color: 0xffb347, emissive: 0xff8c1a, emissiveIntensity: S.lanternsOn ? 1.2 : 0, roughness: 0.4, transparent: true, opacity: 0.9 });
    S.disp.push(glass); S.lanternMat = glass;
    var cap = mat(0x5a1f1f, { metalness: 0.5, roughness: 0.4 });
    for (var i = 0; i < n; i++) {
      var x = x0 + (x1 - x0) * (i + 0.5) / n, z = (i % 2 ? 1 : -1) * (CZ - 0.25);
      var grp = new T.Group(); grp.position.set(x, Hc - 0.95, z); S.root.add(grp);
      mesh(geo(new T.CylinderGeometry(0.01, 0.01, 0.35, 4)), cap, 0, 0.4, 0, grp);
      mesh(geo(new T.ConeGeometry(0.13, 0.1, 6)), cap, 0, 0.23, 0, grp);
      var body = mesh(geo(new T.CylinderGeometry(0.11, 0.11, 0.26, 6)), glass, 0, 0.08, 0, grp);
      mesh(geo(new T.ConeGeometry(0.13, 0.08, 6)), cap, 0, -0.07, 0, grp).rotation.x = Math.PI;
      S.lanterns.push(body);
    }
    // toggle button
    S.lanternBtn = addBtn("delLanternBtn", S.lanternsOn ? "🏮" : "🪔", "فوانيس", function () { setLanterns(!S.lanternsOn); });
    // interact on first lantern too
    if (S.lanterns[0]) interact(S.lanterns[0], function () { setLanterns(!S.lanternsOn); }, "أضئ الفوانيس");
  }
  function setLanterns(on) {
    S.lanternsOn = !!on;
    if (S.lanternMat) S.lanternMat.emissiveIntensity = on ? 1.2 : 0;
    if (S.lanternBtn) S.lanternBtn.textContent = on ? "🏮" : "🪔";
    toast(on ? "🏮 أضيئت الفوانيس" : "🪔 أُطفئت الفوانيس");
  }

  /* ============ 6. TROPHY / RECORDS SHELF ============ */
  function buildTrophyShelf() {
    var T = S.T, x = S.rec.x0 + 0.3, z = (S.rec.z0 + S.rec.z1) / 2 + 3.5;
    var grp = new T.Group(); grp.position.set(x, 0, z); grp.rotation.y = Math.PI / 2; S.root.add(grp);
    var wood = mat(0x4a3220, { roughness: 0.7 });
    // two shelves
    for (var s = 0; s < 2; s++) mesh(geo(new T.BoxGeometry(2.4, 0.06, 0.4)), wood, 0, 1.2 + s * 0.7, 0, grp);
    mesh(geo(new T.BoxGeometry(0.06, 1.5, 0.4)), wood, -1.2, 1.55, 0, grp);
    mesh(geo(new T.BoxGeometry(0.06, 1.5, 0.4)), wood, 1.2, 1.55, 0, grp);
    // title
    var tl = sprite("🏆 أرقام هذا الأسبوع", "#ffd36b"); if (tl) { tl.position.set(0, 2.45, 0); tl.scale.set(2.1, 0.5, 1); grp.add(tl); }
    // three trophy pedestals + label plates, filled from feed.fame
    var GOLD = S.ctx.GOLD || 0xd4af37;
    S.trophies = [];
    var slots = [-0.75, 0, 0.75], tints = [0xffd700, 0xcfd8dc, 0xcd7f32];
    for (var i = 0; i < 3; i++) {
      var tg = new T.Group(); tg.position.set(slots[i], 1.26, 0); grp.add(tg);
      var cup = mesh(geo(new T.CylinderGeometry(0.1, 0.05, 0.16, 10)), mat(tints[i], { metalness: 0.85, roughness: 0.25 }), 0, 0.24, 0, tg);
      mesh(geo(new T.CylinderGeometry(0.02, 0.02, 0.08, 8)), mat(tints[i], { metalness: 0.85, roughness: 0.25 }), 0, 0.12, 0, tg);
      mesh(geo(new T.BoxGeometry(0.16, 0.06, 0.16)), mat(0x2a1d10), 0, 0.06, 0, tg);
      // handles
      var tor = geo(new T.TorusGeometry(0.05, 0.012, 6, 10));
      mesh(tor, mat(tints[i], { metalness: 0.85, roughness: 0.25 }), -0.1, 0.24, 0, tg).rotation.y = Math.PI / 2;
      mesh(tor, mat(tints[i], { metalness: 0.85, roughness: 0.25 }), 0.1, 0.24, 0, tg).rotation.y = Math.PI / 2;
      // plate under second shelf
      var plate = tex(360, 140);
      var pm = mesh(geo(new T.PlaneGeometry(0.72, 0.28)), basic(0xffffff, { map: plate.tex, transparent: true }), slots[i], 0.95, 0.21, grp);
      S.trophies.push({ plate: plate });
    }
    drawTrophies();
  }
  function fameRows() {
    var f = (S.feed && S.feed.fame) || {}, out = [];
    function one(k, o) {
      if (!o) return { k: k, t: "—", v: null };
      if (typeof o !== "object") return { k: k, t: String(o), v: null };
      return { k: k, t: o.title || o.name || o.label || "—", v: o.value != null ? o.value : (o.sales != null ? o.sales : o.orders) };
    }
    out.push(one("أفضل صفحة", f.page || f.best_page));
    out.push(one("أحسن زبون", f.customer || f.best_customer));
    out.push(one("أقوى إعلان", f.ad || f.best_ad));
    return out;
  }
  function drawTrophies() {
    if (!S.trophies) return;
    var rows = fameRows(), icons = ["🥇", "🥈", "🥉"];
    S.trophies.forEach(function (tr, i) {
      var it = rows[i] || { k: "—", t: "—", v: null };
      tr.plate.redraw(function (c, cv) {
        c.clearRect(0, 0, cv.width, cv.height);
        c.fillStyle = "#17120a"; c.fillRect(0, 0, cv.width, cv.height);
        c.strokeStyle = "#d4af37"; c.lineWidth = 4; c.strokeRect(4, 4, cv.width - 8, cv.height - 8);
        c.direction = "rtl"; c.textAlign = "center";
        c.fillStyle = "#ffd36b"; c.font = "bold 30px sans-serif"; c.fillText(icons[i] + " " + it.k, cv.width / 2, 44);
        c.fillStyle = "#fff"; c.font = "bold 30px sans-serif";
        var t = String(it.t); if (t.length > 16) t = t.slice(0, 15) + "…";
        c.fillText(t, cv.width / 2, 86);
        if (it.v != null) { c.fillStyle = "#8ef0b0"; c.font = "26px sans-serif"; c.fillText(fmt(it.v), cv.width / 2, 122); }
      });
    });
  }

  /* ============ 7. WHITEBOARD (motivational Arabic quotes) ============ */
  var QUOTES = [
    "كل يوم فرصة جديدة للتميّز ✨",
    "النجاح مجموع جهود صغيرة تتكرر كل يوم 💪",
    "اعملها بإتقان… والباقي يجي لحاله 🌟",
    "فريق واحد، حلم واحد، هدف واحد 🤝",
    "خطوة اليوم أفضل من كمال الغد 🚀",
    "ابتسم… الزبون بيحس فيها 😊",
    "الجودة مش صدفة، الجودة عادة 🏆"
  ];
  function buildWhiteboard() {
    var T = S.T, mr = roomById("meeting") || room(function (r) { return /meet|staff|exec/.test(r.id); });
    var CZ = S.ctx.CZ != null ? S.ctx.CZ : 2.6;
    var x, z, ry;
    if (mr) { var p = rc(mr); x = p.x; z = p.side > 0 ? mr.z0 - 0.08 : mr.z1 + 0.08; ry = p.side > 0 ? 0 : Math.PI; }
    else { x = (S.ctx.X0 != null ? S.ctx.X0 : S.rec.x1) + 3; z = CZ - 0.1; ry = Math.PI; }
    var grp = new T.Group(); grp.position.set(x, 1.6, z); grp.rotation.y = ry; S.root.add(grp);
    mesh(geo(new T.BoxGeometry(2.1, 1.25, 0.05)), mat(0xbfbfbf, { metalness: 0.3, roughness: 0.5 }), 0, 0, -0.03, grp);
    S.wbTex = tex(640, 380);
    var face = mesh(geo(new T.PlaneGeometry(2.0, 1.15)), basic(0xffffff, { map: S.wbTex.tex }), 0, 0, 0.001, grp);
    S.wbIdx = (Math.random() * QUOTES.length) | 0;
    drawWhiteboard();
    interact(face, function () { S.wbIdx = (S.wbIdx + 1) % QUOTES.length; drawWhiteboard(); toast("✍️ مقولة جديدة"); }, "اكتب مقولة");
  }
  function drawWhiteboard() {
    if (!S.wbTex) return;
    S.wbTex.redraw(function (c, cv) {
      c.fillStyle = "#f7f9fb"; c.fillRect(0, 0, cv.width, cv.height);
      c.strokeStyle = "#dce3ea"; c.lineWidth = 6; c.strokeRect(3, 3, cv.width - 6, cv.height - 6);
      c.direction = "rtl"; c.textAlign = "center";
      c.fillStyle = "#1f6feb"; c.font = "bold 34px sans-serif"; c.fillText("لوحة التحفيز", cv.width / 2, 64);
      c.strokeStyle = "#ffd36b"; c.beginPath(); c.moveTo(cv.width / 2 - 120, 84); c.lineTo(cv.width / 2 + 120, 84); c.stroke();
      c.fillStyle = "#11324d"; c.font = "bold 40px sans-serif";
      wrap(c, QUOTES[S.wbIdx] || "", cv.width / 2, 170, cv.width - 80, 54);
      c.fillStyle = "rgba(0,0,0,.35)"; c.font = "22px sans-serif"; c.fillText("اضغط E لتبديل المقولة", cv.width / 2, cv.height - 36);
    });
  }
  function wrap(c, text, x, y, maxW, lh) {
    var words = String(text).split(" "), line = "", lines = [];
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + " " + words[i] : words[i];
      if (c.measureText(test).width > maxW && line) { lines.push(line); line = words[i]; } else line = test;
    }
    if (line) lines.push(line);
    var sy = y - (lines.length - 1) * lh / 2;
    for (var j = 0; j < lines.length; j++) c.fillText(lines[j], x, sy + j * lh);
  }

  /* ============ 8. COFFEE MACHINE ============ */
  function buildCoffee() {
    var T = S.T, lr = room(function (r) { return /lounge|break|rest|staff|kitchen/.test(r.id); }) || S.rooms[S.rooms.length - 1];
    var p = lr ? rc(lr) : { x: (S.rec.x0 + S.rec.x1) / 2 + 2, z: (S.rec.z0 + S.rec.z1) / 2 + 2 };
    var grp = new T.Group(); grp.position.set(p.x, 0, p.z); S.root.add(grp);
    // counter
    mesh(geo(new T.BoxGeometry(0.7, 0.9, 0.5)), mat(0x3a3a3a), 0, 0.45, 0, grp);
    // machine body
    mesh(geo(new T.BoxGeometry(0.5, 0.6, 0.4)), mat(0x1b1b1b, { metalness: 0.5, roughness: 0.4 }), 0, 1.2, 0, grp);
    mesh(geo(new T.BoxGeometry(0.4, 0.12, 0.05)), basic(0x33ddaa), 0, 1.4, 0.2, grp); // screen
    mesh(geo(new T.CylinderGeometry(0.02, 0.02, 0.1, 6)), mat(0x888888, { metalness: 0.7 }), 0, 1.0, 0.18, grp); // nozzle
    // cup
    var cupM = mat(0xffffff, { roughness: 0.4 });
    var cup = mesh(geo(new T.CylinderGeometry(0.055, 0.045, 0.1, 12)), cupM, 0, 0.95, 0.18, grp);
    var coffee = mesh(geo(new T.CylinderGeometry(0.05, 0.05, 0.08, 12)), mat(0x4b2e14), 0, 0.93, 0.18, grp);
    coffee.scale.y = 0.02; coffee.visible = false;
    var lbl = sprite("☕ ركن القهوة", "#d9b38c"); if (lbl) { lbl.position.set(0, 1.7, 0); lbl.scale.set(1.3, 0.34, 1); grp.add(lbl); }
    S.coffee = { grp: grp, cup: cup, coffee: coffee, pouring: 0, world: new T.Vector3(p.x, 0.95, p.z + 0.18) };
    interact(cup, function () { pourCoffee(); }, "صبّ قهوة");
    interact(grp.children[1] || cup, function () { pourCoffee(); }, "صبّ قهوة");
  }
  function pourCoffee() {
    if (!S.coffee) return;
    if (S.coffee.pouring > 0) return;
    S.coffee.pouring = 2.2; S.coffee.coffee.visible = true; S.coffee.coffee.scale.y = 0.02;
    toast("☕ قهوتك جاهزة!");
  }
  function spawnSteam() {
    if (!S.coffee || S.low) return;
    var T = S.T, g = S.steamGeo || (S.steamGeo = geo(new T.SphereGeometry(0.03, 5, 4)));
    var m = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4 });
    var o = new T.Mesh(g, m); S.disp.push(m);
    o.position.copy(S.coffee.world); o.position.x += (Math.random() - 0.5) * 0.03;
    S.root.add(o);
    S.steam.push({ o: o, m: m, life: 0, max: 1.4, vx: (Math.random() - 0.5) * 0.1 });
  }
  function tickCoffee(dt) {
    var cf = S.coffee;
    if (cf && cf.pouring > 0) {
      cf.pouring -= dt;
      var fill = Math.min(1, (2.2 - cf.pouring) / 2.2);
      cf.coffee.scale.y = 0.02 + fill * 0.9; cf.coffee.position.y = 0.90 + fill * 0.03;
      S.steamAcc = (S.steamAcc || 0) + dt; if (S.steamAcc > 0.12) { S.steamAcc = 0; spawnSteam(); }
      if (cf.pouring <= 0) cf.pouring = 0;
    }
    for (var k = S.steam.length - 1; k >= 0; k--) {
      var s = S.steam[k]; s.life += dt;
      s.o.position.y += 0.25 * dt; s.o.position.x += s.vx * dt; s.o.scale.multiplyScalar(1 + dt * 0.6);
      s.m.opacity = Math.max(0, 0.4 * (1 - s.life / s.max));
      if (s.life >= s.max) { S.root.remove(s.o); try { s.m.dispose(); } catch (e) {} S.steam.splice(k, 1); }
    }
  }

  /* ============ 9. JUKEBOX + EQUALIZER ============ */
  function buildJukebox() {
    var T = S.T, p;
    var lr = room(function (r) { return /lounge|break|rest|games|staff/.test(r.id); });
    if (lr) { var c = rc(lr); p = { x: c.x + 1.2, z: c.z }; } else p = { x: (S.rec.x0 + S.rec.x1) / 2 - 1.5, z: (S.rec.z0 + S.rec.z1) / 2 };
    var grp = new T.Group(); grp.position.set(p.x, 0, p.z); S.root.add(grp);
    mesh(geo(new T.BoxGeometry(0.6, 0.9, 0.4)), mat(0x2a1b3d, { roughness: 0.5 }), 0, 0.6, 0, grp);
    mesh(geo(new T.CylinderGeometry(0.1, 0.1, 0.05, 16)), mat(0x111111), 0, 0.75, 0.21, grp).rotation.x = Math.PI / 2; // speaker
    mesh(geo(new T.CylinderGeometry(0.16, 0.16, 0.04, 16)), mat(0x111111), 0, 0.45, 0.21, grp).rotation.x = Math.PI / 2;
    // equalizer bars (behind glass panel on top)
    var n = S.low ? 5 : 9, bm;
    for (var i = 0; i < n; i++) {
      bm = new T.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x0088aa, emissiveIntensity: 0.6, roughness: 0.4 });
      S.disp.push(bm);
      var bar = mesh(geo(new T.BoxGeometry(0.035, 0.3, 0.02)), bm, -0.2 + i * (0.4 / (n - 1)), 1.15, 0.21, grp);
      S.eqBars.push({ m: bar, mat: bm, base: 1.0, seed: Math.random() * 6.28 });
    }
    var lbl = sprite("🎵 الموسيقى", "#b388ff"); if (lbl) { lbl.position.set(0, 1.5, 0); lbl.scale.set(1.2, 0.32, 1); grp.add(lbl); }
    S.jukeBtn = addBtn("delJukeBtn", "🔇", "نغمات (WebAudio)", toggleAudio);
    var body = grp.children[0];
    interact(body, function () { toggleAudio(); }, "شغّل الموسيقى");
  }
  function tickEq(dt) {
    for (var i = 0; i < S.eqBars.length; i++) {
      var b = S.eqBars[i];
      var amp = S.audioOn ? 1 : 0.35;
      var h = 0.1 + Math.abs(Math.sin(S.t * (2 + i * 0.3) + b.seed)) * 0.5 * amp + (S.audioOn ? Math.random() * 0.1 : 0);
      b.m.scale.y = h / 0.3; b.m.position.y = 1.0 + h / 2;
      b.mat.emissiveIntensity = 0.3 + h;
    }
  }
  function toggleAudio() {
    if (S.audioOn) { stopAudio(); return; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { toast("المتصفح ما بيدعم الصوت"); return; }
    try {
      var ac = new AC(), master = ac.createGain(); master.gain.value = 0.04; master.connect(ac.destination);
      S.audio = { ac: ac, master: master, next: 0, step: 0, osc: null };
      S.audioOn = true; if (S.jukeBtn) S.jukeBtn.textContent = "🔊";
      toast("🎵 تشغيل نغمات خفيفة");
    } catch (e) { toast("ما زبط الصوت"); }
  }
  function stopAudio() {
    if (S.audio) { try { if (S.audio.osc) S.audio.osc.stop(); S.audio.ac.close(); } catch (e) {} }
    S.audio = null; S.audioOn = false; if (S.jukeBtn) S.jukeBtn.textContent = "🔇";
  }
  var SCALE = [261.6, 293.7, 329.6, 392.0, 440.0, 523.3];
  function tickAudio(dt) {
    var a = S.audio; if (!a) return;
    a.next -= dt; if (a.next > 0) return;
    a.next = 0.42;
    try {
      var o = a.ac.createOscillator(), g = a.ac.createGain();
      o.type = "sine"; o.frequency.value = SCALE[(a.step++) % SCALE.length];
      g.gain.setValueAtTime(0.0001, a.ac.currentTime);
      g.gain.linearRampToValueAtTime(1, a.ac.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, a.ac.currentTime + 0.35);
      o.connect(g); g.connect(a.master); o.start(); o.stop(a.ac.currentTime + 0.37);
    } catch (e) {}
  }

  /* ============ 10. PULSE OF THE COMPANY (atrium orb) ============ */
  function buildPulseOrb() {
    var T = S.T;
    var x = (S.rec.x0 + S.rec.x1) / 2, z = (S.rec.z0 + S.rec.z1) / 2;
    var m = new T.MeshStandardMaterial({ color: 0x3fa9f5, emissive: 0x1b6fd4, emissiveIntensity: 1.2, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.85 });
    S.disp.push(m);
    var orb = mesh(geo(new T.IcosahedronGeometry(0.5, S.low ? 1 : 3)), m, x, (S.ctx.EYE || 1.6) + 0.4, z);
    // faint halo
    var hm = new T.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.12, side: T.BackSide });
    S.disp.push(hm);
    var halo = mesh(geo(new T.SphereGeometry(0.7, 12, 10)), hm, x, (S.ctx.EYE || 1.6) + 0.4, z);
    var lbl = sprite("💓 نبض الشركة", "#9fd8ff"); if (lbl) { lbl.position.set(x, (S.ctx.EYE || 1.6) + 1.15, z); lbl.scale.set(1.5, 0.38, 1); }
    S.orb = { m: m, mesh: orb, halo: halo, hm: hm, ratio: 0.5, cur: 0.5 };
    interact(orb, function () {
      var t = S.feed && S.feed.today;
      if (t && t.target) toast("💓 مبيعات اليوم " + fmt(t.sales) + " من هدف " + fmt(t.target));
      else toast("💓 نبض الشركة — بانتظار البيانات");
    }, "نبض الشركة");
  }
  var cCold, cHot;
  function tickOrb(dt) {
    var o = S.orb; if (!o) return;
    if (!cCold) { cCold = new S.T.Color(0x2e78ff); cHot = new S.T.Color(0x2fe07a); }
    o.cur += (o.ratio - o.cur) * Math.min(1, dt * 1.5);
    var breathe = 1 + Math.sin(S.t * (1.2 + o.cur)) * (0.06 + o.cur * 0.08);
    var s = (0.85 + o.cur * 0.5) * breathe;
    o.mesh.scale.setScalar(s); o.halo.scale.setScalar(s * 1.25);
    var col = cCold.clone().lerp(cHot, Math.min(1, o.cur));
    o.m.color.copy(col); o.m.emissive.copy(col); o.m.emissiveIntensity = 0.8 + o.cur * 1.4;
    o.hm.color.copy(col);
  }

  /* ---------------- shared helpers: sprite label + button ---------------- */
  function sprite(text, color) {
    try {
      var r = tex(512, 128, function (c, cv) {
        c.clearRect(0, 0, cv.width, cv.height);
        c.direction = "rtl"; c.textAlign = "center"; c.textBaseline = "middle";
        c.fillStyle = "rgba(10,8,20,.55)"; roundRect(c, 20, 24, cv.width - 40, 80, 20); c.fill();
        c.fillStyle = color || "#ffffff"; c.font = "bold 52px system-ui,sans-serif";
        c.fillText(text, cv.width / 2, cv.height / 2);
      });
      var m = new S.T.SpriteMaterial({ map: r.tex, transparent: true, depthWrite: false });
      S.disp.push(m);
      var sp = new S.T.Sprite(m); sp.scale.set(1.4, 0.35, 1); S.root.add(sp);
      return sp;
    } catch (e) { return null; }
  }
  function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function addBtn(id, txt, title, fn) {
    try {
      var bar = document.getElementById("topbar"); if (!bar || document.getElementById(id)) return null;
      var b = document.createElement("button"); b.id = id; b.textContent = txt; b.title = title;
      b.onclick = function (e) { e.stopPropagation(); fn(); };
      bar.appendChild(b); S.ui.push(b); return b;
    } catch (e) { return null; }
  }

  /* ---------------- feed ---------------- */
  function fetchFeed() {
    if (!window.fetch) return;
    try {
      var sh = window.__hqFeed;
      if (sh && sh.data && Date.now() - sh.at < 9000) return applyFeed(sh.data);
    } catch (e) {}
    try {
      fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
    } catch (e) {}
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    safe(drawTrophies);
    var t = j.today || {};
    // pulse orb ratio
    if (S.orb) {
      var target = num(t.target), sales = num(t.sales);
      S.orb.ratio = target > 0 ? Math.max(0, Math.min(1.3, sales / target)) : (S.orb.ratio != null ? S.orb.ratio : 0.5);
    }
    // milestone fireworks: one burst per upward crossing of target
    if (num(t.target) > 0) {
      var ratio = num(t.sales) / num(t.target);
      if (S.lastRatio != null && S.lastRatio < 1 && ratio >= 1 && !S.firedTarget) { S.firedTarget = true; celebrateTarget(); }
      if (ratio < 0.98) S.firedTarget = false; // re-arm when it drops back
      S.lastRatio = ratio;
    }
    // auto-confetti on record day (once per detected record)
    var rec = t.record || t.is_record || t.record_day || (Array.isArray(j.events) && j.events.some(function (e) { return e && /record/.test(String(e.type || e.status || "")); }));
    var key = String((t.date || new Date().toDateString()) + ":" + !!rec);
    if (rec && S.recordDay !== key) {
      S.recordDay = key;
      if (S.confCannon) { fireConfetti(S.confCannon); toast("🎊 يوم قياسي! كونفيتي للجميع"); }
    }
  }

  /* ---------------- tick / dispose ---------------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    dt = Math.min(dt || 0.016, 0.05);
    if (S.fireworks.length) safe(function () { tickFireworks(dt); });
    if (S.confetti.length) safe(function () { tickConfetti(dt); });
    if (S.fish.length) safe(function () { tickFish(dt); });
    safe(function () { tickCoffee(dt); });
    if (S.eqBars.length) safe(function () { tickEq(dt); });
    if (S.audio) safe(function () { tickAudio(dt); });
    safe(function () { tickOrb(dt); });
  };

  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { (S.timers || []).forEach(function (id) { clearTimeout(id); }); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    stopAudio();
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d && d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null; cCold = cHot = null; fwTexCache = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqDelight = {
    fireworks: function () { S && launchFirework(); },
    confetti: function () { S && fireConfetti(S.confCannon); },
    lanterns: function (on) { S && setLanterns(on == null ? !S.lanternsOn : on); },
    coffee: function () { S && pourCoffee(); },
    audio: function () { S && toggleAudio(); },
    state: function () { return S ? { feed: !!S.feed, fish: S.fish.length, fireworks: S.fireworks.length, confetti: S.confetti.length, lanterns: S.lanternsOn, audio: S.audioOn, orb: S.orb && S.orb.ratio } : null; }
  };
})();
