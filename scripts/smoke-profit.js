// 🧪 الأرباح: مسلّم فقط + تكلفة فعلية من المشتريات (Bug 8) + ربح كل صفحة (Bug 11)
process.env.DB_PATH = "./data/smoke-profit.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

const D = await import("../src/db/database.js");
const { db } = D;
await new Promise(r => setTimeout(r, 500));
await import("../src/features/stock.js");
await import("../src/features/delivery.js");
await import("../src/features/hq-warehouse.js");
const reports = await import("../src/features/reports.js");

const now = Date.now();
const ins = db.prepare("INSERT INTO orders (page_id,page_name,order_string,total,status,created_at) VALUES (?,?,?,?,?,?)");
const o = (pg, pn, s, t, st) => Number(ins.run(pg, pn, s, t, st, now - 3600000).lastInsertRowid);
// صفحة A
const a1 = o("A", "صفحة أ", "جبنة غنم (2 نصية)", 30, "تم التسليم");
o("A", "صفحة أ", "جبنة غنم (1 نصية)", 15, "تم الشحن");       // بالطريق — مش إيراد
o("A", "صفحة أ", "جبنة غنم (5 نصية)", 75, "ملغي");           // ملغي
const a4 = o("A", "صفحة أ", "جبنة غنم (1 نصية)", 15, "تم التسليم"); // بوليصته مرتجعة
o("A", "صفحة أ", "جبنة غنم (1 نصية)", 15, "جديد");
// صفحة B: صنف بلا مشتريات (تكلفة ثابتة) وصنف بلا تكلفة نهائياً
const b1 = o("B", "صفحة ب", "حلوم (2 كيس) + لبنة (1 علبة)", 20, "تم التسليم");
// طلب قديم خارج الفترة
ins.run("A", "صفحة أ", "جبنة غنم (1 نصية)", 15, "تم التسليم", now - 90 * 86400000);

// تكاليف: الجدول الثابت يقول غنم=5 (غلط)، والمشتريات الفعلية: 10×8 + 30×12 ⇒ متوسط مرجح 11
D.setCost("جبنة غنم", 5);
D.setCost("حلوم", 3);
const logIns = db.prepare(`INSERT INTO hq_purchase_log (order_id,item_name,qty,unit_cost,total,created_at,undone_at,move_id) VALUES (?,?,?,?,?,?,?,?)`);
logIns.run(1, "جبنة غنم", 10, 8, 80, now, null, null);
logIns.run(2, "جبنة غنم", 30, 12, 360, now, null, null);
logIns.run(3, "جبنة غنم", 100, 100, 10000, now, now, null);   // متراجع عنه ⇒ ما بينحسب
// استلام مخزون بسعر لصنف ثاني (مصدر مشتريات فعلي ثاني)
db.prepare("INSERT INTO stock_items (name,unit,cost,price,created_at) VALUES ('لبنة','علبة',0,0,?)").run(now);
const lab = db.prepare("SELECT id FROM stock_items WHERE name='لبنة'").get().id;
db.prepare("INSERT INTO stock_moves (item_id,qty,kind,unit_cost,at) VALUES (?,?,?,?,?)").run(lab, 4, "استلام", 2.5, now);

// بوالص: مرتجعة لـ a4، وأجرة توصيل لـ a1 و b1
db.prepare("INSERT INTO delivery_couriers (name, created_at) VALUES ('مندوب', ?)").run(now);
const cid = db.prepare("SELECT id FROM delivery_couriers LIMIT 1").get().id;
const wb = db.prepare("INSERT INTO delivery_waybills (tracking,courier_id,area,status,order_id,fee,shipped_at,created_at) VALUES (?,?,?,?,?,?,?,?)");
wb.run("T1", cid, "عمان", "تم التسليم", a1, 2, now, now);
wb.run("T4", cid, "عمان", "مرتجع", a4, 1.5, now, now);
wb.run("T5", cid, "عمان", "تم التسليم", b1, 3, now, now);

// ── Bug 8: profitReport ──
const costs = D.actualUnitCosts();
ok(near(costs["جبنة غنم"].cost, 11) && costs["جبنة غنم"].source === "purchases", "تكلفة غنم = متوسط مرجح للمشتريات الفعلية (11) مش الثابت (5)، والمتراجع عنه مستثنى");
ok(near(costs["لبنة"].cost, 2.5) && costs["لبنة"].source === "purchases", "استلام مخزون بسعر = مصدر تكلفة فعلي");
ok(costs["حلوم"].source === "static", "صنف بلا مشتريات ⇒ احتياط من الجدول الثابت");

const from = now - 30 * 86400000;
const pr = D.profitReport({ from });
ok(pr.orders === 2, "الإيراد من المسلّم فقط (طلبين) — بدون بالطريق/ملغي/مرتجع/جديد: " + pr.orders);
ok(near(pr.revenue, 50), "الإيراد = 30 + 20 = 50: " + pr.revenue);
// غنم 2×11=22 + حلوم 2×3=6 + لبنة 1×2.5=2.5 = 30.5
ok(near(pr.cost, 30.5), "تكلفة البضاعة = 22 + 6 + 2.5 = 30.5: " + pr.cost);
ok(near(pr.profit, 19.5), "الربح = 19.5: " + pr.profit);
ok(pr.excluded.in_transit === 1 && pr.excluded.cancelled === 1 && pr.excluded.returned === 1, "عدّادات المستثنى صحيحة");
ok(pr.cost_estimated && pr.cost_flags.some(f => f.product === "حلوم" && f.reason === "static"), "الصنف بالتكلفة الثابتة معلَّم");
ok(D.profitReport().orders === 3, "بدون فترة: يشمل الطلب القديم المسلّم");
// توقيع قديم بدون وسائط لسا شغّال
ok(typeof D.profitReport({}).revenue === "number", "profitReport({}) لسا بيرجع نفس الحقول");

// صنف بلا أي تكلفة ⇒ missing
ins.run("B", "صفحة ب", "مجهول (1 حبة)", 9, "تم التسليم", now - 1000);
ok(D.profitReport({ from }).cost_flags.some(f => f.product === "مجهول" && f.reason === "missing"), "صنف بلا تكلفة نهائياً معلَّم missing");

// ── Bug 11: ربح كل صفحة ──
const pnl = D.perPagePnl({ from });
const A = pnl.pages.find(p => p.page_id === "A"), B = pnl.pages.find(p => p.page_id === "B");
ok(A && A.orders_total === 5 && A.orders_delivered === 1 && A.orders_in_transit === 1 && A.orders_cancelled === 1 && A.orders_returned === 1 && A.orders_open === 1, "صفحة أ: عدّادات الطلبات صحيحة");
ok(near(A.revenue, 30) && near(A.cogs, 22) && near(A.gross_profit, 8), "صفحة أ: إيراد 30، تكلفة 22، ربح إجمالي 8");
ok(near(A.delivery_fees, 3.5) && near(A.net_profit, 4.5), "صفحة أ: أجور توصيل 3.5 (تشمل المرتجع) وصافي 4.5");
ok(near(A.margin_pct, 26.7), "صفحة أ: هامش 26.7%: " + A.margin_pct);
ok(B && near(B.revenue, 29) && near(B.cogs, 8.5) && near(B.delivery_fees, 3), "صفحة ب: إيراد 29، تكلفة 8.5، توصيل 3");
ok(near(pnl.totals.revenue, 59) && pnl.totals.orders_delivered === 3, "الإجماليات صحيحة");

// ── الـ API ──
const express = (await import("express")).default;
const app = express(); app.use("/admin/f-api/reports", reports.router);
const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}/admin/f-api/reports`;
const day = d => new Date(d + 3 * 3600000).toISOString().slice(0, 10);
let r = await fetch(`${base}/page-pnl?from=${day(now - 86400000)}&to=${day(now)}`);
let j = await r.json();
ok(r.status === 200 && Array.isArray(j.pages) && j.pages.length === 2 && near(j.totals.revenue, 59), "GET /page-pnl بفترة بيرجع الصفحتين والإجمالي");
r = await fetch(`${base}/page-pnl`); j = await r.json();
ok(r.status === 200 && j.totals && "margin_pct" in j.totals, "GET /page-pnl بدون فترة = آخر 30 يوم");
srv.close();

const html = fs.readFileSync("./public/features-reports.html", "utf8");
ok(/data-tab="pnl"/.test(html) && /\/page-pnl/.test(html) && /ربح كل صفحة/.test(html), "تبويب «ربح كل صفحة» موجود بصفحة التقارير");

console.log(`\n${pass} ✅ / ${fail} ❌`);
wipe();
process.exit(fail ? 1 : 0);
