// 🧪 خانة المشتريات + الشراء بالصوت المباشر (ليلى) + التراجع + تذكير الساعة 9
process.env.DB_PATH = "./data/smoke-hq-pur.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
process.env.OPENAI_API_KEY = "test-key";

const { db } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 800));
await import("../src/features/stock.js"); await import("../src/features/procure.js");
const realFetch = globalThis.fetch;
const aiCalls = [];
let aiReply = "تمام.";
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse((opts && opts.body) || "{}"); aiCalls.push({ url: String(url), body });
  if (/realtime\/client_secrets$/.test(url)) return { ok: true, status: 200, json: async () => ({ value: "ek_test" }) };
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: aiReply } }] }) };
};
const hq = await import("../src/features/hq.js");
const { onHandMap } = await import("../src/features/stock.js");
const express = (await import("express")).default;
const app = express(); app.use("/admin/f-api/hq", hq.router);
const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}/admin/f-api/hq`;
const post = async (p, b) => { const r = await realFetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) }); return { status: r.status, ...(await r.json()) }; };
const get = async (p) => (await realFetch(base + p)).json();

const layla = hq.EMPLOYEES.find(e => e.id === "layla"), khaled = hq.EMPLOYEES.find(e => e.id === "khaled");
ok(layla.actions.includes("stock_purchase") && layla.actions.includes("admin_api"), "ليلى صار عندها stock_purchase (وضل admin_api)");
ok(khaled.actions.includes("stock_purchase"), "خالد لسّا عنده stock_purchase");

// صنف موجود برصيد 10 وتكلفة 9
const now = Date.now();
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES (?,?,?,?,?,1,?)").run("جبنة غنم", "نصية", 9, 12, 0, now);
const it = db.prepare("SELECT id FROM stock_items WHERE name='جبنة غنم'").get().id;
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, unit_cost, at) VALUES (?,?,?,?,?)").run(it, 10, "استلام", 9, now - 5000);
const stock = () => Number(onHandMap().get(Number(it)) || 0);
const billNet = (sid) => db.prepare("SELECT COALESCE(SUM(amount),0) t FROM procure_bills WHERE supplier_id=?").get(sid).t;

// تذكير الساعة 9: المدير بالمقر وما في مشتريات
const at21 = Date.parse(new Date(Date.now() + 108e5).toISOString().slice(0, 10) + "T18:30:00Z"); // 21:30 بالأردن
const at20 = at21 - 3600000;
hq.markHqSeen(at20);
ok(!hq.purchaseReminder(at20).sent, "قبل الساعة 9 ما في تذكير");
hq.markHqSeen(at21 - 3600000);
ok(hq.purchaseReminder(at21).why === "owner-away", "المدير مش بالمقر ⇒ ما في تذكير");
hq.markHqSeen(at21);
const rm = hq.purchaseReminder(at21);
ok(rm.sent && db.prepare("SELECT COUNT(*) c FROM hq_chat WHERE thread='layla' AND text LIKE 'سجّلت مشتريات اليوم؟%'").get().c === 1, "ليلى بعتت «سجّلت مشتريات اليوم؟» على التلفون");
ok(!hq.purchaseReminder(at21 + 60000).sent && db.prepare("SELECT COUNT(*) c FROM hq_chat WHERE text LIKE 'سجّلت مشتريات اليوم؟%'").get().c === 1, "التذكير مرة وحدة باليوم");

// الجلسة اللحظية فيها الأداة لليلى (GA) ومش لعمر
aiCalls.length = 0;
let s = await post("/realtime/session", { employee: "layla" });
const sess = (aiCalls.find(c => /client_secrets/.test(c.url)) || {}).body?.session || {};
ok(s.ok && sess.tools && sess.tools[0].name === "record_purchase" && sess.tool_choice === "auto", "جلسة ليلى اللحظية فيها أداة record_purchase و tool_choice=auto");
const sch = sess.tools[0].parameters;
ok(["item", "qty", "unit_cost", "supplier", "unit"].every(k => sch.properties[k]) && sch.required.includes("unit_cost"), "مخطط الأداة {item, qty, unit_cost, supplier, unit}");
ok(/نصية/.test(sess.instructions) && /record_purchase/.test(sess.instructions), "تعليمات ليلى فيها تفسير اللهجة وتنادي الأداة");
aiCalls.length = 0;
await post("/realtime/session", { employee: "omar" });
const so = (aiCalls.find(c => /client_secrets/.test(c.url)) || {}).body?.session || {};
ok(so.tools && ["record_purchase", "save_note", "make_file"].every(n => so.tools.some(t => t.name === n)), "عمر (وكل موظف) عنده record_purchase و save_note و make_file بالصوت المباشر");

// 🎤 أداة الصوت: «اشتريت 65 نصية من هيثم سعر النصية 9.5 غنم»
const args = JSON.stringify({ item: "جبنة غنم", qty: 65, unit_cost: 9.5, supplier: "هيثم", unit: "نصية" });
let r = await post("/voice-purchase", { employee: "layla", args });
ok(r.ok && r.order_id && r.bill_id && /هيثم/.test(r.summary), "الشراء بالصوت انسجّل فوراً ورجّع ملخص وأرقام");
ok(stock() === 75, `المخزون زاد 65 (10 ⇒ ${stock()})`);
const sup = db.prepare("SELECT id FROM procure_suppliers WHERE name='هيثم'").get();
ok(!!sup, "المورد «هيثم» انضاف");
const bill = db.prepare("SELECT * FROM procure_bills WHERE id=?").get(r.bill_id);
ok(bill && bill.amount === 617.5 && bill.supplier_id === sup.id, `فاتورة المورد 617.5 (${bill && bill.amount})`);
const line = db.prepare("SELECT * FROM procure_order_lines WHERE order_id=?").get(r.order_id);
ok(line.unit_price === 9.5 && line.qty === 65 && line.unit === "نصية", "سطر أمر الشراء: 65 نصية × 9.5");
const mv = db.prepare("SELECT * FROM stock_moves WHERE id=?").get(r.move_id);
ok(mv.unit_cost === 9.5 && mv.kind === "استلام", "حركة استلام بتكلفة 9.5");
const costAfter = db.prepare("SELECT cost FROM stock_items WHERE id=?").get(it).cost;

// مشتريات اليوم
let td = await get("/purchases/today");
ok(td.count === 1 && td.total === 617.5 && td.by_supplier[0].name === "هيثم" && td.rows[0].source === "voice", "مشتريات اليوم: مجموع ومجموع لكل مورد");
const names = await get("/purchases/names");
ok(names.items.some(i => i.name === "جبنة غنم") && names.suppliers.includes("هيثم"), "أسماء الأصناف والموردين للإكمال التلقائي");

// ↩️ تراجع
r.undo = await post(`/purchases/${r.order_id}/undo`);
ok(r.undo.ok && stock() === 10, `التراجع رجّع المخزون (${stock()})`);
ok(billNet(sup.id) === 0 && db.prepare("SELECT COUNT(*) c FROM procure_bills WHERE supplier_id=?").get(sup.id).c === 2, "الفاتورة انلغت بفاتورة دائنة (السجل محفوظ، المستحق صفر)");
ok(db.prepare("SELECT status FROM procure_orders WHERE id=?").get(r.order_id).status === "ملغي", "أمر الشراء صار «ملغي»");
ok(db.prepare("SELECT COUNT(*) c FROM stock_moves WHERE ref_id=? AND kind='تسوية جرد'").get(String(r.order_id)).c === 1, "حركة تسوية عكسية (التاريخ ما انمسح)");
ok(db.prepare("SELECT cost FROM stock_items WHERE id=?").get(it).cost === 9 && costAfter !== undefined, "التكلفة رجعت لقبل الشراء");
const again = await post(`/purchases/${r.order_id}/undo`);
ok(again.ok && again.already && stock() === 10 && billNet(sup.id) === 0, "التراجع مرة ثانية ما بيعمل إشي (idempotent)");
td = await get("/purchases/today");
ok(td.count === 0 && td.total === 0 && td.rows[0].undone_at, "المتراجَع عنه ما بينحسب بالمجموع");
ok((await post("/purchases/999999/undo")).status === 400, "تراجع عن رقم مش موجود ⇒ مرفوض");

// مدخلات غلط + صلاحيات
for (const [a, m] of [[{ item: "جبنة غنم", qty: 0, unit_cost: 9.5, supplier: "هيثم" }, "كمية صفر"], [{ item: "جبنة غنم", qty: 5, supplier: "هيثم" }, "بدون سعر"],
  [{ item: "جبنة غنم", qty: 5, unit_cost: -1, supplier: "هيثم" }, "سعر سالب"], [{ qty: 5, unit_cost: 2, supplier: "هيثم" }, "بدون صنف"], [{ item: "x", qty: 5, unit_cost: 2 }, "بدون مورد"], ["{bad json", "JSON خربان"]]) {
  const x = await post("/voice-purchase", { employee: "layla", args: a });
  ok(!x.ok && x.status === 400, `مرفوض: ${m}`);
}
ok(!hq.validateAction({ ...hq.EMPLOYEES.find(e => e.id === "omar"), actions: [] }, { action: "stock_purchase", params: JSON.parse(args) }).ok, "موظف بلا صلاحية الشراء مرفوض");
ok((await post("/voice-purchase", { employee: "nobody", args })).status === 404, "موظف مش موجود مرفوض");
ok(stock() === 10, "ولا مدخل غلط غيّر المخزون");

// خانة المشتريات (المدير بيدخل بإيده)
const bx = await post("/purchases", { item: "جبنة عكاوي", qty: "4", unit: "تنكة", unit_cost: "30", supplier: "هيثم" });
ok(bx.ok && bx.total === 120 && db.prepare("SELECT unit FROM stock_items WHERE name='جبنة عكاوي'").get().unit === "تنكة", "خانة المشتريات: صنف جديد بوحدته");
ok((await get("/purchases/today")).rows[0].source === "box", "مصدره «الخانة»");
ok(!hq.purchaseReminder(at21).sent, "في مشتريات اليوم ⇒ ما في تذكير");

// /ask لليلى: تنفيذ مباشر بدون بطاقة
aiReply = 'تمام، بسجّلها.\nACTION: {"action":"stock_purchase","params":{"item":"جبنة غنم","qty":65,"unit_cost":9.5,"supplier":"هيثم","unit":"نصية"}}';
aiCalls.length = 0;
const a = await hq.employeeAnswer("layla", "اشتريت 65 نصية من هيثم سعر النصية 9.5 غنم");
ok(a.executed && a.executed.order_id && !a.action && stock() === 75, "ليلى عبر /ask بتسجّل مباشرة (بدون بطاقة) ومعها رقم للتراجع");
const pr = JSON.stringify((aiCalls.find(c => /chat\/completions/.test(c.url)) || {}).body || {});
ok(/نصية/.test(pr) && /شخل/.test(pr) && /سؤال واحد/.test(pr), "برومبت ليلى فيه قواعد تفسير المشتريات");
const k = await hq.employeeAnswer("khaled", "اشترينا");
ok(k.executed && k.executed.order_id && !k.action, "خالد (وكل موظف) بيسجّل الشراء مباشرة مع تراجع");

srv.close(); wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
