// 🧪 قسم تصدير الطلبات: فلترة بالصفحة واليوم، أي حالة، فقط اللي فيها رقم
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH)) process.env.DB_PATH = "./data/smoke-hq-export.db";
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
const { saveOrder } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 500));
const X = await import("../src/features/hq-export.js");
const now = Date.now(), D = 864e5;
let sn = 0;
const o = (page_id, page_name, phone, total, status, created_at, order_string = "شخل (2) + عكاوي (1)") =>
  { const sender_id = "s" + (++sn); return saveOrder({ page_id, page_name, sender_id, session_key: page_id + "_" + sender_id, order_string, total, area: "عمان", phone, status, messenger_url: "", created_at }); };
o("r", "أجبان الرياض", "0791111111", 30, "جديد", now);
o("r", "أجبان الرياض", "0792222222", 12, "ملغي", now);
o("r", "أجبان الرياض", "", 50, "جديد", now);            // بلا رقم ⇒ ما بيطلع
o("r", "أجبان الرياض", "0793333333", 9, "جديد", now - 2 * D); // يوم ثاني
o("g", "أجبان غزة", "0794444444", 20, "ناقص", now);
const x = X.exportFromText("اسمع بدي طلبات اجبان الرياض", now);
ok(x.page && x.page.page_id === "r", "فهم الصفحة «اجبان الرياض» بدون همزة");
ok(x.count === 2 && x.sum === 42, "طلبات اليوم بس، فيها رقم، حتى الملغي (2 طلب = 42د)");
ok(x.rows[0].qty === 3, "العدد محسوب من نص الطلب (2+1)");
ok(/0791111111/.test(x.text) && x.text.split("\n").length === 2, "قائمة مرتبة للنسخ سطر لكل طلب");
const all = X.exportFromText("طلبات اليوم كل الصفحات", now);
ok(all.count === 3 && !all.page, "كل الصفحات اليوم = 3 (الناقص محسوب)");
ok(X.exportFromText("طلبات اجبان غزه", now).count === 1, "صفحة ثانية بنفس الأسلوب");
ok(X.exportFromText("طلبات اجبان الرياض آخر اسبوع", now).count === 3, "آخر أسبوع بيجيب الطلب القديم");
const buf = await X.asXlsx(x.rows, "أجبان الرياض");
ok(buf.length > 1000 && buf.slice(0, 2).toString() === "PK", "ملف إكسل حقيقي");
ok(X.qtyOf("بدون أقواس") === null, "بلا كمية واضحة ⇒ فاضي، ما بنخترع");
// updateOrder: تعديل جزئي ما بيمسح الطلب ولا بيرجّع الحالة «جديد»
const { updateOrder, updateOrderStatus, db: DB } = await import("../src/db/database.js");
updateOrderStatus(1, "تم التوصيل"); updateOrder(1, { phone: "0790000000" });
const r1 = DB.prepare("SELECT * FROM orders WHERE id=1").get();
ok(r1.status === "تم التوصيل" && Number(r1.total) === 30 && r1.order_string && r1.phone === "0790000000", "تعديل الرقم بس ⇒ الطلب والقيمة والحالة ما تغيّروا");
wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
