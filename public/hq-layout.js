/* hq-layout.js — Signage & wayfinding for the HQ (classic script, no imports).
 *
 * Registers on window.__hqMods as { name:"layout", init(ctx), tick(dt, t), dispose() }.
 * Also self-boots when window.__hqSalesCtx && window.__hq.ready exist and no integrator
 * has called init within ~3 s (guarded, so init runs exactly once).
 *
 * ctx expected (= window.__hqSalesCtx):
 *   THREE, scene, camera, controls, canvasTex(w,h,draw), interact[], teleport(x,z,ry), toast, esc
 *   optional ctx.rooms: [{id, name?, icon?, x0,x1,z0,z1, side?, door?:{x,zIn,zOut}}]
 *   fallback: window.__hq.roomsInfo() (id + rect only) + built-in Arabic names below.
 *   optional ctx.renderer (else window.__hq.renderer) for shadowMap.needsUpdate.
 * Quality: window.__hq.settings().quality — low => fewer chevrons, no strips pulse, smaller textures.
 * Public: window.__hqLayout = { open(), close(), glide(roomId), order() }. Key "J" toggles directory.
 * No server data required.
 */
(function () {
  "use strict";
  const NAMES = {
    reception: ["الاستقبال", "🛎️"], corridor: ["الممر", "➡️"], marketing: ["التسويق", "📣"], ads: ["الإعلانات", "📢"],
    sales: ["المبيعات", "💰"], service: ["خدمة العملاء", "🎧"], crm: ["علاقات العملاء", "🤝"], export: ["التصدير", "🌍"],
    warehouse: ["المستودع", "📦"], procurement: ["المشتريات", "🛒"], shipping: ["الشحن", "🚚"], accounting: ["المحاسبة", "🧾"],
    operations: ["العمليات", "⚙️"], staff: ["شؤون الموظفين", "👥"], meeting: ["قاعة الاجتماعات", "🗣️"], executive: ["الإدارة العليا", "👑"],
    hr: ["الموارد البشرية", "🧑‍💼"], tech: ["التقنية", "💻"], botlab: ["مختبر البوتات", "🤖"], development: ["التطوير", "🛠️"],
    games: ["صالة البلياردو", "🎱"], lounge: ["الاستراحة", "☕"], lounge2: ["الاستراحة", "☕"],
  };
  const PREFERRED = ["reception", "marketing", "ads", "sales", "service", "crm", "export", "warehouse", "procurement", "shipping",
    "accounting", "operations", "staff", "meeting", "executive", "hr", "tech", "botlab", "development", "games"];
  const JOURNEY = [["ads", "marketing"], ["sales"], ["warehouse"], ["shipping"], ["accounting"]];
  const JLABEL = ["الإعلان", "المبيعات", "المستودع", "الشحن", "المحاسبة"];
  const CIRC = ["①", "②", "③", "④", "⑤"];
  const FONT = '"Tajawal","Cairo","Noto Kufi Arabic","Segoe UI",sans-serif';

  let C = null, T = null, root = null, built = false, owned = [], strips = [], chevMat = null, glideS = null, ui = null, onKey = null;
  const myInteract = [];
  const tmpV = { x: 0, z: 0 };

  const q = () => { try { return (window.__hq && window.__hq.settings().quality) || "medium"; } catch { return "medium"; } };
  const nm = (r) => (r.name || (NAMES[r.id] || [r.id])[0]);
  const ic = (r) => (r.icon || (NAMES[r.id] || [0, "🏢"])[1]);

  function rooms() {
    let rs = (C && Array.isArray(C.rooms) && C.rooms.length) ? C.rooms : [];
    if (!rs.length) { try { rs = window.__hq.roomsInfo() || []; } catch { rs = []; } }
    return rs.filter(r => r && isFinite(r.x0) && isFinite(r.z1) && Math.abs(r.z0) < 200 && Math.abs(r.x0) < 2000);
  }
  function corridor(rs) { return rs.find(r => r.id === "corridor") || { x0: -12, x1: 60, z0: -3, z1: 3 }; }
  function doorOf(r, cor) {
    if (r.door && isFinite(r.door.x)) return { x: r.door.x, z: r.door.zOut, side: Math.sign(r.door.zIn - r.door.zOut) || 1 };
    const side = r.side || ((r.z0 + r.z1) / 2 > 0 ? 1 : -1);
    return { x: (r.x0 + r.x1) / 2, z: side > 0 ? cor.z1 - 0.4 : cor.z0 + 0.4, side };
  }
  function ordered() {
    const rs = rooms().filter(r => r.id !== "corridor");
    const rank = (id) => { const i = PREFERRED.indexOf(id); return i < 0 ? 100 : i; };
    return rs.slice().sort((a, b) => rank(a.id) - rank(b.id) || a.x0 - b.x0);
  }

  function track(o) { owned.push(o); return o; }
  function tex(w, h, draw) {
    const t = C.canvasTex ? C.canvasTex(w, h, draw) : (() => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); return new T.CanvasTexture(c); })();
    if (t && "colorSpace" in t) t.colorSpace = T.SRGBColorSpace;
    if (t) t.anisotropy = q() === "low" ? 1 : 4;
    return track(t);
  }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function plane(w, h, map, opts = {}) {
    const mat = track(new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, side: opts.double ? T.DoubleSide : T.FrontSide, opacity: opts.opacity ?? 1, polygonOffset: true, polygonOffsetFactor: -2 }));
    const m = new T.Mesh(track(new T.PlaneGeometry(w, h)), mat);
    m.renderOrder = 2; root.add(m); return m;
  }

  // ---------- door plates ----------
  function plates(cor) {
    const S = q() === "low" ? 1 : 2;
    for (const r of rooms()) {
      if (r.id === "corridor" || r.id === "reception" || Math.abs(r.z0) > 40) continue;
      const d = doorOf(r, cor);
      const t = tex(256 * S, 80 * S, (g, w, h) => {
        const grd = g.createLinearGradient(0, 0, w, h); grd.addColorStop(0, "#1b2233"); grd.addColorStop(1, "#0d111b");
        rr(g, 2, 2, w - 4, h - 4, 14 * S); g.fillStyle = grd; g.fill();
        g.lineWidth = 3 * S; g.strokeStyle = "#d7b56d"; g.stroke();
        g.fillStyle = "#d7b56d"; g.fillRect(w * 0.08, h - 12 * S, w * 0.84, 1.5 * S);
        g.textAlign = "center"; g.textBaseline = "middle"; g.direction = "rtl";
        g.font = `${34 * S}px ${FONT}`; g.fillText(ic(r), w - 34 * S, h / 2);
        g.fillStyle = "#f6efe0"; g.font = `bold ${30 * S}px ${FONT}`; g.fillText(nm(r), w / 2 - 14 * S, h / 2);
      });
      const m = plane(1.6, 0.5, t);
      // face into corridor: north rooms (side>0) door wall faces -z
      const zWall = d.side > 0 ? cor.z1 - 0.13 : cor.z0 + 0.13;
      m.position.set(d.x, 2.75, zWall); m.rotation.y = d.side > 0 ? Math.PI : 0;
    }
  }

  // ---------- journey arrows ----------
  function journey(cor) {
    const rs = rooms(), stops = [];
    JOURNEY.forEach((ids, i) => { const r = ids.map(id => rs.find(x => x.id === id)).find(Boolean); if (r) stops.push({ i, r, d: doorOf(r, cor) }); });
    if (!stops.length) return;
    const S = q() === "low" ? 1 : 2;
    // numbered medallions on the floor at each stop
    for (const s of stops) {
      const t = tex(256 * S, 256 * S, (g, w, h) => {
        g.translate(w / 2, h / 2);
        const grd = g.createRadialGradient(0, 0, 10, 0, 0, w / 2); grd.addColorStop(0, "rgba(255,214,120,.95)"); grd.addColorStop(.7, "rgba(214,160,60,.85)"); grd.addColorStop(1, "rgba(214,160,60,0)");
        g.fillStyle = grd; g.beginPath(); g.arc(0, 0, w / 2, 0, 7); g.fill();
        g.fillStyle = "#1a1408"; g.textAlign = "center"; g.textBaseline = "middle";
        g.font = `bold ${90 * S}px ${FONT}`; g.fillText(CIRC[s.i], 0, -20 * S);
        g.font = `bold ${36 * S}px ${FONT}`; g.fillText(JLABEL[s.i], 0, 62 * S);
      });
      const m = plane(1.5, 1.5, t); m.rotation.x = -Math.PI / 2;
      m.position.set(s.d.x, 0.02, s.d.side * Math.min(1.2, (cor.z1 - cor.z0) / 2 - 0.9));
    }
    // chevrons between consecutive stops (instanced, one texture)
    const ct = tex(128, 128, (g, w, h) => {
      g.strokeStyle = "rgba(255,220,140,1)"; g.lineWidth = 18; g.lineCap = "round"; g.lineJoin = "round";
      g.shadowColor = "rgba(255,200,90,.9)"; g.shadowBlur = 14;
      g.beginPath(); g.moveTo(w * .3, h * .2); g.lineTo(w * .7, h * .5); g.lineTo(w * .3, h * .8); g.stroke();
    });
    chevMat = track(new T.MeshBasicMaterial({ map: ct, transparent: true, depthWrite: false, toneMapped: false, opacity: .85, polygonOffset: true, polygonOffsetFactor: -2 }));
    const gap = q() === "low" ? 2.4 : 1.4, pts = [];
    for (let k = 0; k < stops.length - 1; k++) {
      const a = stops[k].d.x, b = stops[k + 1].d.x, dir = Math.sign(b - a) || 1, len = Math.abs(b - a);
      for (let s = 1.2; s < len - 1.0; s += gap) pts.push([a + dir * s, dir]);
    }
    if (!pts.length) return;
    const inst = new T.InstancedMesh(track(new T.PlaneGeometry(0.7, 0.7)), chevMat, pts.length);
    const o = new T.Object3D();
    pts.forEach(([x, dir], i) => { o.position.set(x, 0.021, 0); o.rotation.set(-Math.PI / 2, 0, dir > 0 ? 0 : Math.PI); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); });
    inst.renderOrder = 2; inst.frustumCulled = false; root.add(inst);
  }

  // ---------- light strips ----------
  function lightStrips(cor) {
    const len = cor.x1 - cor.x0; if (!(len > 1)) return;
    const geo = track(new T.PlaneGeometry(len, 0.06));
    for (const z of [cor.z0 + 0.25, cor.z1 - 0.25]) {
      const mat = track(new T.MeshBasicMaterial({ color: 0xffcf80, transparent: true, opacity: .55, depthWrite: false, toneMapped: false }));
      const m = new T.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.position.set((cor.x0 + cor.x1) / 2, 0.015, z); root.add(m); strips.push(mat);
    }
  }

  // ---------- reception directory ----------
  function directory() {
    const rs = rooms(), rec = rs.find(r => r.id === "reception") || { x0: -26, x1: -12, z0: -15, z1: 15 };
    const list = ordered().filter(r => r.id !== "reception" && Math.abs(r.z0) < 40);
    const S = q() === "low" ? 1 : 2, rowH = 44, W = 512, Hh = 120 + list.length * rowH;
    const t = tex(W * S, Hh * S, (g, w, h) => {
      g.scale(S, S);
      const grd = g.createLinearGradient(0, 0, 0, Hh); grd.addColorStop(0, "#141a28"); grd.addColorStop(1, "#070a12");
      rr(g, 4, 4, W - 8, Hh - 8, 22); g.fillStyle = grd; g.fill(); g.lineWidth = 4; g.strokeStyle = "#d7b56d"; g.stroke();
      g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#f3d58e"; g.font = `bold 40px ${FONT}`; g.fillText("دليل الشركة", W / 2, 50);
      g.fillStyle = "#9aa3b8"; g.font = `18px ${FONT}`; g.fillText("كبس E أو J واختار القسم — بنوصلك عليه", W / 2, 88);
      g.textAlign = "right"; g.direction = "rtl";
      list.forEach((r, i) => {
        const y = 120 + i * rowH + rowH / 2;
        if (i % 2 === 0) { g.fillStyle = "rgba(255,255,255,.04)"; g.fillRect(20, y - rowH / 2, W - 40, rowH); }
        g.fillStyle = "#d7b56d"; g.font = `bold 22px ${FONT}`; g.fillText(String(i + 1).padStart(2, "0"), W - 30, y);
        g.font = `24px ${FONT}`; g.fillText(ic(r), W - 74, y);
        g.fillStyle = "#f6efe0"; g.font = `24px ${FONT}`; g.fillText(nm(r), W - 112, y);
      });
    });
    const bh = Math.min(3.0, 0.8 + list.length * 0.11), bw = bh * W / Hh;
    const m = plane(bw, bh, t, { double: false });
    const x = rec.x0 + 0.14, z = (rec.z0 + rec.z1) / 2 + 4;
    m.position.set(x, 0.5 + bh / 2, z); m.rotation.y = Math.PI / 2;
    const frame = new T.Mesh(track(new T.BoxGeometry(0.06, bh + 0.12, bw + 0.12)), track(new T.MeshStandardMaterial({ color: 0xb08a3e, metalness: .8, roughness: .3 })));
    frame.position.set(rec.x0 + 0.08, m.position.y, z); root.add(frame);
    if (C.interact && T.Vector3) {
      const it = { kind: "pc", pos: new T.Vector3(x + 1.2, 1.4, z), radius: 3, label: "دليل الشركة — اختار وجهتك", action: open };
      C.interact.push(it); myInteract.push(it);
    }
  }

  // ---------- overlay UI ----------
  function open() {
    if (ui) return close();
    try { C.controls && C.controls.isLocked && C.controls.unlock(); } catch {}
    ui = document.createElement("div");
    ui.style.cssText = "position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(4,6,12,.55);backdrop-filter:blur(4px);direction:rtl;font-family:" + FONT;
    const items = ordered().filter(r => Math.abs(r.z0) < 40);
    const e = C.esc || (s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])));
    ui.innerHTML = `<div style="background:linear-gradient(#151b2a,#080b13);border:2px solid #d7b56d;border-radius:18px;padding:18px 18px 12px;width:min(420px,92vw);max-height:84vh;overflow:auto;color:#f6efe0;box-shadow:0 20px 60px rgba(0,0,0,.6)">
      <div style="font-size:24px;font-weight:700;color:#f3d58e;text-align:center">دليل الشركة</div>
      <div style="font-size:13px;color:#9aa3b8;text-align:center;margin:4px 0 12px">رحلة الطلب: ① الإعلان ← ② المبيعات ← ③ المستودع ← ④ الشحن ← ⑤ المحاسبة</div>
      ${items.map((r, i) => `<button data-id="${e(r.id)}" style="display:flex;gap:10px;align-items:center;width:100%;margin:4px 0;padding:9px 12px;border-radius:10px;border:1px solid rgba(215,181,109,.25);background:rgba(255,255,255,.04);color:inherit;font:inherit;font-size:16px;cursor:pointer;text-align:right"><b style="color:#d7b56d;min-width:26px">${String(i + 1).padStart(2, "0")}</b><span>${e(ic(r))}</span><span>${e(nm(r))}</span></button>`).join("")}
      <button data-close="1" style="margin-top:8px;width:100%;padding:8px;border-radius:10px;border:0;background:#d7b56d;color:#111;font:inherit;font-weight:700;cursor:pointer">إغلاق</button></div>`;
    ui.addEventListener("click", (ev) => {
      const b = ev.target.closest("button"); if (ev.target === ui || (b && b.dataset.close)) return close();
      if (b && b.dataset.id) { const id = b.dataset.id; close(); glide(id); }
    });
    document.body.appendChild(ui);
  }
  function close() { if (ui) { ui.remove(); ui = null; } }

  // ---------- glide (fast travel) ----------
  function glide(id) {
    const rs = rooms(), r = rs.find(x => x.id === id); if (!r || !C.camera) return;
    const cor = corridor(rs), cam = C.camera.position;
    let tx, tz, ry;
    if (id === "reception") { tx = (r.x0 + r.x1) / 2; tz = 0; ry = -Math.PI / 2; }
    else { const d = doorOf(r, cor); tx = d.x; tz = d.side * Math.max(0.3, (cor.z1 - cor.z0) / 2 - 1.5) + d.side * (cor.z1 - cor.z0 > 0 ? 0 : 0); ry = d.side > 0 ? 0 : Math.PI; }
    const dist = Math.hypot(tx - cam.x, tz - cam.z);
    glideS = { sx: cam.x, sz: cam.z, sy: cam.y, tx, tz, ry, t: 0, dur: Math.min(3.2, 0.8 + dist / 25), name: nm(r) };
    if (dist > 120) { glideS = null; C.teleport && C.teleport(tx, tz, ry); }
    C.toast && C.toast(`✨ رايحين على ${nm(r)}…`);
  }

  // ---------- lifecycle ----------
  function init(ctx) {
    if (built) return; C = ctx || window.__hqSalesCtx; if (!C || !C.THREE || !C.scene) return;
    T = C.THREE; built = true;
    root = new T.Group(); root.name = "hq-layout"; C.scene.add(root);
    const cor = corridor(rooms());
    try { lightStrips(cor); } catch (e) { console.warn("[hq-layout] strips", e); }
    try { journey(cor); } catch (e) { console.warn("[hq-layout] journey", e); }
    try { plates(cor); } catch (e) { console.warn("[hq-layout] plates", e); }
    try { directory(); } catch (e) { console.warn("[hq-layout] directory", e); }
    onKey = (ev) => {
      const tg = ev.target && ev.target.tagName; if (tg === "INPUT" || tg === "TEXTAREA" || tg === "SELECT") return;
      if (ev.code === "KeyJ") open(); else if (ev.code === "Escape" && ui) close();
    };
    window.addEventListener("keydown", onKey);
    try { const rd = C.renderer || (window.__hq && window.__hq.renderer); if (rd) rd.shadowMap.needsUpdate = true; } catch {}
  }
  function tick(dt, t) {
    if (!built) return;
    if (chevMat) chevMat.opacity = 0.6 + 0.3 * Math.sin(t * 2.4);
    if (strips.length && q() !== "low") { const o = 0.4 + 0.18 * Math.sin(t * 0.9); for (let i = 0; i < strips.length; i++) strips[i].opacity = o; }
    if (glideS) {
      const g = glideS; g.t += dt / g.dur;
      const k = g.t >= 1 ? 1 : (g.t < .5 ? 4 * g.t * g.t * g.t : 1 - Math.pow(-2 * g.t + 2, 3) / 2);
      const p = C.camera.position;
      tmpV.x = g.sx + (g.tx - g.sx) * k; tmpV.z = g.sz + (g.tz - g.sz) * k;
      p.x = tmpV.x; p.z = tmpV.z; p.y = g.sy + Math.sin(Math.PI * k) * 0.6;
      if (g.t >= 1) { glideS = null; if (C.teleport) C.teleport(g.tx, g.tz, g.ry); else { p.y = g.sy; C.camera.rotation.set(0, g.ry, 0, "YXZ"); } }
    }
  }
  function dispose() {
    close(); glideS = null;
    if (onKey) window.removeEventListener("keydown", onKey);
    if (C && C.interact) for (const it of myInteract) { const i = C.interact.indexOf(it); if (i >= 0) C.interact.splice(i, 1); }
    myInteract.length = 0;
    if (root) { root.parent && root.parent.remove(root); }
    for (const o of owned) { try { o.dispose && o.dispose(); } catch {} }
    owned = []; strips = []; chevMat = null; root = null; built = false;
  }

  const mod = { name: "layout", init, tick, dispose };
  window.__hqMods = window.__hqMods || [];
  if (!window.__hqMods.some(m => m.name === "layout")) window.__hqMods.push(mod);
  window.__hqLayout = { open, close, glide, order: () => ordered().map(r => r.id) };

  // self-boot fallback if integrator doesn't drive us
  let waited = 0, lastT = 0;
  (function wait() {
    if (built) return;
    if (window.__hqSalesCtx && window.__hq && window.__hq.ready && (waited += 700) >= 3000) {
      init(window.__hqSalesCtx);
      if (!window.__hqModsDriven) {
        const prev = window.__hqSalesTick;
        window.__hqSalesTick = function (dt, pp) { try { prev && prev(dt, pp); } finally { lastT += dt; tick(dt, lastT); } };
      }
      return;
    }
    setTimeout(wait, 700);
  })();
})();
