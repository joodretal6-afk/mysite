// 🌇 السطح — مصعد + صالة على سطح البرج (حديقة، ديك خشب، أضواء معلّقة، كنب، شماسي، نافورة مبيعات، موسيقى هادية، كرسي الغروب)
// API المتوقع:
//   ctx = window.__hqSalesCtx  { THREE, scene, camera, controls, M, box, label, canvasTex, interact, colliders, teleport, toast, EYE, plant?, disposeTree? }
//   window.__hq.settings().quality  → "low"|"medium"|"high"|"ultra"
//   GET /admin/f-api/hq/magic/feed → { today:{orders,sales,target}, ... }  (كل الحقول اختيارية)
// التسجيل: window.__hqMods.push({ name:"roof", init(ctx), tick(dt,t), dispose() })
//   init ببني كل اشي (مخفي لحد ما تطلع)، tick كل فريم، dispose بيشيل كل اشي.
//   window.__hqRoof = { goRoof(), goDown(), state() }
// السطح مبني على y=0 عند إزاحة RZ (نفس فكرة طابق المبيعات) والمدينة تحته غارقة لتحت ⇒ إحساس ارتفاع بدون ما نغيّر فيزياء المشي.
(function () {
  "use strict";
  const API = "/admin/f-api/hq";
  const RX = 0, RZ = -400, W = 30, D = 22;                 // مركز السطح وأبعاده
  const X0 = RX - W / 2, X1 = RX + W / 2, Z0 = RZ - D / 2, Z1 = RZ + D / 2;
  const ELEV = { x: -25.6, z: 7.5 };                          // باب المصعد بالاستقبال (جنب الجدار الغربي)
  const S = { C: null, on: false, group: null, objs: [], cols: [], its: [], btn: null, fade: null, seated: false, seat: null,
    jets: null, jetN: 0, jetH: 1, jetTarget: 1, drops: null, bulbs: null, sky: null, pending: null, timer: 0, feedT: 0,
    music: null, lights: [], low: true, mat: null, ret: null, ripple: null, t: 0, today: null };

  function q() { try { return (window.__hq && window.__hq.settings && window.__hq.settings().quality) || "low"; } catch { return "low"; } }

  // ═════════ بناء ═════════
  function init(ctx) {
    if (S.group) return; S.C = ctx; const { THREE, scene } = ctx, Q = q(); S.low = Q === "low";
    const G = new THREE.Group(); G.visible = false; G.name = "hq-roof"; scene.add(G); S.group = G;
    // 🗺️ الخريطة المصغّرة فوق السطح (منسلسل مع الطوابق الثانية)
    S.prevAlt = window.__hqMapAlt; S.alt = (x, z) => Math.abs(z - RZ) < 200 ? { b: [RX - W / 2 - 2, RX + W / 2 + 2, RZ - D / 2 - 2, RZ + D / 2 + 2], rooms: [{ id: "roof", name: "🌇 السطح", x0: RX - W / 2, x1: RX + W / 2, z0: RZ - D / 2, z1: RZ + D / 2, color: "#7a5a3a" }] } : (S.prevAlt ? S.prevAlt(x, z) : null);
    window.__hqMapAlt = S.alt;
    const keep = (o) => { S.objs.push(o); return o; };
    const mesh = (geo, mat, x, y, z, p = G) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); p.add(m); return m; };   // ⚡ الظلال ما بتتحدث تلقائياً — بدون cast/receive إلا للأرضية
    const mat = (o) => keep(new THREE.MeshStandardMaterial(o));
    const geo = (g) => keep(g);
    const wood = mat({ color: 0x9a6a3e, roughness: 0.8 }), woodD = mat({ color: 0x6b4526, roughness: 0.85 });
    const stone = mat({ color: 0xcfc6b6, roughness: 0.9 }), soil = mat({ color: 0x3b2a1c, roughness: 1 });
    const leaf = mat({ color: 0x4f8a3c, roughness: 0.9 }), leaf2 = mat({ color: 0x6aa84f, roughness: 0.9 });
    const fabric = mat({ color: 0xe9dcc4, roughness: 0.95 }), cushion = mat({ color: 0xd9824a, roughness: 0.95 });
    const glass = mat({ color: 0xbfe6ff, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1, depthWrite: false });
    const metal = mat({ color: 0x2b2b30, roughness: 0.4, metalness: 0.7 });
    const water = mat({ color: 0x6fd3ff, emissive: 0x1a6a9a, emissiveIntensity: 0.5, transparent: true, opacity: 0.8, roughness: 0.1 });
    const umb = [mat({ color: 0xf2efe6, roughness: 0.9 }), mat({ color: 0xc8553d, roughness: 0.9 }), mat({ color: 0x2a9d8f, roughness: 0.9 })];

    // 🌅 سماء الغروب (قبة) — بتظهر بس على السطح
    const skyTex = keep(ctx.canvasTex(16, 512, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#1d1f4a"); g.addColorStop(0.35, "#5b3a7a"); g.addColorStop(0.55, "#e0679a"); g.addColorStop(0.68, "#ff9f5a"); g.addColorStop(0.75, "#ffd27a"); g.addColorStop(1, "#2a1a30");
      c.fillStyle = g; c.fillRect(0, 0, w, h); }));
    const sky = mesh(geo(new THREE.SphereGeometry(260, 32, 16)), mat({ map: skyTex, side: THREE.BackSide, fog: false }), RX, -40, RZ);
    sky.material.emissive = new THREE.Color(0xffffff); sky.material.emissiveMap = skyTex; sky.material.emissiveIntensity = 0.9; sky.castShadow = sky.receiveShadow = false; S.sky = sky;
    // ☀️ الشمس
    const sun = mesh(geo(new THREE.CircleGeometry(14, 32)), new THREE.MeshBasicMaterial({ color: 0xffc070, fog: false }), RX, 8, RZ - 230); keep(sun.material); sun.castShadow = false;

    // 🏙️ الأفق: مباني غارقة تحت مستوى السطح (instanced)
    const NB = S.low ? 160 : Q === "medium" ? 320 : 520;
    const bGeo = geo(new THREE.BoxGeometry(1, 1, 1)); bGeo.translate(0, 0.5, 0);
    const bMat = mat({ color: 0x2a2f45, emissive: 0xffb36b, emissiveIntensity: 0.06, roughness: 0.8 });
    const city = new THREE.InstancedMesh(bGeo, bMat, NB); const m4 = new THREE.Matrix4(), pq = new THREE.Quaternion(), ps = new THREE.Vector3(), pv = new THREE.Vector3();
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const col = new THREE.Color();
    for (let i = 0; i < NB; i++) { const a = rnd() * Math.PI * 2, r = 45 + rnd() * 170, h = 20 + rnd() * rnd() * 70, w = 4 + rnd() * 9;
      pv.set(RX + Math.cos(a) * r, -95, RZ + Math.sin(a) * r); ps.set(w, h, w * (0.7 + rnd() * 0.6)); m4.compose(pv, pq, ps); city.setMatrixAt(i, m4);
      col.setHSL(0.62 + rnd() * 0.08, 0.25, 0.18 + rnd() * 0.15); city.setColorAt(i, col); }
    city.instanceMatrix.needsUpdate = true; if (city.instanceColor) city.instanceColor.needsUpdate = true; G.add(city); keep(city);
    // نوافذ مضيئة (نقاط)
    const NW = S.low ? 600 : 2200, wp = new Float32Array(NW * 3);
    for (let i = 0; i < NW; i++) { const a = rnd() * Math.PI * 2, r = 45 + rnd() * 170; wp[i * 3] = RX + Math.cos(a) * r; wp[i * 3 + 1] = -95 + rnd() * 70; wp[i * 3 + 2] = RZ + Math.sin(a) * r; }
    const wg = geo(new THREE.BufferGeometry()); wg.setAttribute("position", new THREE.BufferAttribute(wp, 3));
    G.add(new THREE.Points(wg, keep(new THREE.PointsMaterial({ color: 0xffd08a, size: 0.9, sizeAttenuation: true, fog: false }))));

    // 🏢 جسم البرج تحت السطح + أرضية السطح
    mesh(geo(new THREE.BoxGeometry(W + 1, 100, D + 1)), stone, RX, -50.05, RZ).receiveShadow = true;
    const deck = mesh(geo(new THREE.BoxGeometry(W - 10, 0.12, D - 8)), wood, RX + 2, 0.06, RZ); deck.castShadow = false; deck.receiveShadow = !S.low;
    for (let i = 0; i < 12; i++) mesh(geo(new THREE.BoxGeometry(W - 10, 0.01, 0.04)), woodD, RX + 2, 0.125, RZ - (D - 8) / 2 + 0.55 + i * ((D - 8) / 12)).castShadow = false;

    // 🧱 حافة زجاجية + colliders (ما في وقوع)
    const rail = (w, d, x, z) => { mesh(geo(new THREE.BoxGeometry(w, 1.15, d)), glass, x, 0.6, z).castShadow = false; mesh(geo(new THREE.BoxGeometry(w + 0.05, 0.08, d + 0.05)), metal, x, 1.2, z);
      const c = { minX: x - w / 2 - 0.15, maxX: x + w / 2 + 0.15, minZ: z - d / 2 - 0.15, maxZ: z + d / 2 + 0.15 }; ctx.colliders.push(c); S.cols.push(c); };
    rail(W, 0.08, RX, Z0); rail(W, 0.08, RX, Z1); rail(0.08, D, X0, RZ); rail(0.08, D, X1, RZ);
    const solid = (cx, cz, w, d) => { const c = { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 }; ctx.colliders.push(c); S.cols.push(c); };

    // 🪴 أحواض نباتات على الأطراف
    const planter = (x, z, w, d) => { mesh(geo(new THREE.BoxGeometry(w, 0.7, d)), woodD, x, 0.35, z); mesh(geo(new THREE.BoxGeometry(w - 0.12, 0.05, d - 0.12)), soil, x, 0.7, z).castShadow = false;
      const n = Math.max(2, Math.round(Math.max(w, d) / 1.2)); for (let i = 0; i < n; i++) { const f = (i + 0.5) / n;
        const px = w > d ? x - w / 2 + f * w : x, pz = w > d ? z : z - d / 2 + f * d; mesh(geo(new THREE.SphereGeometry(0.42 + (i % 3) * 0.08, 10, 8)), i % 2 ? leaf : leaf2, px, 1.05, pz); }
      solid(x, z, w, d); };
    planter(RX, Z0 + 0.7, W - 4, 0.9); planter(RX, Z1 - 0.7, W - 4, 0.9); planter(X1 - 0.7, RZ, 0.9, D - 6);
    // شجيرات زيتون صغيرة
    for (const [x, z] of [[X0 + 3, Z0 + 2.5], [X0 + 3, Z1 - 2.5], [X1 - 2.5, Z0 + 2.5], [X1 - 2.5, Z1 - 2.5]]) {
      mesh(geo(new THREE.CylinderGeometry(0.5, 0.4, 0.8, 12)), stone, x, 0.4, z); mesh(geo(new THREE.CylinderGeometry(0.06, 0.09, 1.4, 6)), woodD, x, 1.4, z); mesh(geo(new THREE.IcosahedronGeometry(0.9, 1)), leaf, x, 2.3, z); solid(x, z, 1, 1); }

    // 🛋️ كنب + طاولات + شماسي
    const sofa = (x, z, rot) => { const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; G.add(g);
      mesh(geo(new THREE.BoxGeometry(2.4, 0.42, 0.9)), fabric, 0, 0.32, 0, g); mesh(geo(new THREE.BoxGeometry(2.4, 0.6, 0.2)), fabric, 0, 0.7, -0.38, g);
      for (const dx of [-0.6, 0.6]) mesh(geo(new THREE.BoxGeometry(1.1, 0.14, 0.75)), cushion, dx, 0.6, 0.05, g);
      const c = Math.abs(Math.sin(rot)) > 0.5; solid(x, z, c ? 1 : 2.5, c ? 2.5 : 1); };
    const umbrella = (x, z, m) => { mesh(geo(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6)), metal, x, 1.3, z); mesh(geo(new THREE.ConeGeometry(1.8, 0.6, 8, 1, true)), m, x, 2.75, z).material.side = THREE.DoubleSide;
      mesh(geo(new THREE.CylinderGeometry(0.45, 0.45, 0.05, 16)), wood, x, 0.62, z); mesh(geo(new THREE.CylinderGeometry(0.06, 0.06, 0.6, 6)), metal, x, 0.3, z); solid(x, z, 0.9, 0.9); };
    for (const [ux, uz, i] of [[RX - 6, RZ - 4.5, 0], [RX + 1, RZ - 4.5, 1], [RX + 8, RZ + 4, 2]]) { umbrella(ux, uz, umb[i]); sofa(ux, uz - 1.6, 0); sofa(ux, uz + 1.6, Math.PI); }

    // ⛲ النافورة (الماء حسب مبيعات اليوم/الهدف)
    const FX = RX - 6, FZ = RZ + 4;
    mesh(geo(new THREE.CylinderGeometry(2.0, 2.2, 0.55, 28)), stone, FX, 0.27, FZ); const pool = mesh(geo(new THREE.CylinderGeometry(1.8, 1.8, 0.05, 28)), water, FX, 0.5, FZ); pool.castShadow = false;
    mesh(geo(new THREE.CylinderGeometry(0.25, 0.35, 1.0, 12)), stone, FX, 0.9, FZ); solid(FX, FZ, 4.2, 4.2);
    S.ripple = pool;
    S.jetN = S.low ? 60 : Q === "medium" ? 140 : 260;
    const dGeo = geo(new THREE.SphereGeometry(0.045, 5, 4)); const drops = new THREE.InstancedMesh(dGeo, water, S.jetN); drops.frustumCulled = false; G.add(drops); keep(drops);
    S.drops = drops; S.dropState = new Float32Array(S.jetN * 4); for (let i = 0; i < S.jetN; i++) { S.dropState[i * 4] = Math.random(); S.dropState[i * 4 + 1] = (i / S.jetN) * Math.PI * 2 * 7; S.dropState[i * 4 + 2] = 0.2 + Math.random() * 0.4; S.dropState[i * 4 + 3] = (i % 6) / 6; }
    S.fz = { x: FX, z: FZ }; S.tmpM = m4; S.tmpV = new THREE.Vector3(); S.tmpS = new THREE.Vector3(1, 1, 1); S.tmpQ = pq;
    // لوحة النافورة
    S.fLabelCv = document.createElement("canvas"); S.fLabelCv.width = 512; S.fLabelCv.height = 128; S.fTex = keep(new THREE.CanvasTexture(S.fLabelCv));
    const fl = mesh(geo(new THREE.PlaneGeometry(2.6, 0.65)), keep(new THREE.MeshBasicMaterial({ map: S.fTex, transparent: true })), FX, 2.0, FZ - 2.3); fl.castShadow = false; fl.rotation.y = 0; S.fLabel = fl; drawFountainLabel();

    // 💡 أضواء معلّقة (instanced) بين أعمدة
    const poles = [[X0 + 1.2, Z0 + 1.6], [X1 - 1.6, Z0 + 1.6], [X1 - 1.6, Z1 - 1.6], [X0 + 1.2, Z1 - 1.6]];
    for (const [x, z] of poles) mesh(geo(new THREE.CylinderGeometry(0.06, 0.08, 3.6, 6)), metal, x, 1.8, z);
    const per = S.low ? 14 : 26, NBulb = per * 6; const bm = keep(new THREE.MeshBasicMaterial({ color: 0xffd58a }));
    const bulbs = new THREE.InstancedMesh(geo(new THREE.SphereGeometry(0.07, 6, 5)), bm, NBulb); G.add(bulbs); keep(bulbs);
    const segs = [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2], [1, 3]]; let k = 0; S.bulbBase = new Float32Array(NBulb * 3);
    const lineGeoPts = [];
    for (const [a, b] of segs) for (let i = 0; i < per; i++) { const f = (i + 0.5) / per, A = poles[a], B = poles[b];
      const x = A[0] + (B[0] - A[0]) * f, z = A[1] + (B[1] - A[1]) * f, y = 3.5 - Math.sin(f * Math.PI) * 0.7;
      pv.set(x, y, z); ps.set(1, 1, 1); m4.compose(pv, pq, ps); bulbs.setMatrixAt(k, m4); S.bulbBase[k * 3] = x; S.bulbBase[k * 3 + 1] = y; S.bulbBase[k * 3 + 2] = z; k++;
      if (i > 0) lineGeoPts.push(S.bulbBase[(k - 2) * 3], S.bulbBase[(k - 2) * 3 + 1], S.bulbBase[(k - 2) * 3 + 2], x, y, z); }
    bulbs.instanceMatrix.needsUpdate = true; S.bulbs = bulbs;
    const lg = geo(new THREE.BufferGeometry()); lg.setAttribute("position", new THREE.Float32BufferAttribute(lineGeoPts, 3)); G.add(new THREE.LineSegments(lg, keep(new THREE.LineBasicMaterial({ color: 0x222222 }))));

    // 🔆 إضاءة: دافئة للغروب (أضواء حقيقية بس على غير low)
    // ⚡ عدد الأضواء ثابت دايماً (ما في recompile للشيدرات بالطلوع/النزول): الضوين بالمشهد من البداية بشدّة 0، وبس الشدّة بتتغير. بدون PointLight — اللمبات emissive
    const hemi = new THREE.HemisphereLight(0xffb98a, 0x3a2a50, 0); hemi.name = "roof-hemi"; hemi.position.set(RX, 20, RZ); hemi.userData.on = S.low ? 1.2 : 0.7; scene.add(hemi); S.lights.push(hemi);
    const dl = new THREE.DirectionalLight(0xff9a5a, 0); dl.name = "roof-sun"; dl.position.set(RX, 18, RZ - 30); dl.target.position.set(RX, 0, RZ); dl.userData.on = S.low ? 1.2 : 1.8; scene.add(dl, dl.target); S.lights.push(dl, dl.target);

    // 🌇 كرسي الغروب (بيقعد الكاميرا مطلّة على الشمس)
    const SX = RX + 2, SZ_ = Z0 + 2.6;
    const ch = new THREE.Group(); ch.position.set(SX, 0, SZ_); G.add(ch);
    mesh(geo(new THREE.BoxGeometry(0.8, 0.12, 1.6)), wood, 0, 0.42, 0.2, ch); const back = mesh(geo(new THREE.BoxGeometry(0.8, 0.9, 0.1)), wood, 0, 0.8, 0.95, ch); back.rotation.x = -0.4;
    mesh(geo(new THREE.BoxGeometry(0.7, 0.08, 1.4)), cushion, 0, 0.52, 0.2, ch); solid(SX, SZ_ + 0.2, 0.9, 1.7);
    const seatIt = { kind: "pc", pos: new THREE.Vector3(SX, 1, SZ_ + 1.3), radius: 2.0, label: "🌅 اقعد على كرسي الغروب", action: () => toggleSeat() };
    S.seat = { x: SX, z: SZ_ + 0.3, it: seatIt };

    // 🛗 مصعد السطح (رجوع) + لوحة الموسيقى
    const eg = new THREE.Group(); eg.position.set(X0 + 0.25, 0, RZ); G.add(eg);
    mesh(geo(new THREE.BoxGeometry(0.3, 3.0, 2.4)), metal, 0, 1.5, 0, eg); mesh(geo(new THREE.BoxGeometry(0.05, 2.4, 1.6)), mat({ color: 0xc9a96e, metalness: 0.9, roughness: 0.25 }), 0.17, 1.2, 0, eg);
    const sign = ctx.label ? ctx.label("🛗 المصعد", 1.6, 0.4) : null; if (sign) { sign.position.set(X0 + 0.45, 2.75, RZ); sign.rotation.y = Math.PI / 2; G.add(sign); }
    const welcome = ctx.label ? ctx.label("🌇 أهلا بالسطح", 3, 0.6) : null; if (welcome) { welcome.position.set(X0 + 0.45, 3.4, RZ); welcome.rotation.y = Math.PI / 2; G.add(welcome); }
    const downIt = { kind: "pc", pos: new THREE.Vector3(X0 + 1.0, 1.4, RZ), radius: 2.2, label: "🛗 انزل للمكتب", action: () => goDown() };
    const musIt = { kind: "pc", pos: new THREE.Vector3(RX + 8, 1, RZ + 4), radius: 2.6, label: "🎶 شغّل/وقّف الموسيقى الهادية", action: () => toggleMusic() };
    // سمّاعة خشب جنب الكنب
    mesh(geo(new THREE.BoxGeometry(0.45, 0.9, 0.45)), woodD, RX + 10.4, 0.45, RZ + 4); mesh(geo(new THREE.CircleGeometry(0.15, 16)), metal, RX + 10.4, 0.6, RZ + 3.77).rotation.y = Math.PI;
    S.roofIts = [seatIt, downIt, musIt];

    // 🛗 باب المصعد بالمبنى (الاستقبال) — ظاهر دايما
    const eh = new THREE.Group(); eh.position.set(ELEV.x, 0, ELEV.z); ctx.scene.add(eh); S.hqElev = eh;
    mesh(geo(new THREE.BoxGeometry(0.3, 3.0, 2.4)), metal, 0, 1.5, 0, eh); mesh(geo(new THREE.BoxGeometry(0.05, 2.4, 1.6)), mat({ color: 0xc9a96e, metalness: 0.9, roughness: 0.25 }), 0.17, 1.2, 0, eh);
    mesh(geo(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 12)), mat({ color: 0xffb347, emissive: 0xff9a2a, emissiveIntensity: 1.2 }), 0.2, 1.3, 1.0, eh).rotation.z = Math.PI / 2;
    const s2 = ctx.label ? ctx.label("🌇 للسطح", 1.4, 0.38) : null; if (s2) { s2.position.set(0.2, 2.75, 0); s2.rotation.y = Math.PI / 2; eh.add(s2); }
    const upIt = { kind: "pc", pos: new THREE.Vector3(ELEV.x + 0.9, 1.4, ELEV.z), radius: 2.2, label: "🛗 اطلع على السطح 🌇", action: () => goRoof() };
    ctx.interact.push(upIt); S.its.push(upIt);

    // HUD
    const fade = document.createElement("div"); fade.style.cssText = "position:fixed;inset:0;background:#120b1e;opacity:0;pointer-events:none;transition:opacity .45s;z-index:9998"; document.body.appendChild(fade); S.fade = fade;
    const tb = document.getElementById("topbar"); if (tb) { const b = document.createElement("button"); b.id = "roofBtn"; b.textContent = "🌇 السطح"; b.title = "مصعد السطح"; if (tb.firstElementChild) b.className = tb.querySelector("button")?.className || ""; b.onclick = (e) => { e.stopPropagation(); S.on ? goDown() : goRoof(); }; tb.appendChild(b); S.btn = b; }
    if (ctx.renderer || (window.__hq && window.__hq.renderer)) try { (ctx.renderer || window.__hq.renderer).shadowMap.needsUpdate = true; } catch {}
    addEventListener("hq-feed", onFeed); loadFeed();   // النافورة بتعرف مبيعات اليوم من أول لحظة
    window.__hqRoof = { goRoof, goDown, state: () => ({ on: S.on, seated: S.seated, music: !!S.music, today: S.today }) };
  }

  function drawFountainLabel() {
    const c = S.fLabelCv.getContext("2d"), t = S.today; c.clearRect(0, 0, 512, 128);
    c.fillStyle = "rgba(20,12,30,.72)"; c.beginPath(); (c.roundRect ? c.roundRect(4, 4, 504, 120, 24) : c.rect(4, 4, 504, 120)); c.fill();
    c.fillStyle = "#ffd58a"; c.font = "bold 34px sans-serif"; c.textAlign = "center"; c.direction = "rtl";
    if (t && t.sales != null) { const pct = t.target ? Math.round((t.sales / t.target) * 100) : null;
      c.fillText(`⛲ مبيعات اليوم: ${Number(t.sales).toLocaleString("ar")}`, 256, 52); c.font = "26px sans-serif"; c.fillStyle = "#fff";
      c.fillText(pct != null ? `من الهدف ${Number(t.target).toLocaleString("ar")} — ${pct}%` : `${t.orders ?? 0} طلب اليوم`, 256, 96); }
    else { c.fillText("⛲ نافورة المبيعات", 256, 52); c.font = "24px sans-serif"; c.fillStyle = "#fff"; c.fillText("ما في بيانات مبيعات لليوم لسا", 256, 94); }
    S.fTex.needsUpdate = true;
  }

  // 🔗 الفيد مشترك: hq-magic بيجيبه مرة وبيبثّه (window.__hqFeed + حدث hq-feed). لو magic مش شغّال، بنجيبه بنفسنا
  function onFeed(e) { if (S.C) applyFeed(e.detail); }
  async function loadFeed() {
    const sh = window.__hqFeed; if (sh && sh.data && Date.now() - sh.at < 30000) return applyFeed(sh.data);
    try { const r = await fetch(`${API}/magic/feed`, { credentials: "same-origin" }); if (!r.ok) return; applyFeed(await r.json()); } catch {}
  }
  function applyFeed(j) {
    try { const t = j && j.today;
      if (t && typeof t === "object") { S.today = { orders: Number(t.orders) || 0, sales: Number(t.sales) || 0, target: Number(t.target) || 0 };
        const ratio = S.today.target > 0 ? S.today.sales / S.today.target : (S.today.sales > 0 ? 0.5 : 0);
        S.jetTarget = 0.35 + Math.min(1.4, ratio) * 2.4; } else { S.today = null; S.jetTarget = 0.35; }
      drawFountainLabel(); } catch {}
  }

  // ═════════ تنقّل ═════════
  function fadeThen(fn) { if (S.pending) return; S.fade.style.opacity = "1"; S.pending = setTimeout(() => { S.pending = null; try { fn(); } catch (e) { console.warn("roof", e); } S.fade.style.opacity = "0"; }, 480); }
  function goRoof() {
    if (S.on || !S.C) return; const C = S.C;
    fadeThen(() => { S.on = true; S.group.visible = true; for (const l of S.lights) if (l.isLight) l.intensity = l.userData.on; for (const it of S.roofIts) C.interact.push(it);
      C.teleport(X0 + 2.2, RZ, -Math.PI / 2); if (S.btn) S.btn.textContent = "🛗 انزل"; loadFeed(); S.feedT = 0;
      try { if (window.__hq.renderer) window.__hq.renderer.shadowMap.needsUpdate = true; } catch {}
      C.toast("🌇 وصلت السطح! اقعد على كرسي الغروب، أو شغّل الموسيقى 🎶"); });
  }
  function goDown() {
    if (!S.on || !S.C) return; const C = S.C;
    fadeThen(() => { standUp(true); S.on = false; S.group.visible = false; for (const l of S.lights) if (l.isLight) l.intensity = 0; for (const it of S.roofIts) { const i = C.interact.indexOf(it); if (i >= 0) C.interact.splice(i, 1); }
      C.teleport(ELEV.x + 1.6, ELEV.z, -Math.PI / 2); if (S.btn) S.btn.textContent = "🌇 السطح"; C.toast("🛗 رجعت للمكتب"); });
  }
  function toggleSeat() { S.seated ? standUp() : sitDown(); }
  function sitDown() { const C = S.C, o = C.controls.getObject(); S.seated = true; S.seat.it.label = "🚶 قوم عن الكرسي";
    o.position.set(S.seat.x, 1.1, S.seat.z); C.camera.rotation.set(0.05, 0, 0); C.toast("🌅 استمتع بالغروب… اكبس E لتقوم"); }
  function standUp(silent) { if (!S.seated) return; S.seated = false; S.seat.it.label = "🌅 اقعد على كرسي الغروب";
    const o = S.C.controls.getObject(); o.position.set(S.seat.x, S.C.EYE || 1.65, S.seat.z + 1.4); if (!silent) S.C.toast("🚶 قمت"); }

  // 🎶 موسيقى ambient pad (WebAudio فقط)
  function toggleMusic() {
    if (S.music) { stopMusic(); S.C.toast("🔇 وقّفت الموسيقى"); return; }
    try { const AC = window.AudioContext || window.webkitAudioContext; const ac = new AC(); const master = ac.createGain(); master.gain.value = 0; master.connect(ac.destination);
      const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900; lp.Q.value = 0.6; lp.connect(master);
      const lfo = ac.createOscillator(), lfoG = ac.createGain(); lfo.frequency.value = 0.07; lfoG.gain.value = 350; lfo.connect(lfoG).connect(lp.frequency); lfo.start();
      const CH = [[220, 261.63, 329.63, 392], [174.61, 220, 261.63, 329.63], [196, 246.94, 293.66, 369.99], [164.81, 207.65, 246.94, 329.63]];
      const voices = []; for (let i = 0; i < 4; i++) for (const det of [-6, 6]) { const o = ac.createOscillator(), g = ac.createGain(); o.type = i === 0 ? "sine" : "triangle"; o.detune.value = det; o.frequency.value = CH[0][i]; g.gain.value = 0.05; o.connect(g).connect(lp); o.start(); voices.push({ o, i }); }
      master.gain.linearRampToValueAtTime(0.5, ac.currentTime + 3);
      let ci = 0; const step = () => { ci = (ci + 1) % CH.length; const t = ac.currentTime; for (const v of voices) { v.o.frequency.cancelScheduledValues(t); v.o.frequency.setValueAtTime(v.o.frequency.value, t); v.o.frequency.linearRampToValueAtTime(CH[ci][v.i], t + 2.5); } };
      S.music = { ac, master, iv: setInterval(step, 8000) }; S.C.toast("🎶 موسيقى هادية… استرخِ");
    } catch (e) { S.C.toast("ما قدرت أشغل الصوت"); }
  }
  function stopMusic() { const m = S.music; if (!m) return; S.music = null; clearInterval(m.iv); try { m.master.gain.linearRampToValueAtTime(0, m.ac.currentTime + 0.8); } catch {} setTimeout(() => { try { m.ac.close(); } catch {} }, 900); }

  // ═════════ كل فريم ═════════
  function tick(dt) {
    if (!S.group) return; S.t += dt;
    if (!S.on) return;
    const C = S.C, o = C.controls.getObject();
    if (S.seated) { o.position.set(S.seat.x, 1.1, S.seat.z); }
    else if (o.position.z > RZ + 200 || o.position.z < RZ - 200) { /* خرج بطريقة ثانية (teleport/خريطة) */ S.on = false; S.group.visible = false; for (const it of S.roofIts) { const i = C.interact.indexOf(it); if (i >= 0) C.interact.splice(i, 1); } if (S.btn) S.btn.textContent = "🌇 السطح"; return; }
    else { // أمان إضافي: ضمن حدود السطح
      if (o.position.x < X0 + 0.5) o.position.x = X0 + 0.5; if (o.position.x > X1 - 0.5) o.position.x = X1 - 0.5; if (o.position.z < Z0 + 0.5) o.position.z = Z0 + 0.5; if (o.position.z > Z1 - 0.5) o.position.z = Z1 - 0.5; }
    S.feedT += dt; if (S.feedT > 60) { S.feedT = 0; loadFeed(); }
    S.jetH += (S.jetTarget - S.jetH) * Math.min(1, dt * 0.8);
    // قطرات النافورة: مسار قطع مكافئ، بدون allocation
    const st = S.dropState, n = S.jetN, M4 = S.tmpM, V = S.tmpV, Sc = S.tmpS, Qt = S.tmpQ, fx = S.fz.x, fz = S.fz.z, H = S.jetH, v0 = Math.sqrt(2 * 9.8 * H), T = 2 * v0 / 9.8;
    for (let i = 0; i < n; i++) { let ph = st[i * 4] + dt / T; if (ph > 1) ph -= 1; st[i * 4] = ph; const tt = ph * T, a = st[i * 4 + 1] + st[i * 4 + 3] * 0.3, r = st[i * 4 + 2] * ph * 1.6;
      V.set(fx + Math.cos(a) * r, 1.4 + v0 * tt - 4.9 * tt * tt, fz + Math.sin(a) * r); M4.compose(V, Qt, Sc); S.drops.setMatrixAt(i, M4); }
    S.drops.instanceMatrix.needsUpdate = true;
    S.ripple.scale.setScalar(1 + Math.sin(S.t * 3) * 0.01);
    // وميض أضواء خفيف (لون المادة فقط)
    S.bulbs.material.color.setHSL(0.1, 1, 0.68 + Math.sin(S.t * 1.7) * 0.06);
  }

  function dispose() {
    const C = S.C; if (!C) return; if (window.__hqMapAlt === S.alt) window.__hqMapAlt = S.prevAlt; stopMusic(); if (S.pending) clearTimeout(S.pending);
    if (S.on) { S.seated = false; S.on = false; try { C.teleport(ELEV.x + 1.6, ELEV.z, -Math.PI / 2); } catch {} }
    for (const it of [...S.its, ...(S.roofIts || [])]) { const i = C.interact.indexOf(it); if (i >= 0) C.interact.splice(i, 1); }
    for (const c of S.cols) { const i = C.colliders.indexOf(c); if (i >= 0) C.colliders.splice(i, 1); }
    for (const g of [S.group, S.hqElev]) if (g) { g.parent && g.parent.remove(g); g.traverse(x => { if (x.geometry) x.geometry.dispose(); const m = x.material; if (m) (Array.isArray(m) ? m : [m]).forEach(mm => { mm.map && mm.map.dispose(); mm.dispose(); }); }); }
    for (const l of S.lights) { l.parent && l.parent.remove(l); try { l.dispose && l.dispose(); } catch {} } S.lights = [];
    for (const o of S.objs) try { o.dispose && o.dispose(); } catch {}
    removeEventListener("hq-feed", onFeed); S.fade && S.fade.remove(); S.btn && S.btn.remove(); delete window.__hqRoof;
    Object.assign(S, { group: null, hqElev: null, objs: [], cols: [], its: [], roofIts: [], btn: null, fade: null, C: null });
  }

  (window.__hqMods = window.__hqMods || []).push({ name: "roof", init, tick, dispose });
})();
