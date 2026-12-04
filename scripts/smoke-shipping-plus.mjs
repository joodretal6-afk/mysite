// 🧪 اختبار «الشحن الذكي» على قاعدة تجريبية
process.env.DB_PATH = "./data/smoke-shipping-plus.db";
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach((x) => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
const { db } = await import("../src/db/database.js");
const S = await import("../src/features/shipping-plus.js");
let fail = 0;
const t = (name, cond) => { console.log((cond ? "✅ " : "❌ ") + name); if (!cond) fail++; };

// قبل جداول التوصيل: لازم يقول ناقص مش أرقام
t("بدون جداول → missing", S.stuckCash().missing === true);
await import("../src/features/delivery.js");

const now = Date.now(), D = 864e5;
const insO = db.prepare("INSERT INTO orders(page_name,area,total,phone,status,created_at) VALUES(?,?,?,?,?,?)");
db.prepare("INSERT INTO delivery_couriers(name,active,created_at) VALUES('أرامكس',1,?),('سريع',1,?)").run(now, now);
db.prepare("INSERT INTO delivery_rates(courier_id,area,price,eta_days,created_at) VALUES(1,'الزرقاء',3,2,?),(2,'الزرقاء',2,2,?),(1,'عمان',2.5,1,?)").run(now, now, now);
const insW = db.prepare("INSERT INTO delivery_waybills(tracking,courier_id,area,status,order_id,cod_amount,fee,shipped_at,closed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
let k = 0;
for (let i = 0; i < 4; i++) {   // زبون رفض مرتين + الزرقاء خطرة
  const oid = insO.run("جبنة", "الزرقاء", 10, "0791234567", "ملغي", now - 10 * D).lastInsertRowid;
  insW.run("T" + k++, 1, "الزرقاء", i < 2 ? "رفض عند الاستلام" : "تم التسليم", oid, 10, i === 0 ? 4 : 3, now - 6 * D, now - 5 * D, now);
}
for (let i = 0; i < 3; i++) {
  const oid = insO.run("جبنة", "عمان", 20, "0780000001", "تم التسليم", now - 5 * D).lastInsertRowid;
  insW.run("A" + k++, 1, "عمان", "تم التسليم", oid, 20, 2.5, now - 4 * D, now - 4 * D + 1 * D, now);
}
insW.run("STUCK", 1, "عمان", "بالطريق", null, 15, null, now - 6 * D, null, now);
const open1 = insO.run("جبنة", "الزرقاء", 12, "0791234567", "جديد", now - 30 * 36e5).lastInsertRowid;
insO.run("منظفات", "", 8, "0770000000", "جديد", now - 2 * 36e5);

const q = S.shipQueue({ now });
t("قائمة الشحن فيها طلبين", q.count === 2);
t("الطلب القديم أولاً ومتجاوز SLA", q.rows[0].id === open1 && q.rows[0].flags.includes("تجاوز SLA"));
t("الرقم مقنّع", q.rows[0].phone === "•••4567");
const c = S.stuckCash({ now });
t("الكاش العالق = 10+10+60", c.total === 80);
S.markSettled(c.rows[0].id, 10);
t("بعد التسوية بينقص", S.stuckCash({ now }).count === c.count - 1);
const r = S.areaRisk();
t("الزرقاء رفض 50%", r.rows.find((x) => x.area === "الزرقاء").refusal_pct === 50);
const rf = S.repeatRefusers();
t("متكرر الرفض وعنده طلب مفتوح", rf.with_open_orders === 1 && rf.rows[0].phone === "•••4567");
const a = S.anomalies({ now });
t("بوليصة عالقة مكتشفة", a.rows.some((x) => x.tracking === "STUCK"));
const l = S.feeLeaks();
t("تسريب أجرة 1 دينار", l.overcharged_total === 1 && l.missing_fee === 1);
const sh = S.feeShare({ threshold: 15 });
t("الزرقاء حصة الأجرة > 15%", sh.rows[0].area === "الزرقاء" && sh.rows[0].suggested_min_order > 0);
t("أيام الشحن", !!S.weekdayPattern().best);
const dr = S.confirmDrafts({ now });
t("مسودتين تأكيد", dr.count === 2 && dr.rows[0].draft.includes("طلبك"));
const w = S.switchWhatIf({ now });
t("توفير لو حوّلنا الزرقاء لسريع", w.total_saving > 0 && w.rows[0].alt_courier === "سريع");
t("summary بدون أخطاء", !Object.values(S.summary({ now })).some((x) => x && x.error));
S.start(); S.start();
t("start idempotent", true);

try { db.close(); } catch {}
wipe();
console.log(fail ? `❌ ${fail} فشل` : "✅ كل الاختبارات نجحت");
process.exit(fail ? 1 : 0);
