/* hq-ops.js — "Operations Control" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"ops", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, toast, esc, label, canvasTex,
 *         rooms, reception, CZ, H, EYE, GOLD, QUALITY()). Also reads window.__hq + the shared hq-feed event.
 * Live data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target}, health:"good|warn|bad",
 *     open_handoffs, fame, events:[{type,at,entity_id,page_id,data:{status}}] }
 * A logistics / ops war-room: low-stock beacons, Jordan delivery map with trucks, incomplete-orders
 * board, COD money tower, returns siren, daily target ring, war-room health globe, SLA timer panel,
 * courier performance board, and a revenue-today pillar. Arabic RTL. Procedural geometry only.
 * Low quality: fewer segments, fewer trucks, no heavy per-frame redraws.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "ops" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : String(v == null ? "—" : v); }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = q() === "low";
    S = {
      ctx: ctx, T: T, low: low, root: new T.Group(), disp: [], feed: null,
      timer: 0, t: 0, rooms: [], boards: [], trucks: [], seenEvents: {},
      lastEventAt: 0, returnPulse: 0, newOrderPulse: 0,
      tmpV: new T.Vector3()
    };
    S.root.name = "hq-ops";
    ctx.scene.add(S.root);
    try {
      var rr = (ctx.rooms && ctx.rooms.length ? ctx.rooms : (window.__hq && window.__hq.roomsInfo && window.__hq.roomsInfo())) || [];
      S.rooms = rr.filter(function (r) { return r && r.id; });
    } catch (e) { S.rooms = []; }

    try { buildBeacons(); } catch (e) {}
    try { buildDeliveryMap(); } catch (e) {}
    try { buildQueueBoard(); } catch (e) {}
    try { buildCodTower(); } catch (e) {}
    try { buildReturnsSiren(); } catch (e) {}
    try { buildTargetRing(); } catch (e) {}
    try { buildHealthGlobe(); } catch (e) {}
    try { buildSlaPanel(); } catch (e) {}
    try { buildCourierBoard(); } catch (e) {}
    try { buildRevenuePillar(); } catch (e) {}

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () {
      try { if (!window.__hqFeed || Date.now() - window.__hqFeed.at > 10000) fetchFeed(); } catch (e) {}
    }, 10000);
  };

  /* ---------------- small builders ---------------- */
  function matS(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function matB(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); (parent || S.root).add(o); return o; }

  function room(id) {
    for (var i = 0; i < S.rooms.length; i++) if (S.rooms[i].id === id) return S.rooms[i];
    return null;
  }
  // first room that exists from a priority list, else a fallback box
  function roomAny(ids, fb) {
    for (var i = 0; i < ids.length; i++) { var r = room(ids[i]); if (r) return r; }
    return fb || { id: "_", x0: -4, x1: 4, z0: 3, z1: 7, side: 1, door: { x: 0, z: 3 } };
  }
  // a point in the corridor just outside a room's door
  function corridorAt(r) {
    var cz = typeof S.ctx.CZ === "number" ? S.ctx.CZ : 3.5;
    var x = r.door && typeof r.door.x === "number" ? r.door.x : (r.x0 + r.x1) / 2;
    var side = r.side || (r.z0 > 0 ? 1 : -1);
    return { x: x, z: (cz - 0.6) * (side > 0 ? 1 : -1), side: side };
  }
  function doorY() { var h = typeof S.ctx.H === "number" ? S.ctx.H : 3.2; return h; }

  // dynamic canvas board on a vertical plane facing the corridor
  function makeBoard(w, h, pxW, pxH, x, y, z, side) {
    var T = S.T, cv = document.createElement("canvas"); cv.width = pxW; cv.height = pxH;
    var tex = new T.CanvasTexture(cv); try { tex.colorSpace = T.SRGBColorSpace; } catch (e) {}
    S.disp.push(tex);
    var pm = new T.MeshBasicMaterial({ map: tex, transparent: true }); S.disp.push(pm);
    var pl = new T.Mesh(geo(new T.PlaneGeometry(w, h)), pm);
    pl.position.set(x, y, z);
    pl.rotation.y = side > 0 ? Math.PI : 0; // face into the corridor (toward center)
    S.root.add(pl);
    var b = { cv: cv, ctx2d: cv.getContext("2d"), tex: tex, w: pxW, h: pxH, mesh: pl };
    S.boards.push(b);
    return b;
  }
  function bgPanel(c, x0, y0, w, h, col1, col2) {
    var g = c.createLinearGradient(x0, y0, x0, y0 + h); g.addColorStop(0, col1); g.addColorStop(1, col2);
    c.fillStyle = g; c.fillRect(x0, y0, w, h);
  }

  /* =============================================================
     1) LOW-STOCK BEACONS above the warehouse door
     ============================================================= */
  function buildBeacons() {
    var r = roomAny(["warehouse", "procurement"]);
    var cp = corridorAt(r), y = doorY() - 0.35;
    var housing = matS(0x22262e, { metalness: 0.5, roughness: 0.4 });
    var g = geo(new S.T.SphereGeometry(S.low ? 0.14 : 0.16, S.low ? 8 : 14, S.low ? 6 : 10));
    var grp = new S.T.Group(); grp.position.set(cp.x, y, cp.z); S.root.add(grp);
    mesh(geo(new S.T.CylinderGeometry(0.2, 0.22, 0.12, 10)), housing, 0, 0.14, 0, grp);
    var lm = new S.T.MeshBasicMaterial({ color: 0xff3326, transparent: true, opacity: 0.2 }); S.disp.push(lm);
    var bulb = mesh(g, lm, 0, 0, 0, grp);
    var pl = null;
    try { pl = new S.T.PointLight(0xff2a1a, 0, 6); pl.position.set(cp.x, y, cp.z); S.root.add(pl); } catch (e) {}
    S.beacon = { grp: grp, bulb: bulb, mat: lm, light: pl, low: false, lbl: null, room: r };
    // label
    try {
      if (S.ctx.label) { var l = S.ctx.label("مخزون منخفض ⚠️", { color: "#ff6b5e" }); if (l) { l.position.set(cp.x, y + 0.45, cp.z); l.visible = false; S.root.add(l); S.beacon.lbl = l; } }
    } catch (e) {}
  }
  function updateBeacons() {
    if (!S.beacon) return;
    var k = S.feed && S.feed.kpi && S.feed.kpi[S.beacon.room.id];
    // low if value small or trend strongly negative (defensive heuristic)
    var low = false;
    if (k) { var v = num(k.value), tr = num(k.trend); low = (v > 0 && v < 10) || tr <= -15; }
    S.beacon.low = low;
    if (S.beacon.lbl) S.beacon.lbl.visible = low;
  }

  /* =============================================================
     2) JORDAN DELIVERY MAP near shipping, with little trucks
     ============================================================= */
  function buildDeliveryMap() {
    var T = S.T, r = roomAny(["shipping", "export"]);
    var cp = corridorAt(r);
    // wall-mounted map board
    var mapW = 2.6, mapH = 1.8, y = 1.9;
    var b = makeBoard(mapW, mapH, 512, 360, cp.x, y, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side);
    S.map = { board: b, cp: cp, w: mapW, h: mapH, y: y, side: cp.side };
    // city dots (normalized positions on the map, Jordan-ish layout)
    S.cities = [
      { n: "عمّان", u: 0.42, v: 0.46 }, { n: "إربد", u: 0.5, v: 0.2 },
      { n: "الزرقاء", u: 0.52, v: 0.4 }, { n: "العقبة", u: 0.3, v: 0.9 },
      { n: "الكرك", u: 0.36, v: 0.66 }, { n: "المفرق", u: 0.66, v: 0.28 }
    ];
    S.origin = { u: 0.42, v: 0.46 }; // trucks depart from Amman hub
    drawDeliveryMap();
    // truck meshes (3D, travel along the wall plane in front of the map)
    var cap = S.low ? 2 : 5;
    S.truckGeoBody = geo(new T.BoxGeometry(0.1, 0.07, 0.16));
    S.truckGeoCab = geo(new T.BoxGeometry(0.08, 0.06, 0.06));
    S.truckMat = matS(0xf3cf6b, { metalness: 0.3, roughness: 0.5 });
    S.truckMatCab = matS(0xffffff);
    for (var i = 0; i < cap; i++) {
      var g = new T.Group();
      mesh(S.truckGeoBody, S.truckMat, 0, 0, 0, g);
      mesh(S.truckGeoCab, S.truckMatCab, 0, 0.01, 0.1, g);
      g.visible = false; S.root.add(g);
      S.trucks.push({ g: g, active: false, prog: 0, from: new T.Vector3(), to: new T.Vector3(), speed: 0.4 });
    }
  }
  function mapPoint(u, v) {
    // map normalized (u,v) on the map plane to a world position just in front of the board
    var S0 = S.map, half = 0.04;
    var localX = (u - 0.5) * S0.w, localY = (0.5 - v) * S0.h;
    var faceX = S0.side > 0 ? -localX : localX;
    var depth = (S0.side > 0 ? -1 : 1) * (half + 0.03);
    return new S.T.Vector3(S0.cp.x + faceX, S0.y + localY, S0.cp.z + depth);
  }
  function drawDeliveryMap() {
    var b = S.map && S.map.board; if (!b) return;
    var c = b.ctx2d, w = b.w, h = b.h;
    bgPanel(c, 0, 0, w, h, "#0d1b2a", "#071320");
    // header
    c.fillStyle = "#f3cf6b"; c.font = "bold 30px sans-serif"; c.textAlign = "center"; c.direction = "rtl";
    c.fillText("🚚 خريطة التوصيل — الأردن", w / 2, 40);
    // Jordan-ish outline (procedural polygon)
    c.strokeStyle = "rgba(120,170,220,.55)"; c.lineWidth = 3; c.fillStyle = "rgba(40,90,140,.18)";
    c.beginPath();
    var poly = [[0.55, 0.08], [0.72, 0.22], [0.78, 0.34], [0.62, 0.46], [0.55, 0.6], [0.4, 0.72], [0.3, 0.95], [0.2, 0.9], [0.33, 0.5], [0.3, 0.3], [0.4, 0.14]];
    poly.forEach(function (p, i) { var x = p[0] * w, yy = 50 + p[1] * (h - 70); if (i) c.lineTo(x, yy); else c.moveTo(x, yy); });
    c.closePath(); c.fill(); c.stroke();
    // cities
    if (S.cities) S.cities.forEach(function (ct) {
      var x = ct.u * w, yy = 50 + ct.v * (h - 70);
      c.fillStyle = "#8ef0b0"; c.beginPath(); c.arc(x, yy, 5, 0, 7); c.fill();
      c.fillStyle = "rgba(255,255,255,.85)"; c.font = "16px sans-serif"; c.fillText(ct.n, x, yy - 9);
    });
    // footer: today's orders if known
    var ord = S.feed && S.feed.today ? num(S.feed.today.orders) : 0;
    c.fillStyle = "rgba(255,255,255,.5)"; c.font = "16px sans-serif";
    c.fillText("طلبات اليوم: " + fmt(ord), w / 2, h - 14);
    b.tex.needsUpdate = true;
  }
  function launchTruck() {
    if (!S.trucks.length || !S.cities) return;
    var t = null; for (var i = 0; i < S.trucks.length; i++) if (!S.trucks[i].active) { t = S.trucks[i]; break; }
    if (!t) return;
    var dest = S.cities[(Math.random() * S.cities.length) | 0];
    t.from.copy(mapPoint(S.origin.u, S.origin.v));
    t.to.copy(mapPoint(dest.u, dest.v));
    t.prog = 0; t.active = true; t.g.visible = true; t.g.position.copy(t.from);
  }
  function tickTrucks(dt) {
    for (var i = 0; i < S.trucks.length; i++) {
      var t = S.trucks[i]; if (!t.active) continue;
      t.prog += dt * 0.5;
      if (t.prog >= 1) { t.active = false; t.g.visible = false; continue; }
      t.g.position.lerpVectors(t.from, t.to, t.prog);
      var dx = t.to.x - t.from.x; t.g.rotation.z = dx > 0 ? -0.2 : 0.2;
    }
  }

  /* =============================================================
     3) INCOMPLETE ORDERS QUEUE BOARD near service/crm
     ============================================================= */
  function buildQueueBoard() {
    var r = roomAny(["service", "crm", "operations"]);
    var cp = corridorAt(r);
    S.queue = { board: makeBoard(1.4, 1.0, 360, 256, cp.x, 2.0, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side) };
    drawQueueBoard();
  }
  function incompleteCount() {
    var f = S.feed; if (!f) return 0;
    // prefer an explicit kpi, else count pending/incomplete events defensively
    var k = f.kpi && (f.kpi.service || f.kpi.crm || f.kpi.operations);
    if (k && k.unit && /طلب|order|incomplete|ناقص/i.test(String(k.unit || k.label))) return num(k.value);
    var n = 0;
    if (Array.isArray(f.events)) f.events.forEach(function (e) {
      var st = e && e.data && e.data.status; if (!st) return;
      if (/pending|incomplete|hold|ناقص|معلّق|قيد/i.test(String(st))) n++;
    });
    if (!n && f.open_handoffs != null) n = num(f.open_handoffs);
    return n;
  }
  function drawQueueBoard() {
    var b = S.queue && S.queue.board; if (!b) return;
    var c = b.ctx2d, w = b.w, h = b.h, n = incompleteCount();
    bgPanel(c, 0, 0, w, h, "#2a1d12", "#160e06");
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = "#f3b24a"; c.font = "bold 26px sans-serif"; c.fillText("📋 طلبات غير مكتملة", w / 2, 44);
    c.fillStyle = n > 0 ? "#ffd27a" : "#8ef0b0"; c.font = "bold 92px sans-serif"; c.fillText(fmt(n), w / 2, 150);
    c.fillStyle = "rgba(255,255,255,.55)"; c.font = "18px sans-serif";
    c.fillText(n > 0 ? "بحاجة متابعة فورية" : "كل شي تمام ✅", w / 2, 210);
    b.tex.needsUpdate = true;
  }

  /* =============================================================
     4) COD-TO-COLLECT money tower near accounting
     ============================================================= */
  function buildCodTower() {
    var r = roomAny(["accounting"]);
    var cp = corridorAt(r);
    var grp = new S.T.Group(); grp.position.set(cp.x + 0.7, 0, cp.z); S.root.add(grp);
    S.cod = { grp: grp, coins: [], target: 0, cur: 0, cp: cp };
    var base = matS(0x3a2e14, { metalness: 0.4, roughness: 0.5 });
    mesh(geo(new S.T.CylinderGeometry(0.28, 0.32, 0.08, 14)), base, 0, 0.04, 0, grp);
    var coinG = geo(new S.T.CylinderGeometry(0.22, 0.22, 0.045, S.low ? 10 : 18));
    var coinM = matS(0xd9a62e, { metalness: 0.8, roughness: 0.3 });
    var max = S.low ? 14 : 26;
    for (var i = 0; i < max; i++) {
      var o = mesh(coinG, coinM, (Math.random() - 0.5) * 0.02, 0.1 + i * 0.05, (Math.random() - 0.5) * 0.02, grp);
      o.visible = false; S.cod.coins.push(o);
    }
    try {
      if (S.ctx.label) { var l = S.ctx.label("تحصيل COD 💰", { color: "#ffd27a" }); if (l) { l.position.set(cp.x + 0.7, 1.9, cp.z); S.root.add(l); S.cod.lbl = l; } }
    } catch (e) {}
    S.cod.amtBoard = makeBoard(0.9, 0.3, 256, 90, cp.x + 0.7, 1.6, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side);
    drawCodAmount();
  }
  function drawCodAmount() {
    var b = S.cod && S.cod.amtBoard; if (!b) return;
    var c = b.ctx2d, k = S.feed && S.feed.kpi && S.feed.kpi.accounting;
    var v = k ? num(k.value) : 0, unit = (k && k.unit) || "د.أ";
    c.clearRect(0, 0, b.w, b.h); bgPanel(c, 0, 0, b.w, b.h, "#241a08", "#140e04");
    c.textAlign = "center"; c.direction = "rtl"; c.fillStyle = "#ffd27a"; c.font = "bold 40px sans-serif";
    c.fillText(fmt(v) + " " + unit, b.w / 2, 58);
    b.tex.needsUpdate = true;
  }
  function updateCod() {
    if (!S.cod) return;
    var k = S.feed && S.feed.kpi && S.feed.kpi.accounting;
    var v = k ? num(k.value) : 0;
    // map value to a coin count (log-ish, capped)
    var frac = v <= 0 ? 0 : Math.min(1, Math.log10(v + 1) / 5);
    S.cod.target = Math.round(frac * S.cod.coins.length);
    drawCodAmount();
  }

  /* =============================================================
     5) RETURNS ALARM — subtle siren glow when returns spike
     ============================================================= */
  function buildReturnsSiren() {
    var r = roomAny(["shipping", "service", "operations"]);
    var cp = corridorAt(r);
    var grp = new S.T.Group(); grp.position.set(cp.x - 0.7, doorY() - 0.4, cp.z); S.root.add(grp);
    mesh(geo(new S.T.CylinderGeometry(0.1, 0.12, 0.08, 8)), matS(0x202228, { metalness: 0.5 }), 0, 0.1, 0, grp);
    var dome = new S.T.MeshBasicMaterial({ color: 0xff8a1a, transparent: true, opacity: 0.25 }); S.disp.push(dome);
    var d = mesh(geo(new S.T.SphereGeometry(0.1, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2)), dome, 0, 0.05, 0, grp);
    var pl = null; try { pl = new S.T.PointLight(0xff7a00, 0, 5); pl.position.copy(grp.position); pl.position.y += 0.1; S.root.add(pl); } catch (e) {}
    S.siren = { grp: grp, mat: dome, dome: d, light: pl, level: 0 };
  }

  /* =============================================================
     6) DAILY TARGET PROGRESS RING over executive/sales
     ============================================================= */
  function buildTargetRing() {
    var r = roomAny(["executive", "sales"]);
    var cp = corridorAt(r);
    var y = doorY() - 0.2;
    var b = makeBoard(1.3, 1.3, 320, 320, cp.x, y, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side);
    S.ring = { board: b, cur: 0, target: 0 };
    drawTargetRing();
  }
  function drawTargetRing() {
    var b = S.ring && S.ring.board; if (!b) return;
    var c = b.ctx2d, w = b.w, h = b.h, cx = w / 2, cy = h / 2, R = 118;
    var today = S.feed && S.feed.today;
    var sales = today ? num(today.sales) : 0, target = today ? num(today.target) : 0;
    var frac = target > 0 ? Math.max(0, Math.min(1, sales / target)) : 0;
    c.clearRect(0, 0, w, h);
    c.strokeStyle = "rgba(255,255,255,.12)"; c.lineWidth = 22; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
    var col = frac >= 1 ? "#8ef0b0" : frac >= 0.6 ? "#f3cf6b" : "#ff9a6b";
    c.strokeStyle = col; c.lineWidth = 22; c.lineCap = "round";
    c.beginPath(); c.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); c.stroke();
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = col; c.font = "bold 58px sans-serif"; c.fillText(Math.round(frac * 100) + "%", cx, cy + 6);
    c.fillStyle = "rgba(255,255,255,.75)"; c.font = "20px sans-serif"; c.fillText("🎯 هدف اليوم", cx, cy - 46);
    c.fillStyle = "rgba(255,255,255,.55)"; c.font = "18px sans-serif";
    c.fillText(fmt(sales) + " / " + fmt(target), cx, cy + 48);
    b.tex.needsUpdate = true;
  }

  /* =============================================================
     7) WAR-ROOM HEALTH GLOBE in the corridor
     ============================================================= */
  function buildHealthGlobe() {
    var cz = typeof S.ctx.CZ === "number" ? S.ctx.CZ : 3.5;
    var x0 = typeof S.ctx.X0 === "number" ? S.ctx.X0 : -20, xe = typeof S.ctx.XEND === "number" ? S.ctx.XEND : 20;
    var cx = (x0 + xe) / 2, y = doorY() - 0.7;
    var grp = new S.T.Group(); grp.position.set(cx, y, 0); S.root.add(grp);
    var gm = new S.T.MeshStandardMaterial({ color: 0x3aa655, emissive: 0x165a2a, roughness: 0.4, transparent: true, opacity: 0.85 }); S.disp.push(gm);
    var globe = mesh(geo(new S.T.SphereGeometry(S.low ? 0.4 : 0.5, S.low ? 12 : 22, S.low ? 10 : 16)), gm, 0, 0, 0, grp);
    // thin ring
    var rm = matS(0xf3cf6b, { metalness: 0.7, roughness: 0.3 });
    var ring = mesh(geo(new S.T.TorusGeometry(0.62, 0.02, 6, 36)), rm, 0, 0, 0, grp); ring.rotation.x = Math.PI / 2;
    var pl = null; try { pl = new S.T.PointLight(0x3aa655, 1.2, 8); S.root.add(pl); pl.position.set(cx, y, 0); } catch (e) {}
    S.globe = { grp: grp, mat: gm, mesh: globe, ring: ring, light: pl };
    S.globe.hBoard = makeBoard(1.0, 0.3, 300, 90, cx, y - 0.85, 0.01, 1);
    S.globe.hBoard.mesh.rotation.y = 0; // faces one way; fine for corridor
    drawHandoffs();
  }
  function drawHandoffs() {
    var b = S.globe && S.globe.hBoard; if (!b) return;
    var c = b.ctx2d, oh = S.feed && S.feed.open_handoffs != null ? num(S.feed.open_handoffs) : 0;
    c.clearRect(0, 0, b.w, b.h); c.fillStyle = "rgba(10,12,18,.65)"; c.fillRect(0, 0, b.w, b.h);
    c.textAlign = "center"; c.direction = "rtl"; c.fillStyle = "#fff"; c.font = "bold 34px sans-serif";
    c.fillText("تسليمات مفتوحة: " + fmt(oh), b.w / 2, 56);
    b.tex.needsUpdate = true;
  }
  function healthColor() {
    var h = S.feed && S.feed.health;
    if (h === "bad") return 0xd63b2e; if (h === "warn") return 0xe0a52a; return 0x3aa655;
  }

  /* =============================================================
     8) SLA / LATENCY TIMER PANEL (time since last order)
     ============================================================= */
  function buildSlaPanel() {
    var r = roomAny(["operations", "service", "shipping"]);
    var cp = corridorAt(r);
    S.sla = { board: makeBoard(1.3, 0.75, 360, 200, cp.x + (r === room("accounting") ? -0.7 : 0), 1.3, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side), lastAt: 0 };
    drawSla();
  }
  function lastOrderAt() {
    var f = S.feed; if (!f || !Array.isArray(f.events)) return 0;
    var best = 0;
    f.events.forEach(function (e) {
      if (!e) return;
      var isOrder = /order|طلب|sale|بيع|deliver/i.test(String(e.type || ""));
      if (!isOrder) return;
      var ts = parseTs(e.at); if (ts > best) best = ts;
    });
    return best;
  }
  function parseTs(at) {
    if (at == null) return 0;
    if (typeof at === "number") return at < 1e12 ? at * 1000 : at;
    var n = Date.parse(at); return isFinite(n) ? n : 0;
  }
  function drawSla() {
    var b = S.sla && S.sla.board; if (!b) return;
    var c = b.ctx2d, w = b.w, h = b.h;
    var last = S.sla.lastAt || lastOrderAt();
    var mins = last ? Math.max(0, Math.floor((Date.now() - last) / 60000)) : -1;
    var col = mins < 0 ? "#888" : mins <= 15 ? "#8ef0b0" : mins <= 60 ? "#f3cf6b" : "#ff9a6b";
    c.clearRect(0, 0, w, h); bgPanel(c, 0, 0, w, h, "#10151d", "#080b10");
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = "#9fd0ff"; c.font = "bold 24px sans-serif"; c.fillText("⏱️ آخر طلب منذ", w / 2, 44);
    c.fillStyle = col; c.font = "bold 64px sans-serif";
    c.fillText(mins < 0 ? "—" : (mins + " د"), w / 2, 118);
    c.fillStyle = "rgba(255,255,255,.5)"; c.font = "16px sans-serif";
    c.fillText(mins < 0 ? "بانتظار بيانات الطلبات" : (mins <= 15 ? "التدفّق ممتاز" : mins <= 60 ? "تدفّق متوسط" : "تنبيه: تباطؤ الطلبات"), w / 2, 160);
    b.tex.needsUpdate = true;
  }

  /* =============================================================
     9) COURIER PERFORMANCE MINI-BOARD (delivered vs returned)
     ============================================================= */
  function buildCourierBoard() {
    var r = roomAny(["shipping", "export", "operations"]);
    var cp = corridorAt(r);
    S.courier = { board: makeBoard(1.5, 0.9, 400, 240, cp.x, 3.05 > doorY() ? doorY() - 0.3 : 1.05, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side) };
    drawCourier();
  }
  function courierStats() {
    var f = S.feed, d = 0, ret = 0;
    if (f && Array.isArray(f.events)) f.events.forEach(function (e) {
      var st = String((e && e.data && e.data.status) || (e && e.type) || "");
      if (/deliver|تم التسليم|تسليم|delivered|success/i.test(st)) d++;
      else if (/return|cancel|مرتجع|ملغ|returned|cancelled/i.test(st)) ret++;
    });
    return { d: d, ret: ret };
  }
  function drawCourier() {
    var b = S.courier && S.courier.board; if (!b) return;
    var c = b.ctx2d, w = b.w, h = b.h, s = courierStats(), total = s.d + s.ret;
    c.clearRect(0, 0, w, h); bgPanel(c, 0, 0, w, h, "#0e1a14", "#06100b");
    c.textAlign = "center"; c.direction = "rtl";
    c.fillStyle = "#8ef0b0"; c.font = "bold 24px sans-serif"; c.fillText("🏍️ أداء التوصيل", w / 2, 40);
    // bars
    var baseY = 190, maxH = 110, bw = 80, mx = total || 1;
    function bar(x, val, col, lbl) {
      var bh = Math.max(4, (val / Math.max(mx, 1)) * maxH);
      c.fillStyle = col; c.fillRect(x - bw / 2, baseY - bh, bw, bh);
      c.fillStyle = "#fff"; c.font = "bold 28px sans-serif"; c.fillText(fmt(val), x, baseY - bh - 8);
      c.fillStyle = "rgba(255,255,255,.7)"; c.font = "18px sans-serif"; c.fillText(lbl, x, baseY + 26);
    }
    bar(w * 0.34, s.d, "#3aa655", "مُسلّم");
    bar(w * 0.66, s.ret, "#d63b2e", "مرتجع");
    b.tex.needsUpdate = true;
  }

  /* =============================================================
     10) REVENUE-TODAY PILLAR near accounting (rises with today.sales)
     ============================================================= */
  function buildRevenuePillar() {
    var r = roomAny(["accounting", "executive", "sales"]);
    var cp = corridorAt(r);
    var grp = new S.T.Group(); grp.position.set(cp.x - 0.7, 0, cp.z); S.root.add(grp);
    mesh(geo(new S.T.BoxGeometry(0.4, 0.06, 0.4)), matS(0x24303a), 0, 0.03, 0, grp);
    var fillM = new S.T.MeshStandardMaterial({ color: 0x2fbf6a, emissive: 0x0a3a1e, roughness: 0.5, transparent: true, opacity: 0.9 }); S.disp.push(fillM);
    var maxH = 2.0;
    var fill = mesh(geo(new S.T.BoxGeometry(0.3, 1, 0.3)), fillM, 0, 0, 0, grp);
    fill.scale.y = 0.001; fill.position.y = 0.06;
    // glass shell
    var shellM = new S.T.MeshStandardMaterial({ color: 0x9fd0ff, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.12 }); S.disp.push(shellM);
    var shell = mesh(geo(new S.T.BoxGeometry(0.34, maxH, 0.34)), shellM, 0, 0.06 + maxH / 2, 0, grp);
    S.pillar = { grp: grp, fill: fill, fillM: fillM, maxH: maxH, cur: 0, target: 0, cp: cp };
    S.pillar.board = makeBoard(0.9, 0.3, 256, 90, cp.x - 0.7, 0.06 + maxH + 0.25, cp.z + (cp.side > 0 ? -0.02 : 0.02), cp.side);
    drawRevenue();
  }
  function drawRevenue() {
    var b = S.pillar && S.pillar.board; if (!b) return;
    var c = b.ctx2d, today = S.feed && S.feed.today, sales = today ? num(today.sales) : 0;
    c.clearRect(0, 0, b.w, b.h); bgPanel(c, 0, 0, b.w, b.h, "#0a241a", "#04130c");
    c.textAlign = "center"; c.direction = "rtl"; c.fillStyle = "#8ef0b0"; c.font = "bold 36px sans-serif";
    c.fillText("💵 " + fmt(sales), b.w / 2, 56);
    b.tex.needsUpdate = true;
  }
  function updateRevenue() {
    if (!S.pillar) return;
    var today = S.feed && S.feed.today, sales = today ? num(today.sales) : 0, target = today ? num(today.target) : 0;
    var denom = target > 0 ? target : Math.max(sales, 1);
    S.pillar.target = Math.max(0.001, Math.min(1.1, sales / denom));
    drawRevenue();
  }

  /* ---------------- feed handling ---------------- */
  function fetchFeed() {
    if (!window.fetch) return;
    try {
      var sh = window.__hqFeed;
      if (sh && sh.data && Date.now() - sh.at < 8000) { applyFeed(sh.data); return; }
    } catch (e) {}
    fetch(FEED_URL, { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(applyFeed).catch(function () {});
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    try {
      var prev = S.feed;
      S.feed = j;
      // detect new events -> trigger trucks / returns siren
      if (Array.isArray(j.events)) {
        for (var i = 0; i < j.events.length; i++) {
          var e = j.events[i]; if (!e) continue;
          var id = (e.entity_id != null ? e.entity_id : "") + "|" + (e.type || "") + "|" + (e.at || i);
          if (S.seenEvents[id]) continue;
          if (prev != null) handleEvent(e); // don't fire a burst on first load
          S.seenEvents[id] = 1;
        }
        // cap memory of seen ids
        var keys = Object.keys(S.seenEvents);
        if (keys.length > 400) for (var r = 0; r < 200; r++) delete S.seenEvents[keys[r]];
      }
      updateBeacons();
      updateCod();
      updateRevenue();
      drawDeliveryMap();
      drawQueueBoard();
      drawTargetRing();
      drawHandoffs();
      S.sla.lastAt = lastOrderAt();
      drawSla();
      drawCourier();
    } catch (e) {}
  }
  function handleEvent(e) {
    var typ = String(e.type || ""), st = String((e.data && e.data.status) || "");
    if (/return|cancel|مرتجع|ملغ|returned|cancelled/i.test(typ + " " + st)) {
      S.returnPulse = Math.min(3, S.returnPulse + 1.4);
    } else if (/order|طلب|sale|بيع|deliver|شحن|ship/i.test(typ + " " + st)) {
      launchTruck();
      S.newOrderPulse = 1;
    }
  }

  /* ---------------- tick ---------------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    var pulse = 0.5 + 0.5 * Math.sin(S.t * 5);

    // 1) beacons
    if (S.beacon) {
      var on = S.beacon.low ? pulse : 0;
      S.beacon.mat.opacity = 0.15 + on * 0.85;
      S.beacon.bulb.scale.setScalar(1 + on * 0.25);
      if (S.beacon.light) S.beacon.light.intensity = on * (S.low ? 1.2 : 2.2);
    }

    // 2) trucks
    if (S.trucks.length) tickTrucks(dt);

    // 4) COD coins settle toward target
    if (S.cod) {
      S.cod.cur += (S.cod.target - S.cod.cur) * Math.min(1, dt * 2);
      var show = Math.round(S.cod.cur);
      for (var i = 0; i < S.cod.coins.length; i++) S.cod.coins[i].visible = i < show;
    }

    // 5) returns siren
    if (S.siren) {
      if (S.returnPulse > 0) S.returnPulse = Math.max(0, S.returnPulse - dt * 0.5);
      var lv = S.returnPulse > 0 ? (0.3 + 0.7 * pulse) * Math.min(1, S.returnPulse) : 0;
      S.siren.mat.opacity = 0.2 + lv * 0.6;
      if (S.siren.light) S.siren.light.intensity = lv * (S.low ? 1.5 : 3);
      if (!S.low && S.siren.grp) S.siren.grp.rotation.y += dt * (S.returnPulse > 0 ? 4 : 0);
    }

    // 7) health globe
    if (S.globe) {
      var col = healthColor();
      S.globe.mat.color.lerp(S.globe.mat.color.clone().setHex(col), Math.min(1, dt * 2));
      S.globe.mat.color.setHex(col);
      S.globe.mat.emissive.setHex(col).multiplyScalar(0.3);
      if (S.globe.light) { S.globe.light.color.setHex(col); S.globe.light.intensity = 0.8 + 0.4 * pulse; }
      if (!S.low) { S.globe.grp.rotation.y += dt * 0.4; }
    }

    // 10) revenue pillar
    if (S.pillar) {
      S.pillar.cur += (S.pillar.target - S.pillar.cur) * Math.min(1, dt * 1.5);
      var hY = Math.max(0.001, S.pillar.cur) * S.pillar.maxH;
      S.pillar.fill.scale.y = hY;
      S.pillar.fill.position.y = 0.06 + hY / 2;
      S.pillar.fillM.color.setHex(S.pillar.cur >= 1 ? 0x2fbf6a : S.pillar.cur >= 0.6 ? 0xe0c53a : 0xe07a3a);
    }

    if (S.newOrderPulse > 0) S.newOrderPulse = Math.max(0, S.newOrderPulse - dt);
  };

  /* ---------------- dispose ---------------- */
  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
})();
