/* hq-games.js — صالة الألعاب (room id 'games') إضافات تفاعلية
 *
 * Classic script (no imports). Registers on window.__hqMods:
 *   { name:"games", init(ctx), tick(dt, t), dispose() }
 * - init(ctx): ctx = window.__hqSalesCtx (needs THREE, scene, camera, controls, box, canvasTex, interact, colliders, toast;
 *   optional: label, esc). Room bounds come from window.__hq.roomsInfo() (id 'games'). Quality from window.__hq.settings().quality.
 *   Returns false (and builds nothing) if the games room or ctx is missing. Idempotent.
 * - tick(dt, t): dt seconds (clamped), t = elapsed seconds (optional; internal clock used if absent). No allocations.
 * - dispose(): removes meshes/lights/listeners, splices own entries out of ctx.interact / ctx.colliders, closes AudioContext.
 *
 * NOTE: the billiards table (cloth, cushions, 6 pockets, 16 balls, physics, cue aim/charge/shoot, opponent AI) already
 * lives in features-hq.html buildBilliards()/updateBilliards() at the room centre; this module does NOT duplicate it.
 * It adds around it: a playable chess table (all 32 pieces, click to move with pseudo-legal move checking, turns,
 * captures, auto-queen promotion, highlights), a guitar on a stand with Karplus-Strong chords (G–D–Em–C),
 * cozy pendant + twinkling string lights (scaled by quality), and framed posters.
 * Server data: none required.
 */
(function () {
  "use strict";
  const S = { built: false };
  const mod = { name: "games", init, tick, dispose };

  function quality() { try { return (window.__hq && window.__hq.settings().quality) || "medium"; } catch (e) { return "medium"; } }

  function init(ctx) {
    if (S.built) return true;
    ctx = ctx || window.__hqSalesCtx;
    if (!ctx || !ctx.THREE || !window.__hq || !window.__hq.roomsInfo) return false;
    const r = window.__hq.roomsInfo().find((x) => x.id === "games");
    if (!r) return false;
    S.built = true; S.ctx = ctx; S.clock = 0;
    const THREE = ctx.THREE, Q = quality(), LOW = Q === "low";
    const side = r.z0 > 0 ? 1 : -1, cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const backZ = side > 0 ? r.z1 : r.z0, doorZ = side > 0 ? r.z0 : r.z1;
    const root = new THREE.Group(); root.name = "hq-games"; ctx.scene.add(root); S.root = root;
    S.myInteract = []; S.myColliders = []; S.disposables = [];
    const own = (o) => { S.disposables.push(o); return o; };
    const mat = (o) => own(new THREE.MeshStandardMaterial(o));
    const boxC = (w, h, d, m, x, y, z, collide) => {
      const n0 = ctx.colliders.length;
      const mesh = ctx.box(w, h, d, m, x, y, z, { collide: !!collide, parent: root });
      for (let i = n0; i < ctx.colliders.length; i++) S.myColliders.push(ctx.colliders[i]);
      return mesh;
    };
    const wood = mat({ color: 0x5b3a22, roughness: 0.6 }), dark = mat({ color: 0x2a1c12, roughness: 0.7 });

    /* ---------------- CHESS ---------------- */
    const CH = S.chess = { sq: 0.085, Y: 0.79 };
    CH.x = r.x0 + 2.4; CH.z = cz - side * 2.6;
    boxC(0.95, 0.05, 0.95, wood, CH.x, 0.74, CH.z, true);
    boxC(0.12, 0.72, 0.12, dark, CH.x, 0.36, CH.z, false);
    boxC(0.5, 0.04, 0.5, dark, CH.x, 0.02, CH.z, false);
    for (const dz of [-0.75, 0.75]) { boxC(0.36, 0.05, 0.36, mat({ color: 0x7a2e2e, roughness: 0.9 }), CH.x, 0.46, CH.z + dz, false); boxC(0.06, 0.44, 0.06, dark, CH.x, 0.22, CH.z + dz, false); }
    const B = CH.sq * 8;
    const boardTex = own(ctx.canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = "#3b2414"; g.fillRect(0, 0, w, h); const m = 24, s = (w - 2 * m) / 8;
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { g.fillStyle = (i + j) % 2 ? "#6e4426" : "#ecd3a7"; g.fillRect(m + i * s, m + j * s, s, s); }
      g.fillStyle = "#d8b46a"; g.font = "bold 14px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
      for (let i = 0; i < 8; i++) { g.fillText("abcdefgh"[i], m + i * s + s / 2, h - m / 2); g.fillText(String(8 - i), m / 2, m + i * s + s / 2); }
    }));
    const frameW = B * 512 / (512 - 48);
    const board = new THREE.Mesh(own(new THREE.BoxGeometry(frameW, 0.02, frameW)), [dark, dark, mat({ map: boardTex, roughness: 0.5 }), dark, dark, dark]);
    board.position.set(CH.x, 0.775, CH.z); board.receiveShadow = true; root.add(board); CH.board = board;
    // square (file f 0..7 => x, rank k 0..7 => z; white at rank 0 on -z side)
    CH.sx = (f) => CH.x + (f - 3.5) * CH.sq; CH.sz = (k) => CH.z + (k - 3.5) * CH.sq;
    const lathe = (pts) => own(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), LOW ? 10 : 18));
    const base = [[0, 0], [0.026, 0], [0.026, 0.006], [0.02, 0.01]];
    const GEO = {
      p: lathe([...base, [0.012, 0.02], [0.009, 0.03], [0.014, 0.036], [0.012, 0.046], [0.006, 0.05], [0, 0.051]]),
      r: lathe([...base, [0.016, 0.02], [0.015, 0.045], [0.019, 0.048], [0.019, 0.058], [0.012, 0.058], [0.012, 0.054], [0, 0.054]]),
      n: lathe([...base, [0.015, 0.02], [0.012, 0.035], [0.017, 0.045], [0.014, 0.06], [0.006, 0.066], [0, 0.066]]),
      b: lathe([...base, [0.013, 0.02], [0.009, 0.04], [0.014, 0.052], [0.01, 0.066], [0.004, 0.072], [0.005, 0.076], [0, 0.077]]),
      q: lathe([...base, [0.014, 0.02], [0.01, 0.05], [0.017, 0.066], [0.013, 0.08], [0.006, 0.083], [0.005, 0.088], [0, 0.089]]),
      k: lathe([...base, [0.015, 0.02], [0.011, 0.055], [0.017, 0.07], [0.013, 0.084], [0.004, 0.086], [0.004, 0.1], [0, 0.1]]),
    };
    const crossG = own(new THREE.BoxGeometry(0.016, 0.004, 0.004));
    const PM = { w: mat({ color: 0xf1e6d0, roughness: 0.35 }), b: mat({ color: 0x1c1410, roughness: 0.35 }) };
    CH.pieces = []; CH.grid = new Array(64).fill(null);
    const back = "rnbqkbnr";
    const addPiece = (t, c, f, k) => {
      const m = new THREE.Mesh(GEO[t], PM[c]); m.castShadow = !LOW; root.add(m);
      if (t === "n") m.rotation.y = c === "w" ? 0 : Math.PI;
      if (t === "k") { const x = new THREE.Mesh(crossG, PM[c]); x.position.y = 0.106; m.add(x); }
      const p = { t, c, f, k, m, tx: 0, tz: 0, lift: 0, alive: true, moved: false };
      CH.pieces.push(p); CH.grid[k * 8 + f] = p; return p;
    };
    for (let f = 0; f < 8; f++) { addPiece(back[f], "w", f, 0); addPiece("p", "w", f, 1); addPiece("p", "b", f, 6); addPiece(back[f], "b", f, 7); }
    CH.turn = "w"; CH.sel = null; CH.targets = [];
    const markG = own(new THREE.CylinderGeometry(CH.sq * 0.42, CH.sq * 0.42, 0.004, 16));
    CH.marks = new THREE.InstancedMesh(markG, own(new THREE.MeshBasicMaterial({ color: 0x45d07a, transparent: true, opacity: 0.55 })), 32);
    CH.marks.count = 0; CH.marks.frustumCulled = false; root.add(CH.marks);
    CH.selMark = new THREE.Mesh(markG, own(new THREE.MeshBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.7 }))); CH.selMark.visible = false; root.add(CH.selMark);
    CH.tmpM = new THREE.Matrix4();
    placeAll(true);
    S.myInteract.push({ kind: "pc", pos: new THREE.Vector3(CH.x, 1, CH.z), radius: 1.8, label: "♟️ شطرنج — صوّب على القطعة واكبس كليك، وبعدين على المربع (E: رقعة جديدة)", action: () => { resetChess(); ctx.toast && ctx.toast("♟️ رقعة جديدة — الأبيض بيبلّش"); } });

    /* ---------------- GUITAR ---------------- */
    const G = S.guitar = { x: r.x1 - 0.45, z: cz + side * 2.7, vib: 0, chord: 0 };
    const gg = new THREE.Group(); gg.position.set(G.x, 0, G.z); gg.rotation.y = -Math.PI / 2; root.add(gg); G.group = gg;
    const metal = mat({ color: 0x222222, metalness: 0.8, roughness: 0.3 });
    // stand (A-frame)
    for (const s of [-1, 1]) { const leg = new THREE.Mesh(own(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 6)), metal); leg.position.set(s * 0.14, 0.22, 0.04); leg.rotation.z = s * 0.3; gg.add(leg); }
    const neckSup = new THREE.Mesh(own(new THREE.CylinderGeometry(0.007, 0.007, 0.75, 6)), metal); neckSup.position.set(0, 0.6, -0.08); neckSup.rotation.x = -0.12; gg.add(neckSup);
    const body = new THREE.Group(); body.position.set(0, 0.2, 0); body.rotation.x = -0.18; gg.add(body);
    const spruce = mat({ color: 0xd9a35a, roughness: 0.45 }), rose = mat({ color: 0x4a2714, roughness: 0.5 });
    const shape = new THREE.Shape(); shape.absarc(0, 0.17, 0.19, -Math.PI * 1.5, Math.PI * 0.5, false); shape.absarc(0, 0.46, 0.14, -Math.PI * 0.5, Math.PI * 1.5, false);
    const bodyG = own(new THREE.ExtrudeGeometry(shape, { depth: 0.09, bevelEnabled: !LOW, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: LOW ? 12 : 24 }));
    const bm = new THREE.Mesh(bodyG, [spruce, rose]); bm.position.z = -0.045; bm.castShadow = !LOW; body.add(bm);
    const hole = new THREE.Mesh(own(new THREE.CircleGeometry(0.05, 20)), mat({ color: 0x0b0704 })); hole.position.set(0, 0.36, 0.05); body.add(hole);
    const neck = new THREE.Mesh(own(new THREE.BoxGeometry(0.05, 0.5, 0.025)), rose); neck.position.set(0, 0.82, 0.04); body.add(neck);
    const head = new THREE.Mesh(own(new THREE.BoxGeometry(0.07, 0.15, 0.02)), dark); head.position.set(0, 1.13, 0.035); head.rotation.x = -0.15; body.add(head);
    const bridge = new THREE.Mesh(own(new THREE.BoxGeometry(0.1, 0.015, 0.01)), dark); bridge.position.set(0, 0.17, 0.05); body.add(bridge);
    G.strings = [];
    const strM = mat({ color: 0xdedede, metalness: 0.9, roughness: 0.2 });
    for (let i = 0; i < 6; i++) { const s = new THREE.Mesh(own(new THREE.CylinderGeometry(0.0012 + (5 - i) * 0.0003, 0.0012 + (5 - i) * 0.0003, 0.9, 4)), strM); s.position.set(-0.02 + i * 0.008, 0.62, 0.056); body.add(s); G.strings.push(s); }
    G.body = body;
    S.myInteract.push({ kind: "pc", pos: new THREE.Vector3(G.x, 1, G.z), radius: 1.8, label: "🎸 اعزف على الغيتار (G – D – Em – C)", action: () => strumProgression() });

    /* ---------------- LIGHTS ---------------- */
    const pend = new THREE.Group(); pend.position.set(CH.x, 0, CH.z); root.add(pend);
    const cord = new THREE.Mesh(own(new THREE.CylinderGeometry(0.004, 0.004, 1.2, 4)), metal); cord.position.y = 2.8; pend.add(cord);
    const shade = new THREE.Mesh(own(new THREE.ConeGeometry(0.22, 0.2, 20, 1, true)), mat({ color: 0xb8860b, metalness: 0.7, roughness: 0.35, side: THREE.DoubleSide })); shade.position.y = 2.15; pend.add(shade);
    const bulbM = mat({ color: 0xffffff, emissive: 0xffc77a, emissiveIntensity: 2.5 });
    const bulb = new THREE.Mesh(own(new THREE.SphereGeometry(0.045, 12, 8)), bulbM); bulb.position.y = 2.07; pend.add(bulb);
    S.lights = [];
    // ⚡ بدون PointLight حقيقي (كل ضوء نقطي بيكلّف كل مواد المكتب) — توهّج مزيّف: لمبة emissive + هالة additive
    if (!LOW) { const gc = document.createElement("canvas"); gc.width = gc.height = 64; const gx = gc.getContext("2d"); const gr = gx.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,210,140,.9)"); gr.addColorStop(0.35, "rgba(255,180,100,.35)"); gr.addColorStop(1, "rgba(255,160,80,0)"); gx.fillStyle = gr; gx.fillRect(0, 0, 64, 64);
      const gt = own(new THREE.CanvasTexture(gc)); const gm = own(new THREE.SpriteMaterial({ map: gt, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      const glow = new THREE.Sprite(gm); glow.position.y = 2.05; glow.scale.set(1.3, 1.3, 1); pend.add(glow); }
    // string (fairy) lights along back wall: instanced emissive bulbs with twinkle
    const NB = LOW ? 18 : Q === "medium" ? 32 : 48;
    const fairyM = own(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const fl = new THREE.InstancedMesh(own(new THREE.SphereGeometry(0.03, 8, 6)), fairyM, NB);
    const bz = backZ - side * 0.16, span = (r.x1 - r.x0) - 1.2;
    S.fairy = { mesh: fl, n: NB, base: [], phase: new Float32Array(NB), col: new THREE.Color() };
    const pals = [0xffd27a, 0xff9e6b, 0xfff1c9, 0xffb35c];
    for (let i = 0; i < NB; i++) {
      const u = i / (NB - 1), x = r.x0 + 0.6 + u * span, y = 3.05 - Math.sin(((u * 4) % 1) * Math.PI) * 0.28;
      CH.tmpM.makeTranslation(x, y, bz); fl.setMatrixAt(i, CH.tmpM);
      S.fairy.base.push(new THREE.Color(pals[i % 4])); S.fairy.phase[i] = Math.random() * 6.28; fl.setColorAt(i, S.fairy.base[i]);
    }
    fl.instanceMatrix.needsUpdate = true; fl.computeBoundingSphere();   // culling شغّال: ما بترسم لما الغرفة وراك
    root.add(fl);
    const wire = new THREE.Mesh(own(new THREE.BoxGeometry(span, 0.006, 0.006)), dark); wire.position.set(r.x0 + 0.6 + span / 2, 3.05, bz); root.add(wire);

    /* ---------------- POSTERS (door wall, both sides of door) ---------------- */
    const pz = doorZ + side * 0.12, rotY = side > 0 ? 0 : Math.PI;
    const posters = [
      ["🎱", "بطولة البلياردو", "كل خميس بعد الدوام", "#0d6b45", "#f5c542"],
      ["♟️", "كش ملك!", "فكّر خطوتين لقدّام", "#2a1c12", "#ecd3a7"],
      ["🎸", "ليلة موسيقى", "جيب صوتك وتعال", "#5a1f3a", "#ffc77a"],
      ["🏆", "لوحة الأبطال", "مين بطل الصالة؟", "#1c2b4a", "#d8b46a"],
    ];
    const xs = [cx - 4.2, cx - 2.6, cx + 2.6, cx + 4.2];
    posters.forEach((p, i) => {
      const tex = own(ctx.canvasTex(320, 440, (g, w, h) => {
        const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, p[3]); gr.addColorStop(1, "#0a0a0a"); g.fillStyle = gr; g.fillRect(0, 0, w, h);
        g.strokeStyle = p[4]; g.lineWidth = 6; g.strokeRect(14, 14, w - 28, h - 28);
        g.textAlign = "center"; g.textBaseline = "middle"; g.font = "120px serif"; g.fillText(p[0], w / 2, h * 0.36);
        g.direction = "rtl"; g.fillStyle = p[4]; g.font = "bold 38px Tahoma,Arial"; g.fillText(p[1], w / 2, h * 0.66);
        g.fillStyle = "#eee"; g.font = "22px Tahoma,Arial"; g.fillText(p[2], w / 2, h * 0.78);
      }));
      const fr = boxC(0.68, 0.92, 0.03, dark, xs[i], 1.75, pz, false); fr.rotation.y = rotY;
      const pm = new THREE.Mesh(own(new THREE.PlaneGeometry(0.6, 0.83)), mat({ map: tex, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
      pm.position.set(xs[i], 1.75, pz + side * 0.017); pm.rotation.y = rotY; root.add(pm);
    });

    /* ---------------- input ---------------- */
    for (const it of S.myInteract) ctx.interact.push(it);
    S.ray = new THREE.Raycaster(); S.ray.far = 3.2; S.center = new THREE.Vector2(0, 0); S.hits = [];
    S.onDown = (e) => {
      if (e.button !== 0 || !ctx.controls || !ctx.controls.isLocked) return;
      S.ray.setFromCamera(S.center, ctx.camera); S.hits.length = 0;
      S.ray.intersectObjects([CH.board, G.body], true, S.hits);
      if (!S.hits.length) return;
      const h = S.hits[0];
      let o = h.object; while (o && o !== G.body && o !== CH.board) o = o.parent;
      if (o === G.body) { strumNext(); return; }
      if (o === CH.board) {
        const f = Math.floor((h.point.x - CH.x) / CH.sq + 4), k = Math.floor((h.point.z - CH.z) / CH.sq + 4);
        if (f >= 0 && f < 8 && k >= 0 && k < 8) clickSquare(f, k);
      }
    };
    addEventListener("mousedown", S.onDown);
    try { ctx.renderer && (ctx.renderer.shadowMap.needsUpdate = true); window.__hq.renderer && (window.__hq.renderer.shadowMap.needsUpdate = true); } catch (e) {}
    return true;
  }

  /* ---------------- chess logic ---------------- */
  function placeAll(snap) {
    const CH = S.chess;
    for (const p of CH.pieces) {
      if (!p.alive) { p.m.visible = false; continue; }
      p.tx = CH.sx(p.f); p.tz = CH.sz(p.k);
      if (snap) p.m.position.set(p.tx, CH.Y, p.tz);
    }
  }
  function resetChess() {
    const CH = S.chess, back = "rnbqkbnr"; CH.grid.fill(null);
    const w = { w: [], b: [] }; for (const p of CH.pieces) w[p.c].push(p);
    for (const c of ["w", "b"]) {
      const pawns = w[c].filter((p) => p.origT === "p" || (!p.origT && p.t === "p"));
      // restore original types (promotion)
      for (const p of w[c]) if (p.origT) { setType(p, p.origT); p.origT = null; }
      const list = w[c].slice(); const used = new Set();
      for (let f = 0; f < 8; f++) {
        const pick = (t) => { const p = list.find((x) => x.t === t && !used.has(x)); used.add(p); return p; };
        const bp = pick(back[f]), pp = pick("p");
        const kr = c === "w" ? 0 : 7, pr = c === "w" ? 1 : 6;
        Object.assign(bp, { f, k: kr, alive: true, moved: false }); Object.assign(pp, { f, k: pr, alive: true, moved: false });
        bp.m.visible = pp.m.visible = true; CH.grid[kr * 8 + f] = bp; CH.grid[pr * 8 + f] = pp;
      }
      void pawns;
    }
    CH.turn = "w"; select(null); placeAll(true);
  }
  function setType(p, t) {
    const CH = S.chess; p.t = t;
    // geometry lookup by finding a piece mesh with that type (shared geometries)
    const ref = CH.pieces.find((x) => x.t === t && x !== p && !x.origT); if (ref) p.m.geometry = ref.m.geometry;
  }
  function at(f, k) { return f < 0 || f > 7 || k < 0 || k > 7 ? undefined : S.chess.grid[k * 8 + f]; }
  function moves(p, out) {
    out.length = 0; const dir = p.c === "w" ? 1 : -1;
    const push = (f, k) => { const q = at(f, k); if (q === undefined) return false; if (q === null) { out.push(k * 8 + f); return true; } if (q.c !== p.c) out.push(k * 8 + f); return false; };
    const ray = (df, dk) => { let f = p.f + df, k = p.k + dk; while (push(f, k)) { f += df; k += dk; } };
    switch (p.t) {
      case "p": {
        if (at(p.f, p.k + dir) === null) { out.push((p.k + dir) * 8 + p.f); if (!p.moved && at(p.f, p.k + 2 * dir) === null) out.push((p.k + 2 * dir) * 8 + p.f); }
        for (const df of [-1, 1]) { const q = at(p.f + df, p.k + dir); if (q && q.c !== p.c) out.push((p.k + dir) * 8 + p.f + df); }
        break;
      }
      case "n": for (const [a, b] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) push(p.f + a, p.k + b); break;
      case "k": for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) push(p.f + a, p.k + b); break;
      case "r": ray(1, 0); ray(-1, 0); ray(0, 1); ray(0, -1); break;
      case "b": ray(1, 1); ray(-1, 1); ray(1, -1); ray(-1, -1); break;
      case "q": ray(1, 0); ray(-1, 0); ray(0, 1); ray(0, -1); ray(1, 1); ray(-1, 1); ray(1, -1); ray(-1, -1); break;
    }
    return out;
  }
  function select(p) {
    const CH = S.chess; CH.sel = p; CH.marks.count = 0; CH.selMark.visible = !!p;
    if (!p) return;
    CH.selMark.position.set(CH.sx(p.f), CH.Y + 0.003, CH.sz(p.k));
    moves(p, CH.targets);
    for (let i = 0; i < CH.targets.length && i < 32; i++) { const s = CH.targets[i]; CH.tmpM.makeTranslation(CH.sx(s % 8), CH.Y + 0.003, CH.sz((s / 8) | 0)); CH.marks.setMatrixAt(i, CH.tmpM); }
    CH.marks.count = Math.min(32, CH.targets.length); CH.marks.instanceMatrix.needsUpdate = true;
  }
  function clickSquare(f, k) {
    const CH = S.chess, q = at(f, k), ctx = S.ctx;
    if (q && q.c === CH.turn) { select(q); tone(660, 0.05); return; }
    if (!CH.sel) return;
    if (CH.targets.indexOf(k * 8 + f) < 0) { tone(180, 0.08); select(null); return; }
    const p = CH.sel;
    CH.grid[p.k * 8 + p.f] = null;
    if (q) { q.alive = false; q.m.visible = false; }
    p.f = f; p.k = k; p.moved = true; p.lift = 1; CH.grid[k * 8 + f] = p;
    if (p.t === "p" && (k === 7 || k === 0)) { p.origT = "p"; setType(p, "q"); ctx.toast && ctx.toast("👑 ترقية! البيدق صار وزير"); }
    tone(q ? 300 : 420, 0.07);
    select(null); placeAll(false);
    if (q && q.t === "k") { ctx.toast && ctx.toast(`🏆 كش مات! فاز ${CH.turn === "w" ? "الأبيض" : "الأسود"} — اكبس E لرقعة جديدة`); CH.turn = "x"; return; }
    CH.turn = CH.turn === "w" ? "b" : "w";
  }

  /* ---------------- audio: Karplus-Strong ---------------- */
  const CHORDS = [ // MIDI notes low E -> high e, null = muted
    ["G", [43, 47, 50, 55, 59, 67]], ["D", [null, null, 50, 57, 62, 66]], ["Em", [40, 47, 52, 55, 59, 64]], ["C", [null, 48, 52, 55, 60, 64]],
  ];
  function ac() {
    if (S.ac) return S.ac;
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
    S.ac = new A(); S.out = S.ac.createGain(); S.out.gain.value = 0.6; S.out.connect(S.ac.destination); S.bufs = {};
    return S.ac;
  }
  function ksBuffer(midi) {
    if (S.bufs[midi]) return S.bufs[midi];
    const a = S.ac, sr = a.sampleRate, freq = 440 * Math.pow(2, (midi - 69) / 12), len = Math.floor(sr * 2.4), N = Math.max(2, Math.round(sr / freq));
    const buf = a.createBuffer(1, len, sr), d = buf.getChannelData(0), ring = new Float32Array(N);
    for (let i = 0; i < N; i++) ring[i] = Math.random() * 2 - 1;
    let idx = 0; const decay = 0.996;
    for (let i = 0; i < len; i++) { const nx = (idx + 1) % N, v = ring[idx]; d[i] = v * 0.5; ring[idx] = decay * 0.5 * (v + ring[nx]); idx = nx; }
    return (S.bufs[midi] = buf);
  }
  function playChord(ci, when) {
    const a = ac(); if (!a) return; if (a.state === "suspended") a.resume();
    const notes = CHORDS[ci][1]; let j = 0;
    for (const m of notes) { if (m == null) continue; const src = a.createBufferSource(); src.buffer = ksBuffer(m); const g = a.createGain(); g.gain.value = 0.32; src.connect(g); g.connect(S.out); src.start(a.currentTime + when + j * 0.028); j++; }
  }
  function strumNext() { const G = S.guitar; playChord(G.chord, 0); S.ctx.toast && S.ctx.toast("🎸 " + CHORDS[G.chord][0]); G.chord = (G.chord + 1) % 4; G.vib = 1; }
  function strumProgression() { for (let i = 0; i < 4; i++) { playChord(i, i * 0.9); playChord(i, i * 0.9 + 0.45); } S.guitar.vib = 1; S.guitar.vibHold = 3.6; S.ctx.toast && S.ctx.toast("🎸 G – D – Em – C"); }
  function tone(f, dur) {
    const a = ac(); if (!a) return; if (a.state === "suspended") a.resume();
    const o = a.createOscillator(), g = a.createGain(); o.frequency.value = f; o.type = "triangle"; g.gain.setValueAtTime(0.08, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
    o.connect(g); g.connect(S.out); o.start(); o.stop(a.currentTime + dur + 0.02);
  }

  /* ---------------- tick ---------------- */
  function tick(dt, t) {
    if (!S.built) return;
    S.clock += dt || 0; const T = typeof t === "number" ? t : S.clock;
    const CH = S.chess, k = Math.min(1, (dt || 0) * 12);
    for (let i = 0; i < CH.pieces.length; i++) {
      const p = CH.pieces[i]; if (!p.alive) continue; const m = p.m.position;
      const dx = p.tx - m.x, dz = p.tz - m.z;
      if (dx * dx + dz * dz > 1e-8 || p.lift > 0) {
        m.x += dx * k; m.z += dz * k; p.lift = Math.max(0, p.lift - (dt || 0) * 3);
        m.y = CH.Y + Math.sin(p.lift * Math.PI) * 0.05;
      }
    }
    if (CH.sel) CH.selMark.material.opacity = 0.5 + Math.sin(T * 6) * 0.2;
    const G = S.guitar;
    if (G.vib > 0) {
      if (G.vibHold > 0) G.vibHold -= dt; else G.vib = Math.max(0, G.vib - dt * 0.8);
      for (let i = 0; i < 6; i++) { const s = G.strings[i]; s.scale.x = s.scale.z = 1 + G.vib * 2.5 * Math.abs(Math.sin(T * (60 + i * 7))); }
    }
    const F = S.fairy; S.fAcc = (S.fAcc || 0) + dt;
    if (S.fAcc > (quality() === "low" ? 0.25 : 0.08)) {
      S.fAcc = 0;
      for (let i = 0; i < F.n; i++) { const b = 0.65 + 0.35 * Math.sin(T * 1.7 + F.phase[i]); F.col.copy(F.base[i]).multiplyScalar(b); F.mesh.setColorAt(i, F.col); }
      F.mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose() {
    if (!S.built) return; const ctx = S.ctx;
    removeEventListener("mousedown", S.onDown);
    for (const it of S.myInteract) { const i = ctx.interact.indexOf(it); if (i >= 0) ctx.interact.splice(i, 1); }
    for (const c of S.myColliders) { const i = ctx.colliders.indexOf(c); if (i >= 0) ctx.colliders.splice(i, 1); }
    ctx.scene.remove(S.root);
    S.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose && m.dispose()); });
    for (const d of S.disposables) try { d.dispose && d.dispose(); } catch (e) {}
    if (S.ac) try { S.ac.close(); } catch (e) {}
    for (const k of Object.keys(S)) delete S[k];
    S.built = false;
  }

  window.__hqMods = window.__hqMods || [];
  if (!window.__hqMods.some((m) => m.name === "games")) window.__hqMods.push(mod);
  window.__hqGames = mod;
})();
