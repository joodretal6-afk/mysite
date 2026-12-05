/* hq-smart.js — "Smart concierge & navigation" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"smart", init(ctx), tick(dt, t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, renderer, toast, esc, label,
 *         canvasTex, rooms, teleport, interact, reception, QUALITY, CZ, X0, XEND, H, EYE, GOLD, box, M).
 *   also reads window.__hq: settings().quality, roomsInfo(), ready.
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target}, health:"good|warn|bad",
 *     open_handoffs, fame, events:[{type,at,entity_id,page_id,data:{status}}] }
 * Features (navigation / assistance / productivity — no overlap with analytics/ops/delight/life/people/finance/marketing):
 *   1. Concierge kiosk at reception (E) -> on-screen directory panel; click a dept -> teleport to its door.
 *   2. "What needs attention" wall: prioritized Arabic to-do derived from feed (low stock, incomplete
 *      orders, returns spike, open handoffs) — live.
 *   3. Daily briefing board at reception: today's numbers in Arabic.
 *   4. Smart alert beacon: floor arrow/line pointing toward the dept that needs attention most.
 *   5. Floor mini-map table at reception (canvas on a plane) with rooms + "you are here" dot.
 *   6. Quick-actions DOM pad: open key site pages in a new tab (orders / ads / courier inventory).
 *   7. Search-to-teleport DOM input: type a dept name (Arabic) -> glide there.
 *   8. Help beacons floating over each room with its one-line KPI from feed.
 *   9. Visitor sign-in guestbook near reception (localStorage, playful).
 *  10. Topbar + keyboard (G) toggle to show/hide the smart layer; window.__hqSmart for debug.
 * Low quality: fewer beacon segments, no idle pulse animation, mini-map redraw throttled.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "smart" };
  var S = null;

  function q() { try { return (S && S.ctx && S.ctx.QUALITY && S.ctx.QUALITY()) || (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : String(v == null ? "—" : v); }
  function esc(s) { try { return S.ctx.esc ? S.ctx.esc(s) : String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); } catch (e) { return String(s == null ? "" : s); } }
  function toast(m) { try { S.ctx.toast && S.ctx.toast(m); } catch (e) {} }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE;
    S = { ctx: ctx, T: T, root: new T.Group(), disp: [], ui: [], timer: 0, t: 0, feed: null,
      low: false, rooms: [], beacons: [], tmpV: new T.Vector3(), lastMap: 0, visible: true };
    S.low = q() === "low";
    S.root.name = "hq-smart";
    ctx.scene.add(S.root);
    try {
      S.rooms = ((ctx.rooms && ctx.rooms.slice()) || (window.__hq && window.__hq.roomsInfo()) || [])
        .filter(function (r) { return r && r.id && r.id !== "corridor" && r.id !== "reception" && !/^lounge/.test(r.id); });
    } catch (e) { S.rooms = []; }

    try { buildKiosk(); } catch (e) {}
    try { buildAttentionWall(); } catch (e) {}
    try { buildBriefing(); } catch (e) {}
    try { buildBeacon(); } catch (e) {}
    try { buildMiniMap(); } catch (e) {}
    try { buildRoomBeacons(); } catch (e) {}
    try { buildGuestbook(); } catch (e) {}
    try { buildHud(); } catch (e) {}

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () {
      try { if (!window.__hqFeed || Date.now() - window.__hqFeed.at > 10000) fetchFeed(); } catch (e) {}
    }, 10000);
  };

  /* ---------------- helpers ---------------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function basic(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); (parent || S.root).add(o); return o; }
  function reception() { return S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 }; }
  function GOLD() { return (S.ctx && S.ctx.GOLD != null) ? S.ctx.GOLD : 0xf3cf6b; }
  function canvasTex(w, h, draw) {
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    var tex = new S.T.CanvasTexture(cv); try { tex.colorSpace = S.T.SRGBColorSpace; } catch (e) {}
    S.disp.push(tex);
    return { cv: cv, tex: tex, redraw: function () { draw(cv.getContext("2d"), w, h); tex.needsUpdate = true; } };
  }
  function doorOf(r) {
    if (r && r.door && isFinite(r.door.x)) {
      return { x: r.door.x, z: (r.door.zOut != null ? r.door.zOut : r.door.z), ry: (r.z0 > 0 ? Math.PI : 0) };
    }
    var cx = (num(r.x0) + num(r.x1)) / 2, side = num(r.z0) > 0 ? 1 : -1;
    return { x: cx, z: side > 0 ? num(r.z0) - 1.4 : num(r.z1) + 1.4, ry: side > 0 ? Math.PI : 0 };
  }
  function glideTo(r) {
    var d = doorOf(r);
    try { if (S.ctx.teleport) { S.ctx.teleport(d.x, d.z, d.ry); return true; } } catch (e) {}
    try { S.ctx.controls.getObject().position.set(d.x, S.ctx.EYE || 1.6, d.z); return true; } catch (e) {}
    return false;
  }
  function roomByQuery(s) {
    if (!s) return null; s = String(s).trim().toLowerCase(); if (!s) return null;
    var best = null;
    S.rooms.forEach(function (r) {
      var hay = [r.id, r.name, kpiLabel(r.id)].join(" ").toLowerCase();
      if (!best && (hay.indexOf(s) >= 0)) best = r;
    });
    return best;
  }
  function kpiLabel(id) { try { var e = S.feed && S.feed.kpi && S.feed.kpi[id]; return (e && e.label) || ""; } catch (e) { return ""; } }

  /* ---------------- 1. concierge kiosk ---------------- */
  function buildKiosk() {
    var T = S.T, r = reception();
    var kx = r.x0 + 2.2, kz = Math.max(r.z0 + 1.5, Math.min(r.z1 - 1.5, 3.5));
    var base = mesh(geo(new T.CylinderGeometry(0.4, 0.5, 0.1, 16)), mat(0x20283a), kx, 0.05, kz);
    var post = mesh(geo(new T.BoxGeometry(0.18, 1.1, 0.18)), mat(0x2b3550, { metalness: 0.4, roughness: 0.4 }), kx, 0.6, kz);
    var screenG = geo(new T.BoxGeometry(0.9, 0.6, 0.06));
    var kt = canvasTex(256, 170, function (c, w, h) {
      var g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#1b2a4a"); g.addColorStop(1, "#0c1324");
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.fillStyle = "#f3cf6b"; c.font = "bold 34px sans-serif"; c.textAlign = "center"; c.direction = "rtl";
      c.fillText("🛎️ الكونسيرج", w / 2, 60);
      c.fillStyle = "#cfe0ff"; c.font = "22px sans-serif"; c.fillText("اضغط E للدليل", w / 2, 110);
      c.fillStyle = "rgba(255,255,255,.4)"; c.font = "16px sans-serif"; c.fillText("التنقل · المساعدة", w / 2, 145);
    });
    kt.redraw();
    var screen = mesh(screenG, basic(0xffffff, { map: kt.tex }), kx, 1.25, kz); screen.rotation.y = 0.2;
    try {
      if (S.ctx.interact) S.ctx.interact(post, function () { openDirectory(); }, "دليل الأقسام");
    } catch (e) {}
    S.kiosk = { screen: screen, base: base };
    buildDirectoryPanel();
  }

  function buildDirectoryPanel() {
    var p = document.createElement("div"); p.id = "smartDir";
    p.style.cssText = panelCss("left:50%;top:50%;transform:translate(-50%,-50%);width:min(520px,92vw);max-height:80vh;overflow:auto;display:none");
    p.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">'
      + '<b style="font-size:19px;color:#f3cf6b">🛎️ دليل الأقسام — انقر للانتقال</b>'
      + '<button data-a="x" style="' + xBtnCss() + '">✕</button></div>'
      + '<input id="smartDirSearch" placeholder="ابحث عن قسم… ثم Enter" style="' + inputCss() + '">'
      + '<div id="smartDirList" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"></div>';
    document.body.appendChild(p); S.ui.push(p); S.dir = p;
    p.addEventListener("click", function (e) {
      var t = e.target; if (t && t.getAttribute("data-a") === "x") { p.style.display = "none"; return; }
      var card = t && t.closest ? t.closest("[data-room]") : null;
      if (card) { var rid = card.getAttribute("data-room"); var r = findRoom(rid); if (r && glideTo(r)) { p.style.display = "none"; toast("🧭 رايحين على: " + (kpiLabel(rid) || r.name || rid)); } }
    });
    var search = p.querySelector("#smartDirSearch");
    if (search) search.addEventListener("keydown", function (e) { if (e.key === "Enter") { var r = roomByQuery(search.value); if (r && glideTo(r)) { p.style.display = "none"; toast("🧭 رايحين على: " + (kpiLabel(r.id) || r.name || r.id)); } else toast("ما لقيت هالقسم"); } });
  }
  function findRoom(id) { for (var i = 0; i < S.rooms.length; i++) if (S.rooms[i].id === id) return S.rooms[i]; return null; }
  function renderDirList() {
    if (!S.dir) return;
    var list = S.dir.querySelector("#smartDirList"); if (!list) return;
    var html = "";
    S.rooms.forEach(function (r) {
      var k = S.feed && S.feed.kpi && S.feed.kpi[r.id];
      var sub = k ? (fmt(k.value) + " " + esc(k.unit || "")) : "";
      html += '<div data-room="' + esc(r.id) + '" style="cursor:pointer;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:9px 11px">'
        + '<div style="font-weight:700">' + esc((k && k.label) || r.name || r.id) + '</div>'
        + '<div style="opacity:.6;font-size:12px">' + sub + '</div></div>';
    });
    if (!html) html = '<div style="opacity:.6">ما في أقسام متاحة</div>';
    list.innerHTML = html;
  }
  function openDirectory() { if (!S.dir) return; renderDirList(); S.dir.style.display = "block"; var s = S.dir.querySelector("#smartDirSearch"); if (s) try { s.focus(); } catch (e) {} }

  /* ---------------- 2. attention wall + 3. briefing (3D boards at reception) ---------------- */
  function board(w, h, x, y, z, ry) {
    var T = S.T;
    var frame = mesh(geo(new T.BoxGeometry(w + 0.08, h + 0.08, 0.05)), mat(0x1a2236, { metalness: 0.3 }), x, y, z);
    frame.rotation.y = ry;
    var tx = canvasTex(512, Math.round(512 * h / w), function () {});
    var panel = mesh(geo(new T.PlaneGeometry(w, h)), basic(0xffffff, { map: tx.tex }), x + Math.sin(ry) * 0.04, y, z + Math.cos(ry) * 0.04);
    panel.rotation.y = ry;
    return tx;
  }
  function buildAttentionWall() {
    var r = reception();
    S.attn = board(1.8, 1.25, r.x0 + 0.12, 2.0, Math.max(r.z0 + 2.5, Math.min(r.z1 - 2.5, -2.5)), Math.PI / 2);
    drawAttention();
  }
  function attentionItems() {
    var out = [], f = S.feed || {};
    var kpi = f.kpi || {}, ev = Array.isArray(f.events) ? f.events : [];
    // low stock
    var lowStock = [];
    Object.keys(kpi).forEach(function (id) {
      var e = kpi[id]; if (!e) return;
      var u = String(e.unit || "").toLowerCase();
      if ((/stock|مخزون|قطعة|قطع/.test(u) || id === "warehouse" || id === "procurement") && num(e.value) <= 5 && e.value != null)
        lowStock.push((e.label || id) + " (" + fmt(e.value) + ")");
      if (num(e.trend) <= -15) out.push({ p: 2, t: "📉 هبوط حاد: " + (e.label || id) + " (" + fmt(e.trend) + "%)", id: id });
    });
    if (lowStock.length) out.push({ p: 1, t: "📦 مخزون منخفض: " + lowStock.slice(0, 3).join("، "), id: "warehouse" });
    // incomplete orders / returns from events
    var incomplete = 0, returns = 0;
    ev.forEach(function (e) {
      var st = (e && e.data && e.data.status) || e && e.type || "";
      st = String(st).toLowerCase();
      if (/incomplete|pending|unpaid|ناقص|معلّق|معلق/.test(st)) incomplete++;
      if (/return|refund|مرتجع|استرجاع/.test(st) || /return/.test(String(e.type || ""))) returns++;
    });
    if (incomplete > 0) out.push({ p: 1, t: "🧾 طلبات غير مكتملة: " + fmt(incomplete), id: "sales" });
    if (returns >= 3) out.push({ p: 1, t: "↩️ ارتفاع بالمرتجعات: " + fmt(returns), id: "service" });
    // open handoffs
    var oh = num(f.open_handoffs);
    if (oh > 0) out.push({ p: 2, t: "🤝 تسليمات معلّقة: " + fmt(oh), id: "operations" });
    // health
    if (f.health === "bad") out.push({ p: 0, t: "🔴 حالة المبنى: تحتاج تدخّل", id: null });
    else if (f.health === "warn") out.push({ p: 2, t: "🟡 حالة المبنى: انتبه", id: null });
    out.sort(function (a, b) { return a.p - b.p; });
    return out.slice(0, 6);
  }
  function drawAttention() {
    if (!S.attn) return;
    var items = attentionItems();
    S.attn.cv.getContext && (function () {
      var c = S.attn.cv.getContext("2d"), w = S.attn.cv.width, h = S.attn.cv.height;
      var g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#2a1410"); g.addColorStop(1, "#140a0a");
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.textAlign = "right"; c.direction = "rtl";
      c.fillStyle = "#ff9a6b"; c.font = "bold 36px sans-serif"; c.fillText("⚠️ شو بدّه انتباه", w - 24, 56);
      c.strokeStyle = "rgba(255,255,255,.12)"; c.beginPath(); c.moveTo(16, 74); c.lineTo(w - 16, 74); c.stroke();
      c.font = "26px sans-serif";
      if (!items.length) { c.fillStyle = "#9ad0a0"; c.fillText("✅ كل شي تمام — ما في تنبيهات", w - 24, 150); }
      else items.forEach(function (it, i) {
        c.fillStyle = it.p === 0 ? "#ff6b6b" : it.p === 1 ? "#ffd27a" : "#cfe0ff";
        var t = it.t; if (t.length > 40) t = t.slice(0, 39) + "…";
        c.fillText(t, w - 24, 120 + i * 48);
      });
      c.fillStyle = "rgba(255,255,255,.3)"; c.font = "18px sans-serif"; c.textAlign = "left";
      c.fillText("تحديث حيّ · من /feed", 20, h - 18);
    })();
    S.attn.tex.needsUpdate = true;
  }
  function buildBriefing() {
    var r = reception();
    S.brief = board(1.8, 1.0, r.x0 + 0.12, 2.0, Math.max(r.z0 + 2.5, Math.min(r.z1 - 2.5, 1.5)), Math.PI / 2);
    drawBriefing();
  }
  function drawBriefing() {
    if (!S.brief) return;
    var t = (S.feed && S.feed.today) || {}, orders = num(t.orders), sales = num(t.sales), target = num(t.target);
    var pct = target > 0 ? Math.round(sales / target * 100) : 0;
    var c = S.brief.cv.getContext("2d"), w = S.brief.cv.width, h = S.brief.cv.height;
    var g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#102032"); g.addColorStop(1, "#0a1119");
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.textAlign = "right"; c.direction = "rtl";
    c.fillStyle = "#f3cf6b"; c.font = "bold 34px sans-serif"; c.fillText("☀️ موجز اليوم", w - 24, 52);
    c.fillStyle = "#fff"; c.font = "28px sans-serif";
    c.fillText("الطلبات: " + fmt(orders), w - 24, 110);
    c.fillText("المبيعات: " + fmt(sales), w - 24, 155);
    // progress bar to target
    var bx = 30, by = 185, bw = w - 60, bh = 26;
    c.fillStyle = "rgba(255,255,255,.12)"; c.fillRect(bx, by, bw, bh);
    c.fillStyle = pct >= 100 ? "#8ef0b0" : pct >= 60 ? "#ffd27a" : "#ff9a9a";
    c.fillRect(bx, by, bw * Math.max(0, Math.min(1, pct / 100)), bh);
    c.fillStyle = "#fff"; c.font = "bold 20px sans-serif"; c.textAlign = "center";
    c.fillText("من الهدف " + pct + "%", w / 2, by + 20);
    S.brief.tex.needsUpdate = true;
  }

  /* ---------------- 4. smart alert beacon (floor arrow toward hottest dept) ---------------- */
  function buildBeacon() {
    var T = S.T, r = reception();
    var g = new T.Group(); g.position.set(r.x0 + 3, 0.02, 0); S.root.add(g);
    var segN = S.low ? 4 : 8, seg = geo(new T.BoxGeometry(0.5, 0.02, 0.18)), m = basic(GOLD(), { transparent: true, opacity: 0.85 });
    S.beacon = { g: g, segs: [], mat: m, head: null, target: null, from: new T.Vector3() };
    S.disp.push(m);
    for (var i = 0; i < segN; i++) { var s = mesh(seg, m, 0.5 + i * 0.75, 0, 0, g); S.beacon.segs.push(s); }
    var head = mesh(geo(new T.ConeGeometry(0.28, 0.6, 4)), m, 0.5 + segN * 0.75, 0, 0, g); head.rotation.z = -Math.PI / 2; head.rotation.y = Math.PI / 4;
    S.beacon.head = head;
    g.visible = false;
  }
  function neediestRoom() {
    var items = attentionItems();
    for (var i = 0; i < items.length; i++) { if (items[i].id) { var r = findRoom(items[i].id); if (r) return r; } }
    return null;
  }
  function updateBeacon() {
    if (!S.beacon) return;
    var r = neediestRoom();
    S.beacon.g.visible = !!r && S.visible;
    if (!r) return;
    var d = doorOf(r), dx = d.x - S.beacon.g.position.x, dz = d.z - S.beacon.g.position.z;
    S.beacon.g.rotation.y = -Math.atan2(dz, dx);
    S.beacon.target = r;
  }

  /* ---------------- 5. floor mini-map table ---------------- */
  function buildMiniMap() {
    var T = S.T, r = reception();
    var mx = r.x0 + 2.6, mz = Math.max(r.z0 + 1.5, Math.min(r.z1 - 1.5, -3.5));
    mesh(geo(new T.CylinderGeometry(0.06, 0.06, 0.9, 8)), mat(0x2b3550), mx, 0.45, mz);
    S.map = canvasTex(256, 256, function () {});
    var top = mesh(geo(new T.PlaneGeometry(0.9, 0.9)), basic(0xffffff, { map: S.map.tex }), mx, 0.92, mz);
    top.rotation.x = -Math.PI / 2;
    // bounds
    var xs = [], zs = [];
    S.rooms.forEach(function (rr) { xs.push(num(rr.x0), num(rr.x1)); zs.push(num(rr.z0), num(rr.z1)); });
    var X0 = (S.ctx.X0 != null ? S.ctx.X0 : (xs.length ? Math.min.apply(null, xs) : -30));
    var XE = (S.ctx.XEND != null ? S.ctx.XEND : (xs.length ? Math.max.apply(null, xs) : 30));
    var CZ = (S.ctx.CZ != null ? S.ctx.CZ : (zs.length ? Math.max.apply(null, zs.map(Math.abs)) : 15));
    S.mapBounds = { x0: X0 - 2, x1: XE + 2, z0: -CZ - 8, z1: CZ + 8 };
    drawMiniMap(true);
  }
  function mapXY(x, z, w, h) {
    var b = S.mapBounds;
    return [(x - b.x0) / (b.x1 - b.x0) * (w - 20) + 10, (z - b.z0) / (b.z1 - b.z0) * (h - 20) + 10];
  }
  function drawMiniMap(force) {
    if (!S.map) return;
    var c = S.map.cv.getContext("2d"), w = S.map.cv.width, h = S.map.cv.height;
    c.fillStyle = "#0b1220"; c.fillRect(0, 0, w, h);
    // corridor band
    var cz0 = mapXY(0, -(S.ctx.CZ || 3), w, h)[1], cz1 = mapXY(0, (S.ctx.CZ || 3), w, h)[1];
    c.fillStyle = "rgba(243,207,107,.08)"; c.fillRect(8, Math.min(cz0, cz1), w - 16, Math.abs(cz1 - cz0));
    var need = neediestRoom();
    S.rooms.forEach(function (r) {
      var a = mapXY(num(r.x0), num(r.z0), w, h), b = mapXY(num(r.x1), num(r.z1), w, h);
      var x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), rw = Math.abs(b[0] - a[0]), rh = Math.abs(b[1] - a[1]);
      c.fillStyle = (need && need.id === r.id) ? "rgba(255,120,80,.6)" : "rgba(120,160,230,.35)";
      c.fillRect(x, y, rw, rh);
      c.strokeStyle = "rgba(255,255,255,.2)"; c.strokeRect(x, y, rw, rh);
    });
    // you-are-here dot
    try {
      var o = S.ctx.controls.getObject().position, p = mapXY(o.x, o.z, w, h);
      c.fillStyle = "#8ef0b0"; c.beginPath(); c.arc(p[0], p[1], 6, 0, Math.PI * 2); c.fill();
      c.strokeStyle = "#fff"; c.lineWidth = 2; c.stroke();
    } catch (e) {}
    c.fillStyle = "#f3cf6b"; c.font = "bold 16px sans-serif"; c.textAlign = "right"; c.direction = "rtl";
    c.fillText("🗺️ أنت هنا", w - 8, 20);
    S.map.tex.needsUpdate = true;
  }

  /* ---------------- 6+7+9. DOM pad: quick-actions, search, guestbook ---------------- */
  function buildGuestbook() {
    var pad = document.createElement("div"); pad.id = "smartPad";
    pad.style.cssText = panelCss("right:14px;bottom:70px;width:min(300px,86vw);display:" + (S.visible ? "block" : "none"));
    pad.innerHTML =
      '<b style="font-size:15px;color:#f3cf6b">🧭 مساعد التنقّل</b>'
      + '<input id="smartGo" placeholder="اكتب اسم قسم ثم Enter للانتقال" style="' + inputCss() + 'margin-top:8px">'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">'
      + '<button data-url="/admin/orders" style="' + quickCss() + '">🧾 الطلبات</button>'
      + '<button data-url="/admin/ads" style="' + quickCss() + '">📣 الإعلانات</button>'
      + '<button data-url="/admin/courier/inventory" style="' + quickCss() + '">📦 مخزون المندوب</button>'
      + '</div>'
      + '<div style="border-top:1px solid rgba(255,255,255,.1);margin-top:6px;padding-top:8px">'
      + '<div style="font-size:13px;opacity:.8;margin-bottom:5px">✍️ سجّل زيارتك</div>'
      + '<div style="display:flex;gap:6px"><input id="smartGuest" placeholder="اسمك" style="' + inputCss() + 'margin:0;flex:1">'
      + '<button data-a="sign" style="' + quickCss() + '">توقيع</button></div>'
      + '<div id="smartGuestList" style="font-size:12px;opacity:.75;margin-top:6px;max-height:90px;overflow:auto"></div>'
      + '</div>';
    document.body.appendChild(pad); S.ui.push(pad); S.pad = pad;
    pad.addEventListener("click", function (e) {
      var t = e.target; if (!t) return;
      var url = t.getAttribute && t.getAttribute("data-url");
      if (url) { try { window.open(url, "_blank", "noopener"); } catch (err) {} return; }
      if (t.getAttribute && t.getAttribute("data-a") === "sign") signGuest();
    });
    var go = pad.querySelector("#smartGo");
    if (go) go.addEventListener("keydown", function (e) { if (e.key === "Enter") { var r = roomByQuery(go.value); if (r && glideTo(r)) { go.value = ""; toast("🧭 رايحين على: " + (kpiLabel(r.id) || r.name || r.id)); } else toast("ما لقيت هالقسم"); } });
    renderGuests();
  }
  var GKEY = "hqSmartGuests";
  function loadGuests() { try { return JSON.parse(localStorage.getItem(GKEY) || "[]") || []; } catch (e) { return []; } }
  function saveGuests(a) { try { localStorage.setItem(GKEY, JSON.stringify(a.slice(-20))); } catch (e) {} }
  function signGuest() {
    if (!S.pad) return;
    var inp = S.pad.querySelector("#smartGuest"); if (!inp) return;
    var name = String(inp.value || "").trim().slice(0, 30); if (!name) { toast("اكتب اسمك الأول 🙂"); return; }
    var a = loadGuests(); a.push({ n: name, t: Date.now() }); saveGuests(a); inp.value = "";
    renderGuests(); toast("🎉 أهلاً فيك يا " + name + "!");
  }
  function renderGuests() {
    if (!S.pad) return;
    var list = S.pad.querySelector("#smartGuestList"); if (!list) return;
    var a = loadGuests();
    if (!a.length) { list.innerHTML = "لسا ما حدا وقّع — كن أول زائر!"; return; }
    list.innerHTML = a.slice().reverse().slice(0, 8).map(function (g) {
      var d = new Date(g.t); var hh = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
      return '👋 ' + esc(g.n) + ' <span style="opacity:.5">· ' + hh + '</span>';
    }).join("<br>");
  }

  /* ---------------- 8. help beacons over rooms (3D sprites w/ KPI) ---------------- */
  function buildRoomBeacons() {
    var T = S.T, H = (S.ctx.H != null ? S.ctx.H : 3.2);
    S.rooms.forEach(function (r) {
      var tx = canvasTex(256, 96, function () {});
      var sm = new T.SpriteMaterial({ map: tx.tex, transparent: true, depthWrite: false }); S.disp.push(sm);
      var sp = new T.Sprite(sm); sp.scale.set(2.2, 0.82, 1);
      var cx = (num(r.x0) + num(r.x1)) / 2, side = num(r.z0) > 0 ? 1 : -1;
      sp.position.set(cx, H + 0.6, side > 0 ? num(r.z0) : num(r.z1));
      S.root.add(sp);
      S.beacons.push({ id: r.id, name: r.name, sp: sp, tx: tx, base: H + 0.6 });
    });
    drawRoomBeacons();
  }
  function drawRoomBeacons() {
    var kpi = (S.feed && S.feed.kpi) || {};
    S.beacons.forEach(function (b) {
      var e = kpi[b.id];
      var c = b.tx.cv.getContext("2d"), w = b.tx.cv.width, h = b.tx.cv.height;
      c.clearRect(0, 0, w, h);
      c.fillStyle = "rgba(10,14,26,.82)"; roundRect(c, 4, 4, w - 8, h - 8, 16); c.fill();
      c.strokeStyle = "rgba(243,207,107,.5)"; c.lineWidth = 2; roundRect(c, 4, 4, w - 8, h - 8, 16); c.stroke();
      c.textAlign = "center"; c.direction = "rtl";
      c.fillStyle = "#f3cf6b"; c.font = "bold 28px sans-serif";
      c.fillText((e && e.label) || b.name || b.id, w / 2, 40);
      c.fillStyle = "#cfe0ff"; c.font = "24px sans-serif";
      if (e && e.value != null) {
        var tr = num(e.trend), arrow = tr > 0 ? "▲" : tr < 0 ? "▼" : "•";
        c.fillText(fmt(e.value) + " " + (e.unit || "") + "  " + arrow, w / 2, 76);
      } else c.fillText("—", w / 2, 76);
      b.tx.tex.needsUpdate = true;
    });
  }
  function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

  /* ---------------- 10. HUD toggle ---------------- */
  function buildHud() {
    var bar = document.getElementById("topbar");
    if (bar && !document.getElementById("smartToggle")) {
      var b = document.createElement("button"); b.id = "smartToggle"; b.textContent = "🧭"; b.title = "طبقة المساعد الذكي (G)";
      b.onclick = function (e) { e.stopPropagation(); setVisible(!S.visible); };
      bar.appendChild(b); S.ui.push(b);
    }
    S.onKey = function (e) {
      if (!S) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "g" || e.key === "G" || e.key === "ن") setVisible(!S.visible);
    };
    try { window.addEventListener("keydown", S.onKey); } catch (e) {}
  }
  function setVisible(on) {
    S.visible = !!on;
    try { S.root.visible = S.visible; } catch (e) {}
    if (S.beacon) S.beacon.g.visible = S.visible && !!S.beacon.target;
    if (S.pad) S.pad.style.display = S.visible ? "block" : "none";
    if (!S.visible && S.dir) S.dir.style.display = "none";
    toast(S.visible ? "🧭 طبقة المساعد ظاهرة" : "🧭 طبقة المساعد مخفية");
  }

  /* ---------------- shared CSS ---------------- */
  function panelCss(extra) { return "position:fixed;z-index:65;direction:rtl;text-align:right;background:rgba(12,16,28,.82);color:#eaf0ff;padding:14px 16px;border-radius:16px;border:1px solid rgba(255,255,255,.1);font:400 14px system-ui,sans-serif;backdrop-filter:blur(8px);box-shadow:0 10px 36px rgba(0,0,0,.45);" + (extra || ""); }
  function inputCss() { return "width:100%;box-sizing:border-box;margin:4px 0;padding:9px 11px;border-radius:10px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.06);color:#fff;font:400 14px system-ui,sans-serif;direction:rtl;"; }
  function quickCss() { return "padding:7px 11px;border-radius:10px;border:0;background:#2b3550;color:#eaf0ff;cursor:pointer;font:600 13px system-ui,sans-serif;"; }
  function xBtnCss() { return "background:transparent;border:0;color:#fff;font-size:18px;cursor:pointer;"; }

  /* ---------------- feed ---------------- */
  function fetchFeed() {
    if (!window.fetch) return;
    try { var sh = window.__hqFeed; if (sh && sh.data && Date.now() - sh.at < 8000) return applyFeed(sh.data); } catch (e) {}
    fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    try { drawAttention(); } catch (e) {}
    try { drawBriefing(); } catch (e) {}
    try { drawRoomBeacons(); } catch (e) {}
    try { updateBeacon(); } catch (e) {}
    try { if (S.dir && S.dir.style.display === "block") renderDirList(); } catch (e) {}
  }

  /* ---------------- tick / dispose ---------------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    // mini-map "you are here" refresh (throttled)
    if (S.map && (S.t - S.lastMap > (S.low ? 0.8 : 0.3))) { S.lastMap = S.t; try { drawMiniMap(); } catch (e) {} }
    // gentle bob on room beacons
    if (!S.low && S.beacons.length) {
      for (var i = 0; i < S.beacons.length; i++) { var b = S.beacons[i]; b.sp.position.y = b.base + Math.sin(S.t * 1.5 + i) * 0.12; }
    }
    // beacon pulse
    if (S.beacon && S.beacon.g.visible && S.beacon.mat) { S.beacon.mat.opacity = 0.55 + Math.sin(S.t * 4) * 0.3; }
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

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqSmart = {
    show: function () { S && setVisible(true); },
    hide: function () { S && setVisible(false); },
    directory: function () { S && openDirectory(); },
    go: function (name) { if (!S) return false; var r = roomByQuery(name); return r ? glideTo(r) : false; },
    state: function () { return S ? { visible: S.visible, rooms: S.rooms.length, feed: !!S.feed, need: (function () { var r = neediestRoom(); return r ? r.id : null; })(), guests: loadGuests().length } : null; }
  };
})();
