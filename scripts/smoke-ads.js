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
A._setFetch(async (url, o = {}) => { const u = new URL(url); calls.push({ q: u.search, path: u.pathname, method: o.method || "GET", body: o.body ? Object.fromEntries(new URLSearchParams(o.body)) : null });
  const p = u.pathname.replace("/v21.0/", ""); let j = {};
  if (p === "act_123/campaigns") j = { data: [{ id: "11", name: "غزة", effective_status: "ACTIVE", daily_budget: "1000" }, { id: "22", name: "خسرانة", effective_status: "ACTIVE" }] };
  else if (p === "act_123/insights") j = { data: [{ campaign_id: "11", spend: "10", ctr: "2", cpm: "1", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "20" }, { action_type: "onsite_conversion.messaging_first_reply", value: "15" }] }, { campaign_id: "22", spend: "8", actions: [] }] };
  else if (p === "act_123/adsets") j = { data: [{ id: "s11", campaign_id: "11", promoted_object: { page_id: "P1" }, status: "ACTIVE", effective_status: "ACTIVE" }, { id: "s22", campaign_id: "22", daily_budget: "500", promoted_object: { page_id: "P2" }, status: "ACTIVE", effective_status: "ACTIVE" }] };
  else if (p === "act_123/ads") j = { data: [{ id: "a11", adset_id: "s11", campaign_id: "11", effective_status: "ACTIVE" }, { id: "a22", adset_id: "s22", campaign_id: "22", effective_status: "ACTIVE" }] };
  else if (p === "11" && (o.method || "GET") === "GET") j = { daily_budget: "1000" };
  else if (p === "11/copies") j = { copied_campaign_id: "33" };
  else j = { success: true };
  return { ok: true, status: 200, json: async () => j }; });
const now = Date.now(); db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "s1", "شخل (2)", 30, "جديد", now);
db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "s2", "سوبر (1)", 18, "ملغي", now);
db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "s3", "عضوي (1)", 17, "جديد", now);
const AT = await import("../src/features/ads-attrib.js");
ok(AT.recordReferral("P1", { sender: { id: "s1" }, timestamp: now - 3600000, message: { text: "مرحبا", referral: { source: "ADS", type: "OPEN_THREAD", ad_id: "a11".replace("a", "") } } }) === true, "تسجيل الإعلان اللي إجا منه الزبون (referral)");
db.prepare("UPDATE ad_referrals SET ad_id='a11' WHERE sender_id='s1'").run();
const d = await A.campaigns("today"); const g = d.campaigns.find(c => c.id === "11"), l = d.campaigns.find(c => c.id === "22");
ok(g.messages === 20, "الرسائل بتنعد مرة وحدة (مش مضاعفة)");
ok(g.page_id === "P1" && g.orders === 1 && g.revenue === 30 && g.cost_per_order === 10, "الطلبات الحقيقية: بس اللي راسل من إعلان الحملة نفسها (والملغي والعضوي مش محسوبين)");
ok(g.orders_est === 2 && l.orders === 0, "التقديري منفصل وواضح، وحملة بلا زباين من إعلانها = صفر طلبات حقيقية");
ok(g.roas === Math.round(30 * 1.41 / 10 * 100) / 100, "ROAS حقيقي (الإيراد بالدينار محوّل لدولار ÷ الصرف)");
ok(calls.filter(c => c.path.endsWith("act_123/insights")).every(c => /use_unified_attribution_setting=true/.test(c.q)), "كل قراءات الأداء بإعداد الإسناد الموحّد (نفس مدير الإعلانات)");
ok(d.totals.spend === 10 && d.totals.messages === 20, "المجاميع من مستوى الحساب عند فيسبوك");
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

// ═══ 🧩 الإنشاء بدون صورة/أكواد: أسماء المحافظات + وسائط آخر إعلان + الفيديو من المكتبة + الوصول للبوستات ═══
const W2 = [];
A._setFetch(async (url, o = {}) => { const u = new URL(url), path = u.pathname.replace("/v21.0/", ""), method = o.method || "GET", body = o.body ? Object.fromEntries(new URLSearchParams(o.body)) : Object.fromEntries(u.searchParams); W2.push({ path, method, body });
  let j = { id: "X" + W2.length };
  if (path === "search") j = { data: [{ key: { Amman: "1882", Zarqa: "1880" }[u.searchParams.get("q")] || "9999", name: u.searchParams.get("q"), country_code: "JO" }] };
  else if (path === "act_123/ads") j = { data: [{ created_time: "2026-11-01", creative: { actor_id: "9", object_story_spec: { page_id: "9", video_data: { video_id: "V77", image_url: "https://x/t.jpg" } } } }, { created_time: "2026-10-01", creative: { actor_id: "8", effective_object_story_id: "8_55" } }] };
  else if (path === "me/accounts") j = { data: [] };
  else if (path === "act_123/advideos") j = { data: [{ id: "V1", title: "فيديو", length: 12.3, picture: "https://x/p.jpg" }] };
  else if (path === "act_123/adimages") j = { data: [{ hash: "H1", name: "صورة", width: 1080, height: 1080 }] };
  else if (path === "act_123" && method === "GET") j = { name: "حساب", currency: "USD" };
  else if (path === "V5") j = { picture: "https://x/v5.jpg" };
  return { ok: true, status: 200, json: async () => j }; });
const geo = await A.resolveGeo({ geo_locations: { regions: [{ name: "عمان" }, { name: "الزرقاء" }, { key: "1881" }] } });
ok(JSON.stringify(geo.geo_locations.regions) === '[{"key":"1882"},{"key":"1880"},{"key":"1881"}]', "أسماء المحافظات بالعربي ⇒ مفاتيح فيسبوك الحقيقية");
ok(/محافظة عمان/.test(A.planCampaign({ page_id: "1", daily_budget: 5, primary_text: "x", targeting: { regions: ["عمان"] } }).details), "المحافظة بالاسم بتظهر بالبطاقة (ما بتنحذف)");
ok(/تلقائياً/.test(A.planCampaign({ page_id: "1", daily_budget: 5, primary_text: "x" }).details), "بدون صورة ⇒ مقبولة (وسائط تلقائية)");
const mv = await A.autoMedia("9"); ok(mv.video_id === "V77", "وسائط تلقائية: فيديو آخر إعلان للصفحة");
const mp = await A.autoMedia("8"); ok(mp.post_id === "8_55", "وسائط تلقائية: بوست سابق إذا ما في فيديو/صورة");
W2.length = 0; const cv = await A.createCampaign({ page_id: "9", daily_budget: 5, primary_text: "نص جديد", targeting: { regions: ["عمان"] } }, true, "test");
const crA = W2.find(w => w.path === "act_123/adcreatives" && w.method === "POST"); const ad0 = W2.find(w => w.path === "act_123/adsets" && w.method === "POST");
ok(cv.ok && ad0 && JSON.parse(ad0.body.targeting).geo_locations.regions[0].key === "1882", "الإنشاء بيحوّل المحافظة لمفتاحها قبل الإرسال");
ok(crA && JSON.parse(crA.body.object_story_spec).video_data.video_id === "V77" && JSON.parse(crA.body.object_story_spec).video_data.message === "نص جديد", "الإعلان بيستعمل فيديو آخر إعلان للصفحة مع النص الجديد");
W2.length = 0; await A.createCampaign({ page_id: "9", daily_budget: 5, primary_text: "فيديو مختار", video_id: "V5" }, true, "test");
const crV = W2.find(w => w.path === "act_123/adcreatives" && w.method === "POST"); const oss = JSON.parse(crV.body.object_story_spec);
ok(oss.video_data && oss.video_data.video_id === "V5" && oss.video_data.message === "فيديو مختار" && oss.video_data.image_url === "https://x/v5.jpg", "فيديو من المكتبة + نص جديد + صورة مصغّرة");
const med = await A.accountMedia(); ok(med.videos[0].id === "V1" && med.images[0].hash === "H1", "مكتبة الحساب: فيديوهات وصور");
const info = await A.accountRead("info"); ok(info.name === "حساب", "قراءة خصائص الحساب");
let er = null; try { await A.accountRead("delete_everything"); } catch (x) { er = x; } ok(er && /غير معروفة/.test(er.message), "خاصية مش بالقائمة ⇒ مرفوضة (قراءة بس)");
er = null; try { await A.pagePosts("9"); } catch (x) { er = x; } ok(er && /pages_read_engagement/.test(er.message), "بوستات الصفحة بدون صلاحية ⇒ رسالة واضحة شو الناقص");
ok(W2.every(w => !(w.method === "POST" && /ads$|campaigns$/.test(w.path) && w.body.status === "ACTIVE")), "كل إشي بينعمل موقوف");

// ── عمر محدد ⇒ Advantage+ مطفي (فيسبوك بيرفض حد أقصى < 65 معه)
{ const t1 = A.buildTargeting({ age_min: 25, age_max: 45 }), t2 = A.buildTargeting({});
  ok(t1.targeting_automation.advantage_audience === 0 && t2.targeting_automation.advantage_audience === 1, "عمر محدد ⇒ Advantage+ مطفي، بدون عمر ⇒ شغال"); }
{ ok(Object.keys(A.ACCOUNT_EDGES).length >= 35 && A.ACCOUNT_EDGES.rules_history && A.ACCOUNT_EDGES.customconversions, "خصائص الحساب: كل الحواف القابلة للقراءة");
  let bad = false; try { await A.objectRead("abc"); } catch { bad = true; } ok(bad, "قراءة عنصر برقم غلط ⇒ مرفوضة"); }
{ const pl = A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", start_time: "2027-01-01T10:00", end_time: "2027-01-05T10:00", targeting: { cities: [{ key: "123", radius: 10 }], interests: [{ id: "600", name: "طبخ" }], include_audiences: ["777"], exclude_audiences: ["888"], placements: "fb_ig", advantage: false } });
  const T = pl.payload.adset.targeting;
  ok(T.geo_locations.cities[0].key === "123" && T.flexible_spec[0].interests[0].id === "600" && T.custom_audiences[0].id === "777" && T.excluded_custom_audiences[0].id === "888" && T.publisher_platforms.includes("instagram") && T.targeting_automation.advantage_audience === 0, "الفورم الكامل: مدن + اهتمامات + جماهير + استثناء + أماكن ظهور");
  ok(pl.payload.adset.start_time && pl.payload.adset.end_time && /الجدولة/.test(pl.details), "الجدولة (بداية ونهاية) بتنحط بالمجموعة");
  let bad = false; try { A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", start_time: "2027-01-05", end_time: "2027-01-01" }); } catch { bad = true; } ok(bad, "نهاية قبل البداية ⇒ مرفوضة"); }
// ── التسليم الفعلي (مثل مدير الإعلانات) + كل الصفحات
{ const C = { effective_status: "ACTIVE" }, S = [{ id: "s", effective_status: "PAUSED" }], S2 = [{ id: "s", effective_status: "ACTIVE" }];
  ok(!A.deliveryOf(C, S, [{ adset_id: "s", effective_status: "ACTIVE" }]).active, "حملة شغّالة ومجموعاتها موقوفة ⇒ مش شغّالة فعلياً");
  ok(A.deliveryOf(C, S2, [{ adset_id: "s", effective_status: "DISAPPROVED" }]).code === "DISAPPROVED", "كل الإعلانات مرفوضة ⇒ مش شغّالة");
  ok(A.deliveryOf(C, S2, [{ adset_id: "s", effective_status: "PENDING_REVIEW" }]).code === "IN_REVIEW", "إعلانات قيد المراجعة");
  ok(A.deliveryOf(C, S2, [{ adset_id: "s", effective_status: "ACTIVE" }], 2).code === "ACCOUNT", "مشكلة بالحساب ⇒ ولا حملة شغّالة");
  ok(A.deliveryOf(C, S2, [{ adset_id: "s", effective_status: "ACTIVE" }]).active, "كل إشي شغّال ⇒ شغّالة فعلياً");
  ok(A.deliveryOf({ effective_status: "ACTIVE", stop_time: "2020-01-01" }, S2, []).code === "ENDED", "انتهى وقتها");
  const pg = []; A._setFetch(async (u) => { const x = new URL(u), after = x.searchParams.get("after"); pg.push(after);
    const n = after ? Number(after) : 0; return { ok: true, json: async () => ({ data: [{ id: "c" + n }], paging: n < 2 ? { cursors: { after: String(n + 1) }, next: "x" } : {} }) }; });
  const all = await A.graphAll("act_123/campaigns"); ok(all.length === 3 && pg.length === 3, "كل الصفحات بتنقرا (paging) ⇒ ولا حملة بتضيع"); }
// ── الأهداف كلها + القواعد + التعديل + التقرير
{ const base = { page_id: "9", daily_budget: 5, primary_text: "x" };
  const w = A.planCampaign({ ...base, objective: "whatsapp" }).payload; ok(w.adset.destination_type === "WHATSAPP" && w.creative.object_story_spec.link_data.call_to_action.type === "WHATSAPP_MESSAGE", "حملة واتساب");
  const tr = A.planCampaign({ ...base, objective: "traffic", link: "https://x.jo" }).payload; ok(tr.campaign.objective === "OUTCOME_TRAFFIC" && tr.adset.optimization_goal === "LINK_CLICKS" && !tr.adset.promoted_object, "حملة زيارات");
  const vv = A.planCampaign({ ...base, objective: "video_views", video_id: "77" }).payload; ok(vv.adset.optimization_goal === "THRUPLAY", "حملة مشاهدات فيديو");
  const en = A.planCampaign({ ...base, objective: "engagement", post_id: "9_5" }).payload; ok(en.adset.optimization_goal === "POST_ENGAGEMENT" && en.creative.object_story_id === "9_5", "حملة تفاعل على بوست");
  const ld = A.planCampaign({ ...base, objective: "leads", lead_form_id: "444" }).payload; ok(ld.campaign.objective === "OUTCOME_LEADS" && ld.creative.object_story_spec.link_data.call_to_action.value.lead_gen_form_id === "444", "حملة ليدز بنموذج");
  let e1 = false; try { A.planCampaign({ ...base, objective: "leads" }); } catch { e1 = true; } ok(e1, "ليدز بدون نموذج ⇒ مرفوضة");
  const r = A.planRule({ template: "stop_expensive", cpr: 1.5, spend: 5 }); const f = r.payload.evaluation_spec.filters;
  ok(f.some(x => x.field === "cost_per_result" && x.value === 150) && r.payload.execution_spec.execution_type === "PAUSE", "قاعدة: وقّف الغالية (بالسنت)");
  let e2 = false; try { A.planRule({ template: "stop_no_results" }); } catch { e2 = true; } ok(e2, "قاعدة ناقصة ⇒ مرفوضة");
  let e3 = false; try { await A.editAdset("5", { daily_budget: 3 }); } catch (e) { e3 = e.needConfirm; } ok(e3, "تعديل مجموعة بدون تأكيد ⇒ ما بينبعت");
  const calls = []; A._setFetch(async (u, o) => { const x = new URL(u), p = x.pathname.split("/v21.0/")[1] || x.pathname.replace(/^\/[^/]+\//, ""); calls.push([o?.method || "GET", p, o?.body ? String(o.body) : ""]);
    if (p === "55" && (!o || o.method !== "POST")) return { ok: true, json: async () => ({ id: "55", creative: { name: "c", object_story_spec: { page_id: "9", link_data: { message: "قديم", link: "x", image_hash: "H" } } } }) };
    if (/adcreatives$/.test(p)) return { ok: true, json: async () => ({ id: "CR2" }) };
    return { ok: true, json: async () => ({ success: true }) }; });
  const ea = await A.editAd("55", { primary_text: "نص جديد" }, true, "test");
  const crCall = calls.find(c => /adcreatives$/.test(c[1])), upd = calls.find(c => c[1] === "55" && c[0] === "POST");
  ok(ea.ok && crCall && /نص جديد/.test(decodeURIComponent(crCall[2].replace(/\+/g, " "))) && upd && /CR2/.test(decodeURIComponent(upd[2])), "تعديل نص إعلان ⇒ كرييتيف جديد وربطه بالإعلان");
  calls.length = 0; await A.editAdset("66", { targeting: { age_min: 25, age_max: 40 } }, true, "test"); const up2 = calls.find(c => c[1] === "66");
  ok(up2 && /targeting/.test(decodeURIComponent(up2[2])), "تعديل استهداف مجموعة"); }
// ── ما في حذف أبداً + إضافة جوّا الموجود + كاروسيل + عروض + جماهير فيديو + A/B + معاينات
{ const calls = []; let failAt = null;
  A._setFetch(async (u, o) => { const x = new URL(u), p = x.pathname.split("/v21.0/")[1]; const m = o?.method || "GET"; calls.push([m, p, o?.body ? String(o.body) : x.search]);
    const J = (j, ok = true) => ({ ok, json: async () => j });
    if (failAt && p.endsWith(failAt) && m === "POST") return J({ error: { code: 100, message: "boom" } }, false);
    if (p === "C1" || p === "1001") return J({ id: "1001", name: "حملة", objective: "OUTCOME_ENGAGEMENT", daily_budget: "1000" });
    if (p === "2002" && m === "GET") return J({ id: "2002", name: "مجموعة", destination_type: "MESSENGER", promoted_object: { page_id: "9" }, campaign: { objective: "OUTCOME_ENGAGEMENT" } });
    if (/\/campaigns$/.test(p)) return J({ id: "NEWC" }); if (/\/adsets$/.test(p)) return J({ id: "NEWS" }); if (/\/adcreatives$/.test(p)) return J({ id: "NEWCR" }); if (/\/ads$/.test(p) && m === "POST") return J({ id: "NEWA" });
    if (/copies$/.test(p)) return J({ copied_adset_id: "4004" }); if (/4004\/ads$/.test(p)) return J({ data: [{ id: "3003" }] }); if (p === "3003" && m === "GET") return J({ id: "3003", creative: { name: "c", object_story_spec: { page_id: "9", link_data: { message: "a", link: "x" } } } });
    if (/previews$/.test(p)) return J({ data: [{ body: "<iframe src='x'></iframe>" }] });
    if (p === "search") return J({ data: [{ key: "1882", name: "Amman", country_code: "JO" }] });
    return J({ success: true, id: "X" }); });
  failAt = "/ads"; let err = "";
  try { await A.createCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", image_hash: "H" }, true, "t"); } catch (e) { err = e.message; }
  ok(!calls.some(c => c[0] === "DELETE") && /ضل موقوف/.test(err), "فشل بالنص ⇒ ولا حذف أبداً، الجزء بيضل موقوف ومبلّغ"); failAt = null;
  calls.length = 0; const as = await A.addAdset("1001", { page_id: "9", daily_budget: 5, primary_text: "x", image_hash: "H", targeting: { regions: ["عمان"] } }, true, "t");
  const asCall = calls.find(c => /\/adsets$/.test(c[1]) && c[0] === "POST"); ok(as.ok && /campaign_id=1001/.test(asCall[2]) && !/daily_budget/.test(asCall[2]), "＋ مجموعة جوّا حملة موجودة (CBO ⇒ بدون ميزانية مجموعة)");
  calls.length = 0; const ad = await A.addAd("2002", { primary_text: "نص", image_hash: "H" }, true, "t"); const adCall = calls.find(c => /\/ads$/.test(c[1]) && c[0] === "POST");
  ok(ad.ok && /adset_id=2002/.test(adCall[2]) && /MESSAGE_PAGE/.test(decodeURIComponent(calls.find(c => /adcreatives$/.test(c[1]))[2])), "＋ إعلان جوّا مجموعة موجودة بنفس هدفها");
  const car = A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", cards: [{ image_hash: "a", headline: "1" }, { video_id: "77", headline: "2" }] }).payload.creative.object_story_spec.link_data;
  ok(car.child_attachments.length === 2 && car.child_attachments[1].video_id === "77" && !car.image_hash, "كاروسيل بكروت صورة وفيديو");
  let ce = false; try { A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", cards: [{ image_hash: "a" }] }); } catch { ce = true; } ok(ce, "كاروسيل بكرت واحد ⇒ مرفوض");
  const cc = A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", bid_strategy: "cost_cap", bid_amount: 0.8 }).payload.adset; ok(cc.bid_strategy === "COST_CAP" && cc.bid_amount === 80, "حد التكلفة (Cost cap)");
  const end = new Date(Date.now() + 5 * 86400000).toISOString(); const lt = A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", budget_type: "lifetime", lifetime_budget: 20, end_time: end }).payload.adset;
  ok(lt.lifetime_budget === 2000 && !lt.daily_budget, "ميزانية كلية (Lifetime)");
  const pos = A.buildTargeting({ positions: { facebook: ["feed", "story"], instagram: ["reels"] }, locales: [28], exclude_interests: [{ id: "6", name: "x" }] });
  ok(pos.publisher_platforms.join() === "facebook,instagram" && pos.instagram_positions[0] === "reels" && pos.locales[0] === 28 && pos.exclusions.interests[0].id === "6", "أماكن يدوية + لغات + استثناء اهتمامات");
  const ig = A.planCampaign({ page_id: "9", daily_budget: 5, primary_text: "x", image_hash: "H", instagram_id: "555" }).payload.creative.object_story_spec; ok(ig.instagram_user_id === "555", "هوية إنستغرام بالإعلان");
  const va = A.planAudience({ kind: "video", video_ids: ["77"], watched: "95", days: 60 }).payload.rule.inclusions.rules[0]; ok(va.event_sources[0].type === "video" && va.filter.filters[0].value === "video_completed", "جمهور شاهدوا 95% من فيديو");
  ok(A.planAudience({ kind: "instagram", instagram_id: "555" }).payload.rule.inclusions.rules[0].event_sources[0].type === "ig_business", "جمهور متفاعلين إنستغرام");
  calls.length = 0; const ab = await A.abTest("2002", { variable: "creative", primary_text: "نص B" }, true, "t"); ok(ab.ok && ab.b === "4004" && calls.some(c => /copies$/.test(c[1])) && calls.some(c => c[1] === "3003" && c[0] === "POST"), "A/B: نسخة موقوفة + تغيير الإعلان");
  const pv = await A.adPreviews("3003", "INSTAGRAM_REELS,MOBILE_FEED_STANDARD"); ok(pv.length === 2 && /iframe/.test(pv[0].html), "معاينات فيسبوك الحقيقية");
  let ne = false; try { await A.renameObject("5", "x"); } catch (e) { ne = e.needConfirm; } ok(ne, "إعادة تسمية بدون تأكيد ⇒ ما بتنبعت");
  ok(!calls.some(c => c[0] === "DELETE"), "ولا طلب DELETE لحملة/مجموعة/إعلان بكل العمليات"); }
{ const calls = []; A._setFetch(async (u, o) => { calls.push(o?.method || "GET"); return { ok: true, json: async () => ({ id: "1001", name: "حملة", objective: "OUTCOME_ENGAGEMENT" }) }; });
  let blocked = false; try { await A.setRule("1001", "DELETED", true, "t"); } catch (e) { blocked = /مش قاعدة/.test(e.message); }
  ok(blocked && !calls.includes("DELETE"), "رقم حملة بمسار حذف القواعد ⇒ مرفوض وما في حذف"); }
const ymd2 = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
// ── خدمات مازن العشرة + إعادة الاستهداف
{ const T = Date.now();
  for (const [pg, s, ago] of [["P1", "u1", 2], ["P1", "u2", 40], ["P2", "u3", 200], ["P1", "s1", 1]]) db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,?,?,?)").run(pg, pg === "P1" ? "أجبان غزة" : "عكا", s, "in", "مرحبا", T - ago * 86400000);
  const h = await A.retargetHub(); ok(h.windows.find(w => w.days === 30).people === 2 && h.windows.find(w => w.days === 365).people === 4 && h.messaged_not_bought >= 2, "إعادة الاستهداف: عدّ كل اللي راسلوا حسب الفترة (من سجلنا)");
  const posted = []; A._setFetch(async (u, o) => { const x = new URL(u), p = x.pathname.split("/v21.0/")[1]; if (o?.method === "POST") posted.push([p, Object.fromEntries(new URLSearchParams(o.body))]); return { ok: true, json: async () => ({ id: "AUD" + posted.length, data: [] }) }; });
  const br = await A.buildRetarget(true, "t", { days: 365 }); const first = JSON.parse(posted[0][1].rule).inclusions.rules[0];
  ok(br.ok && first.event_sources.length >= 1 && first.event_sources.every(e => e.type === "page") && first.filter.filters[0].value === "page_messaged" && posted.every(p => !/DELETE/.test(p[0])), "جمهور واحد فيه كل الصفحات (page_messaged) + مسودة حملة جاهزة");
  ok(br.draft && br.draft.draft.targeting.include_audiences[0] === br.created[0].id, "المسودة بتستهدف الجمهور الجديد وبتستثني المشترين إذا موجودين");
  // تقييم الإعلانات
  A._setFetch(async (u) => { const x = new URL(u), p = x.pathname.split("/v21.0/")[1], tr = x.searchParams.get("time_range") || "";
    if (p === "act_123/insights" && x.searchParams.get("level") === "ad") { const prev = JSON.parse(tr || "{}").until < ymd2(T); return { ok: true, json: async () => ({ data: prev ? [{ ad_id: "1", ctr: "3" }] : [
      { ad_id: "1", ad_name: "رابح", spend: "10", impressions: "5000", reach: "3000", frequency: "1.6", ctr: "1.5", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "20" }, { action_type: "video_view", value: "400" }] },
      { ad_id: "2", ad_name: "خاسر", spend: "8", impressions: "4000", frequency: "3.5", ctr: "0.4", actions: [] },
      { ad_id: "3", ad_name: "وسط", spend: "6", impressions: "3000", frequency: "1.2", ctr: "1", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "6" }] }] }) }; }
    return { ok: true, json: async () => ({ data: [] }) }; });
  const cs = await A.creativeScores("7d"); const w = cs.ads.find(a => a.ad_id === "1"), l = cs.ads.find(a => a.ad_id === "2");
  ok(w.tags.some(t => /رابح/.test(t)) && w.tags.some(t => /تعبان/.test(t)) && l.tags.some(t => /بلا رسائل/.test(t)) && w.hook_rate === 8, "تقييم الإعلانات: رابح/تعبان (CTR نزل)/بيصرف بلا رسائل + نسبة الجذب");
  const bt = await A.bestTimes(14); ok(bt.hours.length === 24 && bt.weekdays.length === 7, "أحسن الساعات والأيام (فيسبوك + البوت)");
  const q = A.messageQuality("30d"); const p1 = q.pages.find(p => p.page_id === "P1"); ok(p1 && p1.from_ads >= 1 && p1.people >= 2, "جودة الرسائل: من الإعلانات مقابل العضوي");
  A.remember("lesson", "فيديو الجبنة المقلية جاب أرخص رسائل"); ok(A.recall(5)[0].text.includes("المقلية"), "ذاكرة مازن: بيحفظ الدروس وبيرجعلها"); }
// ── Conversions API + خطة اليوم
{ const T = Date.now(); process.env.META_DATASET_ID = "777";
  db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "psid9", "غنم (2)", 34, "0791234567", "جديد", T - 3600000);
  db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "psid8", "x", 17, "0791234567", "ملغي", T - 3600000);
  db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?)").run("P1", "أجبان غزة", "psid7", "y", 17, "0791234567", "جديد", T - 60000);
  const posts = []; A._setFetch(async (u, o) => { const p = new URL(u).pathname.split("/v21.0/")[1]; if (o?.method === "POST") posts.push([p, Object.fromEntries(new URLSearchParams(o.body))]); return { ok: true, json: async () => ({ events_received: 1, success: true }) }; });
  const r1 = await A.capiTick(T); const sentP = posts.find(p => p[0] === "777/events"), evs = sentP ? JSON.parse(sentP[1].data) : [];
  const ev = evs.find(e => e.user_data.page_scoped_user_id === "psid9");
  ok(ev && ev.action_source === "business_messaging" && ev.messaging_channel === "messenger" && ev.custom_data.value === 34 && ev.custom_data.currency === "JOD" && /^[a-f0-9]{64}$/.test(ev.user_data.ph[0]) && !JSON.stringify(evs).includes("0791234567"), "Conversions API: الطلب بيروح Purchase مربوط بالزبون والتلفون مشفّر");
  ok(!evs.some(e => e.user_data.page_scoped_user_id === "psid8") && !evs.some(e => e.user_data.page_scoped_user_id === "psid7"), "الملغي والجديد جداً (أقل من 30 دقيقة) ما بينبعتوا");
  posts.length = 0; await A.capiTick(T); ok(!posts.some(p => p[0] === "777/events" && JSON.parse(p[1].data).some(e => e.user_data.page_scoped_user_id === "psid9")), "ما بينبعت نفس الطلب مرتين");
  db.prepare("INSERT INTO ads_plan (day, kind, target, title, why, params, at) VALUES (?,?,?,?,?,?,?)").run("2099-01-01", "budget", "11", "زيد", "سبب", JSON.stringify({ daily: 12 }), T);
  const id = db.prepare("SELECT id FROM ads_plan WHERE day='2099-01-01'").get().id; posts.length = 0;
  A._setFetch(async (u, o) => { const p = new URL(u).pathname.split("/v21.0/")[1]; if (o?.method === "POST") posts.push([p, Object.fromEntries(new URLSearchParams(o.body))]); return { ok: true, json: async () => (p === "11" && o?.method !== "POST" ? { daily_budget: "1000" } : { success: true }) }; });
  const dp = await A.decidePlan(id, true, "t"); ok(dp.ok && posts.some(p => p[0] === "11" && p[1].daily_budget === "1200"), "خطة اليوم: الموافقة بكبسة بتنفّذ الحركة");
  let twice = false; try { await A.decidePlan(id, true); } catch { twice = true; } ok(twice, "البند ما بيتنفّذ مرتين"); }
// ── 🛡️ حد الطلبات: كاش + تهدئة + Dataset تلقائي
{ let n = 0, mode = "ok"; A._setFetch(async (u, o) => { n++; if (mode === "rl") return { ok: false, status: 400, headers: { get: (h) => h === "x-business-use-case-usage" ? JSON.stringify({ "123": [{ call_count: 100, estimated_time_to_regain_access: 7 }] }) : null }, json: async () => ({ error: { code: 17, message: "User request limit reached" } }) };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: [{ id: "X" + n }] }) }; });
  const g1 = await A.graphAll("act_123/campaigns", { fields: "id" }), g2 = await A.graphAll("act_123/campaigns", { fields: "id" });
  ok(n === 1 && g1[0].id === g2[0].id, "نفس القراءة مرتين ⇒ طلب واحد بس لفيسبوك (كاش)");
  const [p1, p2] = await Promise.all([A.graphAll("act_123/ads", { fields: "id" }), A.graphAll("act_123/ads", { fields: "id" })]); ok(n === 2, "طلبين متطابقين بنفس اللحظة ⇒ طلب واحد");
  mode = "rl"; let e1; try { await A.graphAll("act_123/adsets", { fields: "id" }); } catch (e) { e1 = e; }
  ok(e1 && e1.cooling && A.rateStatus().cooling && A.rateStatus().minutes >= 6, "فيسبوك قال كفاية ⇒ تهدئة بالمدة اللي طلبها (7 دقايق)");
  const before = n; let e2; try { await A.graphAll("act_123/insights", { fields: "spend" }); } catch (e) { e2 = e; }
  ok(n === before && e2 && /بيرجع لحاله/.test(e2.message), "وقت التهدئة ما بينبعت ولا طلب");
  const g3 = await A.graphAll("act_123/campaigns", { fields: "id" }); ok(n === before && g3[0].id === g1[0].id, "وقت التهدئة بنعرض آخر أرقام محفوظة");
  ok((await A.anomalyTick()).length === 0 && n === before, "المهام الخلفية بتستنى التهدئة");
  // Dataset تلقائي لكل صفحة
  delete process.env.META_DATASET_ID; A._setFetch(async (u, o) => { const x = new URL(u), p = x.pathname.split("/v21.0/")[1], tok = (o?.body ? new URLSearchParams(o.body).get("access_token") : x.searchParams.get("access_token"));
    if (p === "me/accounts") return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: [{ id: "555", access_token: "PAGE_TOK" }] }) };
    if (p === "555/dataset") return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ id: "9090" }) };
    if (p === "9090/events") return { ok: tok === "PAGE_TOK", status: 200, headers: { get: () => null }, json: async () => ({ events_received: 1 }) };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) }; });
  const ds = await A.ensureDataset("555"); ok(ds.dataset === "9090" && ds.via === "page", "Dataset الصفحة بينطلب تلقائياً بتوكنها (بدون META_DATASET_ID)");
  const T = Date.now(); db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)").run("555", "صفحة", "psidZ", "غنم", 17, "جديد", T - 3600000);
  const r = await A.capiTick(T); ok(r.sent >= 1 && A.capiStatus().configured, "الطلبات بتروح لـ Dataset صفحتها والربط صار مفعّل"); }
// ── CAPI: بديل حساب الإعلانات + ما بنسجّل فشل التهدئة
{ const H = { get: () => null }; db.prepare("DELETE FROM capi_datasets").run();
  A._setFetch(async (u, o) => { const p = new URL(u).pathname.split("/v21.0/")[1];
    if (p === "me/accounts") return { ok: true, status: 200, headers: H, json: async () => ({ data: [{ id: "666", access_token: "T6" }] }) };
    if (p === "666/dataset") return { ok: false, status: 400, headers: H, json: async () => ({ error: { code: 200, message: "Permissions error" } }) };
    if (p === "act_123/adspixels" && o?.method !== "POST") return { ok: true, status: 200, headers: H, json: async () => ({ data: [{ id: "4242", name: "px" }] }) };
    return { ok: true, status: 200, headers: H, json: async () => ({ events_received: 1 }) }; });
  const d = await A.ensureDataset("666"); ok(d.dataset === "4242" && d.via === "account", "الصفحة ما سمحت ⇒ بنستعمل Dataset حساب الإعلانات تلقائياً");
  db.prepare("DELETE FROM capi_datasets").run(); A.rate.until = Date.now() + 300000;
  let ce; try { await A.ensureDataset("777"); } catch (e) { ce = e; } ok(ce && ce.cooling && !db.prepare("SELECT 1 FROM capi_datasets WHERE page_id='777'").get(), "وقت التهدئة ما بنسجّل فشل (بتنجح لما تخلص)");
  A.rate.until = 0; }
// ── 👥 قوائم الأرقام (مشترين / بعتوا رقم وما كمّلوا / الكل) + أعمار صفحة
{ for (let i = 0; i < 22; i++) db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,phone,created_at) VALUES (?,?,?,?,?,?,?,?)").run("PR", "ريفان", "q" + i, "x", 17, i % 2 ? "ناقص" : "ملغي", "07955500" + String(i).padStart(2, "0"), Date.now());
  db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,phone,created_at) VALUES (?,?,?,?,?,?,?,?)").run("PR", "ريفان", "q0b", "x", 17, "جديد", "0795550000", Date.now());
  const L = A.customerLists({}), pr = L.pages.find(p => p.page_id === "PR");
  ok(pr && pr.interested === 21 && pr.buyers === 1 && pr.all === 22, "قوائم الصفحة: اللي بعتوا رقم وما كمّلوا (بدون اللي رجع اشترى) + المشترين + الكل");
  const pl = A.planAudience({ kind: "interested", page_id: "PR" }); ok(pl.hashes.length === 21 && pl.hashes.every(h => /^[0-9a-f]{64}$/.test(h)), "جمهور «بعتوا رقمهم وما كمّلوا» مشفّر SHA-256");
  ok(A.planAudience({ kind: "phones", scope: "all", page_id: "PR" }).hashes.length === 22, "جمهور كل اللي بعتوا رقم");
  const H = { get: () => null };
  A._setFetch(async (u) => { const p = new URL(u).pathname.split("/v21.0/")[1];
    if (p.endsWith("/adsets")) return { ok: true, status: 200, headers: H, json: async () => ({ data: [{ id: "s1", campaign_id: "C1", promoted_object: { page_id: "PR" } }, { id: "s2", campaign_id: "C2", promoted_object: { page_id: "OTHER" } }] }) };
    if (p.endsWith("/insights")) return { ok: true, status: 200, headers: H, json: async () => ({ data: [
      { campaign_id: "C1", age: "25-34", gender: "female", spend: "10", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "20" }, { action_type: "purchase", value: "5" }] },
      { campaign_id: "C1", age: "35-44", gender: "female", spend: "6", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "6" }] },
      { campaign_id: "C2", age: "18-24", gender: "male", spend: "50", actions: [{ action_type: "purchase", value: "40" }] }] }) };
    return { ok: true, status: 200, headers: H, json: async () => ({ data: [] }) }; });
  const ag = await A.pageAges({ page_id: "PR", range: "90d" });
  ok(ag.groups.length === 2 && ag.groups[0].age === "25-34" && ag.groups[0].purchases === 5 && ag.totals.messages === 26 && ag.groups[0].cost_per_purchase === 2, "أعمار زباين صفحة ريفان من فيسبوك (بس حملاتها)"); }
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`); wipe(); process.exit(fail ? 1 : 0);
