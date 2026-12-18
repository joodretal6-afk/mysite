// ═══════════════════════════════════════════════════════════
// 🧪 فحص شامل لالتقاط الطلبات — ولا طلب يضيع
// بيشغّل handleEvent الحقيقي والذكاء الاصطناعي **معطّل عمداً** (أسوأ
// حالة)، ويتأكد إنّ الطلب بينحفظ في كل مسار كان يضيع فيه سابقاً:
//  1) سؤال العنوان كان يرجع قبل الحفظ
//  2) سكوت الذكاء ما كان يحفظ الذاكرة
//  3) التحويل البشري كان يرجع قبل قراءة الطلب
//  4) الأرقام المفصولة بمسافات/شرطات ما كانت تنلتقط
//  5) صفحة المنتج الواحد بلا ذكر اسم المنتج
// ═══════════════════════════════════════════════════════════
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-order-capture.db";
if (/platform\.db/.test(process.env.DB_PATH)) {
  console.error("🔴 رفض: الاختبار ما بيشتغل على قاعدة الإنتاج"); process.exit(1);
}
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { console.log("❌ " + m); fail++; } };

const { db, SESSIONS_KV } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 1000));
const { PAGES } = await import("../src/bot/brain.js");
const { handleEvent } = await import("../src/bot/handler.js");

const GAZA = "211000052105556";
const byName = (n) => Object.keys(PAGES).find(k => PAGES[k].name === n);
const AKKA = byName("أجبان عكا");

// ذكاء معطّل: فيسبوك ok، وأي نداء ذكاء يرجع فاضي (البوت بيسكت)
globalThis.fetch = async (url) => {
  if (/graph\.facebook\.com/.test(String(url)))
    return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
  return { ok: true, status: 200, text: async () => "{}",
           json: async () => ({ choices: [{ message: { content: "" } }] }) };
};
const ctx = { waitUntil: (p) => { Promise.resolve(p).catch(() => {}); } };
const env = { SESSIONS_KV };
let mid = 1;
const say = async (page, sender, text) => {
  await handleEvent({ sender: { id: sender }, recipient: { id: page },
                      message: { mid: "m" + (mid++), text } }, env, ctx);
  await new Promise(r => setTimeout(r, 60));
};
const orders = (page, sender) => db.prepare(
  "SELECT * FROM orders WHERE page_id=? AND sender_id=? ORDER BY id").all(page, sender);

// ── (4+2) رقم مفصول بمسافات + الذكاء ساكت ──
await say(GAZA, "u1", "بدي نصيتين شخل رقمي 079 123 4567");
let r = orders(GAZA, "u1");
ok(r.length === 1, "طلب بصنف + رقم مفصول بمسافات انحفظ رغم سكوت الذكاء");
ok(r[0] && r[0].phone === "0791234567", "الرقم «079 123 4567» انلتقط وانطبّع صح");
ok(r[0] && Number(r[0].total) === 30, "قيمة الطلب صحيحة (نصيتين شخل = 30)");

// ── (2) الذاكرة محفوظة: رسالة العنوان بتكمّل نفس الطلب مش طلب جديد ──
await say(GAZA, "u1", "اربد الحصن جنب المدرسة");
r = orders(GAZA, "u1");
ok(r.length === 1, "رسالة العنوان كمّلت نفس الطلب (ما انعمل طلب مكرّر ولا ضاع)");
ok(r[0] && /اربد/.test(r[0].area || ""), "العنوان انضاف للطلب نفسه");

// ── (1) سؤال العنوان: محافظة لحالها ⇒ البوت بيسأل، بس الطلب بينحفظ قبل ──
await say(GAZA, "u2", "بدي نصية سوبر لعمان رقمي 0781112222");
r = orders(GAZA, "u2");
ok(r.length === 1, "لما البوت يسأل عن العنوان، الطلب محفوظ أصلاً (ما بيضيع لو الزبون ما رد)");
ok(r[0] && r[0].phone === "0781112222" && Number(r[0].total) === 18, "رقم وقيمة الطلب صح (سوبر = 18)");

// ── (3) التحويل البشري: الطلب بالرسالة بينحفظ قبل التسليم للموظف ──
await say(GAZA, "u3", "بدي نصيتين مشمولة رقمي 0773334444 بدي احكي مع موظف");
r = orders(GAZA, "u3");
ok(r.length === 1, "طلب جوّا رسالة تحويل لموظف انحفظ");
ok(r[0] && Number(r[0].total) === 30, "قيمة طلب التحويل صحيحة (نصيتين مشمولة = 30)");

// ── (5) أجبان عكا: كل الأوزان، والتوصيل 2 دينار مرة وحدة على الطلب ──
if (AKKA) {
  await say(AKKA, "u4", "بدي ثنتين 3 كيلو رقمي 0795556666");
  r = orders(AKKA, "u4");
  ok(r.length === 1 && Number(r[0].total) === 22, "أجبان عكا: عبوتين 3 كيلو = 10+10+2 = 22");
  await say(AKKA, "u4b", "بدي عبوة 11 كيلو رقمي 0795556667");
  r = orders(AKKA, "u4b");
  ok(r.length === 1 && Number(r[0].total) === 34, "أجبان عكا: 11 كيلو = 34 شامل التوصيل");
}

// ── 🚫 بطلب المالك: نية شراء صريحة بلا رقم ⇒ ما بينحفظ طلب (الرقم شرط) ──
await say(GAZA, "u7", "بدي نصيتين سوبر");
r = orders(GAZA, "u7");
ok(r.length === 0, "«بدي نصيتين سوبر» بلا رقم ⇒ ما بينحفظ طلب (الرقم شرط للحفظ)");
await say(GAZA, "u7", "0794447777");
r = orders(GAZA, "u7");
ok(r.length === 1 && r[0].phone === "0794447777", "لما بعت رقمه كمّل نفس الطلب (ما تكرّر)");

// ── 🛟 بوت موقوف (موظف ماسك) ⇒ الطلب بينحفظ ──
const { flagHandoff } = await import("../src/db/database.js");
const isP = (await import("../src/db/database.js")).isBotPaused;
try { flagHandoff({ page_id: GAZA, sender_id: "u8", session_key: `${GAZA}_u8`, reason: "test" }); } catch {}
try { db.prepare("UPDATE handoffs SET paused=1, status='open' WHERE session_key=?").run(`${GAZA}_u8`); } catch {}
if (isP(GAZA, "u8")) {
  await say(GAZA, "u8", "بدي نصيتين شخل رقمي 0796668888");
  r = orders(GAZA, "u8");
  ok(r.length === 1 && Number(r[0].total) === 30, "البوت موقوف (موظف ماسك) ⇒ الطلب انحفظ برضو");
} else ok(false, "ما قدرت أوقف البوت للاختبار");

// ── 🔁 زبون قديم بيبعت أي رسالة ⇒ ما بنجدّد/ما بننشئ طلب تلقائياً (طلب المالك) ──
await say(GAZA, "u9", "بدي نصيتين شخل لاربد الحصن جنب المدرسة رقمي 0791239999");
{ const k = `${GAZA}_u9`; const m = JSON.parse(await SESSIONS_KV.get(k));
  ok(m.sent === true, "الطلب الأول طلع فاتورة");
  m.sentAt = Date.now() - 3 * 24 * 3600 * 1000;
  db.prepare("UPDATE orders SET created_at=created_at-259200000, updated_at=COALESCE(updated_at,created_at)-259200000 WHERE sender_id='u9'").run();
  await SESSIONS_KV.put(k, JSON.stringify(m)); }
for (const t of ["مرحبا", "وين الطلب؟", "شكرا الجبنة كانت طيبة", "بدي نصية سوبر"]) await say(GAZA, "u9", t);
r = orders(GAZA, "u9");
ok(r.length === 1, "زبون قديم بعت رسائل ⇒ ولا طلب جديد ولا تجديد تلقائي");

// ── 🧾 الذكاء قال «طلبك ماشي» بدون فاتورة ⇒ الحارس بيطلّع فاتورة ويحفظ ──
{
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (/graph\.facebook\.com/.test(String(url))) {
      try { const b = JSON.parse(opts && opts.body || "{}"); if (b.message && b.message.text) sent.push(b.message.text); } catch {}
      return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
    }
    return { ok: true, status: 200, text: async () => "{}",
             json: async () => ({ choices: [{ message: { content: "تمام يا غالي طلبك ماشي وبيوصلك بكرة" } }] }) };
  };
  await say(GAZA, "u10", "بدي نصيتين شخل رقمي 0791110000");
  await say(GAZA, "u10", "عمان");
  await say(GAZA, "u10", "تمام");
  await new Promise(r => setTimeout(r, 200));
  r = orders(GAZA, "u10");
  ok(r.length === 1 && Number(r[0].total) === 30, "«طلبك ماشي» من الذكاء ⇒ الطلب بالموقع بقيمته");
  const m = JSON.parse(await SESSIONS_KV.get(`${GAZA}_u10`));
  ok(m.sent === true, "وانبعتت فاتورة حقيقية بدل كلام التأكيد");
  globalThis.fetch = realFetch;
}

// ── لا طلبات وهمية ──
await say(GAZA, "u5", "قديش سعر السوبر؟");
ok(orders(GAZA, "u5").length === 0, "سؤال سعر بدون رقم ⇒ ما في طلب وهمي");
await say(GAZA, "u6", "بدي غنم رقمي 0790001111");
ok(orders(GAZA, "u6").length === 0, "الغنم خلصت ⇒ ما في طلب غنم");
const zero = db.prepare("SELECT COUNT(*) c FROM orders WHERE total IS NULL OR total <= 0").get();
ok(Number(zero.c) === 0, "ولا طلب بقيمة 0 بالقاعدة");

wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
