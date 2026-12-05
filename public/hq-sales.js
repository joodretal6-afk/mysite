// 🛍️ طابق المبيعات — كل صفحة متجر حقيقي باسمها وشكلها، والزباين اللي بيراسلوا هلأ بيمشوا لمتجرهم كأشخاص.
// وقّف جنب أي زبون واكبس E ⇠ بتنفتح محادثته الحقيقية وبترد عليه مباشرة (نفس حارس الـ24 ساعة تبع ميتا).
(function () {
  const API = "/admin/f-api/hq";
  const SZ = 400, CW = 3, LOBBY = 9, SC = 1.2; let SW = 9, DEPTH = 10;   // SW/DEPTH بيتغيروا لمقاس موديل المتجر إذا موجود   // إزاحة الطابق، عرض المتجر، عمقه، نصف عرض الممر، عرض صالة المصعد
  const KIND = {
    cheese: { color: "#e9c46a", floor: "#f3ead8", accent: 0xe9c46a, icon: "🧀", title: "متجر أجبان" },
    oil: { color: "#9bbf4a", floor: "#efe9d6", accent: 0x8fae3e, icon: "🫒", title: "زيت وزيتون" },
    honey: { color: "#f0a030", floor: "#f5ecd9", accent: 0xe39a2a, icon: "🍯", title: "عسل" },
    roastery: { color: "#a0683a", floor: "#ece3d6", accent: 0x8a5a33, icon: "☕", title: "محمصة" },
    meat: { color: "#c0504a", floor: "#efe6e2", accent: 0xb5473f, icon: "🥩", title: "ملحمة" },
    detergent: { color: "#3fb6c9", floor: "#eaf4f6", accent: 0x3fb6c9, icon: "🧴", title: "منظفات" },
    general: { color: "#5fa8d3", floor: "#eef0f2", accent: 0x4f97c2, icon: "🛍️", title: "متجر" }
  };
  const S = { dismissed: new Map(), built: false, stores: [], byId: {}, cust: new Map(), chat: null, onFloor: false };
  const getJSON = async (u, o) => { const r = await fetch(u, o); return r.json(); };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function wait() { if (window.__hqSalesCtx && window.__hq && window.__hq.ready) return build().catch(e => console.warn("sales build", e)); setTimeout(wait, 700); }
  wait();

  // ═════════ البناء ═════════
  async function build() {
    if (S.built) return; S.built = true;
    const C = window.__hqSalesCtx, { THREE, scene, M, box, label, canvasTex, interact, colliders } = C, H = 4.4;   // سقف المول أعلى (المتاجر كبرت)
    let list = []; try { const j = await getJSON(`${API}/sales/stores`); list = j.stores || []; } catch {}
    // 🏬 موديل المتجر الموحّد (fedö): نفس المتجر لكل الصفحات، بس الاسم والأرمة بيتغيروا
    const SHOP = true; SW = 11.6; DEPTH = 7.2;   // 🏬 تصميم متجر جديد من الصفر (زجاج كامل + خامات المالك)
    S.stores = list; const north = list.filter((_, i) => i % 2 === 0), south = list.filter((_, i) => i % 2 === 1);
    const LEN = Math.max(north.length, south.length, 2) * SW; S.LEN = LEN;
    const X0 = -LOBBY, X1 = LEN, Z0 = SZ - CW - DEPTH, Z1 = SZ + CW + DEPTH; S.b = [X0, X1, Z0, Z1];
    const lights = [];

    // 🏬 الممر والصالة: أرضية حجر، سقف، جدران خارجية
    const stone = M.marbleChk || M.tiles;
    C.floor(0, X1, SZ - CW, SZ + CW, stone); C.floor(X0, 0, Z0, Z1, stone);   // بدون تداخل (كان الممر فوق الصالة ⇒ وميض)
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, Z1 - Z0), M.ceiling); ceil.rotation.x = Math.PI / 2; ceil.position.set((X0 + X1) / 2, H, (Z0 + Z1) / 2); scene.add(ceil);
    for (const [a, b, z] of [[X0, X1, Z0 - 0.1], [X0, X1, Z1 + 0.1]]) box(b - a, H, 0.2, M.wall, (a + b) / 2, H / 2, z, { collide: true });
    box(0.2, H, Z1 - Z0, M.wall, X0 - 0.1, H / 2, (Z0 + Z1) / 2, { collide: true });
    // 🚪 المدخل الرئيسي للمول (شرق الممر): زجاج سحّاب بيفتح لحاله لما يقرب زبون، والزباين بيفوتوا ويطلعوا منه
    const EG = 2.2; box(0.2, H, (SZ - EG) - Z0, M.wall, X1 + 0.1, H / 2, (Z0 + SZ - EG) / 2, { collide: true }); box(0.2, H, Z1 - (SZ + EG), M.wall, X1 + 0.1, H / 2, (SZ + EG + Z1) / 2, { collide: true });
    box(0.25, H - 2.7, EG * 2, M.walnut, X1 + 0.1, 2.7 + (H - 2.7) / 2, SZ); colliders.push({ minX: X1 - 0.05, maxX: X1 + 0.3, minZ: SZ - EG, maxZ: SZ + EG });
    S.doorL = box(0.05, 2.6, EG, M.glass, X1 + 0.1, 1.3, SZ - EG / 2, { cast: false }); S.doorR = box(0.05, 2.6, EG, M.glass, X1 + 0.1, 1.3, SZ + EG / 2, { cast: false }); S.doorZ = SZ; S.EG = EG;
    { const t = label("🚪 المدخل الرئيسي", 3.6, 0.4, { bg: "#0e1118", color: "#e3c17a" }); t.position.set(X1 - 0.06, 3.0, SZ); t.rotation.y = -Math.PI / 2; scene.add(t); }
    C.floor(X1 + 0.2, X1 + 8, SZ - 6, SZ + 6, M.concrete || stone);   // رصيف برّا المدخل
    S.ENTRY = [X1 + 5, SZ]; S.INSIDE = [X1 - 1.5, SZ];
    // شريط ضوء دافي على طول الممر + لمبات
    const strip = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffd9a0, emissiveIntensity: 2.2 });
    for (const z of [SZ - CW + 0.3, SZ + CW - 0.3]) box(X1 - X0, 0.04, 0.12, strip, (X0 + X1) / 2, H - 0.03, z, { cast: false });

    // 🛗 صالة المصعد بطابق المبيعات + لوحة الطابق
    const elevator = (x, z, rot, text, go) => {
      const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; scene.add(g);
      box(2.3, 2.7, 0.12, C.GOLD || M.steel, 0, 1.35, 0, { parent: g }); box(2.0, 2.45, 0.14, M.steel, 0, 1.25, 0.01, { parent: g });
      box(0.02, 2.45, 0.16, M.black, 0, 1.25, 0.02, { parent: g });
      const t = label(text, 1.9, 0.28, { bg: "#0e1118", color: "#e3c17a" }); t.position.set(0, 2.88, 0.08); g.add(t);
      const p = new THREE.Vector3(x + Math.sin(rot) * 0.9, 1.4, z + Math.cos(rot) * 0.9);
      interact.push({ kind: "pc", pos: p, radius: 2.4, label: text, action: go }); return g;
    };
    const R = C.reception;
    elevator(-16.5, R.z0 + 0.25, 0, "🛗 المصعد ⇠ طابق المبيعات", () => goSales());
    elevator(X0 + 0.25, SZ, Math.PI / 2, "🛗 المصعد ⇠ مقر الشركة", () => goHQ());
    { const t = label("🛍️ طابق المبيعات — متاجرنا", 6, 0.6, { bg: "#0e1118", color: "#e3c17a" }); t.position.set(X0 + 0.15, 2.95, SZ); t.rotation.y = Math.PI / 2; scene.add(t); }

    // 📋 دليل المتاجر الحي بالصالة
    const dirT = canvasTex(1024, 1024, () => {}); const dirM = new THREE.MeshStandardMaterial({ map: dirT, emissive: 0xffffff, emissiveMap: dirT, emissiveIntensity: 0.9, roughness: 0.6, color: 0x000000 });
    const dir = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), dirM); dir.position.set(-4.5, 1.7, Z1 - 0.12); dir.rotation.y = Math.PI; scene.add(dir);
    S.drawDir = () => { const cv = dirT.userData.canvas || dirT.image, x = cv.getContext("2d"), w = cv.width, h = cv.height;
      x.fillStyle = "#0d1118"; x.fillRect(0, 0, w, h); x.fillStyle = "#e3c17a"; x.textAlign = "center"; x.font = "700 64px Tahoma"; x.fillText("دليل المتاجر", w / 2, 90);
      x.textAlign = "right"; x.font = "38px Tahoma"; S.stores.forEach((s, i) => { const n = [...S.cust.values()].filter(c => c.d.page_id === s.id).length; x.fillStyle = "#eef1f6"; x.fillText(`${KIND[s.kind].icon} ${s.name}`, w - 40, 170 + i * 70); x.textAlign = "left"; x.fillStyle = n ? "#2ee05a" : "#7d8794"; x.fillText(`${n ? n + " هلأ · " : ""}${s.today?.visitors || 0} اليوم`, 40, 170 + i * 70); x.textAlign = "right"; });
      dirT.needsUpdate = true; };

    // 🏪 المتاجر
    const place = (s, idx, side) => {
      const x0 = idx * SW, x1 = x0 + SW, cx = (x0 + x1) / 2, fz = side > 0 ? SZ + CW : SZ - CW, bz = side > 0 ? SZ + CW + DEPTH : SZ - CW - DEPTH, k = KIND[s.kind] || KIND.general;
      const inward = side > 0 ? 1 : -1, mid = (fz + bz) / 2;
      const sg = side > 0 ? 1 : -1, HD = DEPTH / 2, ML = (lx, lz) => [cx + sg * lx, fz + inward * (lz + HD)];   // محلي (متر): x بالعرض، z من الواجهة (−) للخلف (+)
      if (SHOP) { buildStore(C, s, ML, sg, inward, cx, fz, side); s.door = cx;
      } else {
      const flM = new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, (x, w, h) => { x.fillStyle = k.floor; x.fillRect(0, 0, w, h); x.strokeStyle = "rgba(0,0,0,.08)"; x.lineWidth = 3; for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(i * w / 4, 0); x.lineTo(i * w / 4, h); x.stroke(); x.beginPath(); x.moveTo(0, i * h / 4); x.lineTo(w, i * h / 4); x.stroke(); } }, [SW / 2, DEPTH / 2]), roughness: 0.45 });
      C.floor(x0, x1, Math.min(fz, bz), Math.max(fz, bz), flM);
      // جدران جانبية + خلفية بلون المتجر
      const wallM = new THREE.MeshStandardMaterial({ color: new THREE.Color(k.color).lerp(new THREE.Color(0xffffff), 0.72), roughness: 0.85 });
      box(0.2, H, DEPTH, M.wall, x0, H / 2, mid, { collide: true }); if (idx === (side > 0 ? north.length : south.length) - 1) box(0.2, H, DEPTH, M.wall, x1, H / 2, mid, { collide: true });
      box(SW, H, 0.2, wallM, cx, H / 2, bz, { collide: true });
      // واجهة زجاج مع باب بالنص (3م)
      for (const [a, b] of [[x0, cx - 1.5], [cx + 1.5, x1]]) { box(b - a, 2.6, 0.06, M.glass, (a + b) / 2, 1.3, fz, { collide: true, cast: false }); box(b - a, 0.08, 0.1, M.black, (a + b) / 2, 0.04, fz); }
      box(SW, H - 2.6, 0.18, M.walnut, cx, 2.6 + (H - 2.6) / 2, fz);
      }
      // 🪧 اللافتة: اسم المتجر كبير وواضح، مضيء، بلون المتجر
      const signT = canvasTex(1024, 192, (x, w, h) => { const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, "#0f1218"); g.addColorStop(0.5, "#1a1f29"); g.addColorStop(1, "#0f1218"); x.fillStyle = g; x.fillRect(0, 0, w, h);
        x.fillStyle = k.color; x.fillRect(0, h - 14, w, 14); x.textAlign = "center"; x.textBaseline = "middle"; x.direction = "rtl"; x.fillStyle = "#fff"; x.font = "800 96px Tahoma"; x.shadowColor = k.color; x.shadowBlur = 24; x.fillText(`${s.name} ${k.icon}`, w / 2, h / 2 - 6); });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 4.8 * 192 / 1024), new THREE.MeshStandardMaterial({ map: signT, emissive: 0xffffff, emissiveMap: signT, emissiveIntensity: 1.1, roughness: 0.4 }));
      if (SHOP) { const [sx, sz] = ML(0, -HD); sign.scale.setScalar(0.92); sign.position.set(sx, 3.98, sz - inward * 0.09); sign.rotation.y = side > 0 ? Math.PI : 0; scene.add(sign);
        }
      else { sign.position.set(cx, 2.95, fz - inward * 0.11); sign.rotation.y = side > 0 ? Math.PI : 0; scene.add(sign); }
      // 🏷️ بوسترات على زجاج الواجهة: الأسعار يمين الباب، والعروض يسار الباب
      const offers = Object.entries(s.offers || {}).flatMap(([prod, o]) => Object.entries(o || {}).map(([q, v]) => `${q} ${prod} بـ ${v}د`));
      const poster = (title, lines, px, hot) => { const t = canvasTex(512, 720, (x, w, h) => { x.clearRect(0, 0, w, h); x.textAlign = "center"; x.lineJoin = "round"; x.lineWidth = 8; x.strokeStyle = "rgba(0,0,0,.8)";
          const T = (str, y, f, col) => { x.font = f; x.strokeText(str, w / 2, y); x.fillStyle = col; x.fillText(str, w / 2, y); };
          T(title, 95, "900 72px Tahoma", hot ? "#ffd54a" : "#e3c17a");
          (lines.length ? lines : ["زورونا 🌿"]).slice(0, 6).forEach((ln, i) => T(ln, 220 + i * 84, `800 ${ln.length > 16 ? 38 : 46}px Tahoma`, "#ffffff")); });
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.55), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
        m.position.set(px, 2.55, fz + (SHOP ? -inward * 0.03 : -inward * 0.045)); m.rotation.y = side > 0 ? Math.PI : 0; scene.add(m); };
      poster("الأسعار", Object.entries(s.prices || {}).map(([n, v]) => `${n}: ${v}د`), SHOP ? ML(-3.9, 0)[0] : cx + 2.6 * (side > 0 ? -1 : 1), false);
      poster("🔥 العروض", offers.length ? offers : ["توصيل لكل المملكة"], SHOP ? ML(3.9, 0)[0] : cx - 2.6 * (side > 0 ? -1 : 1), true);
      s.offerLines = offers;
      // 👥 عدّاد الزباين اللي دخلوا اليوم (كل واحد بعت رسالة للصفحة اليوم = زبون دخل المتجر)
      const cntT = canvasTex(512, 160, () => {}); const cnt = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshStandardMaterial({ map: cntT, emissive: 0xffffff, emissiveMap: cntT, emissiveIntensity: 1.0, color: 0x000000 }));
      if (SHOP) { const [dx, dz] = ML(-4.3, -HD); cnt.scale.setScalar(0.75); cnt.position.set(dx, 3.98, dz - inward * 0.09); } else cnt.position.set(cx, 2.22, fz - inward * 0.1); cnt.rotation.y = side > 0 ? Math.PI : 0; scene.add(cnt);
      s.drawCount = () => { const x = cntT.userData.ctx, w = 512, h = 160; x.fillStyle = "#0b0e13"; x.fillRect(0, 0, w, h); x.strokeStyle = k.color; x.lineWidth = 6; x.strokeRect(3, 3, w - 6, h - 6);
        x.textAlign = "center"; x.fillStyle = "#9aa4b5"; x.font = "600 34px Tahoma"; x.fillText("👥 دخل اليوم", w / 2, 50); x.fillStyle = "#2ee05a"; x.font = "900 78px Tahoma"; x.fillText(`${s.today?.visitors || 0} زبون`, w / 2, 135); cntT.needsUpdate = true; };
      s.drawCount();
      if (SHOP) { s.cx = cx; s.fz = fz; s.bz = fz + inward * DEPTH; s.inward = inward; s.x0 = x0; s.x1 = x1;
        // أماكن الوقوف: قدام كاونتر البيع، عند الثلاجة، عند الرف، ركن الجلوس، والنص
        s.spots = [[0.6, 1.3], [-0.6, 1.3], [-3.0, -1.5], [-4.2, 0.4], [-4.2, 1.6], [3.3, -0.4], [0.2, -1.3]].map(([a, b]) => ML(a, b)); S.byId[s.id] = s; return; }
      // إضاءة سقف المتجر (لوح مضيء، بلا أضواء حقيقية عشان الأداء)
      box(SW - 2, 0.03, DEPTH - 3, new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xfff3dc, emissiveIntensity: 1.4 }), cx, H - 0.02, mid, { cast: false });
      // الكاونتر + الكاشير
      const cz = fz + inward * 6.2; box(4.2, 1.0, 0.7, M.walnut, cx, 0.5, cz, { collide: true }); box(4.4, 0.05, 0.8, M.marble, cx, 1.02, cz);
      // 📋 لوحة الأسعار الحية فوق الكاونتر
      const boardT = canvasTex(1024, 640, () => {}); const boardM = new THREE.MeshStandardMaterial({ map: boardT, emissive: 0xffffff, emissiveMap: boardT, emissiveIntensity: 0.85, color: 0x000000 });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.0), boardM); board.position.set(cx, 2.1, bz - inward * 0.12); board.rotation.y = side > 0 ? Math.PI : 0; scene.add(board);
      s.drawBoard = () => { const cv = boardT.userData.canvas || boardT.image, x = cv.getContext("2d"), w = cv.width, h = cv.height;
        x.fillStyle = "#11151c"; x.fillRect(0, 0, w, h); x.fillStyle = k.color; x.fillRect(0, 0, w, 92); x.fillStyle = "#11151c"; x.textAlign = "center"; x.font = "800 58px Tahoma"; x.fillText(`${k.icon} الأسعار اليوم`, w / 2, 66);
        const pr = Object.entries(s.prices || {}); x.font = "46px Tahoma"; pr.slice(0, 6).forEach(([n, v], i) => { x.textAlign = "right"; x.fillStyle = "#eef1f6"; x.fillText(n, w - 50, 170 + i * 64); x.textAlign = "left"; x.fillStyle = "#e3c17a"; x.fillText(`${v} د`, 50, 170 + i * 64); });
        if (!pr.length) { x.textAlign = "center"; x.fillStyle = "#7d8794"; x.fillText("ما في أسعار مسجّلة", w / 2, 260); }
        x.textAlign = "center"; x.fillStyle = "#2ee05a"; x.font = "700 40px Tahoma"; x.fillText(`اليوم: ${s.today?.visitors || 0} زبون · ${s.today?.orders || 0} طلب · ${s.today?.sales || 0} د`, w / 2, h - 34); boardT.needsUpdate = true; };
      s.drawBoard();
      // 🧀 بضاعة حسب نوع المتجر
      const shelfZ = bz - inward * 0.45;
      // رفوف مفتوحة (ظهر + جوانب + ألواح) عشان البضاعة تبين
      for (const sx of [-3.0, 3.0]) { box(2.2, 2.1, 0.04, M.walnut, cx + sx, 1.05, shelfZ + inward * 0.23, { collide: true }); for (const ex of [-1.1, 1.1]) box(0.04, 2.1, 0.5, M.walnut, cx + sx + ex, 1.05, shelfZ);
        for (let r = 0; r < 4; r++) box(2.2, 0.035, 0.5, M.walnut, cx + sx, 0.25 + r * 0.5, shelfZ); colliders.push({ minX: cx + sx - 1.1, maxX: cx + sx + 1.1, minZ: shelfZ - 0.25, maxZ: shelfZ + 0.25 }); }
      goods(C, s, cx, shelfZ, inward, cz);
      // باب: نقطة الوقوف قدام الكاونتر وأماكن التسوّق
      s.cx = cx; s.fz = fz; s.bz = bz; s.inward = inward; s.x0 = x0; s.x1 = x1;
      s.spots = [[cx - 1.2, cz - inward * 1.0], [cx + 1.2, cz - inward * 1.0], [cx - 3.0, shelfZ - inward * 1.1], [cx + 3.0, shelfZ - inward * 1.1], [cx - 2.6, fz + inward * 2.0], [cx + 2.6, fz + inward * 2.2]];
      S.byId[s.id] = s;
    };
    north.forEach((s, i) => place(s, i, 1)); south.forEach((s, i) => place(s, i, -1));
    // ✅ ركن الطلبات المؤكدة: الزبون اللي أكّد طلبه بيطلع من المتجر وبيوقف هون لحاله
    { const zx0 = X0 + 1, zx1 = -1, zz0 = Z0 + 0.8, zz1 = SZ - CW - 1.2;
      // السجادة فوق الحجر بشوي (كانت بنفس الارتفاع ⇒ ترجيف/وميض) + polygonOffset
      const rugMat = new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, map: canvasTex(256, 256, (x, w, h) => { x.fillStyle = "#1f5f3a"; x.fillRect(0, 0, w, h); x.strokeStyle = "#e3c17a"; x.lineWidth = 8; x.strokeRect(8, 8, w - 16, h - 16); }), roughness: 0.95 });
      { const rg = new THREE.Mesh(new THREE.PlaneGeometry(zx1 - zx0, zz1 - zz0), rugMat); rg.rotation.x = -Math.PI / 2; rg.position.set((zx0 + zx1) / 2, 0.012, (zz0 + zz1) / 2); rg.receiveShadow = true; scene.add(rg); }
      const t = label("✅ الطلبات المؤكدة اليوم", 5, 0.5, { bg: "#0f3a22", color: "#b9f5c9" }); t.position.set((zx0 + zx1) / 2, 2.6, Z0 + 0.02); scene.add(t);
      S.orderSpots = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) S.orderSpots.push([zx0 + 0.9 + c * 1.6, zz0 + 1.2 + r * 1.9]);
      S.orderZone = { x0: zx0, x1: zx1, z0: zz0, z1: zz1 }; }
    // 📢 لوحة عروض اليوم بالصالة (من كل المتاجر)
    { const t = canvasTex(1024, 640, (x, w, h) => { x.fillStyle = "#b3261e"; x.fillRect(0, 0, w, h); x.fillStyle = "#ffd54a"; x.textAlign = "center"; x.font = "900 70px Tahoma"; x.fillText("🔥 عروض اليوم بالمول", w / 2, 90); x.fillStyle = "#fff"; x.font = "700 40px Tahoma";
        S.stores.flatMap(st => Object.entries(st.offers || {}).flatMap(([pr, o]) => Object.entries(o || {}).map(([q, v]) => `${st.name}: ${q} ${pr} بـ ${v}د`))).slice(0, 9).forEach((ln, i) => x.fillText(ln, w / 2, 170 + i * 52)); });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.0), new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.7 })); m.position.set(-1.5, 1.8, Z1 - 0.12); m.rotation.y = Math.PI; scene.add(m); }
    // نباتات بالصالة
    for (const [x, z] of [[X0 + 1, Z0 + 1], [X0 + 1, Z1 - 1], [-1, Z0 + 1], [-1, Z1 - 1]]) C.plant(x, z, 1.2);
    // الأضواء بتشتغل بس لما تكون بالطابق (أداء)
    S.lights = lights; lights.forEach(l => l.visible = false);
    S.drawDir();
    const prevAlt = window.__hqMapAlt; window.__hqMapAlt = (x, z) => z > SZ - 60 ? { b: S.b, rooms: [{ id: "corridor", name: "الممر", x0: X0, x1: X1, z0: SZ - CW, z1: SZ + CW }, { id: "reception", name: "المصعد", x0: X0, x1: 0, z0: Z0, z1: Z1 }, { id: "lounge", name: "طلبات مؤكدة", ...S.orderZone },
      ...S.stores.filter(s => s.cx != null).map(s => ({ id: "store", name: s.name, color: KIND[s.kind].color + "99", x0: s.x0, x1: s.x1, z0: Math.min(s.fz, s.bz), z1: Math.max(s.fz, s.bz) }))],
      people: [...S.cust.values()].map(c => ({ x: c.p.g.position.x, z: c.p.g.position.z, hit: S.chat && S.chat.key === c.d.key, color: c.d.angry ? "#ff4d4d" : c.d.ordered ? "#4fb3ff" : "#2ee05a" })) } : (prevAlt ? prevAlt(x, z) : null);
    poll(); setInterval(poll, 20000); setInterval(refreshStores, 30000);
  }

  // ═════════ بضاعة واقعية ═════════
  const texCache = {};
  function cheeseTex(C, tone) {   // سطح جبنة بيضاء/نابلسية: كريمي مع نقش خفيف وثقوب صغيرة
    const k = "ch" + tone; if (texCache[k]) return texCache[k];
    return (texCache[k] = C.canvasTex(256, 256, (x, w, h) => { x.fillStyle = tone; x.fillRect(0, 0, w, h);
      for (let i = 0; i < 2200; i++) { x.fillStyle = `rgba(${Math.random() < .5 ? "120,100,60" : "255,255,255"},${Math.random() * .07})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      for (let i = 0; i < 26; i++) { x.fillStyle = "rgba(150,130,90,.18)"; x.beginPath(); x.ellipse(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 1 + Math.random() * 2, 0, 0, 7); x.fill(); } }));
  }
  function labelTex(C, key, draw, w = 512, h = 512) { return texCache[key] || (texCache[key] = C.canvasTex(w, h, draw)); }
  function goods(C, s, cx, shelfZ, inward, cz) {
    const { THREE, box, scene, M } = C, kind = s.kind, K = KIND[kind] || KIND.general;
    const mat = (c, r = 0.6, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...extra });
    const products = Object.keys(s.prices || {}).length ? Object.keys(s.prices) : [s.name];
    const add = (geo, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.y = ry; o.castShadow = true; o.receiveShadow = true; scene.add(o); return o; };
    const faceRot = inward > 0 ? Math.PI : 0;   // الوجه المطبوع للبضاعة بيطلّع على الزبون (عكس الحيط)
    if (kind === "cheese") {
      const white = mat(0xffffff, 0.55, { map: cheeseTex(C, "#f6f1e4") }), cream = mat(0xffffff, 0.5, { map: cheeseTex(C, "#efe3c4") });
      const tinM = mat(0xd5d8dc, 0.28, { metalness: 0.85 }), brine = mat(0xe8efe9, 0.08, { transparent: true, opacity: 0.55 });
      // 🥫 تنكة/نصية 4 كيلو مربعة ومطبوع عليها اسم المتجر والصنف
      const tinLabel = (prod) => mat(0xffffff, 0.45, { map: labelTex(C, "tin" + s.id + prod, (x, w, h) => { x.fillStyle = "#f4f1ea"; x.fillRect(0, 0, w, h); x.fillStyle = K.color; x.fillRect(0, 0, w, 120); x.fillRect(0, h - 70, w, 70);
        x.fillStyle = "#fff"; x.textAlign = "center"; x.font = "800 64px Tahoma"; x.fillText(s.name, w / 2, 84); x.fillStyle = "#3a2a12"; x.font = "800 82px Tahoma"; x.fillText("جبنة " + prod.replace(/^جبنة\s*/, ""), w / 2, 270);
        x.font = "600 44px Tahoma"; x.fillText(s.unit ? s.unit.slice(0, 18) : "4 كيلو صافي", w / 2, 350); x.fillStyle = "#fff"; x.font = "700 40px Tahoma"; x.fillText("بلدي 100%", w / 2, h - 22); }) });
      const tinGeo = new THREE.BoxGeometry(0.24, 0.3, 0.24), labGeo = new THREE.PlaneGeometry(0.22, 0.22);
      const tin4 = (prod, x, y, z) => { add(tinGeo, tinM, x, y + 0.15, z); const l = add(labGeo, tinLabel(prod), x, y + 0.15, z - inward * 0.121, faceRot); l.castShadow = false; };
      for (const sx of [-3.0, 3.0]) for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) {
        const x = cx + sx - 0.9 + i * 0.36, y = 0.27 + r * 0.5, z = shelfZ - inward * 0.02, prod = products[(i + r) % products.length];
        if (r === 3) { // الرف الفوقاني: قوالب مفرّغة (فاكيوم) بلاستيك لامع
          add(new THREE.BoxGeometry(0.28, 0.09, 0.2), cream, x, y + 0.05, z); add(new THREE.BoxGeometry(0.3, 0.1, 0.22), mat(0xffffff, 0.05, { transparent: true, opacity: 0.25 }), x, y + 0.05, z);
        } else tin4(prod, x, y, z);
      }
      // ❄️ ثلاجة عرض: قاعدة بيضاء، زجاج مايل، وصواني نابلسية بماء الملح (قطع مستطيلة)
      const fz = cz - inward * 0.95;
      box(3.6, 0.8, 0.95, mat(0xf4f6f8, 0.35), cx, 0.4, fz, { collide: true }); box(3.6, 0.04, 0.95, mat(0x2a2d33, 0.4), cx, 0.82, fz);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.62), M.glass); glass.position.set(cx, 1.08, fz - inward * 0.43); glass.rotation.x = inward * -0.55; glass.rotation.y = faceRot; scene.add(glass);
      for (let t = 0; t < 4; t++) { const tx = cx - 1.32 + t * 0.88;
        box(0.8, 0.09, 0.62, tinM, tx, 0.88, fz); add(new THREE.PlaneGeometry(0.74, 0.56), brine, tx, 0.925, fz).rotation.x = -Math.PI / 2;
        const piece = new THREE.BoxGeometry(0.1, 0.05, 0.07); for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) if ((a + b + t) % 5) add(piece, t % 2 ? white : cream, tx - 0.3 + a * 0.12, 0.9 + ((a * 7 + b) % 3) * 0.012, fz - 0.24 + b * 0.095, (a * b) % 3 * 0.15); }
      // سعر صغير على كل صينية
      products.slice(0, 4).forEach((prod, t) => { const tag = C.label(`${prod} ${s.prices[prod] ?? ""}د`, 0.7, 0.13, { bg: "#ffffff", color: "#1b1b1b" }); tag.position.set(cx - 1.32 + t * 0.88, 0.62, fz - inward * 0.48); tag.rotation.y = faceRot; scene.add(tag); });
      // ميزان على الكاونتر
      box(0.34, 0.06, 0.3, mat(0xdfe3e8, 0.25, { metalness: 0.6 }), cx + 1.4, 1.08, cz); box(0.2, 0.18, 0.04, mat(0x1a1d22, 0.4), cx + 1.4, 1.18, cz + inward * 0.12);
    } else if (kind === "detergent") {
      // 🧴 جالون 20 لتر حقيقي: جسم مستطيل بزوايا، كتف مايل، مقبض، غطا، وملصق مطبوع
      const tint = (prod) => /كلور/.test(prod) ? 0xf3f5f7 : /فلاش|ارض|أرض/.test(prod) ? 0x37b36d : /فاتي/.test(s.name) ? 0x8a5fc9 : 0x2f7fd0;
      const body = new THREE.BoxGeometry(0.28, 0.36, 0.22), shoulder = new THREE.CylinderGeometry(0.07, 0.14, 0.08, 4, 1), handle = new THREE.TorusGeometry(0.06, 0.016, 8, 16, Math.PI), cap = new THREE.CylinderGeometry(0.03, 0.03, 0.035, 14);
      const lab = (prod) => mat(0xffffff, 0.4, { map: labelTex(C, "gal" + s.id + prod, (x, w, h) => { x.fillStyle = "#ffffff"; x.fillRect(0, 0, w, h); x.fillStyle = "#" + tint(prod).toString(16).padStart(6, "0"); x.fillRect(0, 0, w, 150);
        x.fillStyle = /كلور/.test(prod) ? "#1f5fa8" : "#fff"; x.textAlign = "center"; x.font = "900 96px Tahoma"; x.fillText(s.name.replace(/\s*\d+$/, ""), w / 2, 112); x.fillStyle = "#123"; x.font = "800 70px Tahoma"; x.fillText(prod.replace(s.name, "").trim() || "جل غسيل", w / 2, 280);
        x.fillStyle = "#c0392b"; x.font = "900 84px Tahoma"; x.fillText("20 لتر", w / 2, 420); }) });
      const capM = mat(0x1d1f24, 0.4), labGeo = new THREE.PlaneGeometry(0.2, 0.2);
      const gal = (prod, x, y, z, sc = 1) => { const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(sc); scene.add(g); const m = mat(tint(prod), 0.32);
        const b = new THREE.Mesh(body, m); b.position.y = 0.18; g.add(b); const sh = new THREE.Mesh(shoulder, m); sh.position.y = 0.4; sh.rotation.y = Math.PI / 4; g.add(sh);
        const hd = new THREE.Mesh(handle, m); hd.position.set(0.05, 0.43, 0); g.add(hd); const cp = new THREE.Mesh(cap, capM); cp.position.set(-0.07, 0.45, 0); g.add(cp);
        const l = new THREE.Mesh(labGeo, lab(prod)); l.position.set(0, 0.17, -inward * 0.111); l.rotation.y = faceRot; g.add(l); g.traverse(o => { o.castShadow = true; }); };
      for (const sx of [-3.0, 3.0]) for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) gal(products[(i + r) % products.length], cx + sx - 0.9 + i * 0.36, 0.27 + r * 0.5, shelfZ - inward * 0.02, 0.85);
      // طبليات خشب عليها جالونات مرصوصة قدام الكاونتر
      for (const px of [-1.6, 1.6]) { box(1.1, 0.12, 1.1, mat(0xa07c4f, 0.85), cx + px, 0.06, cz - inward * 1.7, { collide: true });
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let l = 0; l < 2; l++) gal(products[(a + b + l) % products.length], cx + px - 0.32 + a * 0.32, 0.12 + l * 0.46, cz - inward * (1.7 - 0.28 + b * 0.26), 1); }
    } else {
      const cols = [0x4f97c2, 0xe9c46a, 0xd96c4a, 0x6bbf8a];
      for (const sx of [-3.0, 3.0]) for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) box(0.26, 0.3, 0.22, mat(cols[(i + r) % cols.length], 0.45), cx + sx - 0.9 + i * 0.36, 0.27 + r * 0.5 + 0.15, shelfZ - inward * 0.05);
    }
  }

  // ═════════ 🏬 متجر جديد مصمم من الصفر ═════════
  // خامات المالك: ترافرتين (أرضية)، رخام (كاونتر/طاولة)، جوز أسود وطبيعي (حيطان/خشب)، حجر كارتاغو (الحيط الخلفي)،
  // موكيت 016 (ركن الجلوس)، سويد (الكراسي)، سقف interior. كل الخامات مشتركة بين كل المتاجر (ذاكرة أقل).
  let SM = null;
  function storeMats(C) {
    if (SM) return SM; const { THREE } = C, L = new THREE.TextureLoader(), A = "/admin/f-api/hq/asset/";
    const tx = (n, suf, rx, ry, srgb) => { const t = L.load(`${A}t-${n}-${suf}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
    const pbr = (n, rx, ry, extra = {}) => new THREE.MeshStandardMaterial({ map: tx(n, "diff", rx, ry, true), normalMap: tx(n, "nor", rx, ry), roughnessMap: tx(n, "rough", rx, ry), roughness: 1, ...extra });
    return (SM = {
      floor: pbr("travertine009", SW / 1.6, DEPTH / 1.6, { roughness: 0.55, envMapIntensity: 1.0, color: 0xe9e0d0 }),
      back: pbr("greycartago01", SW / 2.2, 4.4 / 2.2, { color: 0xd8d2c8 }),
      side: pbr("walnutslat", DEPTH / 1.6, 4.4 / 2.4, { color: 0xffffff }),
      walnut: pbr("blackwalnut01", 2, 1, { color: 0x8a6a55 }),
      oak: pbr("naturalwalnut", 1.5, 1, { color: 0xffffff }),
      marble: pbr("marble01", 1.2, 0.5, { roughness: 0.35, envMapIntensity: 1.2 }),
      marbleTop: pbr("marble01", 0.8, 0.8, { roughness: 0.3, envMapIntensity: 1.2 }),
      rug: pbr("carpet016", 2, 1.4, { color: 0xb9aa98 }),
      suede: pbr("scubasuede", 1, 1, { color: 0xc9b9a3 }),
      ceil: pbr("ceilinginterior", SW / 2.5, DEPTH / 2.5, { color: 0xf3efe8, emissive: 0x1a1814 }),
      bronze: new THREE.MeshStandardMaterial({ color: 0x8c6a3f, roughness: 0.32, metalness: 0.9 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.45, metalness: 0.5 }),
      led: new THREE.MeshBasicMaterial({ color: 0xffe2b5 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, transparent: true, opacity: 0.1, envMapIntensity: 1.4, depthWrite: false }),
      doorGlass: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, transparent: true, opacity: 0.16, depthWrite: false })
    });
  }
  function buildStore(C, s, ML, sg, inward, cx, fz, side) {
    const { THREE, scene, colliders, interact, box } = C, m = storeMats(C), K = KIND[s.kind] || KIND.general, W = SW - 0.3, D = DEPTH, HD = D / 2, CH = 3.6;
    const g = new THREE.Group(); const [ox, oz] = ML(0, 0); g.position.set(ox, 0, oz); g.rotation.y = side > 0 ? 0 : Math.PI; scene.add(g); s.group = g;
    const B = (w, h, d, mt, x, y, z, cast = true) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mt); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; g.add(o); return o; };
    const col = (x0, z0, x1, z1) => { const [a, b] = ML(x0, z0), [c, d] = ML(x1, z1); colliders.push({ minX: Math.min(a, c), maxX: Math.max(a, c), minZ: Math.min(b, d), maxZ: Math.max(b, d) }); };
    // أرضية + سقف + إضاءة
    { const f = new THREE.Mesh(new THREE.PlaneGeometry(W, D), m.floor); f.rotation.x = -Math.PI / 2; f.position.y = 0.004; f.receiveShadow = true; g.add(f);
      const c = new THREE.Mesh(new THREE.PlaneGeometry(W, D), m.ceil); c.rotation.x = Math.PI / 2; c.position.y = CH; g.add(c);
      for (const lx of [-W / 2 + 0.25, W / 2 - 0.25]) B(0.06, 0.03, D - 0.4, m.led, lx, CH - 0.02, 0, false);   // شرايط LED مخفية على الأطراف
      B(W - 1.2, 0.03, 0.08, m.led, 0, CH - 0.02, HD - 0.4, false); }
    // حيطان: جانبين جوز شرائح، خلفي حجر كارتاغو مع اسم المتجر ذهبي
    for (const sx of [-1, 1]) { B(0.14, CH, D, m.side, sx * (W / 2 + 0.07), CH / 2, 0); col(sx * W / 2, -HD, sx * (W / 2 + 0.14), HD); }
    B(W + 0.28, CH, 0.16, m.back, 0, CH / 2, HD - 0.06); col(-W / 2, HD - 0.14, W / 2, HD + 0.02);   // لجوّا شوي: كان بنفس مستوى حيط المول الأبيض ⇒ وميض أبيض
    { const t = C.canvasTex(1024, 256, (x, w, h) => { x.clearRect(0, 0, w, h); x.textAlign = "center"; x.textBaseline = "middle"; x.direction = "rtl"; x.font = "800 120px Tajawal, Tahoma"; x.shadowColor = "#ffcf8a"; x.shadowBlur = 22; x.fillStyle = "#e7c27d"; x.fillText(s.name, w / 2, h / 2 - 8); x.shadowBlur = 0; x.fillStyle = K.color; x.fillRect(w / 2 - 120, h - 26, 240, 6); });
      const lg = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), new THREE.MeshBasicMaterial({ map: t, transparent: true })); lg.position.set(0, 2.75, HD - 0.15); lg.rotation.y = Math.PI; g.add(lg); }
    // واجهة زجاج كاملة: ألواح طول كامل + أعمدة برونز رفيعة + باب سحّاب بالنص
    const DW = 2.0, gh = CH;
    for (const [a, b] of [[-W / 2, -DW / 2], [DW / 2, W / 2]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(b - a, gh, 0.02), m.glass); p.position.set((a + b) / 2, gh / 2, -HD); p.renderOrder = 2; g.add(p); col(a, -HD - 0.05, b, -HD + 0.05); }
    for (const mx of [-W / 2, -W / 4 - DW / 4, -DW / 2, DW / 2, W / 4 + DW / 4, W / 2]) B(0.05, gh, 0.07, m.bronze, mx, gh / 2, -HD, false);
    B(W, 0.06, 0.08, m.bronze, 0, 0.03, -HD, false); B(W, 0.06, 0.08, m.bronze, 0, gh, -HD, false);
    B(W + 0.3, 4.38 - gh, 0.12, m.walnut, 0, gh + (4.38 - gh) / 2, -HD - 0.04, false);   // شريط خشب نحيف فوق الزجاج (عليه الاسم المضيء)
    { const [dcx, dcz] = ML(0, -HD), lw = DW / 2, frameM = m.bronze;
      const leaf = (o) => { const L = new THREE.Group(); scene.add(L); const gl = new THREE.Mesh(new THREE.BoxGeometry(lw, 2.7, 0.03), m.doorGlass); gl.position.y = 1.35; L.add(gl); for (const ex of [-lw / 2, lw / 2]) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.7, 0.05), frameM); f.position.set(ex, 1.35, 0); L.add(f); } const hb = new THREE.Mesh(new THREE.BoxGeometry(0.025, 1.0, 0.05), frameM); hb.position.set(o * (lw / 2 - 0.1), 1.1, 0); L.add(hb); return L; };
      const door = { L: leaf(1), R: leaf(-1), x: dcx, z: dcz, open: 0, want: 0, manual: null, col: { minX: dcx - lw, maxX: dcx + lw, minZ: dcz - 0.06, maxZ: dcz + 0.06 } };
      colliders.push(door.col); (S.doors ||= []).push(door); s.doorObj = door;
      const tog = () => { door.manual = door.want > 0.5 ? 0 : 1; door.manualT = performance.now(); };
      for (const dz of [-0.7, 0.7]) { const [tx, tz] = ML(0, -HD + dz); interact.push({ kind: "pc", pos: new THREE.Vector3(tx, 1.4, tz), radius: 2.0, label: dz < 0 ? `🚪 افتح/سكّر باب ${s.name}` : "🚪 افتح/سكّر الباب", action: tog }); } }
    // 💳 كاونتر البيع: واجهة جوز + سطح رخام + إنارة مخفية تحت، قدّام الحيط الحجري
    { const cz = 2.0, cl = 3.6; B(cl, 1.02, 0.6, m.walnut, 0, 0.51, cz); B(cl + 0.1, 0.05, 0.72, m.marble, 0, 1.045, cz - 0.03); B(cl - 0.2, 0.02, 0.03, m.led, 0, 0.08, cz - 0.31, false);
      for (const ex of [-cl / 2, cl / 2]) B(0.04, 1.02, 0.62, m.bronze, ex, 0.51, cz, false); col(-cl / 2, cz - 0.36, cl / 2, cz + 0.3);
      const mat = (c, r = 0.5, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...extra });
      B(0.36, 0.05, 0.3, mat(0xdfe3e8, 0.25, { metalness: 0.6 }), 1.1, 1.1, cz); B(0.22, 0.17, 0.03, mat(0x1a1d22, 0.4), 1.1, 1.2, cz + 0.14);   // ميزان
      B(0.34, 0.24, 0.26, mat(0x22262d, 0.35), -1.0, 1.19, cz + 0.05); const sc = B(0.3, 0.2, 0.02, mat(0x0d1117, 0.2, { emissive: 0x2ee05a, emissiveIntensity: 0.25 }), -1.0, 1.36, cz + 0.1); sc.rotation.x = -0.3;   // كاشير
      for (const px of [-0.9, 0, 0.9]) { B(0.012, 0.7, 0.012, m.dark, px, CH - 0.35, cz, false); const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.22, 20, 1, true), m.bronze); sh.position.set(px, CH - 0.8, cz); g.add(sh); B(0.2, 0.01, 0.2, m.led, px, CH - 0.91, cz, false); }   // ثريات معلقة فوق الكاونتر
      const [px, pz] = ML(0, cz + 0.75); const seller = C.human({ x: px, z: pz, rot: side > 0 ? Math.PI : 0, female: false, suit: 0x14213d, shirt: 0xffffff });
      if (C.realPerson) C.realPerson(seller, { id: "seller-" + s.id, female: false, dept: "sales" }).catch(() => {}); s.seller = seller; }
    // 🛋️ ركن جلوس: موكيت + كرسيين سويد + طاولة رخام + نبتة (يمين)
    { const rx = 3.4, rz = -0.3; const r = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 2.2), m.rug); r.rotation.x = -Math.PI / 2; r.position.set(rx, 0.012, rz); r.receiveShadow = true; g.add(r);
      for (const [ax, ry] of [[-0.75, Math.PI / 2 + 0.3], [0.75, -Math.PI / 2 - 0.3]]) { const ch = new THREE.Group(); ch.position.set(rx + ax, 0, rz); ch.rotation.y = ry; g.add(ch);
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.22, 0.7), m.suede); seat.position.set(0, 0.38, 0); ch.add(seat); const back = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.5, 0.16), m.suede); back.position.set(0, 0.68, -0.29); back.rotation.x = -0.12; ch.add(back);
        for (const sx of [-1, 1]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.32, 0.66), m.suede); arm.position.set(sx * 0.37, 0.52, 0); ch.add(arm); } for (const lx of [-0.3, 0.3]) for (const lz of [-0.28, 0.28]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.015, 0.27, 8), m.bronze); l.position.set(lx, 0.135, lz); ch.add(l); }
        ch.traverse(o => { if (o.isMesh) o.castShadow = true; }); }
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 32), m.marbleTop); t.position.set(rx, 0.48, rz); g.add(t); const tl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 0.46, 16), m.bronze); tl.position.set(rx, 0.23, rz); g.add(tl);
      const [pxx, pzz] = ML(W / 2 - 0.45, -HD + 0.5); C.plant(pxx, pzz, 1.1); const [pxa, pza] = ML(W / 2 - 0.45, HD - 0.5); C.plant(pxa, pza, 1.25); col(rx - 1.2, rz - 0.45, rx + 1.2, rz + 0.45); }
    // 🧀/🧴 البضاعة: ثلاجة عرض قدّام يسار + رف طويل على الحيط اليسار
    storeGoods(C, s, g, m, W, HD);
    col(-W / 2, -1.6, -W / 2 + 0.55, 2.6); col(-4.3, -2.75, -1.7, -1.85);
  }
  function storeGoods(C, s, g, m, W, HD) {
    const { THREE } = C, kind = s.kind, K = KIND[kind] || KIND.general;
    const mat = (c, r = 0.6, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...extra });
    const add = (geo, mt, x, y, z, ry = 0) => { const o = new THREE.Mesh(geo, mt); o.position.set(x, y, z); o.rotation.y = ry; o.castShadow = true; g.add(o); return o; };
    const B = (w, h, d, mt, x, y, z) => add(new THREE.BoxGeometry(w, h, d), mt, x, y, z);
    const products = Object.keys(s.prices || {}).length ? Object.keys(s.prices) : [s.name], front = Math.PI;
    // رف طويل على الحيط اليسار (وجهه لجوّا المتجر = +x)
    const sx = -W / 2 + 0.28, sz0 = -1.5, sl = 4.0, scz = sz0 + sl / 2;
    B(0.04, 2.3, sl, m.walnut, sx - 0.2, 1.15, scz); for (let r = 0; r < 5; r++) B(0.42, 0.035, sl, m.oak, sx, 0.12 + r * 0.48, scz); B(0.02, 0.02, sl - 0.1, m.led, sx + 0.18, 2.25, scz);
    const side = Math.PI / 2;   // وجه البضاعة على الرف بيطلّع على +x
    if (kind === "cheese") {
      const white = mat(0xffffff, 0.55, { map: cheeseTex(C, "#f6f1e4") }), cream = mat(0xffffff, 0.5, { map: cheeseTex(C, "#efe3c4") }), tinM = mat(0xd5d8dc, 0.28, { metalness: 0.85 }), brine = mat(0xe8efe9, 0.08, { transparent: true, opacity: 0.55 });
      const tinLabel = (pr) => mat(0xffffff, 0.45, { map: labelTex(C, "tin" + s.id + pr, (x, w, h) => { x.fillStyle = "#f4f1ea"; x.fillRect(0, 0, w, h); x.fillStyle = K.color; x.fillRect(0, 0, w, 120); x.fillRect(0, h - 70, w, 70);
        x.fillStyle = "#fff"; x.textAlign = "center"; x.font = "800 64px Tahoma"; x.fillText(s.name, w / 2, 84); x.fillStyle = "#3a2a12"; x.font = "800 82px Tahoma"; x.fillText("جبنة " + pr.replace(/^جبنة\s*/, ""), w / 2, 270);
        x.font = "600 44px Tahoma"; x.fillText(s.unit ? s.unit.slice(0, 18) : "4 كيلو صافي", w / 2, 350); x.fillStyle = "#fff"; x.font = "700 40px Tahoma"; x.fillText("بلدي 100%", w / 2, h - 22); }) });
      const tinGeo = new THREE.BoxGeometry(0.22, 0.28, 0.22), labGeo = new THREE.PlaneGeometry(0.2, 0.2);
      for (let r = 0; r < 5; r++) for (let i = 0; i < 14; i++) { const pr = products[(i + r) % products.length], z = sz0 + 0.15 + i * (sl - 0.3) / 13, y = 0.14 + r * 0.48; add(tinGeo, tinM, sx, y + 0.14, z); const l = add(labGeo, tinLabel(pr), sx + 0.112, y + 0.14, z, side); l.castShadow = false; }
      // ❄️ ثلاجة عرض نابلسية قدّام يسار (بتنشاف من الزجاج)
      const fx = -3.0, fz = -2.3, fw = 2.5;
      B(fw, 0.8, 0.85, mat(0xf4f6f8, 0.35), fx, 0.4, fz); B(fw, 0.04, 0.85, m.walnut, fx, 0.82, fz); B(fw, 0.05, 0.05, m.led, fx, 0.06, fz - 0.43);
      const gl = add(new THREE.PlaneGeometry(fw, 0.6), m.glass, fx, 1.08, fz - 0.4, front); gl.rotation.x = -0.55; gl.castShadow = false;
      const piece = new THREE.BoxGeometry(0.1, 0.05, 0.07);
      for (let t = 0; t < 3; t++) { const tx = fx - fw / 3 + t * fw / 3; B(fw / 3 - 0.06, 0.09, 0.62, tinM, tx, 0.88, fz); const br = add(new THREE.PlaneGeometry(fw / 3 - 0.12, 0.56), brine, tx, 0.925, fz); br.rotation.x = -Math.PI / 2;
        for (let a = 0; a < 6; a++) for (let b2 = 0; b2 < 6; b2++) if ((a + b2 + t) % 5) add(piece, t % 2 ? white : cream, tx - 0.3 + a * 0.12, 0.9 + ((a * 7 + b2) % 3) * 0.012, fz - 0.24 + b2 * 0.095, (a * b2) % 3 * 0.15); }
      products.slice(0, 3).forEach((pr, t) => { const tg = C.label(`${pr} ${s.prices[pr] ?? ""}د`, 0.7, 0.13, { bg: "#ffffff", color: "#1b1b1b" }); tg.position.set(fx - fw / 3 + t * fw / 3, 0.62, fz - 0.44); tg.rotation.y = front; g.add(tg); });
    } else {
      const tint = (pr) => /كلور/.test(pr) ? 0xf3f5f7 : /فلاش|ارض|أرض/.test(pr) ? 0x37b36d : /فاتي/.test(s.name) ? 0x8a5fc9 : 0x2f7fd0;
      const body = new THREE.BoxGeometry(0.28, 0.36, 0.22), sh = new THREE.CylinderGeometry(0.07, 0.14, 0.08, 4, 1), hd = new THREE.TorusGeometry(0.06, 0.016, 8, 16, Math.PI), cap = new THREE.CylinderGeometry(0.03, 0.03, 0.035, 14), labGeo = new THREE.PlaneGeometry(0.2, 0.2), capM = mat(0x1d1f24, 0.4);
      const lab = (pr) => mat(0xffffff, 0.4, { map: labelTex(C, "gal" + s.id + pr, (x, w, h) => { x.fillStyle = "#ffffff"; x.fillRect(0, 0, w, h); x.fillStyle = "#" + tint(pr).toString(16).padStart(6, "0"); x.fillRect(0, 0, w, 150);
        x.fillStyle = /كلور/.test(pr) ? "#1f5fa8" : "#fff"; x.textAlign = "center"; x.font = "900 96px Tahoma"; x.fillText(s.name.replace(/\s*\d+$/, ""), w / 2, 112); x.fillStyle = "#123"; x.font = "800 70px Tahoma"; x.fillText(pr.replace(s.name, "").trim() || "منتج", w / 2, 280); x.fillStyle = "#c0392b"; x.font = "900 84px Tahoma"; x.fillText("20 لتر", w / 2, 420); }) });
      const gal = (pr, x, y, z, ry) => { const mm = mat(tint(pr), 0.32), q = new THREE.Group(); q.position.set(x, y, z); q.rotation.y = ry; g.add(q); const a1 = new THREE.Mesh(body, mm); a1.position.y = 0.18; q.add(a1); const a2 = new THREE.Mesh(sh, mm); a2.position.y = 0.4; a2.rotation.y = Math.PI / 4; q.add(a2); const a3 = new THREE.Mesh(hd, mm); a3.position.set(0.05, 0.43, 0); q.add(a3); const a4 = new THREE.Mesh(cap, capM); a4.position.set(-0.07, 0.45, 0); q.add(a4); const l = new THREE.Mesh(labGeo, lab(pr)); l.position.set(0, 0.17, 0.112); q.add(l); };
      for (let r = 0; r < 4; r++) for (let i = 0; i < 12; i++) gal(products[(i + r) % products.length], sx, 0.14 + r * 0.48, sz0 + 0.17 + i * (sl - 0.34) / 11, side);
      for (const px of [-3.6, -2.4]) { B(1.0, 0.12, 1.0, mat(0xa07c4f, 0.85), px, 0.06, -2.3); for (let a = 0; a < 3; a++) for (let b2 = 0; b2 < 3; b2++) for (let l = 0; l < 2; l++) gal(products[(a + b2 + l) % products.length], px - 0.3 + a * 0.3, 0.12 + l * 0.46, -2.58 + b2 * 0.26, front); }
    }
  }

  // ═════════ التنقّل بين الطوابق ═════════
  function goSales() { const C = window.__hqSalesCtx; C.teleport(-6.5, SZ, -Math.PI / 2); setFloor(true); C.toast("🛗 وصلت طابق المبيعات"); }
  function goHQ() { const C = window.__hqSalesCtx; C.teleport(-16.5, C.reception.z0 + 2.2, Math.PI); setFloor(false); C.toast("🛗 رجعت لمقر الشركة"); }
  function setFloor(on) { S.onFloor = on; (S.lights || []).forEach(l => l.visible = on); hud(); }
  window.__hqSales = { debug: () => [...S.cust.values()].map(c => [c.d.name, +c.p.g.position.x.toFixed(1), +c.p.g.position.z.toFixed(1), c.route.length, !!c.p.av, c.p.g.visible, c.zone]), goSales, goHQ, state: () => ({ stores: S.stores.length, customers: S.cust.size, onFloor: S.onFloor, chat: S.chat && S.chat.key }), openChat: (key) => { const c = S.cust.get(key); if (c) openChat(c); } };

  // ═════════ الزباين ═════════
  async function refreshStores() { try { const j = await getJSON(`${API}/sales/stores`); for (const n of j.stores || []) { const s = S.byId[n.id]; if (s) { s.prices = n.prices; s.today = n.today; s.drawBoard && s.drawBoard(); s.drawCount && s.drawCount(); } } } catch {} }
  async function poll() {
    let list = []; try { const j = await getJSON(`${API}/sales/live?minutes=60`); list = (j.customers || []).filter(c => S.byId[c.page_id]).slice(0, 24); } catch { return; }
    const keep = new Set(list.map(c => c.key));
    for (const d of list) { if ((S.dismissed.get(d.key) || 0) >= d.last_at) { keep.delete(d.key); continue; } const c = S.cust.get(d.key); if (d.angry && !(c && c.d.angry)) window.__hqSalesCtx.toast(`😠 زبون غاضب عند ${(S.byId[d.page_id] || {}).name || "متجر"}: «${(d.last || "").slice(0, 40)}»`); if (c) { c.d = d; setBubble(c); } else spawn(d); }
    for (const [k, c] of S.cust) if (!keep.has(k) && !c.leaving) leave(c);
    for (const c of S.cust.values()) if ((S.dismissed.get(c.d.key) || 0) >= c.d.last_at && !c.leaving) leave(c);
    S.drawDir && S.drawDir(); hud();
  }
  const TINTS = [0x7a8899, 0x9a6b4f, 0x3f6e5a, 0x8a4f6b, 0x4f5f8a, 0x6b6b6b];
  function storeExit(c) {   // من وين ما كان ⇠ للممر
    const g = c.p.g.position, s = S.byId[c.d.page_id], z = Math.abs(g.z - SZ);
    if (s && z > CW && g.x > -0.5) { const ex = s.door != null ? s.door : s.cx; return [[ex, s.fz + s.inward * 1.0], [ex, s.fz - s.inward * 0.8], [ex, SZ + (Math.random() - 0.5)]]; }
    if (g.x < 0) return [[g.x, SZ - CW + 0.6], [0.5, SZ]];
    return [[g.x, SZ]];
  }
  function toZone(c) {
    if (c.zone != null) return; const free = S.orderSpots.findIndex((_, i) => ![...S.cust.values()].some(o => o.zone === i)); if (free < 0) return;
    c.zone = free; const [zx, zz] = S.orderSpots[free]; c.route = [...storeExit(c), [0.5, SZ - CW + 0.6], [zx, SZ - CW - 0.6], [zx, zz]]; c.wait = 1e9;
  }
  function spawn(d) {
    const C = window.__hqSalesCtx, s = S.byId[d.page_id]; if (!s) return;
    const h = [...d.key].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7), female = h % 100 < 42;
    const [ex, ez] = S.ENTRY, p = C.human({ x: ex, z: ez + ((h % 7) - 3) * 0.25, rot: -Math.PI / 2, female, suit: TINTS[h % TINTS.length], shirt: 0xf1efe9 });
    const c = { d, p, tag: null, bubble: null, route: [], wait: 0, it: null, zone: null };
    c.it = { kind: "pc", pos: new C.THREE.Vector3(), radius: 2.0, label: "", action: () => openChat(c) }; C.interact.push(c.it);
    S.cust.set(d.key, c); setBubble(c);
    // 🧍 شكل بشري حقيقي (نفس شخصيات الموظفين، بس لبس عادي ومختلف لكل زبون)
    if (C.realPerson) C.realPerson(p, { id: "cust-" + d.key, female, dept: "customer" }).catch(() => {});
    const enterX = s.door != null ? s.door : s.cx + ((h % 5) - 2) * 0.35;
    c.route = [S.INSIDE, [enterX, SZ + ((h % 3) - 1) * 0.8], [enterX, s.fz + s.inward * 1.2], s.spots[h % s.spots.length]];
    if (d.ordered) c.route.push(s.spots[0]);   // اللي طالب: بيمر على الكاونتر وبعدها بيروح لركن الطلبات
  }
  function setBubble(c) {
    const C = window.__hqSalesCtx, s = S.byId[c.d.page_id], st = c.d.angry ? "angry" : c.d.ordered ? "ordered" : "normal";
    // 😠 غاضب = أحمر · ✅ طالب = أزرق/أخضر بركن الطلبات · عادي = أخضر
    if (c.tagState !== st || !c.tag) { if (c.tag) { c.p.g.remove(c.tag); freeLabel(c.tag); } c.tagState = st; c.bubbleText = null;
      const txt = st === "angry" ? `😠 غاضب · ${c.d.name} · ${s ? s.name : ""}` : st === "ordered" ? `✅ طلب #${c.d.ordered.id} · ${c.d.ordered.total}د · ${s ? s.name : ""}` : `${c.d.name} · ${s ? s.name : ""}`;
      c.tag = textSprite(txt, st === "angry" ? "#ff6b6b" : st === "ordered" ? "#7fe3a2" : "#8ff0b0"); c.tag.position.y = 2.02; c.p.g.add(c.tag); }
    c.it.label = `${c.d.angry ? "😠 زبون غاضب — " : ""}💬 احكي مع ${c.d.name} (${s ? s.name : ""})${c.d.ordered ? ` · ✅ طلب #${c.d.ordered.id}` : ""}`;
    const txt = c.d.last ? `«${c.d.last.slice(0, 38)}»` : "";
    if (c.bubbleText !== txt) { c.bubbleText = txt; if (c.bubble) { c.p.g.remove(c.bubble); freeLabel(c.bubble); c.bubble = null; }
      if (txt) { c.bubble = textSprite(txt, c.d.angry ? "#ffb3b3" : "#ffffff", 46); c.bubble.position.y = 2.2; c.p.g.add(c.bubble); } }
    if (c.d.ordered && !c.leaving && c.zone == null && c.arrived) toZone(c);
  }
  function leave(c) { if (c.leaving) return; c.leaving = true; c.zone = null; c.route = [...storeExit(c), S.INSIDE, S.ENTRY]; }
  // كل لافتة إلها خامة 1024px خاصة فيها ⇒ لازم تتحرر لما تتبدل/يطلع الزبون (كانت تتراكم بذاكرة كرت الشاشة)
  // 🏷️ اسم/كلام الزبون: نص شفاف بلا خلفية (حدود غامقة عشان ينقرأ)، صغير، وبيطلّع عليك دايماً
  function textSprite(text, color, hPx = 54) {
    const C = window.__hqSalesCtx, cv = document.createElement("canvas"), x = cv.getContext("2d"); x.font = `800 ${hPx}px Tajawal, Tahoma, Arial`;
    const w = Math.min(2048, Math.ceil(x.measureText(text).width) + 40); cv.width = w; cv.height = hPx + 30;
    x.font = `800 ${hPx}px Tajawal, Tahoma, Arial`; x.direction = "rtl"; x.textAlign = "center"; x.textBaseline = "middle"; x.lineJoin = "round";
    x.lineWidth = 9; x.strokeStyle = "rgba(0,0,0,.85)"; x.strokeText(text, w / 2, cv.height / 2); x.fillStyle = color; x.fillText(text, w / 2, cv.height / 2);
    const t = new C.THREE.CanvasTexture(cv); t.colorSpace = C.THREE.SRGBColorSpace; t.anisotropy = 4;
    const sp = new C.THREE.Sprite(new C.THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false })); const k = 0.0017; sp.scale.set(w * k, cv.height * k, 1); sp.renderOrder = 5; sp.isTag = true; return sp;
  }
  function freeLabel(l) { if (!l) return; if (!l.isSprite) l.geometry.dispose(); if (l.material.map) l.material.map.dispose(); l.material.dispose(); }
  function remove(c) {
    const C = window.__hqSalesCtx; C.scene.remove(c.p.g); c.p.gone = true; freeLabel(c.tag); freeLabel(c.bubble); c.tag = c.bubble = null;
    if (c.p.ownAvatar && C.disposeTree) { C.disposeTree(c.p.ownAvatar); c.p.ownAvatar = null; } const i = C.people.indexOf(c.p); if (i >= 0) C.people.splice(i, 1);
    const j = C.interact.indexOf(c.it); if (j >= 0) C.interact.splice(j, 1); S.cust.delete(c.d.key); S.drawDir && S.drawDir(); hud();
  }
  const faceLabel = (l, dist, g, pp) => { if (!l) return; l.visible = dist < 7 && dist > 0.9; if (l.visible && !l.isSprite) l.lookAt(pp.x, l.position.y + g.position.y, pp.z); };
  window.__hqSalesTick = (dt, pp) => {
    if (!S.built) return; const nowOn = pp.z > SZ - 60; if (nowOn !== S.onFloor) setFloor(nowOn);
    let nearDoor = false;
    for (const st of S.stores) if (st.group) st.group.visible = S.onFloor && Math.abs(pp.x - st.cx) < 34;
    for (const c of S.cust.values()) {
      const p = c.p, g = p.g; c.it.pos.set(g.position.x, 1.4, g.position.z);
      if (Math.abs(g.position.x - S.INSIDE[0] - 1.5) < 3.2 && Math.abs(g.position.z - SZ) < 2.5) nearDoor = true;
      const dist = Math.hypot(pp.x - g.position.x, pp.z - g.position.z);
      faceLabel(c.tag, dist, g, pp); faceLabel(c.bubble, dist, g, pp);
      const talking = S.chat && S.chat.key === c.d.key;
      if (c.route.length && !talking) {
        const [tx, tz] = c.route[0], dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz);
        if (d < 0.1) { c.route.shift(); if (!c.route.length) { if (c.leaving) { remove(c); continue; } c.arrived = true; c.wait = 6 + Math.random() * 10; if (c.zone != null) g.rotation.y = 0; else if (c.d.ordered) toZone(c); } }
        else { p.walkingNow = true; const k = Math.min(1, 1.15 * dt / d); g.position.x += dx * k; g.position.z += dz * k; let da = Math.atan2(dx, dz) - g.rotation.y; da = Math.atan2(Math.sin(da), Math.cos(da)); g.rotation.y += da * Math.min(1, dt * 7);
          if (!p.av) { const s = Math.sin(p.phase * 6.5); p.legL.rotation.x = s * 0.45; p.legR.rotation.x = -s * 0.45; p.arms[0].sh.rotation.x = -s * 0.35; p.arms[1].sh.rotation.x = s * 0.35; } continue; }
      }
      p.walkingNow = false;
      if (!p.av) { p.legL.rotation.x *= 0.85; p.legR.rotation.x *= 0.85; p.arms[0].sh.rotation.x *= 0.85; p.arms[1].sh.rotation.x *= 0.85; }
      if (talking) { let da = Math.atan2(pp.x - g.position.x, pp.z - g.position.z) - g.rotation.y; da = Math.atan2(Math.sin(da), Math.cos(da)); g.rotation.y += da * Math.min(1, dt * 5); p.speakingNow = false; continue; }
      if (c.d.angry && !p.av) { p.arms[0].sh.rotation.z = 0.7; p.arms[1].sh.rotation.z = -0.7; p.arms[0].el.rotation.x = p.arms[1].el.rotation.x = -1.3; p.head.rotation.y = Math.sin(p.phase * 7) * 0.25; }
      if (c.d.angry && p.av) g.rotation.y += Math.sin(p.phase * 2.2) * dt * 0.8;   // الغاضب بيتلفّت متوتّر
      if (!c.leaving && !c.d.angry && c.zone == null && (c.wait -= dt) <= 0) { const s = S.byId[c.d.page_id]; if (s) c.route = [s.spots[Math.floor(Math.random() * s.spots.length)]]; c.wait = 8 + Math.random() * 12; }
    }
    // 🚪 أبواب المتاجر: بتفتح للزبون القريب، والمدير بيفتحها/بيسكّرها بإيده (E)
    for (const d of S.doors || []) {
      let near = false; for (const c of S.cust.values()) { const q = c.p.g.position; if (Math.abs(q.x - d.x) < 1.6 && Math.abs(q.z - d.z) < 1.8) { near = true; break; } }
      if (d.manual != null && performance.now() - d.manualT > 20000 && !near) d.manual = null;
      d.want = near ? 1 : d.manual != null ? d.manual : 0; d.open += (d.want - d.open) * Math.min(1, dt * 4);
      const o = d.open * d.col.maxX - d.open * d.x, lw = (d.col.maxX - d.col.minX) / 2; d.L.position.set(d.x - lw / 2 - d.open * lw * 0.95, 0, d.z); d.R.position.set(d.x + lw / 2 + d.open * lw * 0.95, 0, d.z); d.col.disabled = d.open > 0.55;
    }
    // 🚪 باب المدخل السحّاب
    if (S.doorL) { S.doorOpen = (S.doorOpen || 0) + ((nearDoor ? 1 : 0) - (S.doorOpen || 0)) * Math.min(1, dt * 4); const o = S.doorOpen * S.EG * 0.9; S.doorL.position.z = SZ - S.EG / 2 - o; S.doorR.position.z = SZ + S.EG / 2 + o; }
  };

  // ═════════ HUD + المحادثة ═════════
  const css = document.createElement("style");
  css.textContent = `#slHud{position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:7;background:rgba(10,14,20,.85);color:#eef1f6;border:1px solid #2ee05a66;border-radius:12px;padding:6px 14px;font:600 14px Tahoma;display:none}
  #slChat{position:fixed;right:18px;top:80px;bottom:260px;width:min(420px,92vw);z-index:45;background:#0e1219f2;border:1px solid #2ee05a88;border-radius:14px;display:none;flex-direction:column;color:#eef1f6;font:14px Tahoma;direction:rtl;box-shadow:0 12px 40px rgba(0,0,0,.55)}
  #slChat header{padding:10px 12px;border-bottom:1px solid #ffffff1a;display:flex;gap:8px;align-items:center}#slChat header b{flex:1}
  #slChat .msgs{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:6px}
  #slChat .m{max-width:82%;padding:7px 10px;border-radius:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word}#slChat .in{align-self:flex-start;background:#1f2733}#slChat .out{align-self:flex-end;background:#174d2b}
  #slChat .m i{display:block;font-size:11px;opacity:.6;font-style:normal}#slChat footer{padding:8px;border-top:1px solid #ffffff1a;display:flex;flex-direction:column;gap:6px}
  #slChat textarea{width:100%;box-sizing:border-box;min-height:54px;background:#151b24;color:#fff;border:1px solid #ffffff2a;border-radius:10px;padding:8px;font:14px Tahoma;resize:vertical}
  #slChat button{background:#2ee05a;color:#06210f;border:0;border-radius:9px;padding:7px 12px;font:700 13px Tahoma;cursor:pointer}#slChat button.g{background:#232b37;color:#eef1f6}
  #slChat .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}#slChat .warn{color:#f0b54a;font-size:12px}`;
  document.head.appendChild(css);
  const hudEl = document.createElement("div"); hudEl.id = "slHud"; document.body.appendChild(hudEl);
  function hud() { hudEl.style.display = S.onFloor ? "block" : "none"; if (S.onFloor) hudEl.innerHTML = `🛍️ طابق المبيعات · <span style="color:#2ee05a">${S.cust.size} زبون بيراسل هلأ</span>${(() => { const n = [...S.cust.values()].filter(c => c.d.angry).length; const o = [...S.cust.values()].filter(c => c.d.ordered).length; return (n ? ` · <span style="color:#ff5b5b">😠 ${n} غاضب</span>` : "") + (o ? ` · <span style="color:#7fd1ff">✅ ${o} طلب مؤكد</span>` : ""); })()} · ${S.stores.length} متجر`; }
  const box = document.createElement("div"); box.id = "slChat";
  box.innerHTML = `<header><span>💬</span><b id="slTitle"></b><button class="g" id="slClose">✕</button></header><div class="msgs" id="slMsgs"></div>
    <footer><div class="row"><button class="g" id="slBot"></button><span class="warn" id="slWarn"></span></div><textarea id="slText" placeholder="اكتب ردك للزبون… (Enter للإرسال)"></textarea><div class="row"><button id="slSend">إرسال للزبون</button><label style="font-size:12px"><input type="checkbox" id="slPause" checked> وقّف البوت لما أرد</label></div></footer>`;
  document.body.appendChild(box);
  box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && e.target.id === "slText") { e.preventDefault(); send(); } if (e.key === "Escape") closeChat(); });
  box.addEventListener("keyup", (e) => e.stopPropagation());
  const $ = (id) => document.getElementById(id);
  $("slClose").onclick = () => closeChat(); $("slSend").onclick = () => send();
  $("slBot").onclick = async () => { const c = S.chat; if (!c) return; const r = await getJSON(`${API}/sales/chat/${c.d.page_id}/${c.d.sender_id}/bot`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: !c.paused }) }); if (r.ok) { c.paused = r.paused; botBtn(); } };
  function botBtn() { const c = S.chat; $("slBot").textContent = c && c.paused ? "🤖 البوت موقوف — رجّعه" : "🤖 البوت شغّال — وقّفه"; }
  async function openChat(c) {
    S.chat = { key: c.d.key, d: c.d, paused: c.d.paused }; const s = S.byId[c.d.page_id];
    $("slTitle").textContent = `${c.d.name} — ${s ? s.name : ""}${c.d.ordered ? ` · طلب #${c.d.ordered.id} (${c.d.ordered.total}د)` : ""}`;
    box.style.display = "flex"; window.__hq && window.__hq.unlock && window.__hq.unlock(); botBtn(); await loadChat(); setTimeout(() => $("slText").focus(), 50);
    clearInterval(S.chatTimer); S.chatTimer = setInterval(() => S.chat && loadChat(), 5000);
  }
  function closeChat() {
    // الزبون اللي خلّصت معه بيسحب حاله وبيطلع من المول مباشرة (وبيرجع بس إذا بعت رسالة جديدة)
    const key = S.chat && S.chat.key, c0 = key && S.cust.get(key); if (c0) { S.dismissed.set(key, Math.max(c0.d.last_at || 0, Date.now() - 1000)); S.chat = null; leave(c0); }
    box.style.display = "none"; S.chat = null; clearInterval(S.chatTimer); window.__hq && window.__hq.relock && window.__hq.relock(); }
  async function loadChat() {
    const c = S.chat; if (!c) return; const j = await getJSON(`${API}/sales/chat/${c.d.page_id}/${c.d.sender_id}`); if (!S.chat || S.chat.key !== c.key) return;
    c.paused = j.paused; botBtn(); const el = $("slMsgs"), atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
    el.innerHTML = (j.messages || []).map(m => `<div class="m ${m.dir === "in" ? "in" : "out"}">${esc(m.text)}<i>${new Date(m.at).toLocaleTimeString("ar-JO", { hour: "2-digit", minute: "2-digit" })}${m.dir === "in" ? "" : String(m.text || "").startsWith("👤") ? " · أنت" : " · البوت"}</i></div>`).join("") || `<div class="warn">ما في رسائل</div>`;
    $("slWarn").textContent = j.can_reply ? "" : "⚠️ مرّ أكثر من 24 ساعة — ميتا بتمنع الرد"; $("slSend").disabled = !j.can_reply;
    if (atEnd) el.scrollTop = el.scrollHeight;
  }
  async function send() {
    const c = S.chat, t = $("slText").value.trim(); if (!c || !t) return; $("slSend").disabled = true;
    try { const r = await getJSON(`${API}/sales/chat/${c.d.page_id}/${c.d.sender_id}/reply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t, pause: $("slPause").checked }) });
      if (r.ok) { $("slText").value = ""; await loadChat(); window.__hqSalesCtx.toast("✅ انبعتت للزبون"); } else $("slWarn").textContent = "❌ " + (r.error || "ما انبعتت"); }
    finally { $("slSend").disabled = false; }
  }
})();
