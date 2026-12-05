// 🧪 طبقة الحماس بالمقر: مهام يومية من بيانات حقيقية، نقاط ومستويات، سلسلة أيام، أوسمة، وفعاليات
process.env.DB_PATH = "./data/smoke-hq-engage.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "", json: async () => ({}) });
const { db, saveOrder } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 500));
await import("../src/features/stock.js"); await import("../src/features/delivery.js"); await import("../src/features/procure.js");
await import("../src/features/hq.js");   // جدول الاجتماعات + تركيب /engage
const E = await import("../src/features/hq-engage.js");

const DAY = 86400000;
const NOW = Date.parse("2026-12-01T09:00:00Z");          // 12:00 بتوقيت الأردن
const events = () => db.prepare("SELECT * FROM hq_engage_events ORDER BY id").all();
const xp = () => E.totalXP();

// ═══ الرياضيات ═══
ok(E.levelInfo(0).level === 1 && E.levelInfo(0).title === "مدير متدرّب", "0 نقطة ⇒ مستوى 1 «مدير متدرّب»");
ok(E.levelInfo(99).level === 1 && E.levelInfo(100).level === 2 && E.levelInfo(300).level === 3 && E.levelInfo(1000).level === 5, "حدود المستويات 100/300/1000");
ok(E.levelInfo(200).pct === 50, "نسبة التقدّم بالمستوى صحيحة (200 ⇒ 50%)");
ok(E.levelInfo(1e7).level === 10 && E.levelInfo(1e7).title === "إمبراطور الأجبان" && E.levelInfo(1e7).to === null, "أعلى مستوى «إمبراطور الأجبان»");
ok(E.dayKey(Date.parse("2026-11-30T22:30:00Z")) === "2026-12-01", "اليوم محسوب بتوقيت الأردن");

// ═══ قاعدة فاضية: ولا فعالية ولا رقم وهمي ═══
E.tick(NOW, true); E.tick(NOW + 60000, true);
ok(events().length === 0, "قاعدة فاضية ⇒ ولا فعالية");
let ms = E.missionsFor(E.dayKey(NOW));
ok(!ms.some(m => /\(\d+\)/.test(m.title)), "قاعدة فاضية ⇒ ولا مهمة فيها رقم");
ok(ms.length >= 3 && ms.every(m => ["meeting", "purchases", "focus"].includes(m.key)), "قاعدة فاضية ⇒ مهام عامة بس (اجتماع، مشتريات، جلسة شغل)");
ok(xp() === 0, "بلا أفعال ⇒ صفر نقاط");

// ═══ بيانات حقيقية ليوم جديد ═══
const D2 = NOW + DAY;
let sq = 0; const mk = (o) => { const s = "s" + (++sq); return saveOrder({ page_id: "p1", page_name: "أجبان", sender_id: s, session_key: "p1_" + s, order_string: "شلل", area: "عمان", messenger_url: "", ...o }); };
mk({ total: 20, phone: "0790000001", status: "ناقص", created_at: D2 - 2 * DAY });
mk({ total: 20, phone: "0790000009", status: "ناقص", created_at: D2 - 3600000 });
mk({ total: 25, phone: "0790000002", status: "جديد", created_at: D2 - 7200000 });
mk({ total: 30, phone: "0799999999", status: "تم التسليم", created_at: D2 - 60 * DAY });
mk({ total: 35, phone: "0799999999", status: "تم التسليم", created_at: D2 - 45 * DAY });
db.prepare("INSERT INTO handoffs (session_key, page_id, status, created_at) VALUES ('p1_x','p1','open',?)").run(D2);
ms = E.generateMissions(D2);
const byKey = Object.fromEntries(ms.map(m => [m.key, m]));
ok(byKey.incomplete && byKey.incomplete.title === "راجع الطلبات الناقصة (2)" && byKey.incomplete.target === 2, "مهمة الطلبات الناقصة بعدد حقيقي (2)");
ok(byKey.confirm && byKey.confirm.target === 1, "مهمة تأكيد الطلبات الجديدة (1)");
ok(byKey.handoffs && /\(1\)/.test(byKey.handoffs.title), "مهمة التدخلات البشرية المفتوحة (1)");
ok(byKey.vip && byKey.vip.meta.phone === "0799999999" && byKey.vip.manual === 1, "أفضل زبون ما طلب من 30 يوم = رقم حقيقي");
ok(ms.length >= 3 && ms.length <= 5, `عدد المهام بين 3 و5 (${ms.length})`);
ok(E.generateMissions(D2).length === ms.length, "توليد المهام مرة وحدة باليوم");

// أول تيك: تسجيل الحالة بدون احتفال بالقديم
E.tick(D2, true);
ok(!events().some(e => e.kind === "order"), "أول تشغيل ما بيحتفل بطلبات قديمة");
const xp0 = xp();

// تقدّم حقيقي
const incIds = byKey.incomplete.meta.ids;
db.prepare("UPDATE orders SET status='جديد', phone='0791112223' WHERE id=?").run(incIds[0]);
E.tick(D2 + 60000, true);
let m2 = Object.fromEntries(E.missionsFor(E.dayKey(D2)).map(m => [m.key, m]));
ok(m2.incomplete.progress === 1 && !m2.incomplete.done_at, "تكميل طلب ناقص ⇒ تقدّم 1/2");
ok(xp() === xp0 + 5, "تغيير حالة طلب ⇒ +5 نقاط");
db.prepare("UPDATE orders SET status='تم التواصل' WHERE id=?").run(incIds[1]);
db.prepare("UPDATE orders SET status='تم التواصل' WHERE status='جديد'").run();
db.prepare("UPDATE handoffs SET status='closed'").run();
db.prepare("INSERT INTO hq_meetings (topic, created_at) VALUES ('صبح', ?)").run(D2 + 100000);
E.tick(D2 + 120000, true);
m2 = Object.fromEntries(E.missionsFor(E.dayKey(D2)).map(m => [m.key, m]));
ok(m2.incomplete.done_at && m2.confirm.done_at && m2.handoffs.done_at && m2.meeting.done_at, "المهام انحسبت منجزة من حالة القاعدة");
ok(events().some(e => e.kind === "mission" && /الطلبات الناقصة/.test(e.text)), "فعالية إنجاز مهمة");
ok(db.prepare("SELECT COUNT(*) c FROM hq_badges WHERE key='first_meeting'").get().c === 1, "وسام أول اجتماع");
ok(!E.markMission("meeting", D2 + 130000).ok, "مهمة تلقائية ما بتنعلّم يدوياً");
ok(E.markMission("vip", D2 + 130000).ok, "الاتصال بأفضل زبون بيتعلّم يدوياً");
E.tick(D2 + 140000, true);
ok(E.missionsFor(E.dayKey(D2)).every(m => m.done_at) && db.prepare("SELECT COUNT(*) c FROM hq_badges WHERE key='full_day'").get().c === 1, "كل المهام ⇒ وسام «يوم كامل»");
const before = xp(); E.tick(D2 + 145000, true);
ok(xp() === before, "إعادة الحساب ما بتكرر النقاط");

// مشتريات (يوم 3)
const D3 = D2 + DAY;
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES ('شلل','كغ',3,5,5,1,?)").run(D3);
const it = db.prepare("SELECT id FROM stock_items").get().id;
E.tick(D3, true);
let m3 = Object.fromEntries(E.missionsFor(E.dayKey(D3)).map(m => [m.key, m]));
ok(m3.purchases && !m3.purchases.done_at, "يوم جديد ⇒ مهمة «سجّل مشتريات اليوم» مفتوحة");
const xpP = xp();
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, at) VALUES (?,?,?,?)").run(it, 4, "استلام", D3 + 1000);
E.tick(D3 + 60000, true);
m3 = Object.fromEntries(E.missionsFor(E.dayKey(D3)).map(m => [m.key, m]));
ok(m3.purchases.done_at && xp() >= xpP + 10 + m3.purchases.xp, "تسجيل استلام مخزون ⇒ المهمة منجزة + نقاط");
ok(events().some(e => e.kind === "stock" && /شلل/.test(e.text)), "فعالية: صنف قرب يخلص (رصيد 4 ≤ 5)");
const nStock = events().filter(e => e.kind === "stock").length; E.tick(D3 + 70000, true);
ok(events().filter(e => e.kind === "stock").length === nStock, "تنبيه المخزون مرة وحدة باليوم");
const xpF = xp(); ok(E.focusDone(D3 + 80000).ok && xp() > xpF, "جلسة شغل ⇒ نقاط");

// فعاليات طلبات جديدة
const n0 = events().length;
mk({ total: 22, phone: "0795550000", status: "جديد", created_at: D3 + 200000 });
E.tick(D3 + 210000, true);
ok(events().slice(n0).some(e => e.kind === "order" && /22د/.test(e.text)), "طلب جديد ⇒ فعالية 🎉 بالمبلغ الحقيقي");
mk({ total: 400, phone: "0795550001", status: "جديد", created_at: D3 + 220000 });
E.tick(D3 + 230000, true);
ok(events().some(e => e.kind === "big_order" && /400/.test(e.text)), "طلبية كبيرة ⇒ فعالية 💰");
ok(events().some(e => e.kind === "milestone" && /250د/.test(e.text)), "محطة مبيعات اليوم (عدّت 250د)");
ok(events().some(e => e.kind === "milestone" && /مبارح/.test(e.text)), "تعدّينا مبيعات مبارح");
ok(db.prepare("SELECT COUNT(*) c FROM hq_badges WHERE key='record_day'").get().c === 1, "وسام يوم مبيعات قياسي (من مبيعات حقيقية)");
const n1 = events().length; E.tick(D3 + 240000, true);
ok(events().length === n1, "بلا تغيير ⇒ ولا فعالية جديدة");

// ═══ السلسلة عبر الأيام ═══
db.prepare("DELETE FROM hq_days").run();
ok(E.checkIn(NOW).current === 1, "أول دخول ⇒ سلسلة 1");
E.checkIn(NOW + 3600000);
ok(E.streakInfo(NOW).current === 1, "دخولين بنفس اليوم ⇒ لسا 1");
for (let i = 1; i <= 6; i++) E.checkIn(NOW + i * DAY);
ok(E.streakInfo(NOW + 6 * DAY).current === 7, "7 أيام ورا بعض ⇒ 7");
ok(E.streakInfo(NOW + 7 * DAY).current === 7, "اليوم لسا ما دخل ⇒ السلسلة محفوظة لمبارح");
E.checkIn(NOW + 9 * DAY);
const st9 = E.streakInfo(NOW + 9 * DAY);
ok(st9.current === 1 && st9.best === 7, "انقطاع يوم ⇒ السلسلة بترجع 1 والأفضل 7");
E.checkBadges(NOW + 9 * DAY);
ok(db.prepare("SELECT COUNT(*) c FROM hq_badges WHERE key='streak7'").get().c === 1, "وسام 7 أيام");
ok(db.prepare("SELECT COUNT(*) c FROM hq_xp WHERE ref LIKE 'login:%'").get().c === 8, "نقاط الدخول مرة وحدة لكل يوم");

// 100 طلب
const ins = db.prepare("INSERT INTO orders (page_id, total, status, created_at) VALUES ('p1', 10, 'تم التسليم', ?)");
for (let i = 0; i < 100; i++) ins.run(NOW - 90 * DAY);
E.checkBadges(NOW + 9 * DAY);
ok(db.prepare("SELECT COUNT(*) c FROM hq_badges WHERE key='orders100'").get().c === 1, "وسام أول 100 طلب");
const st = E.state(0, NOW + 9 * DAY);
ok(st.ok && st.level >= 1 && Array.isArray(st.badges) && st.badges.length === Object.keys(E.BADGES).length, "حالة اللوحة كاملة");
ok(events().some(e => e.kind === "level"), "صعود مستوى ⇒ فعالية ⭐");

db.close(); wipe();
console.log(`\n${pass} نجح، ${fail} فشل`);
process.exit(fail ? 1 : 0);
