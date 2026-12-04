// ═══════════════════════════════════════════════════════════
// 🔗 ناقل أحداث الشركة (bus) — شبكة ترابط داخلية + سجل دائم
// emit(type, payload) يسجّل الحدث ويبلّغ المشتركين بدون ما يرمي أخطاء
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db, setEmitter } from "../db/database.js";

export const slug = "events";
export const title = "سجل أحداث الشركة";
export const icon = "🔗";

export const EVENT_TYPES = Object.freeze({
  "order.created": "طلب جديد", "order.status": "تغيير حالة طلب",
  "message.in": "رسالة واردة", "message.out": "رسالة صادرة",
  "handoff.opened": "تحويل لموظف", "delivery.created": "بوليصة توصيل",
  "delivery.status": "حالة توصيل", "payment.received": "دفعة مستلمة",
  "stock.low": "مخزون منخفض", "stock.move": "حركة مخزون",
  "purchase.created": "أمر شراء", "ads.referral": "إحالة إعلان",
  "ads.alert": "تنبيه إعلانات", "task.created": "مهمة جديدة",
});

try {
  db.exec(`CREATE TABLE IF NOT EXISTS company_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL, type TEXT NOT NULL, entity TEXT, entity_id TEXT,
    page_id TEXT, sender_id TEXT, data TEXT, source TEXT, idem_key TEXT
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_cev_type_at ON company_events(type, at)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_cev_entity ON company_events(entity_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_cev_sender ON company_events(sender_id)`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_cev_idem ON company_events(idem_key) WHERE idem_key IS NOT NULL`);
} catch (e) { console.error("bus:", e.message); }

const subs = new Map(); // type|'*' -> Set(fn)
export function on(type, fn) {
  if (typeof fn !== "function") return () => {};
  if (!subs.has(type)) subs.set(type, new Set());
  subs.get(type).add(fn);
  return () => subs.get(type)?.delete(fn);
}

const s = v => (v === undefined || v === null || v === "") ? null : String(v);
let INS;
try {
  INS = db.prepare(`INSERT OR IGNORE INTO company_events (at,type,entity,entity_id,page_id,sender_id,data,source,idem_key)
    VALUES (?,?,?,?,?,?,?,?,?)`);
} catch (e) { console.error("bus:", e.message); }

// payload: {entity, entity_id, page_id, sender_id, data, source, key, at}
// يرجع الحدث المسجّل أو null (مكرر/خطأ). ما برمي أبداً.
export function emit(type, payload = {}) {
  try {
    if (!type) return null;
    const p = payload || {};
    const ev = {
      at: Number(p.at) || Date.now(), type: String(type),
      entity: s(p.entity) || String(type).split(".")[0], entity_id: s(p.entity_id),
      page_id: s(p.page_id), sender_id: s(p.sender_id),
      data: p.data ?? null, source: s(p.source),
    };
    let dataStr = null;
    try { dataStr = ev.data == null ? null : JSON.stringify(ev.data); } catch { dataStr = null; }
    const r = INS.run(ev.at, ev.type, ev.entity, ev.entity_id, ev.page_id, ev.sender_id, dataStr, ev.source, s(p.key));
    if (!r.changes) return null; // مكرر بنفس المفتاح
    ev.id = Number(r.lastInsertRowid);
    for (const k of [ev.type, "*"]) {
      for (const fn of [...(subs.get(k) || [])]) {
        try {
          const out = fn(ev);
          if (out && typeof out.catch === "function") out.catch(e => console.error("bus sub:", e?.message));
        } catch (e) { console.error("bus sub:", e?.message); }
      }
    }
    return ev;
  } catch (e) { console.error("bus emit:", e?.message); return null; }
}

function parse(r) { let d = null; try { d = r.data ? JSON.parse(r.data) : null; } catch {} return { ...r, data: d }; }

export function recent({ type, entity, entity_id, sender, since, before, limit } = {}) {
  try {
    const w = [], a = [];
    if (type) {
      if (String(type).endsWith(".*") || !String(type).includes(".")) { w.push("type LIKE ?"); a.push(String(type).replace(/\.\*$/, "") + ".%"); }
      else { w.push("type = ?"); a.push(String(type)); }
    }
    if (entity) { w.push("entity = ?"); a.push(String(entity)); }
    if (entity_id) { w.push("entity_id = ?"); a.push(String(entity_id)); }
    if (sender) { w.push("sender_id = ?"); a.push(String(sender)); }
    if (since) { w.push("at >= ?"); a.push(Number(since)); }
    if (before) { w.push("id < ?"); a.push(Number(before)); }
    const lim = Math.min(Math.max(parseInt(limit) || 50, 1), 500);
    return db.prepare(`SELECT id,at,type,entity,entity_id,page_id,sender_id,data,source FROM company_events
      ${w.length ? "WHERE " + w.join(" AND ") : ""} ORDER BY id DESC LIMIT ${lim}`).all(...a).map(parse);
  } catch (e) { console.error("bus recent:", e?.message); return []; }
}

export function counts(sinceMs = Date.now() - 86400000) {
  try { return db.prepare(`SELECT type, COUNT(*) n FROM company_events WHERE at >= ? GROUP BY type ORDER BY n DESC`).all(sinceMs); }
  catch { return []; }
}

export const router = Router();
router.get("/recent", (req, res) => {
  const q = req.query || {};
  res.json({ ok: true, events: recent({ type: q.type, entity: q.entity, entity_id: q.entity_id, sender: q.sender,
    since: q.since, before: q.before, limit: q.limit }), counts: counts(), types: EVENT_TYPES });
});
router.get("/types", (req, res) => res.json({ ok: true, types: EVENT_TYPES }));

export default { slug, title, icon, router, emit, on, recent, counts, EVENT_TYPES };

// ربط الناقل بنقاط الكتابة في database.js (حقن متأخر)
try { setEmitter(emit); } catch {}

// تنظيف دوري: رسائل أقدم من 14 يوم، وكل الأحداث أقدم من 90 يوم
export function pruneEvents(now = Date.now()) {
  try {
    db.prepare("DELETE FROM company_events WHERE type LIKE 'message.%' AND at < ?").run(now - 14 * 864e5);
    db.prepare("DELETE FROM company_events WHERE at < ?").run(now - 90 * 864e5);
  } catch (e) { console.error("bus prune:", e?.message); }
}
try { setTimeout(pruneEvents, 60000).unref?.(); setInterval(pruneEvents, 6 * 36e5).unref?.(); } catch {}
