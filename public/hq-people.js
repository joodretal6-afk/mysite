/* hq-people.js — "Workforce & HR" live module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"people", init(ctx), tick(dt,t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, rooms, reception, toast, esc,
 *         label, canvasTex, interact, teleport, H, EYE, GOLD, QUALITY).
 *   also reads window.__hq: settings().quality, roomsInfo(), ready.
 *
 * Live data (all optional, fully defensive — degrade to neutral if any call fails):
 *   GET /admin/f-api/hq/magic/feed   -> { kpi:{<deptId>:{label,value,unit,trend}}, today:{orders,sales,target},
 *                                         health:"good|warn|bad", open_handoffs, events:[{type,at,entity_id,data:{status}}] }
 *   GET /admin/f-api/hq/status       -> { ok, employees:[{id,name,role,dept,status:"active|busy|idle|away"}] }
 *   GET /admin/f-api/hq/registry     -> { employees:[...] } | { depts:{...} } | [...]
 *
 * Features (workforce/HR focused — no overlap with layout/magic/roof/games/life/analytics/ops/delight):
 *   1  Live status halo ring over every department door (busy/idle/active colored).
 *   2  Top-employees leaderboard podium near the staff/HR area.
 *   3  Attendance / presence board near reception (how many active now).
 *   4  "Who's handling what" live board near service/crm (from events/handoffs).
 *   5  Workload bars above busy departments (height from kpi value/trend).
 *   6  Org-chart hologram (executive -> departments) near the executive office.
 *   7  Employee-of-the-day spotlight near reception.
 *   8  Hiring / open-roles board near HR.
 *   9  Company morale / mood meter (from health + target progress).
 *   10 Name/role floating tags toggle + world kiosk (ctx.interact) + topbar button to show/hide the layer.
 *
 * Low quality: fewer segments, no scanline/float animation, tags off by default, lighter halos.
 */
(function () {
  "use strict";

  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var STATUS_URL = "/admin/f-api/hq/status";
  var REGISTRY_URL = "/admin/f-api/hq/registry";
  var M = { name: "people" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : String(v == null ? "—" : v); }
  function esc(s) { try { return (S && S.ctx && S.ctx.esc) ? S.ctx.esc(s) : String(s); } catch (e) { return String(s); } }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ---------- scene helpers (all tracked for clean dispose) ---------- */
  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85 }, o || {})); S.disp.push(m); return m; }
  function bmat(c, o) { var m = new S.T.MeshBasicMaterial(Object.assign({ color: c }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = false; o.receiveShadow = false; (parent || S.root).add(o); return o; }

  // own defensive canvas texture (avoids depending on canvasTex arg order)
  function tex(w, h, draw) {
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    var c = cv.getContext("2d"); if (!c) return null;
    try { draw(c, w, h); } catch (e) {}
    var t = new S.T.CanvasTexture(cv);
    try { t.colorSpace = S.T.SRGBColorSpace; } catch (e) {}
    t.needsUpdate = true; S.disp.push(t);
    return { cv: cv, ctx: c, tex: t };
  }
  function panel(w, h, cw, ch, draw) {
    var tx = tex(cw, ch, draw); if (!tx) return null;
    var pm = new S.T.MeshBasicMaterial({ map: tx.tex, transparent: true }); S.disp.push(pm);
    var pl = new S.T.Mesh(geo(new S.T.PlaneGeometry(w, h)), pm);
    pl.__tx = tx; pl.__redraw = function (fn) { try { fn(tx.ctx, cw, ch); tx.tex.needsUpdate = true; } catch (e) {} };
    return pl;
  }
  // floating sprite tag (always faces camera)
  function sprite(cw, ch, sx, sy, draw) {
    var tx = tex(cw, ch, draw); if (!tx) return null;
    var sm = new S.T.SpriteMaterial({ map: tx.tex, transparent: true, depthWrite: false }); S.disp.push(sm);
    var sp = new S.T.Sprite(sm); sp.scale.set(sx, sy, 1); sp.__tx = tx;
    return sp;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  /* ---------- rooms ---------- */
  function getRooms() {
    var raw = [];
    try { if (S.ctx.rooms && S.ctx.rooms.length) raw = S.ctx.rooms; } catch (e) {}
    if (!raw.length) { try { raw = window.__hq.roomsInfo() || []; } catch (e) { raw = []; } }
    return (raw || []).filter(function (r) {
      return r && r.id && r.id !== "corridor" && r.id !== "reception" && !/^lounge/.test(r.id);
    });
  }
  function roomById(id) { for (var i = 0; i < S.rooms.length; i++) if (S.rooms[i].id === id) return S.rooms[i]; return null; }
  function roomFirst() { // reasonable anchor for a given list of preferred ids
    for (var a = 0; a < arguments.length; a++) { var r = roomById(arguments[a]); if (r) return r; }
    return S.rooms[0] || null;
  }
  function doorPos(r) {
    if (r && r.door && isFinite(r.door.x)) return { x: r.door.x, z: r.door.z != null ? r.door.z : (r.z0 + r.z1) / 2 };
    return { x: (r.x0 + r.x1) / 2, z: r.z0 > 0 ? r.z0 : r.z1 };
  }
  // a point just inside the corridor in front of a room
  function corridorFront(r) {
    var d = doorPos(r), side = r.z0 > 0 ? 1 : -1;
    return { x: d.x, z: d.z - side * 1.1, side: side };
  }

  /* ---------- derived workforce state ---------- */
  function kpi() { return (S.feed && S.feed.kpi) || {}; }
  function deptActivity(id) {
    // 0..1 activity from kpi value (normalized vs max) blended with trend
    var k = kpi(), e = k[id]; if (!e) return null;
    var v = num(e.value), tr = num(e.trend);
    var a = S.kpiMax > 0 ? v / S.kpiMax : 0;
    a = clamp(0.5 * a + 0.5 * clamp(0.5 + tr / 60, 0, 1), 0, 1);
    return a;
  }
  function recomputeMax() {
    var k = kpi(), mx = 0;
    S.rooms.forEach(function (r) { var e = k[r.id]; if (e) mx = Math.max(mx, num(e.value)); });
    S.kpiMax = mx;
  }
  // per-dept presence counts from status employees (fallback: synth from activity)
  function deptPresence(id) {
    var emp = S.status && S.status.length ? S.status.filter(function (e) { return (e.dept || e.department || "") === id; }) : null;
    if (emp && emp.length) {
      var act = 0; emp.forEach(function (e) { if (/^(active|busy|online|working)/i.test(String(e.status || ""))) act++; });
      return { active: act, total: emp.length };
    }
    var a = deptActivity(id);
    if (a == null) return null;
    var total = Math.max(1, Math.round(1 + a * 4));
    return { active: Math.round(a * total), total: total, synth: true };
  }
  function totalPresence() {
    var act = 0, tot = 0, has = false;
    if (S.status && S.status.length) {
      S.status.forEach(function (e) { tot++; if (/^(active|busy|online|working)/i.test(String(e.status || ""))) act++; });
      return { active: act, total: tot };
    }
    S.rooms.forEach(function (r) { var p = deptPresence(r.id); if (p) { has = true; act += p.active; tot += p.total; } });
    return has ? { active: act, total: tot } : null;
  }
  function moraleVal() {
    var base = 0.6, h = S.feed && S.feed.health;
    if (h === "good") base = 0.85; else if (h === "warn") base = 0.55; else if (h === "bad") base = 0.32;
    var t = S.feed && S.feed.today;
    if (t && num(t.target) > 0) base = clamp(base * 0.55 + clamp(num(t.sales) / num(t.target), 0, 1.2) * 0.45, 0.05, 1);
    return base;
  }
  function leaderboard() {
    // rank by per-employee metric if available, else by dept kpi value
    var out = [];
    if (S.status && S.status.length) {
      var withM = S.status.filter(function (e) { return e && isFinite(Number(e.score != null ? e.score : e.value != null ? e.value : e.sales != null ? e.sales : e.orders)); });
      if (withM.length >= 2) {
        withM.forEach(function (e) { out.push({ name: e.name || e.id || "—", sub: e.role || e.dept || "", v: num(e.score != null ? e.score : e.value != null ? e.value : e.sales != null ? e.sales : e.orders) }); });
        out.sort(function (a, b) { return b.v - a.v; });
        return out.slice(0, 3);
      }
    }
    var k = kpi();
    S.rooms.forEach(function (r) { var e = k[r.id]; if (e) out.push({ name: e.label || r.name || r.id, sub: "قسم", v: num(e.value), unit: e.unit }); });
    out.sort(function (a, b) { return b.v - a.v; });
    return out.slice(0, 3);
  }
  function employeeOfDay() {
    var lb = leaderboard();
    if (lb.length) return lb[0];
    return null;
  }
  function handling() {
    // "who is handling what" from events (service/handoffs)
    var evs = (S.feed && S.feed.events) || [];
    var out = [];
    for (var i = evs.length - 1; i >= 0 && out.length < 5; i--) {
      var e = evs[i]; if (!e) continue;
      var who = e.agent || e.user || e.assignee || (e.data && (e.data.agent || e.data.assignee)) || "فريق الخدمة";
      var what = e.type || (e.data && e.data.status) || "طلب";
      out.push({ who: String(who), what: String(what), id: e.entity_id || e.page_id || "" });
    }
    return out;
  }
  function roleTags() {
    // name/role per dept for floating tags
    var k = kpi(), out = [];
    S.rooms.forEach(function (r) {
      var e = k[r.id];
      out.push({ id: r.id, name: (e && e.label) || r.name || r.id, role: r.icon || "" });
    });
    return out;
  }

  /* =========================================================================
     BUILD
  ========================================================================== */
  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE;
    S = {
      ctx: ctx, T: T, low: q() === "low", root: new T.Group(), tagRoot: new T.Group(),
      disp: [], ui: [], timer: 0, t: 0, feed: null, status: [], registry: null,
      rooms: [], kpiMax: 0, halos: [], bars: [], boards: [], tags: [], org: null,
      morale: null, podium: null, spotlight: null, layerOn: true, tagsOn: false
    };
    S.root.name = "hq-people";
    S.tagRoot.name = "hq-people-tags";
    S.tagRoot.visible = false;
    ctx.scene.add(S.root);
    S.root.add(S.tagRoot);
    S.rooms = getRooms();

    try {
      buildHalos();
      buildWorkloadBars();
      buildPodium();
      buildAttendanceBoard();
      buildHandlingBoard();
      buildOrgChart();
      buildSpotlight();
      buildHiringBoard();
      buildMoraleMeter();
      buildTags();
      buildKiosk();
      buildHud();
    } catch (e) { /* defensive: partial build still runs */ }

    S.onFeed = function (ev) { if (S && ev && ev.detail) applyFeed(ev.detail); };
    try { addEventListener("hq-feed", S.onFeed); } catch (e) {}
    fetchAll();
    S.timer = setInterval(function () {
      if (!window.__hqFeed || Date.now() - (window.__hqFeed.at || 0) > 10000) fetchFeed();
      fetchStatus();
    }, 10000);
  };

  /* --- 1. status halos over doors --- */
  function buildHalos() {
    var T = S.T, seg = S.low ? 16 : 32;
    var ring = geo(new T.TorusGeometry(0.55, S.low ? 0.05 : 0.07, 8, seg));
    S.rooms.forEach(function (r) {
      var d = doorPos(r);
      var m = new T.MeshBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.85 }); S.disp.push(m);
      var o = new T.Mesh(ring, m); o.position.set(d.x, 2.45, d.z); o.rotation.x = Math.PI / 2;
      S.root.add(o);
      S.halos.push({ id: r.id, mesh: o, mat: m });
    });
  }
  function updateHalos() {
    var active = new S.T.Color(0x2fe08a), busy = new S.T.Color(0xffb347), hot = new S.T.Color(0xff5a5a), idle = new S.T.Color(0x6b7280);
    var tmp = new S.T.Color();
    S.halos.forEach(function (h) {
      var a = deptActivity(h.id);
      if (a == null) { h.mat.color.copy(idle); h.target = 0.15; return; }
      if (a < 0.2) tmp.copy(idle); else if (a < 0.55) tmp.copy(active); else if (a < 0.8) tmp.copy(busy); else tmp.copy(hot);
      h.mat.color.copy(tmp); h.target = a;
    });
  }

  /* --- 5. workload bars above busy departments --- */
  function buildWorkloadBars() {
    var T = S.T, bg = geo(new T.BoxGeometry(0.22, 1, 0.22));
    S.rooms.forEach(function (r) {
      var d = doorPos(r);
      var m = mat(0x4a7dff, { emissive: 0x16306e, transparent: true, opacity: 0.9 });
      var o = mesh(bg, m, d.x + 0.45, 2.9, d.z, S.root); o.scale.y = 0.01;
      S.bars.push({ id: r.id, mesh: o, mat: m, cur: 0.01, target: 0.01 });
    });
  }
  function updateBars() {
    var warm = new S.T.Color(0xff7a59), cool = new S.T.Color(0x4a7dff), tmp = new S.T.Color();
    S.bars.forEach(function (b) {
      var a = deptActivity(b.id);
      b.target = a == null ? 0.02 : clamp(0.05 + a * 1.9, 0.05, 2);
      tmp.copy(cool).lerp(warm, a == null ? 0 : a); b.mat.color.copy(tmp);
    });
  }

  /* --- 2. leaderboard podium (near staff / hr) --- */
  function buildPodium() {
    var T = S.T, r = roomFirst("staff", "hr", "executive");
    if (!r) return;
    var f = corridorFront(r), bx = f.x, bz = f.z - f.side * 0.3;
    var g = new T.Group(); g.position.set(bx, 0, bz); g.rotation.y = f.side > 0 ? Math.PI : 0; S.root.add(g);
    var heights = [0.9, 1.25, 0.65], order = [1, 0, 2], colors = [0xc9a24a, 0xdfe3e8, 0xcd7f32];
    var base = geo(new T.BoxGeometry(0.6, 1, 0.6));
    S.podium = { g: g, plates: [] };
    for (var i = 0; i < 3; i++) {
      var slot = order[i], hgt = heights[slot];
      var m = mat(colors[slot], { metalness: 0.5, roughness: 0.35 });
      var blk = mesh(base, m, (i - 1) * 0.72, hgt / 2, 0, g); blk.scale.y = hgt;
      var pl = panel(0.66, 0.42, 320, 200, function (c, w, h) { c.clearRect(0, 0, w, h); });
      if (pl) { pl.position.set((i - 1) * 0.72, hgt + 0.3, 0.02); g.add(pl); S.podium.plates.push({ slot: slot, pl: pl }); }
    }
    var title = panel(2.4, 0.42, 512, 96, function (c, w, h) {
      c.fillStyle = "rgba(15,12,30,.0)"; c.fillRect(0, 0, w, h);
      c.fillStyle = "#f3cf6b"; c.font = "bold 46px system-ui,sans-serif"; c.textAlign = "center"; c.direction = "rtl";
      c.fillText("🏅 أفضل الموظفين", w / 2, 62);
    });
    if (title) { title.position.set(0, 2.05, 0); g.add(title); }
  }
  function drawPodium() {
    if (!S.podium) return;
    var lb = leaderboard(), medals = ["🥇", "🥈", "🥉"];
    S.podium.plates.forEach(function (p) {
      var it = lb[p.slot];
      p.pl.__redraw(function (c, w, h) {
        c.clearRect(0, 0, w, h);
        c.fillStyle = "rgba(10,8,22,.82)"; roundRect(c, 6, 6, w - 12, h - 12, 18); c.fill();
        c.textAlign = "center"; c.direction = "rtl";
        c.fillStyle = "#fff"; c.font = "48px system-ui,sans-serif"; c.fillText(medals[p.slot], w / 2, 60);
        if (it) {
          c.fillStyle = "#ffe9a8"; c.font = "bold 30px system-ui,sans-serif";
          var nm = String(it.name); if (nm.length > 16) nm = nm.slice(0, 15) + "…";
          c.fillText(nm, w / 2, 110);
          c.fillStyle = "#8ef0b0"; c.font = "28px system-ui,sans-serif";
          c.fillText(fmt(it.v) + (it.unit ? " " + it.unit : ""), w / 2, 155);
        } else { c.fillStyle = "rgba(255,255,255,.5)"; c.font = "26px system-ui,sans-serif"; c.fillText("—", w / 2, 120); }
      });
    });
  }

  /* --- 3. attendance / presence board (reception) --- */
  function buildAttendanceBoard() {
    var rc = S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    var pl = panel(2.2, 1.3, 512, 300, function (c, w, h) { c.clearRect(0, 0, w, h); });
    if (!pl) return;
    pl.position.set(rc.x0 + 0.12, 1.55, (rc.z0 + rc.z1) / 2 - 3.2); pl.rotation.y = Math.PI / 2;
    S.root.add(pl); S.boards.push({ kind: "attendance", pl: pl });
  }
  function drawAttendance() {
    var b = findBoard("attendance"); if (!b) return;
    var p = totalPresence();
    b.pl.__redraw(function (c, w, h) {
      var gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#132a3a"); gr.addColorStop(1, "#0a1520");
      c.fillStyle = gr; roundRect(c, 4, 4, w - 8, h - 8, 22); c.fill();
      c.textAlign = "center"; c.direction = "rtl";
      c.fillStyle = "#9fe6ff"; c.font = "bold 36px system-ui,sans-serif"; c.fillText("👥 الحضور الآن", w / 2, 58);
      if (p) {
        c.fillStyle = "#fff"; c.font = "bold 92px system-ui,sans-serif";
        c.fillText(fmt(p.active) + " / " + fmt(p.total), w / 2, 170);
        var pct = p.total > 0 ? p.active / p.total : 0;
        c.fillStyle = "rgba(255,255,255,.12)"; roundRect(c, 70, 205, w - 140, 36, 18); c.fill();
        c.fillStyle = pct > 0.6 ? "#2fe08a" : pct > 0.3 ? "#ffb347" : "#ff5a5a";
        roundRect(c, 70, 205, Math.max(36, (w - 140) * pct), 36, 18); c.fill();
        c.fillStyle = "rgba(255,255,255,.55)"; c.font = "24px system-ui,sans-serif";
        c.fillText(Math.round(pct * 100) + "% نشِط", w / 2, 280);
      } else {
        c.fillStyle = "rgba(255,255,255,.6)"; c.font = "30px system-ui,sans-serif"; c.fillText("لا تتوفر بيانات حضور", w / 2, 160);
      }
    });
  }

  /* --- 4. "who is handling what" board (service / crm) --- */
  function buildHandlingBoard() {
    var r = roomFirst("service", "crm", "sales");
    if (!r) { r = S.rooms[0]; if (!r) return; }
    var f = corridorFront(r);
    var pl = panel(2.0, 1.5, 512, 384, function (c, w, h) { c.clearRect(0, 0, w, h); });
    if (!pl) return;
    pl.position.set(f.x - 0.6, 2.0, f.z); pl.rotation.y = f.side > 0 ? Math.PI : 0;
    S.root.add(pl); S.boards.push({ kind: "handling", pl: pl });
  }
  function drawHandling() {
    var b = findBoard("handling"); if (!b) return;
    var rows = handling();
    b.pl.__redraw(function (c, w, h) {
      c.fillStyle = "rgba(14,10,26,.9)"; roundRect(c, 4, 4, w - 8, h - 8, 22); c.fill();
      c.textAlign = "right"; c.direction = "rtl";
      c.fillStyle = "#c7b4ff"; c.font = "bold 34px system-ui,sans-serif"; c.fillText("🧰 مين شغّال على شو", w - 26, 54);
      c.strokeStyle = "rgba(255,255,255,.12)"; c.beginPath(); c.moveTo(20, 72); c.lineTo(w - 20, 72); c.stroke();
      if (!rows.length) { c.fillStyle = "rgba(255,255,255,.5)"; c.font = "26px system-ui,sans-serif"; c.textAlign = "center"; c.fillText("ما في مهام نشطة حالياً", w / 2, 210); return; }
      rows.forEach(function (row, i) {
        var y = 120 + i * 54;
        c.fillStyle = "#8ef0b0"; c.font = "bold 26px system-ui,sans-serif";
        var who = row.who; if (who.length > 14) who = who.slice(0, 13) + "…"; c.fillText(who, w - 26, y);
        c.fillStyle = "rgba(255,255,255,.8)"; c.font = "24px system-ui,sans-serif";
        var what = "◂ " + row.what; if (what.length > 22) what = what.slice(0, 21) + "…"; c.fillText(what, w - 210, y);
      });
    });
  }

  /* --- 6. org-chart hologram (near executive) --- */
  function buildOrgChart() {
    var T = S.T, r = roomFirst("executive", "meeting", "operations");
    if (!r) return;
    var f = corridorFront(r), g = new T.Group();
    g.position.set(f.x, 2.0, f.z - f.side * 0.1); S.root.add(g);
    var holoM = new T.MeshBasicMaterial({ color: 0x45d6ff, transparent: true, opacity: 0.55 }); S.disp.push(holoM);
    var lineM = new T.LineBasicMaterial({ color: 0x45d6ff, transparent: true, opacity: 0.4 }); S.disp.push(lineM);
    var nodeG = geo(new T.OctahedronGeometry(0.11, 0));
    var kids = S.rooms.filter(function (x) { return x.id !== "executive"; });
    var n = Math.min(S.low ? 4 : 7, kids.length);
    var top = mesh(nodeG, holoM, 0, 0.9, 0, g); top.scale.setScalar(1.5);
    var positions = [[0, 0.9, 0]];
    var pts = [];
    for (var i = 0; i < n; i++) {
      var fx = (n === 1) ? 0 : (i / (n - 1) - 0.5) * 1.8;
      var cx = fx, cy = 0.1 + (i % 2) * 0.12;
      mesh(nodeG, holoM, cx, cy, 0, g);
      pts.push(0, 0.9, 0, cx, cy, 0);
      // tiny label
      var lbl = sprite(192, 48, 0.5, 0.12, function (dept) {
        return function (c, w, h) {
          c.clearRect(0, 0, w, h); c.fillStyle = "rgba(10,20,30,.7)"; roundRect(c, 2, 2, w - 4, h - 4, 10); c.fill();
          c.fillStyle = "#bfefff"; c.font = "bold 24px system-ui,sans-serif"; c.textAlign = "center"; c.direction = "rtl";
          var t = String(dept); if (t.length > 10) t = t.slice(0, 9) + "…"; c.fillText(t, w / 2, 33);
        };
      }(kids[i].name || kids[i].id));
      if (lbl) { lbl.position.set(cx, cy - 0.22, 0); g.add(lbl); }
    }
    var lg = geo(new T.BufferGeometry()); lg.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
    var lines = new T.LineSegments(lg, lineM); g.add(lines);
    var title = sprite(384, 72, 1.1, 0.2, function (c, w, h) {
      c.clearRect(0, 0, w, h); c.fillStyle = "#45d6ff"; c.font = "bold 34px system-ui,sans-serif"; c.textAlign = "center"; c.direction = "rtl";
      c.fillText("🧭 الهيكل التنظيمي", w / 2, 48);
    });
    if (title) { title.position.set(0, 1.35, 0); g.add(title); }
    S.org = { g: g, holoM: holoM, lineM: lineM };
  }

  /* --- 7. employee-of-the-day spotlight (reception) --- */
  function buildSpotlight() {
    var T = S.T, rc = S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    var g = new T.Group(); g.position.set((rc.x0 + rc.x1) / 2 + 2, 0, (rc.z0 + rc.z1) / 2 + 2.5); S.root.add(g);
    var ped = mat(0x2a2440, { metalness: 0.3, roughness: 0.5 });
    mesh(geo(new T.CylinderGeometry(0.5, 0.6, 0.3, S.low ? 10 : 24)), ped, 0, 0.15, 0, g);
    // light cone (visual, additive)
    var coneM = new T.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.12, side: T.DoubleSide, depthWrite: false }); S.disp.push(coneM);
    var cone = mesh(geo(new T.ConeGeometry(0.9, 2.2, S.low ? 10 : 20, 1, true)), coneM, 0, 1.45, 0, g);
    var bust = mat(0xf3cf6b, { emissive: 0x5a4410, metalness: 0.4, roughness: 0.4 });
    var head = mesh(geo(new T.SphereGeometry(0.22, S.low ? 10 : 18, S.low ? 8 : 14)), bust, 0, 0.72, 0, g);
    var pl = panel(1.4, 0.6, 420, 180, function (c, w, h) { c.clearRect(0, 0, w, h); });
    if (pl) { pl.position.set(0, 1.35, 0); g.add(pl); S.spotlight = { g: g, pl: pl, head: head, cone: cone }; }
    else S.spotlight = { g: g, head: head, cone: cone };
  }
  function drawSpotlight() {
    if (!S.spotlight || !S.spotlight.pl) return;
    var e = employeeOfDay();
    S.spotlight.pl.__redraw(function (c, w, h) {
      c.clearRect(0, 0, w, h); c.fillStyle = "rgba(20,14,40,.85)"; roundRect(c, 4, 4, w - 8, h - 8, 16); c.fill();
      c.textAlign = "center"; c.direction = "rtl";
      c.fillStyle = "#ffdf7a"; c.font = "bold 28px system-ui,sans-serif"; c.fillText("⭐ موظف اليوم", w / 2, 48);
      c.fillStyle = "#fff"; c.font = "bold 34px system-ui,sans-serif";
      var nm = e ? String(e.name) : "—"; if (nm.length > 16) nm = nm.slice(0, 15) + "…"; c.fillText(nm, w / 2, 96);
      if (e && e.sub) { c.fillStyle = "rgba(255,255,255,.65)"; c.font = "24px system-ui,sans-serif"; c.fillText(String(e.sub), w / 2, 138); }
    });
  }

  /* --- 8. hiring / open-roles board (hr) --- */
  function buildHiringBoard() {
    var r = roomFirst("hr", "staff", "executive");
    if (!r) return;
    var f = corridorFront(r);
    var pl = panel(1.9, 1.4, 512, 380, function (c, w, h) { c.clearRect(0, 0, w, h); });
    if (!pl) return;
    pl.position.set(f.x + 0.6, 2.0, f.z); pl.rotation.y = f.side > 0 ? Math.PI : 0;
    S.root.add(pl); S.boards.push({ kind: "hiring", pl: pl });
    drawHiring();
  }
  function hiringRoles() {
    // from registry open-roles if present, else themed defaults
    var reg = S.registry;
    var roles = null;
    try {
      if (reg) {
        if (Array.isArray(reg.open_roles)) roles = reg.open_roles;
        else if (Array.isArray(reg.openings)) roles = reg.openings;
        else if (reg.hiring && Array.isArray(reg.hiring)) roles = reg.hiring;
      }
    } catch (e) {}
    if (roles && roles.length) return roles.map(function (x) { return typeof x === "string" ? x : (x.title || x.role || x.name || "وظيفة"); }).slice(0, 5);
    return ["أخصائي مبيعات", "خدمة عملاء", "مسوّق رقمي", "مطوّر", "محاسب"];
  }
  function drawHiring() {
    var b = findBoard("hiring"); if (!b) return;
    var roles = hiringRoles();
    b.pl.__redraw(function (c, w, h) {
      var gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#1d3326"); gr.addColorStop(1, "#0b1810");
      c.fillStyle = gr; roundRect(c, 4, 4, w - 8, h - 8, 22); c.fill();
      c.textAlign = "right"; c.direction = "rtl";
      c.fillStyle = "#9cf0b8"; c.font = "bold 34px system-ui,sans-serif"; c.fillText("📋 وظائف شاغرة", w - 26, 54);
      c.strokeStyle = "rgba(255,255,255,.12)"; c.beginPath(); c.moveTo(20, 72); c.lineTo(w - 20, 72); c.stroke();
      roles.forEach(function (role, i) {
        var y = 120 + i * 52;
        c.fillStyle = "#2fe08a"; c.font = "26px system-ui,sans-serif"; c.fillText("•", w - 30, y);
        c.fillStyle = "#fff"; c.font = "26px system-ui,sans-serif";
        var t = String(role); if (t.length > 20) t = t.slice(0, 19) + "…"; c.fillText(t, w - 56, y);
      });
      c.fillStyle = "rgba(255,255,255,.4)"; c.font = "20px system-ui,sans-serif"; c.textAlign = "center";
      c.fillText("قدّم عبر الموارد البشرية", w / 2, h - 22);
    });
  }

  /* --- 9. company morale / mood meter --- */
  function buildMoraleMeter() {
    var T = S.T, rc = S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    var pl = panel(1.6, 1.0, 420, 260, function (c, w, h) { c.clearRect(0, 0, w, h); });
    if (!pl) return;
    pl.position.set(rc.x0 + 0.12, 1.55, (rc.z0 + rc.z1) / 2 + 1.0); pl.rotation.y = Math.PI / 2;
    S.root.add(pl); S.morale = { pl: pl, cur: 0.6 };
    drawMorale(0.6);
  }
  function drawMorale(v) {
    if (!S.morale) return;
    S.morale.pl.__redraw(function (c, w, h) {
      c.fillStyle = "rgba(16,12,28,.9)"; roundRect(c, 4, 4, w - 8, h - 8, 20); c.fill();
      c.textAlign = "center"; c.direction = "rtl";
      c.fillStyle = "#ffd27a"; c.font = "bold 30px system-ui,sans-serif"; c.fillText("😊 مزاج الشركة", w / 2, 46);
      var cx = w / 2, cy = 190, rad = 110;
      c.lineWidth = 22; c.lineCap = "round";
      c.strokeStyle = "rgba(255,255,255,.12)"; c.beginPath(); c.arc(cx, cy, rad, Math.PI, 2 * Math.PI); c.stroke();
      var col = v > 0.66 ? "#2fe08a" : v > 0.4 ? "#ffb347" : "#ff5a5a";
      c.strokeStyle = col; c.beginPath(); c.arc(cx, cy, rad, Math.PI, Math.PI + Math.PI * clamp(v, 0, 1)); c.stroke();
      var face = v > 0.66 ? "😄" : v > 0.4 ? "🙂" : "😟";
      c.font = "60px system-ui,sans-serif"; c.fillStyle = "#fff"; c.fillText(face, cx, cy - 8);
      c.fillStyle = col; c.font = "bold 34px system-ui,sans-serif"; c.fillText(Math.round(v * 100) + "%", cx, cy + 46);
    });
  }

  /* --- 10. name/role floating tags over departments --- */
  function buildTags() {
    var tags = roleTags();
    tags.forEach(function (t) {
      var r = roomById(t.id); if (!r) return;
      var d = doorPos(r);
      var sp = sprite(256, 96, 1.1, 0.42, function (c, w, h) {
        c.clearRect(0, 0, w, h);
        c.fillStyle = "rgba(10,8,22,.82)"; roundRect(c, 4, 4, w - 8, h - 8, 18); c.fill();
        c.strokeStyle = "rgba(243,207,107,.5)"; c.lineWidth = 3; roundRect(c, 4, 4, w - 8, h - 8, 18); c.stroke();
        c.textAlign = "center"; c.direction = "rtl";
        c.fillStyle = "#fff"; c.font = "bold 34px system-ui,sans-serif";
        var nm = String(t.name); if (nm.length > 14) nm = nm.slice(0, 13) + "…"; c.fillText(nm, w / 2, 44);
        c.fillStyle = "rgba(255,255,255,.6)"; c.font = "24px system-ui,sans-serif"; c.fillText((t.role ? t.role + " " : "") + "القسم", w / 2, 80);
      });
      if (sp) { sp.position.set(d.x, 3.25, d.z); S.tagRoot.add(sp); S.tags.push(sp); }
    });
  }

  /* --- world kiosk (ctx.interact) --- */
  function buildKiosk() {
    var T = S.T, rc = S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    var g = new T.Group(); g.position.set((rc.x0 + rc.x1) / 2 - 1.5, 0, (rc.z0 + rc.z1) / 2 + 3.5); S.root.add(g);
    var stand = mat(0x222838, { metalness: 0.4, roughness: 0.5 });
    mesh(geo(new T.CylinderGeometry(0.12, 0.16, 1.0, S.low ? 8 : 14)), stand, 0, 0.5, 0, g);
    var screenM = mat(0x0d7cff, { emissive: 0x0a3a8a, roughness: 0.4 });
    var screen = mesh(geo(new T.BoxGeometry(0.62, 0.42, 0.06)), screenM, 0, 1.15, 0, g);
    screen.rotation.x = -0.3;
    var face = panel(0.58, 0.38, 256, 170, function (c, w, h) {
      c.fillStyle = "#0a1730"; c.fillRect(0, 0, w, h);
      c.textAlign = "center"; c.direction = "rtl"; c.fillStyle = "#9fe6ff";
      c.font = "40px system-ui,sans-serif"; c.fillText("👥", w / 2, 70);
      c.font = "bold 22px system-ui,sans-serif"; c.fillText("طبقة الفريق", w / 2, 115);
      c.fillStyle = "rgba(255,255,255,.5)"; c.font = "18px system-ui,sans-serif"; c.fillText("اضغط E للتبديل", w / 2, 148);
    });
    if (face) { face.position.set(0, 1.15, 0.035); face.rotation.x = -0.3; g.add(face); }
    try {
      if (S.ctx.interact) S.ctx.interact(screen, function () { toggleLayer(); }, "عرض/إخفاء طبقة الفريق");
    } catch (e) {}
    S.kiosk = g;
  }

  /* ---------- HUD ---------- */
  function buildHud() {
    var bar = document.getElementById("topbar");
    if (bar && !document.getElementById("peopleLayerBtn")) {
      var b = document.createElement("button");
      b.id = "peopleLayerBtn"; b.textContent = "👥"; b.title = "طبقة الفريق والموارد البشرية";
      b.onclick = function (e) { e.stopPropagation(); toggleLayer(); };
      bar.appendChild(b); S.ui.push(b); S.layerBtn = b;
    }
    if (bar && !document.getElementById("peopleTagBtn")) {
      var tb = document.createElement("button");
      tb.id = "peopleTagBtn"; tb.textContent = "🏷️"; tb.title = "أسماء/أدوار الأقسام";
      tb.onclick = function (e) { e.stopPropagation(); toggleTags(); };
      bar.appendChild(tb); S.ui.push(tb); S.tagBtn = tb;
    }
  }
  function toggleLayer() {
    if (!S) return;
    S.layerOn = !S.layerOn;
    // keep kiosk visible so it can be toggled back; hide everything else
    S.root.traverse(function (o) {});
    S.root.visible = true;
    S.halos.forEach(function (h) { h.mesh.visible = S.layerOn; });
    S.bars.forEach(function (b) { b.mesh.visible = S.layerOn; });
    S.boards.forEach(function (b) { b.pl.visible = S.layerOn; });
    if (S.podium) S.podium.g.visible = S.layerOn;
    if (S.org) S.org.g.visible = S.layerOn;
    if (S.spotlight) S.spotlight.g.visible = S.layerOn;
    if (S.morale) S.morale.pl.visible = S.layerOn;
    S.tagRoot.visible = S.layerOn && S.tagsOn;
    if (S.layerBtn) S.layerBtn.style.opacity = S.layerOn ? "1" : "0.45";
    try { S.ctx.toast && S.ctx.toast(S.layerOn ? "👥 ظهرت طبقة الفريق" : "👥 انخفت طبقة الفريق"); } catch (e) {}
  }
  function toggleTags() {
    if (!S) return;
    S.tagsOn = !S.tagsOn;
    S.tagRoot.visible = S.tagsOn && S.layerOn;
    if (S.tagBtn) S.tagBtn.style.opacity = S.tagsOn ? "1" : "0.45";
    try { S.ctx.toast && S.ctx.toast(S.tagsOn ? "🏷️ ظهرت أسماء الأقسام" : "🏷️ انخفت أسماء الأقسام"); } catch (e) {}
  }

  function findBoard(kind) { for (var i = 0; i < S.boards.length; i++) if (S.boards[i].kind === kind) return S.boards[i]; return null; }

  /* ---------- data ---------- */
  function fetchAll() { fetchFeed(); fetchStatus(); fetchRegistry(); }
  function fetchFeed() {
    if (!window.fetch) return;
    var sh = window.__hqFeed;
    if (sh && sh.data && Date.now() - (sh.at || 0) < 9000) { applyFeed(sh.data); return; }
    fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
  }
  function fetchStatus() {
    if (!window.fetch) return;
    fetch(STATUS_URL, { credentials: "same-origin" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
      if (!S || !j) return;
      var emp = Array.isArray(j) ? j : (j.employees || j.staff || j.people || null);
      if (Array.isArray(emp)) { S.status = emp; refreshData(); }
    }).catch(function () {});
  }
  function fetchRegistry() {
    if (!window.fetch) return;
    fetch(REGISTRY_URL, { credentials: "same-origin" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
      if (!S || !j) return; S.registry = j; try { drawHiring(); } catch (e) {}
    }).catch(function () {});
  }
  function applyFeed(j) {
    if (!S || !j || typeof j !== "object") return;
    S.feed = j; recomputeMax(); refreshData();
  }
  function refreshData() {
    try { updateHalos(); } catch (e) {}
    try { updateBars(); } catch (e) {}
    try { drawPodium(); } catch (e) {}
    try { drawAttendance(); } catch (e) {}
    try { drawHandling(); } catch (e) {}
    try { drawSpotlight(); } catch (e) {}
    try { if (S.morale) S.morale.target = moraleVal(); } catch (e) {}
  }

  /* ---------- tick ---------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    if (!S.layerOn) return;
    // animate halos (gentle pulse scaled by activity)
    if (!S.low) {
      for (var i = 0; i < S.halos.length; i++) {
        var h = S.halos[i], a = h.target || 0.15;
        var s = 1 + Math.sin(S.t * (1 + a * 3) + i) * 0.06 * a;
        h.mesh.scale.set(s, s, 1); h.mesh.rotation.z += dt * (0.2 + a * 0.6);
      }
    }
    // workload bars easing
    for (var b = 0; b < S.bars.length; b++) {
      var bar = S.bars[b];
      if (Math.abs(bar.target - bar.cur) > 0.002) {
        bar.cur += (bar.target - bar.cur) * Math.min(1, dt * 2.5);
        bar.mesh.scale.y = bar.cur; bar.mesh.position.y = 2.6 + bar.cur / 2;
      }
    }
    // org hologram float
    if (S.org && !S.low) { S.org.g.position.y = 2.0 + Math.sin(S.t * 0.8) * 0.05; S.org.holoM.opacity = 0.45 + Math.sin(S.t * 2) * 0.12; }
    // spotlight bob
    if (S.spotlight && !S.low && S.spotlight.head) { S.spotlight.head.position.y = 0.72 + Math.sin(S.t * 1.2) * 0.03; S.spotlight.g.rotation.y += dt * 0.3; }
    // morale needle ease
    if (S.morale && S.morale.target != null && Math.abs(S.morale.target - S.morale.cur) > 0.004) {
      S.morale.cur += (S.morale.target - S.morale.cur) * Math.min(1, dt * 1.5); drawMorale(S.morale.cur);
    }
  };

  /* ---------- dispose ---------- */
  M.dispose = function () {
    if (!S) return;
    try { clearInterval(S.timer); } catch (e) {}
    try { if (S.onFeed) removeEventListener("hq-feed", S.onFeed); } catch (e) {}
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { try { el.remove(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqPeople = {
    layer: function () { S && toggleLayer(); },
    tags: function () { S && toggleTags(); },
    state: function () { return S ? { layer: S.layerOn, tags: S.tagsOn, feed: !!S.feed, status: S.status.length, rooms: S.rooms.length } : null; }
  };
})();
