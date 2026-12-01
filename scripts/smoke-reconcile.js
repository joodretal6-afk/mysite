// 🧪 مطابقة فلوس التوصيل: المستحق (البوالص) × الكشف (المحاسبة/يدوي) × الواصل (الخزنة)
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-reconcile.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
process.env.COURIER_SYNC_DISABLE = "1";
import fs from "node:fs";
fs.mkdirSync("./data", { recursive: true });
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

const { db } = await import("../src/db/database.js");
await import("../src/features/delivery.js");
await import("../src/features/accounting.js");
await import("../src/features/cash.js");
const R = await import("../src/features/reconcile.js");

const TZ = 10800 * 1000, at = d => Date.parse(d + "T12:00:00Z") - TZ, now = Date.now();
// قاعدة فاضية
let s = R.reconcile({ from: "2026-11-01", to: "2026-11-30" });
ok(s.rows.length === 0 && s.totals.owed === null, "فاضي ⇒ بلا أرقام مخترعة");

const cid = Number(db.prepare("INSERT INTO delivery_couriers (name, created_at) VALUES ('درب', ?)").run(now).lastInsertRowid);
const wb = db.prepare(`INSERT INTO delivery_waybills (tracking,courier_id,area,status,cod_amount,fee,shipped_at,closed_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)`);
wb.run("T1", cid, "عمان", "تم التسليم", 30, 2, at("2026-11-03"), at("2026-11-05"), now);
wb.run("T2", cid, "عمان", "تم التسليم", 20, 2, at("2026-11-04"), at("2026-11-06"), now);
wb.run("T3", cid, "إربد", "مرتجع", 15, 2, at("2026-11-04"), at("2026-11-07"), now);     // مش مسلّم
wb.run("T4", cid, "عمان", "تم التسليم", 99, 2, at("2026-10-01"), at("2026-10-02"), now); // برّا الفترة
db.prepare(`INSERT INTO acc_statements (courier,period_from,period_to,gross,fees,net,created_at) VALUES ('درب','2026-11-01','2026-11-15',50,4,44,?)`).run(now);
const acc = Number(db.prepare("INSERT INTO cash_accounts (name, created_at) VALUES ('صندوق', ?)").run(now).lastInsertRowid);
db.prepare("INSERT INTO cash_settlements (courier,account_id,amount,fee,day,created_at) VALUES ('درب',?,40,0,'2026-11-20',?)").run(acc, now);

s = R.reconcile({ from: "2026-11-01", to: "2026-11-30" });
const d = s.rows.find(r => r.courier === "درب");
ok(d && d.delivered_count === 2 && d.cod_total === 50 && d.fees_total === 4 && d.owed === 46, "المستحق = تحصيل المسلّم (50) − الأجور (4) = 46");
ok(d.statement === 44 && d.statement_acc === 44, "الكشف من المحاسبة = 44");
ok(d.received === 40, "الواصل من الخزنة = 40");
ok(d.diff_owed_received === 6 && d.diff_statement_received === 4 && d.diff_owed_statement === 2 && d.status === "في فرق", "الفروقات 6 / 4 / 2");

// كشف يدوي لشركة ما إلها كشف
let threw = false; try { R.addStatement({ courier: "", period_from: "2026-11-01", period_to: "2026-11-30", amount: 5 }); } catch { threw = true; }
ok(threw, "كشف بلا شركة مرفوض");
const express = (await import("express")).default;
const app = express(); app.use("/r", R.router);
const srv = await new Promise(r => { const x = app.listen(0, "127.0.0.1", () => r(x)); });
const base = `http://127.0.0.1:${srv.address().port}/r`;
const post = await (await fetch(base + "/statements", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ courier: "درب", period_from: "2026-11-16", period_to: "2026-11-30", amount: 2, note: "كشف ورقي" }) })).json();
ok(post.ok && post.id, "POST /statements حفظ مبلغ كشف يدوي");
const api = await (await fetch(base + "/summary?from=2026-11-01&to=2026-11-30")).json();
const d2 = api.rows.find(r => r.courier === "درب");
ok(api.ok && d2.statement === 46 && d2.statement_manual === 2 && d2.diff_owed_statement === 0, "الكشف = محاسبة + يدوي = 46 ويطابق المستحق");
const cs = await (await fetch(base + "/couriers")).json();
ok(cs.couriers.includes("درب"), "قائمة الشركات من كل المصادر");
const oct = R.reconcile({ from: "2026-10-01", to: "2026-10-31" }).rows.find(r => r.courier === "درب");
ok(oct.owed === 97 && oct.received === null && oct.statement === null, "تشرين الأول: مستحق 97 بلا كشف ولا واصل");
const bad = await fetch(base + "/summary?from=2026-12-01&to=2026-11-01");
ok(bad.status === 400, "فترة مقلوبة مرفوضة");
ok(fs.existsSync("public/features-reconcile.html"), "صفحة المطابقة موجودة");

srv.close();
console.log(`\n${pass} نجح، ${fail} فشل`);
wipe();
process.exit(fail ? 1 : 0);
