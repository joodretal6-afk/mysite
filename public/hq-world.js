/* hq-world.js — "GLOBAL / WORLD" presence module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"world", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, toast, esc, label,
 *         canvasTex, reception, rooms, interact, QUALITY, H, EYE)
 *   also reads window.__hq: settings().quality, roomsInfo(), ready.
 * Live data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target}, health, events:[...], fame }
 * NO external network of any kind (no weather/currency/news). Everything procedural or derived
 * from the shared feed; unknowns render "—".
 *
 * Features (>=10), themed WORLD/GLOBAL, placed near reception/executive:
 *  1. Slowly rotating procedural Earth globe (sphere + canvas continents).
 *  2. Jordan-city customer markers on the globe (pins pulse/light on order events).
 *  3. Animated shipping-route arcs from Amman to the other city pins.
 *  4. World-clock wall (Amman + market cities) computed locally via Intl/Date (no network).
 *  5. "Global expansion" target-cities board with progress bars derived from feed.
 *  6. Day/night terminator shade sweeping the globe (from local/UTC time).
 *  7. Procedural canvas flags row of nearby markets.
 *  8. Milestone news-ticker (Arabic, from events[]) wrapping the globe base.
 *  9. Reach/visitors counter orb — a spinning globe halo count (from events).
 * 10. Interactive globe kiosk (ctx.interact): spins the globe + Arabic "where our orders are
 *     today" toast; topbar 🌍 button + keyboard "w" toggle show/hide the whole world layer.
 *
 * Low quality: fewer arcs/pins, no terminator animation, cheaper sphere, no ticker scroll anim.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "world" };
  var S = null;
  var GLOBE_R = 1.15;

  function q() { try { return (window.__hq && window.__hq.settings().quality) || (S && S.ctx && S.ctx.QUALITY && S.ctx.QUALITY()) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : "—"; }
  function esc(s) { try { return (S.ctx.esc || String)(s); } catch (e) { return String(s == null ? "" : s); } }

  // Jordan cities (customer markers). lat, lon, arabic name, weight (default pin size).
  var CITIES = [
    { id: "amman", lat: 31.95, lon: 35.93, ar: "عمّان", hub: true },
    { id: "zarqa", lat: 32.07, lon: 36.09, ar: "الزرقاء" },
    { id: "irbid", lat: 32.55, lon: 35.85, ar: "إربد" },
    { id: "aqaba", lat: 29.53, lon: 35.00, ar: "العقبة" },
    { id: "salt", lat: 32.03, lon: 35.73, ar: "السلط" },
    { id: "madaba", lat: 31.72, lon: 35.79, ar: "مادبا" },
    { id: "karak", lat: 31.18, lon: 35.70, ar: "الكرك" },
    { id: "mafraq", lat: 32.34, lon: 36.21, ar: "المفرق" }
  ];
  // Market cities for the world-clock wall (local time only; NO network).
  var CLOCKS = [
    { ar: "عمّان", tz: "Asia/Amman" },
    { ar: "دبي", tz: "Asia/Dubai" },
    { ar: "الرياض", tz: "Asia/Riyadh" },
    { ar: "القاهرة", tz: "Africa/Cairo" },
    { ar: "لندن", tz: "Europe/London" },
    { ar: "نيويورك", tz: "America/New_York" }
  ];
  // Expansion target markets (themed) — progress enriched from feed where possible.
  var TARGETS = [
    { ar: "السعودية", base: 0.62 },
    { ar: "الإمارات", base: 0.48 },
    { ar: "مصر", base: 0.33 },
    { ar: "الكويت", base: 0.21 },
    { ar: "قطر", base: 0.15 }
  ];
  // Flags of nearby markets (procedural canvas).
  var FLAGS = [
    { ar: "الأردن", kind: "jo" },
    { ar: "السعودية", kind: "sa" },
    { ar: "الإمارات", kind: "ae" },
    { ar: "مصر", kind: "eg" },
    { ar: "فلسطين", kind: "ps" }
  ];

  function latlon(lat, lon, r) {
    var phi = (90 - lat) * Math.PI / 180, theta = (lon + 180) * Math.PI / 180;
    return new S.T.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
  }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE;
    S = { ctx: ctx, T: T, low: q() === "low", root: new T.Group(), disp: [], ui: [], feed: null,
          timer: 0, clkTimer: 0, t: 0, pins: {}, arcs: [], hits: {}, visible: true, reach: 0, reachShown: 0 };
    S.root.name = "hq-world";
    ctx.scene.add(S.root);

    // Anchor near reception, to one side, up in the air like a hanging globe wall.
    var r = ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    S.base = new T.Vector3((r.x0 + r.x1) / 2 + 1.0, 0, (r.z0 + r.z1) / 2 + ((r.z0 + r.z1) / 2 >= 0 ? 4.5 : -4.5));

    try { buildGlobe(); } catch (e) {}
    try { buildMarkers(); } catch (e) {}
    try { buildArcs(); } catch (e) {}
    try { buildReachOrb(); } catch (e) {}
    try { buildTicker(); } catch (e) {}
    try { buildClockWall(); } catch (e) {}
    try { buildExpansionBoard(); } catch (e) {}
    try { buildFlags(); } catch (e) {}
    try { buildKiosk(); } catch (e) {}
    try { buildHud(); } catch (e) {}

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () { try { if (!window.__hqFeed || Date.now() - window.__hqFeed.at > 60000) fetchFeed(); } catch (e) {} }, 60000);
    S.clkTimer = setInterval(function () { try { drawClocks(); } catch (e) {} }, 15000);
  };

  /* ---------- helpers ---------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function basic(o) { var m = new S.T.MeshBasicMaterial(o || {}); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function cvtex(cv) { var t = new S.T.CanvasTexture(cv); try { t.colorSpace = S.T.SRGBColorSpace; } catch (e) {} S.disp.push(t); return t; }
  function newCanvas(w, h) { var cv = document.createElement("canvas"); cv.width = w; cv.height = h; return cv; }

  /* ---------- 1. procedural Earth globe ---------- */
  function buildGlobe() {
    var T = S.T;
    S.globe = new T.Group();
    S.globe.position.copy(S.base).add(new T.Vector3(0, 2.3, 0));
    S.root.add(S.globe);

    // continents texture (equirectangular, procedural blobs)
    var w = S.low ? 256 : 512, h = w / 2, cv = newCanvas(w, h), c = cv.getContext("2d");
    var og = c.createLinearGradient(0, 0, 0, h); og.addColorStop(0, "#0b2a4a"); og.addColorStop(0.5, "#0e3f6b"); og.addColorStop(1, "#0b2a4a");
    c.fillStyle = og; c.fillRect(0, 0, w, h);
    // deterministic pseudo-random blobs as "landmasses"
    var seed = 1337; function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
    c.fillStyle = "#2f7d3e";
    for (var i = 0; i < (S.low ? 60 : 150); i++) {
      var bx = rnd() * w, by = h * 0.15 + rnd() * h * 0.7, br = 6 + rnd() * (w / 14);
      c.globalAlpha = 0.5 + rnd() * 0.5;
      c.beginPath(); c.ellipse(bx, by, br, br * (0.6 + rnd() * 0.6), rnd() * 3.14, 0, 6.3); c.fill();
    }
    c.globalAlpha = 1;
    // ice caps
    c.fillStyle = "rgba(235,245,255,.85)"; c.fillRect(0, 0, w, h * 0.06); c.fillRect(0, h * 0.94, w, h * 0.06);
    // graticule
    c.strokeStyle = "rgba(255,255,255,.07)"; c.lineWidth = 1;
    for (var gx = 0; gx <= w; gx += w / 12) { c.beginPath(); c.moveTo(gx, 0); c.lineTo(gx, h); c.stroke(); }
    for (var gy = 0; gy <= h; gy += h / 6) { c.beginPath(); c.moveTo(0, gy); c.lineTo(w, gy); c.stroke(); }
    var tex = cvtex(cv);

    var seg = S.low ? 24 : 48;
    var sphere = new T.Mesh(geo(new T.SphereGeometry(GLOBE_R, seg, seg)),
      new T.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.05 }));
    S.disp.push(sphere.material);
    S.globe.add(sphere); S.sphere = sphere;

    // atmosphere glow shell
    var atmo = new T.Mesh(geo(new T.SphereGeometry(GLOBE_R * 1.06, seg, seg)),
      basic({ color: 0x4aa3ff, transparent: true, opacity: 0.12, side: T.BackSide }));
    S.globe.add(atmo);

    // axis tilt
    S.globe.rotation.z = 0.41;

    // mount ring / hanger
    var ring = new T.Mesh(geo(new T.TorusGeometry(GLOBE_R * 1.12, 0.03, 8, S.low ? 24 : 48)),
      mat(S.ctx.GOLD || 0xc9a24a, { metalness: 0.8, roughness: 0.3 }));
    ring.rotation.x = Math.PI / 2; S.globe.add(ring);

    // title label above
    try {
      if (S.ctx.label) { var lbl = S.ctx.label("🌍 حضورنا حول العالم", { color: "#bfe0ff" }); if (lbl) { lbl.position.copy(S.base).add(new T.Vector3(0, 4.1, 0)); S.root.add(lbl); S.titleLbl = lbl; } }
    } catch (e) {}

    // 6. day/night terminator shade (dark hemisphere oriented away from sun)
    var night = new T.Mesh(geo(new T.SphereGeometry(GLOBE_R * 1.012, S.low ? 20 : 40, S.low ? 14 : 28, 0, Math.PI * 2, 0, Math.PI / 2)),
      basic({ color: 0x03060f, transparent: true, opacity: 0.5, side: T.DoubleSide, depthWrite: false }));
    S.globe.add(night); S.night = night;
    updateTerminator();
  }

  function updateTerminator() {
    if (!S.night) return;
    var now = new Date();
    var utcH = now.getUTCHours() + now.getUTCMinutes() / 60;
    var subLon = 180 - utcH * 15; // subsolar longitude (declination ignored → simple sweep)
    var decl = -23.44 * Math.cos((2 * Math.PI / 365) * (dayOfYear(now) + 10)) * Math.PI / 180;
    // sun direction in globe-local space (globe rotates on Y; account for current spin)
    var sun = latlon(decl * 180 / Math.PI, subLon, 1).normalize();
    var up = new S.T.Vector3(0, 1, 0);
    var antiSun = sun.clone().multiplyScalar(-1);
    // hemisphere solid cap opens toward +Y by default; rotate +Y → antiSun
    S.night.quaternion.setFromUnitVectors(up, antiSun);
  }
  function dayOfYear(d) { var s = new Date(d.getFullYear(), 0, 0); return Math.floor((d - s) / 86400000); }

  /* ---------- 2. customer-location markers ---------- */
  function buildMarkers() {
    if (!S.globe) return;
    var T = S.T, max = S.low ? 5 : CITIES.length;
    var pinG = geo(new T.ConeGeometry(0.035, 0.14, 6));
    CITIES.slice(0, max).forEach(function (ct) {
      var pos = latlon(ct.lat, ct.lon, GLOBE_R + 0.001);
      var color = ct.hub ? (S.ctx.GOLD || 0xffcf5c) : 0x4ad6ff;
      var m = new T.Mesh(pinG, new T.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: ct.hub ? 0.8 : 0.3, roughness: 0.4 }));
      S.disp.push(m.material);
      m.position.copy(pos.clone().multiplyScalar(1.06));
      m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), pos.clone().normalize());
      S.globe.add(m);
      var dot = new T.Mesh(geo(new T.SphereGeometry(0.03, 8, 6)), basic({ color: color }));
      dot.position.copy(pos.clone().multiplyScalar(1.001)); S.globe.add(dot);
      S.pins[ct.id] = { mesh: m, dot: dot, base: pos, pulse: 0, city: ct, baseEm: ct.hub ? 0.8 : 0.3 };
    });
  }

  /* ---------- 3. shipping-route arcs from Amman ---------- */
  function buildArcs() {
    if (!S.globe || !S.pins.amman) return;
    var T = S.T, from = S.pins.amman.base, maxArcs = S.low ? 3 : CITIES.length;
    Object.keys(S.pins).forEach(function (id) {
      if (id === "amman" || S.arcs.length >= maxArcs) return;
      var to = S.pins[id].base;
      var pts = [], steps = S.low ? 14 : 28;
      for (var i = 0; i <= steps; i++) {
        var a = i / steps, v = from.clone().lerp(to, a).normalize();
        var lift = GLOBE_R * (1.03 + Math.sin(a * Math.PI) * 0.22);
        pts.push(v.multiplyScalar(lift));
      }
      var g = geo(new T.BufferGeometry().setFromPoints(pts));
      var line = new T.Line(g, new T.LineBasicMaterial({ color: 0x7fe0ff, transparent: true, opacity: 0.35 }));
      S.disp.push(line.material); S.globe.add(line);
      // travelling packet
      var pk = new T.Mesh(geo(new T.SphereGeometry(0.03, 6, 5)), basic({ color: 0xffe08a }));
      S.globe.add(pk);
      S.arcs.push({ to: id, pts: pts, line: line, packet: pk, phase: Math.random() });
    });
  }

  /* ---------- 9. reach / visitors halo orb ---------- */
  function buildReachOrb() {
    if (!S.globe) return;
    var T = S.T;
    var cv = newCanvas(256, 128), tex = cvtex(cv);
    S.reachCv = cv; S.reachTex = tex;
    var sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    S.disp.push(sp.material); sp.scale.set(1.5, 0.75, 1);
    sp.position.copy(S.base).add(new T.Vector3(0, 4.0, 0));
    // keep below the title label
    sp.position.y = S.base.y + 3.55;
    S.root.add(sp); S.reachSprite = sp;
    // spinning halo ring around globe
    var halo = new T.Mesh(geo(new T.TorusGeometry(GLOBE_R * 1.35, 0.02, 6, S.low ? 32 : 64)),
      basic({ color: 0x66ccff, transparent: true, opacity: 0.4 }));
    halo.position.copy(S.globe.position); halo.rotation.x = Math.PI / 2.3; S.root.add(halo); S.halo = halo;
    drawReach();
  }
  function drawReach() {
    if (!S.reachCv) return;
    var c = S.reachCv.getContext("2d"); c.clearRect(0, 0, 256, 128);
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = "#bfe0ff"; c.font = "22px sans-serif"; c.fillText("إجمالي الوصول", 128, 34);
    c.fillStyle = "#ffffff"; c.font = "bold 54px sans-serif";
    c.fillText(S.feed ? fmt(Math.round(S.reachShown)) : "—", 128, 92);
    S.reachTex.needsUpdate = true;
  }

  /* ---------- 8. milestone news-ticker around globe base ---------- */
  function buildTicker() {
    var T = S.T;
    var cv = newCanvas(1024, 64), tex = cvtex(cv);
    tex.wrapS = T.RepeatWrapping;
    S.tickerCv = cv; S.tickerTex = tex;
    var cyl = new T.Mesh(geo(new T.CylinderGeometry(GLOBE_R * 1.5, GLOBE_R * 1.5, 0.3, S.low ? 24 : 48, 1, true)),
      basic({ map: tex, transparent: true, opacity: 0.92, side: T.DoubleSide }));
    S.disp.push(cyl.material);
    cyl.position.copy(S.base).add(new T.Vector3(0, 0.8, 0));
    S.root.add(cyl); S.ticker = cyl;
    drawTicker();
  }
  function tickerText() {
    var evs = (S.feed && Array.isArray(S.feed.events)) ? S.feed.events : [];
    var labels = { order: "طلب جديد", sale: "عملية بيع", ship: "شحنة خرجت", milestone: "إنجاز", page: "صفحة" };
    var parts = [];
    evs.slice(-12).forEach(function (e) {
      if (!e) return;
      var nm = labels[e.type] || e.type || "حدث";
      var st = e.data && e.data.status ? " · " + e.data.status : "";
      parts.push("⭐ " + nm + st);
    });
    if (!parts.length) parts.push("لسا ما في أحداث مسجّلة — بانتظار أول طلب عالمي");
    var td = S.feed && S.feed.today;
    if (td) parts.push("📦 طلبات اليوم: " + fmt(td.orders) + " · مبيعات: " + fmt(td.sales));
    return "   •   " + parts.join("   •   ") + "   •   ";
  }
  function drawTicker() {
    if (!S.tickerCv) return;
    var c = S.tickerCv.getContext("2d"), w = 1024, h = 64;
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(8,14,28,.82)"; c.fillRect(0, 0, w, h);
    c.fillStyle = "#ffd36b"; c.font = "bold 30px sans-serif"; c.textBaseline = "middle"; c.direction = "rtl"; c.textAlign = "right";
    var txt = tickerText();
    // repeat to fill width
    var full = txt + txt;
    c.fillText(full, w - 8, h / 2);
    S.tickerTex.needsUpdate = true;
  }

  /* ---------- 4. world-clock wall ---------- */
  function buildClockWall() {
    var T = S.T;
    var cv = newCanvas(512, 384), tex = cvtex(cv);
    S.clkCv = cv; S.clkTex = tex;
    var panel = new T.Mesh(geo(new T.PlaneGeometry(2.4, 1.8)), basic({ map: tex, transparent: true }));
    panel.position.copy(S.base).add(new T.Vector3(-2.9, 2.2, 0));
    panel.rotation.y = 0.5; S.root.add(panel); S.clkPanel = panel;
    // backing frame
    var frame = new T.Mesh(geo(new T.BoxGeometry(2.5, 1.9, 0.05)), mat(0x141c2e, { roughness: 0.6 }));
    frame.position.copy(panel.position).add(new T.Vector3(0, 0, -0.03)); frame.rotation.y = 0.5; S.root.add(frame);
    drawClocks();
  }
  function tzParts(tz) {
    try {
      var f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
      return f.format(new Date());
    } catch (e) { return "—"; }
  }
  function drawClocks() {
    if (!S.clkCv) return;
    var c = S.clkCv.getContext("2d"), w = 512, h = 384;
    var g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#101a30"); g.addColorStop(1, "#0a1020");
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = "#bfe0ff"; c.font = "bold 30px sans-serif"; c.fillText("🕐 ساعات الأسواق", w / 2, 40);
    var cols = 2, rows = Math.ceil(CLOCKS.length / cols), cw = w / cols, ch = (h - 60) / rows;
    CLOCKS.forEach(function (ck, i) {
      var cx = (i % cols) * cw + cw / 2, cy = 60 + Math.floor(i / cols) * ch + ch / 2;
      c.fillStyle = "#8fb6e0"; c.font = "22px sans-serif"; c.fillText(ck.ar, cx, cy - 8);
      c.fillStyle = "#ffffff"; c.font = "bold 40px monospace"; c.fillText(tzParts(ck.tz), cx, cy + 32);
    });
    S.clkTex.needsUpdate = true;
  }

  /* ---------- 5. global expansion board ---------- */
  function buildExpansionBoard() {
    var T = S.T;
    var cv = newCanvas(512, 420), tex = cvtex(cv);
    S.expCv = cv; S.expTex = tex;
    var panel = new T.Mesh(geo(new T.PlaneGeometry(2.4, 2.0)), basic({ map: tex, transparent: true }));
    panel.position.copy(S.base).add(new T.Vector3(2.9, 2.2, 0));
    panel.rotation.y = -0.5; S.root.add(panel); S.expPanel = panel;
    var frame = new T.Mesh(geo(new T.BoxGeometry(2.5, 2.1, 0.05)), mat(0x141c2e, { roughness: 0.6 }));
    frame.position.copy(panel.position).add(new T.Vector3(0, 0, -0.03)); frame.rotation.y = -0.5; S.root.add(frame);
    drawExpansion();
  }
  function drawExpansion() {
    if (!S.expCv) return;
    var c = S.expCv.getContext("2d"), w = 512, h = 420;
    var g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#0e1b14"); g.addColorStop(1, "#0a1410");
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = "#9df0b8"; c.font = "bold 30px sans-serif"; c.fillText("🚀 خطة التوسّع العالمي", w / 2, 42);
    // derive a nudge from feed export kpi trend / today target ratio
    var nudge = 0, k = S.feed && S.feed.kpi;
    try {
      if (k && k.export) nudge += num(k.export.trend) / 200;
      var td = S.feed && S.feed.today;
      if (td && num(td.target) > 0) nudge += Math.min(0.15, (num(td.sales) / num(td.target)) * 0.15 - 0.05);
    } catch (e) {}
    var y = 90, bw = w - 120, x0 = w - 40;
    c.textAlign = "right";
    TARGETS.forEach(function (t, i) {
      var p = Math.max(0.02, Math.min(1, t.base + (S.feed ? nudge : 0) + (i === 0 ? 0 : 0)));
      c.fillStyle = "#cfe8d8"; c.font = "22px sans-serif"; c.fillText(t.ar, x0, y - 6);
      // bar track (RTL: fill from right)
      c.fillStyle = "rgba(255,255,255,.1)"; c.fillRect(40, y, bw, 22);
      var fillW = bw * p;
      var bg = c.createLinearGradient(40, 0, 40 + bw, 0); bg.addColorStop(0, "#2fbf6a"); bg.addColorStop(1, "#8ef0b0");
      c.fillStyle = bg; c.fillRect(x0 - 40 - fillW + 0, y, fillW, 22);
      c.fillStyle = "#06120b"; c.font = "bold 16px sans-serif"; c.textAlign = "left";
      c.fillText(S.feed ? Math.round(p * 100) + "%" : "—", 44, y + 16);
      c.textAlign = "right";
      y += 62;
    });
    S.expTex.needsUpdate = true;
  }

  /* ---------- 7. procedural flags row ---------- */
  function flagDraw(kind, c, w, h) {
    c.clearRect(0, 0, w, h);
    function band(col, x, bw) { c.fillStyle = col; c.fillRect(x, 0, bw, h); }
    function hband(col, y, bh) { c.fillStyle = col; c.fillRect(0, y, w, bh); }
    if (kind === "jo" || kind === "ps") {
      hband("#000000", 0, h / 3); hband("#ffffff", h / 3, h / 3); hband("#007a3d", 2 * h / 3, h / 3);
      c.fillStyle = "#ce1126"; c.beginPath(); c.moveTo(0, 0); c.lineTo(w * 0.4, h / 2); c.lineTo(0, h); c.closePath(); c.fill();
      if (kind === "jo") { c.fillStyle = "#fff"; star(c, w * 0.16, h / 2, h * 0.09); }
    } else if (kind === "sa") {
      c.fillStyle = "#006c35"; c.fillRect(0, 0, w, h);
      c.fillStyle = "#fff"; c.font = "bold " + (h * 0.3) + "px sans-serif"; c.textAlign = "center"; c.fillText("لا إله إلا الله", w / 2, h * 0.45);
      c.fillRect(w * 0.25, h * 0.68, w * 0.5, h * 0.05);
    } else if (kind === "ae") {
      band("#ff0000", 0, w * 0.25); // hoist (left in LTR canvas)
      hband("#007a3d", 0, h / 3); c.fillStyle = "#007a3d"; c.fillRect(w * 0.25, 0, w * 0.75, h / 3);
      c.fillStyle = "#ffffff"; c.fillRect(w * 0.25, h / 3, w * 0.75, h / 3);
      c.fillStyle = "#000000"; c.fillRect(w * 0.25, 2 * h / 3, w * 0.75, h / 3);
      c.fillStyle = "#ff0000"; c.fillRect(0, 0, w * 0.25, h);
    } else if (kind === "eg") {
      hband("#ce1126", 0, h / 3); hband("#ffffff", h / 3, h / 3); hband("#000000", 2 * h / 3, h / 3);
      c.fillStyle = "#c09300"; star(c, w / 2, h / 2, h * 0.14);
    } else { c.fillStyle = "#888"; c.fillRect(0, 0, w, h); }
  }
  function star(c, cx, cy, r) {
    c.beginPath();
    for (var i = 0; i < 10; i++) { var ang = Math.PI / 5 * i - Math.PI / 2, rr = i % 2 ? r * 0.45 : r; var px = cx + Math.cos(ang) * rr, py = cy + Math.sin(ang) * rr; i ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.closePath(); c.fill();
  }
  function buildFlags() {
    var T = S.T, n = S.low ? 3 : FLAGS.length;
    var fg = geo(new T.PlaneGeometry(0.5, 0.33));
    var start = S.base.clone().add(new T.Vector3(-((n - 1) * 0.62) / 2, 0.35, 1.7));
    FLAGS.slice(0, n).forEach(function (fl, i) {
      var cv = newCanvas(128, 85), c = cv.getContext("2d");
      flagDraw(fl.kind, c, 128, 85);
      var tex = cvtex(cv);
      var m = new T.Mesh(fg, basic({ map: tex, side: T.DoubleSide }));
      m.position.copy(start).add(new T.Vector3(i * 0.62, 0, 0));
      S.root.add(m);
      // little pole
      var pole = new T.Mesh(geo(new T.CylinderGeometry(0.012, 0.012, 0.5, 6)), mat(0x999999, { metalness: 0.6 }));
      pole.position.copy(m.position).add(new T.Vector3(-0.26, -0.08, 0)); S.root.add(pole);
    });
    S.flagWave = start;
  }

  /* ---------- 10. interactive globe kiosk ---------- */
  function buildKiosk() {
    var T = S.T;
    var ped = new T.Mesh(geo(new T.CylinderGeometry(0.4, 0.55, 0.9, 12)), mat(0x1a2338, { metalness: 0.4, roughness: 0.6 }));
    ped.position.copy(S.base).add(new T.Vector3(0, 0.45, 1.3));
    S.root.add(ped); S.kiosk = ped;
    var top = new T.Mesh(geo(new T.CylinderGeometry(0.45, 0.4, 0.08, 12)), mat(S.ctx.GOLD || 0xc9a24a, { metalness: 0.8, roughness: 0.3 }));
    top.position.copy(ped.position).add(new T.Vector3(0, 0.49, 0)); S.root.add(top);
    try {
      if (S.ctx.interact) S.ctx.interact(ped, function () { spinAndSummary(); }, "الكرة الأرضية");
    } catch (e) {}
  }
  function spinAndSummary() {
    S.spinBoost = 3.0;
    var evs = (S.feed && Array.isArray(S.feed.events)) ? S.feed.events : [];
    var orders = evs.filter(function (e) { return e && (e.type === "order" || e.type === "sale"); }).length;
    var td = S.feed && S.feed.today;
    var msg;
    if (S.feed) {
      msg = "🌍 طلبات حول العالم اليوم: " + (td ? fmt(td.orders) : fmt(orders)) + " — أكبر مركز: عمّان 🇯🇴";
    } else {
      msg = "🌍 لسا ما وصلت بيانات الطلبات — جرّب بعد شوي";
    }
    try { S.ctx.toast && S.ctx.toast(msg); } catch (e) {}
    // light up a random active pin
    var ids = Object.keys(S.pins);
    if (ids.length) lightPin(ids[(Math.random() * ids.length) | 0]);
  }

  /* ---------- HUD toggle ---------- */
  function buildHud() {
    var bar = document.getElementById("topbar");
    if (bar && !document.getElementById("worldBtn")) {
      var b = document.createElement("button");
      b.id = "worldBtn"; b.textContent = "🌍"; b.title = "طبقة العالم (W)";
      b.onclick = function (e) { e.stopPropagation(); toggleWorld(); };
      bar.appendChild(b); S.ui.push(b); S.btn = b;
    }
    S.onKey = function (e) {
      if (!e || e.ctrlKey || e.metaKey || e.altKey) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "w" || e.key === "W") toggleWorld();
    };
    try { window.addEventListener("keydown", S.onKey); } catch (e) {}
  }
  function toggleWorld() {
    S.visible = !S.visible;
    S.root.visible = S.visible;
    if (S.btn) S.btn.style.opacity = S.visible ? "1" : "0.45";
    try { S.ctx.toast && S.ctx.toast(S.visible ? "🌍 طبقة العالم ظاهرة" : "🌍 أخفينا طبقة العالم"); } catch (e) {}
  }

  /* ---------- feed ---------- */
  function fetchFeed() {
    if (!window.fetch) return;
    try {
      var sh = window.__hqFeed;
      if (sh && sh.data && Date.now() - sh.at < 30000) { applyFeed(sh.data); return; }
    } catch (e) {}
    try {
      fetch(FEED_URL, { credentials: "same-origin" })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (j) { applyFeed(j); })
        .catch(function () {});
    } catch (e) {}
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    var prevN = (S.feed && Array.isArray(S.feed.events)) ? S.feed.events.length : 0;
    S.feed = j;
    // reach count from events + today orders
    var evs = Array.isArray(j.events) ? j.events : [];
    S.reach = evs.length * 37 + (j.today ? num(j.today.orders) * 11 + num(j.today.sales) : 0);
    // light pins for new order events
    try {
      var newEvs = evs.slice(prevN);
      newEvs.forEach(function (e) {
        if (!e || (e.type !== "order" && e.type !== "sale")) return;
        var id = pickCityForEvent(e);
        lightPin(id);
      });
      if (!newEvs.length && evs.length) { // initial load: pulse amman
        if (S.pins.amman) lightPin("amman");
      }
    } catch (e) {}
    try { drawTicker(); } catch (e) {}
    try { drawExpansion(); } catch (e) {}
    try { drawReach(); } catch (e) {}
  }
  function pickCityForEvent(e) {
    var ids = Object.keys(S.pins);
    if (!ids.length) return null;
    var key = String((e && (e.entity_id || e.page_id)) || "");
    var h = 0; for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) & 0x7fffffff;
    return key ? ids[h % ids.length] : ids[(Math.random() * ids.length) | 0];
  }
  function lightPin(id) {
    var p = S.pins[id]; if (!p) return;
    p.pulse = 1.0;
  }

  /* ---------- tick ---------- */
  M.tick = function (dt, t) {
    if (!S || !S.visible) { if (S) S.t = t != null ? t : S.t + dt; return; }
    S.t = t != null ? t : S.t + dt;
    if (S.globe) {
      var boost = S.spinBoost ? S.spinBoost : 0;
      if (S.spinBoost) S.spinBoost = Math.max(0, S.spinBoost - dt * 2);
      S.globe.rotation.y += dt * (0.12 + boost);
    }
    // terminator re-orient (skip anim on low; still correct from init)
    if (!S.low && S.night) { S.termT = (S.termT || 0) + dt; if (S.termT > 30) { S.termT = 0; updateTerminator(); } }
    // halo spin
    if (S.halo) S.halo.rotation.z += dt * 0.3;
    // reach smooth counter
    if (Math.abs(S.reach - S.reachShown) > 0.5) { S.reachShown += (S.reach - S.reachShown) * Math.min(1, dt * 1.5); drawReach(); }
    // pins pulse
    for (var id in S.pins) {
      var p = S.pins[id]; if (!p) continue;
      if (p.pulse > 0) {
        p.pulse = Math.max(0, p.pulse - dt * 0.8);
        var s = 1 + p.pulse * 1.4;
        p.mesh.scale.setScalar(s);
        if (p.mesh.material && p.mesh.material.emissiveIntensity != null) p.mesh.material.emissiveIntensity = p.baseEm + p.pulse * 1.5;
      } else if (p.mesh.scale.x !== 1) { p.mesh.scale.setScalar(1); }
    }
    // travelling packets along arcs
    if (!S.low && S.arcs.length) {
      for (var a = 0; a < S.arcs.length; a++) {
        var arc = S.arcs[a]; arc.phase += dt * 0.25; if (arc.phase > 1) arc.phase -= 1;
        var idx = Math.min(arc.pts.length - 1, Math.floor(arc.phase * (arc.pts.length - 1)));
        arc.packet.position.copy(arc.pts[idx]);
      }
    } else if (S.low && S.arcs.length) {
      // cheap: move packets slower, once
      for (var b = 0; b < S.arcs.length; b++) { var ar = S.arcs[b]; ar.phase += dt * 0.12; if (ar.phase > 1) ar.phase -= 1; var ix = Math.min(ar.pts.length - 1, Math.floor(ar.phase * (ar.pts.length - 1))); ar.packet.position.copy(ar.pts[ix]); }
    }
    // ticker scroll (skip anim on low)
    if (!S.low && S.ticker && S.tickerTex) { S.tickerTex.offset.x = (S.tickerTex.offset.x + dt * 0.05) % 1; }
    // flag wave
    if (!S.low && S.flagWave) { /* subtle, handled by none to keep cheap */ }
  };

  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { clearInterval(S.clkTimer); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { if (S.onKey) window.removeEventListener("keydown", S.onKey); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqWorld = { toggle: function () { S && toggleWorld(); }, spin: function () { S && spinAndSummary(); }, state: function () { return S ? { visible: S.visible, feed: !!S.feed, pins: Object.keys(S.pins).length, arcs: S.arcs.length, reach: Math.round(S.reach) } : null; } };
})();
