// ═══════════════════════════════════════════════════════════
// 🎯 ربط قسم «الإعلانات والأداء» (مازن) بالمقر
//   • قراءة: سطر ADS_READ: <أداة> {json} ⇒ منجيب البيانات الحقيقية ومنعيد السؤال
//   • مسودة حملة لكل محادثة (ads_draft) ⇒ تتعدّل بالحوار قبل الإرسال
//   • الإنشاء/التشغيل/الميزانية ⇒ بطاقة موافقة فيها كل التفاصيل، وما بينبعت إشي لـ Meta قبل «تأكيد»
//   • نفس الأدوات بالصوت اللحظي (ads_read / ads_draft / ads_submit)
// ═══════════════════════════════════════════════════════════
import * as A from "./ads.js";
import { ACTIONS } from "./hq-registry.js";

export const isAds = (emp) => !!emp && !!emp.ads;
export const ADS_ACTIONS = new Set(["ads_draft", "ads_campaign", "ads_audience", "ads_lookalike", "ads_status", "ads_budget", "ads_duplicate", "ads_edit_ad", "ads_edit_adset", "ads_object_status", "ads_rule", "ads_post", "ads_add_adset", "ads_add_ad", "ads_edit_campaign", "ads_rename", "ads_abtest", "ads_retarget"]);
const J = (x, n = 7000) => { const s = JSON.stringify(x); return s.length > n ? s.slice(0, n) + "…(مقصوص)" : s; };
export const MARKET_HINT = /منافس|المنافسين|سوق|السوق|competitor|مكتبة الإعلانات|ad library|أسعارهم|عروضهم|غزو|نسحب/i;

export const READ_TOOLS = {
  overview: { d: "الحساب الإعلاني + الحملات والصرف والرسائل والطلبات الحقيقية", run: async (a) => { const [acc, c] = await Promise.all([A.account(), A.campaigns(a.range || "7d")]); return { account: acc, ...c, suggestions: A.suggest(c) }; } },
  insights: { d: "{level: account|campaign|adset|ad, range: today|7d|14d|30d|90d|month, since, until, breakdown: age|gender|age_gender|region|placement|device, id}", run: (a) => A.insights(a) },
  adsets: { d: "{campaign_id?} الاستهداف والميزانية والتحسين", run: (a) => A.adsets(a) },
  ads: { d: "{campaign_id?|adset_id?} الإعلانات ونصوصها", run: (a) => A.adsList(a) },
  audiences: { d: "الجماهير المخصصة والشبيهة وأحجامها", run: () => A.audiences() },
  targeting: { d: "{q, type: interest|region|city} بحث اهتمامات/مناطق الأردن الحقيقية (للحصول على id)", run: (a) => A.targetingSearch(a.q, a.type) },
  orders: { d: "{range} طلبات البوت الحقيقية لكل صفحة: إيراد، متوسط الطلب، المناطق، التحويل", run: (a) => A.pageOrders(a.range || "30d") },
  pages: { d: "صفحاتنا وأسعارها وعروضها (page_id)", run: () => A.pagesCatalog() },
  audit: { d: "{range: 7d|30d} تدقيق كامل: رابح/خسران/صرف ضايع/تعب/تداخل/توصيات", run: (a) => A.audit(a.range || "30d") },
  library: { d: "{q} مكتبة إعلانات Meta لمنافس/كلمة (أو رابط عام)", run: (a) => A.adLibrary(a.q) },
  competitor_plan: { d: "{page_id|page, competitors[], keywords[], custom_locations[], daily_budget, image_url} خطة غزو قانونية + مسودات حملات", run: (a) => A.competitorPlan(a) },
  draft: { d: "المسودة الحالية", run: (a, emp) => ({ draft: A.getDraft(emp.id), text: A.draftText(A.getDraft(emp.id)) }) },
  posts: { d: "{page_id, limit} بوستات الصفحة (نص، صورة، تفاعل) — لتختار بوست للترويج (post_id)", run: (a) => A.pagePosts(a.page_id, a.limit) },
  videos: { d: "{page_id, limit} فيديوهات الصفحة (عنوان، مدة، مشاهدات) — لتختار فيديو للإعلان (video_id)", run: (a) => A.pageVideos(a.page_id, a.limit) },
  media: { d: "{kind: all|videos|images} مكتبة الحساب الإعلاني: فيديوهات (video_id) وصور (image_hash) جاهزة للاستعمال", run: (a) => A.accountMedia(a.kind || "all") },
  tree: { d: "{campaign_id} الحملة كاملة: مجموعاتها (استهداف، ميزانية، تعلّم) وإعلاناتها (نص، فيديو/صورة، مراجعة، مشاكل)", run: (a) => A.campaignTree(a.campaign_id || a.id) },
  campaigns: { d: "{range: today|7d|14d|30d|90d|month|max, all: true لتشمل المؤرشف/المحذوف} كل الحملات بالحساب مع التسليم الفعلي وكل الأعمدة", run: (a) => A.campaigns(a.range || "7d", { all: !!a.all }) },
  video: { d: "{id} تفاصيل فيديو (عنوان، مدة، صورة مصغّرة، رابط تشغيل)", run: (a) => A.videoInfo(a.id) },
  rules: { d: "القواعد التلقائية الموجودة بالحساب", run: () => A.listRules() },
  ages: { d: "{page_id?, range: 30d|90d|max} أعمار وجنس اللي راسلوا واشتروا من إعلانات صفحة (لتعرف مين تستهدف)", run: (a) => A.pageAges(a) },
  customers: { d: "{days} عدد أرقام الزباين لكل صفحة: مشترين / بعتوا رقم وما كمّلوا / الكل (من عنا، بتشتغل حتى لو مفتاح فيسبوك واقف)", run: (a) => A.customerLists(a) },
  breakdown: { d: "{by: age|gender|age_gender|region|placement|device, range, id?} توزيع الصرف والرسائل (مين بيجيب أرخص رسائل)", run: (a) => A.breakdown(a) },
  leadforms: { d: "{page_id} نماذج الليدز بالصفحة (لحملة leads)", run: (a) => A.leadForms(a.page_id) },
  leads: { d: "{form_id, page_id} الليدز اللي وصلت من نموذج", run: (a) => A.formLeads(a.form_id, a.page_id) },
  report: { d: "تقرير مبارح الكامل + آخر التقارير اليومية", run: async () => ({ now: await A.dailyReport(), history: A.reports(7) }) },
  previews: { d: "{ad_id, formats?} معاينات فيسبوك الحقيقية للإعلان (فيد، ستوري، ريلز، إنستغرام، ماسنجر)", run: async (a) => (await A.adPreviews(a.ad_id || a.id, a.formats)).map(x => ({ format: x.label, ok: !x.error, error: x.error })) },
  compare: { d: "{range | since, until} مقارنة الفترة الحالية بالسابقة (نسبة التغيّر)", run: (a) => A.compare(a.range || "7d", a) },
  abcompare: { d: "{a, b, range} نتيجة اختبار A/B بين مجموعتين", run: (a) => A.abCompare(a.a, a.b, a.range || "7d") },
  pixels: { d: "البكسلات وآخر تشغيل وعدد الأحداث", run: () => A.pixels() },
  billing: { d: "الفوترة: المصروف، سقف الحساب، الرصيد، طريقة الدفع، سبب الإيقاف", run: () => A.billing() },
  instagram: { d: "حسابات إنستغرام المربوطة (instagram_id للإعلانات والجماهير)", run: async () => ({ rows: await A.graphAll(`${A.cfg().account}/instagram_accounts`, { fields: "id,username" }) }) },
  retarget: { d: "مركز إعادة الاستهداف: كم واحد راسل كل الصفحات (7/30/90/180/365 يوم)، مين اشترى، مين ما اشترى، والجماهير الموجودة", run: () => A.retargetHub() },
  profit: { d: "{range} الربحية الحقيقية لكل حملة: طلبات من الإعلان نفسه، ROAS، تكلفة الطلب، نسبة التحويل + حكم (رابحة/خاسرة)", run: (a) => A.profitability(a.range || "30d", a) },
  creatives: { d: "{range} تقييم كل إعلان: رابح/غالي/بيصرف بلا رسائل/تعبان/أول 3 ثواني ضعيفة", run: (a) => A.creativeScores(a.range || "7d") },
  budget_advice: { d: "{range} وين نزيد الميزانية (20%) ووين نوقف/نخفّض ولماذا", run: (a) => A.budgetAdvisor(a.range || "7d") },
  times: { d: "{days} أحسن ساعات وأيام: رسائل الإعلانات بالساعة + متى الناس بتراسل وبتطلب", run: (a) => A.bestTimes(a.days || 14) },
  geo: { d: "{range} الطلبات الحقيقية حسب المنطقة مقابل الصرف حسب المحافظة", run: (a) => A.geoPlanner(a.range || "30d") },
  quality: { d: "{range} لكل صفحة: كم زبون راسل وكم اشترى، من الإعلانات مقابل العضوي", run: (a) => A.messageQuality(a.range || "30d") },
  alerts: { d: "الإنذارات الحالية (صرف غير طبيعي، تكلفة طارت، رفض، مشكلة حساب)", run: async () => ({ rows: await A.anomalies() }) },
  saturation: { d: "تشبّع كل مجموعة: التكرار والوصول الجديد مقابل الأسبوع الماضي", run: () => A.saturation() },
  memory: { d: "ذاكرتك: الدروس والتجارب السابقة (ارجعلها قبل أي اقتراح)", run: () => ({ rows: A.recall(30) }) },
  remember: { d: "{kind: lesson|test|idea|rule, text, ref} احفظ درس/نتيجة تجربة بذاكرتك (بعد كل نتيجة واضحة)", run: (a) => A.remember(a.kind, a.text, a.ref) },
  plan: { d: "خطة اليوم (الحركات المقترحة وحالتها)", run: () => A.listPlan() },
  weekly: { d: "تقرير الأسبوع الاستراتيجي مع المقارنة بالأسبوع السابق", run: () => A.weeklyReport() },
  capi: { d: "حالة ربط الطلبات بفيسبوك (Conversions API): كم طلب انبعت، أخطاء", run: () => A.capiStatus() },
  object: { d: "{id, fields?} كل خصائص أي حملة/مجموعة/إعلان/كرييتيف/فيديو برقمه (حالة، مشاكل، مراجعة، توصيات، استهداف…)", run: (a) => A.objectRead(a.id, a.fields) },
  account: { d: "{edge, params} أي خاصية بالحساب (قراءة): " + Object.keys(A.ACCOUNT_EDGES).join("/"), run: (a) => A.accountRead(a.edge || "info", a.params || {}) },
  log: { d: "آخر عمليات الإعلانات المسجّلة", run: () => A.actionsLog(15) }
};
export async function adsRead(emp, tool, args = {}) {
  const t = READ_TOOLS[tool]; if (!t) return { ok: false, error: `أداة غير معروفة: ${tool}` };
  try { return { ok: true, tool, data: await t.run(args && typeof args === "object" ? args : {}, emp) }; }
  catch (e) { return { ok: false, tool, error: (e && e.message) || "فشل" }; }
}

export function adsRules(emp, mode = "text") {
  const { maxDaily } = A.cfg();
  return `\nأدوات الإعلانات (بيانات حقيقية من الحساب — ممنوع تخترع رقم):\n` +
    (mode === "voice" ? "- نادِ ads_read بـ tool و args.\n" : "- لتقرأ: اكتب أول سطر بردّك بالضبط: ADS_READ: <أداة> {json} (وبس هالسطر) — بترجعلك البيانات وبتكمّل.\n") +
    Object.entries(READ_TOOLS).map(([k, v]) => `  • ${k}: ${v.d}`).join("\n") +
    `\nطريقة بناء الحملة مع المدير (حوار):\n` +
    `1) افهم: أي صفحة، المنتج والعرض، المناطق، الجمهور، الميزانية (سقف ${maxDaily} يومي). اسأل سؤال واحد واضح كل مرة إذا في ناقص، واقترح بدائل (جمهورين/نصين/ميزانيتين) من خبرتك ومن الأرقام.\n` +
    `2) كل ما اتفقتوا على إشي أو المدير عدّل («غيّر النص»، «خلي الميزانية 15») حدّث المسودة: ${mode === "voice" ? "نادِ ads_draft بـ patch" : "ACTION: {\"action\":\"ads_draft\",\"params\":{\"patch\":{...}}}"} — بتتحدّث فوراً بلا إرسال.\n` +
    `   المناطق والاهتمامات لازم id حقيقي من targeting (region/city/interest) — ما تخمّن id. والصفحة page_id من pages.\n` +
    `3) لما المدير يقول «موافق/توكل/ابعت»: ${mode === "voice" ? "نادِ ads_submit بـ action=ads_campaign و params {from_draft:true}" : "ACTION: {\"action\":\"ads_campaign\",\"params\":{\"from_draft\":true}}"} ⇒ بتطلع بطاقة فيها كل التفاصيل، وما بينبعت إشي لفيسبوك إلا لما يضغط «تأكيد». الحملة بتنعمل موقوفة، والتشغيل بطلب ثاني (ads_status ACTIVE) وتأكيد.\n` +
    `4) الجماهير: ads_audience {spec:{kind:"engagement",page_id,event:"messaged",days:180}} أو {kind:"buyers"} المشترين أو {kind:"interested"} اللي بعتوا رقمهم وما كمّلوا أو {kind:"phones", scope:"all"} كل اللي بعتوا رقم — كلها بتقبل page_id (أرقام المشترين بتتوحّد وتتشفّر SHA-256 — ولا رقم خام بيطلع؛ اشرح هالشي للمدير) ، والشبيه ads_lookalike {spec:{origin_audience_id, percent:1}}. لما المدير يسأل «مين أستهدف/شو أعمار زباين صفحة» اقرأ ages للصفحة (والأعمار بتطلع من فيسبوك) وcustomers، واقترح الأعمار والجنس من الأرقام مش من التخمين، واقترح قوائم الأرقام + الشبيه منها. إذا مفتاح فيسبوك منتهي احكيها بوضوح وقلّه يجدّد META_ADS_TOKEN، وكمّل باللي من عنا (customers).\n` +
    `5) قوانين Meta: ${A.POLICY_NOTES.join(" ")}\n` +
    `5.5) الوسائط: اسأل المدير أي فيديو/بوست/صورة بدّه، أو اقترح من posts/videos/media (الأقوى تفاعلاً). بالمسودة حط video_id (فيديو + نصك الجديد) أو post_id (ترويج بوست كما هو) أو image_hash؛ وإذا ما في إشي بنستعمل تلقائياً فيديو/صورة آخر إعلان للصفحة. المناطق بالاسم عادي (عمان، الزرقاء، إربد…) وبتتحول لحالها.\n` +
    `5.7) الحالة: «status» بالبيانات هو التسليم الفعلي مثل مدير الإعلانات. ما تقول عن حملة «شغّالة» إلا إذا active=true، وإذا لا اشرح السبب (مجموعات موقوفة، إعلانات مرفوضة/قيد المراجعة، مشكلة دفع…). لتفاصيل حملة استعمل tree.\n` +
    `5.8) لما تقترح فيديو/صورة/بوست اكتب سطر لكل واحد: [[video:ID]] أو [[image:URL]] أو [[post:ID]] — الصفحة بتعرضه للمدير كصورة/فيديو بيشغّله، ما تكتب روابط خام.\n` +
    `5.9) بتقدر كمان: تعدّل إعلان شغّال (ads_edit_ad) أو استهداف/ميزانية مجموعة (ads_edit_adset)، توقّف/تشغّل مجموعة أو إعلان (ads_object_status)، تعمل قاعدة تلقائية تحمي الميزانية (ads_rule)، وتنشر بوست على الصفحة (ads_post). كلها ببطاقة موافقة. الأهداف: messages، whatsapp، traffic، video_views، engagement، leads، sales.\n` +
    `5.10) كمان: تضيف مجموعة لحملة موجودة (ads_add_adset) أو إعلان لمجموعة موجودة (ads_add_ad)، كاروسيل (cards من 2 لـ10)، ميزانية كلية (budget_type: lifetime + end_time)، استراتيجية عرض (bid_strategy: lowest|cost_cap|bid_cap + bid_amount)، أماكن يدوية (positions)، لغات (locales)، استثناء اهتمامات، حساب إنستغرام (instagram_id)، تعيد تسمية (ads_rename)، تعدّل حملة (ads_edit_campaign)، اختبار A/B (ads_abtest)، جماهير مشاهدي الفيديو/إنستغرام.\n` +
    `5.11) ممنوع منعاً باتاً تحذف أو تأرشف أي حملة/مجموعة/إعلان — ما في عندك أداة لهيك، أقصى إشي إيقاف.\n` +
    `5.12) خدماتك: retarget، profit، creatives، budget_advice، times، geo، quality، alerts، saturation، memory/remember. قبل ما تقترح ارجع لـ memory، وبعد أي نتيجة واضحة احفظ درس بـ remember.\n` +
    `5.13) الأرقام: الصرف والرسائل من فيسبوك (نفس مدير الإعلانات). «orders» بالحملة = طلبات حقيقية من زباين راسلوا من إعلانها خلال 7 أيام؛ orders_est تقديري — ما تخلطهم، ووضّح أي رقم تقديري.\n` +
    `5.14) إعادة الاستهداف: ads_retarget بيبني جمهور كل اللي راسلوا كل الصفحات + المشترين للاستثناء + مسودة حملة «راسلوا وما اشتروا».\n` +
    `5.15) كل يوم الساعة 9 بتتجهّز «خطة اليوم» (plan) والمدير بيوافق بكبسة من صفحة الإعلانات؛ وكل أحد تقرير أسبوعي (weekly). إذا capi مش مفعّل انصح المدير يفعّله (بيعلّم فيسبوك مين بيشتري).\n` +
    `6) النص الإعلاني بلهجة أردنية: هوك بأول سطر، العرض والسعر الحقيقي من pages، دعوة «ابعتلنا رسالة». ما تذكر منافس بالاسم.\n`;
}

/** سياق سريع (بدون ما نوقف إذا فيسبوك مش مربوط) */
export async function adsContext(emp) {
  const L = [];
  const d = A.getDraft(emp.id); L.push("📝 مسودة الحملة الحالية: " + A.draftText(d));
  try { const o = A.pageOrders("30d"); L.push("طلبات البوت آخر 30 يوم لكل صفحة: " + J(o.pages.map(p => ({ page: p.page_name, id: p.page_id, orders: p.orders, revenue: p.revenue, aov: p.aov, conv: p.conversion, top_areas: p.areas.slice(0, 4).map(a => a.area) })), 2500)); } catch {}
  const c = A.cfg();
  if (!c.token || !c.account) { L.push("⚠️ حساب الإعلانات مش مربوط (META_ADS_TOKEN / META_AD_ACCOUNT_ID) — بقدر أخطط وأجهّز مسودات بس ما بقدر أقرأ أو أنشئ بفيسبوك."); return L.join("\n"); }
  try { const mem = A.recall(8); if (mem.length) L.push("🧠 ذاكرتك (آخر الدروس): " + mem.map(m => `[${m.kind}] ${m.text}`).join(" | ")); } catch {}
  try { const x = await A.campaigns("7d"); L.push(`الحساب: ${x.account_status} · كل الحملات ${x.counts.total} (شغّالة فعلياً ${x.counts.delivering}) — آخر 7 أيام: ` + J({ totals: x.totals, campaigns: x.campaigns.map(r => [r.id, r.name, r.status, r.daily_budget ?? r.lifetime_budget, r.spend, r.messages, r.cost_per_message, r.orders, r.cost_per_order, r.roas, r.page_name || r.page_id]) }, 12000) + "\n(ترتيب كل حملة: id، الاسم، التسليم الفعلي، الميزانية، الصرف، رسائل، تكلفة الرسالة، طلبات حقيقية من الإعلان، تكلفة الطلب، ROAS، الصفحة)"); }
  catch (e) { L.push("⚠️ قراءة الحملات فشلت: " + e.message); }
  return L.join("\n");
}

/** التحقق من عمليات الإعلانات ⇒ بطاقة موافقة بكل التفاصيل (بدون أي نداء لفيسبوك) */
export function validateAds(emp, name, p) {
  const def = ACTIONS[name], actor = "hq:" + emp.id;
  const spec = (x) => x && typeof x === "object" ? x : (() => { try { return JSON.parse(x); } catch { return null; } })();
  try {
    if (name === "ads_draft") {
      const patch = spec(p.patch) || {};
      return { ok: true, action: { name, title: def.title, method: "POST", path: "(داخلي)", body: { patch, reset: p.reset === true || p.reset === "true" }, actorField: null, sensitive: false, summary: "تحديث المسودة: " + A.draftText(patch) } };
    }
    if (name === "ads_campaign") {
      const fromDraft = p.from_draft === true || p.from_draft === "true" || !p.spec;
      const s = fromDraft ? A.getDraft(emp.id) : spec(p.spec);
      const pl = A.planCampaign(s || {});
      return { ok: true, action: { name, title: def.title, method: "POST", path: def.path, body: { spec: s, confirm: true, actor, ...(fromDraft ? { draft_owner: emp.id } : {}) }, actorField: null, sensitive: true, summary: pl.summary, details: pl.details, ads: true } };
    }
    if (name === "ads_audience") { const s = spec(p.spec) || {}; const pl = A.planAudience(s);
      return { ok: true, action: { name, title: def.title, method: "POST", path: def.path, body: { spec: s, confirm: true, actor }, actorField: null, sensitive: true, summary: pl.summary, details: pl.details, ads: true } }; }
    if (name === "ads_lookalike") { const s = spec(p.spec) || {}; const pl = A.planLookalike(s);
      return { ok: true, action: { name, title: def.title, method: "POST", path: def.path, body: { spec: s, confirm: true, actor }, actorField: null, sensitive: true, summary: pl.summary, details: pl.details, ads: true } }; }
    const card = (summary, body, path = def.path) => ({ ok: true, action: { name, title: def.title, method: "POST", path, body: { ...body, confirm: true, actor }, actorField: null, sensitive: true, ads: true, summary } });
    if (name === "ads_retarget") return card(`🎯 بناء جماهير إعادة الاستهداف: كل اللي راسلوا كل الصفحات (${Number(p.days) || 365} يوم) + آخر 30 يوم + المشترين للاستثناء + مسودة حملة`, { days: Number(p.days) || 365 });
    if (name === "ads_rule") { const s = spec(p.spec) || {}; const pl = A.planRule(s); return card("🤖 " + pl.summary, { spec: s }); }
    if (name === "ads_post") { const s = spec(p.spec) || {}; if (!/^\d+$/.test(String(s.page_id || "")) || !String(s.message || "").trim()) return { ok: false, error: "البوست بده page_id و message" };
      return card(`📝 نشر بوست على الصفحة ${s.page_id}: «${String(s.message).slice(0, 80)}»${s.image_url ? " + صورة" : ""}`, { spec: s }); }
    if (!/^\d+$/.test(String(p.id || ""))) return { ok: false, error: "الرقم (id) لازم يكون رقم" };
    if (name === "ads_edit_ad" || name === "ads_edit_adset") { const pt = spec(p.patch) || {}; if (!Object.keys(pt).length) return { ok: false, error: "ما في تعديل (patch فاضي)" };
      const what = name === "ads_edit_ad" ? "الإعلان" : "المجموعة";
      const det = Object.entries(pt).map(([k, v]) => k === "targeting" ? "الجمهور ← " + A.targetingAr(A.buildTargeting(v)) : `${k} ← ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ");
      return card(`✏️ تعديل ${what} ${p.id}: ${det}${name === "ads_edit_ad" ? " (بيرجع لمراجعة فيسبوك)" : ""}`, { patch: pt }, def.path.replace("{id}", String(p.id))); }
    const P2 = def.path.replace("{id}", String(p.id));
    if (name === "ads_add_adset" || name === "ads_add_ad") { const sp = spec(p.spec) || {}; if (name === "ads_add_adset") A.planCampaign({ ...sp, page_id: sp.page_id || "1" });
      return card(`${name === "ads_add_adset" ? "＋ مجموعة جديدة بالحملة" : "＋ إعلان جديد بالمجموعة"} ${p.id} (موقوف)${sp.primary_text ? ": «" + String(sp.primary_text).slice(0, 60) + "»" : ""}${sp.cards ? " — كاروسيل " + sp.cards.length + " كروت" : ""}`, { spec: sp }, P2); }
    if (name === "ads_edit_campaign") { const pt = spec(p.patch) || {}; return card(`✏️ تعديل الحملة ${p.id}: ${Object.entries(pt).map(([k, v]) => k + " ← " + v).join(" · ")}`, { patch: pt }, P2); }
    if (name === "ads_rename") { if (!String(p.name || "").trim()) return { ok: false, error: "اكتب الاسم" }; return card(`🏷️ اسم ${p.id} ← ${p.name}`, { name: String(p.name) }, P2); }
    if (name === "ads_abtest") { const sp = spec(p.spec) || {}; if (!["audience", "creative", "placement"].includes(sp.variable)) return { ok: false, error: "variable: audience|creative|placement" };
      return card(`🧪 اختبار A/B على المجموعة ${p.id} — المتغيّر ${sp.variable} (النسخة B موقوفة)`, { spec: sp }, P2); }
    if (name === "ads_object_status") { const st = String(p.status || "").toUpperCase(); if (!["ACTIVE", "PAUSED"].includes(st)) return { ok: false, error: "الحالة ACTIVE أو PAUSED" };
      return card(st === "ACTIVE" ? `▶️ تشغيل ${p.id} — بيصرف فلوس حقيقية` : `⏸️ إيقاف ${p.id}`, { status: st }, def.path.replace("{id}", String(p.id))); }
    const path = def.path.replace("{id}", String(p.id));
    if (name === "ads_status") { const st = String(p.status || "").toUpperCase(); if (!["ACTIVE", "PAUSED"].includes(st)) return { ok: false, error: "الحالة ACTIVE أو PAUSED" };
      return { ok: true, action: { name, title: def.title, method: "POST", path, body: { status: st, confirm: true, actor }, actorField: null, sensitive: true, ads: true,
        summary: st === "ACTIVE" ? `▶️ تشغيل الحملة ${p.id} — بتبلش تصرف فلوس حقيقية فوراً` : `⏸️ إيقاف الحملة ${p.id}` } }; }
    if (name === "ads_budget") { const v = Number(p.daily), { maxDaily } = A.cfg();
      if (!(v >= 1)) return { ok: false, error: "ميزانية غلط" }; if (v > maxDaily) return { ok: false, error: `أعلى من السقف اليومي ${maxDaily}` };
      return { ok: true, action: { name, title: def.title, method: "POST", path, body: { daily: v, confirm: true, actor }, actorField: null, sensitive: true, ads: true, summary: `💰 ميزانية الحملة ${p.id} ← ${v}/يوم (السقف ${maxDaily})` } }; }
    if (name === "ads_duplicate") return { ok: true, action: { name, title: def.title, method: "POST", path, body: { actor }, actorField: null, sensitive: true, ads: true, summary: `📄 نسخة من الحملة ${p.id} — بتنعمل موقوفة` } };
  } catch (e) { return { ok: false, error: (e && e.message) || "مواصفات غلط" }; }
  return { ok: false, error: "عملية إعلانات غير معروفة" };
}
/** تنفيذ المسودة فوراً (ما بتلمس فيسبوك) */
export function runDraft(emp, body) {
  const r = A.updateDraft(emp.id, body.patch || {}, { reset: !!body.reset });
  return { ok: true, executed: { name: "ads_draft", summary: r.summary, ready: r.ready, missing: r.missing, draft: r.draft } };
}

// ═══ 🎤 أدوات الصوت اللحظي ═══
export function voiceTools(emp) {
  if (!isAds(emp)) return [];
  return [
    { type: "function", name: "ads_read", description: "قراءة بيانات الإعلانات الحقيقية: " + Object.keys(READ_TOOLS).join("، "),
      parameters: { type: "object", additionalProperties: false, required: ["tool"], properties: { tool: { type: "string", enum: Object.keys(READ_TOOLS) }, args: { type: "object", description: "خيارات الأداة" } } } },
    { type: "function", name: "ads_draft", description: "تحديث مسودة الحملة بالي اتفقتوا عليه (بدون إرسال لفيسبوك). patch بحقول الحملة.",
      parameters: { type: "object", additionalProperties: false, properties: { patch: { type: "object", description: ACTIONS.ads_draft.params.patch }, reset: { type: "boolean" } } } },
    { type: "function", name: "ads_submit", description: "تجهيز بطاقة موافقة (حملة من المسودة/جمهور/شبيه/تشغيل/ميزانية/نسخ). ما بينفّذ — المدير بيأكّد بالمحادثة.",
      parameters: { type: "object", additionalProperties: false, required: ["action"], properties: { action: { type: "string", enum: [...ADS_ACTIONS].filter(x => x !== "ads_draft") }, params: { type: "object" } } } }
  ];
}
export async function voiceTool(emp, name, args) {
  let a = args; if (typeof a === "string") { try { a = JSON.parse(a); } catch { a = {}; } } a = a && typeof a === "object" ? a : {};
  if (!isAds(emp)) return { ok: false, error: "مش من صلاحياتك" };
  if (name === "ads_read") { const r = await adsRead(emp, a.tool, a.args || {}); return r.ok ? { ok: true, data: J(r.data, 6000) } : r; }
  if (name === "ads_draft") { const v = validateAds(emp, "ads_draft", a); return v.ok ? { ok: true, ...runDraft(emp, v.action.body).executed } : v; }
  if (name === "ads_submit") { if (!ADS_ACTIONS.has(a.action) || a.action === "ads_draft") return { ok: false, error: "عملية غير معروفة" };
    const v = validateAds(emp, a.action, a.params || { from_draft: true }); return v.ok ? { ok: true, card: v.action, summary: v.action.summary } : v; }
  return { ok: false, error: "أداة غير معروفة" };
}
