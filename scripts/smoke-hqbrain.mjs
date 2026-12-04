// اختبار عقل الشركة المشترك — قاعدة بيانات تجريبية فقط
import fs from "fs";
const DB = "./data/smoke-hqbrain.db";
for (const f of [DB, DB + "-wal", DB + "-shm"]) { try { fs.unlinkSync(f); } catch {} }
process.env.DB_PATH = DB; process.env.NODE_ENV = "test";
const { db } = await import("../src/db/database.js");
await import("../src/features/stock.js"); await import("../src/features/service.js");
await import("../src/features/cash.js"); await import("../src/features/finance.js");
await import("../src/features/delivery.js"); await import("../src/features/team.js");
const B = await import("../src/features/hq-brain.js");
const assert = (c, m) => { if (!c) { console.error("❌", m); process.exit(1); } console.log("✅", m); };
const now = Date.now();
db.prepare(`INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES ('p1','صفحة','s1','x',25,'عمان','0791234567','جديد',?)`).run(now);
db.prepare(`INSERT INTO stock_items (name,reorder_point,created_at) VALUES ('كريم',5,?)`).run(now);
db.prepare(`INSERT INTO service_tickets (order_id,phone,subject,status,opened_at,created_at) VALUES (1,'0791234567','تأخير','جديد',?,?)`).run(now - 7200000, now);
db.prepare(`INSERT INTO cash_accounts (name,created_at) VALUES ('صندوق',?)`).run(now);
db.prepare(`INSERT INTO cash_moves (account_id,amount,kind,at) VALUES (1,100,'in',?)`).run(now);
db.prepare(`INSERT INTO finance_expenses (category,amount,spent_at,created_at) VALUES ('إعلانات',50,?,?)`).run(now, now);
const b = B.companyBrief("omar");
console.log(b);
assert(b.length <= 1200, "brief ≤2500");
assert(/1 طلب بقيمة 25/.test(b), "sales today real");
assert(/كريم=0/.test(b), "low stock");
assert(/شكاوى مفتوحة: 1/.test(b), "open complaints");
assert(/إجمالي 100/.test(b), "cash");
assert(/تكلفة الطلب: 50/.test(b), "ad cost per order");
assert(B.companyBrief("nope").length > 0, "unknown emp ok");
const h = B.handoffPrompt();
assert(h.includes("team_task") && !h.includes("${"), "handoff roster");
assert(B.detectRefs("شو وضع ٠٧٩١٢٣٤٥٦٧").phone === "0791234567", "arabic digits phone");
assert(B.detectRefs("طلب #1 وين").orderId === 1, "order id");
const c1 = await B.customerContext("الزبون 0791234567 شو قصته");
console.log(c1); assert(/1 طلب/.test(c1), "customer by phone");
const c2 = await B.customerContext("طلب رقم 1"); assert(c2.length > 0, "customer by order");
assert((await B.customerContext("طلب رقم 999")) === "" && B.detectRefs("كم طلب 2025؟").orderId === null, "missing order");
assert((await B.customerContext("مرحبا")) === "", "no refs → empty");
db.close(); for (const f of [DB, DB + "-wal", DB + "-shm"]) { try { fs.unlinkSync(f); } catch {} }
console.log("hqbrain smoke OK");
