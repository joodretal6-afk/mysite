/* hq-palace.js — "قصر الشركة": طبقة ديكور تحوّل المقر لقصر حديث فخم ومنسّق.
 * Classic IIFE, registers window.__hqMods.push(M). ctx = window.__hqSalesCtx.
 * Uses: THREE, scene, CZ, X0, XEND, H, GOLD, canvasTex, QUALITY(), rooms.
 * كله إجرائي + دفاعي + متدرّج مع الجودة + dispose نظيف. ON دائماً (مش ضمن الطبقات القابلة للإطفاء).
 * الهدف: ستايل موحّد فخم (رخام، أعمدة، ثريات، ذهب) يلفّ المبنى فيبيّن كل الطبقات منسّقة.
 */
(function () {
  "use strict";
  var M = { name: "palace" };
  var S = null;

  function q() { try { return (window.__hq && window.__hq.settings && window.__hq.settings().quality) || "high"; } catch (e) { return "high"; } }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = q() === "low", ultra = q() === "ultra";
    S = { ctx: ctx, T: T, root: new T.Group(), disp: [], chand: [], t: 0 };
    S.root.name = "hq-palace";
    ctx.scene.add(S.root);
    var GOLD = ctx.GOLD || 0xd8b46a;
    var CZ = ctx.CZ || 2.4, X0 = (ctx.X0 != null ? ctx.X0 : -24), XEND = (ctx.XEND != null ? ctx.XEND : 24), H = ctx.H || 3.2;

    function keep(o) { S.disp.push(o); return o; }
    function mat(opts) { var m = new T.MeshStandardMaterial(opts); keep(m); return m; }
    function add(mesh) { S.root.add(mesh); if (mesh.geometry) keep(mesh.geometry); return mesh; }

    // مواد القصر
    var marble = mat({ color: 0xece7dc, roughness: 0.22, metalness: 0.0, envMapIntensity: 1.2 });
    var gold = mat({ color: GOLD, roughness: 0.28, metalness: 0.95, envMapIntensity: 1.4 });
    var goldEm = mat({ color: GOLD, emissive: GOLD, emissiveIntensity: 0.5, roughness: 0.35, metalness: 0.8 });
    var cream = mat({ color: 0xf3ecdd, roughness: 0.6 });
    var crystal = new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.55, ior: 1.4, envMapIntensity: 1.5 }); keep(crystal);
    var warmGlow = mat({ color: 0xfff2d6, emissive: 0xffe6b0, emissiveIntensity: 1.1, roughness: 0.4 });

    // ── 1) ميدالية رخام ذهبية على أرضية الاستقبال ──
    try {
      var rc = ctx.reception || { x0: -26, x1: X0, z0: -CZ, z1: CZ };
      var cx = (rc.x0 + rc.x1) / 2, cz = (rc.z0 + rc.z1) / 2;
      var med = new T.Mesh(new T.CylinderGeometry(3.4, 3.4, 0.04, 48), marble);
      med.position.set(cx, 0.021, cz); med.receiveShadow = true; add(med);
      var ring = new T.Mesh(new T.TorusGeometry(3.4, 0.08, 12, 60), gold); ring.rotation.x = Math.PI / 2; ring.position.set(cx, 0.03, cz); add(ring);
      var ring2 = new T.Mesh(new T.TorusGeometry(2.2, 0.05, 10, 48), gold); ring2.rotation.x = Math.PI / 2; ring2.position.set(cx, 0.03, cz); add(ring2);
      S.medallion = { x: cx, z: cz };
    } catch (e) {}

    // ── 2) أعمدة مخدّدة فخمة على طول الممر (بين الأقسام، بمحاذاة الجدران) ──
    function column(x, z) {
      var g = new T.Group();
      var shaft = new T.Mesh(new T.CylinderGeometry(0.28, 0.32, H - 0.5, low ? 10 : 20), marble); shaft.position.y = (H - 0.5) / 2 + 0.25; shaft.castShadow = !low; g.add(shaft); keep(shaft.geometry);
      var base = new T.Mesh(new T.BoxGeometry(0.85, 0.25, 0.85), gold); base.position.y = 0.125; g.add(base); keep(base.geometry);
      var cap = new T.Mesh(new T.CylinderGeometry(0.42, 0.3, 0.3, low ? 10 : 20), gold); cap.position.y = H - 0.35; g.add(cap); keep(cap.geometry);
      var collar = new T.Mesh(new T.TorusGeometry(0.33, 0.04, 8, 24), goldEm); collar.rotation.x = Math.PI / 2; collar.position.y = H - 0.6; g.add(collar); keep(collar.geometry);
      g.position.set(x, 0, z);
      add(g); return g;
    }
    var step = low ? 9 : 6;
    for (var x = X0 + 2; x <= XEND - 2; x += step) { column(x, CZ - 0.5); column(x, -CZ + 0.5); }

    // ── 3) ثريّات كريستال معلّقة بمنتصف الممر ──
    function chandelier(x) {
      var g = new T.Group();
      var rod = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, 0.5, 6), gold); rod.position.y = H - 0.25; g.add(rod); keep(rod.geometry);
      var hub = new T.Mesh(new T.SphereGeometry(0.18, 12, 10), gold); hub.position.y = H - 0.55; g.add(hub); keep(hub.geometry);
      var tiers = low ? 1 : 2, bulbs = low ? 6 : 10;
      for (var ti = 0; ti < tiers; ti++) {
        var r = 0.55 - ti * 0.22, yy = H - 0.7 - ti * 0.28;
        var hoop = new T.Mesh(new T.TorusGeometry(r, 0.025, 6, 28), gold); hoop.rotation.x = Math.PI / 2; hoop.position.y = yy; g.add(hoop); keep(hoop.geometry);
        for (var b = 0; b < bulbs; b++) {
          var a = (b / bulbs) * Math.PI * 2;
          var bu = new T.Mesh(new T.SphereGeometry(0.06, 8, 6), warmGlow); bu.position.set(Math.cos(a) * r, yy - 0.08, Math.sin(a) * r); g.add(bu); keep(bu.geometry);
          if (!low) { var cr = new T.Mesh(new T.OctahedronGeometry(0.05), crystal); cr.position.set(Math.cos(a) * r, yy - 0.2, Math.sin(a) * r); g.add(cr); keep(cr.geometry); }
        }
      }
      if (ultra) { var pl = new T.PointLight(0xffe6b0, 0.8, 9, 2); pl.position.y = H - 0.9; pl.userData.base = 0.8; g.add(pl); S.chand.push(pl); }
      g.position.set(x, 0, 0); add(g); return g;
    }
    var cstep = low ? 16 : 11;
    for (var cxp = X0 + 5; cxp <= XEND - 5; cxp += cstep) chandelier(cxp);

    // ── 4) سجادة حمراء ذهبية الحواف بمنتصف الممر ──
    try {
      var runnerTex = ctx.canvasTex ? ctx.canvasTex(64, 512, function (c, w, h) {
        c.fillStyle = "#6e1420"; c.fillRect(0, 0, w, h);
        c.strokeStyle = "#d8b46a"; c.lineWidth = 6; c.strokeRect(7, 7, w - 14, h - 14);
        c.strokeStyle = "rgba(216,180,106,.5)"; c.lineWidth = 2; c.strokeRect(16, 16, w - 32, h - 32);
      }, [1, Math.max(2, Math.round((XEND - X0) / 4))]) : null;
      var runnerMat = runnerTex ? mat({ map: runnerTex, roughness: 0.9 }) : mat({ color: 0x6e1420, roughness: 0.9 });
      var runner = new T.Mesh(new T.PlaneGeometry(XEND - X0 - 2, 2.2), runnerMat);
      runner.rotation.x = -Math.PI / 2; runner.position.set((X0 + XEND) / 2, 0.015, 0); runner.receiveShadow = true; add(runner);
    } catch (e) {}

    // ── 5) شريط ذهبي (كرنيش) على أعلى جدران الممر ──
    try {
      for (var sgn = -1; sgn <= 1; sgn += 2) {
        var cove = new T.Mesh(new T.BoxGeometry(XEND - X0, 0.12, 0.12), goldEm);
        cove.position.set((X0 + XEND) / 2, H - 0.15, sgn * (CZ - 0.05)); add(cove);
      }
    } catch (e) {}

    // ── 6) إنارة جدارية (أبليك) بين الأقسام ──
    try {
      for (var wx = X0 + 4; wx <= XEND - 4; wx += (low ? 10 : 7)) {
        for (var ws = -1; ws <= 1; ws += 2) {
          var sconce = new T.Mesh(new T.BoxGeometry(0.1, 0.4, 0.14), warmGlow);
          sconce.position.set(wx, 2.0, ws * (CZ - 0.12)); add(sconce);
          if (ultra) { var sl = new T.PointLight(0xffdca0, 0.35, 4, 2); sl.position.set(wx, 2.0, ws * (CZ - 0.5)); add(sl); }
        }
      }
    } catch (e) {}

    // ── 7) نخيل ذهبي الأصيص عند مداخل الأقسام ──
    function palm(x, z) {
      var g = new T.Group();
      var pot = new T.Mesh(new T.CylinderGeometry(0.28, 0.2, 0.5, 14), gold); pot.position.y = 0.25; g.add(pot); keep(pot.geometry);
      var trunk = new T.Mesh(new T.CylinderGeometry(0.06, 0.08, 1.4, 8), mat({ color: 0x6b4a2a, roughness: 0.8 })); trunk.position.y = 1.2; g.add(trunk); keep(trunk.geometry);
      var leafMat = mat({ color: 0x3f7a42, roughness: 0.7, side: T.DoubleSide });
      var fronds = low ? 5 : 9;
      for (var f = 0; f < fronds; f++) {
        var leaf = new T.Mesh(new T.PlaneGeometry(0.22, 1.2), leafMat);
        var a2 = (f / fronds) * Math.PI * 2;
        leaf.position.set(Math.cos(a2) * 0.3, 2.0, Math.sin(a2) * 0.3); leaf.rotation.set(Math.PI / 3.2, a2, 0); g.add(leaf); keep(leaf.geometry);
      }
      g.position.set(x, 0, z); add(g); return g;
    }
    try {
      (ctx.rooms || []).forEach(function (r, i) {
        if (!r || !r.door || r.id === "reception" || /lounge/.test(r.id || "")) return;
        if (low && (i % 2)) return;
        palm(r.door.x + 1.1, (r.side > 0 ? CZ - 0.6 : -CZ + 0.6));
      });
    } catch (e) {}

    // ── 8) قبة/سقف مزخرف فوق الاستقبال ──
    try {
      if (S.medallion && !low) {
        var dome = new T.Mesh(new T.SphereGeometry(3.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat({ color: 0xf3ecdd, roughness: 0.6, side: T.BackSide, emissive: 0x3a2f18, emissiveIntensity: 0.15 }));
        dome.position.set(S.medallion.x, H - 0.1, S.medallion.z); dome.scale.y = 0.5; add(dome);
        var domeRing = new T.Mesh(new T.TorusGeometry(3.2, 0.1, 10, 40), gold); domeRing.rotation.x = Math.PI / 2; domeRing.position.set(S.medallion.x, H - 0.08, S.medallion.z); add(domeRing);
      }
    } catch (e) {}

    renderOnce();
    function renderOnce() { try { if (window.__hq && window.__hq.renderer) window.__hq.renderer.shadowMap.needsUpdate = true; } catch (e) {} }

    try { if (ctx.toast) ctx.toast("🏛️ تم تفعيل ستايل القصر"); } catch (e) {}
  };

  M.tick = function (dt, t) {
    if (!S) return;
    S.t += dt;
    // وميض خفيف جداً للثريّات (إحساس الكريستال)
    if (S.chand.length) { var f = 0.85 + Math.sin(S.t * 2.2) * 0.06; for (var i = 0; i < S.chand.length; i++) if (S.chand[i]) S.chand[i].intensity = f * (S.chand[i].userData.base || 0.7); }
  };

  M.dispose = function () {
    if (!S) return;
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqPalace = { on: function () { return !!S; } };
})();
