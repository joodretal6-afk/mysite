/* hq-finance.js — "Finance center" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"finance", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, renderer, toast, esc,
 *         rooms, CZ, X0, XEND, H, GOLD, interact, QUALITY, reception).
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target}, health, fame, events:[{type,...}] }
 *
 * FINANCE-only, visually distinct from analytics/ops/delight/life/people.
 * Placed around the accounting / executive area. Everything is procedural geometry + canvas textures.
 * Arabic RTL UI. QUALITY()-scaled. Fully defensive. Clean dispose.
 *
 * Features:
 *  1) Revenue tower (fills up with today.sales, in front of accounting).
 *  2) Cashflow particles streaming sales -> accounting on order events.
 *  3) 3D revenue breakdown pie/donut from kpi values.
 *  4) Margin/health gauge dial (sales vs target).
 *  5) Daily P&L ticker board (revenue / orders / avg order value).
 *  6) Per-page revenue leaderboard as coin stacks (distinct from analytics page bars).
 *  7) Vault / bank that fills over the day.
 *  8) Average-order-value meter.
 *  9) Break-even target marker line + crossing celebration pulse.
 * 10) Interactive finance kiosk (ctx.interact) that toasts an Arabic summary,
 *     plus a topbar button + keyboard 'm' to show/hide the whole finance layer.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "finance" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { if (v == null || !isFinite(Number(v))) return "—"; try { return Number(v).toLocaleString("ar-JO"); } catch (e) { return String(v); } }
  function money(v) { if (v == null || !isFinite(Number(v))) return "—"; return fmt(Math.round(Number(v))) + " د.أ"; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------------- helpers ---------------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); (parent || S.root).add(o); return o; }
  function cvTex(w, h, draw) {
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    var tex = new S.T.CanvasTexture(cv); try { tex.colorSpace = S.T.SRGBColorSpace; } catch (e) {}
    S.disp.push(tex);
    var api = { cv: cv, tex: tex, draw: function () { draw(cv.getContext("2d"), w, h); tex.needsUpdate = true; } };
    api.draw();
    return api;
  }
  function panel(w, h, draw, parent) {
    var t = cvTex(w * 128, h * 128, draw);
    var m = new S.T.MeshBasicMaterial({ map: t.tex, transparent: true });
    S.disp.push(m);
    var p = new S.T.Mesh(geo(new S.T.PlaneGeometry(w, h)), m);
    (parent || S.root).add(p);
    p.redraw = t.draw;
    return p;
  }

  /* find a room by id, with fallbacks */
  function room(id) {
    for (var i = 0; i < S.rooms.length; i++) if (S.rooms[i] && S.rooms[i].id === id) return S.rooms[i];
    return null;
  }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = q() === "low";
    S = {
      ctx: ctx, T: T, low: low, root: new T.Group(), disp: [], ui: [], feed: null,
      timer: 0, t: 0, tmp: new T.Vector3(),
      rooms: [], parts: [], flowAcc: 0, lastOrders: 0, lastEvtSig: "",
      sales: 0, orders: 0, target: 0, salesShown: 0, crossed: false, pulse: 0, visible: true,
      gold: 0xf3cf6b
    };
    try { S.gold = ctx.GOLD || 0xf3cf6b; } catch (e) {}
    S.root.name = "hq-finance";
    ctx.scene.add(S.root);
    try { S.rooms = (window.__hq.roomsInfo() || []).filter(function (r) { return r && r.id; }); } catch (e) { S.rooms = []; }

    // anchor: accounting room (fall back to executive, then a default spot)
    var acc = room("accounting") || room("executive") || null;
    var CZ = num(ctx.CZ) || 4;
    if (acc) {
      S.ax = (acc.x0 + acc.x1) / 2;
      S.side = acc.z0 > 0 ? 1 : -1;            // which corridor wall
      S.az = S.side > 0 ? acc.z0 - 0.4 : acc.z1 + 0.4; // just inside the room edge
      S.corrZ = S.side > 0 ? CZ - 0.6 : -CZ + 0.6;     // corridor lane near the door
      S.room = acc;
    } else {
      S.ax = 0; S.side = 1; S.az = CZ - 1; S.corrZ = CZ - 0.6;
      S.room = { x0: -3, x1: 3, z0: CZ, z1: CZ + 6 };
    }

    try {
      buildTower();        // 1 + 9 (target marker lives on the tower)
      buildVault();        // 7
      buildDonut();        // 3
      buildGauge();        // 4
      buildBoard();        // 5
      buildLeaderboard();  // 6
      buildAOV();          // 8
      buildKiosk();        // 10
      buildParticles();    // 2
      buildHud();          // 10 (toggle)
    } catch (e) {}

    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () {
      try { if (!window.__hqFeed || Date.now() - window.__hqFeed.at > 60000) fetchFeed(); } catch (e) {}
    }, 60000);
  };

  /* ---------------- layout helper ---------------- */
  // place local feature at an offset along the room edge; returns a group added to root
  function spot(dx, dz) {
    var g = new S.T.Group();
    g.position.set(S.ax + dx, 0, S.az + (S.side > 0 ? dz : -dz));
    S.root.add(g);
    return g;
  }

  /* ---------------- 1 + 9: revenue tower & target marker ---------------- */
  function buildTower() {
    var T = S.T, g = spot(-2.6, 0.4); S.towerG = g;
    var H = 3.0;
    // glass shell
    var shellM = new T.MeshStandardMaterial({ color: 0x2bd4a0, transparent: true, opacity: 0.16, roughness: 0.1, metalness: 0.2 });
    S.disp.push(shellM);
    mesh(geo(new T.CylinderGeometry(0.42, 0.42, H, S.low ? 10 : 22, 1, true)), shellM, 0, H / 2 + 0.05, 0, g);
    // base
    mesh(geo(new T.CylinderGeometry(0.5, 0.56, 0.1, S.low ? 10 : 22)), mat(0x1b2a24, { metalness: 0.4 }), 0, 0.05, 0, g);
    // liquid fill
    var fillM = new T.MeshStandardMaterial({ color: 0x3cf0a0, emissive: 0x1a9c66, emissiveIntensity: 0.5, roughness: 0.3 });
    S.disp.push(fillM); S.towerFillM = fillM;
    var fill = mesh(geo(new T.CylinderGeometry(0.4, 0.4, 1, S.low ? 10 : 20)), fillM, 0, 0.5, 0, g);
    S.towerFill = fill; S.towerH = H;
    // target marker ring (break-even line)
    var ringM = new T.MeshStandardMaterial({ color: S.gold, emissive: S.gold, emissiveIntensity: 0.6, metalness: 0.6, roughness: 0.3 });
    S.disp.push(ringM); S.targetRingM = ringM;
    var ring = mesh(geo(new T.TorusGeometry(0.46, 0.028, 6, S.low ? 16 : 28)), ringM, 0, H * 0.75, 0, g);
    ring.rotation.x = Math.PI / 2; S.targetRing = ring;
    // label
    var lab = panel(1.2, 0.34, function (c, w, h) { drawTag(c, w, h, "💵 إيرادات اليوم", "—"); }, g);
    lab.position.set(0, H + 0.35, 0); lab.rotation.y = faceY(g); S.towerLab = lab;
  }
  function drawTag(c, w, h, title, val) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(12,20,16,.82)"; roundRect(c, 0, 0, w, h, 16); c.fill();
    c.direction = "rtl"; c.textAlign = "center";
    c.fillStyle = "#8ef0b0"; c.font = "bold " + (h * 0.28) + "px system-ui,sans-serif";
    c.fillText(title, w / 2, h * 0.38);
    c.fillStyle = "#fff"; c.font = "bold " + (h * 0.42) + "px system-ui,sans-serif";
    c.fillText(val, w / 2, h * 0.86);
  }

  /* ---------------- 7: vault ---------------- */
  function buildVault() {
    var T = S.T, g = spot(2.6, 0.5); S.vaultG = g;
    mesh(geo(new T.BoxGeometry(1.5, 1.5, 1.0)), mat(0x3a4650, { metalness: 0.6, roughness: 0.4 }), 0, 0.78, 0, g);
    // door
    var dir = faceOut(g);
    var door = mesh(geo(new T.CylinderGeometry(0.55, 0.55, 0.1, S.low ? 14 : 30)), mat(0x6a7784, { metalness: 0.8, roughness: 0.3 }), dir * 0.76, 0.78, 0, g);
    door.rotation.z = Math.PI / 2; door.rotation.y = 0;
    mesh(geo(new T.TorusGeometry(0.4, 0.05, 6, S.low ? 14 : 26)), mat(S.gold, { metalness: 0.8, roughness: 0.25 }), dir * 0.82, 0.78, 0, g).rotation.y = Math.PI / 2;
    // spokes
    var spokeM = mat(S.gold, { metalness: 0.8, roughness: 0.25 });
    for (var i = 0; i < (S.low ? 3 : 6); i++) {
      var a = i / (S.low ? 3 : 6) * Math.PI * 2;
      var sp = mesh(geo(new T.BoxGeometry(0.05, 0.5, 0.05)), spokeM, dir * 0.82, 0.78, 0, g);
      sp.position.y = 0.78 + Math.cos(a) * 0.28; sp.position.z = Math.sin(a) * 0.28; sp.rotation.x = a;
    }
    // gold fill (rising) inside a glass window on top
    var glassM = new T.MeshStandardMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.18, roughness: 0.1 });
    S.disp.push(glassM);
    mesh(geo(new T.BoxGeometry(0.9, 0.9, 0.2)), glassM, 0, 1.0, -0.52, g);
    var goldM = new T.MeshStandardMaterial({ color: S.gold, emissive: 0x8a6a10, emissiveIntensity: 0.4, metalness: 0.7, roughness: 0.3 });
    S.disp.push(goldM); S.vaultGoldM = goldM;
    var goldFill = mesh(geo(new T.BoxGeometry(0.86, 0.86, 0.16)), goldM, 0, 0.6, -0.52, g);
    S.vaultFill = goldFill;
    var lab = panel(1.1, 0.3, function (c, w, h) { drawTag(c, w, h, "🏦 الخزنة", "—"); }, g);
    lab.position.set(0, 1.75, 0); lab.rotation.y = faceY(g); S.vaultLab = lab;
  }

  /* ---------------- 3: revenue breakdown donut ---------------- */
  var BREAK = [
    { id: "sales", name: "مبيعات", col: 0x3cf0a0 },
    { id: "marketing", name: "تسويق", col: 0xffcc55 },
    { id: "ads", name: "إعلانات", col: 0xff8a5c },
    { id: "shipping", name: "شحن", col: 0x7aa7ff },
    { id: "procurement", name: "مشتريات", col: 0xc98aff },
    { id: "operations", name: "تشغيل", col: 0x5cd6ff }
  ];
  function buildDonut() {
    var T = S.T, g = spot(-0.2, 0.3); S.donutG = g;
    g.position.y = 1.9;
    S.donutWedges = [];
    var inner = 0.22, outer = 0.5, hgt = 0.18, seg = S.low ? 10 : 22;
    for (var i = 0; i < BREAK.length; i++) {
      var wm = new T.MeshStandardMaterial({ color: BREAK[i].col, roughness: 0.5, metalness: 0.2, emissive: BREAK[i].col, emissiveIntensity: 0.12 });
      S.disp.push(wm);
      // a ring sector built from a lathe-ish set: use a tube (torus arc) placeholder; start collapsed
      var tg = geo(new T.TorusGeometry((inner + outer) / 2, (outer - inner) / 2, 6, Math.max(2, seg), 0.01));
      var w = mesh(tg, wm, 0, 0, 0, g); w.rotation.x = Math.PI / 2;
      w.scale.set(1, 1, hgt / ((outer - inner)));
      S.donutWedges.push({ mesh: w, mat: wm, inner: inner, outer: outer, seg: seg });
    }
    S.donutInner = inner; S.donutOuter = outer; S.donutSeg = seg;
    var lab = panel(1.1, 0.3, function (c, w, h) { drawTag(c, w, h, "📊 توزيع الإيراد", "حسب القسم"); }, g);
    lab.position.set(0, 0.55, 0); lab.rotation.y = faceY(S.donutG); S.donutLab = lab;
  }
  function rebuildDonut() {
    if (!S.donutWedges) return;
    var k = (S.feed && S.feed.kpi) || {}, vals = [], total = 0;
    for (var i = 0; i < BREAK.length; i++) { var e = k[BREAK[i].id]; var v = e ? Math.max(0, num(e.value)) : 0; vals.push(v); total += v; }
    var ang = -Math.PI / 2;
    for (var j = 0; j < S.donutWedges.length; j++) {
      var wd = S.donutWedges[j], frac = total > 0 ? vals[j] / total : 0, arc = frac * Math.PI * 2;
      if (wd.mesh.geometry) { try { S.disp.splice(S.disp.indexOf(wd.mesh.geometry), 1); } catch (e2) {} wd.mesh.geometry.dispose(); }
      var ng = new S.T.TorusGeometry((wd.inner + wd.outer) / 2, (wd.outer - wd.inner) / 2, 6, Math.max(2, wd.seg), Math.max(0.001, arc));
      S.disp.push(ng); wd.mesh.geometry = ng;
      wd.mesh.rotation.z = ang; ang += arc;
      wd.mesh.visible = frac > 0.001;
    }
    S.donutTotal = total;
  }

  /* ---------------- 4: margin/health gauge dial ---------------- */
  function buildGauge() {
    var T = S.T, g = spot(0.9, 0.35); S.gaugeG = g; g.position.y = 1.0;
    g.rotation.y = faceY(g);
    // dial face
    var face = panel(0.9, 0.9, function (c, w, h) { drawGauge(c, w, h, 0, "—"); }, g);
    face.position.set(0, 0, 0.02); S.gaugeFace = face;
    // frame
    mesh(geo(new T.TorusGeometry(0.46, 0.04, 6, S.low ? 16 : 30)), mat(0x2a333c, { metalness: 0.5 }), 0, 0, 0, g);
  }
  function drawGauge(c, w, h, ratio, label) {
    c.clearRect(0, 0, w, h);
    var cx = w / 2, cy = h * 0.62, R = w * 0.38;
    c.fillStyle = "rgba(14,18,22,.9)"; c.beginPath(); c.arc(cx, cy, w * 0.46, 0, 7); c.fill();
    // arc track
    var a0 = Math.PI * 0.85, a1 = Math.PI * 0.15 + Math.PI; // ~210deg sweep
    var sweep = (Math.PI * 2 - (a0 - (a1 - Math.PI * 2)));
    c.lineWidth = w * 0.09; c.lineCap = "round";
    // colored zones
    function arc(from, to, col) { c.strokeStyle = col; c.beginPath(); c.arc(cx, cy, R, Math.PI + from * Math.PI, Math.PI + to * Math.PI); c.stroke(); }
    arc(0, 0.5, "#ff6a6a"); arc(0.5, 0.8, "#ffcc55"); arc(0.8, 1.0, "#3cf0a0");
    // needle
    var p = clamp(ratio, 0, 1.2) / 1.2;
    var ang = Math.PI + p * Math.PI;
    c.strokeStyle = "#fff"; c.lineWidth = w * 0.025;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(ang) * R * 0.92, cy + Math.sin(ang) * R * 0.92); c.stroke();
    c.fillStyle = "#fff"; c.beginPath(); c.arc(cx, cy, w * 0.04, 0, 7); c.fill();
    // text
    c.direction = "rtl"; c.textAlign = "center";
    c.fillStyle = "#8ef0b0"; c.font = "bold " + (w * 0.11) + "px system-ui,sans-serif";
    c.fillText("الهامش / الهدف", cx, h * 0.24);
    c.fillStyle = "#fff"; c.font = "bold " + (w * 0.15) + "px system-ui,sans-serif";
    c.fillText(label, cx, h * 0.92);
  }

  /* ---------------- 5: daily P&L ticker board ---------------- */
  function buildBoard() {
    var T = S.T, g = spot(-4.4, 0.35); S.boardG = g; g.position.y = 1.7;
    g.rotation.y = faceY(g);
    mesh(geo(new T.BoxGeometry(2.2, 1.3, 0.08)), mat(0x12161c, { metalness: 0.3 }), 0, 0, -0.05, g);
    var scr = panel(2.05, 1.15, function (c, w, h) { drawBoard(c, w, h); }, g);
    scr.position.set(0, 0, 0.01); S.board = scr;
  }
  function drawBoard(c, w, h) {
    c.fillStyle = "#0a0f14"; c.fillRect(0, 0, w, h);
    c.direction = "rtl"; c.textAlign = "right";
    var pad = w * 0.06, x = w - pad;
    c.fillStyle = "#f3cf6b"; c.font = "bold " + (h * 0.12) + "px system-ui,sans-serif";
    c.fillText("📒 ربح وخسارة اليوم", x, h * 0.16);
    var aov = S.orders > 0 ? S.sales / S.orders : null;
    var rows = [
      ["الإيراد", money(S.sales || null), "#3cf0a0"],
      ["الطلبات", S.orders ? fmt(S.orders) : "—", "#7aa7ff"],
      ["متوسط الطلب", money(aov), "#ffcc55"],
      ["الهدف", money(S.target || null), "#c98aff"]
    ];
    for (var i = 0; i < rows.length; i++) {
      var y = h * (0.36 + i * 0.165);
      c.fillStyle = "rgba(255,255,255,.75)"; c.font = (h * 0.1) + "px system-ui,sans-serif";
      c.textAlign = "right"; c.fillText(rows[i][0], x, y);
      c.fillStyle = rows[i][2]; c.font = "bold " + (h * 0.11) + "px system-ui,sans-serif";
      c.textAlign = "left"; c.fillText(rows[i][1], pad, y);
    }
    // progress bar sales vs target
    var r = S.target > 0 ? clamp(S.sales / S.target, 0, 1) : 0;
    c.fillStyle = "rgba(255,255,255,.12)"; c.fillRect(pad, h * 0.9, w - pad * 2, h * 0.05);
    c.fillStyle = r >= 1 ? "#3cf0a0" : "#ffcc55"; c.fillRect(pad, h * 0.9, (w - pad * 2) * r, h * 0.05);
  }

  /* ---------------- 6: per-page revenue leaderboard (coin stacks) ---------------- */
  function buildLeaderboard() {
    var T = S.T, g = spot(4.6, 0.6); S.lbG = g;
    g.rotation.y = faceY(g);
    mesh(geo(new T.BoxGeometry(2.4, 0.1, 0.9)), mat(0x1b232b, { metalness: 0.4 }), 0, 0.05, 0, g); // plinth
    S.coinGeo = geo(new T.CylinderGeometry(0.16, 0.16, 0.05, S.low ? 10 : 18));
    S.stacks = [];
    var cols = [0xf3cf6b, 0xd9b45a, 0xc98a3a, 0x8aa0b0];
    for (var i = 0; i < 4; i++) {
      var sg = new T.Group(); sg.position.set(0.85 - i * 0.56, 0.1, 0); g.add(sg);
      var cm = mat(cols[i], { metalness: 0.75, roughness: 0.3, emissive: cols[i], emissiveIntensity: 0.08 });
      var lab = panel(0.5, 0.2, function (c, w, h) { c.clearRect(0, 0, w, h); }, sg);
      lab.position.set(0, 0.2, 0); lab.rotation.y = 0;
      S.stacks.push({ g: sg, mat: cm, coins: [], lab: lab, target: 0, cur: 0 });
    }
    var tlab = panel(1.3, 0.3, function (c, w, h) { drawTag(c, w, h, "🏅 إيراد الصفحات", "أعلى الصفحات"); }, g);
    tlab.position.set(0, 1.5, 0); tlab.rotation.y = 0; S.lbTitle = tlab;
  }
  function rebuildLeaderboard() {
    if (!S.stacks) return;
    var items = pageItems();
    var max = 0; items.forEach(function (it) { max = Math.max(max, num(it.v)); });
    for (var i = 0; i < S.stacks.length; i++) {
      var st = S.stacks[i], it = items[i] || null;
      var n = it && max > 0 ? Math.max(1, Math.round(num(it.v) / max * (S.low ? 8 : 14))) : 0;
      st.target = n;
      // label
      var name = it ? (it.t || "صفحة") : "—", val = it ? money(it.v) : "—";
      st.lab.redrawWith = function (nm, vl) {
        return function (c, w, h) {
          c.clearRect(0, 0, w, h); c.direction = "rtl"; c.textAlign = "center";
          var t = String(nm); if (t.length > 10) t = t.slice(0, 9) + "…";
          c.fillStyle = "#fff"; c.font = "bold " + (h * 0.4) + "px system-ui,sans-serif"; c.fillText(t, w / 2, h * 0.42);
          c.fillStyle = "#f3cf6b"; c.font = "bold " + (h * 0.38) + "px system-ui,sans-serif"; c.fillText(vl, w / 2, h * 0.9);
        };
      }(name, val);
      // redraw label texture
      try {
        var map = st.lab.material.map, ctx2 = map.image.getContext("2d");
        st.lab.redrawWith(ctx2, map.image.width, map.image.height); map.needsUpdate = true;
      } catch (e) {}
    }
  }
  function growStacks(dt) {
    for (var i = 0; i < S.stacks.length; i++) {
      var st = S.stacks[i];
      if (st.cur < st.target && (st._t = (st._t || 0) + dt) > 0.06) {
        st._t = 0;
        var c = new S.T.Mesh(S.coinGeo, st.mat); c.position.y = st.coins.length * 0.055 + 0.03;
        c.rotation.y = Math.random() * 6; st.g.add(c); st.coins.push(c); st.cur++;
        st.lab.position.y = st.cur * 0.055 + 0.18;
      } else if (st.cur > st.target) {
        var top = st.coins.pop(); if (top) st.g.remove(top); st.cur--;
        st.lab.position.y = st.cur * 0.055 + 0.18;
      }
    }
  }

  /* ---------------- 8: average-order-value meter ---------------- */
  function buildAOV() {
    var T = S.T, g = spot(1.9, 0.35); S.aovG = g; g.position.y = 0.9;
    mesh(geo(new T.BoxGeometry(0.2, 1.6, 0.12)), mat(0x12161c), 0, 0, 0, g);
    var fillM = new T.MeshStandardMaterial({ color: 0xffcc55, emissive: 0x8a6a10, emissiveIntensity: 0.35, roughness: 0.4 });
    S.disp.push(fillM); S.aovFillM = fillM;
    var fill = mesh(geo(new T.BoxGeometry(0.14, 1, 0.14)), fillM, 0, 0, 0.01, g);
    S.aovFill = fill;
    var lab = panel(0.9, 0.28, function (c, w, h) { drawTag(c, w, h, "🧾 متوسط الطلب", "—"); }, g);
    lab.position.set(0, 1.0, 0); lab.rotation.y = faceY(g); S.aovLab = lab;
  }

  /* ---------------- 2: cashflow particles ---------------- */
  function buildParticles() {
    var T = S.T, n = S.low ? 8 : 26;
    S.coinPGeo = geo(new T.CylinderGeometry(0.07, 0.07, 0.02, 6));
    S.coinPMat = mat(S.gold, { metalness: 0.8, roughness: 0.25, emissive: 0x8a6a10, emissiveIntensity: 0.4 });
    // source: sales room, dest: accounting vault
    var sr = room("sales");
    S.src = sr ? new T.Vector3((sr.x0 + sr.x1) / 2, 1.1, (sr.z0 + sr.z1) / 2) : new T.Vector3(S.ax - 8, 1.1, S.az);
    S.dst = new T.Vector3(S.ax + 2.6, 0.9, S.az + (S.side > 0 ? 0.5 : -0.5));
    for (var i = 0; i < n; i++) {
      var p = new T.Mesh(S.coinPGeo, S.coinPMat); p.visible = false; S.root.add(p);
      S.parts.push({ m: p, t: 0, dur: 0, active: false });
    }
  }
  function emitFlow(count) {
    var launched = 0;
    for (var i = 0; i < S.parts.length && launched < count; i++) {
      var p = S.parts[i]; if (p.active) continue;
      p.active = true; p.t = 0; p.dur = 1.4 + Math.random() * 0.8;
      p.arc = 1.5 + Math.random() * 1.2; p.wob = (Math.random() - 0.5) * 2;
      p.m.visible = true; launched++;
    }
  }
  function tickParticles(dt) {
    for (var i = 0; i < S.parts.length; i++) {
      var p = S.parts[i]; if (!p.active) continue;
      p.t += dt; var a = p.t / p.dur;
      if (a >= 1) { p.active = false; p.m.visible = false; continue; }
      var e = a, ie = 1 - a;
      p.m.position.x = S.src.x * ie + S.dst.x * e + p.wob * Math.sin(a * Math.PI);
      p.m.position.z = S.src.z * ie + S.dst.z * e;
      p.m.position.y = S.src.y * ie + S.dst.y * e + Math.sin(a * Math.PI) * p.arc;
      p.m.rotation.x += dt * 6; p.m.rotation.z += dt * 4;
    }
  }

  /* ---------------- 10: finance kiosk + HUD ---------------- */
  function buildKiosk() {
    var T = S.T, g = spot(-1.6, -0.1); S.kioskG = g;
    mesh(geo(new T.BoxGeometry(0.6, 1.1, 0.4)), mat(0x1b232b, { metalness: 0.4 }), 0, 0.55, 0, g);
    var scrM = new T.MeshBasicMaterial({ color: 0x0a2a22 }); S.disp.push(scrM);
    var scr = mesh(geo(new T.BoxGeometry(0.5, 0.42, 0.04)), scrM, 0, 0.85, faceOut(g) * 0.21, g);
    scr.rotation.x = -0.25;
    mesh(geo(new T.CylinderGeometry(0.33, 0.4, 0.1, 10)), mat(0x12161c), 0, 0.05, 0, g);
    var lab = panel(0.7, 0.24, function (c, w, h) { drawTag(c, w, h, "💰 كشك المالية", "اضغط E"); }, g);
    lab.position.set(0, 1.35, 0); lab.rotation.y = faceY(g);
    try {
      if (S.ctx.interact) S.ctx.interact(scr, kioskSummary, "ملخص مالي سريع");
    } catch (e) {}
  }
  function kioskSummary() {
    var aov = S.orders > 0 ? S.sales / S.orders : null;
    var r = S.target > 0 ? S.sales / S.target : null;
    var pct = r != null ? Math.round(r * 100) + "٪ من الهدف" : "لا يوجد هدف";
    var msg = "💰 الإيراد " + money(S.sales || null) + " · " + fmt(S.orders || 0) + " طلب · متوسط " + money(aov) + " · " + pct;
    try { S.ctx.toast && S.ctx.toast(msg); } catch (e) {}
  }
  function buildHud() {
    try {
      var bar = document.getElementById("topbar");
      if (bar && !document.getElementById("finToggleBtn")) {
        var b = document.createElement("button");
        b.id = "finToggleBtn"; b.textContent = "💰"; b.title = "طبقة المالية (M)";
        b.onclick = function (e) { e.stopPropagation(); toggleLayer(); };
        bar.appendChild(b); S.ui.push(b); S.toggleBtn = b;
      }
    } catch (e) {}
    S.onKey = function (e) {
      try { if (e.key === "m" || e.key === "M" || e.key === "ظ") { toggleLayer(); } } catch (x) {}
    };
    try { window.addEventListener("keydown", S.onKey); } catch (e) {}
  }
  function toggleLayer() {
    S.visible = !S.visible;
    S.root.visible = S.visible;
    if (S.toggleBtn) S.toggleBtn.style.opacity = S.visible ? "1" : "0.45";
    try { S.ctx.toast && S.ctx.toast(S.visible ? "💰 طبقة المالية ظاهرة" : "💰 تم إخفاء طبقة المالية"); } catch (e) {}
  }

  /* ---------------- orientation helpers ---------------- */
  function faceOut(g) { return S.side > 0 ? -1 : 1; } // local +dir toward corridor
  function faceY(g) { return S.side > 0 ? Math.PI : 0; } // face panels toward corridor

  /* ---------------- data items ---------------- */
  function pageItems() {
    var out = [];
    var f = (S.feed && S.feed.fame) || {};
    if (f && Array.isArray(f.items)) {
      f.items.forEach(function (it) { out.push({ t: it.title || it.name || it.label || "صفحة", v: it.value != null ? it.value : (it.sales != null ? it.sales : it.revenue) }); });
    } else if (f && (f.page || f.best_page)) {
      var p = f.page || f.best_page;
      if (typeof p === "object") out.push({ t: p.title || p.name || "أفضل صفحة", v: p.value != null ? p.value : (p.sales != null ? p.sales : p.revenue) });
    }
    // fall back to money-like kpi entries
    if (out.length < 4) {
      var k = (S.feed && S.feed.kpi) || {};
      var keys = Object.keys(k);
      keys.sort(function (a, b) { return num(k[b].value) - num(k[a].value); });
      for (var i = 0; i < keys.length && out.length < 4; i++) {
        var e = k[keys[i]];
        out.push({ t: e.label || keys[i], v: e.value });
      }
    }
    return out.slice(0, 4);
  }

  /* ---------------- feed ---------------- */
  function fetchFeed() {
    try {
      if (!window.fetch) return;
      var sh = window.__hqFeed;
      if (sh && sh.data && Date.now() - sh.at < 30000) return applyFeed(sh.data);
      fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
    } catch (e) {}
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    var today = j.today || {};
    S.sales = num(today.sales);
    S.orders = num(today.orders);
    S.target = num(today.target);

    // order-event detection -> cashflow burst
    try {
      var evs = Array.isArray(j.events) ? j.events : [];
      var orderEvts = 0;
      for (var i = 0; i < evs.length; i++) {
        var ty = (evs[i] && (evs[i].type || "")) + "";
        if (/order|sale|purchase|طلب/i.test(ty)) orderEvts++;
      }
      var sig = evs.length + ":" + orderEvts;
      if (S.lastEvtSig && sig !== S.lastEvtSig) emitFlow(S.low ? 2 : 5);
      S.lastEvtSig = sig;
      if (S.orders > S.lastOrders && S.lastOrders > 0) emitFlow(Math.min(S.low ? 3 : 8, S.orders - S.lastOrders));
      S.lastOrders = S.orders;
    } catch (e) {}

    rebuildDonut();
    rebuildLeaderboard();
    redrawBoard();
    redrawTags();
  }

  /* ---------------- redraw text panels ---------------- */
  function redrawPanel(p, fn) {
    try { var map = p.material.map, c = map.image.getContext("2d"); fn(c, map.image.width, map.image.height); map.needsUpdate = true; } catch (e) {}
  }
  function redrawBoard() { if (S.board) redrawPanel(S.board, drawBoard); }
  function redrawTags() {
    if (S.towerLab) redrawPanel(S.towerLab, function (c, w, h) { drawTag(c, w, h, "💵 إيرادات اليوم", money(S.sales || null)); });
    if (S.vaultLab) {
      var r = S.target > 0 ? Math.round(clamp(S.sales / S.target, 0, 1) * 100) + "٪" : "—";
      redrawPanel(S.vaultLab, function (c, w, h) { drawTag(c, w, h, "🏦 الخزنة", r); });
    }
    if (S.aovLab) { var aov = S.orders > 0 ? S.sales / S.orders : null; redrawPanel(S.aovLab, function (c, w, h) { drawTag(c, w, h, "🧾 متوسط الطلب", money(aov)); }); }
    if (S.gaugeFace) { var ratio = S.target > 0 ? S.sales / S.target : 0, lbl = S.target > 0 ? Math.round(ratio * 100) + "٪" : "—"; redrawPanel(S.gaugeFace, function (c, w, h) { drawGauge(c, w, h, ratio, lbl); }); }
    if (S.donutLab && S.donutTotal != null) redrawPanel(S.donutLab, function (c, w, h) { drawTag(c, w, h, "📊 توزيع الإيراد", money(S.donutTotal || null)); });
  }

  /* ---------------- tick ---------------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    if (!S.visible) return;
    dt = Math.min(0.05, dt || 0.016);

    // revenue tower fill animation toward sales/scale
    var scale = Math.max(1, S.target > 0 ? S.target * 1.25 : (S.sales > 0 ? S.sales * 1.25 : 1));
    var targetFrac = clamp(S.sales / scale, 0, 1);
    S.salesShown += (targetFrac - S.salesShown) * Math.min(1, dt * 1.2);
    if (S.towerFill) {
      var hh = Math.max(0.01, S.salesShown * S.towerH);
      S.towerFill.scale.y = hh; S.towerFill.position.y = hh / 2 + 0.1;
    }
    // target marker position = target/scale
    if (S.targetRing) {
      var tf = clamp((S.target > 0 ? S.target : scale * 0.8) / scale, 0.05, 0.98);
      S.targetRing.position.y = tf * S.towerH + 0.1;
      // crossing celebration (subtle pulse) when sales>=target
      var nowCross = S.target > 0 && S.sales >= S.target;
      if (nowCross && !S.crossed) { S.crossed = true; S.pulse = 1; try { S.ctx.toast && S.ctx.toast("🎉 تجاوزنا الهدف اليوم!"); } catch (e) {} }
      if (!nowCross) S.crossed = false;
    }
    if (S.pulse > 0) {
      S.pulse = Math.max(0, S.pulse - dt * 0.8);
      var e = 0.5 + Math.sin(S.t * 10) * 0.5 * S.pulse;
      if (S.targetRingM) S.targetRingM.emissiveIntensity = 0.6 + e * 1.2;
      if (S.towerFillM) S.towerFillM.emissiveIntensity = 0.5 + e * 0.8;
    }

    // vault gold fill
    if (S.vaultFill) {
      var vf = clamp(S.target > 0 ? S.sales / S.target : (S.sales > 0 ? 0.5 : 0), 0.02, 1);
      var curY = S.vaultFill.scale.y;
      var want = Math.max(0.04, vf);
      S.vaultFill.scale.y += (want - curY) * Math.min(1, dt * 1.5);
      S.vaultFill.position.y = 0.6 + (S.vaultFill.scale.y - 1) * 0.86 / 2 * 0; // keep base anchored
      S.vaultFill.position.y = 0.6 - 0.43 + (S.vaultFill.scale.y * 0.86) / 2;
    }

    // AOV meter fill (relative to a soft reference)
    if (S.aovFill) {
      var aov = S.orders > 0 ? S.sales / S.orders : 0;
      var ref = Math.max(1, aov > 0 ? aov * 1.6 : 1);
      var af = clamp(aov / ref, 0.02, 1);
      var cur = S.aovFill.scale.y;
      S.aovFill.scale.y += (Math.max(0.02, af * 1.6) - cur) * Math.min(1, dt * 1.5);
      S.aovFill.position.y = -0.8 + (S.aovFill.scale.y) / 2;
    }

    // coin stacks growth
    if (S.stacks) growStacks(dt);

    // periodic cashflow trickle so the money "river" feels alive even without events
    if (!S.low && S.orders > 0) {
      S.flowAcc += dt;
      if (S.flowAcc > 2.2) { S.flowAcc = 0; emitFlow(1); }
    }
    tickParticles(dt);

    // gentle donut spin
    if (S.donutG && !S.low) S.donutG.rotation.y += dt * 0.15;
  };

  /* ---------------- dispose ---------------- */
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

  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqFinance = { toggle: function () { S && toggleLayer(); }, summary: function () { S && kioskSummary(); }, state: function () { return S ? { visible: S.visible, sales: S.sales, orders: S.orders, target: S.target, crossed: S.crossed } : null; } };
})();
