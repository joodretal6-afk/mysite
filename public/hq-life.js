/* hq-life.js — "Life & delight" module for the 3D HQ (classic script).
 *
 * Registers: window.__hqMods.push({ name:"life", init(ctx), tick(dt, t), dispose() })
 *   ctx = window.__hqSalesCtx (uses: THREE, scene, camera, controls, canvasTex, toast, esc, reception, EYE, H)
 *   also reads window.__hq: settings().quality, roomsInfo(), renderer, ready.
 * Server data (optional, defensive): GET /admin/f-api/hq/magic/feed ->
 *   { kpi:{<deptId>:{label,value,unit,trend}}, fame:{page,customer,ad}|{items:[{title,value}]}, today, health, events }
 * Features: office cat (wander/nap, sits near busiest dept by kpi value), corridor plants that
 *   get greener with kpi trend, wall of fame near reception, 📸 photo mode (hides UI, orbit, PNG),
 *   🎬 guided tour (camera glides room to room with Arabic captions), 🔊 ambient office sound.
 * Low quality: no cat animation detail, 4 plants, no ambient sound default, tour still works.
 */
(function () {
  "use strict";
  var FEED_URL = "/admin/f-api/hq/magic/feed";
  var M = { name: "life" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings().quality) || "low"; } catch (e) { return "low"; } }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(v) { var n = Number(v); return isFinite(n) ? n.toLocaleString("ar-JO") : String(v == null ? "—" : v); }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = q() === "low";
    S = { ctx: ctx, T: T, low: low, root: new T.Group(), disp: [], feed: null, timer: 0, t: 0,
      tmpV: new T.Vector3(), tmpV2: new T.Vector3(), rooms: [], ui: [] };
    S.root.name = "hq-life";
    ctx.scene.add(S.root);
    try { S.rooms = (window.__hq.roomsInfo() || []).filter(function (r) { return r && r.id !== "corridor" && r.id !== "reception" && !/^lounge/.test(r.id); }); } catch (e) { S.rooms = []; }
    buildCat(); buildPlants(); buildFame(); buildHud();
    S.onFeed = function (e) { if (S && e.detail) applyFeed(e.detail); }; addEventListener("hq-feed", S.onFeed);   // 🔗 الفيد المشترك من hq-magic
    fetchFeed();
    S.timer = setInterval(function () { if (!window.__hqFeed || Date.now() - window.__hqFeed.at > 60000) fetchFeed(); }, 60000);   // احتياط لو magic مش شغّال
    try { var r = window.__hq.renderer; if (r) r.shadowMap.needsUpdate = true; } catch (e) {}
  };

  function mat(c, o) { var m = new S.T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.8 }, o || {})); S.disp.push(m); return m; }
  function geo(g) { S.disp.push(g); return g; }
  function mesh(g, m, x, y, z, parent) { var o = new S.T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = false; (parent || S.root).add(o); return o; }

  /* ---------------- cat ---------------- */
  function buildCat() {
    var T = S.T, fur = mat(0xd9893b), dark = mat(0x3a2a1c), pink = mat(0xf2a0a8);
    var g = new T.Group(), sph = geo(new T.SphereGeometry(1, S.low ? 8 : 14, S.low ? 6 : 10));
    var body = mesh(sph, fur, 0, 0.2, 0, g); body.scale.set(0.16, 0.13, 0.28);
    var head = new T.Group(); head.position.set(0, 0.34, 0.26); g.add(head);
    var hm = mesh(sph, fur, 0, 0, 0, head); hm.scale.set(0.12, 0.11, 0.11);
    var ear = geo(new T.ConeGeometry(0.045, 0.09, 4));
    mesh(ear, fur, -0.07, 0.1, 0, head); mesh(ear, fur, 0.07, 0.1, 0, head);
    var eye = geo(new T.SphereGeometry(0.018, 6, 4));
    S.eyes = [mesh(eye, dark, -0.045, 0.02, 0.1, head), mesh(eye, dark, 0.045, 0.02, 0.1, head)];
    mesh(eye, pink, 0, -0.02, 0.11, head);
    var leg = geo(new T.CylinderGeometry(0.03, 0.03, 0.16, 6)), legs = [];
    [[-0.08, 0.15], [0.08, 0.15], [-0.08, -0.15], [0.08, -0.15]].forEach(function (p) { legs.push(mesh(leg, fur, p[0], 0.08, p[1], g)); });
    var tail = new T.Group(); tail.position.set(0, 0.28, -0.26); g.add(tail);
    var tm = mesh(geo(new T.CylinderGeometry(0.02, 0.03, 0.32, 6)), fur, 0, 0.14, -0.04, tail); tm.rotation.x = -0.3;
    // nap "z" sprite
    var zt = S.ctx.canvasTex ? S.ctx.canvasTex(64, 64, function (c) { c.fillStyle = "#fff"; c.font = "bold 44px sans-serif"; c.fillText("z", 18, 48); }) : null;
    if (zt) { S.disp.push(zt); var sm = new T.SpriteMaterial({ map: zt, transparent: true, depthWrite: false }); S.disp.push(sm); S.zz = new T.Sprite(sm); S.zz.scale.set(0.18, 0.18, 1); S.zz.visible = false; S.root.add(S.zz); }
    var r = S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    g.position.set((r.x0 + r.x1) / 2, 0, 0);
    S.root.add(g);
    S.cat = { g: g, head: head, legs: legs, tail: tail, body: body, mode: "walk", modeT: 4, target: new T.Vector3(g.position.x + 3, 0, 1), phase: 0 };
  }
  function busiestRoom() {
    var k = S.feed && S.feed.kpi, best = null, bv = -Infinity;
    if (!k) return null;
    S.rooms.forEach(function (r) { var e = k[r.id]; if (e && num(e.value) > bv) { bv = num(e.value); best = r; } });
    return best;
  }
  function pickTarget() {
    var c = S.cat, r = Math.random() < 0.6 ? busiestRoom() : null;
    if (r) { c.target.set(r.x0 + 1 + Math.random() * Math.max(0.5, r.x1 - r.x0 - 2), 0, (r.z0 + r.z1) / 2 + (r.z0 > 0 ? -1 : 1) * (Math.random() * 3)); }
    else if (S.rooms.length && Math.random() < 0.5) { var rr = S.rooms[(Math.random() * S.rooms.length) | 0]; c.target.set((rr.x0 + rr.x1) / 2, 0, rr.z0 > 0 ? 2 : -2); }
    else { var rc = S.ctx.reception || { x0: -26, x1: -12 }; c.target.set(rc.x0 + 2 + Math.random() * (rc.x1 - rc.x0 - 4), 0, (Math.random() - 0.5) * 10); }
  }
  function tickCat(dt) {
    var c = S.cat; if (!c) return;
    var g = c.g; c.modeT -= dt;
    if (c.mode === "walk") {
      var dx = c.target.x - g.position.x, dz = c.target.z - g.position.z, d = Math.hypot(dx, dz);
      if (d < 0.2 || c.modeT < -30) { c.mode = Math.random() < 0.5 ? "nap" : "sit"; c.modeT = c.mode === "nap" ? 12 + Math.random() * 15 : 5 + Math.random() * 5; }
      else {
        var sp = 0.7 * dt; g.position.x += dx / d * sp; g.position.z += dz / d * sp;
        var ry = Math.atan2(dx, dz), a = ry - g.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a)); g.rotation.y += a * Math.min(1, dt * 5);
        c.phase += dt * 10;
        if (!S.low) for (var i = 0; i < 4; i++) c.legs[i].rotation.x = Math.sin(c.phase + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI / 2 : 0)) * 0.5;
        c.body.position.y = 0.2; c.body.scale.y = 0.13; c.head.position.y = 0.34;
      }
    } else {
      if (c.modeT <= 0) { c.mode = "walk"; c.modeT = 0; pickTarget(); }
      var nap = c.mode === "nap";
      c.body.position.y = nap ? 0.1 : 0.17; c.head.position.y = nap ? 0.14 + Math.sin(S.t * 1.5) * 0.01 : 0.34;
      c.body.scale.y = nap ? 0.1 + Math.sin(S.t * 1.5) * 0.008 : 0.13;
      for (var j = 0; j < 4; j++) c.legs[j].rotation.x = nap ? 1.4 : 0;
    }
    c.tail.rotation.z = Math.sin(S.t * (c.mode === "nap" ? 0.8 : 3)) * 0.5;
    S.eyes[0].scale.y = S.eyes[1].scale.y = c.mode === "nap" ? 0.15 : 1;
    if (S.zz) {
      S.zz.visible = c.mode === "nap";
      if (S.zz.visible) { var f = (S.t * 0.5) % 1; S.zz.position.set(g.position.x, 0.45 + f * 0.5, g.position.z); S.zz.material.opacity = 1 - f; }
    }
  }

  /* ---------------- plants ---------------- */
  function buildPlants() {
    var T = S.T, n = S.low ? 4 : Math.min(14, Math.max(6, S.rooms.length));
    var pot = mat(0x8a5a3c), potG = geo(new T.CylinderGeometry(0.22, 0.17, 0.4, 10));
    var leafG = geo(new T.IcosahedronGeometry(0.35, 0));
    S.plants = [];
    var rooms = S.rooms.slice(0, n);
    if (!rooms.length) rooms = [{ id: "_", x0: -24, x1: -22, z0: 3, z1: 5 }];
    rooms.forEach(function (r, i) {
      var x = r.x1 - 0.6, z = r.z0 > 0 ? 2.5 : -2.5; // corridor edge near room
      var lm = mat(0x6b8a3a, { flatShading: true });
      mesh(potG, pot, x, 0.2, z);
      var leaves = new T.Group(); leaves.position.set(x, 0.55, z); S.root.add(leaves);
      for (var k = 0; k < (S.low ? 2 : 4); k++) { var l = mesh(leafG, lm, (k % 2 - 0.5) * 0.18, k * 0.18, ((k >> 1) - 0.5) * 0.16, leaves); l.scale.setScalar(0.8 - k * 0.12); }
      S.plants.push({ id: r.id, leaves: leaves, mat: lm, growth: 0.5, cur: 0.5, seed: i });
    });
  }
  function updatePlantsTarget() {
    var k = (S.feed && S.feed.kpi) || {};
    S.plants.forEach(function (p) { var e = k[p.id]; var tr = e ? num(e.trend) : 0; p.growth = Math.max(0, Math.min(1, 0.5 + tr / 40)); });
  }
  var cA, cB;
  function tickPlants(dt) {
    if (!S.plants) return;
    if (!cA) { cA = new S.T.Color(0x9a8a3a); cB = new S.T.Color(0x2fbf4f); }
    for (var i = 0; i < S.plants.length; i++) {
      var p = S.plants[i];
      if (Math.abs(p.growth - p.cur) > 0.001) {   // ⚡ بس لما في تغيير فعلي
        p.cur += (p.growth - p.cur) * Math.min(1, dt * 0.5);
        p.mat.color.copy(cA).lerp(cB, p.cur);
        var s = 0.75 + p.cur * 0.55; p.leaves.scale.set(s, s, s);
      }
      if (!S.low) p.leaves.rotation.z = Math.sin(S.t * 0.8 + p.seed) * 0.04;
    }
  }

  /* ---------------- wall of fame ---------------- */
  function buildFame() {
    var T = S.T, r = S.ctx.reception || { x0: -26, x1: -12, z0: -15, z1: 15 };
    S.fame = [];
    var frameM = mat(0xc9a24a, { metalness: 0.7, roughness: 0.3 }), fg = geo(new T.BoxGeometry(1.5, 1.1, 0.06)), pg = geo(new T.PlaneGeometry(1.36, 0.96));
    var x = r.x0 + 0.25;
    for (var i = 0; i < 3; i++) {
      var z = -2.2 + i * 2.2, f = mesh(fg, frameM, x, 1.9, z); f.rotation.y = Math.PI / 2;
      var cv = document.createElement("canvas"); cv.width = 512; cv.height = 360;
      var tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace; S.disp.push(tex);
      var pm = new T.MeshBasicMaterial({ map: tex }); S.disp.push(pm);
      var p = new T.Mesh(pg, pm); p.position.set(x + 0.04, 1.9, z); p.rotation.y = Math.PI / 2; S.root.add(p);
      S.fame.push({ cv: cv, tex: tex });
    }
    var tcv = document.createElement("canvas"); tcv.width = 512; tcv.height = 96;
    var tt = new T.CanvasTexture(tcv); tt.colorSpace = T.SRGBColorSpace; S.disp.push(tt);
    var c = tcv.getContext("2d"); c.fillStyle = "#1b1407"; c.fillRect(0, 0, 512, 96); c.fillStyle = "#f3cf6b"; c.font = "bold 52px sans-serif"; c.textAlign = "center"; c.direction = "rtl"; c.fillText("🏆 جدار الأبطال", 256, 66); tt.needsUpdate = true;
    var tm = new T.MeshBasicMaterial({ map: tt }); S.disp.push(tm);
    var title = new T.Mesh(geo(new T.PlaneGeometry(2.4, 0.45)), tm); title.position.set(x + 0.04, 2.85, 0); title.rotation.y = Math.PI / 2; S.root.add(title);
    drawFame();
  }
  function fameItems() {
    var f = (S.feed && S.feed.fame) || {}, out = [];
    if (Array.isArray(f.items)) f.items.forEach(function (it) { out.push({ k: it.label || it.kind || "", t: it.title || it.name || "", v: it.value }); });
    else {
      var p = f.page || f.best_page, c = f.customer || f.best_customer, a = f.ad || f.best_ad;
      var one = function (k, o) { if (!o) return { k: k, t: "", v: null }; if (typeof o !== "object") return { k: k, t: String(o), v: null }; return { k: k, t: o.title || o.name || o.label || "", v: o.value != null ? o.value : (o.sales != null ? o.sales : o.orders) }; };
      out.push(one("أفضل صفحة بالأسبوع", p), one("أحسن زبون (مجهول)", c), one("أقوى إعلان بالأسبوع", a));
    }
    return out.slice(0, 3);
  }
  function drawFame() {
    if (!S.fame) return;
    var items = fameItems();
    S.fame.forEach(function (fr, i) {
      var it = items[i] || { k: ["أفضل صفحة بالأسبوع", "أحسن زبون (مجهول)", "أقوى إعلان بالأسبوع"][i], t: "", v: null };
      var c = fr.cv.getContext("2d"), w = 512, h = 360;
      var gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#2a1d3d"); gr.addColorStop(1, "#120c1c"); c.fillStyle = gr; c.fillRect(0, 0, w, h);
      c.textAlign = "center"; c.direction = "rtl";
      c.fillStyle = "#f3cf6b"; c.font = "bold 34px sans-serif"; c.fillText(["🥇", "💎", "🚀"][i] + " " + it.k, w / 2, 60);
      c.fillStyle = "#fff"; c.font = "bold 40px sans-serif";
      var t = it.t ? String(it.t) : "لسا ما في بيانات"; if (t.length > 22) t = t.slice(0, 21) + "…";
      c.fillText(t, w / 2, 180);
      if (it.v != null) { c.fillStyle = "#8ef0b0"; c.font = "36px sans-serif"; c.fillText(fmt(it.v), w / 2, 260); }
      c.fillStyle = "rgba(255,255,255,.4)"; c.font = "22px sans-serif"; c.fillText("بيانات حقيقية · هالأسبوع", w / 2, 330);
      fr.tex.needsUpdate = true;
    });
  }

  /* ---------------- feed ---------------- */
  function fetchFeed() {
    if (!window.fetch) return;
    var sh = window.__hqFeed; if (sh && sh.data && Date.now() - sh.at < 30000) return applyFeed(sh.data);
    fetch(FEED_URL, { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(applyFeed).catch(function () {});
  }
  function applyFeed(j) {
    (function () {
      if (!S || !j || typeof j !== "object") return;
      S.feed = j; updatePlantsTarget(); drawFame();
      if (S.cat && S.cat.mode !== "walk" && Math.random() < 0.3) { S.cat.mode = "walk"; pickTarget(); }
    })();
  }

  /* ---------------- HUD ---------------- */
  function addBtn(id, txt, title, fn) {
    var bar = document.getElementById("topbar"); if (!bar || document.getElementById(id)) return null;
    var b = document.createElement("button"); b.id = id; b.textContent = txt; b.title = title; b.onclick = function (e) { e.stopPropagation(); fn(); };
    bar.appendChild(b); S.ui.push(b); return b;
  }
  function buildHud() {
    addBtn("lifePhotoBtn", "📸", "وضع التصوير", togglePhoto);
    addBtn("lifeTourBtn", "🎬", "جولة بالشركة", toggleTour);
    S.sndBtn = addBtn("lifeSndBtn", "🔈", "صوت المكتب", toggleSound);
    var cap = document.createElement("div"); cap.id = "lifeCaption";
    cap.style.cssText = "position:fixed;left:50%;bottom:9%;transform:translateX(-50%);z-index:60;display:none;direction:rtl;text-align:center;background:rgba(10,8,20,.72);color:#fff;padding:14px 26px;border-radius:16px;font:600 18px system-ui,sans-serif;backdrop-filter:blur(6px);box-shadow:0 8px 30px rgba(0,0,0,.4);max-width:80vw;transition:opacity .5s";
    document.body.appendChild(cap); S.ui.push(cap); S.cap = cap;
    var pb = document.createElement("div"); pb.id = "lifePhotoBar";
    pb.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:70;display:none;gap:8px;direction:rtl";
    pb.innerHTML = '<button data-a="shot" style="font-size:18px;padding:10px 16px;border-radius:12px;border:0;background:#f3cf6b;cursor:pointer">📷 التقط صورة</button><button data-a="x" style="font-size:18px;padding:10px 16px;border-radius:12px;border:0;cursor:pointer">✕ خروج</button>';
    pb.onclick = function (e) { var a = e.target && e.target.getAttribute("data-a"); if (a === "shot") shot(); if (a === "x") togglePhoto(); };
    document.body.appendChild(pb); S.ui.push(pb); S.photoBar = pb;
    S.onKey = function (e) { if ((S.photo || S.tour) && e.key === "Escape") { S.photo ? togglePhoto() : toggleTour(); } };
    window.addEventListener("keydown", S.onKey);
  }

  /* ---------------- photo mode ---------------- */
  function hideUI(on) {
    var keep = { lifePhotoBar: 1, lifeCaption: 1 };
    if (on) {
      S.hidden = [];
      Array.prototype.forEach.call(document.body.children, function (el) {
        if (el.tagName === "CANVAS" || el.tagName === "SCRIPT" || keep[el.id]) return;
        if (el.querySelector && el.querySelector("canvas") && el.getElementsByTagName("canvas")[0] === (window.__hq && window.__hq.renderer && window.__hq.renderer.domElement)) return;
        S.hidden.push([el, el.style.visibility]); el.style.visibility = "hidden";
      });
    } else if (S.hidden) { S.hidden.forEach(function (p) { p[0].style.visibility = p[1]; }); S.hidden = null; }
  }
  function canvasEl() { try { return window.__hq.renderer.domElement; } catch (e) { return null; } }
  function togglePhoto() {
    if (S.tour) toggleTour();
    var cam = S.ctx.camera, ctl = S.ctx.controls;
    if (!S.photo) {
      try { if (ctl && ctl.isLocked) ctl.unlock(); } catch (e) {}
      var o = ctl.getObject().position, dir = S.tmpV; cam.getWorldDirection(dir);
      S.photo = { savePos: o.clone(), saveQ: cam.quaternion.clone(), cx: o.x + dir.x * 4, cz: o.z + dir.z * 4, yaw: Math.atan2(o.x - (o.x + dir.x * 4), o.z - (o.z + dir.z * 4)), pitch: 0.35, dist: 5, drag: null };
      var c = canvasEl();
      S.pDown = function (e) { S.photo.drag = [e.clientX, e.clientY]; };
      S.pMove = function (e) { var p = S.photo; if (!p || !p.drag) return; p.yaw -= (e.clientX - p.drag[0]) * 0.006; p.pitch = Math.max(0.05, Math.min(1.4, p.pitch + (e.clientY - p.drag[1]) * 0.005)); p.drag = [e.clientX, e.clientY]; };
      S.pUp = function () { if (S.photo) S.photo.drag = null; };
      S.pWheel = function (e) { if (S.photo) { S.photo.dist = Math.max(1.5, Math.min(25, S.photo.dist * (e.deltaY > 0 ? 1.1 : 0.9))); e.preventDefault(); } };
      if (c) { c.addEventListener("pointerdown", S.pDown); c.addEventListener("wheel", S.pWheel, { passive: false }); }
      window.addEventListener("pointermove", S.pMove); window.addEventListener("pointerup", S.pUp);
      hideUI(true); S.photoBar.style.display = "flex";
      S.ctx.toast && S.ctx.toast("📸 وضع التصوير: اسحب للدوران، العجلة للتقريب، Esc للخروج");
    } else {
      var p = S.photo; S.photo = null;
      var c2 = canvasEl(); if (c2) { c2.removeEventListener("pointerdown", S.pDown); c2.removeEventListener("wheel", S.pWheel); }
      window.removeEventListener("pointermove", S.pMove); window.removeEventListener("pointerup", S.pUp);
      ctl.getObject().position.copy(p.savePos); cam.quaternion.copy(p.saveQ);
      hideUI(false); S.photoBar.style.display = "none";
    }
  }
  function tickPhoto() {
    var p = S.photo, o = S.ctx.controls.getObject(), cam = S.ctx.camera;
    var cp = Math.cos(p.pitch);
    o.position.set(p.cx + Math.sin(p.yaw) * cp * p.dist, Math.max(0.3, 1.2 + Math.sin(p.pitch) * p.dist), p.cz + Math.cos(p.yaw) * cp * p.dist);
    cam.lookAt(S.tmpV2.set(p.cx, 1.1, p.cz));
  }
  function shot() {
    var r = window.__hq && window.__hq.renderer; if (!r) return;
    try {
      var c = window.__hq.composer; // optional
      if (c && c.render) c.render(); else r.render(S.ctx.scene, S.ctx.camera);
      var url = r.domElement.toDataURL("image/png");
      var a = document.createElement("a"); a.href = url; a.download = "hq-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".png";
      document.body.appendChild(a); a.click(); a.remove();
      flash();
      S.ctx.toast && S.ctx.toast("📸 انحفظت الصورة");
    } catch (e) { S.ctx.toast && S.ctx.toast("ما زبط التصوير"); }
  }
  function flash() { var f = document.createElement("div"); f.style.cssText = "position:fixed;inset:0;background:#fff;opacity:.8;z-index:99;pointer-events:none;transition:opacity .4s"; document.body.appendChild(f); requestAnimationFrame(function () { f.style.opacity = "0"; }); setTimeout(function () { f.remove(); }, 450); }

  /* ---------------- guided tour ---------------- */
  function caption(html) { if (!S.cap) return; S.cap.innerHTML = html; S.cap.style.display = html ? "block" : "none"; }
  function toggleTour() {
    if (S.photo) togglePhoto();
    var ctl = S.ctx.controls, cam = S.ctx.camera;
    if (S.tour) {
      var t = S.tour; S.tour = null; caption("");
      ctl.getObject().position.copy(t.savePos); cam.quaternion.copy(t.saveQ); hideUI(false);
      return;
    }
    var rooms = S.rooms.slice().sort(function (a, b) { return a.x0 - b.x0 || b.z0 - a.z0; });
    if (!rooms.length) { S.ctx.toast && S.ctx.toast("ما في أقسام للجولة"); return; }
    try { if (ctl.isLocked) ctl.unlock(); } catch (e) {}
    var o = ctl.getObject().position;
    S.tour = { rooms: rooms, i: -1, seg: 0, dur: 6, savePos: o.clone(), saveQ: cam.quaternion.clone(), from: o.clone(), to: new S.T.Vector3(), look: new S.T.Vector3(), lookFrom: new S.T.Vector3() };
    cam.getWorldDirection(S.tour.lookFrom).multiplyScalar(4).add(o);
    hideUI(true);
    nextStop();
  }
  function nextStop() {
    var t = S.tour; t.i++;
    if (t.i >= t.rooms.length) { S.ctx.toast && S.ctx.toast("🎬 خلصت الجولة — نورتنا!"); toggleTour(); return; }
    var r = t.rooms[t.i], cx = (r.x0 + r.x1) / 2, side = r.z0 > 0 ? 1 : -1, cz = (r.z0 + r.z1) / 2;
    t.from.copy(S.ctx.controls.getObject().position);
    t.lookFrom.copy(t.look.lengthSq() ? t.look : t.lookFrom);
    t.to.set(cx, 2.6, side > 0 ? r.z0 - 1.2 : r.z1 + 1.2);
    t.look.set(cx, 1.0, cz); t.seg = 0;
    var k = (S.feed && S.feed.kpi && S.feed.kpi[r.id]) || null, e = S.ctx.esc || function (s) { return String(s); };
    var name = (k && k.label) || r.name || r.id, html = '<div style="font-size:22px;margin-bottom:4px">🎬 ' + e(name) + ' <span style="opacity:.5;font-size:14px">(' + (t.i + 1) + "/" + t.rooms.length + ")</span></div>";
    if (k && k.value != null) {
      var tr = num(k.trend), arrow = tr > 0 ? '<span style="color:#8ef0b0">▲ ' + fmt(tr) + "%</span>" : tr < 0 ? '<span style="color:#ff9a9a">▼ ' + fmt(Math.abs(tr)) + "%</span>" : "";
      html += '<div>' + e(fmt(k.value)) + " " + e(k.unit || "") + " " + arrow + "</div>";
    } else html += '<div style="opacity:.7">هون الشغل ماشي — لسا ما في أرقام لهالقسم</div>';
    caption(html);
  }
  function ease(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function tickTour(dt) {
    var t = S.tour; t.seg += dt;
    var a = ease(Math.min(1, t.seg / 2.5)), o = S.ctx.controls.getObject();
    o.position.lerpVectors(t.from, t.to, a);
    S.tmpV.lerpVectors(t.lookFrom, t.look, a);
    S.ctx.camera.lookAt(S.tmpV);
    if (t.seg > t.dur) nextStop();
  }

  /* ---------------- ambient sound ---------------- */
  function toggleSound() {
    if (S.snd) { try { S.snd.src.stop(); S.snd.ac.close(); } catch (e) {} S.snd = null; if (S.sndBtn) S.sndBtn.textContent = "🔈"; return; }
    var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    var ac = new AC(), len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0), last = 0;
    for (var i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; } // brown noise
    var src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    var lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 600;
    var g = ac.createGain(); g.gain.value = 0.05;
    var master = ac.createGain(); master.gain.value = 0.8;
    src.connect(lp); lp.connect(g); g.connect(master); master.connect(ac.destination); src.start();
    var clickLen = Math.floor(ac.sampleRate * 0.02), cb = ac.createBuffer(1, clickLen, ac.sampleRate), cd = cb.getChannelData(0);
    for (var j = 0; j < clickLen; j++) cd[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / clickLen, 6);
    var cf = ac.createBiquadFilter(); cf.type = "bandpass"; cf.frequency.value = 3500; var cg = ac.createGain(); cg.gain.value = 0.05; cf.connect(cg); cg.connect(master);   // ⚡ فلتر/gain واحد مشترك للنقرات
    S.snd = { ac: ac, src: src, master: master, click: cb, cf: cf, cg: cg, next: 0.5 };
    if (S.sndBtn) S.sndBtn.textContent = "🔊";
  }
  function tickSound(dt) {
    var s = S.snd; if (S.low) return;   // low: بدون نقرات كيبورد
    s.next -= dt; if (s.next > 0) return;
    s.next = Math.random() < 0.15 ? 1.5 + Math.random() * 3 : 0.08 + Math.random() * 0.18; // typing bursts
    try {
      var b = s.ac.createBufferSource(); b.buffer = s.click; b.playbackRate.value = 0.8 + Math.random() * 0.5;
      b.connect(s.cf); b.start();
    } catch (e) {}
  }

  /* ---------------- tick / dispose ---------------- */
  M.tick = function (dt, t) {
    if (!S) return;
    S.t = t != null ? t : S.t + dt;
    if (S.photo) tickPhoto(); else if (S.tour) tickTour(dt);
    if (S.cat) {
      var o = S.ctx.controls.getObject().position, far = Math.hypot(o.x - S.cat.g.position.x, o.z - S.cat.g.position.z) > 40;
      if (!far || !S.low) tickCat(far ? dt * 0.5 : dt);
    }
    tickPlants(dt);
    if (S.snd) tickSound(dt);
  };

  M.dispose = function () {
    if (!S) return;
    if (S.photo) togglePhoto(); if (S.tour) toggleTour(); if (S.snd) toggleSound();
    clearInterval(S.timer); window.removeEventListener("keydown", S.onKey); if (S.onFeed) removeEventListener("hq-feed", S.onFeed);
    S.ctx.scene.remove(S.root);
    S.disp.forEach(function (d) { try { d.dispose(); } catch (e) {} });
    S.ui.forEach(function (el) { el.remove(); });
    S = null; cA = cB = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqLife = { photo: function () { S && togglePhoto(); }, tour: function () { S && toggleTour(); }, sound: function () { S && toggleSound(); }, state: function () { return S ? { photo: !!S.photo, tour: !!S.tour, sound: !!S.snd, cat: S.cat && S.cat.mode, feed: !!S.feed } : null; } };
})();
