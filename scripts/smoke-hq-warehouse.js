// 🧪 خالد (المستودع): شراء من مورد بطلب واحد + تصفير المخزون بدون مسح التاريخ
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-hq-wh.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

const { db } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 800));
await import("../src/features/stock.js"); await import("../src/features/procure.js");
const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "", json: async () => ({}) });
const hq = await import("../src/features/hq.js");
const wh = await import("../src/features/hq-warehouse.js");
const express = (await import("express")).default;

// سيرفر محلي بنفس الراوتر — المتصفح بينفّذ method+path+body بالضبط
const app = express(); app.use("/admin/f-api/hq", hq.router);
const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (a) => { const r = await realFetch(base + a.path, { method: a.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(a.body) }); return { status: r.status, ...(await r.json()) }; };

const khaled = hq.EMPLOYEES.find(e => e.id === "khaled"), omar = hq.EMPLOYEES.find(e => e.id === "omar");
ok(khaled.actions.includes("stock_purchase") && khaled.actions.includes("stock_reset"), "خالد عنده صلاحية الشراء والتصفير");
ok(/stock_purchase/.test(khaled.persona) && /stock_reset/.test(khaled.persona), "شخصية خالد فيها أمثلة الشراء والتصفير");

// التطبيع
ok(wh.normAr("جِبْنَة عكّاوي") === wh.normAr("جبنه عكاوي") && wh.normAr("أبو أحمد") === wh.normAr("ابو احمد"), "تطبيع الأسماء العربية (همزات، تاء مربوطة، تشكيل)");

// صنف موجود بتكلفة ورصيد
const now = Date.now();
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES (?,?,?,?,?,1,?)").run("جبنة عكاوي", "علبة", 3, 5, 0, now);
const ak = db.prepare("SELECT id FROM stock_items WHERE name='جبنة عكاوي'").get().id;
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, unit_cost, at) VALUES (?,?,?,?,?)").run(ak, 10, "استلام", 3, now - 1000);
db.prepare("INSERT INTO procure_suppliers (name, active, created_at) VALUES (?,1,?)").run("أبو أحمد", now);

// رفض المدخلات الغلط
const bad = (params, m) => ok(!hq.validateAction(khaled, { action: "stock_purchase", params }).ok, m);
bad({ item: "جبنة عكاوي", qty: 0, unit_cost: 3.5, supplier: "أبو أحمد" }, "كمية صفر ⇒ مرفوضة");
bad({ item: "جبنة عكاوي", qty: -5, unit_cost: 3.5, supplier: "أبو أحمد" }, "كمية سالبة ⇒ مرفوضة");
bad({ item: "جبنة عكاوي", qty: 5, unit_cost: 3.5 }, "بدون مورد ⇒ مرفوض");
bad({ item: "جبنة عكاوي", qty: 5, unit_cost: -1, supplier: "أبو أحمد" }, "سعر سالب ⇒ مرفوض");
ok(omar.actions.includes("stock_purchase"), "عمر (وكل موظف) صار عنده صلاحية الشراء");
ok(!hq.validateAction({ ...omar, actions: [] }, { action: "stock_purchase", params: { item: "x", qty: 1, unit_cost: 1, supplier: "y" } }).ok, "موظف بلا الصلاحية ⇒ مرفوض");
let r = await call({ method: "POST", path: "/admin/f-api/hq/warehouse/purchase", body: { item: "جبنة عكاوي", qty: 0, unit_cost: 2, supplier: "أبو أحمد" } });
ok(r.status === 400 && !r.ok, "الـ endpoint نفسه بيرفض كمية صفر");
r = await call({ method: "POST", path: "/admin/f-api/hq/warehouse/purchase", body: { item: "جبنة عكاوي", qty: 3, unit_cost: 2 } });
ok(r.status === 400 && !r.ok, "الـ endpoint بيرفض شراء بدون مورد");

// شراء حقيقي: «اشترينا 20 علبة جبنة عكاوي ب3.5 من مورد أبو أحمد» (كتابة مختلفة للاسم)
let v = hq.validateAction(khaled, { action: "stock_purchase", params: { item: "جبنه عكّاوي", qty: "20", unit_cost: "3.5", supplier: "ابو احمد" } });
ok(v.ok && v.action.path === "/admin/f-api/hq/warehouse/purchase" && v.action.method === "POST", "بطاقة الشراء بتأشّر على endpoint واحد");
ok(v.ok && /20/.test(v.action.summary) && /جبنة عكاوي/.test(v.action.summary) && /3\.5/.test(v.action.summary) && /70/.test(v.action.summary) && /أبو أحمد/.test(v.action.summary) && !/جديد/.test(v.action.summary),
  "الملخص: الكمية + الصنف الموجود + سعر الوحدة + الإجمالي 70 + المورد الموجود");
ok(db.prepare("SELECT COUNT(*) c FROM stock_moves").get().c === 1, "التحقق ما نفّذ إشي بالقاعدة");
r = await call(v.action);
ok(r.ok && r.item.id === ak && !r.item.created && !r.supplier.created, "التنفيذ: نفس الصنف ونفس المورد (بلا تكرار)");
ok(wh.findItem("جبنة عكاوي") && db.prepare("SELECT COALESCE(SUM(qty),0) q FROM stock_moves WHERE item_id=?").get(ak).q === 30, "الرصيد 10 + 20 = 30");
const mv = db.prepare("SELECT * FROM stock_moves WHERE item_id=? ORDER BY id DESC").get(ak);
ok(mv.kind === "استلام" && mv.unit_cost === 3.5 && mv.ref_type === "procure" && mv.ref_id === String(r.order_id), "حركة «استلام» بسعر 3.5 ومرجعها أمر الشراء");
ok(db.prepare("SELECT cost FROM stock_items WHERE id=?").get(ak).cost === 3.33, "تكلفة الصنف = متوسط مرجّح (10×3 + 20×3.5)/30 = 3.33");
const po = db.prepare("SELECT * FROM procure_orders WHERE id=?").get(r.order_id);
const pl = db.prepare("SELECT * FROM procure_order_lines WHERE order_id=?").get(r.order_id);
ok(po && po.status === "مستلم" && po.supplier_id === r.supplier.id && pl.qty === 20 && pl.received_qty === 20 && pl.unit_price === 3.5, "أمر شراء مستلم بالكامل عند المورد");
const bill = db.prepare("SELECT * FROM procure_bills WHERE order_id=?").get(r.order_id);
ok(bill && bill.amount === 70 && bill.supplier_id === r.supplier.id, "فاتورة مورد 70د مربوطة بالأمر (مستحق للمورد)");
ok(db.prepare("SELECT COUNT(*) c FROM procure_cost_hist WHERE supplier_id=? AND price=3.5").get(r.supplier.id).c === 1, "سعر الشراء بتاريخ التكلفة");

// صنف ومورد جدد
v = hq.validateAction(khaled, { action: "stock_purchase", params: { item: "لبنة بلدية", qty: 8, unit_cost: 2.25, supplier: "مزرعة السلط" } });
ok(v.ok && /صنف جديد/.test(v.action.summary) && /مورد جديد/.test(v.action.summary) && /18/.test(v.action.summary), "صنف ومورد جدد ⇒ الملخص بيوضّح إنهم جداد");
r = await call(v.action);
ok(r.ok && r.item.created && r.supplier.created && r.cost === 2.25 && r.stock === 8, "التنفيذ أنشأ الصنف والمورد بتكلفة 2.25 ورصيد 8");
const lab = r.item.id;

// تصفير صنف واحد
v = hq.validateAction(khaled, { action: "stock_reset", params: { item: "لبنه بلديه" } });
ok(v.ok && /1 صنف/.test(v.action.summary) && /8/.test(v.action.summary), "تصفير صنف واحد: الملخص فيه صنف واحد و8 وحدات");
r = await call(v.action);
ok(r.ok && r.count === 1 && db.prepare("SELECT COALESCE(SUM(qty),0) q FROM stock_moves WHERE item_id=?").get(lab).q === 0, "اللبنة صارت صفر");
ok(db.prepare("SELECT COALESCE(SUM(qty),0) q FROM stock_moves WHERE item_id=?").get(ak).q === 30, "العكاوي ما انمسّت");

// تصفير كامل (مع صنف رصيده سالب)
db.prepare("INSERT INTO stock_items (name, unit, cost, price, active, created_at) VALUES ('جبنة حلوم','حبة',4,6,1,?)").run(now);
const hl = db.prepare("SELECT id FROM stock_items WHERE name='جبنة حلوم'").get().id;
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, at) VALUES (?,?,?,?)").run(hl, -2, "بيع", now);
const movesBefore = db.prepare("SELECT COUNT(*) c FROM stock_moves").get().c;
v = hq.validateAction(khaled, { action: "stock_reset", params: {} });
ok(v.ok && /تصفير 2 صنف/.test(v.action.summary) && /28/.test(v.action.summary), "تصفير الكل: صنفين بمجموع 28 وحدة (30 + −2)");
r = await call(v.action);
const bal = db.prepare("SELECT i.id, COALESCE(SUM(m.qty),0) q FROM stock_items i LEFT JOIN stock_moves m ON m.item_id=i.id GROUP BY i.id").all();
ok(r.ok && bal.every(b => Math.abs(b.q) < 1e-9), "كل الأصناف رصيدها صفر");
ok(db.prepare("SELECT COUNT(*) c FROM stock_moves").get().c === movesBefore + 2, "التاريخ محفوظ: انضافت حركتين بس وما انمسح إشي");
ok(db.prepare("SELECT COUNT(*) c FROM stock_moves WHERE kind='تسوية جرد'").get().c === 3, "التصفير بحركات «تسوية جرد»");
ok(!hq.validateAction(khaled, { action: "stock_reset", params: {} }).ok, "مخزون مصفّر ⇒ ما في إشي يتصفّر");
ok(!hq.validateAction(khaled, { action: "stock_reset", params: { item: "صنف وهمي" } }).ok, "تصفير صنف مش موجود ⇒ مرفوض");

srv.close();
wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
