import fs from "fs";
const DBP = "./data/smoke-service-plus.db";
const clean = () => { for (const s of ["", "-wal", "-shm"]) try { fs.unlinkSync(DBP + s); } catch {} };
clean();
process.env.DB_PATH = DBP;
const { db } = await import("../src/db/database.js");
const X = await import("../src/features/service-plus.js");
let fails = 0;
const t = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const now = Date.now(), M = 60000, H = 3600000, D = 86400000;
const msg = db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,?,?,?)");
const ord = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
// محادثات سريعة الرد وطلبوا
for (let i = 0; i < 6; i++) { const t0 = now - 5 * D - i * H; msg.run("P1", "صفحة1", "F" + i, "in", "بكم الجبنة", t0); msg.run("P1", "صفحة1", "F" + i, "out", "الكيلو 5", t0 + 30000); ord.run("P1", "صفحة1", "F" + i, "جبنة", 20, "عمان", "07", "تم التسليم", t0 + H); }
// محادثات بطيئة وما طلبوا
for (let i = 0; i < 4; i++) { const t0 = now - 6 * D - i * H; msg.run("P1", "صفحة1", "S" + i, "in", "مرحبا", t0); msg.run("P1", "صفحة1", "S" + i, "out", "أهلا", t0 + 3 * H); }
// سكت بعد سؤال (زبون قديم)
ord.run("P2", "صفحة2", "Q1", "لبنة", 30, "اربد", "07", "تم التسليم", now - 40 * D);
msg.run("P2", "صفحة2", "Q1", "in", "بقديش التوصيل لاربد؟", now - 10 * H);
// غضب مع طلب مفتوح
ord.run("P2", "صفحة2", "A1", "حلوم", 45, "الزرقاء", "07", "تم الشحن", now - 30 * H);
msg.run("P2", "صفحة2", "A1", "in", "لسا ما وصل الطلب، تأخر كثير 😡", now - 2 * H);
// تدخّل بشري موقوف
db.prepare("INSERT INTO handoffs (session_key,page_id,page_name,sender_id,reason,snippet,paused,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run("P2_A1", "P2", "صفحة2", "A1", "غضب", "تأخر", 1, "open", now - 5 * H, now - 5 * H);
// تقييم سيء يتيم
db.prepare("INSERT INTO reviews (page_id,page_name,sender_id,phone,rating,comment,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "صفحة1", "R1", "", 2, "الجبنة مالحة", now - 3 * D);
db.prepare("INSERT INTO reviews (page_id,page_name,sender_id,phone,rating,comment,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "صفحة1", "R2", "", 5, "ممتاز", now - 3 * D);
// البوت بيكرر
for (let i = 0; i < 4; i++) msg.run("P1", "صفحة1", "L1", "out", "عذراً ما فهمت سؤالك، ممكن توضح؟", now - (i + 1) * H);
try {
  const s = X.responseSpeed(now); t(s.buckets[0].rate === 100 && s.buckets.find((b) => b.label === "أكثر من ساعتين").ordered === 0 && s.what_if.extra_orders >= 4, "1 دقيقة الذهب + ماذا لو: " + s.what_if.extra_orders);
  const sd = X.silentDropoffs(now); t(sd.items[0] && sd.items[0].sender_id === "Q1" && sd.items[0].past_delivered === 1 && sd.items[0].draft, "2 سألوا وسكتوا");
  const hm = X.staffingHeatmap(now); t(hm.grid.flat().reduce((a, b) => a + b, 0) >= 12 && hm.peaks.length > 0, "3 خريطة الضغط");
  const hl = X.handoffLeaks(now); t(hl.open === 1 && hl.critical === 1 && hl.waiting === 1, "4 تسريب التدخّل");
  const ar = X.angerRadar(now); t(ar.at_risk_orders === 1 && ar.items[0].sender_id === "A1", "5 رادار الغضب");
  const rr = X.reviewRecovery(now); t(rr.low === 1 && rr.orphans === 1 && rr.avg === 3.5, "6 إنقاذ التقييمات");
  const w = X.wismo(now); t(w.orders_asked === 1 && w.areas[0].area === "الزرقاء", "7 وين طلبي");
  const l = X.botLoops(now); t(l.loops === 1 && l.items[0].n === 4, "8 البوت بيكرر");
  const f = X.pageFunnel(now); const p1 = f.pages.find((p) => p.page_id === "P1"); t(p1 && p1.ordered === 6 && p1.conversations === 10, "9 قمع الصفحات");
  const c = X.dailyChecklist(now); t(c.items.length >= 4 && c.remaining === c.items.length, "10 قائمة الوردية");
  X.toggleCheck("anger", "test", now); t(X.dailyChecklist(now).items.find((x) => x.key === "anger").done, "10b تأشير تم");
  // قاعدة فاضية: مهم ما تنكسر
  db.exec("DELETE FROM messages; DELETE FROM orders; DELETE FROM reviews; DELETE FROM handoffs;");
  const e = X.responseSpeed(now); t(e.missing && e.what_if.extra_orders === null, "بيانات ناقصة تظهر ناقصة");
  await X.start(); await X.start(); t(typeof X.router === "function" && X.slug === "service-plus", "start idempotent + router");
} catch (e) { console.error(e); fails++; }
db.close?.(); clean();
console.log(fails ? `❌ ${fails} فشل` : "✅ كل الفحوصات نجحت");
process.exit(fails ? 1 : 0);
