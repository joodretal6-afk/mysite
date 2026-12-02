// 🧪 مقر الشركة 3D: الأقسام بتقرأ بيانات حقيقية، والموظفين ما بيخترعوا أرقام
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-hq.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

const { db, saveOrder } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 800));
await import("../src/features/stock.js"); await import("../src/features/delivery.js");
await import("../src/features/cash.js"); await import("../src/features/marketing.js"); await import("../src/features/team.js");
for (const m of ["service", "procure", "ops", "alerts", "botquality", "docs"]) await import(`../src/features/${m}.js`);
// ذكاء غير مربوط ⇒ لازم يرجع الحقائق الخام
globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "", json: async () => ({}) });
const hq = await import("../src/features/hq.js");

// قاعدة فاضية: ولا رقم وهمي
let w = hq.DEPARTMENTS.warehouse();
ok(w.items.length === 0 && w.legacy.length === 0, "مستودع فاضي ⇒ ولا صنف وهمي");
let s = hq.DEPARTMENTS.sales();
ok(s.today.length === 0 && s.summary.today.c === 0, "مبيعات فاضية ⇒ صفر طلبات، بلا أرقام مخترعة");

// بيانات حقيقية
const now = Date.now();
saveOrder({ page_id: "p1", page_name: "أجبان غزة", sender_id: "s1", session_key: "p1_s1", order_string: "شخل (2)", total: 30,
  area: "عمان", phone: "0791234567", status: "جديد", messenger_url: "", created_at: now });
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES (?,?,?,?,?,1,?)").run("جبنة شخل", "عبوة", 10, 15, 5, now);
const it = db.prepare("SELECT id FROM stock_items WHERE name='جبنة شخل'").get();
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, at) VALUES (?,?,?,?)").run(it.id, 12, "استلام", now);
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, at) VALUES (?,?,?,?)").run(it.id, -9, "بيع", now);

s = hq.DEPARTMENTS.sales();
ok(s.today.length === 1 && Number(s.today[0].total) === 30, "قسم المبيعات بيشوف طلب اليوم الحقيقي (30د)");
w = hq.DEPARTMENTS.warehouse();
ok(w.items.length === 1 && w.items[0].stock === 3 && w.items[0].status === "تحت الحد", "المستودع: رصيد حقيقي 3 (12−9) وحالة «تحت الحد»");
const sh = hq.DEPARTMENTS.shipping();
ok(sh.toShip.length === 1, "الشحن: الطلب الجديد ظاهر بانتظار التجهيز");
for (const k of Object.keys(hq.DEPARTMENTS)) {
  let e = null; try { hq.DEPARTMENTS[k](); } catch (x) { e = x; }
  ok(!e, `قسم ${k} بيشتغل بدون أخطاء`);
}

// الموظفين
ok(hq.EMPLOYEES.length >= 8 && new Set(hq.EMPLOYEES.map(e => e.id)).size === hq.EMPLOYEES.length, "كل موظف إله هوية فريدة");
const r = await hq.employeeAnswer("khaled", "كم عنا جبنة؟");
ok(r.ok && r.ai_available === false && /جبنة شخل/.test(r.facts) && /3/.test(r.facts), "خالد بلا ذكاء ⇒ بيرجّع الرصيد الحقيقي من القاعدة");
const a = await hq.employeeAnswer("sami", "كم ربحنا؟");
ok(a.ok && /صافي ربح/.test(a.facts), "سامي بيقرأ الأرباح الحقيقية");
const bad = await hq.employeeAnswer("ghost", "؟");
ok(!bad.ok, "موظف غير معروف مرفوض");
const n = hq.notifications(now - 1000);
ok(n.some(x => x.kind === "order") && n.some(x => x.kind === "stock"), "الإشعارات: طلب جديد + صنف تحت الحد");

// ═══ تغطية 100%: كل صفحة إدارة وكل وحدة ميزات لازم تكون بالمقر ═══
const reg = await import("../src/features/hq-registry.js");
const routesSrc = fs.readFileSync("src/admin/routes.js", "utf8");
const pages = [...routesSrc.matchAll(/adminRouter\.get\("([^"]+)",\s*requireAuth,\s*\(req, res\)\s*=>\s*\{?\s*res\.sendFile/g)].map(m => "/admin" + (m[1] === "/" ? "" : m[1]));
const mapped = new Set(reg.DEPARTMENTS.flatMap(d => d.employees.flatMap(e => e.pages.map(p => p.path))));
Object.keys(reg.SPECIAL_PAGES).forEach(p => mapped.add(p));
const missingPages = pages.filter(p => !mapped.has(p));
ok(pages.length >= 25 && missingPages.length === 0, `كل صفحات الإدارة (${pages.length}) إلها مكان بالمقر${missingPages.length ? " — ناقص: " + missingPages.join("، ") : ""}`);
const idx = fs.readFileSync("src/features/index.js", "utf8");
const slugs = [...idx.matchAll(/"([a-z]+)"/g)].map(m => m[1]).filter(x => fs.existsSync(`src/features/${x}.js`));
const modMapped = new Set(reg.DEPARTMENTS.flatMap(d => d.employees.flatMap(e => e.modules || [])));
const modPages = new Set([...mapped].filter(p => p.startsWith("/admin/f/")).map(p => p.slice(9)));
const missingMods = slugs.filter(x => !modMapped.has(x) || (fs.existsSync(`public/features-${x}.html`) && !modPages.has(x)));
const brokenLinks = reg.DEPARTMENTS.flatMap(d => d.employees.flatMap(e => e.pages.map(p => p.path))).filter(p => p.startsWith("/admin/f/") && !fs.existsSync(`public/features-${p.slice(9)}.html`));
ok(brokenLinks.length === 0, `ولا رابط كمبيوتر مكسور${brokenLinks.length ? " — " + brokenLinks.join("، ") : ""}`);
ok(slugs.length >= 30 && missingMods.length === 0, `كل وحدات الميزات (${slugs.length}) إلها موظف وشاشة${missingMods.length ? " — ناقص: " + missingMods.join("، ") : ""}`);
ok(reg.DEPARTMENTS.filter(d => d.id !== "executive").every(d => d.employees.length >= 1), "كل قسم فيه موظف واحد على الأقل");
ok(reg.DEPARTMENTS.find(d => d.id === "executive").employees.length === 0, "مكتب المدير العام إله لحاله — ما في موظفين فيه");
for (const e of reg.allEmployees()) for (const a of e.actions || []) ok(!!reg.ACTIONS[a], `صلاحية ${e.name} «${a}» معرّفة`);
// 🖥️ كل موظف كمبيوتره بيفتح صفحة حقيقية (كان صقر وفارس بلا صفحات ⇒ شاشة بيضا)
for (const e of reg.allEmployees()) ok(Array.isArray(e.pages) && e.pages.length > 0 && e.pages.every(p => p && /^\//.test(p.path)), `كمبيوتر ${e.name} إله صفحات صحيحة`);

// ═══ العمليات: تحقّق صارم قبل التنفيذ ═══
const omar = hq.EMPLOYEES.find(e => e.id === "omar"), nour = hq.EMPLOYEES.find(e => e.id === "nour"), khaled = hq.EMPLOYEES.find(e => e.id === "khaled");
let v = hq.validateAction(omar, { action: "order_status", params: { id: 1, status: "تم التواصل" } });
ok(v.ok && v.action.path === "/admin/api/orders/1/status" && v.action.body.status === "تم التواصل" && /جديد/.test(v.action.summary), "عمر: تغيير حالة طلب حقيقي ⇒ بطاقة تأكيد على الـ API الأصلي");
ok(!hq.validateAction(omar, { action: "order_status", params: { id: 999, status: "ملغي" } }).ok, "طلب غير موجود ⇒ مرفوض");
ok(!hq.validateAction(omar, { action: "order_status", params: { id: 1, status: "مسروق" } }).ok, "حالة غير مسموحة ⇒ مرفوضة");
ok(!hq.validateAction(nour, { action: "order_status", params: { id: 1, status: "ملغي" } }).ok, "نور (تسويق) ما بتقدر تغيّر حالة طلب");
v = hq.validateAction(khaled, { action: "stock_move", params: { item_id: it.id, qty: 4, kind: "استلام" } });
ok(v.ok && v.action.path === "/admin/f-api/stock/moves", "خالد: حركة مخزون على صنف حقيقي ⇒ بطاقة تأكيد");
ok(db.prepare("SELECT COUNT(*) c FROM stock_moves").get().c === 2, "التحقق ما نفّذ إشي بالقاعدة (التنفيذ بس بعد التأكيد)");
// كل موظف بيجاوب من بياناته بلا أخطاء
for (const e of hq.EMPLOYEES) { const r = await hq.employeeAnswer(e.id, "شو الوضع؟"); if (!r.ok || !r.facts) ok(false, `${e.name}: ما رجع بيانات`); }
ok(true, `كل الموظفين (${hq.EMPLOYEES.length}) رجّعوا بيانات قسمهم`);
const snapUsers = hq.tableSnapshot("users"); ok(snapUsers === null, "جدول المستخدمين (كلمات السر) ممنوع على الموظفين");
ok(Array.isArray(hq.approvals()) && hq.approvals().some(a => /جديدة/.test(a.label)), "الموافقات المعلّقة للمدير مبنية على بيانات حقيقية");

// ═══ وضع الشغل والاجتماع ═══
const sts = hq.EMPLOYEES.map(e => hq.employeeStatus(e));
ok(sts.length === hq.EMPLOYEES.length, `وضع شغل لكل الموظفين (${sts.length}) بدون أخطاء`);
const kh = hq.employeeStatus(hq.EMPLOYEES.find(e => e.id === "khaled"));
ok(kh.items.some(i => i.type === "request" && /جبنة شخل/.test(i.text)), "خالد بيطلب توريد للصنف اللي تحت الحد (من الجرد الحقيقي)");
const om = hq.employeeStatus(hq.EMPLOYEES.find(e => e.id === "omar"));
ok(om.items.some(i => /طلب اليوم/.test(i.text)), "عمر بيبلّغ عن طلبات اليوم الحقيقية");
const lay = hq.employeeStatus(hq.EMPLOYEES.find(e => e.id === "layla"));
ok(lay.items.length > 0, "ليلى بتعرض القضايا اللي بحاجة قرار المدير");
const round = await hq.meetingRound([], "مراجعة الأسبوع", "");
ok(round.length === hq.EMPLOYEES.length && round.every(r => r.speech && r.speech.length > 5), "اجتماع عام: كل الموظفين حكوا (بدون ذكاء ⇒ من بنود النظام)");
const one1 = await hq.meetingRound([], "", "خالد شو وضع المخزون؟", "khaled");
ok(one1.length === 1 && one1[0].id === "khaled", "توجيه سؤال لموظف واحد بالاجتماع ⇒ بيرد هو بس");
const allNums = round.map(r => r.speech).join(" ");
ok(!/undefined|NaN|null/.test(allNums), "ما في قيم فاضية أو مكسورة بكلام الموظفين");

wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
