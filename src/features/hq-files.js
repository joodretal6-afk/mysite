// ═══════════════════════════════════════════════════════════
// 📁 ملفات الموظفين (PDF / Excel)
//
// أي موظف بيقدر يطلّع ملف بسطر:  FILE: {"format":"pdf"|"xlsx","title":"...","source":"...","filters":{...},"text":"..."}
// 🔴 الأرقام ما بتيجي من الذكاء أبداً: السيرفر بيجيبها من القاعدة عبر «مصادر» محددة (whitelist).
//    «text» = كلام الموظف نفسه (رسالة/خطة/ملخص) وبيظهر بالملف كنص مش كبيانات.
//    الـ PDF بينبني بالمتصفح (تشكيل عربي سليم) من /files/:id.json، والإكسل من السيرفر.
// ═══════════════════════════════════════════════════════════
import ExcelJS from "exceljs";
import { db } from "../db/database.js";

const TZ = 3 * 3600000, DAY = 86400000, MAX_ROWS = 2000;
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const toLatin = s => String(s ?? "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
const norm = s => String(s || "").replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim().toLowerCase();
const dayStart = (ms, shift = 0) => Math.floor((ms + TZ) / DAY) * DAY - TZ + shift * DAY;
const fmtDay = ms => new Date(Number(ms) + TZ).toISOString().slice(0, 10);
const fmtT = ms => ms ? new Date(Number(ms) + TZ).toISOString().slice(0, 16).replace("T", " ") : "";
const hasTable = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
const rows = (sql, ...p) => db.prepare(sql).all(...p);

db.exec(`CREATE TABLE IF NOT EXISTS hq_files (id INTEGER PRIMARY KEY AUTOINCREMENT, employee TEXT NOT NULL, format TEXT NOT NULL,
  title TEXT NOT NULL, spec TEXT NOT NULL, rows_count INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`);

// ── الفترة: period (today/yesterday/week/month/all) أو from/to بصيغة YYYY-MM-DD (شامل) ──
export function periodOf(f = {}, def = "month", now = Date.now()) {
  const day = s => { const m = toLatin(s).match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) - TZ : null; };
  const a = f.from ? day(f.from) : null, b = f.to ? day(f.to) : null;
  if (a != null || b != null) {
    const from = a ?? 0, to = (b ?? dayStart(now)) + DAY;
    return { from, to, label: `${a != null ? fmtDay(from) : "البداية"} ← ${fmtDay(to - DAY)}` };
  }
  const p = String(f.period || def);
  if (p === "today") return { from: dayStart(now), to: dayStart(now) + DAY, label: "اليوم " + fmtDay(now) };
  if (p === "yesterday") return { from: dayStart(now, -1), to: dayStart(now), label: "مبارح " + fmtDay(now - DAY) };
  if (p === "week") return { from: dayStart(now, -6), to: dayStart(now) + DAY, label: "آخر 7 أيام" };
  if (p === "month") return { from: dayStart(now, -29), to: dayStart(now) + DAY, label: "آخر 30 يوم" };
  return { from: 0, to: now + DAY, label: "كل الفترات" };
}
const NOT_DONE = "status NOT IN ('ملغي','ناقص')";
const pageClause = (f) => {
  if (!f.page) return { sql: "", args: [] };
  const want = norm(f.page);
  const pg = rows(`SELECT DISTINCT page_id, page_name FROM orders`).filter(p => p.page_id === f.page || norm(p.page_name) === want || norm(p.page_name).includes(want.replace(/^ال/, "")));
  if (!pg.length) return { sql: " AND 0", args: [], label: `صفحة «${f.page}» (مش موجودة)` };
  return { sql: ` AND page_id IN (${pg.map(() => "?").join(",")})`, args: pg.map(p => p.page_id), label: "صفحة «" + pg.map(p => p.page_name).join("، ") + "»" };
};
const col = (key, header, type = "text") => ({ key, header, type });
const sumOf = (rs, keys) => Object.fromEntries(keys.map(k => [k, r2(rs.reduce((a, r) => a + (Number(r[k]) || 0), 0))]));

// ── المصادر المسموحة ──
export const SOURCES = {
  orders: { title: "الطلبات", desc: "الطلبات. filters: page, period/from/to, status, has_phone", build(f) {
    const P = periodOf(f, "month"), pc = pageClause(f);
    let rs = rows(`SELECT id, page_name, phone, area, order_string, total, status, created_at FROM orders WHERE created_at>=? AND created_at<? ${pc.sql} ORDER BY created_at`, P.from, P.to, ...pc.args);
    if (f.status) rs = rs.filter(r => norm(r.status) === norm(f.status));
    if (f.has_phone) rs = rs.filter(r => toLatin(r.phone).replace(/\D/g, "").length >= 7);
    rs = rs.map(r => ({ id: r.id, at: fmtT(r.created_at), page: r.page_name || "", phone: toLatin(r.phone), area: r.area || "", order: r.order_string || "", status: r.status || "", total: r2(r.total) }));
    return { columns: [col("id", "رقم"), col("at", "الوقت"), col("page", "الصفحة"), col("phone", "الهاتف"), col("area", "المنطقة"), col("order", "الطلب"), col("status", "الحالة"), col("total", "القيمة (د)", "money")],
      rows: rs, totals: { order: `${rs.length} طلب`, ...sumOf(rs, ["total"]) }, subtitle: [P.label, pc.label, f.status && `الحالة: ${f.status}`, f.has_phone && "فيها رقم هاتف"].filter(Boolean).join(" · ") };
  } },
  sales_by_day: { title: "المبيعات حسب اليوم", desc: "مبيعات يومية (بدون الملغي والناقص). filters: page, period/from/to", build(f) {
    const P = periodOf(f, "month"), pc = pageClause(f);
    const rs = rows(`SELECT created_at, total FROM orders WHERE ${NOT_DONE} AND created_at>=? AND created_at<? ${pc.sql}`, P.from, P.to, ...pc.args);
    const m = new Map(); for (const r of rs) { const d = fmtDay(r.created_at); const x = m.get(d) || { day: d, orders: 0, total: 0 }; x.orders++; x.total = r2(x.total + Number(r.total || 0)); m.set(d, x); }
    const out = [...m.values()].sort((a, b) => a.day.localeCompare(b.day)).map(x => ({ ...x, avg: r2(x.total / x.orders) }));
    return { columns: [col("day", "اليوم"), col("orders", "عدد الطلبات", "num"), col("total", "المبيعات (د)", "money"), col("avg", "متوسط الطلب (د)", "money")],
      rows: out, totals: { day: "المجموع", ...sumOf(out, ["orders", "total"]) }, subtitle: [P.label, pc.label].filter(Boolean).join(" · ") };
  } },
  sales_by_page: { title: "المبيعات حسب الصفحة", desc: "filters: period/from/to", build(f) {
    const P = periodOf(f, "month");
    const out = rows(`SELECT COALESCE(NULLIF(page_name,''),page_id) page, COUNT(*) orders, ROUND(SUM(total),2) total FROM orders WHERE ${NOT_DONE} AND created_at>=? AND created_at<? GROUP BY page_id ORDER BY total DESC`, P.from, P.to)
      .map(r => ({ ...r, total: r2(r.total), avg: r2(r.total / r.orders) }));
    return { columns: [col("page", "الصفحة"), col("orders", "الطلبات", "num"), col("total", "المبيعات (د)", "money"), col("avg", "متوسط الطلب (د)", "money")],
      rows: out, totals: { page: "المجموع", ...sumOf(out, ["orders", "total"]) }, subtitle: P.label };
  } },
  top_products: { title: "الأصناف الأكثر مبيعاً", desc: "من نص الطلبات. filters: page, period/from/to, limit", build(f) {
    const P = periodOf(f, "month"), pc = pageClause(f), c = {};
    for (const r of rows(`SELECT order_string FROM orders WHERE ${NOT_DONE} AND created_at>=? AND created_at<? ${pc.sql}`, P.from, P.to, ...pc.args))
      for (const part of String(r.order_string || "").split("+")) { const m = toLatin(part).match(/(.+?)\s*\((\d+(?:\.\d+)?)/); if (m && m[1].trim()) c[m[1].trim()] = (c[m[1].trim()] || 0) + Number(m[2]); }
    const out = Object.entries(c).map(([product, qty]) => ({ product, qty })).sort((a, b) => b.qty - a.qty).slice(0, Math.min(200, Number(f.limit) || 50)).map((r, i) => ({ n: i + 1, ...r }));
    return { columns: [col("n", "#", "num"), col("product", "الصنف"), col("qty", "الكمية", "num")], rows: out, totals: { product: "المجموع", ...sumOf(out, ["qty"]) }, subtitle: [P.label, pc.label].filter(Boolean).join(" · ") };
  } },
  stock: { title: "أرصدة المخزون", desc: "رصيد كل صنف. filters: low (true = تحت حد الطلب بس)", tables: ["stock_items", "stock_moves"], build(f) {
    let out = rows(`SELECT i.name, i.unit, i.cost, i.reorder_point rp, COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.item_id=i.id),0) qty FROM stock_items i WHERE i.active=1 ORDER BY i.name`)
      .map(r => ({ name: r.name, unit: r.unit || "", qty: r2(r.qty), cost: r2(r.cost), value: r2(r.qty * r.cost), rp: r2(r.rp), flag: r.qty <= r.rp ? "⚠️ منخفض" : "" }));
    if (f.low) out = out.filter(r => r.flag);
    return { columns: [col("name", "الصنف"), col("unit", "الوحدة"), col("qty", "الرصيد", "num"), col("cost", "التكلفة (د)", "money"), col("value", "القيمة (د)", "money"), col("rp", "حد الطلب", "num"), col("flag", "تنبيه")],
      rows: out, totals: { name: `${out.length} صنف`, ...sumOf(out, ["value"]) }, subtitle: f.low ? "الأصناف المنخفضة فقط" : "كل الأصناف الفعّالة" };
  } },
  stock_moves: { title: "حركات المخزون", desc: "filters: period/from/to, kind, item", tables: ["stock_items", "stock_moves"], build(f) {
    const P = periodOf(f, "month");
    let out = rows(`SELECT m.at, i.name, m.kind, m.qty, m.unit_cost, m.note FROM stock_moves m LEFT JOIN stock_items i ON i.id=m.item_id WHERE m.at>=? AND m.at<? ORDER BY m.at`, P.from, P.to)
      .map(r => ({ at: fmtT(r.at), name: r.name || "", kind: r.kind, qty: r2(r.qty), unit_cost: r2(r.unit_cost), value: r2(r.qty * r.unit_cost), note: r.note || "" }));
    if (f.kind) out = out.filter(r => norm(r.kind) === norm(f.kind));
    if (f.item) out = out.filter(r => norm(r.name).includes(norm(f.item)));
    return { columns: [col("at", "الوقت"), col("name", "الصنف"), col("kind", "النوع"), col("qty", "الكمية", "num"), col("unit_cost", "سعر الوحدة (د)", "money"), col("value", "القيمة (د)", "money"), col("note", "ملاحظة")],
      rows: out, totals: { name: `${out.length} حركة`, ...sumOf(out, ["value"]) }, subtitle: [P.label, f.kind, f.item].filter(Boolean).join(" · ") };
  } },
  purchases: { title: "المشتريات", desc: "مشتريات البضاعة. filters: period/from/to, supplier, item", tables: ["hq_purchase_log"], build(f) {
    const P = periodOf(f, "month");
    let out = rows(`SELECT created_at, item_name, qty, unit, unit_cost, total, supplier_name, employee FROM hq_purchase_log WHERE undone_at IS NULL AND created_at>=? AND created_at<? ORDER BY created_at`, P.from, P.to)
      .map(r => ({ at: fmtT(r.created_at), item: r.item_name || "", qty: r2(r.qty), unit: r.unit || "", unit_cost: r2(r.unit_cost), total: r2(r.total), supplier: r.supplier_name || "", by: r.employee || "" }));
    if (f.supplier) out = out.filter(r => norm(r.supplier).includes(norm(f.supplier)));
    if (f.item) out = out.filter(r => norm(r.item).includes(norm(f.item)));
    return { columns: [col("at", "الوقت"), col("item", "الصنف"), col("qty", "الكمية", "num"), col("unit", "الوحدة"), col("unit_cost", "سعر الوحدة (د)", "money"), col("total", "المجموع (د)", "money"), col("supplier", "المورد"), col("by", "سجّلها")],
      rows: out, totals: { item: `${out.length} عملية`, ...sumOf(out, ["qty", "total"]) }, subtitle: [P.label, f.supplier && `المورد: ${f.supplier}`, f.item].filter(Boolean).join(" · ") };
  } },
  suppliers: { title: "الموردين وأرصدتهم", desc: "كل مورد: الفواتير والمدفوع والرصيد المستحق", tables: ["procure_suppliers"], build() {
    const bills = hasTable("procure_bills"), pays = hasTable("procure_payments");
    const out = rows(`SELECT s.id, s.name, s.phone, s.pay_terms,
        ${bills ? "COALESCE((SELECT SUM(amount) FROM procure_bills b WHERE b.supplier_id=s.id),0)" : "0"} billed,
        ${pays ? "COALESCE((SELECT SUM(amount) FROM procure_payments p WHERE p.supplier_id=s.id),0)" : "0"} paid
      FROM procure_suppliers s WHERE s.active=1 ORDER BY s.name`).map(r => ({ name: r.name, phone: r.phone || "", terms: r.pay_terms || "", billed: r2(r.billed), paid: r2(r.paid), balance: r2(r.billed - r.paid) }));
    return { columns: [col("name", "المورد"), col("phone", "الهاتف"), col("terms", "شروط الدفع"), col("billed", "الفواتير (د)", "money"), col("paid", "المدفوع (د)", "money"), col("balance", "الرصيد المستحق (د)", "money")],
      rows: out, totals: { name: `${out.length} مورد`, ...sumOf(out, ["billed", "paid", "balance"]) }, subtitle: "كل الفترات" };
  } },
  supplier_bills: { title: "فواتير الموردين", desc: "filters: period/from/to, supplier", tables: ["procure_bills", "procure_suppliers"], build(f) {
    const P = periodOf(f, "month");
    let out = rows(`SELECT b.id, b.created_at, s.name, b.ref, b.amount, b.note FROM procure_bills b LEFT JOIN procure_suppliers s ON s.id=b.supplier_id WHERE b.created_at>=? AND b.created_at<? ORDER BY b.created_at`, P.from, P.to)
      .map(r => ({ id: r.id, at: fmtT(r.created_at), supplier: r.name || "", ref: r.ref || "", amount: r2(r.amount), note: r.note || "" }));
    if (f.supplier) out = out.filter(r => norm(r.supplier).includes(norm(f.supplier)));
    return { columns: [col("id", "رقم"), col("at", "التاريخ"), col("supplier", "المورد"), col("ref", "المرجع"), col("amount", "المبلغ (د)", "money"), col("note", "ملاحظة")],
      rows: out, totals: { supplier: `${out.length} فاتورة`, ...sumOf(out, ["amount"]) }, subtitle: [P.label, f.supplier].filter(Boolean).join(" · ") };
  } },
  expenses: { title: "المصاريف", desc: "مصاريف المالية + الصرف من الصندوق. filters: period/from/to, category", build(f) {
    const P = periodOf(f, "month"); let out = [];
    if (hasTable("finance_expenses")) out.push(...rows(`SELECT spent_at at, category, amount, note FROM finance_expenses WHERE spent_at>=? AND spent_at<?`, P.from, P.to).map(r => ({ ...r, src: "المالية" })));
    if (hasTable("cash_moves")) out.push(...rows(`SELECT at, category, ABS(amount) amount, COALESCE(NULLIF(note,''),party) note FROM cash_moves WHERE kind='صرف' AND at>=? AND at<?`, P.from, P.to).map(r => ({ ...r, src: "الصندوق" })));
    out = out.sort((a, b) => a.at - b.at).map(r => ({ at: fmtT(r.at), src: r.src, category: r.category || "", amount: r2(r.amount), note: r.note || "" }));
    if (f.category) out = out.filter(r => norm(r.category).includes(norm(f.category)));
    return { columns: [col("at", "التاريخ"), col("src", "المصدر"), col("category", "البند"), col("amount", "المبلغ (د)", "money"), col("note", "ملاحظة")],
      rows: out, totals: { category: `${out.length} مصروف`, ...sumOf(out, ["amount"]) }, subtitle: [P.label, f.category].filter(Boolean).join(" · ") };
  } },
  customers: { title: "الزباين", desc: "من الطلبات حسب رقم الهاتف. filters: page, period/from/to, min_orders", build(f) {
    const P = periodOf(f, "all"), pc = pageClause(f), m = new Map();
    for (const r of rows(`SELECT phone, area, page_name, total, status, created_at FROM orders WHERE created_at>=? AND created_at<? ${pc.sql} ORDER BY created_at`, P.from, P.to, ...pc.args)) {
      const ph = toLatin(r.phone).replace(/\D/g, ""); if (ph.length < 7) continue;
      const x = m.get(ph) || { phone: ph, area: "", page: "", orders: 0, total: 0, last: "" };
      x.orders++; if (!/ملغي|ناقص/.test(r.status || "")) x.total = r2(x.total + Number(r.total || 0)); x.area = r.area || x.area; x.page = r.page_name || x.page; x.last = fmtDay(r.created_at); m.set(ph, x);
    }
    const out = [...m.values()].filter(x => x.orders >= (Number(f.min_orders) || 1)).sort((a, b) => b.total - a.total);
    return { columns: [col("phone", "الهاتف"), col("area", "المنطقة"), col("page", "الصفحة"), col("orders", "الطلبات", "num"), col("total", "المشتريات (د)", "money"), col("last", "آخر طلب")],
      rows: out, totals: { phone: `${out.length} زبون`, ...sumOf(out, ["orders", "total"]) }, subtitle: [P.label, pc.label].filter(Boolean).join(" · ") };
  } },
  parcels: { title: "طرود شركة التوصيل", desc: "filters: status, period/from/to", tables: ["courier_parcels"], build(f) {
    const P = periodOf(f, "month");
    let out = rows(`SELECT ref, phone, cod_amount, status, order_id, first_seen FROM courier_parcels WHERE first_seen>=? AND first_seen<? ORDER BY first_seen`, P.from, P.to)
      .map(r => ({ ref: r.ref, at: fmtT(r.first_seen), phone: toLatin(r.phone), order: r.order_id || "", status: r.status || "", cod: r2(r.cod_amount) }));
    if (f.status) out = out.filter(r => norm(r.status).includes(norm(f.status)));
    return { columns: [col("ref", "المرجع"), col("at", "التاريخ"), col("phone", "الهاتف"), col("order", "الطلب"), col("status", "الحالة"), col("cod", "التحصيل (د)", "money")],
      rows: out, totals: { phone: `${out.length} طرد`, ...sumOf(out, ["cod"]) }, subtitle: [P.label, f.status].filter(Boolean).join(" · ") };
  } },
  tickets: { title: "تذاكر خدمة العملاء", desc: "filters: status, period/from/to", tables: ["service_tickets"], build(f) {
    const P = periodOf(f, "month");
    let out = rows(`SELECT id, opened_at, customer, phone, reason, subject, priority, status, assignee FROM service_tickets WHERE opened_at>=? AND opened_at<? ORDER BY opened_at`, P.from, P.to)
      .map(r => ({ id: r.id, at: fmtT(r.opened_at), customer: r.customer || toLatin(r.phone), reason: r.reason || r.subject || "", priority: r.priority, status: r.status, assignee: r.assignee || "" }));
    if (f.status) out = out.filter(r => norm(r.status) === norm(f.status));
    return { columns: [col("id", "رقم"), col("at", "فُتحت"), col("customer", "الزبون"), col("reason", "السبب"), col("priority", "الأولوية"), col("status", "الحالة"), col("assignee", "المسؤول")],
      rows: out, totals: { customer: `${out.length} تذكرة` }, subtitle: [P.label, f.status].filter(Boolean).join(" · ") };
  } },
  tasks: { title: "مهام الفريق", desc: "filters: status, assignee", tables: ["team_tasks"], build(f) {
    let out = rows(`SELECT id, title, assignee, status, priority, due_day, created_at FROM team_tasks ORDER BY id DESC LIMIT 500`)
      .map(r => ({ id: r.id, title: r.title, assignee: r.assignee || "", status: r.status || "", priority: r.priority || "", due: r.due_day || "", at: fmtDay(r.created_at) }));
    if (f.status) out = out.filter(r => norm(r.status) === norm(f.status));
    if (f.assignee) out = out.filter(r => norm(r.assignee).includes(norm(f.assignee)));
    return { columns: [col("id", "رقم"), col("title", "المهمة"), col("assignee", "المسؤول"), col("status", "الحالة"), col("priority", "الأولوية"), col("due", "الموعد"), col("at", "أُنشئت")],
      rows: out, totals: { title: `${out.length} مهمة` }, subtitle: [f.status, f.assignee].filter(Boolean).join(" · ") || "كل المهام" };
  } },
  notes: { title: "الملاحظات", desc: "ملاحظات المقر (إذا موجودة)", tables: ["hq_notes"], build() {
    const cols = rows(`PRAGMA table_info(hq_notes)`).map(c => c.name);
    const tc = ["text", "body", "content", "note"].find(c => cols.includes(c)), ac = ["created_at", "at"].find(c => cols.includes(c));
    if (!tc) return { columns: [col("text", "الملاحظة")], rows: [], totals: {}, subtitle: "" };
    const out = rows(`SELECT ${tc} text${ac ? `, ${ac} at` : ""}${cols.includes("title") ? ", title" : ""} FROM hq_notes ORDER BY rowid DESC LIMIT 500`)
      .map(r => ({ at: r.at ? fmtT(r.at) : "", title: r.title || "", text: String(r.text || "") }));
    return { columns: [col("at", "التاريخ"), col("title", "العنوان"), col("text", "الملاحظة")], rows: out, totals: { title: `${out.length} ملاحظة` }, subtitle: "" };
  } },
  employees: { title: "موظفين المقر", desc: "قائمة الموظفين وأقسامهم", async: true },
  text: { title: "مستند", desc: "نص الموظف فقط (رسالة، خطة، ملخص) بدون جدول", build() { return { columns: [], rows: [], totals: {}, subtitle: "" }; } }
};
export const SOURCE_ALIASES = { sales: "sales_by_day", stock_low: "stock", purchase_log: "purchases", procure: "purchases", supplier_balances: "suppliers", bills: "supplier_bills", cash: "expenses", courier: "parcels", courier_parcels: "parcels", service: "tickets", service_tickets: "tickets", team_tasks: "tasks", hq_notes: "notes", letter: "text", report: "text" };

export function sourcesText() {
  return Object.entries(SOURCES).map(([k, s]) => `${k}: ${s.title} — ${s.desc}`).join("\n");
}

let employeesFn = () => [];
export function setEmployeesProvider(fn) { employeesFn = fn; }

/** بيانات حقيقية من مصدر مسموح فقط */
export function buildDataset(source, filters = {}) {
  const key = SOURCE_ALIASES[source] || source;
  const s = Object.prototype.hasOwnProperty.call(SOURCES, key) ? SOURCES[key] : null;
  if (!s) throw new Error(`مصدر غير معروف: ${source}`);
  const f = filters && typeof filters === "object" && !Array.isArray(filters) ? filters : {};
  if (source === "stock_low") f.low = true;
  let d;
  if (key === "employees") {
    const out = employeesFn().map(e => ({ name: e.name, role: e.role, dept: e.deptName || "", actions: (e.actions || []).length }));
    d = { columns: [col("name", "الاسم"), col("role", "الوظيفة"), col("dept", "القسم"), col("actions", "عدد الصلاحيات", "num")], rows: out, totals: { name: `${out.length} موظف` }, subtitle: "" };
  } else if ((s.tables || []).some(t => !hasTable(t))) {
    d = { columns: [col("note", "ملاحظة")], rows: [], totals: {}, subtitle: "ما في بيانات مسجّلة لهالقسم بالنظام بعد", missing: true };
  } else d = s.build(f);
  const truncated = d.rows.length > MAX_ROWS;
  return { source: key, title: s.title, ...d, rows: d.rows.slice(0, MAX_ROWS), truncated, generated_at: Date.now() };
}

// ── سجل الملفات ──
const FORMATS = new Set(["pdf", "xlsx"]);
export function normalizeSpec(spec) {
  let s = spec; if (typeof s === "string") { try { s = JSON.parse(s); } catch { s = null; } }
  if (!s || typeof s !== "object" || Array.isArray(s)) return { ok: false, error: "مواصفات الملف مش مفهومة" };
  const format = String(s.format || "pdf").toLowerCase().replace("excel", "xlsx");
  if (!FORMATS.has(format)) return { ok: false, error: "الصيغة لازم تكون pdf أو xlsx" };
  const source = String(s.source || (s.text ? "text" : "")).trim();
  const key = SOURCE_ALIASES[source] || source;
  if (!Object.prototype.hasOwnProperty.call(SOURCES, key)) return { ok: false, error: `مصدر غير معروف: ${source || "(فاضي)"}` };
  const filters = s.filters && typeof s.filters === "object" && !Array.isArray(s.filters) ? s.filters : {};
  const text = String(s.text || "").slice(0, 8000);
  if (key === "text" && !text.trim()) return { ok: false, error: "المستند بدون نص" };
  const title = String(s.title || SOURCES[key].title).replace(/[\r\n]+/g, " ").slice(0, 120).trim() || SOURCES[key].title;
  return { ok: true, spec: { format, title, source, filters, text } };
}

export function createFile(employee, spec, empName = "") {
  const n = normalizeSpec(spec); if (!n.ok) return n;
  const d = buildDataset(n.spec.source, n.spec.filters);
  const info = db.prepare(`INSERT INTO hq_files (employee, format, title, spec, rows_count, created_at) VALUES (?,?,?,?,?,?)`)
    .run(String(employee || "").slice(0, 40), n.spec.format, n.spec.title, JSON.stringify(n.spec), d.rows.length, Date.now());
  const id = Number(info.lastInsertRowid);
  return { ok: true, id, title: n.spec.title, format: n.spec.format, source: d.source, rows: d.rows.length, subtitle: d.subtitle, employee, employee_name: empName,
    preview: d.rows.slice(0, 5), has_text: !!n.spec.text, missing: !!d.missing };
}
export function getFile(id) {
  const r = db.prepare(`SELECT * FROM hq_files WHERE id=?`).get(Number(id)); if (!r) return null;
  return { ...r, spec: JSON.parse(r.spec) };
}
export function listFiles(limit = 50) {
  return db.prepare(`SELECT id, employee, format, title, rows_count, created_at FROM hq_files ORDER BY id DESC LIMIT ?`).all(Math.min(200, Number(limit) || 50));
}
/** المحتوى الكامل للملف (يُعاد بناؤه من القاعدة لحظة التنزيل) */
export function fileDataset(id) {
  const f = getFile(id); if (!f) return null;
  const d = buildDataset(f.spec.source, f.spec.filters);
  return { ...d, id: f.id, employee: f.employee, format: f.format, title: f.spec.title, text: f.spec.text || "", created_at: f.created_at, title_source: d.title };
}
export const fileName = (title, ts = Date.now()) => `${String(title).replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80)} - ${fmtDay(ts)}`;

export async function datasetXlsx(d) {
  const wb = new ExcelJS.Workbook(); wb.creator = "مقر الشركة";
  const ws = wb.addWorksheet(String(d.title).slice(0, 30).replace(/[\\/?*[\]:]/g, " ") || "Sheet", { views: [{ rightToLeft: true, state: "frozen", ySplit: 4 }] });
  const ncol = Math.max(1, d.columns.length);
  ws.mergeCells(1, 1, 1, ncol); ws.getCell(1, 1).value = d.title; ws.getCell(1, 1).font = { bold: true, size: 15, color: { argb: "FF1F3A5F" } };
  ws.mergeCells(2, 1, 2, ncol); ws.getCell(2, 1).value = [d.subtitle, "تاريخ الإنشاء: " + fmtT(d.generated_at || Date.now())].filter(Boolean).join(" · ");
  ws.getCell(2, 1).font = { size: 10, color: { argb: "FF666666" } };
  const H = 4;
  if (d.columns.length) {
    const hr = ws.getRow(H); d.columns.forEach((c, i) => { const cell = hr.getCell(i + 1); cell.value = c.header;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } };
      cell.alignment = { horizontal: "center", vertical: "middle" }; });
    d.rows.forEach((r, ri) => { const row = ws.getRow(H + 1 + ri); d.columns.forEach((c, i) => { const v = r[c.key]; const cell = row.getCell(i + 1);
      cell.value = v == null ? "" : v; if (c.type === "money") cell.numFmt = "#,##0.00"; if (c.key === "phone") cell.numFmt = "@";
      if (ri % 2) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F5F9" } }; }); });
    const tk = Object.keys(d.totals || {});
    if (tk.length) { const tr = ws.getRow(H + 1 + d.rows.length); d.columns.forEach((c, i) => { const cell = tr.getCell(i + 1);
      cell.value = d.totals[c.key] ?? (i === 0 ? "المجموع" : ""); if (c.type === "money") cell.numFmt = "#,##0.00";
      cell.font = { bold: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } }; cell.border = { top: { style: "medium" } }; }); }
    d.columns.forEach((c, i) => { const lens = [c.header, ...d.rows.slice(0, 500).map(r => r[c.key]), d.totals?.[c.key]].map(v => String(v ?? "").length);
      ws.getColumn(i + 1).width = Math.min(60, Math.max(8, ...lens) + 2); });
  }
  if (d.text) {
    const start = H + d.rows.length + 3;
    ws.mergeCells(start, 1, start, Math.max(ncol, 6)); const c = ws.getCell(start, 1); c.value = d.text; c.alignment = { wrapText: true, vertical: "top" };
    ws.getRow(start).height = Math.min(400, 15 * (d.text.split("\n").length + Math.ceil(d.text.length / 90)));
    if (!d.columns.length) ws.getColumn(1).width = 90;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** يلقط سطر FILE: {...} من رد الموظف */
export function parseFileLine(answer) {
  const m = String(answer || "").match(/^[ \t]*FILE:\s*(\{.*\})[ \t]*$/m);
  if (!m) return null;
  let spec = null; try { spec = JSON.parse(m[1]); } catch {}
  return { line: m[0], spec };
}

export const FILE_RULES = (srcs) =>
  "ملفات PDF/Excel: لما المدير يطلب ملف أو تقرير أو كشف أو رسالة كملف (PDF أو إكسل)، اكتب سطراً منفصلاً بالضبط:\n" +
  "  FILE: {\"format\":\"pdf\"|\"xlsx\",\"title\":\"عنوان عربي\",\"source\":\"<مصدر>\",\"filters\":{...},\"text\":\"نص اختياري\"}\n" +
  "- الأرقام بتنجاب من النظام تلقائياً حسب المصدر — ممنوع تكتب أرقام بالـ text. الـ text للرسائل والخطط والملخصات والتوصيات بس.\n" +
  "- filters: period = today|yesterday|week|month|all أو from/to بصيغة YYYY-MM-DD، وباقي الفلاتر حسب المصدر. «PDF» افتراضي إذا ما حدد.\n" +
  "- مثال: «ابعتلي تقرير مبيعات الأسبوع PDF» ⇒ FILE: {\"format\":\"pdf\",\"title\":\"تقرير مبيعات الأسبوع\",\"source\":\"sales_by_day\",\"filters\":{\"period\":\"week\"}}\n" +
  "- قبل السطر قول جملة قصيرة إنك جهّزت الملف. المصادر المتاحة:\n" + srcs + "\n";
