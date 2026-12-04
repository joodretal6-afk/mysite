// اختبار ذاتي لقاعة الاجتماعات بلس على قاعدة مؤقتة
import fs from "node:fs";
process.env.DB_PATH = "./data/smoke-meetings-plus.db";
const clean = () => { for (const s of ["", "-wal", "-shm"]) try { fs.unlinkSync(process.env.DB_PATH + s); } catch {} };
clean();
const { db } = await import("../src/db/database.js");
const M = await import("../src/features/meetings-plus.js");
let fail = 0;
const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };
const now = Date.now(), H = 3600000, D = 24 * H;
const ins = db.prepare(`INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)`);
for (let w = 1; w <= 4; w++) for (let i = 0; i < 5; i++) ins.run("p1", "صفحة الجبنة", "s" + w + i, "جبنة", 20, "عمان", "0790000" + w + i, "تم التسليم", now - w * 7 * D - 60000 * (i + 1));
ins.run("p1", "صفحة الجبنة", "sx", "جبنة", 15, "", "0791111111", "جديد", now - 50 * H);
ins.run("p1", "صفحة الجبنة", "sy", "جبنة", 30, "زرقاء", "07900001" + "1", "ملغي", now - 60000);
ins.run("p1", "صفحة الجبنة", "s11", "جبنة", 25, "عمان", "079000011", "تم التسليم", now - 3 * D);
db.prepare(`INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES ('p1','صفحة الجبنة',?, 'in','مرحبا',?)`).run("talker1", now - D);
db.prepare(`INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES ('p1','صفحة الجبنة',?, 'in','بدي',?)`).run("sx", now - 2 * D);
db.prepare(`INSERT INTO goals (title,target,metric,from_at,to_at,status,created_at) VALUES ('هدف الشهر',100000,'revenue',?,?, 'نشط',?)`).run(now - 10 * D, now + 10 * D, now);
try {
  const a = M.anomalies(now); ok(a.ok && a.items.length === 3 && a.weeks_compared === 4, "كاشف الشذوذ");
  const f = M.forecast(now); ok(f.ok && f.goals.length === 1 && f.goals[0].hit === false, "توقع آخر الشهر والأهداف");
  const s = M.stuck(now); ok(s.count === 1 && s.items[0].area === "ناقص" && !("phone" in s.items[0]), "الطلبات العالقة بدون أرقام");
  const c = M.chatLeak(now); ok(c.items[0].talkers === 2 && c.items[0].buyers === 1, "تسريب المحادثات");
  const h = M.heatmap(now); ok(h.total >= 22 && h.grid.length === 7, "خريطة الذروة");
  const co = M.cohorts(now); ok(Array.isArray(co.items) && co.items.length >= 1, "Cohorts");
  const wi = M.whatIf(now, { cancel_cut: 50, aov_up: 10 }); ok(wi.baseline && wi.scenario.revenue > 0, "ماذا لو");
  const id = M.addDecision({ decision: "تقليل الإلغاء", owner: "hadi", due_days: -1, metric: "cancel_pct_7d" }, now).id;
  let d = M.decisions(now); ok(d.open === 1 && d.overdue === 1 && d.items[0].baseline != null, "سجل القرارات");
  M.closeDecision(id, "تم", now); d = M.decisions(now); ok(d.open === 0, "إغلاق قرار");
  const dh = M.dataHealth(now); ok(dh.score >= 0 && dh.checks.length >= 4, "فحص ثقة البيانات");
  const ag = M.agenda(now); ok(ag.items.length > 0 && ag.memo.includes("محضر"), "جدول الأعمال والمحضر");
  await M.start(); await M.start(); ok(true, "start() idempotent");
  ok(typeof M.router === "function" && M.slug === "meetings-plus", "الراوتر والـslug");
} catch (e) { ok(false, "استثناء: " + e.stack); }
try { db.close(); } catch {}
clean();
process.exit(fail ? 1 : 0);
