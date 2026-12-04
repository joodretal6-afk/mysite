// ═══════════════════════════════════════════════════════════
// 🧠 عقل الشركة المشترك — شبكة الترابط بين أقسام المقر (HQ)
// كل موظف بيشوف ملخص حيّ من باقي الأقسام (مبيعات، مخزون، شكاوى، شحن،
// إعلانات، صندوق) + بيعرف مين زميله المسؤول عن شو وكيف يحوّله مهمة.
// كل الأرقام من الجداول الحقيقية — إذا الجدول مش موجود بنسكت عنه.
// ملاحظة: هاد ملف مساعد (مش وحدة ميزات) — ما بيصدّر router.
// ═══════════════════════════════════════════════════════════
import { db } from "../db/database.js";
import { jordanNow, jordanDayStart } from "../bot/utils.js";
import { DEPARTMENTS, allEmployees } from "./hq-registry.js";

const MAX = 1200;
const DAY = 86400000;
const fmt = (n) => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-US");

function has(table) {
  try { return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(table); } catch { return false; }
}
function one(sql, ...p) { try { return db.prepare(sql).get(...p) || {}; } catch { return {}; } }
function all(sql, ...p) { try { return db.prepare(sql).all(...p) || []; } catch { return []; } }

// orders.created_at ممكن يكون ms أو نص تاريخ — بنقارن الاثنين
const sinceWhere = `(CASE WHEN typeof(created_at)='integer' OR typeof(created_at)='real' THEN created_at >= ? ELSE datetime(created_at) >= datetime(?/1000,'unixepoch') END)`;
function startOfDay(now = Date.now()) { return jordanDayStart(jordanNow(now).day); }
function startOfMonth(now = Date.now()) { return jordanDayStart(jordanNow(now).day.slice(0, 8) + "01"); }

// ── كل قطعة معلومات = سطر واحد أو null ──
export const SECTIONS = {
  sales() {
    if (!has("orders")) return null;
    const t0 = startOfDay();
    const r = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${sinceWhere} AND status != 'ملغي'`, t0, t0);
    const nw = one(`SELECT COUNT(*) n FROM orders WHERE status = 'جديد'`);
    const can = one(`SELECT COUNT(*) n FROM orders WHERE ${sinceWhere} AND status = 'ملغي'`, t0, t0);
    return `🛒 المبيعات اليوم: ${r.n || 0} طلب بقيمة ${fmt(r.s)} — طلبات "جديد" بانتظار تواصل: ${nw.n || 0} — ملغي اليوم: ${can.n || 0}`;
  },
  stock() {
    if (!has("stock_items") || !has("stock_moves")) return null;
    const rows = all(`SELECT i.name, i.reorder_point rp, COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.item_id=i.id),0) q
      FROM stock_items i WHERE i.active=1`).filter(x => x.q <= x.rp || x.q <= 0);
    if (!rows.length) return `📦 المخزون: ما في أصناف تحت حد إعادة الطلب.`;
    rows.sort((a, b) => a.q - b.q);
    return `📦 مخزون ناقص (${rows.length}): ` + rows.slice(0, 6).map(x => `${x.name}=${fmt(x.q)}`).join("، ");
  },
  complaints() {
    if (!has("service_tickets")) return null;
    const open = ["جديد", "قيد المعالجة", "بانتظار الزبون"];
    const r = one(`SELECT COUNT(*) n, MIN(opened_at) o FROM service_tickets WHERE status IN (?,?,?)`, ...open);
    let s = `🎧 شكاوى مفتوحة: ${r.n || 0}`;
    if (r.n && r.o) s += ` — أقدمها من ${Math.max(0, Math.round((Date.now() - r.o) / 3600000))} ساعة`;
    if (has("handoffs")) { const h = one(`SELECT COUNT(*) n FROM handoffs WHERE COALESCE(status,'open') = 'open'`); s += ` — محادثات محوّلة لموظف: ${h.n || 0}`; }
    return s;
  },
  delivery() {
    const parts = [];
    if (has("delivery_waybills")) {
      const st = one(`SELECT COUNT(*) n FROM delivery_waybills WHERE closed_at IS NULL AND shipped_at < ?`, Date.now() - 3 * DAY);
      const ret = one(`SELECT COUNT(*) n FROM delivery_waybills WHERE status IN ('رفض عند الاستلام','مرتجع','ضايع') AND COALESCE(closed_at,shipped_at) >= ?`, Date.now() - 7 * DAY);
      parts.push(`بوالص متأخرة (+3 أيام): ${st.n || 0}، مرتجع/رفض/ضايع آخر أسبوع: ${ret.n || 0}`);
    }
    if (has("delivery_claims")) { const c = one(`SELECT COUNT(*) n FROM delivery_claims WHERE status = 'مفتوحة'`); parts.push(`مطالبات شركات توصيل مفتوحة: ${c.n || 0}`); }
    return parts.length ? `🚚 التوصيل: ` + parts.join(" — ") : null;
  },
  ads() {
    if (!has("finance_expenses")) return null;
    const m0 = startOfMonth();
    const sp = one(`SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM finance_expenses WHERE spent_at >= ? AND (category LIKE '%إعلان%' OR category LIKE '%اعلان%' OR category LIKE '%ads%' OR category LIKE '%تسويق%')`, m0);
    if (!sp.n) return `📣 مصروف إعلانات هالشهر: ما في مصروف إعلانات مسجّل بالمالية.`;
    const o = has("orders") ? one(`SELECT COUNT(*) n FROM orders WHERE ${sinceWhere} AND status != 'ملغي'`, m0, m0) : {};
    const cpo = o.n ? fmt(sp.s / o.n) : "—";
    return `📣 مصروف إعلانات/تسويق هالشهر (مسجّل بالمالية): ${fmt(sp.s)} — طلبات الشهر: ${o.n || 0} — تكلفة الطلب: ${cpo}`;
  },
  cash() {
    if (!has("cash_accounts") || !has("cash_moves")) return null;
    const rows = all(`SELECT a.name, COALESCE(SUM(m.amount),0) b FROM cash_accounts a LEFT JOIN cash_moves m ON m.account_id=a.id WHERE a.active=1 GROUP BY a.id ORDER BY b DESC`);
    if (!rows.length) return null;
    const tot = rows.reduce((s, x) => s + (Number(x.b) || 0), 0);
    return `💰 الصندوق/الحسابات: إجمالي ${fmt(tot)} — ` + rows.slice(0, 4).map(x => `${x.name}=${fmt(x.b)}`).join("، ");
  },
  tasks() {
    if (!has("team_tasks")) return null;
    const r = one(`SELECT COUNT(*) n FROM team_tasks WHERE COALESCE(status,'') != 'منجزة'`);
    return r.n != null ? `✅ مهام فريق مفتوحة: ${r.n}` : null;
  },
};

// أولوية الأقسام حسب قسم الموظف (الأول = الأهم إله)
const FOCUS = {
  sales: ["sales", "stock", "complaints", "delivery"], export: ["sales", "delivery", "stock"],
  service: ["complaints", "delivery", "sales"], crm: ["complaints", "sales", "delivery"],
  accounting: ["cash", "sales", "ads", "delivery"], warehouse: ["stock", "sales", "delivery"],
  shipping: ["delivery", "sales", "complaints"], procurement: ["stock", "cash", "sales"],
  operations: ["delivery", "complaints", "stock", "sales"], marketing: ["ads", "sales", "complaints"],
  ads: ["ads", "sales", "stock"], hr: ["tasks", "sales"], tech: ["complaints", "sales"], botlab: ["complaints", "sales"],
};
const ALL = ["sales", "stock", "complaints", "delivery", "ads", "cash", "tasks"];

/** ملخص حيّ مختصر (≤2500 حرف) عن باقي الأقسام، مرتب حسب أهميته لقسم الموظف */
export function companyBrief(empId) {
  const emp = allEmployees().find(e => e.id === empId);
  const focus = FOCUS[emp?.dept] || ALL;
  const order = [...focus, ...ALL.filter(k => !focus.includes(k))];
  let out = `🧠 نبض الشركة الآن (أرقام حقيقية من النظام):`;
  for (const k of order) {
    let line = null;
    try { line = SECTIONS[k](); } catch { line = null; }
    if (!line) continue;
    if ((out + "\n" + line).length > MAX) break;
    out += "\n" + line;
  }
  return out.slice(0, MAX);
}

/** قائمة الزملاء: مين بأي قسم ومسؤول عن شو */
export function roster() {
  return DEPARTMENTS.filter(d => d.employees.length).map(d =>
    `• ${d.name}: ` + d.employees.map(e => `${e.name} (${e.id}) — ${e.role}`).join("؛ ")).join("\n");
}

/** قواعد التحويل بين الأقسام */
export function handoffPrompt() {
  return `🔗 قواعد التعاون بين الأقسام:
- إنت جزء من شركة وحدة مترابطة. إذا الطلب أو المشكلة من شغل قسم ثاني، لا تقول "مش شغلي" — اذكر اسم الزميل المسؤول، وإذا بدها متابعة اقترح مهمة إله.
- التحويل بيصير بالإجراء الموجود team_task فقط، بسطر: ACTION: {"type":"team_task","title":"...","assignee":"<اسم الزميل>","priority":"عالية|عادية|منخفضة","due_day":"YYYY-MM-DD"}
- المهمة لازم تكون محددة: شو المطلوب، ليش (رقم حقيقي من نبض الشركة)، ومتى.
- لا تخترع أرقام أو زملاء؛ استخدم بس الأسماء من القائمة هاي والأرقام من النظام.
- إذا شفت بنبض الشركة مشكلة بتأثر على قسمك (مخزون ناقص، شكاوى، تأخير توصيل) نبّه المدير وانسب المسؤولية للقسم الصح.
(أسماء الزملاء ومسؤولياتهم موجودة بقائمة الزملاء أعلاه.)`;
}

// ── كشف رقم هاتف / رقم طلب بالسؤال ──
export function detectRefs(text = "") {
  const t = String(text || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const phone = (t.match(/(?:\+?962|00962|0)?7[789]\d{7}/) || [])[0] || null;
  const om = t.match(/#\s*(\d{1,9})|(?:رقم\s+(?:ال)?طلب(?:ية)?|(?:طلب|طلبية|order)\s+(?:رقم|no\.?|number))\s*#?\s*(\d{1,9})/i);
  return { phone, orderId: om ? Number(om[1] || om[2]) : null };
}

let c360 = undefined;
async function loadC360() {
  if (c360 !== undefined) return c360;
  try { c360 = await import("./customer360.js"); } catch { c360 = null; }
  return c360;
}

/** إذا السؤال فيه هاتف أو رقم طلب → ملخص الزبون 360 (نص) أو "" */
export async function customerContext(text) {
  const { phone, orderId } = detectRefs(text);
  if (!phone && !orderId) return "";
  let ph = phone;
  if (!ph && orderId && has("orders")) {
    const o = one(`SELECT id, phone, sender_id, page_id, status, total FROM orders WHERE id = ?`, orderId);
    if (!o.id) return "";
    ph = o.phone || null;
  }
  const mod = await loadC360();
  if (mod && typeof mod.customerSummary === "function") {
    try {
      const s = mod.customerSummary(orderId && !phone ? { order_id: orderId } : { phone: ph });
      if (s && s.text) return `👤 ملف الزبون 360: ${s.text}` + (s.complaints_open ? ` — شكاوى مفتوحة: ${s.complaints_open}` : "");
    } catch {}
  }
  return "";
}
