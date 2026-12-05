// 🧪 ملفات الموظفين (PDF/Excel): بيانات حقيقية من مصادر محددة، إكسل حقيقي، سجل محفوظ، وسطر FILE: من رد الموظف
process.env.DB_PATH = "./data/smoke-hq-files.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
process.env.OPENAI_API_KEY = "test-key";

const { db, saveOrder } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 800));
await import("../src/features/stock.js"); await import("../src/features/procure.js");
const realFetch = globalThis.fetch;
let aiReply = "تمام.";
globalThis.fetch = async (url, opts) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: aiReply } }] }) });
const hq = await import("../src/features/hq.js");
const F = await import("../src/features/hq-files.js");
const ExcelJS = (await import("exceljs")).default;

// ── بيانات مزروعة ──
const now = Date.now(), D = 864e5;
let sn = 0;
const o = (page_id, page_name, phone, total, status, created_at, order_string = "شخل (2) + عكاوي (1)") =>
  { const sender_id = "s" + (++sn); return saveOrder({ page_id, page_name, sender_id, session_key: page_id + "_" + sender_id, order_string, total, area: "عمان", phone, status, messenger_url: "", created_at }); };
o("r", "أجبان الرياض", "0791111111", 30, "جديد", now);
o("r", "أجبان الرياض", "0792222222", 12, "ملغي", now);
// طلب قديم بدون رقم (محاكاة بيانات موروثة) — نحقنه مباشرة لأن الحفظ العادي صار يرفض بدون رقم
db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES ('r','أجبان الرياض','sNP','شخل (2) + عكاوي (1)',50,'عمان','','جديد',?)").run(now);
o("r", "أجبان الرياض", "0793333333", 9, "جديد", now - 3 * D);
o("g", "أجبان غزة", "0794444444", 20, "جديد", now - 40 * D, "حلوم (4)");
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES (?,?,?,?,?,1,?)").run("جبنة غنم", "نصية", 9, 12, 5, now);
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES (?,?,?,?,?,1,?)").run("جبنة عكاوي", "كيلو", 4, 6, 2, now);
const gh = db.prepare("SELECT id FROM stock_items WHERE name='جبنة غنم'").get().id, ak = db.prepare("SELECT id FROM stock_items WHERE name='جبنة عكاوي'").get().id;
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, unit_cost, at) VALUES (?,?,?,?,?)").run(gh, 3, "استلام", 9, now - 5000);
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, unit_cost, at) VALUES (?,?,?,?,?)").run(ak, 20, "استلام", 4, now - 5000);
const pr = hq.voicePurchase("layla", { item: "جبنة غنم", qty: 10, unit_cost: 9.5, supplier: "هيثم", unit: "نصية" });
ok(pr.ok, "شراء مزروع عبر ليلى");

// ── المصادر ──
const ord = F.buildDataset("orders", { period: "month" });
ok(ord.rows.length === 4 && ord.totals.total === 101, "orders: آخر 30 يوم = 4 طلبات (101د) والقديم برّا");
ok(F.buildDataset("orders", { period: "month", has_phone: true }).rows.length === 3, "فلتر has_phone");
ok(F.buildDataset("orders", { period: "all", page: "اجبان غزه" }).rows.length === 1, "فلتر الصفحة بالاسم (بدون همزة/تاء مربوطة)");
ok(F.buildDataset("orders", { period: "today", status: "ملغي" }).rows.length === 1, "فلتر الحالة + اليوم");
const fromDay = new Date(now - 3 * D + 3 * 36e5).toISOString().slice(0, 10);
ok(F.buildDataset("orders", { from: fromDay, to: fromDay }).rows.length === 1, "from/to بالتاريخ");
const sbd = F.buildDataset("sales_by_day", { period: "week" });
ok(sbd.totals.total === 89 && sbd.totals.orders === 3, "sales_by_day: بدون الملغي (89د / 3 طلبات)");
ok(F.buildDataset("sales_by_page", { period: "all" }).rows.length === 2, "sales_by_page: صفحتين");
ok(F.buildDataset("top_products", { period: "all" }).rows[0].product === "شخل", "top_products من نص الطلبات");
const st = F.buildDataset("stock");
const ghRow = st.rows.find(r => r.name === "جبنة غنم");
ok(ghRow && ghRow.qty === 13, "stock: رصيد جبنة غنم 3+10 = 13");
ok(F.buildDataset("stock", { low: true }).rows.length === 0 && F.buildDataset("stock_low").rows.length === 0, "stock low: ما في منخفض");
const pu = F.buildDataset("purchases", { period: "today" });
ok(pu.rows.length === 1 && pu.totals.total === 95 && pu.rows[0].supplier === "هيثم", "purchases: من hq_purchase_log (95د)");
ok(F.buildDataset("purchases", { supplier: "مش موجود" }).rows.length === 0, "فلتر المورد");
const sup = F.buildDataset("suppliers");
ok(sup.rows.some(r => r.name === "هيثم" && r.balance === 95), "suppliers: رصيد هيثم المستحق 95د");
ok(F.buildDataset("customers").rows.length === 4, "customers: من الطلبات حسب الهاتف");
{ const nd = F.buildDataset("notes"); ok(nd && (nd.missing === true || Array.isArray(nd.rows)), "notes: بيشتغل سواء الدفتر موجود أو لأ (بلا كراش)"); }
ok(F.buildDataset("employees").rows.length === hq.EMPLOYEES.length, "employees");
for (const s of ["stock_moves", "supplier_bills", "expenses", "parcels", "tickets", "tasks", "text"]) { let e = null; try { F.buildDataset(s, {}); } catch (x) { e = x; } ok(!e, `مصدر ${s} بيشتغل`); }
let bad = null; try { F.buildDataset("users", {}); } catch (e) { bad = e; }
ok(bad && /غير معروف/.test(bad.message), "مصدر مش بالقائمة مرفوض (users)");
let proto = null; try { F.buildDataset("__proto__", {}); } catch (e) { proto = e; }
ok(!!proto, "__proto__ مرفوض");
ok(!F.createFile("omar", { format: "pdf", source: "settings" }).ok, "createFile: مصدر مجهول مرفوض");
ok(!F.createFile("omar", { format: "docx", source: "orders" }).ok, "createFile: صيغة مش مدعومة مرفوضة");

// ── الإكسل ──
const cf = F.createFile("khaled", { format: "xlsx", title: "رصيد المخزون", source: "stock" }, "خالد");
ok(cf.ok && cf.rows === 2 && cf.preview.length === 2, "createFile بيرجّع id وعدد الأسطر ومعاينة");
const rec = db.prepare("SELECT * FROM hq_files WHERE id=?").get(cf.id);
ok(rec && rec.employee === "khaled" && rec.format === "xlsx" && JSON.parse(rec.spec).source === "stock", "سجل الملف محفوظ بـ hq_files");
const buf = await F.datasetXlsx(F.fileDataset(cf.id));
ok(buf.slice(0, 2).toString() === "PK", "إكسل حقيقي (PK)");
const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const ws = wb.worksheets[0];
ok(ws.views[0].rightToLeft === true, "الورقة من اليمين لليسار");
ok(ws.getRow(4).getCell(1).value === "الصنف" && ws.getRow(5).getCell(1).value && ws.getRow(6).getCell(1).value, "رأس الجدول + سطرين بيانات");
const totRow = ws.getRow(7); ok(/صنف/.test(String(totRow.getCell(1).value)) && Number(totRow.getCell(5).value) === r2(st.rows.reduce((a, r) => a + r.value, 0)) && Number(totRow.getCell(5).value) > 0, "سطر المجموع (القيمة الكلية)");

// ── سطر FILE: من رد الموظف ──
aiReply = 'جهّزتلك التقرير.\nFILE: {"format":"pdf","title":"تقرير مبيعات الأسبوع","source":"sales_by_day","filters":{"period":"week"}}';
const ans = await hq.employeeAnswer("omar", "ابعتلي تقرير مبيعات الأسبوع PDF");
ok(ans.file && ans.file.id && ans.file.format === "pdf" && ans.file.rows === sbd.rows.length, "employeeAnswer: سطر FILE ⇒ حقل file بملف حقيقي");
ok(!/FILE:/.test(ans.answer) && /جهّزتلك/.test(ans.answer), "سطر FILE انشال من نص الرد");
aiReply = 'أكيد.\nFILE: {"format":"xlsx","source":"passwords"}';
const ans2 = await hq.employeeAnswer("omar", "ملف كلمات السر");
ok(!ans2.file && /غير معروف/.test(ans2.file_error || ""), "مصدر مخترع من الذكاء ⇒ file_error بدون ملف");
aiReply = 'تفضل.\nFILE: {"format":"pdf","title":"رسالة لمورد","source":"text","text":"السيد هيثم المحترم،\\nنرجو تأمين 20 نصية."}';
const ans3 = await hq.employeeAnswer("fares", "اكتبلي رسالة للمورد PDF");
ok(ans3.file && ans3.file.has_text && ans3.file.rows === 0, "فارس كمان بيطلع ملف نصي (رسالة) لما يطلب PDF");

// ── المسارات ──
const express = (await import("express")).default;
const app = express(); app.use("/admin/f-api/hq", hq.router);
const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}/admin/f-api/hq`;
const pj = await (await realFetch(base + "/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employee: "sami", spec: { format: "xlsx", title: "طلبات اليوم", source: "orders", filters: { period: "today" } } }) })).json();
ok(pj.ok && pj.rows === 3, "POST /files");
const bj = await realFetch(base + "/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employee: "sami", spec: { source: "users" } }) });
ok(bj.status === 400, "POST /files بمصدر مجهول = 400");
const jj = await (await realFetch(base + `/files/${pj.id}.json`)).json();
ok(jj.ok && jj.rows.length === 3 && jj.columns.length && /طلبات اليوم/.test(jj.filename), "GET /files/:id.json للـ PDF");
const xr = await realFetch(base + `/files/${pj.id}.xlsx?open=1`);
const xb = Buffer.from(await xr.arrayBuffer());
ok(xr.ok && xb.slice(0, 2).toString() === "PK" && /\.open\.xlsx/.test(decodeURIComponent(xr.headers.get("content-disposition"))), "GET /files/:id.xlsx (+ علامة .open للفتح بسطح المكتب)");
const lj = await (await realFetch(base + "/files")).json();
ok(lj.items.length >= 4 && lj.items[0].id === pj.id, "GET /files قائمة الملفات (الأحدث أول)");
ok((await realFetch(base + "/files/99999.json")).status === 404, "ملف مش موجود = 404");
ok(hq.realtimeTools(hq.EMPLOYEES.find(e => e.id === "omar")).some(t => t.name === "make_file"), "أداة make_file بالصوت المباشر لكل الموظفين");
srv.close();
function r2(v) { return Math.round(v * 100) / 100; }
wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
