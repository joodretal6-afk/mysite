// ═══════════════════════════════════════════════════════════
// 🧑‍🤝‍🧑 ملف الزبون 360 — ملف واحد موحّد لكل زبون عبر كل الصفحات
// الهوية: sender_id لكل صفحة + رقم الهاتف الأردني الموحّد عبر الصفحات
// كل الأرقام من الجداول الحقيقية — ما في ولا رقم مخترع
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "customer360";
export const title = "ملف الزبون 360";
export const icon = "🧑‍🤝‍🧑";

const DAY = 86400000;
const CANCEL = ["ملغي"];
const DONE = ["تم التسليم"];
const EXCL_VALUE = ["ملغي", "ناقص"];

// نفس منطق normalizeJoPhone بـ ads.js (نسخة محلية عشان ما نحمّل وحدة الإعلانات كاملة)
export function normalizeJoPhone(raw) {
  let d = String(raw || "").replace(/[٠-٩]/g, c => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("9620")) d = "962" + d.slice(4);
  if (/^07\d{8}$/.test(d)) d = "962" + d.slice(1);
  else if (/^7\d{8}$/.test(d)) d = "962" + d;
  return /^9627[789]\d{7}$/.test(d) ? d : null;
}
const localPhone = (e164) => (e164 ? "0" + e164.slice(3) : "");

const tblCache = new Map();
function hasTable(name) {
  if (tblCache.has(name) && tblCache.get(name)) return true;
  let ok = false;
  try { ok = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name); } catch {}
  tblCache.set(name, ok); return ok;
}
function cols(name) { try { return db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name); } catch { return []; } }
const safe = (fn, dflt) => { try { return fn(); } catch (e) { return dflt; } };
const ts = (v) => { if (v == null) return 0; const n = Number(v); if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n; const p = Date.parse(v); return Number.isFinite(p) ? p : 0; };
const ph = (a) => a.map(() => "?").join(",");

// ── تحديد الهوية: بنوسّع من (صفحة+PSID) أو هاتف لكل المعرّفات المرتبطة ──
function resolveIdentity(input = {}) {
  const psids = new Map(); // key page|sender
  const phones = new Set();
  const addPsid = (p, s) => { if (s) psids.set(`${p || ""}|${s}`, { page_id: String(p || ""), sender_id: String(s) }); };
  if (input.sender_id) addPsid(input.page_id, input.sender_id);
  if (input.phone) { const n = normalizeJoPhone(input.phone); if (n) phones.add(n); }
  if (input.order_id) {
    const o = safe(() => db.prepare("SELECT page_id, sender_id, phone FROM orders WHERE id=?").get(Number(input.order_id)), null);
    if (o) { addPsid(o.page_id, o.sender_id); const n = normalizeJoPhone(o.phone); if (n) phones.add(n); }
  }
  // توسيع لحد ثبات المجموعة (مرّتين كافي عملياً)
  for (let round = 0; round < 3; round++) {
    const before = psids.size + phones.size;
    for (const { page_id, sender_id } of [...psids.values()]) {
      const rows = safe(() => db.prepare(`SELECT DISTINCT phone FROM orders WHERE sender_id=? ${page_id ? "AND page_id=?" : ""} AND phone<>''`).all(...[sender_id, ...(page_id ? [page_id] : [])]), []);
      for (const r of rows) { const n = normalizeJoPhone(r.phone); if (n) phones.add(n); }
    }
    if (phones.size) {
      const all = safe(() => db.prepare("SELECT DISTINCT page_id, sender_id, phone FROM orders WHERE phone<>'' AND sender_id<>''").all(), []);
      for (const r of all) if (phones.has(normalizeJoPhone(r.phone))) addPsid(r.page_id, r.sender_id);
    }
    if (psids.size + phones.size === before) break;
  }
  return { psids: [...psids.values()], phones: [...phones] };
}

function ordersFor(id) {
  const out = new Map();
  for (const { page_id, sender_id } of id.psids) {
    for (const o of safe(() => db.prepare(`SELECT * FROM orders WHERE sender_id=? ${page_id ? "AND page_id=?" : ""}`).all(...[sender_id, ...(page_id ? [page_id] : [])]), [])) out.set(o.id, o);
  }
  if (id.phones.length) {
    for (const o of safe(() => db.prepare("SELECT * FROM orders WHERE phone<>''").all(), [])) if (id.phones.includes(normalizeJoPhone(o.phone))) out.set(o.id, o);
  }
  return [...out.values()].sort((a, b) => ts(b.created_at) - ts(a.created_at));
}

function messagesFor(id, limit = 300) {
  const rows = [];
  for (const { page_id, sender_id } of id.psids)
    rows.push(...safe(() => db.prepare(`SELECT page_id, page_name, sender_id, direction, body, created_at FROM messages WHERE sender_id=? ${page_id ? "AND page_id=?" : ""} ORDER BY created_at DESC LIMIT ?`).all(...[sender_id, ...(page_id ? [page_id] : []), limit]), []));
  return rows.sort((a, b) => ts(b.created_at) - ts(a.created_at)).slice(0, limit);
}

function shipmentsFor(orderIds, phones) {
  const out = [];
  if (orderIds.length && hasTable("delivery_waybills"))
    out.push(...safe(() => db.prepare(`SELECT 'waybill' src, id, tracking, order_id, status, area, cod_amount, fee, shipped_at at FROM delivery_waybills WHERE order_id IN (${ph(orderIds)})`).all(...orderIds), []));
  if (hasTable("courier_parcels")) {
    const c = cols("courier_parcels");
    const rows = safe(() => db.prepare(`SELECT * FROM courier_parcels`).all(), []);
    for (const r of rows) {
      const byOrder = r.order_id != null && orderIds.includes(Number(r.order_id));
      const byPhone = c.includes("phone") && phones.includes(normalizeJoPhone(r.phone));
      if (byOrder || byPhone) out.push({ src: "courier", id: r.id, tracking: r.ref, order_id: r.order_id, status: r.status || r.status_raw, cod_amount: r.cod_amount, at: ts(r.updated_at || r.created_at) });
    }
  }
  return out;
}

function ticketsFor(id, orderIds) {
  if (!hasTable("service_tickets")) return { tickets: [], returns: [] };
  const w = [], p = [];
  if (orderIds.length) { w.push(`order_id IN (${ph(orderIds)})`); p.push(...orderIds); }
  for (const s of id.psids) { w.push("(sender_id=? AND (page_id=? OR ?=''))"); p.push(s.sender_id, s.page_id, s.page_id); }
  let tickets = w.length ? safe(() => db.prepare(`SELECT id, order_id, page_id, sender_id, phone, reason, subject, priority, status, opened_at, resolved_at FROM service_tickets WHERE ${w.join(" OR ")}`).all(...p), []) : [];
  if (id.phones.length) {
    const seen = new Set(tickets.map(t => t.id));
    for (const t of safe(() => db.prepare("SELECT id, order_id, page_id, sender_id, phone, reason, subject, priority, status, opened_at, resolved_at FROM service_tickets WHERE phone<>''").all(), []))
      if (!seen.has(t.id) && id.phones.includes(normalizeJoPhone(t.phone))) tickets.push(t);
  }
  const tids = tickets.map(t => t.id);
  const returns = tids.length && hasTable("service_returns") ? safe(() => db.prepare(`SELECT * FROM service_returns WHERE ticket_id IN (${ph(tids)})`).all(...tids), []) : [];
  return { tickets, returns };
}

function handoffsFor(id) {
  if (!hasTable("handoffs")) return [];
  const out = [];
  for (const { page_id, sender_id } of id.psids)
    out.push(...safe(() => db.prepare(`SELECT session_key, page_id, page_name, sender_id, reason, snippet, paused, status, created_at, updated_at FROM handoffs WHERE sender_id=? ${page_id ? "AND page_id=?" : ""}`).all(...[sender_id, ...(page_id ? [page_id] : [])]), []));
  return out;
}

function adsFor(id) {
  if (!hasTable("ad_referrals")) return [];
  const out = [];
  for (const { page_id, sender_id } of id.psids)
    out.push(...safe(() => db.prepare(`SELECT page_id, sender_id, ad_id, source, ref, at FROM ad_referrals WHERE sender_id=? ${page_id ? "AND page_id=?" : ""} ORDER BY at`).all(...[sender_id, ...(page_id ? [page_id] : [])]), []));
  return out.sort((a, b) => a.at - b.at);
}

// ── التصنيف وأفضل خطوة جاية (قواعد شفافة على أرقام حقيقية) ──
export function segmentOf(m, now = Date.now()) {
  const tags = [];
  if (m.complaints_open > 0 || (m.complaints > 0 && m.last_complaint_at && now - m.last_complaint_at < 30 * DAY)) tags.push("زعلان");
  if (m.orders >= 2 && m.cancelled / m.orders >= 0.5) tags.push("ملغي كثير");
  if (m.delivered >= 5 || m.ltv >= 150) tags.push("VIP");
  else if (m.delivered >= 2) tags.push("متكرر");
  if (m.last_contact && now - m.last_contact > 60 * DAY) tags.push("خامل");
  if (!tags.length) tags.push("جديد");
  return { segment: tags[0], tags };
}

export function nextBestAction(s) {
  const t = s.tags || [];
  if (t.includes("زعلان")) return "حلّ الشكوى المفتوحة أولاً وارجع كلّمه بنفسك قبل أي عرض";
  if (s.handoff_open) return "في تحويل لموظف معلّق — ردّ عليه هسه";
  if (s.pending_orders > 0) return "عنده طلب قيد التنفيذ — تابع الشحن وطمّنه";
  if (t.includes("ملغي كثير")) return "أكّد الطلب بمكالمة قبل الشحن (نسبة إلغاء عالية)";
  if (t.includes("VIP") && t.includes("خامل")) return "زبون VIP غايب — ابعتله عرض خاص يرجّعه";
  if (t.includes("خامل")) return "ابعتله رسالة متابعة/عرض رجوع";
  if (t.includes("VIP")) return "اشكره وقدّمله ميزة VIP أو منتج جديد";
  if (t.includes("متكرر")) return "اقترح عليه منتج مكمّل لمشترياته";
  if (s.orders === 0) return "ما طلب لسا — جاوب أسئلته وساعده يكمّل أول طلب";
  return "تابع بعد التسليم واطلب تقييم";
}

function metrics(orders, messages, tickets, handoffs, returns) {
  const valid = orders.filter(o => !EXCL_VALUE.includes(o.status));
  const delivered = orders.filter(o => DONE.includes(o.status));
  const cancelled = orders.filter(o => CANCEL.includes(o.status)).length;
  const ltv = delivered.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const gross = valid.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const refunds = returns.reduce((s, r) => s + (Number(r.refund) || 0), 0);
  const lastMsg = messages.length ? ts(messages[0].created_at) : 0;
  const lastOrd = orders.length ? ts(orders[0].created_at) : 0;
  const complaints = tickets.length + handoffs.length;
  const openT = tickets.filter(t => !["مغلق", "محلول", "تم الحل"].includes(t.status)).length;
  const openH = handoffs.filter(h => h.status !== "resolved" && h.status !== "محلول").length;
  const lastComp = Math.max(0, ...tickets.map(t => ts(t.opened_at)), ...handoffs.map(h => ts(h.created_at)));
  return {
    orders: orders.length, delivered: delivered.length, cancelled,
    pending_orders: orders.filter(o => !EXCL_VALUE.includes(o.status) && !DONE.includes(o.status)).length,
    ltv: Math.round((ltv - refunds) * 100) / 100, gross_value: Math.round(gross * 100) / 100, refunds,
    avg_order: delivered.length ? Math.round(ltv / delivered.length * 100) / 100 : 0,
    messages: messages.length, last_contact: Math.max(lastMsg, lastOrd) || null,
    first_seen: Math.min(...[...orders.map(o => ts(o.created_at)), ...messages.map(m => ts(m.created_at))].filter(Boolean)) || null,
    complaints, complaints_open: openT, handoff_open: openH, last_complaint_at: lastComp || null,
  };
}

/** ملف كامل: customerProfile({page_id, sender_id}) أو ({phone}) أو ({order_id}) */
export function customerProfile(input = {}) {
  const id = resolveIdentity(input);
  if (!id.psids.length && !id.phones.length) return null;
  const orders = ordersFor(id);
  const messages = messagesFor(id);
  const orderIds = orders.map(o => o.id);
  const shipments = shipmentsFor(orderIds, id.phones);
  const { tickets, returns } = ticketsFor(id, orderIds);
  const handoffs = handoffsFor(id);
  const ads = adsFor(id);
  const m = metrics(orders, messages, tickets, handoffs, returns);
  const seg = segmentOf(m);
  const name = null; // جدول orders ما فيه اسم — الهوية بالهاتف وPSID
  const pages = [...new Set([...id.psids.map(p => p.page_id), ...orders.map(o => o.page_id)].filter(Boolean))];
  const pageNames = [...new Set([...orders.map(o => o.page_name), ...messages.map(x => x.page_name)].filter(Boolean))];
  const areas = [...new Set(orders.map(o => o.area).filter(Boolean))];
  const timeline = [
    ...messages.map(x => ({ at: ts(x.created_at), kind: "msg", dir: x.direction, page: x.page_name, text: x.body })),
    ...orders.map(o => ({ at: ts(o.created_at), kind: "order", id: o.id, text: `طلب #${o.id} — ${o.status} — ${o.total ?? ""}`, page: o.page_name })),
    ...shipments.map(s => ({ at: ts(s.at), kind: "ship", text: `شحنة ${s.tracking || ""} — ${s.status || ""}` })),
    ...tickets.map(t => ({ at: ts(t.opened_at), kind: "ticket", id: t.id, text: `تذكرة #${t.id} — ${t.subject || t.reason || ""} (${t.status})` })),
    ...handoffs.map(h => ({ at: ts(h.created_at), kind: "handoff", text: `تحويل لموظف — ${h.reason || ""}` })),
    ...ads.map(a => ({ at: ts(a.at), kind: "ad", text: `إجا من إعلان ${a.ad_id}` })),
  ].sort((a, b) => b.at - a.at);
  return {
    identity: { psids: id.psids, phones: id.phones.map(localPhone), phones_e164: id.phones, pages, page_names: pageNames, name, areas },
    metrics: m, segment: seg.segment, tags: seg.tags,
    next_action: nextBestAction({ ...m, tags: seg.tags }),
    source_ad: ads[0] || null, ads,
    orders, messages: messages.slice(0, 100), shipments, tickets, returns, handoffs, timeline: timeline.slice(0, 300),
  };
}

/** ملخص خفيف (لموظفين HQ وباقي الوحدات) */
export function customerSummary(input = {}) {
  const p = customerProfile(input);
  if (!p) return null;
  const m = p.metrics;
  return {
    phones: p.identity.phones, pages: p.identity.page_names, name: p.identity.name,
    segment: p.segment, tags: p.tags, orders: m.orders, delivered: m.delivered, cancelled: m.cancelled,
    ltv: m.ltv, last_contact: m.last_contact, complaints_open: m.complaints_open, handoff_open: m.handoff_open,
    source_ad: p.source_ad ? p.source_ad.ad_id : null, next_action: p.next_action,
    text: `زبون ${p.identity.phones[0] || p.identity.psids[0]?.sender_id || ""} — ${p.segment} — ${m.orders} طلب (${m.delivered} مسلّم، ${m.cancelled} ملغي) — قيمة ${m.ltv} — الخطوة الجاية: ${p.next_action}`,
  };
}

/** قائمة الزبائن الموحّدة (تجميع حسب الهاتف وإلا الصفحة+PSID) */
export function listCustomers360({ q = "", segment = "", page_id = "", limit = 200 } = {}) {
  const now = Date.now();
  const groups = new Map();
  const keyOf = (pid, sid, phone) => { const n = normalizeJoPhone(phone); return n ? "p:" + n : "s:" + (pid || "") + "|" + sid; };
  const psidToKey = new Map();
  const g = (k) => { if (!groups.has(k)) groups.set(k, { key: k, phone: k.startsWith("p:") ? localPhone(k.slice(2)) : "", psids: new Set(), pages: new Set(), orders: 0, delivered: 0, cancelled: 0, pending_orders: 0, ltv: 0, last: 0, messages: 0, complaints: 0, complaints_open: 0, handoff_open: 0, last_complaint_at: 0, order_ids: [] }); return groups.get(k); };
  for (const o of safe(() => db.prepare("SELECT id, page_id, page_name, sender_id, phone, total, status, created_at FROM orders").all(), [])) {
    const k = keyOf(o.page_id, o.sender_id, o.phone); const x = g(k);
    if (o.sender_id) { x.psids.add(`${o.page_id}|${o.sender_id}`); psidToKey.set(`${o.page_id}|${o.sender_id}`, k); }
    if (o.page_name) x.pages.add(o.page_name);
    x.orders++; x.order_ids.push(o.id);
    if (DONE.includes(o.status)) { x.delivered++; x.ltv += Number(o.total) || 0; }
    else if (CANCEL.includes(o.status)) x.cancelled++;
    else if (!EXCL_VALUE.includes(o.status)) x.pending_orders++;
    x.last = Math.max(x.last, ts(o.created_at));
  }
  for (const r of safe(() => db.prepare("SELECT page_id, MAX(page_name) page_name, sender_id, COUNT(*) n, MAX(created_at) last FROM messages GROUP BY page_id, sender_id").all(), [])) {
    const ps = `${r.page_id}|${r.sender_id}`; const k = psidToKey.get(ps) || "s:" + ps; const x = g(k);
    x.psids.add(ps); if (r.page_name) x.pages.add(r.page_name); x.messages += r.n; x.last = Math.max(x.last, ts(r.last));
  }
  if (hasTable("handoffs")) for (const h of safe(() => db.prepare("SELECT page_id, sender_id, status, created_at FROM handoffs").all(), [])) {
    const ps = `${h.page_id}|${h.sender_id}`; const k = psidToKey.get(ps) || "s:" + ps; if (!groups.has(k)) continue; const x = groups.get(k);
    x.complaints++; if (h.status !== "resolved" && h.status !== "محلول") x.handoff_open++; x.last_complaint_at = Math.max(x.last_complaint_at, ts(h.created_at));
  }
  let rows = [...groups.values()].map(x => {
    const m = { ...x, last_contact: x.last, ltv: Math.round(x.ltv * 100) / 100 };
    const s = segmentOf(m, now);
    return { key: x.key, phone: x.phone, psids: [...x.psids], pages: [...x.pages], orders: x.orders, delivered: x.delivered, cancelled: x.cancelled, ltv: m.ltv, messages: x.messages, last_contact: x.last || null, segment: s.segment, tags: s.tags, order_ids: x.order_ids };
  });
  if (page_id) rows = rows.filter(r => r.psids.some(p => p.startsWith(page_id + "|")));
  if (segment) rows = rows.filter(r => r.tags.includes(segment));
  if (q) {
    const s = String(q).trim(); const n = normalizeJoPhone(s);
    rows = rows.filter(r => (n && r.key === "p:" + n) || r.psids.some(p => p.endsWith("|" + s)) || r.order_ids.includes(Number(s)) || r.pages.some(p => p.includes(s)) || (r.phone && /^[\d+ ]{4,}$/.test(s) && r.phone.includes(s.replace(/\D/g, ""))));
  }
  const counts = {};
  for (const r of groups.size ? rows : []) for (const t of r.tags) counts[t] = (counts[t] || 0) + 1;
  rows.sort((a, b) => (b.last_contact || 0) - (a.last_contact || 0));
  return { total: rows.length, counts, rows: rows.slice(0, Math.min(Number(limit) || 200, 200)).map(({ order_ids, ...r }) => r) };
}

export const router = Router();
router.get("/list", (req, res) => {
  try { res.json({ ok: true, ...listCustomers360(req.query || {}) }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
router.get("/profile", (req, res) => {
  try {
    const q = req.query || {};
    let input = {};
    if (q.key && String(q.key).startsWith("p:")) input = { phone: String(q.key).slice(2) };
    else if (q.key && String(q.key).startsWith("s:")) { const [p, s] = String(q.key).slice(2).split("|"); input = { page_id: p, sender_id: s }; }
    else input = { page_id: q.page_id, sender_id: q.sender_id, phone: q.phone, order_id: q.order_id };
    const p = customerProfile(input);
    if (!p) return res.status(404).json({ ok: false, error: "ما لقينا الزبون" });
    res.json({ ok: true, profile: p });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
router.get("/summary", (req, res) => {
  try { const s = customerSummary(req.query || {}); s ? res.json({ ok: true, summary: s }) : res.status(404).json({ ok: false, error: "ما لقينا الزبون" }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
