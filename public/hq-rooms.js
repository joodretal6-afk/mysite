/* hq-rooms.js — "جناح الغرف": بيجمع كل طبقة ميزات داخل غرفة مخصّصة بعيد عن منطقة المشي،
 * فالمبنى الرئيسي يرجع نظيف. بيبني غرف واقعية (أرضية، جدران، سقف، لافتة، ثريا، نبتة)،
 * وبينقل محتوى كل طبقة لمركز غرفتها تلقائياً (بحساب مركز العناصر، بدون تعديل كود الطبقات).
 * دخول بالانتقال السريع من زر، ورجوع. دائماً فعّال. دفاعي + متدرّج + dispose نظيف.
 */
(function () {
  "use strict";
  var M = { name: "rooms" };   // ملاحظة: غير مُدار بلوحة الطبقات (مش ضمن GATED) عشان يضل شغّال
  var S = null;

  // الطبقات اللي منجمعها بغرف (نفس أسماء الوحدات)
  var SUITES = [
    { k: "analytics", n: "غرفة التحليلات" },
    { k: "ops",       n: "غرفة العمليات" },
    { k: "finance",   n: "الغرفة المالية" },
    { k: "marketing", n: "غرفة التسويق" },
    { k: "command",   n: "غرفة القيادة" },
    { k: "people",    n: "غرفة الموظفين" },
    { k: "smart",     n: "غرفة المساعد الذكي" },
    { k: "world",     n: "غرفة العالمية" },
    { k: "gamify",    n: "غرفة الإنجازات" },
    { k: "delight",   n: "غرفة الاستراحة" }
  ];

  function q() { try { return (window.__hq && window.__hq.settings && window.__hq.settings().quality) || "high"; } catch (e) { return "high"; } }

  M.init = function (ctx) {
    if (S || !ctx || !ctx.THREE) return;
    var T = ctx.THREE, low = q() === "low";
    S = { ctx: ctx, T: T, root: new T.Group(), disp: [], placed: {}, t: 0, nodeTry: 0 };
    S.root.name = "hq-rooms";
    ctx.scene.add(S.root);
    var GOLD = ctx.GOLD || 0xd8b46a, H = ctx.H || 3.2;

    function keep(o) { S.disp.push(o); return o; }
    function mat(o) { var m = new T.MeshStandardMaterial(o); keep(m); return m; }

    var marble = mat({ color: 0xeae4d8, roughness: 0.3, envMapIntensity: 1.1 });
    var wallMat = mat({ color: 0xece7df, roughness: 0.85 });
    var gold = mat({ color: GOLD, roughness: 0.3, metalness: 0.9, envMapIntensity: 1.3 });
    var glassShade = new T.MeshPhysicalMaterial({ color: 0xfff4df, roughness: 0.2, transmission: 0.5, transparent: true, opacity: 0.6, emissive: 0xffe6b0, emissiveIntensity: 0.25 }); keep(glassShade);
    var leafMat = mat({ color: 0x2f5d33, roughness: 0.75, side: T.DoubleSide });
    var soilMat = mat({ color: 0x3a2a1c, roughness: 1 });

    // 📐 موقع الجناح: غرب الاستقبال (منطقة فاضية)، صفّين، 5 غرف بالصف
    var GW = 13, GD = 13, GAP = 1.5;         // عرض/عمق الغرفة
    var baseX = -34;                          // أول غرفة غرب المبنى
    var rowZ = [GD / 2 + GAP, -(GD / 2 + GAP)];
    S.entry = { x: baseX + 6, z: 0 };

    function realChandelier(cx, cy, cz) {
      var g = new T.Group();
      var rod = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, 0.4, 6), gold); rod.position.y = cy - 0.2; g.add(rod); keep(rod.geometry);
      var ring = new T.Mesh(new T.TorusGeometry(0.5, 0.04, 8, 24), gold); ring.rotation.x = Math.PI / 2; ring.position.y = cy - 0.45; g.add(ring); keep(ring.geometry);
      var arms = low ? 4 : 6;
      for (var i = 0; i < arms; i++) {
        var a = (i / arms) * Math.PI * 2;
        var shade = new T.Mesh(new T.CylinderGeometry(0.1, 0.14, 0.2, 10, 1, true), glassShade);
        shade.position.set(Math.cos(a) * 0.5, cy - 0.5, Math.sin(a) * 0.5); g.add(shade); keep(shade.geometry);
      }
      if (!low) { var pl = new T.PointLight(0xffe4b0, 0.45, 9, 2); pl.position.set(cx, cy - 0.5, cz); S.root.add(pl); S.disp.push({ dispose: function () { try { pl.parent && pl.parent.remove(pl); } catch (e) {} } }); }
      g.position.set(cx, 0, cz); S.root.add(g); return g;
    }
    function realPlant(x, z) {
      var g = new T.Group();
      var pot = new T.Mesh(new T.CylinderGeometry(0.3, 0.24, 0.55, 16), mat({ color: 0xc9c3b6, roughness: 0.6 })); pot.position.y = 0.27; pot.castShadow = !low; g.add(pot); keep(pot.geometry);
      var soil = new T.Mesh(new T.CylinderGeometry(0.26, 0.26, 0.05, 12), soilMat); soil.position.y = 0.55; g.add(soil); keep(soil.geometry);
      var blades = low ? 10 : 22;
      for (var i = 0; i < blades; i++) {
        var h = 0.9 + Math.random() * 0.7;
        var leaf = new T.Mesh(new T.PlaneGeometry(0.09, h), leafMat);
        var a = Math.random() * Math.PI * 2, r = Math.random() * 0.18;
        leaf.position.set(Math.cos(a) * r, 0.55 + h / 2, Math.sin(a) * r);
        leaf.rotation.set((Math.random() - 0.5) * 0.5, a, (Math.random() - 0.5) * 0.5);
        g.add(leaf); keep(leaf.geometry);
      }
      g.position.set(x, 0, z); S.root.add(g); return g;
    }

    S.cells = [];
    SUITES.forEach(function (suite, i) {
      var row = i < 5 ? 0 : 1, col = i % 5;
      var cx = baseX - col * (GW + GAP);
      var cz = rowZ[row];
      // أرضية رخام
      var fl = new T.Mesh(new T.PlaneGeometry(GW, GD), marble); fl.rotation.x = -Math.PI / 2; fl.position.set(cx, 0.01, cz); fl.receiveShadow = true; S.root.add(fl); keep(fl.geometry);
      // 3 جدران (الواجهة مفتوحة نحو الممر الداخلي)
      var wallH = H, t = 0.2;
      function wall(w, d, px, pz) { var m = new T.Mesh(new T.BoxGeometry(w, wallH, d), wallMat); m.position.set(px, wallH / 2, pz); m.castShadow = false; m.receiveShadow = true; S.root.add(m); keep(m.geometry); }
      var back = row === 0 ? cz + GD / 2 : cz - GD / 2;
      wall(GW, t, cx, back);                       // خلفي
      wall(t, GD, cx - GW / 2, cz);                // جانب
      wall(t, GD, cx + GW / 2, cz);                // جانب
      // سقف
      var ceil = new T.Mesh(new T.PlaneGeometry(GW, GD), mat({ color: 0xf4efe6, roughness: 0.9 })); ceil.rotation.x = Math.PI / 2; ceil.position.set(cx, H, cz); S.root.add(ceil); keep(ceil.geometry);
      // لافتة ذهبية فوق المدخل
      try {
        if (ctx.canvasTex) {
          var sign = new T.Mesh(new T.PlaneGeometry(GW * 0.7, 0.7), mat({ map: ctx.canvasTex(512, 96, function (c, w, h) { c.fillStyle = "#1a1610"; c.fillRect(0, 0, w, h); c.fillStyle = "#e9cf94"; c.font = "bold 46px system-ui,Arial"; c.textAlign = "center"; c.textBaseline = "middle"; c.direction = "rtl"; c.fillText(suite.n, w / 2, h / 2 + 4); }), emissive: 0x2a2316, emissiveIntensity: 0.3, roughness: 0.6 }));
          var front = row === 0 ? cz - GD / 2 + 0.1 : cz + GD / 2 - 0.1;
          sign.position.set(cx, H - 0.5, front); if (row === 1) sign.rotation.y = Math.PI; S.root.add(sign); keep(sign.geometry);
        }
      } catch (e) {}
      // ديكور واقعي
      realChandelier(cx, H - 0.1, cz);
      realPlant(cx - GW / 2 + 0.6, back + (row === 0 ? -0.6 : 0.6));
      realPlant(cx + GW / 2 - 0.6, back + (row === 0 ? -0.6 : 0.6));
      S.cells.push({ k: suite.k, n: suite.n, cx: cx, cz: cz, size: Math.min(GW, GD) - 2 });
    });

    // 🚪 ممر الجناح (أرضية تربط الاستقبال بالغرف)
    var hall = new T.Mesh(new T.PlaneGeometry(Math.abs(baseX - (baseX - 4 * (GW + GAP))) + GW, 4), mat({ color: 0x6e1420, roughness: 0.9 }));
    hall.rotation.x = -Math.PI / 2; hall.position.set(baseX - 2 * (GW + GAP), 0.012, 0); S.root.add(hall); keep(hall.geometry);

    // زر الدخول/الرجوع
    try {
      var btn = document.createElement("button");
      btn.textContent = "🏛️ جناح الغرف";
      btn.title = "روح لغرف الخصائص المجمّعة (رجوع بنفس الزر)";
      btn.style.cssText = "pointer-events:auto;background:rgba(14,17,24,.8);color:#eee;border:1px solid #333;padding:7px 12px;border-radius:11px;font-size:13px;cursor:pointer;font-family:inherit";
      btn.onclick = function () {
        try {
          if (!S) return;
          if (!S.inWing) { ctx.teleport && ctx.teleport(S.entry.x, S.entry.z, -Math.PI / 2); S.inWing = true; ctx.toast && ctx.toast("🏛️ جناح الغرف — كل خاصية بغرفتها"); }
          else { ctx.teleport && ctx.teleport(-18, 0, -Math.PI / 2); S.inWing = false; ctx.toast && ctx.toast("↩️ رجعنا للمبنى"); }
        } catch (e) {}
      };
      var tb = document.getElementById("topbar"); if (tb) { tb.appendChild(btn); S.btn = btn; }
    } catch (e) {}

    if (ctx.toast) try { ctx.toast("🏛️ تم تجهيز جناح الغرف — اضغط «🏛️ جناح الغرف»"); } catch (e) {}
  };

  // نقل محتوى كل طبقة لمركز غرفتها (مرة لكل طبقة، وإعادة لو الطبقة أُعيد بناؤها)
  M.tick = function (dt, t) {
    if (!S) return;
    S.t += dt;
    if (S.t - S.nodeTry < 1.2) return;   // فحص كل ~1.2 ثانية بس
    S.nodeTry = S.t;
    var scene = S.ctx.scene, T = S.T;
    for (var i = 0; i < S.cells.length; i++) {
      var cell = S.cells[i];
      var node = scene.getObjectByName("hq-" + cell.k);
      if (!node || node === S.root) continue;
      if (node.userData.__roomPlaced && node.userData.__roomObj === node) continue;   // انحطّت من قبل
      if (!node.children || !node.children.length) continue;                            // لسا ما بنى
      try {
        node.position.set(0, 0, 0); node.updateMatrixWorld(true);
        var box = new T.Box3().setFromObject(node);
        if (!isFinite(box.min.x) || box.isEmpty()) continue;
        var c = box.getCenter(new T.Vector3()), sz = box.getSize(new T.Vector3());
        var span = Math.max(sz.x, sz.z) || 1;
        var scale = span > cell.size ? (cell.size / span) : 1;
        node.scale.setScalar(scale);
        node.position.set(cell.cx - c.x * scale, -box.min.y * scale + 0.02, cell.cz - c.z * scale);
        node.userData.__roomPlaced = true; node.userData.__roomObj = node;
      } catch (e) {}
    }
  };

  M.dispose = function () {
    if (!S) return;
    try { S.ctx.scene.remove(S.root); } catch (e) {}
    S.disp.forEach(function (d) { try { d.dispose && d.dispose(); } catch (e) {} });
    try { S.btn && S.btn.remove(); } catch (e) {}
    S = null;
  };

  window.__hqMods = window.__hqMods || [];
  window.__hqMods.push(M);
  window.__hqRooms = { on: function () { return !!S; } };
})();
