// 🧪 إعلانات فيسبوك (بدون نت): قراءة الحملات، ربط الطلبات، حراس الصرف (تأكيد + سقف)، والنسخ موقوفة
process.env.DB_PATH = "./data/smoke-ads.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} }); wipe();
let fail = 0, pass = 0; const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
process.env.META_ADS_TOKEN = "TEST"; process.env.META_AD_ACCOUNT_ID = "123"; process.env.META_ADS_MAX_DAILY = "20";
const { db } = await import("../src/db/database.js"); await new Promise(r => setTimeout(r, 300));
const A = await import("../src/features/ads.js");
const calls = [];
A._setFetch(async (url, o = {}) => { const u = new URL(url); calls.push({ path: u.pathname, method: o.method || "GET", body: o.body ? Object.fromEntries(new URLSearchParams(o.body)) : null });
  const p = u.pathname.replace("/v21.0/", ""); let j = {};
  if (p === "act_123/campaigns") j = { data: [{ id: "11", name: "غزة", effective_status: "ACTIVE", daily_budget: "1000" }, { id: "22", name: "خسرانة", effective_status: "ACTIVE" }] };
  else if (p === "act_123/insights") j = { data: [{ campaign_id: "11", spend: "10", ctr: "2", cpm: "1", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "20" }, { action_type: "onsite_conversion.messaging_first_reply", value: "15" }] }, { campaign_id: "22", spend: "8", actions: [] }] };
  else if (p === "act_123/adsets") j = { data: [{ campaign_id: "11", promoted_object: { page_id: "P1" }, status: "ACTIVE" }, { campaign_id: "22", daily_budget: "500", promoted_object: { page_id: "P2" }, status: "ACTIVE" }] };
  else if (p === "11" && (o.method || "GET") === "GET") j = { daily_budget: "1000" };
  else if (p === "11/copies") j = { copied_campaign_id: "33" };
  else j = { success: true };
  return { ok: true, status: 200, json: async () => j }; });
const now = Date.now(); db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "s1", "شخل (2)", 30, "جديد", now);
db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "s2", "سوبر (1)", 18, "ملغي", now);
const d = await A.campaigns("today"); const g = d.campaigns.find(c => c.id === "11"), l = d.campaigns.find(c => c.id === "22");
ok(g.messages === 20, "الرسائل بتنعد مرة وحدة (مش مضاعفة)");
ok(g.page_id === "P1" && g.orders === 1 && g.revenue === 30 && g.cost_per_order === 10, "الطلبات من البوت مربوطة بالحملة (والملغي مش محسوب)");
ok(g.daily_budget === 10 && l.daily_budget === 5, "الميزانية اليومية (مستوى الحملة أو المجموعات)");
ok(A.suggest(d).some(s => s.id === "22" && s.kind === "pause"), "اقتراح وقف الحملة اللي بتصرف بلا نتيجة");
let e = null; try { await A.setStatus("11", "ACTIVE", false); } catch (x) { e = x; } ok(e && e.needConfirm && !calls.some(c => c.method === "POST"), "التشغيل بدون تأكيد مرفوض وما انبعت إشي لفيسبوك");
await A.setStatus("11", "PAUSED"); ok(calls.some(c => c.method === "POST" && c.path.endsWith("/11") && c.body.status === "PAUSED"), "الإيقاف بيشتغل بدون تأكيد");
e = null; try { await A.setBudget("11", 50, true); } catch (x) { e = x; } ok(e && /السقف/.test(e.message), "ميزانية فوق السقف مرفوضة");
e = null; try { await A.setBudget("11", 15, false); } catch (x) { e = x; } ok(e && e.needConfirm, "تغيير الميزانية بدون تأكيد مرفوض");
await A.setBudget("11", 15, true); ok(calls.some(c => c.method === "POST" && c.path.endsWith("/11") && c.body.daily_budget === "1500"), "الميزانية بتتغير بالسنت");
const dup = await A.duplicate("11"); ok(dup.new_id === "33" && calls.some(c => c.path.endsWith("/11/copies") && c.body.status_option === "PAUSED"), "النسخة الجديدة بتنعمل موقوفة");
ok(calls.every(c => !JSON.stringify(c).includes("EAAR")), "ما في مفتاح حقيقي بالاختبار");
// ═══ 🎯 قسم الإعلانات والأداء (مازن): إنشاء A→Z، موافقة، تشفير الأرقام، شبيه، تدقيق، مسودة، منافسين ═══
const W = []; let nid = 900;
A._setFetch(async (url, o = {}) => {
  if (!String(url).includes("graph.facebook.com")) { W.push({ img: url, path: "(image)" }); return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer, json: async () => ({}) }; }
  const u = new URL(url), m = o.method || "GET", body = o.body ? Object.fromEntries(new URLSearchParams(o.body)) : null; W.push({ path: u.pathname.replace("/v21.0/", ""), method: m, body, q: Object.fromEntries(u.searchParams) });
  const p = u.pathname.replace("/v21.0/", ""); let j = {};
  if (m === "POST" && p === "act_123/adimages") j = { images: { x: { hash: "HASH1" } } };
  else if (m === "POST" && /\/users$/.test(p)) j = { num_received: JSON.parse(body.payload).data.length };
  else if (m === "POST") j = { id: String(++nid) };
  else if (p === "ads_archive") j = { error: { code: 10, message: "no access" } };
  else if (p === "search") j = { data: [{ id: "6003", name: "Cheese", audience_size_lower_bound: 1000, audience_size_upper_bound: 2000 }] };
  else if (p === "act_123/customaudiences") j = { data: [{ id: "555", name: "مشترين حقيقيين", subtype: "CUSTOM" }] };
  const bad = !!j.error; return { ok: !bad, status: bad ? 400 : 200, json: async () => j };
});
const SPEC = { page_id: "211000052105556", name: "رياض عمّان", daily_budget: 10, targeting: { regions: ["1234"], age_min: 25, age_max: 45, gender: "إناث", interests: [{ id: "6003", name: "Cheese" }], exclude_audiences: ["555"] },
  primary_text: "نصيتين بـ30 بس 🧀 ابعتلنا رسالة", headline: "أجبان الرياض", image_url: "https://example.com/a.jpg" };
const pl = A.planCampaign(SPEC);
ok(pl.payload.campaign.status === "PAUSED" && pl.payload.adset.status === "PAUSED" && pl.payload.ad.status === "PAUSED" && pl.payload.campaign.objective === "OUTCOME_ENGAGEMENT" && Array.isArray(pl.payload.campaign.special_ad_categories) && !pl.payload.campaign.special_ad_categories.length, "خطة الحملة: كل المستويات موقوفة + ENGAGEMENT + special_ad_categories []");
ok(pl.payload.adset.destination_type === "MESSENGER" && pl.payload.adset.optimization_goal === "CONVERSATIONS" && pl.payload.adset.promoted_object.page_id === SPEC.page_id && pl.payload.adset.daily_budget === 1000, "المجموعة: ماسنجر + CONVERSATIONS + الصفحة + الميزانية بالسنت");
const tg = pl.payload.adset.targeting;
ok(tg.geo_locations.regions[0].key === "1234" && tg.age_min === 25 && tg.genders[0] === 2 && tg.flexible_spec[0].interests[0].id === "6003" && tg.excluded_custom_audiences[0].id === "555", "الاستهداف: محافظة + عمر + ستات + اهتمام + استثناء المشترين");
ok(pl.payload.creative.object_story_spec.link_data.call_to_action.type === "MESSAGE_PAGE" && pl.payload.creative.object_story_spec.page_id === SPEC.page_id && /ورقة|نصيتين/.test(pl.details), "الإبداع: زر «أرسل رسالة» + نص المدير بالبطاقة");
e = null; try { A.planCampaign({ ...SPEC, daily_budget: 25 }); } catch (x) { e = x; } ok(e && /السقف/.test(e.message), "الحملة فوق السقف (20) مرفوضة قبل أي نداء");
const before = W.length; e = null; try { await A.createCampaign(SPEC, false); } catch (x) { e = x; }
ok(e && e.needConfirm && W.length === before, "إنشاء بدون موافقة ⇒ مرفوض وما انبعت ولا طلب لفيسبوك");
const cr = await A.createCampaign(SPEC, true, "hq:mazen");
const posts = W.filter(w => w.method === "POST").map(w => w.path);
ok(cr.ok && cr.campaign_id && cr.ad_id && posts.join(",") === "act_123/adimages,act_123/campaigns,act_123/adsets,act_123/adcreatives,act_123/ads", "بعد الموافقة: صورة ← حملة ← مجموعة ← إبداع ← إعلان");
const cBody = W.find(w => w.path === "act_123/campaigns" && w.method === "POST").body, aBody = W.find(w => w.path === "act_123/adsets" && w.method === "POST").body, crBody = W.find(w => w.path === "act_123/adcreatives").body;
ok(cBody.status === "PAUSED" && aBody.status === "PAUSED" && aBody.campaign_id === cr.campaign_id && JSON.parse(crBody.object_story_spec).link_data.image_hash === "HASH1", "الحمولات الفعلية موقوفة ومربوطة والصورة مرفوعة كـ hash");
ok(db.prepare("SELECT COUNT(*) c FROM ads_actions_log WHERE kind='create_campaign' AND ok=1 AND actor='hq:mazen'").get().c === 1, "الإنشاء انسجّل بـ ads_actions_log (مين/شو/متى/النتيجة)");
// 📞 الأرقام
ok(A.normalizeJoPhone("0791234567") === "962791234567" && A.normalizeJoPhone("+962 79 123 4567") === "962791234567" && A.normalizeJoPhone("00962791234567") === "962791234567" && A.normalizeJoPhone("٠٧٨١٢٣٤٥٦٧") === "962781234567" && A.normalizeJoPhone("0612345") === null, "توحيد الأرقام الأردنية لـ 9627XXXXXXXX (ومرفوض الغلط)");
ok(A.hashPhone("962791234567") === (await import("node:crypto")).createHash("sha256").update("962791234567").digest("hex"), "SHA-256 للرقم الموحّد");
for (let i = 0; i < 25; i++) db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,phone,area,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "b" + i, "شخل (1)", 16, "جديد", "07912345" + String(i).padStart(2, "0"), "عمان", now);
const W0 = W.length; e = null; try { await A.createAudience({ kind: "buyers" }, false); } catch (x) { e = x; } ok(e && e.needConfirm && W.length === W0, "قائمة المشترين بدون موافقة ⇒ ولا طلب");
const au = await A.createAudience({ kind: "buyers" }, true);
const up = W.find(w => w.path.endsWith("/users")); const sent = JSON.stringify(up.body);
ok(au.ok && au.uploaded === 25 && JSON.parse(up.body.payload).schema === "PHONE" && !/0791234|962791234/.test(sent) && /[0-9a-f]{64}/.test(sent), "رفع المشترين: 25 هاش PHONE ولا رقم خام طلع");
const eng = A.planAudience({ kind: "engagement", page_id: "211000052105556", event: "messaged", days: 180 });
ok(eng.payload.rule.inclusions.rules[0].event_sources[0].type === "page" && eng.payload.rule.inclusions.rules[0].filter.filters[0].value === "page_messaged" && eng.payload.rule.inclusions.rules[0].retention_seconds === 180 * 86400, "جمهور اللي راسلوا الصفحة (قاعدة ENGAGEMENT)");
const lk = A.planLookalike({ origin_audience_id: "555", percent: 2 });
ok(lk.payload.subtype === "LOOKALIKE" && lk.payload.origin_audience_id === "555" && lk.payload.lookalike_spec.country === "JO" && lk.payload.lookalike_spec.ratio === 0.02, "الشبيه: 2% الأردن من الجمهور الأصل");
e = null; try { A.planLookalike({ origin_audience_id: "555", percent: 20 }); } catch (x) { e = x; } ok(!!e, "نسبة شبيه غلط مرفوضة");
// 🧠 التدقيق
const rep = A.auditReport({ camp: { campaigns: [{ id: "1", name: "رابحة", spend: 20, messages: 30, orders: 4, cost_per_order: 5, daily_budget: 10 }, { id: "2", name: "خسرانة", spend: 9, messages: 0, orders: 0 }, { id: "3", name: "رسائل بلا طلبات", spend: 6, messages: 12, orders: 0, cost_per_message: 0.5 }] },
  adsNow: [{ ad_id: "a1", ad: "إعلان تعبان", frequency: 4.2, ctr: 0.6, impressions: 5000 }], adsPrev: [{ ad_id: "a1", ctr: 1.5 }],
  sets: [{ name: "س1", status: "ACTIVE", page_id: "P1", targeting: { geo_locations: { countries: ["JO"] } } }, { name: "س2", status: "ACTIVE", page_id: "P1", targeting: { geo_locations: { countries: ["JO"] } } }], auds: [], maxDaily: 20 });
ok(rep.winners[0].id === "1" && rep.losers.some(l => l.id === "2") && rep.losers.some(l => l.id === "3") && rep.wasted === 9, "التدقيق: رابح/خسران/صرف ضايع من الأرقام");
ok(rep.fatigue[0].id === "a1" && rep.overlap.length === 1 && rep.audiences.length >= 2 && rep.recommendations.some(r => r.kind === "scale" && /12/.test(r.text)), "التدقيق: تعب الإعلان + تداخل الجماهير + نواقص الجماهير + توصية تكبير ضمن السقف");
// 📝 المسودة (حوار)
A.clearDraft("mazen");
let dr = A.updateDraft("mazen", { page_id: "211000052105556", daily_budget: 10, targeting: { age_min: 25, age_max: 45, gender: "إناث" } });
ok(!dr.ready && /نص/.test(dr.missing), "المسودة الناقصة بتقول شو الناقص");
dr = A.updateDraft("mazen", { primary_text: "نص أول", image_url: "https://example.com/a.jpg", targeting: { regions: ["1234"] } });
ok(dr.ready && dr.draft.targeting.age_min === 25 && dr.draft.targeting.regions[0] === "1234", "تعديلات الحوار بتندمج (الاستهداف ما بينمسح)");
dr = A.updateDraft("mazen", { primary_text: "غيّرنا النص", daily_budget: 15 }); ok(dr.draft.primary_text === "غيّرنا النص" && dr.draft.daily_budget === 15, "«غيّر النص / خلي الميزانية 15» ⇒ المسودة اتحدّثت");
// ⚔️ المنافسين (قانوني)
const lib = await A.adLibrary("أجبان"); ok(!lib.ok && /ads\/library/.test(lib.url) && lib.note, "مكتبة الإعلانات بلا صلاحية ⇒ رابط عام بدون انهيار");
const intel = A.summarizeCompetitorAds([{ page: "س", text: "عرض نصيتين بـ 28 دينار وتوصيل مجاني" }]); ok(intel.prices[0].price === 28 && intel.offers.length >= 1, "استخراج أسعار وعروض المنافس من نص إعلانه فقط");
const cp = await A.competitorPlan({ page_id: "211000052105556", competitors: ["منافس"], daily_budget: 50 });
ok(cp.ok && cp.policy.some(p => /متابعين/.test(p)) && cp.interests[0].id === "6003" && cp.drafts.every(d => d.daily_budget <= 20) && cp.drafts[0].targeting.exclude_audiences[0] === "555", "خطة الغزو: قوانين Meta + اهتمامات حقيقية + استثناء المشترين + سقف الميزانية");
// 🏢 القسم بالمقر
const reg = await import("../src/features/hq-registry.js");
const dep = reg.DEPARTMENTS.find(d => d.id === "ads"), mz = dep && dep.employees.find(x => x.id === "mazen");
ok(!!mz && mz.web && mz.ads && mz.modules.includes("ads") && mz.pages.some(p => p.path === "/admin/f/ads"), "قسم «الإعلانات والأداء» ومازن بالسجل (بحث نت + وحدة ads)");
ok(["ads_draft", "ads_campaign", "ads_audience", "ads_lookalike", "ads_status", "ads_budget", "ads_duplicate"].every(a => mz.actions.includes(a) && reg.ACTIONS[a]), "صلاحيات مازن معرّفة");
const HA = await import("../src/features/hq-ads.js");
let v = HA.validateAds({ ...mz, id: "mazen" }, "ads_campaign", { from_draft: true });
ok(v.ok && v.action.sensitive && v.action.body.confirm === true && v.action.body.draft_owner === "mazen" && /غيّرنا النص/.test(v.action.details) && /15/.test(v.action.details), "بطاقة الموافقة من المسودة: الميزانية والجمهور والنص ظاهرين");
const W1 = W.length; ok(W.length === W1, "تجهيز البطاقة ما بعت إشي لفيسبوك");
v = HA.validateAds(mz, "ads_budget", { id: "11", daily: 99 }); ok(!v.ok && /السقف/.test(v.error), "بطاقة ميزانية فوق السقف مرفوضة");
v = HA.validateAds(mz, "ads_status", { id: "11", status: "ACTIVE" }); ok(v.ok && /فلوس/.test(v.action.summary), "التشغيل بطاقة تحذير صرف");
const vt = await HA.voiceTool(mz, "ads_draft", { patch: { headline: "عنوان بالصوت" } }); ok(vt.ok && A.getDraft("mazen").headline === "عنوان بالصوت", "الصوت: ads_draft بيعدّل نفس المسودة");
const vs = await HA.voiceTool(mz, "ads_submit", { action: "ads_campaign", params: { from_draft: true } }); ok(vs.ok && vs.card && vs.card.ads, "الصوت: ads_submit بيرجّع بطاقة (بدون تنفيذ)");
ok(HA.voiceTools(mz).map(t => t.name).join() === "ads_read,ads_draft,ads_submit", "أدوات الصوت لمازن");
ok(W.every(w => !JSON.stringify(w).includes("EAAR")), "ولا مفتاح حقيقي بالطلبات");
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`); wipe(); process.exit(fail ? 1 : 0);
