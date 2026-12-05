/* hq-marketing.js — "Marketing & Ads center" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"marketing", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, renderer, toast, esc,
 *         label, interact, QUALITY, rooms / window.__hq.roomsInfo()).
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{marketing:{label,value,unit,trend}, ads:{...}}, today:{orders,sales,target},
 *     events:[{type,at,entity_id,page_id,data:{status}}], fame:{ad,page,...} }
 *
 * Features (all near the marketing/ads rooms, QUALITY-scaled, defensive, clean dispose):
 *  1) ROAS gauge over the ads room (derived from kpi/today ratios; neutral + "—" when unknown).
 *  2) Glowing billboards above the ads room: best ad / best page (feed.fame).
 *  3) 3D "messages funnel": impressions -> messages -> orders near marketing.
 *  4) Campaign status traffic-lights near ads (active/learning/paused from events/kpi).
 *  5) Cost-per-message meter near ads.
 *  6) Rotating audience/reach globe near marketing.
 *  7) Creative wall of procedural canvas post-thumbnails near marketing.
 *  8) A/B race track: two bars race (best ad vs best page, or marketing vs ads kpi).
 *  9) Reach/engagement counter that ticks up on message/engagement events.
 * 10) Interactive marketing kiosk (ctx.interact -> Arabic summary toast) + topbar button and
 *     keyboard "m" to show/hide the whole marketing layer.
 *
 * Low quality: fewer globe points, fewer creative cards, no idle spin on heavy meshes,
 * no glow sprites — everything still renders and shows live data.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "marketing" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) {
    if (v == null) return "—";
    var n = Number(v);
    if (!isFinite(n)) return String(v);
    if (Math.abs(n) >= 1000) return n.toLocaleString("ar-JO");
    return (Math.round(n * 10) / 10).toLocaleString("ar-JO");
  }
  function esc(s) { try { return S.ctx.esc ? S.ctx.esc(String(s)) : String(s); } catch (e) { return String(s); } }

  /* ---------------- small scene helpers ---------------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function bmat(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = false; o.receiveShadow = false; (parent || S.root).add(o); return o; }
  function newCanvas(w, h) { var cv = document.createElement("canvas"); cv.width = w; cv.height = h; return cv; }
  function canvasPlane(w, h, cw, ch, draw) {
    var cv = newCanvas(cw, ch), tex = new S.T.CanvasTexture(cv);
    tex.colorSpace = S.T.SRGBColorSpace; S.disp.push(tex);
    var pm = new S.T.MeshBasicMaterial({ map: tex, transparent: true }); S.disp.push(pm);
    var pl = new S.T.Mesh(geo(new S.T.PlaneGeometry(w, h)), pm);
    var o = { cv: cv, ctx: cv.getContext("2d"), tex: tex, mesh: pl, draw: draw };
    o.redraw = function () { try { draw(o.ctx, cw, ch); tex.needsUpdate = true; } catch (e) {} };
    o.redraw();
    return o;
  }
  function rtl(c) { try { c.direction = "rtl"; } catch (e) {} c.textAlign = "center"; }

  /* ---------------- rooms ---------------- */
  function findRoom(id, fb) {
    var r = null;
    try {
      var all = (window.__hq && window.__hq.roomsInfo && window.__hq.roomsInfo()) || [];
      for (var i = 0; i < all.length; i++) if (all[i] && all[i].id === id) { r = all[i]; break; }
    } catch (e) {}
    if (r && isFinite(r.x0)) return r;
    return fb;
  }
  function center(r) { return { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 }; }
  // corridor-facing z edge of the room, plus outward sign
  function edge(r) {
    var innerPos = r.z0 > 0; // room sits on +z side of corridor
    return { z: innerPos ? r.z0 : r.z1, out: innerPos ? -1 : 1, pos: innerPos };
  }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE;
    S = {
      ctx: ctx, T: T, low: q() === "low", root: new T.Group(),
      disp: [], ui: [], timer: 0, t: 0, feed: null,
      mk: findRoom("marketing", { id: "marketing", x0: -8, x1: -2, z0: 3, z1: 9 }),
      ad: findRoom("ads", { id: "ads", x0: 2, x1: 8, z0: 3, z1: 9 }),
      reachShown: 0, reachTarget: 0, lastEventKey: "", visible: true
    };
    S.root.name = "hq-marketing";
    ctx.scene.add(S.root);

    try {
      buildGauge();
      buildBillboards();
      buildFunnel();
      buildTrafficLights();
      buildCpmMeter();
      buildGlobe();
      buildCreativeWall();
      buildRace();
      buildReachCounter();
      buildKiosk();
      buildHud();
    } catch (e) { /* defensive: whatever built stays, rest skipped */ }

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    addEventListener("hq-feed", S.onFeed);
    fetchFeed();
    S.timer = setInterval(function () {
      if (!window.__hqFeed || Date.now() - (window.__hqFeed.at || 0) > 10000) fetchFeed();
      else if (window.__hqFeed.data) applyFeed(window.__hqFeed.data);
    }, 10000);
  };

  /* ================= 1) ROAS gauge over ads ================= */
  function buildGauge() {
    var T = S.T, c = center(S.ad), e = edge(S.ad);
    var g = new T.Group(); g.position.set(c.x, 2.95, e.z + e.out * 0.1); S.root.add(g);
    var face = canvasPlane(2.2, 1.3, 440, 260, drawGauge);
    face.mesh.rotation.y = e.pos ? Math.PI : 0;
    g.add(face.mesh);
    S.gauge = { grp: g, face: face, val: null };
  }
  function roasValue() {
    var f = S.feed; if (!f) return null;
    var today = f.today || {}, k = f.kpi || {}, ads = k.ads || {}, mk = k.marketing || {};
    // Derive a ratio only from available kpi; never invent spend.
    var sales = num(today.sales);
    var spendProxy = num(ads.value);          // ads kpi as spend proxy (may be messages/clicks)
    if (sales > 0 && spendProxy > 0) return sales / spendProxy;
    // fallback ratio: marketing vs ads kpi magnitude
    if (num(mk.value) > 0 && spendProxy > 0) return num(mk.value) / spendProxy;
    return null;
  }
  function drawGauge(c, w, h) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(14,10,26,.92)"; roundRect(c, 0, 0, w, h, 24); c.fill();
    var cx = w / 2, cy = h - 40, R = 150;
    // arc background
    c.lineWidth = 26; c.lineCap = "round";
    c.strokeStyle = "#2a2140"; c.beginPath(); c.arc(cx, cy, R, Math.PI, 2 * Math.PI); c.stroke();
    var v = S.gauge ? S.gauge.val : null;
    // scale: 0..5x ROAS maps to the half-arc; neutral = center
    var frac = v == null ? 0.5 : Math.max(0, Math.min(1, v / 5));
    var ang = Math.PI + frac * Math.PI;
    var gr = c.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, "#ff6a8a"); gr.addColorStop(0.5, "#ffd36a"); gr.addColorStop(1, "#52e39b");
    c.strokeStyle = v == null ? "#555" : gr;
    c.beginPath(); c.arc(cx, cy, R, Math.PI, ang); c.stroke();
    // needle
    c.strokeStyle = "#fff"; c.lineWidth = 4;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(ang) * (R - 14), cy + Math.sin(ang) * (R - 14)); c.stroke();
    rtl(c);
    c.fillStyle = "#ffd36a"; c.font = "bold 30px system-ui,sans-serif";
    c.fillText("العائد على الإعلان (ROAS)", cx, 44);
    c.fillStyle = "#fff"; c.font = "bold 54px system-ui,sans-serif";
    c.fillText(v == null ? "—" : fmt(v) + "×", cx, cy - 22);
  }

  /* ================= 2) Billboards above ads ================= */
  function buildBillboards() {
    var T = S.T, c = center(S.ad), e = edge(S.ad);
    var g = new T.Group(); g.position.set(c.x, 3.9, c.z); S.root.add(g);
    // two tall glowing signs
    var postM = mat(0x222028, { metalness: 0.4, roughness: 0.5 });
    S.boards = [];
    var dx = [-1.6, 1.6];
    for (var i = 0; i < 2; i++) {
      mesh(geo(new T.CylinderGeometry(0.05, 0.05, 1.0, 8)), postM, c.x + dx[i] - c.x, -0.5, 0, g);
      var bd = canvasPlane(2.6, 1.3, 520, 260, (function (idx) { return function (ct, w, h) { drawBoard(ct, w, h, idx); }; })(i));
      bd.mesh.position.set(dx[i], 0.25, 0);
      g.add(bd.mesh);
      if (!S.low) {
        var glowC = newCanvas(8, 8); var gc = glowC.getContext("2d");
        var rg = gc.createRadialGradient(4, 4, 0, 4, 4, 4); rg.addColorStop(0, "rgba(255,210,120,.9)"); rg.addColorStop(1, "rgba(255,210,120,0)");
        gc.fillStyle = rg; gc.fillRect(0, 0, 8, 8);
        var gt = new T.CanvasTexture(glowC); S.disp.push(gt);
        var sm = new T.SpriteMaterial({ map: gt, transparent: true, depthWrite: false, blending: T.AdditiveBlending, opacity: 0.6 }); S.disp.push(sm);
        var sp = new T.Sprite(sm); sp.scale.set(3.2, 1.8, 1); sp.position.set(dx[i], 0.25, -0.05); g.add(sp);
      }
      S.boards.push(bd);
    }
  }
  function drawBoard(c, w, h, idx) {
    c.clearRect(0, 0, w, h);
    var gr = c.createLinearGradient(0, 0, 0, h);
    if (idx === 0) { gr.addColorStop(0, "#3a1b5a"); gr.addColorStop(1, "#1a0f2e"); }
    else { gr.addColorStop(0, "#0f3550"); gr.addColorStop(1, "#0a1a2e"); }
    c.fillStyle = gr; roundRect(c, 0, 0, w, h, 18); c.fill();
    c.lineWidth = 6; c.strokeStyle = idx === 0 ? "#c58bff" : "#5fd0ff"; roundRect(c, 4, 4, w - 8, h - 8, 16); c.stroke();
    var fame = (S.feed && S.feed.fame) || {};
    var o = idx === 0 ? (fame.ad || fame.best_ad) : (fame.page || fame.best_page);
    var title = idx === 0 ? "أقوى إعلان" : "أفضل صفحة";
    var name = "", val = null;
    if (o && typeof o === "object") { name = o.title || o.name || o.label || ""; val = o.value != null ? o.value : (o.sales != null ? o.sales : o.orders); }
    else if (o != null) name = String(o);
    rtl(c);
    c.fillStyle = idx === 0 ? "#e9c6ff" : "#bfe9ff"; c.font = "bold 34px system-ui,sans-serif";
    c.fillText((idx === 0 ? "🚀 " : "⭐ ") + title, w / 2, 56);
    c.fillStyle = "#fff"; c.font = "bold 44px system-ui,sans-serif";
    var t = name || "لسا ما في بيانات"; if (t.length > 20) t = t.slice(0, 19) + "…";
    c.fillText(t, w / 2, 150);
    if (val != null) { c.fillStyle = "#8ef0b0"; c.font = "32px system-ui,sans-serif"; c.fillText(fmt(val), w / 2, 212); }
  }

  /* ================= 3) Messages funnel ================= */
  function buildFunnel() {
    var T = S.T, c = center(S.mk), e = edge(S.mk);
    var g = new T.Group(); g.position.set(c.x + 1.2, 0, e.z + e.out * 1.4); S.root.add(g);
    var cols = [0x6a8aff, 0xffb15a, 0x52e39b];
    S.funnel = { grp: g, rings: [], labels: [] };
    var widths = [1.4, 1.0, 0.6], ys = [1.9, 1.25, 0.65];
    for (var i = 0; i < 3; i++) {
      var m = mat(cols[i], { transparent: true, opacity: 0.85, emissive: cols[i], emissiveIntensity: 0.25 });
      var cyl = mesh(geo(new T.CylinderGeometry(widths[i] * 0.72, (widths[i + 1 < 3 ? i + 1 : i] || widths[i]) * 0.72, 0.5, S.low ? 10 : 22)), m, 0, ys[i], 0, g);
      var lab = canvasPlane(1.9, 0.5, 380, 100, (function (idx) { return function (ct, w, h) { drawFunnelLabel(ct, w, h, idx); }; })(i));
      lab.mesh.position.set(0, ys[i], widths[i] * 0.72 + 0.02);
      g.add(lab.mesh);
      S.funnel.rings.push(cyl); S.funnel.labels.push(lab);
    }
    var cap = canvasPlane(2.0, 0.42, 420, 90, function (ct, w, h) {
      ct.clearRect(0, 0, w, h); ct.fillStyle = "rgba(10,8,20,.85)"; roundRect(ct, 0, 0, w, h, 14); ct.fill();
      rtl(ct); ct.fillStyle = "#ffd36a"; ct.font = "bold 44px system-ui,sans-serif"; ct.fillText("🧲 قمع الرسائل", w / 2, 62);
    });
    cap.mesh.position.set(0, 2.5, 0.1); g.add(cap.mesh);
  }
  function funnelStages() {
    var f = S.feed || {}, k = f.kpi || {}, mk = k.marketing || {}, today = f.today || {};
    var messages = num(mk.value);
    var orders = num(today.orders);
    // impressions: reach proxy — only derived from available numbers
    var impressions = messages > 0 ? messages * 20 : 0; // placeholder multiplier, clearly derived
    return [
      { label: "ظهور (تقديري)", v: impressions > 0 ? impressions : null },
      { label: "رسائل", v: mk.value != null ? messages : null },
      { label: "طلبات", v: today.orders != null ? orders : null }
    ];
  }
  function drawFunnelLabel(c, w, h, idx) {
    c.clearRect(0, 0, w, h);
    var st = S._funnelStages ? S._funnelStages[idx] : { label: ["ظهور", "رسائل", "طلبات"][idx], v: null };
    c.fillStyle = "rgba(8,6,16,.7)"; roundRect(c, 0, 0, w, h, 14); c.fill();
    rtl(c); c.fillStyle = "#fff"; c.font = "bold 36px system-ui,sans-serif";
    c.fillText(st.label + " : " + fmt(st.v), w / 2, 64);
  }

  /* ================= 4) Campaign traffic lights ================= */
  function buildTrafficLights() {
    var T = S.T, c = center(S.ad), e = edge(S.ad);
    var g = new T.Group(); g.position.set(S.ad.x0 + 0.5, 0, e.z + e.out * 1.2); S.root.add(g);
    var housing = mat(0x15121d, { roughness: 0.6 });
    mesh(geo(new T.BoxGeometry(0.5, 1.5, 0.3)), housing, 0, 1.2, 0, g);
    mesh(geo(new T.CylinderGeometry(0.05, 0.05, 0.9, 6)), housing, 0, 0.45, 0, g);
    var cols = [0x52e39b, 0xffd36a, 0xff6a8a]; // active, learning, paused
    S.lights = [];
    for (var i = 0; i < 3; i++) {
      var m = new T.MeshStandardMaterial({ color: cols[i], emissive: cols[i], emissiveIntensity: 0.15, roughness: 0.4 }); S.disp.push(m);
      var b = mesh(geo(new T.SphereGeometry(0.14, S.low ? 8 : 14, S.low ? 6 : 10)), m, 0, 1.55 - i * 0.35, 0.16, g);
      S.lights.push({ mesh: b, mat: m, base: cols[i] });
    }
    var lab = canvasPlane(1.3, 0.34, 300, 78, function (ct, w, h) {
      ct.clearRect(0, 0, w, h); ct.fillStyle = "rgba(10,8,20,.8)"; roundRect(ct, 0, 0, w, h, 12); ct.fill();
      rtl(ct); ct.fillStyle = "#ffd36a"; ct.font = "bold 36px system-ui,sans-serif"; ct.fillText("حالة الحملات", w / 2, 52);
    });
    lab.mesh.position.set(0, 2.2, 0.18); g.add(lab.mesh);
    S.campaignState = -1;
  }
  function campaignStatus() {
    var f = S.feed; if (!f) return -1;
    var evs = f.events || [];
    for (var i = evs.length - 1; i >= 0; i--) {
      var st = evs[i] && evs[i].data && evs[i].data.status;
      if (st === "active") return 0; if (st === "learning") return 1; if (st === "paused") return 2;
    }
    var ads = (f.kpi && f.kpi.ads) || null;
    if (ads) { var tr = num(ads.trend); return tr > 0 ? 0 : tr < 0 ? 2 : 1; }
    return -1;
  }

  /* ================= 5) Cost-per-message meter ================= */
  function buildCpmMeter() {
    var T = S.T, c = center(S.ad), e = edge(S.ad);
    var face = canvasPlane(1.7, 1.0, 360, 210, drawCpm);
    face.mesh.position.set(S.ad.x1 - 0.5, 1.6, e.z + e.out * 0.08);
    face.mesh.rotation.y = e.pos ? Math.PI : 0;
    S.root.add(face.mesh);
    S.cpm = face;
  }
  function cpmValue() {
    var f = S.feed; if (!f) return null;
    var k = f.kpi || {}, ads = k.ads || {}, mk = k.marketing || {};
    var spendProxy = num(ads.value), messages = num(mk.value);
    if (spendProxy > 0 && messages > 0) return spendProxy / messages;
    return null;
  }
  function drawCpm(c, w, h) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(16,12,28,.92)"; roundRect(c, 0, 0, w, h, 18); c.fill();
    c.lineWidth = 4; c.strokeStyle = "#ffb15a"; roundRect(c, 3, 3, w - 6, h - 6, 15); c.stroke();
    rtl(c); c.fillStyle = "#ffb15a"; c.font = "bold 30px system-ui,sans-serif";
    c.fillText("كلفة الرسالة", w / 2, 50);
    var v = S._cpm;
    c.fillStyle = "#fff"; c.font = "bold 58px system-ui,sans-serif";
    c.fillText(v == null ? "—" : fmt(v), w / 2, 130);
    c.fillStyle = "rgba(255,255,255,.5)"; c.font = "22px system-ui,sans-serif";
    c.fillText("تقديري من الأرقام المتوفرة", w / 2, 180);
  }

  /* ================= 6) Audience / reach globe ================= */
  function buildGlobe() {
    var T = S.T, c = center(S.mk), e = edge(S.mk);
    var g = new T.Group(); g.position.set(S.mk.x0 + 0.7, 1.7, e.z + e.out * 1.2); S.root.add(g);
    var core = mat(0x12304a, { transparent: true, opacity: 0.55, emissive: 0x1a5aa0, emissiveIntensity: 0.3 });
    mesh(geo(new T.SphereGeometry(0.55, S.low ? 12 : 24, S.low ? 10 : 18)), core, 0, 0, 0, g);
    // wire latitude/longitude
    var wire = new T.LineBasicMaterial({ color: 0x5fd0ff, transparent: true, opacity: 0.4 }); S.disp.push(wire);
    var wg = new T.WireframeGeometry(new T.SphereGeometry(0.56, 10, 8)); S.disp.push(wg);
    g.add(new T.LineSegments(wg, wire));
    // audience dots
    var n = S.low ? 40 : 160, pos = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {
      var u = Math.random(), vv = Math.random(), th = 2 * Math.PI * u, ph = Math.acos(2 * vv - 1), r = 0.6;
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = r * Math.cos(ph); pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    var pg = new T.BufferGeometry(); pg.setAttribute("position", new T.BufferAttribute(pos, 3)); S.disp.push(pg);
    var pm = new T.PointsMaterial({ color: 0x8ef0b0, size: 0.04, transparent: true, opacity: 0.9 }); S.disp.push(pm);
    g.add(new T.Points(pg, pm));
    var lab = canvasPlane(1.6, 0.5, 340, 110, drawGlobeLabel);
    lab.mesh.position.set(0, -0.95, 0); g.add(lab.mesh);
    S.globe = { grp: g, label: lab };
  }
  function reachValue() {
    var f = S.feed; if (!f) return null;
    var k = f.kpi || {}, mk = k.marketing || {}, ads = k.ads || {};
    var m = num(mk.value);
    if (m > 0) return Math.round(m * 20);     // reach proxy derived from messages
    if (num(ads.value) > 0) return Math.round(num(ads.value) * 15);
    return null;
  }
  function drawGlobeLabel(c, w, h) {
    c.clearRect(0, 0, w, h); c.fillStyle = "rgba(8,16,28,.85)"; roundRect(c, 0, 0, w, h, 14); c.fill();
    rtl(c); c.fillStyle = "#5fd0ff"; c.font = "bold 30px system-ui,sans-serif"; c.fillText("🌍 الوصول (تقديري)", w / 2, 44);
    c.fillStyle = "#fff"; c.font = "bold 40px system-ui,sans-serif"; c.fillText(fmt(S._reach), w / 2, 92);
  }

  /* ================= 7) Creative wall ================= */
  function buildCreativeWall() {
    var T = S.T, c = center(S.mk), e = edge(S.mk);
    var n = S.low ? 3 : 6, g = new T.Group();
    g.position.set(c.x, 1.7, e.z + e.out * 0.06); g.rotation.y = e.pos ? Math.PI : 0; S.root.add(g);
    S.cards = [];
    var cols = 3, gapx = 0.78, gapy = 0.82;
    for (var i = 0; i < n; i++) {
      var col = i % cols, row = (i / cols) | 0;
      var card = canvasPlane(0.72, 0.72, 240, 240, (function (idx) { return function (ct, w, h) { drawCard(ct, w, h, idx); }; })(i));
      card.mesh.position.set((col - 1) * gapx, (0.5 - row) * gapy, 0);
      g.add(card.mesh);
      S.cards.push(card);
    }
    var lab = canvasPlane(2.0, 0.4, 420, 86, function (ct, w, h) {
      ct.clearRect(0, 0, w, h); ct.fillStyle = "rgba(10,8,20,.82)"; roundRect(ct, 0, 0, w, h, 12); ct.fill();
      rtl(ct); ct.fillStyle = "#ffd36a"; ct.font = "bold 40px system-ui,sans-serif"; ct.fillText("🎨 جدار الإبداع", w / 2, 60);
    });
    lab.mesh.position.set(0, 1.35, 0); g.add(lab.mesh);
  }
  function drawCard(c, w, h, idx) {
    c.clearRect(0, 0, w, h);
    // procedural placeholder "post"
    var hue = (idx * 57 + 200) % 360;
    var gr = c.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "hsl(" + hue + ",60%,45%)"); gr.addColorStop(1, "hsl(" + ((hue + 40) % 360) + ",55%,28%)");
    c.fillStyle = gr; roundRect(c, 6, 6, w - 12, h - 12, 18); c.fill();
    // procedural shapes
    c.globalAlpha = 0.5; c.fillStyle = "#fff";
    for (var s = 0; s < 3; s++) { c.beginPath(); c.arc(40 + s * 70, 70 + ((idx + s) % 3) * 40, 22 + ((idx * 7 + s) % 18), 0, 7); c.fill(); }
    c.globalAlpha = 1;
    // caption bar
    c.fillStyle = "rgba(0,0,0,.4)"; c.fillRect(6, h - 56, w - 12, 50);
    rtl(c); c.fillStyle = "#fff"; c.font = "bold 26px system-ui,sans-serif";
    c.fillText("منشور " + (idx + 1), w / 2, h - 20);
  }

  /* ================= 8) A/B race track ================= */
  function buildRace() {
    var T = S.T;
    // sits in corridor between marketing and ads rooms
    var midx = (center(S.mk).x + center(S.ad).x) / 2;
    var ez = edge(S.ad), zline = ez.z + ez.out * 2.2;
    var g = new T.Group(); g.position.set(midx, 0, zline); S.root.add(g);
    var tkM = mat(0x1a1626, { roughness: 0.9 });
    mesh(geo(new T.BoxGeometry(4.2, 0.05, 1.3)), tkM, 0, 0.03, 0, g);
    var cols = [0xc58bff, 0x5fd0ff];
    S.race = { grp: g, bars: [], pos: [0, 0], target: [0, 0], labels: [] };
    for (var i = 0; i < 2; i++) {
      var m = mat(cols[i], { emissive: cols[i], emissiveIntensity: 0.25 });
      var bar = mesh(geo(new T.BoxGeometry(0.5, 0.4, 0.4)), m, -1.9, 0.25, (i - 0.5) * 0.6, g);
      S.race.bars.push(bar);
      var lab = canvasPlane(1.4, 0.3, 300, 70, (function (idx) { return function (ct, w, h) { drawRaceLabel(ct, w, h, idx); }; })(i));
      lab.mesh.position.set(0, 0.9 + i * 0.36, 0.1); g.add(lab.mesh);
      S.race.labels.push(lab);
    }
    // finish line
    var fl = canvasPlane(0.2, 0.9, 40, 180, function (ct, w, h) { ct.clearRect(0, 0, w, h); for (var y = 0; y < h; y += 20) { ct.fillStyle = (y / 20) % 2 ? "#fff" : "#111"; ct.fillRect(0, y, w, 20); } });
    fl.mesh.position.set(2.0, 0.45, 0); g.add(fl.mesh);
    var title = canvasPlane(2.2, 0.4, 440, 86, function (ct, w, h) { ct.clearRect(0, 0, w, h); ct.fillStyle = "rgba(10,8,20,.82)"; roundRect(ct, 0, 0, w, h, 12); ct.fill(); rtl(ct); ct.fillStyle = "#ffd36a"; ct.font = "bold 38px system-ui,sans-serif"; ct.fillText("🏁 سباق A/B", w / 2, 60); });
    title.mesh.position.set(0, 1.65, 0.1); g.add(title.mesh);
  }
  function raceData() {
    var f = S.feed || {}, fame = f.fame || {}, k = f.kpi || {};
    var a = fame.ad || fame.best_ad, b = fame.page || fame.best_page;
    var av = a && typeof a === "object" ? num(a.value != null ? a.value : a.sales) : 0;
    var bv = b && typeof b === "object" ? num(b.value != null ? b.value : b.sales) : 0;
    if (av <= 0 && bv <= 0) { av = num((k.ads || {}).value); bv = num((k.marketing || {}).value); }
    var mx = Math.max(av, bv, 1);
    return {
      a: { name: (a && (a.title || a.name)) || "الإعلان", frac: av / mx, v: av },
      b: { name: (b && (b.title || b.name)) || "الصفحة", frac: bv / mx, v: bv }
    };
  }
  function drawRaceLabel(c, w, h, idx) {
    c.clearRect(0, 0, w, h);
    var d = S._race || { a: { name: "الإعلان", v: null }, b: { name: "الصفحة", v: null } };
    var e = idx === 0 ? d.a : d.b;
    c.fillStyle = idx === 0 ? "rgba(70,40,110,.8)" : "rgba(20,70,110,.8)"; roundRect(c, 0, 0, w, h, 12); c.fill();
    rtl(c); c.fillStyle = "#fff"; c.font = "bold 30px system-ui,sans-serif";
    var nm = String(e.name); if (nm.length > 14) nm = nm.slice(0, 13) + "…";
    c.fillText(nm + " : " + (e.v == null ? "—" : fmt(e.v)), w / 2, 48);
  }

  /* ================= 9) Reach / engagement counter ================= */
  function buildReachCounter() {
    var T = S.T, c = center(S.mk), e = edge(S.mk);
    var face = canvasPlane(1.8, 0.9, 380, 190, drawCounter);
    face.mesh.position.set(c.x - 1.2, 2.5, e.z + e.out * 0.08);
    face.mesh.rotation.y = e.pos ? Math.PI : 0;
    S.root.add(face.mesh);
    S.counter = face;
  }
  function drawCounter(c, w, h) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(14,10,26,.92)"; roundRect(c, 0, 0, w, h, 18); c.fill();
    c.lineWidth = 4; c.strokeStyle = "#8ef0b0"; roundRect(c, 3, 3, w - 6, h - 6, 15); c.stroke();
    rtl(c); c.fillStyle = "#8ef0b0"; c.font = "bold 28px system-ui,sans-serif";
    c.fillText("📈 تفاعلات مباشرة", w / 2, 50);
    c.fillStyle = "#fff"; c.font = "bold 62px system-ui,sans-serif";
    c.fillText(Math.round(S.reachShown).toLocaleString("ar-JO"), w / 2, 130);
  }
  function engagementTarget() {
    var f = S.feed; if (!f) return 0;
    var evs = f.events || [], n = 0;
    for (var i = 0; i < evs.length; i++) { var ty = evs[i] && evs[i].type; if (ty === "message" || ty === "engagement" || ty === "reach" || ty === "click") n++; }
    var mk = (f.kpi && f.kpi.marketing) || {};
    return n * 1 + num(mk.value);
  }

  /* ================= 10) Kiosk + HUD toggle ================= */
  function buildKiosk() {
    var T = S.T, c = center(S.mk), e = edge(S.mk);
    var g = new T.Group(); g.position.set(c.x + 2.0, 0, e.z + e.out * 1.4); S.root.add(g);
    var bodyM = mat(0x6a3bd0, { emissive: 0x3a1b80, emissiveIntensity: 0.2, roughness: 0.5 });
    mesh(geo(new T.BoxGeometry(0.6, 1.4, 0.4)), bodyM, 0, 0.9, 0, g);
    var scr = canvasPlane(0.5, 0.5, 180, 180, function (ct, w, h) {
      ct.clearRect(0, 0, w, h); var gr = ct.createLinearGradient(0, 0, w, h); gr.addColorStop(0, "#ffd36a"); gr.addColorStop(1, "#ff6a8a");
      ct.fillStyle = gr; roundRect(ct, 8, 8, w - 16, h - 16, 16); ct.fill();
      rtl(ct); ct.fillStyle = "#1a0f2e"; ct.font = "bold 90px system-ui,sans-serif"; ct.fillText("📣", w / 2, h / 2 + 32);
    });
    scr.mesh.position.set(0, 1.25, 0.21); g.add(scr.mesh);
    var pole = mesh(geo(new T.BoxGeometry(0.62, 0.1, 0.42)), mat(0x241a3a), 0, 1.6, 0, g);
    // interactable hit target
    var hit = mesh(geo(new T.BoxGeometry(0.9, 1.9, 0.8)), bmat(0xffffff, { transparent: true, opacity: 0.0 }), 0, 1.0, 0, g);
    S.kiosk = g;
    try { if (S.ctx.interact) S.ctx.interact(hit, kioskSummary, "ملخص التسويق"); } catch (e2) {}
  }
  function kioskSummary() {
    var f = S.feed;
    if (!f) { toast("📣 التسويق: لسا ما وصلت بيانات حيّة"); return; }
    var k = f.kpi || {}, mk = k.marketing || {}, ads = k.ads || {}, today = f.today || {};
    var roas = roasValue(), cpm = cpmValue(), reach = reachValue();
    var parts = [];
    parts.push("رسائل: " + fmt(mk.value));
    parts.push("طلبات اليوم: " + fmt(today.orders));
    parts.push("ROAS: " + (roas == null ? "—" : fmt(roas) + "×"));
    parts.push("كلفة الرسالة: " + fmt(cpm));
    parts.push("الوصول التقديري: " + fmt(reach));
    toast("📣 ملخص التسويق — " + parts.join(" · "));
  }
  function toast(m) { try { S.ctx.toast && S.ctx.toast(m); } catch (e) {} }

  function buildHud() {
    var bar = document.getElementById("topbar");
    if (bar && !document.getElementById("mktToggleBtn")) {
      var b = document.createElement("button");
      b.id = "mktToggleBtn"; b.textContent = "📣"; b.title = "طبقة التسويق والإعلانات (M)";
      b.onclick = function (ev) { ev.stopPropagation(); toggleLayer(); };
      bar.appendChild(b); S.ui.push(b); S.toggleBtn = b;
    }
    S.onKey = function (e) {
      if (!e || e.ctrlKey || e.metaKey || e.altKey) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "m" || e.key === "M" || e.key === " م") toggleLayer();
    };
    window.addEventListener("keydown", S.onKey);
  }
  function toggleLayer() {
    S.visible = !S.visible;
    S.root.visible = S.visible;
    if (S.toggleBtn) S.toggleBtn.style.opacity = S.visible ? "1" : "0.45";
    toast(S.visible ? "📣 طبقة التسويق ظاهرة" : "📣 طبقة التسويق مخفية");
  }

  /* ================= feed ================= */
  function fetchFeed() {
    if (!window.fetch) return;
    var sh = window.__hqFeed;
    if (sh && sh.data && Date.now() - (sh.at || 0) < 9000) return applyFeed(sh.data);
    fetch(FEED_URL, { credentials: "same-origin" })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (j) { applyFeed(j); })
      .catch(function () {});
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    // recompute derived values and redraw data surfaces
    try {
      if (S.gauge) { S.gauge.val = roasValue(); S.gauge.face.redraw(); }
      if (S.boards) S.boards.forEach(function (b) { b.redraw(); });
      S._funnelStages = funnelStages();
      if (S.funnel) {
        var stages = S._funnelStages, mx = 0;
        stages.forEach(function (st) { if (num(st.v) > mx) mx = num(st.v); });
        S.funnel.rings.forEach(function (ring, i) {
          var v = num(stages[i].v), f = mx > 0 ? 0.3 + 0.7 * (v / mx) : 0.5;
          ring.scale.x = ring.scale.z = f;
        });
        S.funnel.labels.forEach(function (l) { l.redraw(); });
      }
      S.campaignState = campaignStatus();
      S._cpm = cpmValue(); if (S.cpm) S.cpm.redraw();
      S._reach = reachValue(); if (S.globe) S.globe.label.redraw();
      S._race = raceData();
      if (S.race) { S.race.target[0] = 3.8 * (S._race.a.frac || 0); S.race.target[1] = 3.8 * (S._race.b.frac || 0); S.race.labels.forEach(function (l) { l.redraw(); }); }
      S.reachTarget = engagementTarget();
    } catch (e) {}
  }

  /* ================= tick / dispose ================= */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    if (!S.visible) return;
    // gauge gentle float
    if (S.gauge && !S.low) S.gauge.grp.position.y = 2.95 + Math.sin(S.t * 0.8) * 0.03;
    // globe spin
    if (S.globe) S.globe.grp.rotation.y += dt * (S.low ? 0.2 : 0.4);
    // traffic lights: pulse the active one, dim others
    if (S.lights) {
      for (var i = 0; i < S.lights.length; i++) {
        var active = i === S.campaignState;
        var pulse = active ? 0.5 + Math.abs(Math.sin(S.t * 3)) * 0.8 : 0.04;
        S.lights[i].mat.emissiveIntensity = pulse;
        S.lights[i].mesh.scale.setScalar(active ? 1.0 + Math.sin(S.t * 3) * 0.08 : 0.8);
      }
    }
    // A/B race easing
    if (S.race) {
      for (var j = 0; j < 2; j++) {
        S.race.pos[j] += (S.race.target[j] - S.race.pos[j]) * Math.min(1, dt * 1.5);
        S.race.bars[j].position.x = -1.9 + S.race.pos[j];
      }
    }
    // reach counter tick-up
    if (S.counter) {
      if (Math.abs(S.reachShown - S.reachTarget) > 0.5) {
        S.reachShown += (S.reachTarget - S.reachShown) * Math.min(1, dt * 1.2);
        S.counter.redraw();
      }
    }
    // kiosk subtle bob
    if (S.kiosk && !S.low) S.kiosk.rotation.y = Math.sin(S.t * 0.5) * 0.15;
  };

  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { if (S.onKey) window.removeEventListener("keydown", S.onKey); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null;
  };

  /* rounded rect helper (shared) */
  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqMarketing = {
    toggle: function () { if (S) toggleLayer(); },
    summary: function () { if (S) kioskSummary(); },
    state: function () { return S ? { visible: S.visible, feed: !!S.feed, campaign: S.campaignState, reach: S.reachTarget } : null; }
  };
})();
