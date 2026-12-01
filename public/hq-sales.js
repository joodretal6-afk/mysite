// 🛍️ طابق المبيعات — كل صفحة متجر حقيقي باسمها وشكلها، والزباين اللي بيراسلوا هلأ بيمشوا لمتجرهم كأشخاص.
// وقّف جنب أي زبون واكبس E ⇠ بتنفتح محادثته الحقيقية وبترد عليه مباشرة (نفس حارس الـ24 ساعة تبع ميتا).
(function () {
  const API = "/admin/f-api/hq";
  const SZ = 400, SW = 9, DEPTH = 10, CW = 3, LOBBY = 9;   // إزاحة الطابق، عرض المتجر، عمقه، نصف عرض الممر، عرض صالة المصعد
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
    const C = window.__hqSalesCtx, { THREE, scene, M, box, label, canvasTex, interact, colliders, H } = C;
    let list = []; try { const j = await getJSON(`${API}/sales/stores`); list = j.stores || []; } catch {}
    S.stores = list; const north = list.filter((_, i) => i % 2 === 0), south = list.filter((_, i) => i % 2 === 1);
    const LEN = Math.max(north.length, south.length, 2) * SW; S.LEN = LEN;
    const X0 = -LOBBY, X1 = LEN, Z0 = SZ - CW - DEPTH, Z1 = SZ + CW + DEPTH; S.b = [X0, X1, Z0, Z1];
    const lights = [];

    // 🏬 الممر والصالة: أرضية حجر، سقف، جدران خارجية
    const stone = M.marbleChk || M.tiles;
    C.floor(X0, X1, SZ - CW, SZ + CW, stone); C.floor(X0, 0, Z0, Z1, stone);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, Z1 - Z0), M.ceiling); ceil.rotation.x = Math.PI / 2; ceil.position.set((X0 + X1) / 2, H, (Z0 + Z1) / 2); scene.add(ceil);
    for (const [a, b, z] of [[X0, X1, Z0 - 0.1], [X0, X1, Z1 + 0.1]]) box(b - a, H, 0.2, M.wall, (a + b) / 2, H / 2, z, { collide: true });
    for (const [x] of [[X0 - 0.1], [X1 + 0.1]]) box(0.2, H, Z1 - Z0, M.wall, x, H / 2, (Z0 + Z1) / 2, { collide: true });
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
      x.textAlign = "right"; x.font = "38px Tahoma"; S.stores.forEach((s, i) => { const n = [...S.cust.values()].filter(c => c.d.page_id === s.id).length; x.fillStyle = "#eef1f6"; x.fillText(`${KIND[s.kind].icon} ${s.name}`, w - 40, 170 + i * 70); x.textAlign = "left"; x.fillStyle = n ? "#2ee05a" : "#7d8794"; x.fillText(n ? `${n} زبون هلأ` : "—", 40, 170 + i * 70); x.textAlign = "right"; });
      dirT.needsUpdate = true; };

    // 🏪 المتاجر
    const place = (s, idx, side) => {
      const x0 = idx * SW, x1 = x0 + SW, cx = (x0 + x1) / 2, fz = side > 0 ? SZ + CW : SZ - CW, bz = side > 0 ? SZ + CW + DEPTH : SZ - CW - DEPTH, k = KIND[s.kind] || KIND.general;
      const inward = side > 0 ? 1 : -1, mid = (fz + bz) / 2;
      const flM = new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, (x, w, h) => { x.fillStyle = k.floor; x.fillRect(0, 0, w, h); x.strokeStyle = "rgba(0,0,0,.08)"; x.lineWidth = 3; for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(i * w / 4, 0); x.lineTo(i * w / 4, h); x.stroke(); x.beginPath(); x.moveTo(0, i * h / 4); x.lineTo(w, i * h / 4); x.stroke(); } }, [SW / 2, DEPTH / 2]), roughness: 0.45 });
      C.floor(x0, x1, Math.min(fz, bz), Math.max(fz, bz), flM);
      // جدران جانبية + خلفية بلون المتجر
      const wallM = new THREE.MeshStandardMaterial({ color: new THREE.Color(k.color).lerp(new THREE.Color(0xffffff), 0.72), roughness: 0.85 });
      box(0.2, H, DEPTH, M.wall, x0, H / 2, mid, { collide: true }); if (idx === (side > 0 ? north.length : south.length) - 1) box(0.2, H, DEPTH, M.wall, x1, H / 2, mid, { collide: true });
      box(SW, H, 0.2, wallM, cx, H / 2, bz, { collide: true });
      // واجهة زجاج مع باب بالنص (3م)
      for (const [a, b] of [[x0, cx - 1.5], [cx + 1.5, x1]]) { box(b - a, 2.6, 0.06, M.glass, (a + b) / 2, 1.3, fz, { collide: true, cast: false }); box(b - a, 0.08, 0.1, M.black, (a + b) / 2, 0.04, fz); }
      box(SW, H - 2.6, 0.18, M.walnut, cx, 2.6 + (H - 2.6) / 2, fz);
      // 🪧 اللافتة: اسم المتجر كبير وواضح، مضيء، بلون المتجر
      const signT = canvasTex(1024, 192, (x, w, h) => { const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, "#0f1218"); g.addColorStop(0.5, "#1a1f29"); g.addColorStop(1, "#0f1218"); x.fillStyle = g; x.fillRect(0, 0, w, h);
        x.fillStyle = k.color; x.fillRect(0, h - 14, w, 14); x.textAlign = "center"; x.textBaseline = "middle"; x.direction = "rtl"; x.fillStyle = "#fff"; x.font = "800 96px Tahoma"; x.shadowColor = k.color; x.shadowBlur = 24; x.fillText(`${s.name} ${k.icon}`, w / 2, h / 2 - 6); });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(SW - 0.6, (SW - 0.6) * 192 / 1024), new THREE.MeshStandardMaterial({ map: signT, emissive: 0xffffff, emissiveMap: signT, emissiveIntensity: 1.1, roughness: 0.4 }));
      sign.position.set(cx, 3.0, fz - inward * 0.11); sign.rotation.y = side > 0 ? Math.PI : 0; scene.add(sign);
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
        x.textAlign = "center"; x.fillStyle = "#2ee05a"; x.font = "700 40px Tahoma"; x.fillText(`اليوم: ${s.today?.orders || 0} طلب · ${s.today?.sales || 0} د`, w / 2, h - 34); boardT.needsUpdate = true; };
      s.drawBoard();
      // 🧀 بضاعة حسب نوع المتجر
      const shelfZ = bz - inward * 0.45;
      for (const sx of [-3.0, 3.0]) { box(2.2, 2.0, 0.5, M.walnut, cx + sx, 1.0, shelfZ, { collide: true }); for (let r = 0; r < 4; r++) box(2.2, 0.04, 0.52, M.marble, cx + sx, 0.25 + r * 0.5, shelfZ - inward * 0.01); }
      goods(C, s.kind, cx, shelfZ, inward, cz);
      // باب: نقطة الوقوف قدام الكاونتر وأماكن التسوّق
      s.cx = cx; s.fz = fz; s.bz = bz; s.inward = inward; s.x0 = x0; s.x1 = x1;
      s.spots = [[cx - 1.2, cz - inward * 1.0], [cx + 1.2, cz - inward * 1.0], [cx - 3.0, shelfZ - inward * 1.1], [cx + 3.0, shelfZ - inward * 1.1], [cx - 2.6, fz + inward * 2.0], [cx + 2.6, fz + inward * 2.2]];
      S.byId[s.id] = s;
    };
    north.forEach((s, i) => place(s, i, 1)); south.forEach((s, i) => place(s, i, -1));
    // نباتات بالصالة
    for (const [x, z] of [[X0 + 1, Z0 + 1], [X0 + 1, Z1 - 1], [-1, Z0 + 1], [-1, Z1 - 1]]) C.plant(x, z, 1.2);
    // الأضواء بتشتغل بس لما تكون بالطابق (أداء)
    S.lights = lights; lights.forEach(l => l.visible = false);
    S.drawDir();
    window.__hqMapAlt = (x, z) => z > SZ - 60 ? { b: S.b, rooms: [{ id: "corridor", name: "الممر", x0: X0, x1: X1, z0: SZ - CW, z1: SZ + CW }, { id: "reception", name: "المصعد", x0: X0, x1: 0, z0: Z0, z1: Z1 },
      ...S.stores.filter(s => s.cx != null).map(s => ({ id: "store", name: s.name, color: KIND[s.kind].color + "99", x0: s.x0, x1: s.x1, z0: Math.min(s.fz, s.bz), z1: Math.max(s.fz, s.bz) }))],
      people: [...S.cust.values()].map(c => ({ x: c.p.g.position.x, z: c.p.g.position.z, hit: S.chat && S.chat.key === c.d.key, color: c.d.angry ? "#ff4d4d" : "#2ee05a" })) } : null;
    poll(); setInterval(poll, 20000); setInterval(refreshStores, 60000);
  }

  function goods(C, kind, cx, shelfZ, inward, cz) {
    const { THREE, box, scene } = C;
    const mat = (c, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const tin = mat(0xc9ccd1, 0.3), tin2 = mat(0xb8bcc2, 0.35);
    const cyl = (r, h, m, x, y, z, rx = 0) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), m); o.position.set(x, y, z); o.rotation.x = rx; o.castShadow = true; scene.add(o); return o; };
    if (kind === "cheese") {
      const white = mat(0xf7f3e8, 0.7), yellow = mat(0xf2d36b, 0.55), rind = mat(0xd9a441, 0.5);
      for (const sx of [-3.0, 3.0]) for (let r = 0; r < 4; r++) for (let i = 0; i < 5; i++) {
        const x = cx + sx - 0.85 + i * 0.42, y = 0.27 + r * 0.5, z = shelfZ - inward * 0.05;
        if (r % 2) cyl(0.12, 0.3, tin, x, y + 0.15, z); else box(0.3, 0.16, 0.3, (i + r) % 3 ? white : yellow, x, y + 0.08, z);
      }
      // ثلاجة عرض قدام الكاونتر: قوالب جبنة بيضاء ونابلسية
      box(3.6, 0.85, 0.9, mat(0xeef3f6, 0.3), cx, 0.43, cz - inward * 0.85, { collide: true });
      box(3.6, 0.5, 0.9, C.M.glass, cx, 1.1, cz - inward * 0.85, { cast: false });
      for (let i = 0; i < 7; i++) box(0.36, 0.14, 0.26, i % 2 ? white : yellow, cx - 1.45 + i * 0.48, 0.93, cz - inward * 0.85);
      for (let i = 0; i < 3; i++) { const w = cyl(0.26, 0.14, rind, cx - 1.6 + i * 0.6, 1.1, cz + 0.02, 0); w.rotation.z = Math.PI / 2; w.position.y = 1.31; }
    } else if (kind === "detergent") {
      // جالونات 20 لتر (أزرق/أخضر/أبيض) على الرفوف وعلى طبليات على الأرض
      const cols = [0x2f7fd0, 0x3fb68a, 0xf2f4f6, 0x8a5fc9], gal = (m, x, y, z, s = 1) => { box(0.26 * s, 0.38 * s, 0.2 * s, m, x, y + 0.19 * s, z); box(0.08 * s, 0.07 * s, 0.05 * s, mat(0x222222, 0.4), x - 0.06 * s, y + 0.41 * s, z); };
      for (const sx of [-3.0, 3.0]) for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) gal(mat(cols[(i + r) % cols.length], 0.35), cx + sx - 0.9 + i * 0.36, 0.27 + r * 0.5, shelfZ - inward * 0.05, 0.8);
      for (const px of [-1.6, 1.6]) { box(1.1, 0.12, 1.1, mat(0x9a7a4f, 0.8), cx + px, 0.06, cz - inward * 1.6, { collide: true }); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let l = 0; l < 2; l++) gal(mat(cols[(a + b + l) % 3], 0.35), cx + px - 0.34 + a * 0.34, 0.12 + l * 0.4, cz - inward * (1.6 - 0.3 + b * 0.3), 1); }
    } else {
      const cols = kind === "oil" ? [0x6f8a2a, 0xa3b34a, 0x2f4a1a] : kind === "honey" ? [0xe39a2a, 0xf0b54a, 0xc27a18] : kind === "roastery" ? [0x5a3a22, 0x7a5232, 0x3a2414] : kind === "meat" ? [0xb5473f, 0xe8ddd4, 0x8a2e28] : [0x4f97c2, 0xe9c46a, 0xd96c4a, 0x6bbf8a];
      for (const sx of [-3.0, 3.0]) for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) {
        const x = cx + sx - 0.9 + i * 0.36, y = 0.27 + r * 0.5, z = shelfZ - inward * 0.05, m = mat(cols[(i + r) % cols.length], 0.45);
        if (kind === "oil" || kind === "honey") cyl(0.08, 0.3, m, x, y + 0.15, z); else box(0.26, 0.3, 0.22, m, x, y + 0.15, z);
      }
      for (let i = 0; i < 4; i++) box(0.4, 0.3, 0.3, mat(cols[i % cols.length], 0.5), cx - 1.2 + i * 0.8, 1.2, cz);
    }
  }

  // ═════════ التنقّل بين الطوابق ═════════
  function goSales() { const C = window.__hqSalesCtx; C.teleport(-6.5, SZ, -Math.PI / 2); setFloor(true); C.toast("🛗 وصلت طابق المبيعات"); }
  function goHQ() { const C = window.__hqSalesCtx; C.teleport(-16.5, C.reception.z0 + 2.2, Math.PI); setFloor(false); C.toast("🛗 رجعت لمقر الشركة"); }
  function setFloor(on) { S.onFloor = on; (S.lights || []).forEach(l => l.visible = on); hud(); }
  window.__hqSales = { goSales, goHQ, state: () => ({ stores: S.stores.length, customers: S.cust.size, onFloor: S.onFloor, chat: S.chat && S.chat.key }), openChat: (key) => { const c = S.cust.get(key); if (c) openChat(c); } };

  // ═════════ الزباين ═════════
  async function refreshStores() { try { const j = await getJSON(`${API}/sales/stores`); for (const n of j.stores || []) { const s = S.byId[n.id]; if (s) { s.prices = n.prices; s.today = n.today; s.drawBoard && s.drawBoard(); } } } catch {} }
  async function poll() {
    let list = []; try { const j = await getJSON(`${API}/sales/live?minutes=60`); list = (j.customers || []).filter(c => S.byId[c.page_id]).slice(0, 24); } catch { return; }
    const keep = new Set(list.map(c => c.key));
    for (const d of list) { if ((S.dismissed.get(d.key) || 0) >= d.last_at) { keep.delete(d.key); continue; } const c = S.cust.get(d.key); if (d.angry && !(c && c.d.angry)) window.__hqSalesCtx.toast(`😠 زبون غاضب عند ${(S.byId[d.page_id] || {}).name || "متجر"}: «${(d.last || "").slice(0, 40)}»`); if (c) { c.d = d; setBubble(c); } else spawn(d); }
    for (const [k, c] of S.cust) if (!keep.has(k) && !c.leaving) leave(c);
    S.drawDir && S.drawDir(); hud();
  }
  function spawn(d) {
    const C = window.__hqSalesCtx, s = S.byId[d.page_id]; if (!s) return;
    const female = Math.random() < 0.45, z = SZ + (Math.random() - 0.5) * 3;
    const p = C.human({ x: -6, z, rot: Math.PI / 2, female, suit: [0x7a8899, 0x9a6b4f, 0x3f6e5a, 0x8a4f6b, 0x4f5f8a, 0x6b6b6b][Math.floor(Math.random() * 6)], shirt: 0xf1efe9 });
    const c = { d, p, tag: null, bubble: null, route: [], wait: 0, it: null };
    c.it = { kind: "pc", pos: new C.THREE.Vector3(), radius: 2.0, label: "", action: () => openChat(c) }; C.interact.push(c.it);
    S.cust.set(d.key, c); setBubble(c);
    const enterX = s.cx + (Math.random() - 0.5) * 1.6;
    c.route = [[enterX, SZ + (Math.random() - 0.5) * 2], [enterX, s.fz + s.inward * 1.2], s.spots[Math.floor(Math.random() * s.spots.length)]];
  }
  function setBubble(c) {
    const C = window.__hqSalesCtx, s = S.byId[c.d.page_id];
    // 😠 الزبون الغاضب: اسم أحمر ووجه زعلان وفقاعة حمرا، وبيطلع أحمر على الخريطة
    if (c.tagAngry !== !!c.d.angry || !c.tag) { if (c.tag) c.p.g.remove(c.tag); c.tagAngry = !!c.d.angry; c.bubbleText = null;
      c.tag = C.label(`${c.d.angry ? "😠 غاضب · " : ""}${c.d.name} · ${s ? s.name : ""}`, 1.9, 0.24, c.d.angry ? { bg: "#5a0f12", color: "#ffb3b3" } : { bg: "#0e1118", color: "#2ee05a" }); c.tag.position.y = 2.1; c.p.g.add(c.tag); }
    c.it.label = `${c.d.angry ? "😠 زبون غاضب — " : ""}💬 احكي مع ${c.d.name} (${s ? s.name : ""})${c.d.ordered ? " · طلب اليوم ✓" : ""}`;
    const txt = c.d.last ? `«${c.d.last.slice(0, 38)}»` : "";
    if (c.bubbleText === txt) return; c.bubbleText = txt;
    if (c.bubble) { c.p.g.remove(c.bubble); c.bubble = null; }
    if (txt) { c.bubble = C.label(txt, 2.4, 0.22, c.d.angry ? { bg: "#ffdddd", color: "#8a0f14" } : { bg: "#ffffff", color: "#111" }); c.bubble.position.y = 2.38; c.p.g.add(c.bubble); }
  }
  function leave(c) { c.leaving = true; c.route = [[c.p.g.position.x, SZ], [-6, SZ + (Math.random() - 0.5) * 2]]; }
  function remove(c) {
    const C = window.__hqSalesCtx; C.scene.remove(c.p.g); const i = C.people.indexOf(c.p); if (i >= 0) C.people.splice(i, 1);
    const j = C.interact.indexOf(c.it); if (j >= 0) C.interact.splice(j, 1); S.cust.delete(c.d.key);
  }
  window.__hqSalesTick = (dt, pp) => {
    if (!S.built) return; const nowOn = pp.z > SZ - 60; if (nowOn !== S.onFloor) setFloor(nowOn);
    for (const c of S.cust.values()) {
      const p = c.p, g = p.g; c.it.pos.set(g.position.x, 1.4, g.position.z);
      const dist = Math.hypot(pp.x - g.position.x, pp.z - g.position.z);
      for (const l of [c.tag, c.bubble]) if (l) { l.visible = dist < 14; if (l.visible) l.lookAt(pp.x, l.position.y + g.position.y, pp.z); }
      const talking = S.chat && S.chat.key === c.d.key;
      if (c.route.length && !talking) {
        const [tx, tz] = c.route[0], dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz);
        if (d < 0.1) { c.route.shift(); if (!c.route.length) { if (c.leaving) { remove(c); continue; } c.wait = 6 + Math.random() * 10; } }
        else { const k = Math.min(1, 1.1 * dt / d); g.position.x += dx * k; g.position.z += dz * k; let da = Math.atan2(dx, dz) - g.rotation.y; da = Math.atan2(Math.sin(da), Math.cos(da)); g.rotation.y += da * Math.min(1, dt * 7);
          const s = Math.sin(p.phase * 6.5); p.legL.rotation.x = s * 0.45; p.legR.rotation.x = -s * 0.45; p.arms[0].sh.rotation.x = -s * 0.35; p.arms[1].sh.rotation.x = s * 0.35; continue; }
      }
      p.legL.rotation.x *= 0.85; p.legR.rotation.x *= 0.85; p.arms[0].sh.rotation.x *= 0.85; p.arms[1].sh.rotation.x *= 0.85;
      if (talking) { let da = Math.atan2(pp.x - g.position.x, pp.z - g.position.z) - g.rotation.y; da = Math.atan2(Math.sin(da), Math.cos(da)); g.rotation.y += da * Math.min(1, dt * 5); p.head.rotation.x = Math.sin(p.phase * 4) * 0.06; continue; }
      if (c.d.angry) { // واقف إيديه على خصره وبيهز راسه
        p.arms[0].sh.rotation.z = 0.7; p.arms[1].sh.rotation.z = -0.7; p.arms[0].el.rotation.x = p.arms[1].el.rotation.x = -1.3; p.head.rotation.y = Math.sin(p.phase * 7) * 0.25; p.g.position.y = Math.abs(Math.sin(p.phase * 9)) * 0.02;
      }
      else if (p.arms[0].sh.rotation.z > 0.1) { p.arms[0].sh.rotation.z = 0.06; p.arms[1].sh.rotation.z = -0.06; p.arms[0].el.rotation.x = p.arms[1].el.rotation.x = 0; p.head.rotation.y = 0; p.g.position.y = 0; }
      if (!c.leaving && !c.d.angry && (c.wait -= dt) <= 0) { const s = S.byId[c.d.page_id]; if (s) c.route = [s.spots[Math.floor(Math.random() * s.spots.length)]]; c.wait = 8 + Math.random() * 12; }
    }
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
  function hud() { hudEl.style.display = S.onFloor ? "block" : "none"; if (S.onFloor) hudEl.innerHTML = `🛍️ طابق المبيعات · <span style="color:#2ee05a">${S.cust.size} زبون بيراسل هلأ</span>${(() => { const n = [...S.cust.values()].filter(c => c.d.angry).length; return n ? ` · <span style="color:#ff5b5b">😠 ${n} غاضب</span>` : ""; })()} · ${S.stores.length} متجر`; }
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
    // الزبون اللي خلّصت معه بيختفي بعد 10 ثواني (وبيرجع بس إذا بعت رسالة جديدة)
    const key = S.chat && S.chat.key; if (key) setTimeout(() => { const c = S.cust.get(key); if (!c || (S.chat && S.chat.key === key)) return; S.dismissed.set(key, Math.max(c.d.last_at || 0, Date.now() - 1000)); remove(c); S.drawDir && S.drawDir(); hud(); }, 10000);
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
