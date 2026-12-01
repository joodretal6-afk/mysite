// ═══════════════════════════════════════════════════════════
// 🧪 غرفة تعليم البوت: التعديل بيوصل فعلاً لمسار البوت الحقيقي
//  - bot_price ⇒ computeOrder بنفس دمج المعالج بيحسب السعر الجديد
//  - البرومبت الحقيقي (askOpenAI عبر handleEvent) فيه السعر والمعرفة والقاعدة
//  - «اليوم» بينتهي ويرجع السعر القديم؛ التراجع بيرجّع كل إشي
//  - bot_test تجربة جافة: ولا رسالة لفيسبوك
// ═══════════════════════════════════════════════════════════
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-bot-training.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
process.env.OPENAI_API_KEY = "sk-test-dummy";   // وهمي — كل الشبكة معترضة تحت
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

// ── اعتراض الشبكة: ذكاء وهمي + التقاط أي إرسال لفيسبوك ──
const aiPrompts = [], graph = [];
let aiReply = "الشخل النصية بـ17 دينار شامل التوصيل 🌹";
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (/graph\.facebook\.com/.test(u)) { try { graph.push(JSON.parse(opts.body)); } catch {} return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) }; }
  if (/chat\/completions/.test(u)) {
    let b = {}; try { b = JSON.parse(opts.body); } catch {}
    aiPrompts.push((b.messages || []).map(m => m.content).join("\n"));
    const isJson = b.response_format && b.response_format.type === "json_object";
    return { ok: true, status: 200, text: async () => "{}", json: async () => ({ choices: [{ message: { content: isJson ? '{"is_order":false,"items":[]}' : aiReply }, finish_reason: "stop" }] }) };
  }
  return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
};

const { db, SESSIONS_KV, priceOverrideMap, getKnowledge, setKnowledge } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 800));
const { PAGES } = await import("../src/bot/brain.js");
const { computeOrder } = await import("../src/bot/order.js");
const T = await import("../src/bot/botTraining.js");

const GAZA = Object.keys(PAGES).find(k => PAGES[k].name === "أجبان غزة");
ok(!!GAZA && PAGES[GAZA].PRICES["شخل"] === 16, "صفحة أجبان غزة موجودة وسعر الشخل بالكود 16");
// نفس دمج handler.js بالضبط (effConfig)
const handlerPrice = () => computeOrder({ ...PAGES[GAZA], PRICES: { ...PAGES[GAZA].PRICES, ...priceOverrideMap(GAZA) } }, { "شخل": 1 }, null).total;
ok(handlerPrice() === 16, "قبل التعليم: البوت بيحسب الشخل 16");

// ═══ 1) bot_price «اليوم» ═══
const r1 = T.applyBotPrice({ page: "أجبان غزة", product: "جبنة الشخل", price: 17, from: 16, until: "اليوم" });
ok(r1.ok && r1.before === 16 && r1.after === 17 && r1.product === "شخل", `bot_price: قبل ← بعد (${r1.summary})`);
ok(handlerPrice() === 17, "بعد التعليم: computeOrder بمسار المعالج بيحسب 17 فوراً");
ok(computeOrder({ ...PAGES[GAZA], PRICES: { ...PAGES[GAZA].PRICES, ...priceOverrideMap(GAZA) } }, { "شخل": 2 }, null).total === 30, "عرض النصيتين (30) ما تغيّر — ما في اختراع أسعار");
ok(r1.until > Date.now() && r1.until - Date.now() <= 86400000, "«اليوم» = لآخر اليوم بتوقيت عمّان");
ok(!T.applyBotPrice({ page: "أجبان غزة", product: "جبنة غنم", price: 13 }).ok, "صنف مش موجود بالصفحة ⇒ مرفوض (ما بنخترع منتج)");
ok(!T.applyBotPrice({ page: "صفحة وهمية", product: "شخل", price: 13 }).ok, "صفحة مش معروفة ⇒ مرفوضة");
ok(!T.applyBotPrice({ page: "أجبان غزة", product: "شخل", price: -3 }).ok, "سعر سالب ⇒ مرفوض");

// ═══ 2) bot_knowledge + bot_rule ═══
setKnowledge(GAZA, "معلومة قديمة");
const r2 = T.applyBotKnowledge({ page: "أجبان غزة", text: "التوصيل لإربد بياخد يومين" });
ok(r2.ok && getKnowledge(GAZA).includes("معلومة قديمة") && getKnowledge(GAZA).includes("التوصيل لإربد بياخد يومين"), "bot_knowledge: انضافت لمعرفة الصفحة (والقديمة باقية)");
const r3 = T.applyBotRule({ page: "all", rule: "لا تعطي خصم" });
ok(r3.ok, "bot_rule لكل الصفحات");
const add = T.trainingAddendum(GAZA);
ok(/شخل/.test(add) && /17/.test(add) && /لا تعطي خصم/.test(add), "إضافة البرومبت فيها السعر الجديد والقاعدة");

// ═══ 3) البرومبت الحقيقي عبر handleEvent (نفس مسار الزبون) ═══
const { handleEvent } = await import("../src/bot/handler.js");
aiPrompts.length = 0; graph.length = 0;
await handleEvent({ sender: { id: "cust-T1" }, recipient: { id: GAZA }, message: { mid: "mt1", text: "مرحبا بكم الشخل؟" } }, { SESSIONS_KV }, { waitUntil: (p) => Promise.resolve(p).catch(() => {}) });
await new Promise(r => setTimeout(r, 100));
const sys = aiPrompts.find(p => /كتالوج منتجات/.test(p)) || "";
ok(/شخل = 17 د/.test(sys), "برومبت البوت الحقيقي: الكتالوج الإلزامي فيه «شخل = 17 د»");
ok(sys.includes("التوصيل لإربد بياخد يومين") && sys.includes("لا تعطي خصم"), "برومبت البوت الحقيقي فيه المعرفة الجديدة والقاعدة");
ok(graph.some(g => /17/.test(g?.message?.text || "")), "رد البوت للزبون (الحقيقي) فيه 17");

// ═══ 4) bot_test تجربة جافة ═══
graph.length = 0;
const t = await T.botTest({ page: "أجبان غزة", message: "بكم الشخل؟" });
ok(t.ok && t.dry_run && /17/.test(t.reply || ""), "bot_test: بيرجّع رد البوت المتوقّع");
ok(graph.length === 0, "bot_test ما بعت ولا رسالة لفيسبوك");

// ═══ 5) الانتهاء والتراجع ═══
T.sweepExpiredPrices(r1.until + 1);
ok(handlerPrice() === 16 && priceOverrideMap(GAZA)["شخل"] === undefined, "بعد آخر اليوم: السعر رجع 16 تلقائياً");
const r4 = T.applyBotPrice({ page: GAZA, product: "شخل", price: 18 });
ok(handlerPrice() === 18 && r4.until === null, "تعديل دائم 18");
ok(T.undoTraining(r4.log_id).ok && handlerPrice() === 16, "تراجع السعر ⇒ رجع 16");
ok(!T.undoTraining(r4.log_id).ok, "ما بنتراجع مرتين عن نفس التعديل");
ok(T.undoTraining(r2.log_id).ok && getKnowledge(GAZA) === "معلومة قديمة", "تراجع المعرفة ⇒ رجعت زي ما كانت");
ok(T.undoTraining(r3.log_id).ok && !/لا تعطي خصم/.test(T.trainingAddendum(GAZA)), "تراجع القاعدة ⇒ انشالت من البرومبت");
const r5 = T.applyBotPrice({ page: "أجبان غزة", product: "سوبر", price: 19 });
const u = await T.runTrainingAction("bot_undo", {});
ok(r5.ok && u.ok && priceOverrideMap(GAZA)["سوبر"] === undefined, "bot_undo بدون رقم ⇒ تراجع عن آخر تعديل");

// ═══ 6) المقر: غرفة تعليم البوت + أدوات الصوت ═══
const reg = await import("../src/features/hq-registry.js");
const dept = reg.DEPARTMENTS.find(d => d.id === "botlab");
ok(dept && dept.employees.length === 1 && dept.employees[0].role === "مدرّب البوت", "قسم «غرفة تعليم البوت» بموظف «مدرّب البوت»");
const hq = await import("../src/features/hq.js");
const trainer = hq.EMPLOYEES.find(e => e.id === "trainer");
const tools = hq.realtimeTools(trainer).map(x => x.name);
ok(["bot_price", "bot_knowledge", "bot_rule", "bot_test", "bot_undo"].every(n => tools.includes(n)), "أدوات الصوت اللحظي للمدرّب: " + tools.join("، "));
ok(/bot_test/.test(hq.realtimeInstructions(trainer)), "تعليمات الصوت بتطلب تجربة bot_test بعد التعديل");
const BL = await import("../src/features/hq-botlab.js");
const vt = await BL.voiceTool(trainer, "bot_price", JSON.stringify({ page: "أجبان غزة", product: "مشمولة", price: 17, until: "اليوم" }));
ok(vt.ok && handlerPrice() === 16 && priceOverrideMap(GAZA)["مشمولة"] === 17, "أداة الصوت bot_price طبّقت فوراً");
const khaled = hq.EMPLOYEES.find(e => e.id === "khaled");
ok(!(await BL.voiceTool(khaled, "bot_price", { page: "أجبان غزة", product: "شخل", price: 1 })).ok, "موظف غير المدرّب ما بيقدر يغيّر أسعار البوت");
// نص: الموظف بيقترح ACTION ⇒ بيتنفّذ فوراً (executed) مع رقم للتراجع
aiReply = 'تمام، غيّرته.\nACTION: {"action":"bot_price","params":{"page":"أجبان غزة","product":"سوبر","price":20}}';
const ans = await hq.employeeAnswer("trainer", "خلّي السوبر بعشرين");
ok(ans.executed && /20/.test(ans.executed.summary) && priceOverrideMap(GAZA)["سوبر"] === 20 && /^botlab:\d+$/.test(ans.executed.order_id), "المحادثة النصية: التعديل انطبق فوراً مع زر تراجع");

wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
