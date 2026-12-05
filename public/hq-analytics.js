/* hq-analytics.js — "Holographic Analytics Gallery" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"analytics", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, renderer, canvasTex, label,
 *         toast, esc, rooms, reception, CZ, X0, XEND, H, EYE, GOLD, interact, QUALITY).
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target},
 *     health, open_handoffs, fame:{page,customer,ad}, events:[{type,at,entity_id,page_id,data:{status}}] }
 *
 * Gallery of live data-viz, all RTL Arabic, procedural only, scaling with QUALITY():
 *  1) 3D bar towers (sales/orders vs target) growing in real time — reception.
 *  2) Per-department KPI leaderboard podium (ranked by kpi value) — reception.
 *  3) Live orders ticker ribbon scrolling events[] text — corridor ceiling.
 *  4) Revenue ring gauge (today vs target %, color by health) — reception.
 *  5) Floor heatmap glowing under busiest departments (kpi value/trend) — corridor.
 *  6) Today-vs-yesterday scoreboard panel — reception.
 *  7) Amman wall clock (live) + date panel — reception.
 *  8) Wall of fame: top-3 pages bar chart (different angle from hq-life) — corridor.
 *  9) Celebration pulse when today.sales >= target (subtle) — above gauge.
 * 10) Legend/title board (Arabic) + toggle button (world interact + keyboard) to hide/show.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "analytics" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : String(v == null ? "—" : v); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------------- init ---------------- */
  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = q() === "low";
    S = {
      ctx: ctx, T: T, low: low, root: new T.Group(), disp: [], ui: [],
      feed: null, timer: 0, t: 0, visible: true,
      tmpC: new T.Color(), tmpC2: new T.Color()
    };
    S.root.name = "hq-analytics";
    ctx.scene.add(S.root);

    // department rooms for heatmap / leaderboard
    try {
      S.rooms = (ctx.rooms || (window.__hq && window.__hq.roomsInfo && window.__hq.roomsInfo()) || [])
        .filter(function (r) { return r && r.id && r.id !== "corridor" && r.id !== "reception" && !/^lounge/.test(r.id); });
    } catch (e) { S.rooms = []; }

    // reception rect (anchor for most panels)
    var rc = ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    S.rc = rc;
    S.recX = (rc.x0 + rc.x1) / 2;
    S.recZ = (rc.z0 + rc.z1) / 2;
    S.CZ = num(ctx.CZ) || 3.2;
    S.H = num(ctx.H) || 3.2;
    S.GOLD = (ctx.GOLD != null) ? ctx.GOLD : 0xf3cf6b;

    try {
      buildTowers();
      buildPodium();
      buildGauge();
      buildScoreboard();
      buildClock();
      buildTicker();
      buildHeatmap();
      buildPagesChart();
      buildLegend();
      buildHud();
    } catch (e) { /* defensive: partial build still ticks */ }

    // shared feed bus (from hq-magic) + own fallback poll
    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () {
      try { if (!window.__hqFeed || Date.now() - window.__hqFeed.at > 10000) fetchFeed(); } catch (e) {}
    }, 10000);
  };

  /* ---------------- helpers ---------------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.6, metalness: 0.1 }, o || {})); S.disp.push(m); return m; }
  function basic(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); (parent || S.root).add(o); return o; }

  // canvas-texture panel (RTL Arabic). drawFn(ctx2d,w,h). Returns {cv,tex,mesh,redraw}.
  function panel(w3, h3, x, y, z, ry, cw, ch, drawFn) {
    var T = S.T, cv = document.createElement("canvas");
    cv.width = cw || 512; cv.height = ch || 512;
    var tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace || tex.colorSpace; S.disp.push(tex);
    var pm = new T.MeshBasicMaterial({ map: tex, transparent: true }); S.disp.push(pm);
    var g = geo(new T.PlaneGeometry(w3, h3));
    var o = new T.Mesh(g, pm); o.position.set(x, y, z); if (ry != null) o.rotation.y = ry; S.root.add(o);
    var p = {
      cv: cv, tex: tex, mesh: o, draw: drawFn,
      redraw: function () { try { drawFn(cv.getContext("2d"), cv.width, cv.height); tex.needsUpdate = true; } catch (e) {} }
    };
    p.redraw();
    return p;
  }

  function bg(c, color1, color2, w, h) {
    var gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, color1); gr.addColorStop(1, color2);
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
  }
  function healthColor(hp) { // 0..1 fill ratio
    if (hp >= 1) return "#7ef0a8";
    if (hp >= 0.75) return "#8ef0b0";
    if (hp >= 0.4) return "#f3cf6b";
    return "#ff9a9a";
  }
  function healthHex(hp) {
    if (hp >= 1) return 0x5fe08f;
    if (hp >= 0.75) return 0x6fd89a;
    if (hp >= 0.4) return 0xf3cf6b;
    return 0xff7a7a;
  }

  /* ---------------- 1) bar towers: today sales/orders vs target ---------------- */
  function buildTowers() {
    var T = S.T, baseX = S.rc.x0 + 2.2, z = S.recZ + 3.4;
    var plate = mesh(geo(new T.BoxGeometry(3.4, 0.12, 1.6)), mat(0x1a1430, { metalness: 0.4, roughness: 0.5 }), baseX + 1.0, 0.06, z);
    var seg = S.low ? 1 : 10;
    function tower(ox, col, labelTx) {
      var g = geo(new T.CylinderGeometry(0.33, 0.33, 1, seg, 1, false));
      var m = new T.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.5, transparent: true, opacity: 0.86, roughness: 0.3 });
      S.disp.push(m);
      var o = mesh(g, m, baseX + ox, 0, z); o.scale.y = 0.02; o.position.y = 0.01;
      var cap = mesh(geo(new T.SphereGeometry(0.33, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)), m, baseX + ox, 0.02, z);
      var lbl = makeLabel(labelTx, baseX + ox, 0.2, z, 0.9);
      return { o: o, cap: cap, m: m, lbl: lbl, cur: 0, target: 0 };
    }
    S.towers = {
      sales: tower(0.0, 0x4fc3ff, "المبيعات"),
      orders: tower(1.0, 0xffb14f, "الطلبات"),
      target: tower(2.0, 0x9a7bff, "الهدف")
    };
    makeLabel("📊 اليوم مقابل الهدف", baseX + 1.0, 2.9, z, 1.4, "#f3cf6b");
  }
  function makeLabel(text, x, y, z, scale, color) {
    try {
      if (S.ctx.label) {
        var sp = S.ctx.label(text, { color: color || "#eaf2ff" });
        if (sp) { sp.position.set(x, y, z); if (scale) sp.scale.multiplyScalar(scale); S.root.add(sp); if (sp.material) S.disp.push(sp.material); if (sp.material && sp.material.map) S.disp.push(sp.material.map); return sp; }
      }
    } catch (e) {}
    // fallback sprite
    var T = S.T, cv = document.createElement("canvas"); cv.width = 256; cv.height = 64;
    var c = cv.getContext("2d"); c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = color || "#eaf2ff";
    c.font = "bold 40px system-ui,sans-serif"; c.fillText(String(text), 128, 46);
    var tex = new T.CanvasTexture(cv); S.disp.push(tex);
    var sm = new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }); S.disp.push(sm);
    var s = new T.Sprite(sm); s.position.set(x, y, z); s.scale.set((scale || 1) * 1.6, (scale || 1) * 0.4, 1); S.root.add(s);
    return s;
  }
  function updateTowers() {
    if (!S.towers) return;
    var td = (S.feed && S.feed.today) || {};
    var sales = num(td.sales), orders = num(td.orders), target = num(td.target) || Math.max(sales, 1);
    var maxV = Math.max(sales, orders, target, 1);
    S.towers.sales.target = (sales / maxV) * 2.4;
    S.towers.orders.target = (orders / maxV) * 2.4;
    S.towers.target.target = (target / maxV) * 2.4;
    S.towers.sales.valTxt = fmt(sales);
    S.towers.orders.valTxt = fmt(orders);
    S.towers.target.valTxt = fmt(target);
  }
  function tickTowers(dt) {
    if (!S.towers) return;
    ["sales", "orders", "target"].forEach(function (k) {
      var tw = S.towers[k];
      tw.cur += (tw.target - tw.cur) * Math.min(1, dt * 2);
      var h = Math.max(0.02, tw.cur);
      tw.o.scale.y = h; tw.o.position.y = h / 2;
      tw.cap.position.y = h;
      if (!S.low) tw.m.emissiveIntensity = 0.4 + Math.sin(S.t * 2 + (k === "orders" ? 1 : k === "target" ? 2 : 0)) * 0.12;
    });
  }

  /* ---------------- 2) department KPI leaderboard podium ---------------- */
  function buildPodium() {
    var T = S.T, baseX = S.recX + 0.5, z = S.rc.z1 - 2.6;
    makeLabel("🏅 ترتيب الأقسام", baseX, 2.4, z, 1.3, "#f3cf6b");
    var cols = [0xf3cf6b, 0xc7d0dc, 0xcd7f32];
    S.podium = [];
    for (var i = 0; i < 3; i++) {
      var ox = (i - 1) * 1.1;
      var g = geo(new T.BoxGeometry(0.9, 1, 0.9));
      var m = mat(cols[i], { emissive: cols[i], emissiveIntensity: 0.25, metalness: 0.5, roughness: 0.3 });
      var hgt = [1.3, 0.9, 0.6][i];
      var block = mesh(g, m, baseX + ox, hgt / 2, z); block.scale.y = hgt;
      var holo = panel(0.95, 0.5, baseX + ox, hgt + 0.35, z, 0, 256, 128, function () {});
      S.podium.push({ block: block, holo: holo, rank: i, ox: ox });
    }
    drawPodium();
  }
  function kpiRanked() {
    var k = (S.feed && S.feed.kpi) || {}, arr = [];
    for (var id in k) { if (Object.prototype.hasOwnProperty.call(k, id)) { var e = k[id] || {}; arr.push({ id: id, label: e.label || id, value: num(e.value), unit: e.unit || "", trend: num(e.trend) }); } }
    arr.sort(function (a, b) { return b.value - a.value; });
    return arr;
  }
  function drawPodium() {
    if (!S.podium) return;
    var ranked = kpiRanked();
    S.podium.forEach(function (p, i) {
      var it = ranked[i];
      p.holo.draw = function (c, w, h) {
        c.clearRect(0, 0, w, h);
        c.fillStyle = "rgba(14,10,28,0.72)"; c.fillRect(0, 0, w, h);
        c.direction = "rtl"; c.textAlign = "center";
        c.fillStyle = ["#f3cf6b", "#e6edf5", "#e0a56a"][i];
        c.font = "bold 30px system-ui,sans-serif";
        c.fillText(["🥇", "🥈", "🥉"][i] + " " + (it ? it.label : "—"), w / 2, 46);
        if (it) { c.fillStyle = "#8ef0b0"; c.font = "26px system-ui,sans-serif"; c.fillText(fmt(it.value) + " " + it.unit, w / 2, 90); }
      };
      p.holo.redraw();
    });
  }

  /* ---------------- 3) live orders ticker ribbon ---------------- */
  function buildTicker() {
    var T = S.T, cw = 2048, ch = 128;
    var cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
    var tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace || tex.colorSpace;
    tex.wrapS = T.RepeatWrapping; tex.repeat.x = 4; S.disp.push(tex);
    var m = new T.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.9, side: T.DoubleSide }); S.disp.push(m);
    var z = -S.CZ + 0.05, y = S.H - 0.35;
    var g = geo(new T.PlaneGeometry(Math.max(8, (num(S.ctx.XEND) - num(S.ctx.X0)) || 20), 0.42));
    var cx = ((num(S.ctx.X0) + num(S.ctx.XEND)) / 2) || S.recX + 6;
    var o = mesh(g, m, cx, y, z); // runs along corridor wall
    S.ticker = { cv: cv, tex: tex, mesh: o, off: 0, text: "بانتظار الطلبات…" };
    drawTicker();
  }
  function eventText(ev) {
    if (!ev || typeof ev !== "object") return "";
    var st = (ev.data && ev.data.status) || ev.type || "حدث";
    var map = { paid: "💰 طلب مدفوع", new: "🆕 طلب جديد", order: "🛒 طلب", shipped: "🚚 تم الشحن", delivered: "✅ تم التسليم", refund: "↩️ استرجاع", lead: "📩 عميل محتمل" };
    var lbl = map[st] || ("• " + st);
    var who = ev.entity_id || ev.page_id || "";
    return lbl + (who ? " #" + who : "");
  }
  function drawTicker() {
    if (!S.ticker) return;
    var c = S.ticker.cv.getContext("2d"), w = S.ticker.cv.width, h = S.ticker.cv.height;
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(8,6,18,0.82)"; c.fillRect(0, 0, w, h);
    c.fillStyle = "#1affc6"; c.font = "bold 58px system-ui,sans-serif"; c.direction = "rtl"; c.textAlign = "right"; c.textBaseline = "middle";
    c.fillText(S.ticker.text, w - 20, h / 2);
    S.ticker.tex.needsUpdate = true;
  }
  function updateTicker() {
    if (!S.ticker) return;
    var evs = (S.feed && S.feed.events) || [];
    if (!Array.isArray(evs) || !evs.length) { S.ticker.text = "📡 لا طلبات جديدة الآن — السوق هادي"; drawTicker(); return; }
    var parts = [];
    for (var i = evs.length - 1; i >= 0 && parts.length < 14; i--) { var t = eventText(evs[i]); if (t) parts.push(t); }
    S.ticker.text = "   ★   " + parts.join("     ★     ") + "     ";
    drawTicker();
  }
  function tickTicker(dt) {
    if (!S.ticker) return;
    S.ticker.off = (S.ticker.off + dt * (S.low ? 0.03 : 0.06)) % 1;
    S.ticker.tex.offset.x = S.ticker.off;
  }

  /* ---------------- 4) revenue ring gauge ---------------- */
  function buildGauge() {
    var T = S.T, x = S.rc.x0 + 1.4, z = S.recZ - 3.4, y = 1.7;
    makeLabel("🎯 نسبة تحقيق الهدف", x, 3.0, z, 1.2, "#f3cf6b");
    S.gauge = panel(2.0, 2.0, x, y, z, 0, 512, 512, function () {});
    S.gauge.ratio = 0; S.gauge.cur = 0;
    // celebration pulse ring (feature 9)
    var ring = geo(new T.TorusGeometry(1.15, 0.05, 8, 40));
    var rm = new T.MeshBasicMaterial({ color: 0x7ef0a8, transparent: true, opacity: 0 }); S.disp.push(rm);
    var ro = mesh(ring, rm, x, y, z); ro.rotation.y = 0;
    S.gauge.pulse = ro; S.gauge.pulseM = rm; S.gauge.pulseT = 0;
    drawGauge();
  }
  function drawGauge() {
    if (!S.gauge) return;
    var g = S.gauge, c = g.cv.getContext("2d"), w = g.cv.width, h = g.cv.height, cx = w / 2, cy = h / 2, R = 200;
    c.clearRect(0, 0, w, h);
    c.lineWidth = 46; c.lineCap = "round";
    // track
    c.strokeStyle = "rgba(255,255,255,0.08)"; c.beginPath(); c.arc(cx, cy, R, -Math.PI / 2, Math.PI * 1.5); c.stroke();
    var ratio = clamp(g.cur, 0, 1.3);
    var col = healthColor(ratio);
    c.strokeStyle = col; c.beginPath();
    c.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, ratio)); c.stroke();
    c.direction = "rtl"; c.textAlign = "center";
    c.fillStyle = col; c.font = "bold 120px system-ui,sans-serif";
    c.fillText(Math.round(g.ratio * 100) + "٪", cx, cy + 20);
    c.fillStyle = "rgba(255,255,255,0.6)"; c.font = "34px system-ui,sans-serif";
    c.fillText("من الهدف", cx, cy + 90);
    g.tex.needsUpdate = true;
  }
  function updateGauge() {
    if (!S.gauge) return;
    var td = (S.feed && S.feed.today) || {};
    var sales = num(td.sales), target = num(td.target);
    S.gauge.ratio = target > 0 ? sales / target : 0;
    // celebration (feature 9)
    var hit = target > 0 && sales >= target;
    if (hit && !S.gauge.celebrated) { S.gauge.celebrated = true; S.gauge.pulseT = 2.2; try { S.ctx.toast && S.ctx.toast("🎉 تم تحقيق هدف اليوم! أحسنتم"); } catch (e) {} }
    if (!hit) S.gauge.celebrated = false;
  }
  function tickGauge(dt) {
    if (!S.gauge) return;
    var g = S.gauge, prev = g.cur;
    g.cur += (g.ratio - g.cur) * Math.min(1, dt * 1.5);
    if (Math.abs(g.cur - prev) > 0.0008) drawGauge();
    if (g.pulseT > 0) {
      g.pulseT -= dt; var ph = clamp(g.pulseT / 2.2, 0, 1);
      g.pulse.scale.setScalar(1 + (1 - ph) * 0.6);
      g.pulseM.opacity = ph * 0.8;
    } else g.pulseM.opacity = 0;
  }

  /* ---------------- 5) floor heatmap under busy depts ---------------- */
  function buildHeatmap() {
    if (!S.rooms || !S.rooms.length) { S.heat = []; return; }
    var T = S.T, n = S.low ? Math.min(6, S.rooms.length) : S.rooms.length;
    S.heat = [];
    var g = geo(new T.PlaneGeometry(1.6, 1.6));
    for (var i = 0; i < n; i++) {
      var r = S.rooms[i];
      var m = new T.MeshBasicMaterial({ color: 0x224466, transparent: true, opacity: 0.0, depthWrite: false, blending: T.AdditiveBlending });
      S.disp.push(m);
      var cx = (r.x0 + r.x1) / 2, side = r.z0 > 0 ? 1 : -1, cz = side > 0 ? r.z0 - 1.4 : r.z1 + 1.4;
      var o = mesh(g, m, cx, 0.03, cz); o.rotation.x = -Math.PI / 2;
      S.heat.push({ id: r.id, m: m, cur: 0, target: 0, phase: i });
    }
  }
  function updateHeatmap() {
    if (!S.heat || !S.heat.length) return;
    var k = (S.feed && S.feed.kpi) || {}, max = 1;
    S.heat.forEach(function (h) { var e = k[h.id]; if (e) max = Math.max(max, num(e.value)); });
    S.heat.forEach(function (h) {
      var e = k[h.id]; var v = e ? num(e.value) : 0; var tr = e ? num(e.trend) : 0;
      h.target = clamp(v / max, 0, 1);
      h.hot = tr >= 0; // color: warm up, cool down
    });
  }
  function tickHeatmap(dt) {
    if (!S.heat) return;
    for (var i = 0; i < S.heat.length; i++) {
      var h = S.heat[i];
      h.cur += (h.target - h.cur) * Math.min(1, dt * 1.2);
      if (h.cur < 0.01) { h.m.opacity = 0; continue; }
      var pulse = S.low ? 1 : (0.85 + Math.sin(S.t * 2 + h.phase) * 0.15);
      h.m.opacity = h.cur * 0.55 * pulse;
      S.tmpC.setRGB(h.hot ? 1 : 0.3, h.hot ? 0.45 : 0.75, h.hot ? 0.2 : 1).multiplyScalar(0.6 + h.cur * 0.7);
      h.m.color.copy(S.tmpC);
    }
  }

  /* ---------------- 6) today vs yesterday scoreboard ---------------- */
  function buildScoreboard() {
    var x = S.rc.x0 + 1.4, z = S.recZ + 0.2, y = 2.0;
    S.scoreboard = panel(2.2, 1.4, x, y, z, 0, 512, 320, function () {});
    drawScoreboard();
  }
  function drawScoreboard() {
    if (!S.scoreboard) return;
    var td = (S.feed && S.feed.today) || {};
    var yd = (S.feed && (S.feed.yesterday || td.yesterday)) || {};
    var tS = num(td.sales), yS = num(yd.sales);
    var tO = num(td.orders), yO = num(yd.orders);
    S.scoreboard.draw = function (c, w, h) {
      c.clearRect(0, 0, w, h); bg(c, "#141028", "#0a0716", w, h);
      c.direction = "rtl"; c.textAlign = "right";
      c.fillStyle = "#f3cf6b"; c.font = "bold 40px system-ui,sans-serif"; c.fillText("📅 اليوم مقابل أمس", w - 24, 56);
      function row(y, label, tv, yv) {
        c.fillStyle = "#cdd6e4"; c.font = "30px system-ui,sans-serif"; c.fillText(label, w - 24, y);
        c.fillStyle = "#eaf2ff"; c.font = "bold 36px system-ui,sans-serif"; c.textAlign = "left"; c.fillText(fmt(tv), 150, y);
        var d = yv > 0 ? ((tv - yv) / yv) * 100 : (tv > 0 ? 100 : 0);
        c.fillStyle = d >= 0 ? "#8ef0b0" : "#ff9a9a"; c.font = "28px system-ui,sans-serif";
        c.fillText((d >= 0 ? "▲ " : "▼ ") + Math.abs(Math.round(d)) + "٪", 20, y);
        c.textAlign = "right";
      }
      row(140, "المبيعات", tS, yS);
      row(210, "الطلبات", tO, yO);
      c.fillStyle = "rgba(255,255,255,0.4)"; c.font = "22px system-ui,sans-serif"; c.textAlign = "center";
      c.fillText("مقارنة مباشرة بالأمس", w / 2, h - 24);
    };
    S.scoreboard.redraw();
  }

  /* ---------------- 7) Amman clock + date ---------------- */
  function buildClock() {
    var x = S.rc.x1 - 0.3, z = S.recZ - 2.4, y = 2.1;
    S.clock = panel(1.6, 1.6, x, y, z, -Math.PI / 2, 512, 512, function () {});
    S.clockDate = panel(1.6, 0.5, x, y - 1.05, z, -Math.PI / 2, 512, 160, function () {});
    S.clockAcc = 0;
    drawClock(); drawDate();
  }
  function ammanNow() {
    // Asia/Amman via locale formatting (defensive)
    try {
      var p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Amman", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(new Date());
      var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
      return { h: +o.hour, m: +o.minute, s: +o.second };
    } catch (e) { var d = new Date(); return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds() }; }
  }
  function drawClock() {
    if (!S.clock) return;
    var c = S.clock.cv.getContext("2d"), w = 512, h = 512, cx = 256, cy = 256, R = 210;
    var tnow = ammanNow();
    c.clearRect(0, 0, w, h);
    c.fillStyle = "#0c1020"; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#f3cf6b"; c.lineWidth = 8; c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.5)"; c.lineWidth = 4;
    for (var i = 0; i < 12; i++) { var a = i / 12 * Math.PI * 2; c.beginPath(); c.moveTo(cx + Math.sin(a) * (R - 10), cy - Math.cos(a) * (R - 10)); c.lineTo(cx + Math.sin(a) * (R - 28), cy - Math.cos(a) * (R - 28)); c.stroke(); }
    function hand(ang, len, wd, col) { c.strokeStyle = col; c.lineWidth = wd; c.lineCap = "round"; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.sin(ang) * len, cy - Math.cos(ang) * len); c.stroke(); }
    var ha = ((tnow.h % 12) + tnow.m / 60) / 12 * Math.PI * 2;
    var ma = (tnow.m + tnow.s / 60) / 60 * Math.PI * 2;
    var sa = tnow.s / 60 * Math.PI * 2;
    hand(ha, 110, 12, "#eaf2ff"); hand(ma, 160, 8, "#8ecbff"); hand(sa, 180, 3, "#ff6b6b");
    c.fillStyle = "#f3cf6b"; c.beginPath(); c.arc(cx, cy, 10, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#f3cf6b"; c.font = "bold 36px system-ui,sans-serif"; c.textAlign = "center"; c.direction = "rtl"; c.fillText("عمّان", cx, cy - 70);
    S.clock.tex.needsUpdate = true;
  }
  function drawDate() {
    if (!S.clockDate) return;
    S.clockDate.draw = function (c, w, h) {
      c.clearRect(0, 0, w, h); c.fillStyle = "#141028"; c.fillRect(0, 0, w, h);
      var ds = "—";
      try { ds = new Intl.DateTimeFormat("ar-JO", { timeZone: "Asia/Amman", weekday: "long", day: "numeric", month: "long" }).format(new Date()); } catch (e) {}
      c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = "#eaf2ff"; c.font = "bold 44px system-ui,sans-serif";
      c.fillText(ds, w / 2, 100);
    };
    S.clockDate.redraw();
  }
  function tickClock(dt) {
    if (!S.clock) return;
    S.clockAcc += dt; if (S.clockAcc < 1) return; S.clockAcc = 0; drawClock();
  }

  /* ---------------- 8) top-3 pages bar chart (wall of fame, different angle) ---------------- */
  function buildPagesChart() {
    var x = ((num(S.ctx.X0) + num(S.ctx.XEND)) / 2) || (S.recX + 6);
    var z = S.CZ - 0.06, y = 1.8;
    S.pagesChart = panel(3.0, 1.9, x, y, z, Math.PI, 640, 400, function () {});
    drawPagesChart();
  }
  function topPages() {
    var f = (S.feed && S.feed.fame) || {}, out = [];
    if (Array.isArray(f.pages)) f.pages.forEach(function (p) { out.push({ t: p.title || p.name || p.label || "—", v: num(p.value != null ? p.value : (p.sales != null ? p.sales : p.orders)) }); });
    else if (Array.isArray(f.top_pages)) f.top_pages.forEach(function (p) { out.push({ t: p.title || p.name || "—", v: num(p.value || p.sales || p.orders) }); });
    else if (f.page) { var p = f.page; out.push({ t: (typeof p === "object" ? (p.title || p.name || "—") : String(p)), v: num(p && p.value) }); }
    return out.slice(0, 3);
  }
  function drawPagesChart() {
    if (!S.pagesChart) return;
    var pages = topPages();
    S.pagesChart.draw = function (c, w, h) {
      c.clearRect(0, 0, w, h); bg(c, "#1a1335", "#0b0718", w, h);
      c.direction = "rtl"; c.textAlign = "right";
      c.fillStyle = "#f3cf6b"; c.font = "bold 44px system-ui,sans-serif"; c.fillText("🔥 أفضل 3 صفحات", w - 28, 56);
      if (!pages.length) { c.fillStyle = "rgba(255,255,255,0.5)"; c.font = "30px system-ui,sans-serif"; c.textAlign = "center"; c.fillText("لسا ما في بيانات", w / 2, h / 2); return; }
      var max = 1; pages.forEach(function (p) { max = Math.max(max, p.v); });
      var cols = ["#4fc3ff", "#8ef0b0", "#f3cf6b"];
      pages.forEach(function (p, i) {
        var y0 = 110 + i * 90, bw = (p.v / max) * (w - 240);
        c.fillStyle = cols[i]; c.fillRect(w - 28 - bw, y0, bw, 52);
        c.fillStyle = "#eaf2ff"; c.font = "bold 30px system-ui,sans-serif"; c.textAlign = "right";
        var t = String(p.t); if (t.length > 16) t = t.slice(0, 15) + "…";
        c.fillText(t, w - 36, y0 + 36);
        c.textAlign = "left"; c.fillStyle = "#0b0718"; c.font = "bold 26px system-ui,sans-serif";
        if (bw > 70) c.fillText(fmt(p.v), w - 28 - bw + 10, y0 + 36);
      });
    };
    S.pagesChart.redraw();
  }

  /* ---------------- 10) legend / title board ---------------- */
  function buildLegend() {
    var x = S.recX, z = S.rc.z0 + 0.3, y = 2.2;
    S.legend = panel(3.0, 1.8, x, y, z, 0, 600, 360, function (c, w, h) {
      c.clearRect(0, 0, w, h); bg(c, "#20183a", "#0b0718", w, h);
      c.direction = "rtl"; c.textAlign = "right";
      c.fillStyle = "#f3cf6b"; c.font = "bold 40px system-ui,sans-serif"; c.fillText("✨ معرض التحليلات الحيّة", w - 24, 56);
      c.font = "24px system-ui,sans-serif"; c.fillStyle = "#cdd6e4";
      var lines = [
        "📊 أبراج: مبيعات/طلبات اليوم مقابل الهدف",
        "🎯 حلقة الإنجاز · 🏅 ترتيب الأقسام",
        "🗺️ خريطة حرارية للأقسام الأنشط",
        "🔥 أفضل الصفحات · 📅 اليوم مقابل أمس",
        "🕐 ساعة عمّان · 📡 شريط الطلبات الحيّ",
        "الأرقام من بيانات الشركة · تحديث كل ١٠ ثوان"
      ];
      lines.forEach(function (ln, i) { c.fillText(ln, w - 24, 110 + i * 40); });
    });
  }

  /* ---------------- HUD toggle (button + keyboard) ---------------- */
  function setVisible(on) {
    S.visible = on; S.root.visible = on;
    if (S.hudBtn) S.hudBtn.textContent = on ? "📈" : "📉";
    try { S.ctx.toast && S.ctx.toast(on ? "✨ ظهر معرض التحليلات" : "🙈 انخفى معرض التحليلات"); } catch (e) {}
  }
  function buildHud() {
    // topbar button
    try {
      var bar = document.getElementById("topbar");
      if (bar && !document.getElementById("anaToggleBtn")) {
        var b = document.createElement("button"); b.id = "anaToggleBtn"; b.textContent = "📈"; b.title = "إظهار/إخفاء معرض التحليلات (G)";
        b.onclick = function (e) { e.stopPropagation(); setVisible(!S.visible); };
        bar.appendChild(b); S.ui.push(b); S.hudBtn = b;
      }
    } catch (e) {}
    // keyboard G
    S.onKey = function (e) { if (!S) return; if (e.key === "g" || e.key === "G" || e.key === "ي") setVisible(!S.visible); };
    try { window.addEventListener("keydown", S.onKey); } catch (e) {}
    // world interact: a small podium pillar near reception entrance toggles the gallery
    try {
      if (S.ctx.interact) {
        var T = S.T, m = mat(S.GOLD, { emissive: S.GOLD, emissiveIntensity: 0.3, metalness: 0.6, roughness: 0.3 });
        var kiosk = mesh(geo(new T.CylinderGeometry(0.2, 0.25, 1.2, 12)), m, S.rc.x0 + 1.0, 0.6, S.rc.z0 + 1.2);
        makeLabel("🔘 معرض التحليلات", S.rc.x0 + 1.0, 1.5, S.rc.z0 + 1.2, 0.9);
        S.ctx.interact(kiosk, function () { setVisible(!S.visible); }, "تبديل معرض التحليلات");
      }
    } catch (e) {}
  }

  /* ---------------- feed ---------------- */
  function fetchFeed() {
    if (!window.fetch) return;
    try { var sh = window.__hqFeed; if (sh && sh.data && Date.now() - sh.at < 10000) { applyFeed(sh.data); return; } } catch (e) {}
    fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    try { updateTowers(); } catch (e) {}
    try { drawPodium(); } catch (e) {}
    try { updateGauge(); drawGauge(); } catch (e) {}
    try { updateHeatmap(); } catch (e) {}
    try { drawScoreboard(); } catch (e) {}
    try { updateTicker(); } catch (e) {}
    try { drawPagesChart(); } catch (e) {}
  }

  /* ---------------- tick / dispose ---------------- */
  M.tick = function (dt, t) {
    if (!S || !S.visible) return;
    S.t = t != null ? t : S.t + dt;
    try { tickTowers(dt); } catch (e) {}
    try { tickGauge(dt); } catch (e) {}
    try { tickHeatmap(dt); } catch (e) {}
    try { tickTicker(dt); } catch (e) {}
    try { tickClock(dt); } catch (e) {}
  };

  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { window.removeEventListener("keydown", S.onKey); } catch (e) {}
    try { removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d && d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqAnalytics = {
    toggle: function () { S && setVisible(!S.visible); },
    state: function () { return S ? { visible: S.visible, feed: !!S.feed, towers: !!S.towers, heat: S.heat && S.heat.length } : null; }
  };
})();
