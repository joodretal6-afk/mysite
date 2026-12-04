import fs from "fs";
const DBP = "./data/smoke-finance-plus.db";
const clean = () => { for (const s of ["", "-wal", "-shm"]) try { fs.unlinkSync(DBP + s); } catch {} };
clean();
process.env.DB_PATH = DBP;
const { db } = await import("../src/db/database.js");
// إنشاء جداول الأقسام الموجودة (كل وحدة بتعمل CREATE TABLE IF NOT EXISTS)
for (const m of ["accounting", "cash", "finance", "courier", "delivery"]) { try { await import(`../src/features/${m}.js`); } catch (e) { console.log("skip", m, e.message); } }
const X = await import("../src/features/finance-plus.js");
let fails = 0;
const t = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const now = Date.now(), H = 3600000, D = 86400000;
const day = (ts) => new Date(ts + 3 * H).toISOString().slice(0, 10);
try {
  // فاضي: لازم يقول ناقص بدون ما يخترع
  const e0 = X.codLeaks(now); t(e0.missing.length > 0 && e0.items.length === 0, "0 بيانات فاضية = ناقصة");

  const ins = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const o1 = ins.run("P1", "صفحة1", "S1", "جبنة (2 كيلو)", 10, "عمان", "0790", "تم التسليم", now - 10 * D).lastInsertRowid;
  const o2 = ins.run("P1", "صفحة1", "S2", "جبنة (1 كيلو)", 5, "عمان", "0791", "تم التسليم", now - 9 * D).lastInsertRowid;
  ins.run("P1", "صفحة1", "S3", "لبنة (1 علبة)", 3, "اربد", "0792", "تم التسليم", now - 8 * D);
  ins.run("P1", "صفحة1", "S4", "جبنة (1 كيلو)", 5, "عمان", "0793", "جديد", now - 20 * D);
  db.prepare("INSERT INTO product_costs (product,cost,updated_at) VALUES ('جبنة',6,?)").run(now);
  const st = db.prepare("INSERT INTO acc_statements (filename,courier,created_at) VALUES ('a','سريع',?)").run(now).lastInsertRowid;
  const ar = db.prepare("INSERT INTO acc_rows (statement_id,tracking,amount,fee,net,state,order_id,created_at) VALUES (?,?,?,?,?,?,?,?)");
  ar.run(st, "T1", 9, 2.5, 6.5, "مُحصّل", o1, now);
  ar.run(st, "T2", 5, 1.75, 3.25, "مُحصّل", o2, now);

  const l = X.codLeaks(now); t(l.items.length === 1 && l.items[0].amount === 3, "1 مصيدة تسريب الكاش");
  X.markReviewed("cod_leak", l.items[0].order_id); t(X.codLeaks(now).items.length === 0, "1b تعليم كمراجَع");

  const acc = db.prepare("INSERT INTO courier_accounts (page_id,page_name,created_at) VALUES ('P1','صفحة1',?)").run(now).lastInsertRowid;
  const cp = db.prepare("INSERT INTO courier_parcels (account_id,ref,cod_amount,status,first_seen,last_seen) VALUES (?,?,?,?,?,?)");
  cp.run(acc, "T1", 9, "delivered", now - 10 * D, now - 9 * D);
  cp.run(acc, "T9", 20, "delivered", now - 20 * D, now - 16 * D);
  cp.run(acc, "T8", 7, "returned", now - 5 * D, now - 4 * D);
  const f = X.courierFloat(now); t(f.stats["إجمالي عند الشركة"] === 20 && f.stats["+15 يوم"] === 20, "2 فلوس عند التوصيل");

  const a = X.statementAudit(); t(a.stats["فروقات مبلغ"] === 1 && a.stats["أجور زايدة"] === 1 && a.stats["خسارة محتملة"] < 0, "3 تدقيق الكشوفات");

  const accId = db.prepare("INSERT INTO cash_accounts (name,kind,created_at) VALUES ('صندوق','صندوق نقدي',?)").run(now).lastInsertRowid;
  const mv = db.prepare("INSERT INTO cash_moves (account_id,amount,kind,category,party,at) VALUES (?,?,?,?,?,?)");
  mv.run(accId, 1000, "قبض", "رصيد افتتاحي", "", now - 40 * D);
  mv.run(accId, -50, "صرف", "مواد", "مورد الحليب", now - 5 * D);
  mv.run(accId, -50, "صرف", "مواد", "مورد الحليب", now - 4 * D);
  mv.run(accId, -40, "صرف", "مواد", "مورد آخر", now - 10 * D);
  mv.run(accId, -45, "صرف", "مواد", "مورد ثالث", now - 12 * D);
  const late = new Date(); late.setUTCHours(0, 30, 0, 0); // 3:30 بالأردن
  mv.run(accId, -400, "صرف", "مواد", "نقدي", late.getTime() - 2 * D);
  const d = X.duplicates(now); t(d.items.length === 1 && d.items[0].amount === 50, "4 كاشف الدفع المكرر");

  db.prepare("INSERT INTO delivery_couriers (name,created_at) VALUES ('سريع',?)").run(now);
  const wb = db.prepare("INSERT INTO delivery_waybills (tracking,courier_id,area,status,cod_amount,fee,shipped_at,created_at) VALUES (?,?,?,?,?,?,?,?)");
  wb.run("W1", 1, "الزرقاء", "مرتجع", 15, 2, now - 5 * D, now); wb.run("W2", 1, "الزرقاء", "تم التسليم", 10, 2, now - 5 * D, now);
  const r = X.returnsCost(now); t(r.items[0].key === "الزرقاء" && r.items[0].fees_burned === 2 && r.pages[0].returned === 1, "5 فاتورة المرتجعات");

  const m = X.marginGuard(now); const j = m.items.find((x) => x.product === "جبنة"), lb = m.items.find((x) => x.product === "لبنة");
  t(j && j.avg_unit_price === 5 && j.verdict === "خسارة!" && lb.verdict === "تكلفة ناقصة", "6 حارس الهامش");

  const an = X.expenseAnomalies(now); t(an.items.some((x) => x.amount === 400), "7 رادار المصاريف الشاذة");

  const rw = X.runway(now); t(typeof rw.stats["أيام النجاة"] === "number" && rw.stats["الرصيد الحالي"] === 415, "8 أيام النجاة " + rw.stats["أيام النجاة"]);
  const rw2 = X.runway(now, { burn_change_pct: 100, courier_stops: true }); t(rw2.stats["أيام النجاة"] < rw.stats["أيام النجاة"], "8b سيناريو ماذا لو");

  const c = X.monthClose(now); t(c.items.length >= 7 && c.items.some((x) => x.status === "ناقص الشغل"), "9 قائمة إغلاق الشهر " + c.stats["منجز"]);

  db.prepare("INSERT INTO cash_debts (party,direction,amount,day,due_day,created_at) VALUES ('محل أبو علي','لنا',100,?,?,?)").run(day(now - 20 * D), day(now - 10 * D), now);
  db.prepare("INSERT INTO cash_cheques (direction,number,bank,party,amount,due_day,created_at) VALUES ('مستلم','123','العربي','تاجر',200,?,?)").run(day(now - D), now);
  const w = X.collectWorklist(now); t(w.items.length === 2 && w.items[0].amount === 200 && w.items.every((x) => x.draft), "10 قائمة التحصيل + مسودات");

  t(X.FEATURES.length === 10 && X.slug === "finance-plus" && X.router, "exports");
  X.init(); await X.start(); await X.start(); t(true, "init/start idempotent");
} catch (e) { console.log("❌ exception", e.stack); fails++; }
clean();
console.log(fails ? `❌ ${fails} failed` : "✅ all passed");
process.exit(fails ? 1 : 0);
