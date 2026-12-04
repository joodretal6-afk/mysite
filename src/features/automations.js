// ═══ 🔗 ردود فعل الأقسام — ربط الأقسام ببعض عن طريق ناقل الأحداث (bus.js) ═══
// كل رد فعل بيكتب ملاحظة داخلية بـ hq_chat (INSERT OR IGNORE على sig) → ما في تكرار.
// تعطيل كامل: AUTOMATIONS=0. ملاحظة: تنبيهات الإعلانات لمازن موجودة أصلاً بـ ads.js، فما بنكررها.
import { Router } from "express";
import { db } from "../db/database.js";
import * as bus from "./bus.js";

export const slug = "automations";
export const title = "ربط الأقسام التلقائي";
export const icon = "⚙️";

export const enabled = () => String(process.env.AUTOMATIONS ?? "1") !== "0";
const TZ = 3 * 3600 * 1000;
const jDay = (ts = Date.now()) => new Date(Number(ts) + TZ).toISOString().slice(0, 10);

try {
  db.exec(`CREATE TABLE IF NOT EXISTS hq_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender TEXT NOT NULL,
    text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER DEFAULT 0, sig TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS hq_chat_sig ON hq_chat(sig) WHERE sig IS NOT NULL;`);
} catch (e) { console.error("automations hq_chat:", e && e.message); }

// الموظف المسؤول عن كل نوع ملاحظة (من hq-registry)
export const OWNERS = Object.freeze({ stock: "laith", accounting: "sami", service: "ziad", digest: "layla" });

const has = (t) => { try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; } };
const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
const all = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };

/** ملاحظة داخلية لموظف؛ بترجع true إذا انكتبت جديدة، false إذا مكررة */
export function note(thread, text, sig) {
  try {
    return db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES (?,?,?,?,0,?)`)
      .run(thread, thread, String(text).slice(0, 8000), Date.now(), "auto|" + sig).changes > 0;
  } catch (e) { console.error("automations note:", e && e.message); return false; }
}

const orderOf = (id) => has("orders") ? one(`SELECT * FROM orders WHERE id=?`, Number(id)) : null;

/** order.created → فحص مخزون الأصناف المذكورة بالطلب (مطابقة اسم الصنف بنص الطلب) */
export function onOrderCreated(ev) {
  const o = orderOf(ev.entity_id) || ev.data || {};
  const text = String(o.order_string || "");
  if (!text || !has("stock_items")) return [];
  const items = all(`SELECT i.id, i.name, i.unit, i.reorder_point, COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.item_id=i.id),0) qty
                     FROM stock_items i WHERE i.active=1`);
  const out = [];
  for (const it of items) {
    if (!it.name || it.name.length < 2 || !text.includes(it.name)) continue;
    const qty = Math.round(Number(it.qty) * 100) / 100, rop = Number(it.reorder_point) || 0;
    if (!(qty <= 0 || (rop > 0 && qty <= rop))) continue;
    const st = qty <= 0 ? "نفد" : "تحت حد الطلب";
    const day = jDay();
    // stock.low مرة لكل صنف باليوم
    bus.emit("stock.low", { entity: "stock", entity_id: String(it.id), data: { name: it.name, qty, reorder_point: rop, order_id: o.id ?? ev.entity_id },
      source: "automations", key: `stock.low|${it.id}|${day}` });
    note(OWNERS.stock, `📦 طلب #${o.id ?? ev.entity_id} فيه «${it.name}» والمخزون ${st}: الموجود ${qty} ${it.unit || ""}${rop ? ` (حد الطلب ${rop})` : ""}. شيّك وجهّز طلب شراء إذا لازم.`,
      `stock|${it.id}|${day}`);
    out.push({ item_id: it.id, name: it.name, qty, reorder_point: rop });
  }
  return out;
}

const DELIVERED = ["تم التسليم"], RETURNED = ["ملغي", "راجع", "مرتجع"];
/** order.status → تسليم/إرجاع: ملاحظة للمحاسب */
export function onOrderStatus(ev) {
  const d = ev.data || {}; const to = String(d.to ?? d.status ?? "");
  const kind = DELIVERED.includes(to) ? "delivered" : (RETURNED.some(s => to.includes(s)) ? "returned" : null);
  if (!kind) return false;
  const o = orderOf(ev.entity_id) || {};
  const id = o.id ?? ev.entity_id; const total = Number(o.total ?? d.total) || 0;
  const msg = kind === "delivered"
    ? `💰 طلب #${id} صار «${to}» — المبلغ ${total} د${o.area ? ` (${o.area})` : ""}. لازم يدخل بالتحصيل/كشف شركة التوصيل.`
    : `↩️ طلب #${id} صار «${to}» — المبلغ ${total} د. تأكد إنه ما انحسب كإيراد وسجّل تكلفة التوصيل/الإرجاع إن وجدت.`;
  return note(OWNERS.accounting, msg, `acc|${id}|${kind}`);
}

/** handoff.opened → ملاحظة لمشرف المحادثات */
export function onHandoff(ev) {
  const d = ev.data || {}; const key = ev.entity_id || `${ev.page_id}_${ev.sender_id}`;
  const reason = String(d.reason || "");
  const angry = /غضب|زعلان|angry|شكوى|complain/i.test(reason + " " + (d.snippet || ""));
  return note(OWNERS.service, `${angry ? "🔴 زبون معصّب" : "🙋 تحويل لموظف"}${d.page_name ? ` — ${d.page_name}` : ""}: ${reason || "بدون سبب"}${d.snippet ? `\n«${String(d.snippet).slice(0, 200)}»` : ""}\nافتح صفحة التحويلات ورد عليه.`,
    `handoff|${key}|${jDay(ev.at)}`);
}

/** ملخص يومي عبر الأقسام — كل الأرقام من جداول حقيقية */
export function dailyDigest(now = Date.now()) {
  const day = jDay(now);
  const since = now - 24 * 3600 * 1000;
  const L = [`🧭 ملخص الأقسام (${day}) — آخر 24 ساعة:`];
  if (has("orders")) {
    const o = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE created_at>=?`, since) || { n: 0, s: 0 };
    L.push(`• المبيعات: ${o.n} طلب جديد بقيمة ${Math.round(o.s)} د`);
    const st = has("company_events") ? all(`SELECT json_extract(data,'$.to') status, COUNT(DISTINCT entity_id) n FROM company_events WHERE type='order.status' AND at>=? GROUP BY 1`, since).filter(r => r.status) : [];
    if (st.length) L.push(`• حالات الطلبات المحدّثة: ` + st.map(r => `${r.status}: ${r.n}`).join("، "));
  }
  if (has("handoffs")) { const h = one(`SELECT COUNT(*) n FROM handoffs WHERE created_at>=?`, since); if (h) L.push(`• خدمة العملاء: ${h.n} تحويل لموظف`); }
  if (has("stock_items")) {
    const low = all(`SELECT i.name, COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.item_id=i.id),0) q, i.reorder_point rp FROM stock_items i WHERE i.active=1`)
      .filter(r => r.q <= 0 || (r.rp > 0 && r.q <= r.rp));
    L.push(`• المستودع: ${low.length} صنف ناقص/نفد${low.length ? " (" + low.slice(0, 6).map(r => r.name).join("، ") + ")" : ""}`);
  }
  if (has("company_events")) {
    const c = all(`SELECT type, COUNT(*) n FROM company_events WHERE at>=? GROUP BY type ORDER BY n DESC LIMIT 8`, since);
    if (c.length) L.push(`• أحداث مسجلة: ` + c.map(r => `${bus.EVENT_TYPES[r.type] || r.type}: ${r.n}`).join("، "));
  }
  const text = L.join("\n");
  const wrote = note(OWNERS.digest, text, `digest|${day}`);
  return { day, text, wrote };
}

let _offs = null, _timer = null;
const guard = (fn) => (ev) => { if (!enabled()) return; try { fn(ev); } catch (e) { console.error("automations:", e && e.message); } };

/** تسجيل المستمعين (مرة وحدة). بيرجع false إذا معطّل */
export function start({ digestHour = 21 } = {}) {
  if (!enabled()) return false;
  if (_offs) return true;
  _offs = [
    bus.on("order.created", guard(onOrderCreated)),
    bus.on("order.status", guard(onOrderStatus)),
    bus.on("handoff.opened", guard(onHandoff)),
  ];
  _timer = setInterval(() => { if (!enabled()) return; const h = new Date(Date.now() + TZ).getUTCHours(); if (h >= digestHour) dailyDigest(); }, 10 * 60 * 1000);
  if (_timer.unref) _timer.unref();
  return true;
}
export function stop() { if (_offs) _offs.forEach(f => { try { f(); } catch {} }); _offs = null; if (_timer) clearInterval(_timer); _timer = null; }

export const router = Router();
router.get("/status", (req, res) => {
  const rows = all(`SELECT sig, thread, text, at FROM hq_chat WHERE sig LIKE 'auto|%' ORDER BY id DESC LIMIT 50`);
  res.json({ ok: true, enabled: enabled(), running: !!_offs, owners: OWNERS, recent: rows });
});
router.post("/digest", (req, res) => res.json({ ok: true, ...dailyDigest() }));

export default { slug, title, icon, router, start, stop, dailyDigest, note };
