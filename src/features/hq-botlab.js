// ═══════════════════════════════════════════════════════════
// 🎓 غرفة تعليم البوت + 📋 متابعة الطلبات الناقصة — ربط المقر
//   • /admin/f-api/hq/botlab/*     تعليم البوت (تنفيذ فوري + تراجع)
//   • /admin/f-api/hq/followups/*  حملة المتابعة (بتأكيد المالك) وقائمة المشاكل
//   • أدوات الصوت اللحظي للمدرّب (bot_*) ولهدى/عمر (followup_*)
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTrainingAction, lastTraining, undoTraining, pageList, effectivePrices, resolvePage } from "../bot/botTraining.js";
import { planCampaign, runCampaign, campaignStatus, listFollowups, ownerReply, botReply, completeOrder, ignoreFollowup, followupReply } from "../bot/followups.js";

export const BOTLAB_DIRECT = new Set(["bot_price", "bot_knowledge", "bot_rule", "bot_test"]);
export const BOTLAB_VOICE = new Set(["trainer"]);
export const FOLLOWUP_VOICE = new Set(["huda", "omar"]);

/** ملخص بطاقة التأكيد لعمليات المتابعة (بدون إرسال) */
export function actionSummary(name, p) {
  if (name === "followup_campaign") { const pl = planCampaign({ date: p.date }); return { ok: true, summary: pl.summary }; }
  if (name === "followup_reply") {
    const f = listFollowups().find(x => x.id === Number(p.followup_id));
    if (!f) return { ok: false, error: `المتابعة #${p.followup_id} مش موجودة` };
    if (!f.in_window) return { ok: false, error: "هالزبون برّا 24 ساعة — ممنوع نبعتله" };
    if (!p.text && !p.instruction) return { ok: false, error: "بدي نص الرد أو تعليمات للبوت" };
    return { ok: true, summary: `رد على زبون ${f.page} (${f.problem_summary || "طلب ناقص"}): ` + (p.text ? `«${p.text}»` : `البوت بيكتب حسب «${p.instruction}»`) };
  }
  return null;
}

/** تنفيذ مباشر لعمليات التعليم (المالك طلبها ⇒ فوري، مع تراجع) */
export async function runDirect(name, body, actor) {
  const r = await runTrainingAction(name, body, actor);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, executed: { name, summary: r.summary || (r.reply ? `🧪 البوت رح يرد: «${r.reply}»` : r.note), log_id: r.log_id || null, order_id: "botlab:" + (r.log_id || ""), reply: r.reply || null, botlab: true } };
}

export const VOICE_RULES = {
  trainer: "\nأدواتك الحية (نادِها فوراً لما المدير يطلب، بدون ما تطلب تأكيد — المدير بدّه التغيير فوري):\n" +
    "- bot_price: تغيير سعر صنف لصفحة (until=\"اليوم\" لو قال اليوم بس).\n- bot_knowledge: إضافة معلومة لبوت صفحة.\n- bot_rule: قاعدة سلوك (page=\"all\" لكل الصفحات).\n" +
    "- bot_test: جرّب شو البوت رح يرد على رسالة زبون (بدون إرسال).\n- bot_undo: تراجع عن آخر تعديل.\n" +
    "بعد أي تعديل: أكّد بجملة (قبل ← بعد)، وبعدها نادِ bot_test برسالة زبون مناسبة (مثلاً «بكم الشخل؟») واحكي للمدير شو البوت رح يرد. ممنوع تخترع سعر أو صنف.\n",
  followup: "\nأدوات متابعة الطلبات الناقصة:\n- followup_campaign: أول مرة نادِها بدون confirm ⇒ بترجع الخطة (كم رح ينبعتلهم وكم برّا 24 ساعة). احكيها للمدير واسأله «أبعت؟». فقط إذا قال نعم صريحة نادِها مع confirm=true.\n" +
    "- followup_list: قائمة مشاكل الزباين اللي ردّوا.\n- followup_reply: رد على زبون (text = نص المدير حرفياً، أو instruction = تعليمات والبوت بيكتب). ممنوع ترسل بدون طلب المدير.\n"
};
export function voiceRules(emp) {
  if (!emp) return "";
  return (BOTLAB_VOICE.has(emp.id) ? VOICE_RULES.trainer : "") + (FOLLOWUP_VOICE.has(emp.id) ? VOICE_RULES.followup : "");
}

const S = (description) => ({ type: "string", description });
export function voiceTools(emp) {
  if (!emp) return [];
  const t = [];
  if (BOTLAB_VOICE.has(emp.id)) t.push(
    { type: "function", name: "bot_price", description: "تغيير سعر صنف بصفحة — بيطبّق فوراً على ردود البوت والفواتير.",
      parameters: { type: "object", additionalProperties: false, required: ["page", "price"], properties: {
        page: S("اسم الصفحة، مثلاً «أجبان غزة»"), product: S("الصنف، مثلاً «شخل» (فاضي لو الصفحة إلها صنف واحد)"),
        price: { type: "number", description: "السعر الجديد بالدينار للوحدة" }, from: { type: "number", description: "السعر القديم اللي ذكره المدير (اختياري)" },
        until: S("«اليوم» لو التغيير لليوم بس، وإلا فاضي (دائم)") } } },
    { type: "function", name: "bot_knowledge", description: "إضافة معلومة لبوت صفحة (بتدخل برومبت البوت فوراً).",
      parameters: { type: "object", additionalProperties: false, required: ["page", "text"], properties: { page: S("اسم الصفحة"), text: S("المعلومة") } } },
    { type: "function", name: "bot_rule", description: "قاعدة سلوك للبوت، مثل «لا تعطي خصم».",
      parameters: { type: "object", additionalProperties: false, required: ["rule"], properties: { page: S("اسم الصفحة أو all"), rule: S("القاعدة") } } },
    { type: "function", name: "bot_test", description: "تجربة جافة: شو البوت رح يرد على رسالة زبون (بدون إرسال لأي حدا).",
      parameters: { type: "object", additionalProperties: false, required: ["page", "message"], properties: { page: S("اسم الصفحة"), message: S("رسالة الزبون التجريبية") } } },
    { type: "function", name: "bot_undo", description: "تراجع عن آخر تعديل تعليم (أو رقم معيّن).",
      parameters: { type: "object", additionalProperties: false, properties: { log_id: { type: "number", description: "رقم التعديل (اختياري)" } } } });
  if (FOLLOWUP_VOICE.has(emp.id)) t.push(
    { type: "function", name: "followup_campaign", description: "حملة متابعة الطلبات الناقصة. بدون confirm بترجع الخطة بس؛ confirm=true بتبعت (بعد موافقة المدير الصريحة).",
      parameters: { type: "object", additionalProperties: false, properties: { date: S("YYYY-MM-DD (فاضي = اليوم)"), confirm: { type: "boolean", description: "true فقط بعد ما المدير وافق" } } } },
    { type: "function", name: "followup_list", description: "قائمة مشاكل الطلبات الناقصة اللي ردّ عليها الزباين.",
      parameters: { type: "object", additionalProperties: false, properties: {} } },
    { type: "function", name: "followup_reply", description: "رد على زبون متابعة: text نص المدير حرفياً، أو instruction تعليمات والبوت بيكتب الرد.",
      parameters: { type: "object", additionalProperties: false, required: ["followup_id"], properties: {
        followup_id: { type: "number", description: "رقم المتابعة" }, text: S("نص الرد الحرفي"), instruction: S("تعليمات للبوت مثل «قله التوصيل ببلاش اليوم»") } } });
  return t;
}

const brief = (rows) => rows.filter(r => r.needs_review || r.status === "replied").slice(0, 15)
  .map(r => ({ id: r.id, page: r.page, order: r.order, problem: r.problem_summary || r.customer_reply, category: r.category_label, in_window: r.in_window }));

/** تنفيذ أداة صوت (المدرّب أو هدى/عمر) */
export async function voiceTool(emp, name, args) {
  let a = args; if (typeof a === "string") { try { a = JSON.parse(a); } catch { a = {}; } }
  a = a && typeof a === "object" ? a : {};
  if (["bot_price", "bot_knowledge", "bot_rule", "bot_test", "bot_undo"].includes(name)) {
    if (!BOTLAB_VOICE.has(emp?.id)) return { ok: false, error: "مش من صلاحياتك" };
    return runTrainingAction(name, a, "voice:" + emp.id);
  }
  if (!FOLLOWUP_VOICE.has(emp?.id)) return { ok: false, error: "مش من صلاحياتك" };
  if (name === "followup_campaign") {
    const r = await runCampaign({ date: a.date, confirm: a.confirm === true, actor: "voice:" + emp.id });
    const { done, ...out } = r;
    return { ok: r.ok !== false, summary: r.summary, confirm_required: !!r.confirm_required, started: !!r.started, error: r.error,
      eligible: (r.eligible || []).length, skipped: (r.skipped || []).length };
  }
  if (name === "followup_list") return { ok: true, items: brief(listFollowups()) };
  if (name === "followup_reply") return followupReply(a);
  return { ok: false, error: "أداة غير معروفة" };
}

export const router = Router();
router.use(express.json({ limit: "100kb" }));
const send = (res, r) => res.status(r && r.ok !== false ? 200 : 400).json(r);
const uiPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "hq-botlab.js");
router.get("/botlab/ui.js", (req, res) => { res.type("application/javascript"); res.sendFile(uiPath); });

// 🎓 تعليم البوت
router.get("/botlab/state", (req, res) => res.json({ ok: true, pages: pageList().map(p => ({ ...p, prices: effectivePrices(p.id) })), log: lastTraining(30) }));
for (const n of ["price", "knowledge", "rule", "test"]) router.post(`/botlab/${n}`, async (req, res) => send(res, await runTrainingAction("bot_" + n, req.body || {}, "owner")));
router.post("/botlab/undo/:id", (req, res) => send(res, undoTraining(req.params.id)));
router.post("/botlab/voice-tool", async (req, res) => {
  const { EMPLOYEES } = await import("./hq.js");
  const emp = EMPLOYEES.find(e => e.id === String(req.body?.employee || ""));
  if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  send(res, await voiceTool(emp, String(req.body?.name || ""), req.body?.args));
});

// 📋 المتابعة
router.get("/followups", (req, res) => res.json({ ok: true, items: listFollowups({ status: req.query.status || undefined }), ...campaignStatus() }));
router.get("/followups/campaign/plan", (req, res) => res.json(planCampaign({ date: req.query.date })));
router.post("/followups/campaign/send", async (req, res) => {
  const r = await runCampaign({ date: req.body?.date, confirm: true, actor: req.user || "owner" });
  const { done, ...out } = r; send(res, out);
});
router.post("/followups/:id/reply", async (req, res) => send(res, await followupReply({ followup_id: req.params.id, text: req.body?.text, instruction: req.body?.instruction })));
router.post("/followups/:id/preview", async (req, res) => send(res, await botReply(req.params.id, req.body?.instruction, { dry: true })));
router.post("/followups/:id/owner-reply", async (req, res) => send(res, await ownerReply(req.params.id, req.body?.text)));
router.post("/followups/:id/bot-reply", async (req, res) => send(res, await botReply(req.params.id, req.body?.instruction)));
router.post("/followups/:id/complete", (req, res) => send(res, completeOrder(req.params.id)));
router.post("/followups/:id/ignore", (req, res) => send(res, ignoreFollowup(req.params.id)));
export { resolvePage };
