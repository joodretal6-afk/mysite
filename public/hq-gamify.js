/* hq-gamify.js — "Business gamification" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"gamify", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, toast, esc, interact,
 *         reception, CZ, X0, XEND, H, GOLD, QUALITY).  All reads are defensive.
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { today:{orders,sales,target}, kpi:{<id>:{label,value,unit,trend}}, fame:{page,customer,ad},
 *     events:[{type,at,entity_id,page_id,data:{status}}], health }
 * Turns raw metrics into motivation. Features (all procedural geometry + CanvasTexture, Arabic RTL):
 *   1) Company XP / level bar (cumulative orders today, level-up pulse)
 *   2) Daily streak "flame" (consecutive productive days, localStorage, try/catch)
 *   3) Achievements / badges wall (lit from feed thresholds)
 *   4) Boss-battle target health bar (depletes as sales climb, victory pulse)
 *   5) Leaderboard RACE — racing avatars on a track + podium (from kpi/fame)
 *   6) Spin-the-wheel reward near reception (E) -> random Arabic encouragement
 *   7) Challenges board (daily/weekly goals) with checkmarks
 *   8) Combo / streak meter (consecutive quick orders, from events timing)
 *   9) Scoreboard arch over the corridor (weighted orders+sales score)
 *  10) Interactive trophy (E) toasts Arabic summary; topbar button + keyboard "y" toggle layer
 * Low quality: fewer avatars, no flame particles, lighter animation.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var LS_KEY = "hqGamifyState";
  var TOGGLE_KEY = "y"; // unique toggle (avoids g,m,n)
  var M = { name: "gamify" };
  var S = null;

  function quality() { try { if (S && S.ctx && S.ctx.QUALITY) return S.ctx.QUALITY() || "low"; return (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); if (!isFinite(n)) return String(v == null ? "0" : v); try { return n.toLocaleString("ar-JO"); } catch (e) { return String(Math.round(n)); } }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function esc(s) { try { return (S && S.ctx && S.ctx.esc) ? S.ctx.esc(s) : String(s == null ? "" : s); } catch (e) { return String(s == null ? "" : s); } }
  function round(c, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function hex(col) { try { var n = (typeof col === "number") ? col : parseInt(String(col).replace("#", ""), 16); n = n & 0xffffff; return "#" + ("000000" + n.toString(16)).slice(-6); } catch (e) { return "#f3cf6b"; } }

  /* ---- localStorage (defensive) ---- */
  function lsGet() { try { var r = window.localStorage.getItem(LS_KEY); return r ? JSON.parse(r) : {}; } catch (e) { return {}; } }
  function lsSet(o) { try { window.localStorage.setItem(LS_KEY, JSON.stringify(o)); } catch (e) {} }
  function todayStr() { try { return new Date().toISOString().slice(0, 10); } catch (e) { return "0"; } }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE;
    S = {
      ctx: ctx, T: T, low: false, root: new T.Group(), disp: [], ui: [], panels: [], timer: 0, t: 0,
      feed: null, visible: true,
      cz: num(ctx.CZ) || 4, x0: isFinite(ctx.X0) ? ctx.X0 : -30, xend: isFinite(ctx.XEND) ? ctx.XEND : 30,
      h: num(ctx.H) || 3.2, gold: (ctx.GOLD != null ? ctx.GOLD : 0xf3cf6b),
      metrics: { orders: 0, sales: 0, target: 0, level: 1, lastLevel: 1, combo: 0, score: 0, streak: 0, record: 0 },
      fx: { level: 0, victory: 0, combo: 0 }
    };
    S.low = quality() === "low";
    S.root.name = "hq-gamify";
    try { ctx.scene.add(S.root); } catch (e) {}

    try { S.rec = ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 }; } catch (e) { S.rec = { x0: -26, x1: -12, z0: -15, z1: 15 }; }
    S.midX = (S.x0 + S.xend) / 2;

    try {
      buildXP();        // 1
      buildFlame();     // 2
      buildBadges();    // 3
      buildBoss();      // 4
      buildRace();      // 5
      buildWheel();     // 6
      buildChallenges();// 7
      buildCombo();     // 8
      buildArch();      // 9
      buildTrophy();    // 10
      buildHud();       // topbar + keyboard toggle
    } catch (e) {}

    // load persisted streak/record
    var st = lsGet();
    S.metrics.record = num(st.record);
    S.metrics.streak = num(st.streak);

    // shared feed event (from hq-magic) + defensive polling
    S.onFeed = function (e) { if (S && e && e.detail) applyFeed(e.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchFeed();
    S.timer = setInterval(function () {
      try { var sh = window.__hqFeed; if (!sh || !sh.data || Date.now() - sh.at > 10000) fetchFeed(); else applyFeed(sh.data); } catch (e) {}
    }, 10000);
  };

  /* ---- small builders ---- */
  function matS(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75 }, o || {})); S.disp.push(m); return m; }
  function matB(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = false; o.receiveShadow = false; (parent || S.root).add(o); return o; }

  // Canvas-textured panel on an optional post. Returns {group, redraw()}
  function panel(w, h, px, x, y, z, ry, draw, withPost) {
    var T = S.T, cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    var tex = new T.CanvasTexture(cv); try { tex.colorSpace = T.SRGBColorSpace; } catch (e) {}
    S.disp.push(tex);
    var pm = new T.MeshBasicMaterial({ map: tex, transparent: true }); S.disp.push(pm);
    var grp = new T.Group(); grp.position.set(x, y, z); grp.rotation.y = ry || 0; S.root.add(grp);
    var pw = px, ph = px * (h / w);
    var pl = mesh(geo(new T.PlaneGeometry(pw, ph)), pm, 0, 0, 0.03, grp);
    // dark backboard
    mesh(geo(new T.BoxGeometry(pw + 0.12, ph + 0.12, 0.05)), matS(0x15121f, { metalness: 0.2 }), 0, 0, 0, grp);
    if (withPost) {
      mesh(geo(new T.CylinderGeometry(0.05, 0.06, y, 8)), matS(0x2a2535), 0, -y / 2, 0, grp);
      mesh(geo(new T.CylinderGeometry(0.22, 0.26, 0.08, 12)), matS(0x1c1826), 0, -y + 0.04, 0, grp);
    }
    var c = cv.getContext("2d");
    var rec = { cv: cv, c: c, w: w, h: h, tex: tex, grp: grp, plane: pl, redraw: function () { try { draw(c, w, h); tex.needsUpdate = true; } catch (e) {} } };
    rec.redraw();
    S.panels.push(rec);
    return rec;
  }
  function bg(c, w, h, a, b) { var g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, a); g.addColorStop(1, b); c.fillStyle = g; c.fillRect(0, 0, w, h); }
  function setRTL(c) { try { c.direction = "rtl"; } catch (e) {} c.textAlign = "center"; }

  /* ============ 1) XP / LEVEL BAR ============ */
  function buildXP() {
    var p = panel(512, 220, 2.4, S.midX - 7, 2.1, S.cz - 0.2, Math.PI, drawXP, true);
    S.xp = p;
  }
  function drawXP(c, w, h) {
    bg(c, w, h, "#1a2238", "#0d1020"); setRTL(c);
    var m = S.metrics, prog = clamp((m.orders - lvlFloor(m.level)) / Math.max(1, lvlSize(m.level)), 0, 1);
    c.fillStyle = hex(S.gold); c.font = "bold 40px sans-serif"; c.fillText("⭐ مستوى الشركة " + m.level, w / 2, 56);
    // bar
    var bx = 40, bw = w - 80, by = 96, bh = 46;
    c.fillStyle = "#07101f"; round(c, bx, by, bw, bh, 12); c.fill();
    var gr = c.createLinearGradient(bx, 0, bx + bw, 0); gr.addColorStop(0, "#3ad1ff"); gr.addColorStop(1, "#9b5bff");
    c.fillStyle = gr; round(c, bx, by, Math.max(10, bw * prog), bh, 12); c.fill();
    c.fillStyle = "#fff"; c.font = "bold 26px sans-serif"; c.fillText(Math.round(prog * 100) + "%", w / 2, by + 33);
    c.fillStyle = "rgba(255,255,255,.8)"; c.font = "24px sans-serif";
    c.fillText("خبرة اليوم: " + fmt(m.orders) + " طلب — التالي بعد " + fmt(Math.max(0, lvlSize(m.level) - (m.orders - lvlFloor(m.level)))) + " طلب", w / 2, 190);
  }
  function lvlSize(l) { return 20 + (l - 1) * 10; }           // XP needed grows per level
  function lvlFloor(l) { var s = 0; for (var i = 1; i < l; i++) s += lvlSize(i); return s; }
  function levelFor(orders) { var l = 1, s = 0; while (orders >= s + lvlSize(l) && l < 99) { s += lvlSize(l); l++; } return l; }

  /* ============ 2) STREAK FLAME ============ */
  function buildFlame() {
    var T = S.T, rx = S.rec.x1 + 1.0, rz = (S.rec.z0 + S.rec.z1) / 2;
    var g = new T.Group(); g.position.set(rx, 0, rz); S.root.add(g);
    mesh(geo(new T.CylinderGeometry(0.3, 0.38, 0.5, 14)), matS(0x241c12), 0, 0.25, 0, g); // brazier
    mesh(geo(new T.CylinderGeometry(0.28, 0.3, 0.1, 14)), matS(0x3a2a16), 0, 0.5, 0, g);
    var core = mesh(geo(new T.ConeGeometry(0.22, 0.6, 10)), matB(0xffb73a, { transparent: true, opacity: 0.95 }), 0, 0.9, 0, g);
    var flM = matB(0xff6a1a, { transparent: true, opacity: 0.6 });
    var outer = mesh(geo(new T.ConeGeometry(0.3, 0.85, 10)), flM, 0, 1.0, 0, g);
    var lab = panel(256, 96, 0.9, 0, 1.75, 0, 0, drawFlameLbl, false); lab.grp.position.set(rx, 1.75, rz);
    // make label face corridor
    var spark = [];
    if (!S.low) { var sg = geo(new S.T.SphereGeometry(0.04, 6, 5)); for (var i = 0; i < 6; i++) spark.push(mesh(sg, matB(0xffd27a, { transparent: true, opacity: 0.8 }), 0, 1 + Math.random(), 0, g)); }
    S.flame = { g: g, core: core, outer: outer, lab: lab, spark: spark, seed: Math.random() * 10 };
  }
  function drawFlameLbl(c, w, h) { bg(c, w, h, "rgba(20,10,0,.0)", "rgba(20,10,0,.0)"); c.clearRect(0, 0, w, h); setRTL(c); c.fillStyle = "#ffb347"; c.font = "bold 44px sans-serif"; c.fillText("🔥 سلسلة " + fmt(S.metrics.streak) + " يوم", w / 2, 58); }

  /* ============ 3) BADGES WALL ============ */
  function badgeDefs() {
    return [
      { id: "first", icon: "🚀", t: "أول طلب", ok: function (m) { return m.orders >= 1; } },
      { id: "fifty", icon: "✨", t: "٥٠ طلب", ok: function (m) { return m.orders >= 50; } },
      { id: "hundred", icon: "💯", t: "١٠٠ طلب", ok: function (m) { return m.orders >= 100; } },
      { id: "half", icon: "⚡", t: "نص الهدف", ok: function (m) { return m.target > 0 && m.sales >= m.target / 2; } },
      { id: "goal", icon: "🎯", t: "هدف اليوم", ok: function (m) { return m.target > 0 && m.sales >= m.target; } },
      { id: "record", icon: "🏅", t: "يوم قياسي", ok: function (m) { return m.record > 0 && m.orders >= m.record && m.orders > 0; } }
    ];
  }
  function buildBadges() {
    var T = S.T, defs = badgeDefs(), rx = S.rec.x0 + 0.3, n = defs.length;
    var z0 = clamp((S.rec.z0 + S.rec.z1) / 2 - 2.6, S.rec.z0 + 0.5, S.rec.z1 - 0.5);
    S.badges = [];
    for (var i = 0; i < n; i++) {
      var z = z0 + i * 1.05;
      var p = panel(200, 200, 0.75, rx, 1.6, z, Math.PI / 2, (function (idx) { return function (c, w, h) { drawBadge(c, w, h, idx); }; })(i), false);
      S.badges.push({ def: defs[i], panel: p, lit: false });
    }
    // title
    panel(420, 90, 1.9, rx, 2.55, z0 + (n - 1) * 1.05 / 2, Math.PI / 2, function (c, w, h) { c.clearRect(0, 0, w, h); setRTL(c); c.fillStyle = hex(S.gold); c.font = "bold 56px sans-serif"; c.fillText("🏆 جدار الإنجازات", w / 2, 64); }, false);
  }
  function drawBadge(c, w, h, idx) {
    var b = S.badges && S.badges[idx]; var lit = b ? b.lit : false, def = b ? b.def : badgeDefs()[idx];
    c.clearRect(0, 0, w, h); setRTL(c);
    c.fillStyle = lit ? "#2a2410" : "#141019"; round(c, 8, 8, w - 16, h - 16, 18); c.fill();
    c.lineWidth = 6; c.strokeStyle = lit ? hex(S.gold) : "#2c2740"; c.stroke();
    c.globalAlpha = lit ? 1 : 0.28;
    c.font = "90px sans-serif"; c.fillStyle = "#fff"; c.fillText(def.icon, w / 2, h / 2 + 6);
    c.globalAlpha = 1;
    c.fillStyle = lit ? "#ffe9a8" : "#6a6480"; c.font = "bold 30px sans-serif"; c.fillText(def.t, w / 2, h - 24);
  }

  /* ============ 4) BOSS BATTLE (target health) ============ */
  function buildBoss() {
    S.boss = panel(560, 200, 2.6, S.midX - 2, 2.1, S.cz - 0.2, Math.PI, drawBoss, true);
  }
  function drawBoss(c, w, h) {
    bg(c, w, h, "#331620", "#160a10"); setRTL(c);
    var m = S.metrics, tgt = m.target, sales = m.sales;
    var hp = tgt > 0 ? clamp(1 - sales / tgt, 0, 1) : 1, won = tgt > 0 && sales >= tgt;
    c.fillStyle = won ? "#8ef0b0" : "#ff9ab0"; c.font = "bold 40px sans-serif";
    c.fillText(won ? "👑 اتهزم الهدف!" : "👹 معركة هدف اليوم", w / 2, 54);
    var bx = 40, bw = w - 80, by = 92, bh = 44;
    c.fillStyle = "#0a0407"; round(c, bx, by, bw, bh, 12); c.fill();
    var gr = c.createLinearGradient(bx, 0, bx + bw, 0); gr.addColorStop(0, "#ff3b3b"); gr.addColorStop(1, "#ffb03b");
    c.fillStyle = gr; round(c, bx, by, Math.max(2, bw * hp), bh, 12); c.fill();
    c.fillStyle = "#fff"; c.font = "bold 24px sans-serif"; c.fillText("صحة الهدف " + Math.round(hp * 100) + "%", w / 2, by + 31);
    c.fillStyle = "rgba(255,255,255,.85)"; c.font = "24px sans-serif";
    c.fillText("مبيعات: " + fmt(sales) + " / هدف: " + fmt(tgt), w / 2, 176);
  }

  /* ============ 5) LEADERBOARD RACE ============ */
  function buildRace() {
    var T = S.T, g = new T.Group(); var sx = S.midX + 3, len = Math.min(10, (S.xend - sx) - 2);
    if (len < 4) { sx = S.midX - 4; len = 8; }
    g.position.set(sx, 0, 0); S.root.add(g);
    var nLanes = S.low ? 3 : 4, laneW = 0.9, z0 = -(nLanes - 1) * laneW / 2;
    // track
    mesh(geo(new T.BoxGeometry(len, 0.03, nLanes * laneW + 0.4)), matS(0x20242e), len / 2, 0.02, 0, g);
    // finish line
    mesh(geo(new T.BoxGeometry(0.1, 0.04, nLanes * laneW + 0.4)), matB(0xffffff), len, 0.03, 0, g);
    // podium at finish
    [[0.0, 0.5, 0xffd54a], [0.55, 0.34, 0xc0c7d0], [-0.55, 0.22, 0xcd7f32]].forEach(function (p) {
      mesh(geo(new T.BoxGeometry(0.4, p[1], 0.4)), matS(p[2]), len + 0.5, p[1] / 2, p[0], g);
    });
    var cols = [0x3ad1ff, 0xff6ad1, 0x8ef08e, 0xffd166];
    S.race = { g: g, sx: sx, len: len, avatars: [] };
    for (var i = 0; i < nLanes; i++) {
      var z = z0 + i * laneW, av = new T.Group(); av.position.set(0.3, 0, z); g.add(av);
      mesh(geo(new T.CylinderGeometry(0.16, 0.2, 0.4, 10)), matS(cols[i]), 0, 0.3, 0, av);
      mesh(geo(new T.SphereGeometry(0.17, 10, 8)), matS(0xffe0bd), 0, 0.62, 0, av);
      var lab = panel(220, 70, 0.8, 0, 0.98, 0, 0, (function () { return function (c, w, h) { c.clearRect(0, 0, w, h); }; })(), false);
      lab.grp.parent && lab.grp.parent.remove(lab.grp); av.add(lab.grp); lab.grp.position.set(0, 0.98, 0);
      S.race.avatars.push({ grp: av, lab: lab, col: cols[i], target: 0.3, cur: 0.3, name: "", val: 0 });
    }
  }
  function updateRace() {
    if (!S.race) return;
    var k = (S.feed && S.feed.kpi) || {}, arr = [];
    for (var id in k) { if (k.hasOwnProperty(id)) arr.push({ id: id, label: (k[id] && k[id].label) || id, v: num(k[id] && k[id].value) }); }
    arr.sort(function (a, b) { return b.v - a.v; });
    var top = arr.slice(0, S.race.avatars.length), max = top.length ? Math.max(1, top[0].v) : 1, len = S.race.len;
    S.race.avatars.forEach(function (a, i) {
      var e = top[i];
      if (e) { a.name = e.label; a.val = e.v; a.target = 0.3 + (e.v / max) * (len - 1); }
      else { a.name = "—"; a.val = 0; a.target = 0.3; }
      a.lab.redraw = (function (av) { return function () { try { var c = av.lab.c, w = av.lab.w, h = av.lab.h; c.clearRect(0, 0, w, h); setRTL(c); c.fillStyle = hex(av.col); c.font = "bold 34px sans-serif"; var t = av.name || ""; if (t.length > 12) t = t.slice(0, 11) + "…"; c.fillText(t + " · " + fmt(av.val), w / 2, 44); av.lab.tex.needsUpdate = true; } catch (e2) {} }; })(a);
      a.lab.redraw();
    });
  }

  /* ============ 6) SPIN WHEEL ============ */
  var SPINS = ["شغل عظيم! 💪", "استمروا يا أبطال! 🚀", "أنتم الأفضل! 🌟", "يوم موفّق إن شاء الله ✨", "خلّوها تكبر! 📈", "فريق النار! 🔥", "ما شاء الله عليكم 👏", "نحو القمة! 🏔️"];
  function buildWheel() {
    var T = S.T, rx = S.rec.x1 + 1.0, rz = (S.rec.z0 + S.rec.z1) / 2 - 3.2;
    var g = new T.Group(); g.position.set(rx, 0, rz); S.root.add(g);
    mesh(geo(new T.CylinderGeometry(0.06, 0.08, 1.2, 8)), matS(0x2a2535), 0, 0.6, 0, g);
    var wheelG = new T.Group(); wheelG.position.set(0, 1.3, 0); wheelG.rotation.x = Math.PI / 2; g.add(wheelG);
    var p = panel(512, 512, 1.0, 0, 0, 0, 0, drawWheel, false);
    p.grp.parent && p.grp.parent.remove(p.grp); wheelG.add(p.grp); p.grp.position.set(0, 0, 0.02);
    // pointer
    mesh(geo(new T.ConeGeometry(0.08, 0.2, 3)), matB(0xffffff), 0, 1.95, 0.06, g).rotation.z = Math.PI;
    var hub = mesh(geo(new T.CylinderGeometry(0.1, 0.1, 0.1, 12)), matS(S.gold, { metalness: 0.6, roughness: 0.3 }), 0, 1.3, 0.08, g);
    S.wheel = { g: g, spin: wheelG, panel: p, vel: 0, hub: hub };
    try { if (S.ctx.interact) S.ctx.interact(hub, function () { spinWheel(); }, "لفّ عجلة الحظ"); } catch (e) {}
  }
  function drawWheel(c, w, h) {
    var cx = w / 2, cy = h / 2, r = w / 2 - 6, n = SPINS.length, cols = ["#ff6a6a", "#ffb03b", "#ffe14a", "#8ef08e", "#4ad1ff", "#7a6bff", "#ff6ad1", "#ff9f40"];
    for (var i = 0; i < n; i++) {
      var a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
      c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, a0, a1); c.closePath(); c.fillStyle = cols[i % cols.length]; c.fill();
      c.save(); c.translate(cx, cy); c.rotate((a0 + a1) / 2); c.textAlign = "right"; c.fillStyle = "#1a1020"; c.font = "bold 30px sans-serif"; c.fillText("🎁", -r + 42, 10); c.restore();
    }
    c.beginPath(); c.arc(cx, cy, 30, 0, Math.PI * 2); c.fillStyle = "#1a1020"; c.fill();
  }
  function spinWheel() {
    if (!S || !S.visible || !S.wheel) return;
    S.wheel.vel = 8 + Math.random() * 6;
    S.wheel.pending = SPINS[(Math.random() * SPINS.length) | 0];
  }

  /* ============ 7) CHALLENGES BOARD ============ */
  function challengeDefs() {
    return [
      { t: "٢٥ طلب اليوم", ok: function (m) { return m.orders >= 25; } },
      { t: "٥٠ طلب اليوم", ok: function (m) { return m.orders >= 50; } },
      { t: "تحقيق هدف المبيعات", ok: function (m) { return m.target > 0 && m.sales >= m.target; } },
      { t: "كومبو ٥ طلبات متتالية", ok: function (m) { return m.combo >= 5; } },
      { t: "الوصول للمستوى ٣", ok: function (m) { return m.level >= 3; } }
    ];
  }
  function buildChallenges() {
    S.chal = panel(520, 420, 2.4, S.midX - 7, 2.1, -(S.cz - 0.2), 0, drawChallenges, true);
  }
  function drawChallenges(c, w, h) {
    bg(c, w, h, "#152a24", "#0a1512"); setRTL(c);
    c.fillStyle = hex(S.gold); c.font = "bold 40px sans-serif"; c.fillText("📋 تحديات اليوم", w / 2, 56);
    var defs = challengeDefs(), m = S.metrics, y = 108;
    c.textAlign = "right"; c.font = "30px sans-serif";
    defs.forEach(function (d) {
      var ok = false; try { ok = d.ok(m); } catch (e) {}
      c.fillStyle = ok ? "#8ef0b0" : "#cfd6e0";
      c.fillText((ok ? "✅ " : "⬜ ") + d.t, w - 36, y); y += 58;
    });
    c.textAlign = "center"; c.fillStyle = "rgba(255,255,255,.5)"; c.font = "22px sans-serif";
    var done = 0; defs.forEach(function (d) { try { if (d.ok(m)) done++; } catch (e) {} });
    c.fillText("أُنجز " + done + " من " + defs.length, w / 2, y + 10);
  }

  /* ============ 8) COMBO METER ============ */
  function buildCombo() {
    S.comboP = panel(420, 180, 2.0, S.midX - 2, 2.1, -(S.cz - 0.2), 0, drawCombo, true);
  }
  function drawCombo(c, w, h) {
    bg(c, w, h, "#2a1836", "#140a1c"); setRTL(c);
    var m = S.metrics, fill = clamp(m.combo / 10, 0, 1);
    c.fillStyle = "#ff7ae0"; c.font = "bold 36px sans-serif"; c.fillText("⚡ كومبو " + fmt(m.combo) + "×", w / 2, 50);
    var bx = 36, bw = w - 72, by = 78, bh = 40;
    c.fillStyle = "#0a0410"; round(c, bx, by, bw, bh, 10); c.fill();
    var gr = c.createLinearGradient(bx, 0, bx + bw, 0); gr.addColorStop(0, "#ff7ae0"); gr.addColorStop(1, "#ffd166");
    c.fillStyle = gr; round(c, bx, by, Math.max(4, bw * fill), bh, 10); c.fill();
    c.fillStyle = "rgba(255,255,255,.75)"; c.font = "22px sans-serif"; c.fillText("طلبات متتالية بسرعة", w / 2, 150);
  }

  /* ============ 9) SCOREBOARD ARCH ============ */
  function buildArch() {
    var T = S.T, g = new T.Group(); g.position.set(S.midX, 0, 0); S.root.add(g);
    var postM = matS(0x23202e, { metalness: 0.3 }), span = S.cz * 2 - 0.2, hh = Math.min(S.h - 0.3, 3.0);
    mesh(geo(new T.BoxGeometry(0.18, hh, 0.18)), postM, 0, hh / 2, S.cz - 0.2, g);
    mesh(geo(new T.BoxGeometry(0.18, hh, 0.18)), postM, 0, hh / 2, -(S.cz - 0.2), g);
    mesh(geo(new T.BoxGeometry(0.22, 0.22, span)), postM, 0, hh, 0, g);
    var p = panel(640, 180, Math.min(3.4, span - 0.6), 0, hh - 0.35, 0, 0, drawArch, false);
    p.grp.parent && p.grp.parent.remove(p.grp); g.add(p.grp); p.grp.position.set(0, hh - 0.35, 0);
    // double-sided-ish: a second panel on the back
    var p2 = panel(640, 180, Math.min(3.4, span - 0.6), 0, hh - 0.35, 0, Math.PI, drawArch, false);
    p2.grp.parent && p2.grp.parent.remove(p2.grp); g.add(p2.grp); p2.grp.position.set(0, hh - 0.35, 0); p2.grp.rotation.y = Math.PI;
    S.arch = { g: g };
  }
  function drawArch(c, w, h) {
    bg(c, w, h, "#101826", "#070b12"); setRTL(c);
    c.fillStyle = hex(S.gold); c.font = "bold 36px sans-serif"; c.fillText("🏁 نتيجة اليوم", w / 2, 52);
    c.fillStyle = "#8ef0b0"; c.font = "bold 72px sans-serif"; c.fillText(fmt(S.metrics.score), w / 2, 130);
    c.fillStyle = "rgba(255,255,255,.5)"; c.font = "22px sans-serif"; c.fillText("طلبات ×10 + مبيعات", w / 2, 166);
  }

  /* ============ 10) TROPHY ============ */
  function buildTrophy() {
    var T = S.T, rx = S.rec.x1 + 0.4, rz = (S.rec.z0 + S.rec.z1) / 2 + 3.0;
    var g = new T.Group(); g.position.set(rx, 0, rz); S.root.add(g);
    mesh(geo(new T.CylinderGeometry(0.3, 0.36, 0.5, 14)), matS(0x1c1826, { metalness: 0.3 }), 0, 0.25, 0, g); // pedestal
    var gm = matS(S.gold, { metalness: 0.8, roughness: 0.25 });
    mesh(geo(new T.CylinderGeometry(0.03, 0.05, 0.3, 10)), gm, 0, 0.65, 0, g); // stem
    mesh(geo(new T.CylinderGeometry(0.18, 0.1, 0.1, 14)), gm, 0, 0.84, 0, g);  // base of cup
    var cup = mesh(geo(new T.SphereGeometry(0.22, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2)), gm, 0, 0.9, 0, g); cup.rotation.x = Math.PI;
    // handles
    var hG = geo(new T.TorusGeometry(0.1, 0.02, 8, 12));
    var h1 = mesh(hG, gm, 0.22, 0.98, 0, g); h1.rotation.y = Math.PI / 2;
    var h2 = mesh(hG, gm, -0.22, 0.98, 0, g); h2.rotation.y = Math.PI / 2;
    S.trophy = { g: g, cup: cup, base: 0.9 };
    try { if (S.ctx.interact) S.ctx.interact(cup, function () { trophyToast(); }, "ملخّص الإنجازات"); } catch (e) {}
  }
  function trophyToast() {
    if (!S || !S.visible) return;
    var m = S.metrics, lit = 0; (S.badges || []).forEach(function (b) { if (b.lit) lit++; });
    var msg = "🏆 مستوى " + m.level + " · نتيجة " + fmt(m.score) + " · 🔥 سلسلة " + fmt(m.streak) + " يوم · 🏅 " + lit + "/" + ((S.badges || []).length || 6) + " إنجاز · ⚡ كومبو " + fmt(m.combo) + "×";
    try { if (S.ctx.toast) S.ctx.toast(msg); } catch (e) {}
  }

  /* ============ HUD (topbar + keyboard) ============ */
  function buildHud() {
    try {
      var bar = document.getElementById("topbar");
      if (bar && !document.getElementById("gamifyBtn")) {
        var b = document.createElement("button"); b.id = "gamifyBtn"; b.textContent = "🎮"; b.title = "طبقة التحفيز (Y)";
        b.onclick = function (e) { e.stopPropagation(); toggleLayer(); };
        bar.appendChild(b); S.ui.push(b); S.btn = b;
      }
    } catch (e) {}
    S.onKey = function (e) {
      try {
        if (!e || e.altKey || e.ctrlKey || e.metaKey) return;
        var tg = e.target, tn = tg && tg.tagName;
        if (tn === "INPUT" || tn === "TEXTAREA" || (tg && tg.isContentEditable)) return;
        if ((e.key || "").toLowerCase() === TOGGLE_KEY) toggleLayer();
      } catch (e2) {}
    };
    try { window.addEventListener("keydown", S.onKey); } catch (e) {}
  }
  function toggleLayer() {
    if (!S) return;
    S.visible = !S.visible;
    try { S.root.visible = S.visible; } catch (e) {}
    if (S.btn) S.btn.style.opacity = S.visible ? "1" : "0.45";
    try { if (S.ctx.toast) S.ctx.toast(S.visible ? "🎮 طبقة التحفيز ظاهرة" : "🎮 طبقة التحفيز مخفية"); } catch (e) {}
  }

  /* ============ FEED ============ */
  function fetchFeed() {
    if (!window.fetch) return;
    try {
      var sh = window.__hqFeed; if (sh && sh.data && Date.now() - sh.at < 9000) { applyFeed(sh.data); return; }
    } catch (e) {}
    try { fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) { applyFeed(j); }).catch(function () {}); } catch (e) {}
  }
  function computeCombo(events) {
    if (!events || !events.length) return 0;
    var arr = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i]; if (!ev) continue;
      var at = ev.at; var ts = typeof at === "number" ? at : Date.parse(at);
      if (!isFinite(ts)) continue;
      if (ts < 1e12) ts *= 1000; // seconds -> ms
      arr.push(ts);
    }
    if (!arr.length) return 0;
    arr.sort(function (a, b) { return a - b; });
    var combo = 1, GAP = 120000; // 2 min
    for (var j = arr.length - 1; j > 0; j--) { if (arr[j] - arr[j - 1] <= GAP) combo++; else break; }
    return combo;
  }
  function updateStreak(productive) {
    var st = lsGet(), today = todayStr();
    if (st.date === today) { /* already counted today */ }
    else {
      // yesterday check
      var y = ""; try { y = new Date(Date.now() - 86400000).toISOString().slice(0, 10); } catch (e) {}
      if (productive) {
        if (st.date === y) st.streak = num(st.streak) + 1; else st.streak = 1;
        st.date = today;
      }
    }
    if (st.streak == null) st.streak = 0;
    return st;
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j;
    var today = j.today || {}, m = S.metrics;
    m.orders = num(today.orders); m.sales = num(today.sales); m.target = num(today.target);
    m.combo = computeCombo(j.events);
    m.score = Math.round(m.orders * 10 + m.sales);

    // level + level-up pulse
    var newLevel = levelFor(m.orders);
    if (newLevel > m.level) { S.fx.level = 1.2; try { if (S.ctx.toast) S.ctx.toast("⭐ مستوى جديد! وصلتوا مستوى " + newLevel); } catch (e) {} }
    m.lastLevel = m.level; m.level = newLevel;

    // victory pulse
    var won = m.target > 0 && m.sales >= m.target;
    if (won && !S._wonFlag) { S.fx.victory = 1.4; try { if (S.ctx.toast) S.ctx.toast("👑 تحقق هدف اليوم! مبروك!"); } catch (e) {} }
    S._wonFlag = won;

    // combo pulse
    if (m.combo > (S._lastCombo || 0) && m.combo >= 3) S.fx.combo = 1;
    S._lastCombo = m.combo;

    // streak + record persistence
    var st = updateStreak(m.orders > 0);
    m.streak = num(st.streak);
    if (m.orders > num(st.record)) st.record = m.orders;
    m.record = num(st.record);
    lsSet(st);

    // badges
    var defs = badgeDefs();
    (S.badges || []).forEach(function (b, i) { var ok = false; try { ok = b.def.ok(m); } catch (e) {} if (ok !== b.lit) { b.lit = ok; b.panel.redraw(); if (ok) { try { if (S.ctx.toast) S.ctx.toast("🏅 إنجاز: " + b.def.t); } catch (e) {} } } });

    updateRace();
    redrawDynamic();
  }
  function redrawDynamic() {
    [S.xp, S.boss, S.chal, S.comboP].forEach(function (p) { if (p) p.redraw(); });
    try { if (S.flame && S.flame.lab) S.flame.lab.redraw(); } catch (e) {}
    S.panels.forEach(function (p) { /* arch panels tagged via draw */ });
    // arch + flame label
    try { if (S.arch) { /* arch panels already in S.panels, redraw score panels */ } } catch (e) {}
    // redraw arch score panels specifically
    S.panels.forEach(function (p) { });
    redrawArch();
  }
  function redrawArch() { S.panels.forEach(function (p) { }); }

  /* ============ TICK ============ */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = (t != null) ? t : S.t + (dt || 0);
    if (!S.visible) return;
    var low = S.low;

    // level-up pulse on XP panel
    if (S.fx.level > 0) { S.fx.level = Math.max(0, S.fx.level - dt); if (S.xp) { var s = 1 + Math.sin((1.2 - S.fx.level) * 12) * S.fx.level * 0.08; S.xp.grp.scale.setScalar(s); } }
    else if (S.xp) S.xp.grp.scale.setScalar(1);

    // victory pulse on boss panel
    if (S.fx.victory > 0) { S.fx.victory = Math.max(0, S.fx.victory - dt); if (S.boss) { var s2 = 1 + Math.sin((1.4 - S.fx.victory) * 14) * S.fx.victory * 0.1; S.boss.grp.scale.setScalar(s2); } }
    else if (S.boss) S.boss.grp.scale.setScalar(1);

    // combo pulse
    if (S.fx.combo > 0) { S.fx.combo = Math.max(0, S.fx.combo - dt); if (S.comboP) S.comboP.grp.scale.setScalar(1 + S.fx.combo * 0.1); }
    else if (S.comboP) S.comboP.grp.scale.setScalar(1);

    // flame flicker + grow with streak
    if (S.flame) {
      var fl = S.flame, sc = clamp(0.7 + S.metrics.streak * 0.08, 0.7, 2.2);
      var fk = low ? 1 : (1 + Math.sin(S.t * 14 + fl.seed) * 0.08 + Math.sin(S.t * 23) * 0.05);
      fl.core.scale.set(sc * 0.9, sc * fk, sc * 0.9); fl.outer.scale.set(sc, sc * fk * 1.05, sc);
      fl.core.rotation.y = S.t * 2;
      if (!low && fl.spark.length) {
        for (var i = 0; i < fl.spark.length; i++) { var sp = fl.spark[i], ph = (S.t * 0.6 + i / fl.spark.length) % 1; sp.position.set(Math.sin(i * 2 + S.t) * 0.12 * sc, 1.1 * sc + ph * 0.7 * sc, Math.cos(i * 3 + S.t) * 0.12 * sc); sp.material.opacity = (1 - ph) * 0.8; sp.visible = true; }
      }
    }

    // race avatars glide
    if (S.race) {
      for (var r = 0; r < S.race.avatars.length; r++) {
        var a = S.race.avatars[r];
        a.cur += (a.target - a.cur) * Math.min(1, dt * 1.5);
        a.grp.position.x = a.cur;
        if (!low) a.grp.position.y = Math.abs(Math.sin(S.t * 6 + r)) * 0.04;
      }
    }

    // wheel spin
    if (S.wheel) {
      if (S.wheel.vel > 0.001) {
        S.wheel.spin.rotation.z -= S.wheel.vel * dt;
        S.wheel.vel *= (1 - Math.min(0.9, dt * 1.1));
        if (S.wheel.vel < 0.05) { S.wheel.vel = 0; if (S.wheel.pending) { try { if (S.ctx.toast) S.ctx.toast("🎁 " + S.wheel.pending); } catch (e) {} S.wheel.pending = null; } }
      }
    }

    // trophy gentle bob/spin
    if (S.trophy && !low) { S.trophy.g.rotation.y = S.t * 0.6; S.trophy.g.position.y = Math.sin(S.t * 1.5) * 0.03; }
  };

  /* ============ DISPOSE ============ */
  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { if (S.onKey) window.removeEventListener("keydown", S.onKey); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d && d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqGamify = { toggle: function () { toggleLayer(); }, spin: function () { spinWheel(); }, state: function () { return S ? { visible: S.visible, metrics: S.metrics } : null; } };
})();
