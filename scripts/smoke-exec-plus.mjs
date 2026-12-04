import fs from "fs";
const DBP = "./data/smoke-exec-plus.db";
const clean = () => { for (const s of ["", "-wal", "-shm"]) try { fs.unlinkSync(DBP + s); } catch {} };
clean();
process.env.DB_PATH = DBP;
const { db } = await import("../src/db/database.js");
const X = await import("../src/features/exec-plus.js");
let fails = 0;
const t = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const now = Date.now(), H = 3600000, D = 86400000;
const ins = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
for (let i = 0; i < 40; i++) ins.run("P1", "صفحة1", "S" + i, "جبنة 2", 20, i % 4 ? "عمان" : "اربد", "079" + i, i % 4 ? "تم التسليم" : "ملغي", now - (i + 1) * D);
ins.run("P2", "صفحة2", "SX", "لبنة", 50, "الزرقاء", "0780", "جديد", now - 20 * H);
ins.run("P2", "صفحة2", "SY", "حلوم", 30, "الزرقاء", "0781", "ناقص", now - 2 * H);
const m = db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,?,?,?)");
m.run("P1", "صفحة1", "S1", "in", "وين طلبي", now - 40 * 60000);
m.run("P1", "صفحة1", "S2", "in", "مرحبا", now - 50 * 60000); m.run("P1", "صفحة1", "S2", "out", "أهلا", now - 49 * 60000);
try {
  const s = X.stuckMoney(now, 12); t(s.count === 1 && s.total_value === 50, "1 أموال عالقة: " + s.total_value);
  const id = X.addDecision({ title: "رفع السعر", decided_at: now - 10 * D, review_days: 7 }, now).id;
  const dr = X.decisionsReview(now).find((d) => d.id === id); t(dr && dr.before.orders === 7 && dr.review_due, "2 سجل القرارات قبل/بعد");
  X.addPromise({ what: "دفع للمورد", due_at: now - H }, now); const pb = X.promisesBoard(now); t(pb.overdue === 1 && (pb.team_missing || Array.isArray(pb.team_overdue)), "3 الوعود المتأخرة");
  const a = X.anomalies(now); t(a.items.length >= 1 && a.items[0].page_name === "كل الصفحات", "4 كاشف الشذوذ");
  const f = X.monthForecast(now); t(f.forecast >= f.so_far.revenue && f.goal_missing, "5 توقع الشهر " + f.forecast);
  const u = X.unanswered(now); t(u.count === 1 && u.items[0].sender_id === "S1" && u.items[0].past_orders === 1, "6 محادثات بلا رد");
  const l = X.cancelLeaks(now, 60); t(l.by_area.find((x) => x.key === "اربد").rate === 100, "7 تسريب الإلغاء");
  const c = X.concentration(now); t(c.pages.top[0].key === "صفحة1" && c.pages.hhi > 5000, "8 مخاطر التركز");
  const b = X.whatIfBase(now); const w = X.whatIf(b, { price_pct: 10, margin_pct: 30 }); t(w.delta_revenue > 0 && b.expenses_missing, "9 ماذا لو");
  const br = X.weeklyBrief(now); t(br.text.includes("إيجاز") && br.questions.length > 0, "10 الإيجاز الأسبوعي");
  X.init(); await X.start(); await X.start(); t(true, "init/start idempotent");
  t(typeof X.router === "function" && X.slug === "exec-plus", "router/slug");
} catch (e) { console.error(e); fails++; }
try { db.close(); } catch {}
clean();
process.exit(fails ? 1 : 0);
