/* hq-command.js — "Executive Command Center" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"command", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, canvasTex(w,h,draw), label,
 *         toast, esc, interact(mesh,fn,label) | interact[], QUALITY(), teleport, rooms / __hq.roomsInfo()).
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target}, health:"good|warn|bad",
 *     open_handoffs, fame, events:[{type,at,entity_id,page_id,data:{status}}] }
 *
 * Theme: the CEO's wall of giant screens + decision tools, built around the executive office.
 * Features (>=10), all around the executive room, QUALITY-scaled, defensive, clean dispose:
 *   1  Curved wall of big department screens behind the CEO desk (name + KPI + trend, live).
 *   2  "State of the company" headline board (one-line Arabic verdict from health + target).
 *   3  Risk radar (sweeping circle) that blips for problems (low stock / returns / handoffs).
 *   4  Goals / OKR board with animated progress bars (today vs target + derived goals).
 *   5  PA / announcement mic (interact) -> Arabic banner scrolls across the building.
 *   6  Red-alert button (interact) -> flips center to alert mode (red lighting) and back.
 *   7  Competitor / market watch board (themed) near the desk.
 *   8  Decision log wall listing recent company events (order milestones) in Arabic.
 *   9  Executive summary hologram above the desk (orders, sales, % of target, health), refreshes.
 *   10 Topbar button + unique keyboard toggle ("c") to show/hide the layer; window.__hqCommand debug.
 * Low quality: fewer screens, no radar sweep / hologram spin, lighter geometry.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "command" };
  var S = null;

  var DEPT_AR = {
    marketing: "التسويق", ads: "الإعلانات", sales: "المبيعات", service: "خدمة العملاء",
    crm: "إدارة العلاقات", export: "التصدير", staff: "الموظفين", meeting: "الاجتماعات",
    executive: "الإدارة التنفيذية", warehouse: "المستودع", procurement: "المشتريات",
    shipping: "الشحن", accounting: "المحاسبة", operations: "العمليات", hr: "الموارد البشرية",
    tech: "التقنية", botlab: "مختبر البوت", development: "التطوير", games: "الألعاب"
  };
  var SCREEN_DEPTS = ["sales", "marketing", "operations", "shipping", "accounting", "service", "warehouse", "procurement", "ads", "procurement"];

  function qual() { try { if (typeof S.ctx.QUALITY === "function") return S.ctx.QUALITY(); return (window.__hq && window.__hq.settings().quality) || "high"; } catch (e) { return "high"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); if (isFinite(n)) { try { return n.toLocaleString("ar-JO"); } catch (e) { return String(n); } } return String(v == null ? "—" : v); }
  function deptName(id, k) { return (k && k.label) || DEPT_AR[id] || id; }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = qual() === "low";
    S = { ctx: ctx, T: T, low: low, root: new T.Group(), disp: [], ui: [], myInteract: [],
      feed: null, timer: 0, t: 0, rooms: [], screens: [], radar: null, holo: null,
      okr: null, head: null, decision: null, compet: null, alert: false, alertLights: [],
      banner: null, bannerX: 0, visible: true };
    S.root.name = "hq-command";
    ctx.scene.add(S.root);
    try { S.rooms = (ctx.rooms && ctx.rooms.length ? ctx.rooms : (window.__hq && window.__hq.roomsInfo && window.__hq.roomsInfo())) || []; } catch (e) { S.rooms = []; }

    var R = execRoom();
    buildGeometry(R);
    buildHud();

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () { if (!S) return; if (!window.__hqFeed || Date.now() - (window.__hqFeed.at || 0) > 10000) fetchFeed(); else applyFeed(window.__hqFeed.data); }, 10000);
  };

  /* ---------------- helpers ---------------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); (parent || S.root).add(o); return o; }
  function dyn(w, h) { var cv = document.createElement("canvas"); cv.width = w; cv.height = h; var tex = new S.T.CanvasTexture(cv); tex.colorSpace = S.T.SRGBColorSpace; S.disp.push(tex); return { cv: cv, c: cv.getContext("2d"), tex: tex }; }
  function panelMesh(d, w, h, x, y, z, parent) { var pm = new S.T.MeshBasicMaterial({ map: d.tex, transparent: true }); S.disp.push(pm); return mesh(geo(new S.T.PlaneGeometry(w, h)), pm, x, y, z, parent); }
  function interact(m, fn, lbl) {
    try {
      if (typeof S.ctx.interact === "function") { S.ctx.interact(m, fn, lbl); return; }
      if (S.ctx.interact && S.ctx.interact.push) {
        var p = m.getWorldPosition(new S.T.Vector3());
        var it = { kind: "pc", pos: p, radius: 2.6, label: lbl, action: fn };
        S.ctx.interact.push(it); S.myInteract.push(it);
      }
    } catch (e) {}
  }
  function execRoom() {
    var rs = S.rooms || [], ex = null;
    for (var i = 0; i < rs.length; i++) { if (rs[i] && rs[i].id === "executive") { ex = rs[i]; break; } }
    if (!ex && rs.length) ex = rs[0];
    if (!ex) ex = { id: "executive", x0: -6, x1: 6, z0: 4, z1: 14 };
    var x0 = num(ex.x0), x1 = num(ex.x1), z0 = num(ex.z0), z1 = num(ex.z1);
    if (x1 < x0) { var tx = x0; x0 = x1; x1 = tx; }
    if (z1 < z0) { var tz = z0; z0 = z1; z1 = tz; }
    var farSide = z0 > 0; // room on +z side -> back wall at z1
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, x0: x0, x1: x1, z0: z0, z1: z1,
      backZ: farSide ? z1 - 0.2 : z0 + 0.2, faceDir: farSide ? -1 : 1 };
  }

  /* ---------------- build ---------------- */
  function buildGeometry(R) {
    S.R = R;
    buildScreens(R);     // 1
    buildHeadline(R);    // 2
    buildRadar(R);       // 3
    buildOKR(R);         // 4
    buildMic(R);         // 5
    buildAlertBtn(R);    // 6
    buildCompetitor(R);  // 7
    buildDecisionLog(R); // 8
    buildHologram(R);    // 9
    // subtle command-floor ring
    var ringM = new S.T.MeshBasicMaterial({ color: 0x1b2f4a, transparent: true, opacity: 0.5, side: S.T.DoubleSide });
    S.disp.push(ringM);
    var ring = mesh(geo(new S.T.RingGeometry(0.7, 2.6, 36)), ringM, R.cx, 0.02, R.cz);
    ring.rotation.x = -Math.PI / 2;
  }

  /* 1 — curved wall of big screens */
  function buildScreens(R) {
    var n = S.low ? 4 : 8, mid = (n - 1) / 2;
    var span = Math.min((R.x1 - R.x0) - 1.2, n * 1.35); if (!(span > 1)) span = n * 1.2;
    var baseY = 1.95, w = span / n * 0.92, h = w * 0.62;
    var bezel = mat(0x0c1522, { metalness: 0.5, roughness: 0.4 });
    for (var i = 0; i < n; i++) {
      var fx = R.cx + (n > 1 ? (-span / 2 + span * (i / (n - 1))) : 0);
      var dz = Math.abs(i - mid) * 0.22 * R.faceDir;       // ends recede toward wall
      var sz = R.backZ + R.faceDir * 0.12 - dz;
      var ry = (R.faceDir > 0 ? 0 : Math.PI) + (i - mid) * 0.11 * -R.faceDir;
      var frame = mesh(geo(new S.T.BoxGeometry(w + 0.08, h + 0.08, 0.08)), bezel, fx, baseY, sz);
      frame.rotation.y = ry;
      var d = dyn(256, 160);
      var scr = panelMesh(d, w, h, 0, 0, 0.055, frame);
      S.screens.push({ d: d, mesh: scr, dept: null });
    }
    drawScreens();
  }
  function screenDepts() {
    var k = (S.feed && S.feed.kpi) || {}, keys = Object.keys(k), out = [], seen = {};
    SCREEN_DEPTS.forEach(function (id) { if (!seen[id] && k[id]) { seen[id] = 1; out.push(id); } });
    keys.forEach(function (id) { if (!seen[id]) { seen[id] = 1; out.push(id); } });
    if (!out.length) out = SCREEN_DEPTS.slice();
    return out;
  }
  function drawScreens() {
    if (!S.screens.length) return;
    var depts = screenDepts(), k = (S.feed && S.feed.kpi) || {};
    S.screens.forEach(function (sc, i) {
      var id = depts[i % depts.length], e = k[id] || null, c = sc.c = sc.d.c, w = 256, hh = 160;
      sc.dept = id;
      var tr = e ? num(e.trend) : 0;
      var g = c.createLinearGradient(0, 0, 0, hh);
      if (S.alert) { g.addColorStop(0, "#3a0d12"); g.addColorStop(1, "#160506"); }
      else { g.addColorStop(0, "#10243b"); g.addColorStop(1, "#071320"); }
      c.fillStyle = g; c.fillRect(0, 0, w, hh);
      c.strokeStyle = S.alert ? "#ff5a5a" : "#2f6fdb"; c.lineWidth = 3; c.strokeRect(2, 2, w - 4, hh - 4);
      c.direction = "rtl"; c.textAlign = "right";
      c.fillStyle = "#cfe3ff"; c.font = "bold 24px system-ui,sans-serif";
      c.fillText(String(deptName(id, e)).slice(0, 16), w - 14, 36);
      c.fillStyle = "#ffffff"; c.font = "bold 40px system-ui,sans-serif";
      c.fillText(e ? (fmt(e.value) + " " + (e.unit || "")) : "—", w - 14, 92);
      var col = tr > 0 ? "#6ff0a0" : tr < 0 ? "#ff8f8f" : "#9fb2c6";
      var arw = tr > 0 ? "▲" : tr < 0 ? "▼" : "•";
      c.fillStyle = col; c.font = "bold 26px system-ui,sans-serif";
      c.fillText(arw + " " + fmt(Math.abs(tr)) + "%", w - 14, 138);
      // mini sparkline
      c.strokeStyle = col; c.lineWidth = 2; c.beginPath();
      for (var j = 0; j <= 10; j++) { var xx = 14 + j * 10, yy = 120 - Math.sin(j * 0.7 + i) * (6 + Math.min(14, Math.abs(tr))) ; if (j === 0) c.moveTo(xx, yy); else c.lineTo(xx, yy); }
      c.stroke();
      sc.d.tex.needsUpdate = true;
    });
  }

  /* 2 — state-of-company headline board */
  function buildHeadline(R) {
    var d = dyn(1024, 128), y = 3.0;
    var frame = mat(0x07101c, { metalness: 0.4, roughness: 0.5 });
    var fm = mesh(geo(new S.T.BoxGeometry(5.4, 0.78, 0.08)), frame, R.cx, y, R.backZ + R.faceDir * 0.05);
    fm.rotation.y = R.faceDir > 0 ? 0 : Math.PI;
    panelMesh(d, 5.2, 0.62, 0, 0, 0.06, fm);
    S.head = d; drawHeadline();
  }
  function verdict() {
    var t = (S.feed && S.feed.today) || {}, health = (S.feed && S.feed.health) || null;
    var orders = num(t.orders), sales = num(t.sales), target = num(t.target);
    var pct = target > 0 ? Math.round((orders / target) * 100) : 0;
    var hw = { good: "ممتاز", warn: "تحت المراقبة", bad: "يحتاج تدخّل" }[health] || "—";
    var line;
    if (health === "bad") line = "🔴 الوضع يحتاج تدخّل عاجل — ركّزوا على نقاط الخطر";
    else if (health === "warn") line = "🟡 الشركة تحت المراقبة — ناخذ حذرنا ونكمّل";
    else if (health === "good") line = "🟢 الشركة بأحسن حالاتها — نكمّل على نفس الوتيرة";
    else line = "لوحة قيادة الإدارة التنفيذية";
    if (target > 0) line += "  ·  تحقيق الهدف " + pct + "%";
    return { line: line, pct: pct, health: health, hw: hw };
  }
  function drawHeadline() {
    if (!S.head) return;
    var v = verdict(), c = S.head.c, w = 1024, h = 128;
    var bad = v.health === "bad" || S.alert;
    c.fillStyle = bad ? "#1a0607" : "#050d16"; c.fillRect(0, 0, w, h);
    var bar = v.health === "bad" ? "#ff5a5a" : v.health === "warn" ? "#ffc14d" : v.health === "good" ? "#5af08a" : "#4d8fff";
    c.fillStyle = bar; c.fillRect(0, 0, w, 6); c.fillRect(0, h - 6, w, 6);
    c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = "#ffffff";
    c.font = "bold 44px system-ui,sans-serif"; c.fillText("حالة الشركة", w / 2, 50);
    c.font = "600 34px system-ui,sans-serif"; c.fillStyle = "#cfe0f2";
    c.fillText(v.line, w / 2, 98);
    S.head.tex.needsUpdate = true;
  }

  /* 3 — risk radar */
  function buildRadar(R) {
    var side = R.faceDir > 0 ? 1 : -1, x = R.x1 - 1.4, z = R.cz + side * 1.4;
    var ped = mat(0x182230, { metalness: 0.4 });
    mesh(geo(new S.T.CylinderGeometry(0.55, 0.65, 0.9, 16)), ped, x, 0.45, z);
    var d = dyn(256, 256);
    var sc = new S.T.MeshBasicMaterial({ map: d.tex, transparent: true });
    S.disp.push(sc);
    var disc = mesh(geo(new S.T.CircleGeometry(0.72, 40)), sc, x, 0.92, z);
    disc.rotation.x = -Math.PI / 2;
    // sweep line (own plane)
    var sweepM = new S.T.MeshBasicMaterial({ color: 0x45ff8a, transparent: true, opacity: 0.35, side: S.T.DoubleSide, depthWrite: false });
    S.disp.push(sweepM);
    var sweep = mesh(geo(new S.T.PlaneGeometry(0.7, 0.04)), sweepM, 0.35, 0.93, 0, null);
    var sweepG = new S.T.Group(); sweepG.position.set(x, 0.93, z); S.root.add(sweepG);
    sweep.position.set(0.35, 0, 0); sweepG.remove(sweep); sweepG.add(sweep);
    S.radar = { d: d, disc: disc, sweep: sweepG, ang: 0 };
    drawRadar();
  }
  function risks() {
    var out = [], k = (S.feed && S.feed.kpi) || {};
    var hand = num(S.feed && S.feed.open_handoffs);
    if (hand > 0) out.push({ t: "تسليمات معلّقة (" + fmt(hand) + ")", sev: hand > 5 ? 1 : 0.6 });
    Object.keys(k).forEach(function (id) {
      var e = k[id]; if (!e) return; var tr = num(e.trend);
      if (/stock|warehouse|procurement|inventory/.test(id) && num(e.value) < 10) out.push({ t: deptName(id, e) + " مخزون منخفض", sev: 0.9 });
      if (/return|service/.test(id) && tr < 0) out.push({ t: deptName(id, e) + " مرتجعات/تراجع", sev: 0.7 });
      else if (tr <= -15) out.push({ t: deptName(id, e) + " تراجع حاد", sev: 0.8 });
    });
    if ((S.feed && S.feed.health) === "bad") out.push({ t: "مؤشر الصحة العام أحمر", sev: 1 });
    return out.slice(0, 8);
  }
  function drawRadar() {
    if (!S.radar) return;
    var c = S.radar.d.c, w = 256, cx = 128, cy = 128, rr = 118;
    c.clearRect(0, 0, w, w);
    c.fillStyle = "#04140c"; c.beginPath(); c.arc(cx, cy, rr, 0, 7); c.fill();
    c.strokeStyle = "rgba(80,255,150,.4)"; c.lineWidth = 2;
    for (var g = 1; g <= 3; g++) { c.beginPath(); c.arc(cx, cy, rr * g / 3, 0, 7); c.stroke(); }
    c.beginPath(); c.moveTo(cx - rr, cy); c.lineTo(cx + rr, cy); c.moveTo(cx, cy - rr); c.lineTo(cx, cy + rr); c.stroke();
    var rk = risks();
    rk.forEach(function (r, i) {
      var a = (i / Math.max(1, rk.length)) * Math.PI * 2 + i, rad = rr * (0.35 + 0.55 * (1 - r.sev * 0.5));
      var x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
      c.fillStyle = r.sev >= 0.9 ? "#ff5a5a" : r.sev >= 0.7 ? "#ffb14d" : "#ffe066";
      c.beginPath(); c.arc(x, y, 7, 0, 7); c.fill();
    });
    c.fillStyle = "#8affc0"; c.font = "bold 22px system-ui,sans-serif"; c.textAlign = "center"; c.direction = "rtl";
    c.fillText("رادار المخاطر · " + fmt(rk.length), cx, 24);
    S.radar.d.tex.needsUpdate = true;
  }

  /* 4 — OKR / goals board */
  function buildOKR(R) {
    var side = R.faceDir > 0 ? 1 : -1, x = R.x0 + 0.25, z = R.cz - side * 2.4;
    var d = dyn(512, 640);
    var frame = mat(0x0a1420, { metalness: 0.3 });
    var fm = mesh(geo(new S.T.BoxGeometry(0.08, 2.5, 2.0)), frame, x, 1.75, z);
    var pm = new S.T.MeshBasicMaterial({ map: d.tex, transparent: true }); S.disp.push(pm);
    var p = mesh(geo(new S.T.PlaneGeometry(1.9, 2.4)), pm, x + 0.06, 1.75, z);
    p.rotation.y = Math.PI / 2;
    S.okr = d; drawOKR();
  }
  function goals() {
    var t = (S.feed && S.feed.today) || {};
    var orders = num(t.orders), sales = num(t.sales), target = num(t.target);
    var salesTarget = target > 0 ? target * 12 : (sales > 0 ? sales * 1.25 : 0);
    var hand = num(S.feed && S.feed.open_handoffs);
    return [
      { label: "طلبات اليوم مقابل الهدف", v: orders, goal: target, unit: "طلب" },
      { label: "مبيعات اليوم مقابل الهدف", v: sales, goal: salesTarget, unit: "" },
      { label: "تصفية التسليمات المعلّقة", v: Math.max(0, 20 - hand), goal: 20, unit: "" },
      { label: "رضا الأداء العام", v: ((S.feed && S.feed.health) === "good") ? 100 : (S.feed && S.feed.health) === "warn" ? 60 : (S.feed && S.feed.health) === "bad" ? 25 : 0, goal: 100, unit: "%" }
    ];
  }
  function drawOKR() {
    if (!S.okr) return;
    var c = S.okr.c, w = 512, h = 640, gs = goals();
    c.fillStyle = "#07121e"; c.fillRect(0, 0, w, h);
    c.fillStyle = "#4d8fff"; c.fillRect(0, 0, w, 8);
    c.direction = "rtl"; c.textAlign = "right";
    c.fillStyle = "#ffffff"; c.font = "bold 40px system-ui,sans-serif";
    c.fillText("🎯 أهداف الإدارة", w - 24, 64);
    gs.forEach(function (gg, i) {
      var y = 130 + i * 118, pct = gg.goal > 0 ? Math.max(0, Math.min(1, gg.v / gg.goal)) : 0;
      c.fillStyle = "#bcd2ea"; c.font = "600 26px system-ui,sans-serif";
      c.fillText(gg.label, w - 24, y);
      c.fillStyle = "#17283a"; c.fillRect(24, y + 16, w - 48, 32);
      var col = pct >= 0.8 ? "#5af08a" : pct >= 0.4 ? "#ffc14d" : "#ff7a7a";
      c.fillStyle = col; c.fillRect(24, y + 16, (w - 48) * pct, 32);
      c.fillStyle = "#ffffff"; c.font = "bold 24px system-ui,sans-serif"; c.textAlign = "left";
      c.fillText(Math.round(pct * 100) + "% · " + fmt(gg.v) + (gg.unit ? " " + gg.unit : ""), 30, y + 40);
      c.textAlign = "right";
    });
    S.okr.tex.needsUpdate = true;
  }

  /* 5 — PA / announcement mic */
  function buildMic(R) {
    var side = R.faceDir > 0 ? 1 : -1, x = R.cx + 0.9, z = R.cz - R.faceDir * 0.6;
    var g = new S.T.Group(); g.position.set(x, 0.95, z); S.root.add(g);
    var stand = mat(0x111820, { metalness: 0.6, roughness: 0.3 });
    mesh(geo(new S.T.CylinderGeometry(0.02, 0.02, 0.5, 8)), stand, 0, -0.1, 0, g);
    var headM = mat(0x2a333d, { metalness: 0.7, roughness: 0.25 });
    var mh = mesh(geo(new S.T.SphereGeometry(0.09, 12, 10)), headM, 0, 0.2, 0, g);
    mh.scale.set(1, 1.3, 1);
    var baseM = mat(0x0c1016, { metalness: 0.5 });
    mesh(geo(new S.T.CylinderGeometry(0.11, 0.13, 0.05, 12)), baseM, 0, -0.33, 0, g);
    interact(mh, announce, "📢 بثّ إعلان للمبنى");
    S.mic = mh;
  }
  function announce() {
    var v = verdict(), msgs = [
      "📢 تعميم من الإدارة التنفيذية: " + v.line,
      "📢 شكراً لكل الفرق على المجهود — نكمّل نحو الهدف",
      "📢 تذكير: راجعوا رادار المخاطر وحدّثوا حالة التسليمات"
    ];
    var t = (S.feed && S.feed.today) || {};
    if (num(t.target) > 0) msgs.unshift("📢 تحقيق الهدف اليوم " + v.pct + "% — يلا نكمّل!");
    startBanner(msgs[(Math.random() * msgs.length) | 0]);
    try { S.ctx.toast && S.ctx.toast("📢 تمّ بثّ الإعلان"); } catch (e) {}
  }
  function startBanner(text) {
    if (!S.banner) {
      var b = document.createElement("div");
      b.id = "cmdBanner";
      b.style.cssText = "position:fixed;top:0;left:0;width:100%;z-index:80;direction:rtl;white-space:nowrap;overflow:hidden;background:linear-gradient(90deg,#4d1515,#8a2020,#4d1515);color:#fff;font:700 22px system-ui,sans-serif;padding:10px 0;box-shadow:0 4px 18px rgba(0,0,0,.5);pointer-events:none";
      var span = document.createElement("span"); span.id = "cmdBannerText"; span.style.cssText = "display:inline-block;padding-left:100%";
      b.appendChild(span); document.body.appendChild(b); S.ui.push(b); S.banner = { el: b, span: span, x: 0 };
    }
    S.banner.span.textContent = text + "        ";
    S.banner.el.style.display = "block";
    S.banner.x = (typeof innerWidth !== "undefined" ? innerWidth : 1000);
    S.banner.span.style.transform = "translateX(0)";
    S.banner.life = 0;
  }

  /* 6 — red-alert button */
  function buildAlertBtn(R) {
    var side = R.faceDir > 0 ? 1 : -1, x = R.cx - 0.9, z = R.cz - R.faceDir * 0.6;
    var g = new S.T.Group(); g.position.set(x, 0.95, z); S.root.add(g);
    var base = mat(0x14181e, { metalness: 0.5 });
    mesh(geo(new S.T.CylinderGeometry(0.14, 0.16, 0.08, 16)), base, 0, 0, 0, g);
    var btnM = mat(0xcc2222, { emissive: 0x440000, roughness: 0.4 }); S.alertBtnM = btnM;
    var btn = mesh(geo(new S.T.CylinderGeometry(0.1, 0.11, 0.07, 20)), btnM, 0, 0.07, 0, g);
    // red lighting for alert mode
    var pl = new S.T.PointLight(0xff2020, 0, 14); pl.position.set(R.cx, 2.6, R.cz); S.root.add(pl); S.alertLights.push(pl);
    interact(btn, toggleAlert, "🚨 وضع الطوارئ");
    S.alertBtn = btn;
  }
  function toggleAlert() {
    S.alert = !S.alert;
    try { S.ctx.toast && S.ctx.toast(S.alert ? "🚨 تفعيل وضع الطوارئ" : "✅ إلغاء وضع الطوارئ"); } catch (e) {}
    if (S.alert) startBanner("🚨 وضع الطوارئ مُفعّل — كل الفرق على أهبة الاستعداد");
    else if (S.banner) S.banner.el.style.display = "none";
    drawScreens(); drawHeadline();
  }

  /* 7 — competitor / market watch */
  function buildCompetitor(R) {
    var side = R.faceDir > 0 ? 1 : -1, x = R.x1 - 0.25, z = R.cz - side * 2.4;
    var d = dyn(512, 384);
    var frame = mat(0x0a1420, { metalness: 0.3 });
    mesh(geo(new S.T.BoxGeometry(0.08, 1.7, 2.0)), frame, x, 2.0, z);
    var pm = new S.T.MeshBasicMaterial({ map: d.tex, transparent: true }); S.disp.push(pm);
    var p = mesh(geo(new S.T.PlaneGeometry(1.9, 1.5)), pm, x - 0.06, 2.0, z);
    p.rotation.y = -Math.PI / 2;
    S.compet = d; drawCompetitor();
  }
  function drawCompetitor() {
    if (!S.compet) return;
    var c = S.compet.c, w = 512, h = 384;
    var t = (S.feed && S.feed.today) || {}, share = num(t.orders);
    var rows = [
      { n: "شركتنا", v: Math.max(38, Math.min(70, 42 + (share % 20))), c: "#5af08a" },
      { n: "المنافس أ", v: 28, c: "#ffc14d" },
      { n: "المنافس ب", v: 19, c: "#ff7a7a" },
      { n: "آخرون", v: 13, c: "#8ea2b8" }
    ];
    c.fillStyle = "#08121d"; c.fillRect(0, 0, w, h); c.fillStyle = "#ff8f4d"; c.fillRect(0, 0, w, 8);
    c.direction = "rtl"; c.textAlign = "right"; c.fillStyle = "#fff"; c.font = "bold 36px system-ui,sans-serif";
    c.fillText("📊 مراقبة السوق", w - 20, 56);
    rows.forEach(function (r, i) {
      var y = 110 + i * 64;
      c.fillStyle = "#bcd2ea"; c.font = "600 24px system-ui,sans-serif"; c.fillText(r.n, w - 20, y);
      c.fillStyle = "#15273a"; c.fillRect(20, y + 10, w - 40, 26);
      c.fillStyle = r.c; c.fillRect(20, y + 10, (w - 40) * (r.v / 100), 26);
      c.fillStyle = "#fff"; c.font = "bold 20px system-ui,sans-serif"; c.textAlign = "left"; c.fillText(r.v + "%", 26, y + 31); c.textAlign = "right";
    });
    S.compet.tex.needsUpdate = true;
  }

  /* 8 — decision log wall */
  function buildDecisionLog(R) {
    var side = R.faceDir > 0 ? 1 : -1, x = R.x0 + 0.25, z = R.cz + side * 2.4;
    var d = dyn(512, 640);
    var frame = mat(0x0a1420, { metalness: 0.3 });
    mesh(geo(new S.T.BoxGeometry(0.08, 2.5, 2.0)), frame, x, 1.75, z);
    var pm = new S.T.MeshBasicMaterial({ map: d.tex, transparent: true }); S.disp.push(pm);
    var p = mesh(geo(new S.T.PlaneGeometry(1.9, 2.4)), pm, x + 0.06, 1.75, z);
    p.rotation.y = Math.PI / 2;
    S.decision = d; drawDecision();
  }
  function statusAr(s) {
    var m = { new: "طلب جديد", confirmed: "تم التأكيد", processing: "قيد المعالجة", shipped: "تم الشحن",
      delivered: "تم التسليم", returned: "مرتجع", cancelled: "ملغي", paid: "تم الدفع", pending: "معلّق" };
    return m[String(s || "").toLowerCase()] || (s ? String(s) : "تحديث");
  }
  function drawDecision() {
    if (!S.decision) return;
    var c = S.decision.c, w = 512, h = 640;
    var ev = (S.feed && Array.isArray(S.feed.events)) ? S.feed.events.slice(0, 9) : [];
    c.fillStyle = "#07121e"; c.fillRect(0, 0, w, h); c.fillStyle = "#4df0d2"; c.fillRect(0, 0, w, 8);
    c.direction = "rtl"; c.textAlign = "right"; c.fillStyle = "#fff"; c.font = "bold 36px system-ui,sans-serif";
    c.fillText("📜 سجل القرارات", w - 22, 58);
    if (!ev.length) { c.fillStyle = "#8ea2b8"; c.font = "600 26px system-ui,sans-serif"; c.fillText("لسا ما في أحداث مسجّلة", w - 22, 130); }
    ev.forEach(function (e, i) {
      var y = 108 + i * 56, st = statusAr(e && e.data && e.data.status), id = (e && (e.entity_id || e.page_id)) || "";
      c.fillStyle = i % 2 ? "#0c1826" : "#0a1521"; c.fillRect(16, y - 26, w - 32, 48);
      c.fillStyle = "#4df0d2"; c.font = "bold 22px system-ui,sans-serif"; c.fillText("● " + st, w - 24, y + 4);
      c.fillStyle = "#9fb2c6"; c.font = "500 20px system-ui,sans-serif"; c.textAlign = "left";
      c.fillText("#" + String(id).slice(0, 14), 24, y + 4); c.textAlign = "right";
    });
    S.decision.tex.needsUpdate = true;
  }

  /* 9 — executive summary hologram above desk */
  function buildHologram(R) {
    var g = new S.T.Group(); g.position.set(R.cx, 1.75, R.cz); S.root.add(g);
    // beam/base
    var beamM = new S.T.MeshBasicMaterial({ color: 0x3aa0ff, transparent: true, opacity: 0.12, side: S.T.DoubleSide, depthWrite: false });
    S.disp.push(beamM);
    var beam = mesh(geo(new S.T.CylinderGeometry(0.55, 0.12, 0.85, 20, 1, true)), beamM, 0, 0, 0, g);
    var d = dyn(512, 512);
    var pm = new S.T.MeshBasicMaterial({ map: d.tex, transparent: true, depthWrite: false, side: S.T.DoubleSide });
    S.disp.push(pm);
    var panel = mesh(geo(new S.T.PlaneGeometry(1.0, 1.0)), pm, 0, 0.35, 0, g);
    S.holo = { g: g, d: d, panel: panel, spin: 0 };
    drawHologram();
  }
  function drawHologram() {
    if (!S.holo) return;
    var c = S.holo.d.c, w = 512, cx = 256;
    var t = (S.feed && S.feed.today) || {}, v = verdict();
    c.clearRect(0, 0, w, w);
    c.strokeStyle = "rgba(90,180,255,.5)"; c.lineWidth = 3;
    c.strokeRect(40, 40, w - 80, w - 80);
    c.direction = "rtl"; c.textAlign = "center";
    c.fillStyle = "#bfe4ff"; c.font = "bold 40px system-ui,sans-serif"; c.fillText("الملخّص التنفيذي", cx, 100);
    c.fillStyle = "#ffffff"; c.font = "bold 58px system-ui,sans-serif";
    c.fillText(fmt(num(t.orders)), cx, 190); c.fillStyle = "#8fd0ff"; c.font = "600 26px system-ui,sans-serif"; c.fillText("طلبات اليوم", cx, 226);
    c.fillStyle = "#ffffff"; c.font = "bold 50px system-ui,sans-serif"; c.fillText(fmt(num(t.sales)), cx, 300);
    c.fillStyle = "#8fd0ff"; c.font = "600 26px system-ui,sans-serif"; c.fillText("المبيعات", cx, 334);
    var col = v.health === "bad" ? "#ff6b6b" : v.health === "warn" ? "#ffc14d" : "#5af08a";
    c.fillStyle = col; c.font = "bold 46px system-ui,sans-serif"; c.fillText(v.pct + "%", cx, 404);
    c.fillStyle = "#8fd0ff"; c.font = "600 24px system-ui,sans-serif"; c.fillText("من الهدف · الصحة: " + v.hw, cx, 440);
    S.holo.d.tex.needsUpdate = true;
  }

  /* ---------------- HUD / toggle ---------------- */
  function buildHud() {
    var bar = document.getElementById("topbar");
    if (bar && !document.getElementById("cmdBtn")) {
      var b = document.createElement("button"); b.id = "cmdBtn"; b.textContent = "🎛️"; b.title = "مركز القيادة (c)";
      b.onclick = function (e) { e.stopPropagation(); setVisible(!S.visible); };
      bar.appendChild(b); S.ui.push(b); S.btn = b;
    }
    S.onKey = function (e) {
      if (!S) return;
      try {
        var tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) return;
      } catch (x) {}
      if (e.key === "c" || e.key === "C" || e.key === "ؤ") setVisible(!S.visible);
    };
    try { window.addEventListener("keydown", S.onKey); } catch (e) {}
  }
  function setVisible(v) {
    S.visible = !!v;
    if (S.root) S.root.visible = S.visible;
    if (S.btn) S.btn.style.opacity = S.visible ? "1" : "0.5";
    if (!S.visible && S.banner) S.banner.el.style.display = "none";
    try { S.ctx.toast && S.ctx.toast(S.visible ? "🎛️ مركز القيادة ظاهر" : "🎛️ مركز القيادة مخفي"); } catch (e) {}
  }

  /* ---------------- feed ---------------- */
  function fetchFeed() {
    if (!window.fetch) return;
    var sh = window.__hqFeed; if (sh && sh.data && Date.now() - (sh.at || 0) < 9000) return applyFeed(sh.data);
    fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    try { drawScreens(); } catch (e) {}
    try { drawHeadline(); } catch (e) {}
    try { drawRadar(); } catch (e) {}
    try { drawOKR(); } catch (e) {}
    try { drawCompetitor(); } catch (e) {}
    try { drawDecision(); } catch (e) {}
    try { drawHologram(); } catch (e) {}
  }

  /* ---------------- tick / dispose ---------------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    if (!S.visible) return;
    if (!S.low && S.radar && S.radar.sweep) { S.radar.ang += dt * 1.6; S.radar.sweep.rotation.y = S.radar.ang; }
    if (!S.low && S.holo) { S.holo.spin += dt * 0.5; S.holo.panel.rotation.y = S.holo.spin; }
    if (S.alert) {
      var p = 0.5 + 0.5 * Math.sin(S.t * 6);
      for (var i = 0; i < S.alertLights.length; i++) S.alertLights[i].intensity = 1.2 + p * 1.8;
      if (S.alertBtnM) S.alertBtnM.emissive && S.alertBtnM.emissive.setRGB(0.3 + p * 0.5, 0, 0);
    } else {
      for (var j = 0; j < S.alertLights.length; j++) S.alertLights[j].intensity = 0;
      if (S.alertBtnM && S.alertBtnM.emissive) S.alertBtnM.emissive.setRGB(0.27, 0, 0);
    }
    if (S.banner && S.banner.el.style.display !== "none") {
      S.banner.x -= dt * 220;
      var span = S.banner.span, wText = span.offsetWidth || 400;
      if (S.banner.x < -wText) { S.banner.life = (S.banner.life || 0) + 1; if (S.banner.life >= 2) { S.banner.el.style.display = "none"; } else { S.banner.x = (typeof innerWidth !== "undefined" ? innerWidth : 1000); } }
      span.style.transform = "translateX(" + Math.round(S.banner.x) + "px)";
    }
  };

  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { if (S.onKey) window.removeEventListener("keydown", S.onKey); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    if (S.myInteract.length && S.ctx.interact && S.ctx.interact.splice) {
      S.myInteract.forEach(function (it) { var i = S.ctx.interact.indexOf(it); if (i >= 0) S.ctx.interact.splice(i, 1); });
    }
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqCommand = {
    toggle: function () { if (S) setVisible(!S.visible); },
    alert: function () { if (S) toggleAlert(); },
    announce: function (txt) { if (S) { if (txt) startBanner(String(txt)); else announce(); } },
    state: function () { return S ? { visible: S.visible, alert: S.alert, screens: S.screens.length, feed: !!S.feed, risks: (S.feed ? risks().length : 0) } : null; }
  };
})();
