// ═══════════════════════════════════════════════════════════
// 📣 إعلانات فيسبوك (Meta Marketing API): الحملات، الصرف، الرسائل، وتكلفة الطلب الحقيقية من طلبات البوت.
// 🔐 المفتاح ما بيتخزّن بالكود: META_ADS_TOKEN و META_AD_ACCOUNT_ID من إعدادات السيرفر (Render).
// 💸 ولا قرش بينصرف بدون المدير: التشغيل وتغيير الميزانية بدهم تأكيد صريح، والنسخ الجديدة بتنعمل موقوفة،
//    وفي سقف يومي (META_ADS_MAX_DAILY بالدولار، افتراضي 30).
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db, busEmit } from "../db/database.js";
import { ordersByAd } from "./ads-attrib.js";

export const slug = "ads";
export const title = "إعلانات فيسبوك";
export const icon = "📣";
export const router = Router();
router.use(express.json({ limit: "12mb" }));   // صور الإعلانات المرفوعة

const GV = "v21.0";
const TZ = 3 * 3600000, DAY = 864e5;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
export const cfg = () => {
  const acc = String(process.env.META_AD_ACCOUNT_ID || "").trim();
  return { token: String(process.env.META_ADS_TOKEN || "").trim(), account: acc ? (acc.startsWith("act_") ? acc : "act_" + acc) : "", maxDaily: Number(process.env.META_ADS_MAX_DAILY) || 30 };
};
let _fetch = (...a) => fetch(...a);
export const _setFetch = (f) => { _fetch = f; try { _resetRate(); _pageTok = { at: 0, map: {} }; _accDs = null; } catch {} };   // للاختبار

// ═══ 🛡️ حماية من حد الطلبات: كاش للقراءة + دمج الطلبات المتطابقة + تهدئة لما فيسبوك يطلب ═══
const RL_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);
const CACHE_TTL = Number(process.env.ADS_CACHE_SEC || 120) * 1000, _cache = new Map(), _inflight = new Map();
export const rate = { until: 0, usage: 0, lastHit: 0, stale: 0 };
export const _resetRate = () => { rate.until = 0; rate.usage = 0; _cache.clear(); _inflight.clear(); };
export const cooling = () => Date.now() < rate.until;
const coolMsg = () => `فيسبوك طالب نهدّي شوي (حد الطلبات) — بيرجع لحاله بعد ${Math.max(1, Math.ceil((rate.until - Date.now()) / 60000))} دقيقة. ما بنبعت ولا طلب لحد هداك الوقت.`;
function readUsage(r) {
  try { let mx = 0, wait = 0;
    for (const h of ["x-business-use-case-usage", "x-ad-account-usage", "x-app-usage"]) { const raw = r.headers?.get?.(h); if (!raw) continue; const j = JSON.parse(raw);
      const vals = h === "x-business-use-case-usage" ? Object.values(j).flat() : [j];
      for (const v of vals) { mx = Math.max(mx, Number(v.call_count || 0), Number(v.total_cputime || 0), Number(v.total_time || 0), Number(v.acc_id_util_pct || 0)); wait = Math.max(wait, Number(v.estimated_time_to_regain_access || 0), Number(v.reset_time_duration || 0) / 60); } }
    rate.usage = mx; return wait;
  } catch { return 0; }
}
async function graph(path, params = {}, method = "GET") {
  const { token } = cfg(); if (!token) throw Object.assign(new Error("الإعلانات مش مربوطة — حط META_ADS_TOKEN بإعدادات السيرفر"), { code: 503 });
  const key = method === "GET" ? path + "?" + JSON.stringify(params) : null;
  if (key) { const c = _cache.get(key);
    if (c && Date.now() - c.at < CACHE_TTL) return c.j;                       // نفس القراءة خلال دقيقتين ⇒ من الكاش
    if (cooling()) { if (c) { rate.stale = c.at; return c.j; } throw Object.assign(new Error(coolMsg()), { code: 429, cooling: true }); }
    if (_inflight.has(key)) return _inflight.get(key);                         // طلب مطابق شغّال ⇒ نستناه بدل ما نكرّر
  } else if (cooling()) throw Object.assign(new Error(coolMsg()), { code: 429, cooling: true });
  const run = (async () => {
    const u = new URL(`https://graph.facebook.com/${GV}/${path}`); const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) (method === "GET" ? u.searchParams : body).set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    (method === "GET" ? u.searchParams : body).set("access_token", token);
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 25000);
    try {
      const r = await _fetch(u.toString(), { method, body: method === "GET" ? undefined : body, signal: ctl.signal });
      const wait = readUsage(r);
      const j = await r.json().catch(() => ({}));
      if (r.status === 429 || (j.error && RL_CODES.has(Number(j.error.code)))) {
        rate.until = Date.now() + Math.max(5, Math.min(60, wait || 5)) * 60000; rate.lastHit = Date.now();
        const c = key && _cache.get(key); if (c) { rate.stale = c.at; return c.j; }
        throw Object.assign(new Error(coolMsg()), { code: 429, cooling: true, meta: j.error || null });
      }
      if (!r.ok || j.error) throw Object.assign(new Error(metaErrorAr(j.error, r.status)), { code: 502, meta: j.error || null });
      if (rate.usage >= 85) rate.until = Math.max(rate.until, Date.now() + 2 * 60000);   // قرّبنا من الحد ⇒ نهدّي قبل ما فيسبوك يوقفنا
      if (key) _cache.set(key, { at: Date.now(), j }); else _cache.clear();          // أي تعديل ⇒ نفضّي الكاش حتى الأرقام تتحدث
      if (_cache.size > 800) _cache.delete(_cache.keys().next().value);
      return j;
    } catch (e) {
      if (e && e.name === "AbortError") throw Object.assign(new Error("فيسبوك ما ردّ خلال 25 ثانية — جرّب كمان شوي"), { code: 504 });
      throw e;
    } finally { clearTimeout(tm); }
  })();
  if (key) { _inflight.set(key, run); run.finally(() => _inflight.delete(key)).catch(() => {}); }
  return run;
}
export const rateStatus = () => ({ cooling: cooling(), until: rate.until || null, minutes: cooling() ? Math.ceil((rate.until - Date.now()) / 60000) : 0, usage: rate.usage, stale_since: rate.stale || null, cache_sec: CACHE_TTL / 1000 });

/** كل الصفحات (paging.next) — عشان ولا حملة/مجموعة/إعلان يضيع */
async function graphAll(path, params = {}, cap = 5000) {
  let after = null, out = [];
  for (let i = 0; i < 60 && out.length < cap; i++) {
    const j = await graph(path, { limit: 200, ...params, ...(after ? { after } : {}) });
    out = out.concat(j.data || []); after = j.paging?.cursors?.after;
    if (!j.paging?.next || !after) break;
  }
  return out;
}
export { graphAll };

// 🗣️ أخطاء Meta بالعربي الواضح (بدون ما نكشف المفتاح)
export function metaErrorAr(err, status) {
  if (!err) return `خطأ من فيسبوك (${status})`;
  const c = Number(err.code), sub = Number(err.error_subcode), raw = err.error_user_msg || err.message || "";
  if (c === 190) return "مفتاح الإعلانات منتهي أو ملغي — جدّد META_ADS_TOKEN من إعدادات السيرفر";
  if ([4, 17, 32, 613, 80004].includes(c)) return "فيسبوك حدّد عدد الطلبات مؤقتاً (Rate limit) — استنى دقائق وجرّب، وما رح نكرّر الطلب لحالنا";
  if (c === 10 || c === 200 || c === 294) return "المفتاح ما إله صلاحية على هالعملية (ads_management / ads_read / صلاحية الصفحة) — " + raw;
  if (c === 2654 || sub === 1870034 || /terms/i.test(raw)) return "لازم توافق على شروط الجماهير المخصّصة (Custom Audience Terms) بمدير الأعمال أول — " + raw;
  if (c === 100) return "قيمة مش مقبولة عند فيسبوك: " + raw;
  return raw ? "فيسبوك رفض: " + raw : `خطأ من فيسبوك (${status})`;
}

const PRESET = { today: "today", yesterday: "yesterday", "7d": "last_7d", "14d": "last_14d", "30d": "last_30d", "90d": "last_90d", month: "this_month", max: "maximum" };
const rangeMs = (range, now = Date.now()) => { const d0 = Math.floor((now + TZ) / DAY) * DAY - TZ; if (range === "max") return [0, d0 + DAY]; if (range === "14d") return [d0 - 13 * DAY, d0 + DAY]; if (range === "90d") return [d0 - 89 * DAY, d0 + DAY]; if (range === "month") { const t = new Date(now + TZ); return [Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) - TZ, d0 + DAY]; } return range === "yesterday" ? [d0 - DAY, d0] : range === "7d" ? [d0 - 6 * DAY, d0 + DAY] : range === "30d" ? [d0 - 29 * DAY, d0 + DAY] : [d0, d0 + DAY]; };
const act = (actions, re) => (actions || []).filter(a => re.test(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);

export async function account() {
  const { account: A } = cfg(); if (!A) throw Object.assign(new Error("رقم الحساب الإعلاني ناقص (META_AD_ACCOUNT_ID)"), { code: 503 });
  const a = await graph(A, { fields: "name,account_status,currency,timezone_name,amount_spent,spend_cap,business{name}" });
  return { id: a.id, name: a.name, business: a.business?.name || "", status: a.account_status === 1 ? "شغّال" : "موقوف/مشكلة (" + a.account_status + ")", currency: a.currency };
}

// الحملات + أداؤها + ربطها بطلبات البوت الحقيقية (حسب الصفحة اللي الحملة بتروّج إلها)
export const JOD_USD = Number(process.env.JOD_USD) || 1.41;   // الدينار مربوط بالدولار (1 د = 1.41$) — لـ ROAS
const ACC_STATUS = { 1: "شغّال", 2: "موقوف (مشكلة)", 3: "عليه دفعة متأخرة", 7: "قيد المراجعة", 8: "بانتظار تسوية", 9: "فترة سماح", 100: "قيد الإغلاق", 101: "مغلق", 201: "شغّال", 202: "مغلق" };
const ST_AR = { ACTIVE: "شغّال", PAUSED: "موقوف", DELETED: "محذوف", ARCHIVED: "مؤرشف", IN_PROCESS: "قيد المعالجة", WITH_ISSUES: "فيه مشاكل", CAMPAIGN_PAUSED: "الحملة موقوفة", ADSET_PAUSED: "المجموعة موقوفة",
  PENDING_REVIEW: "قيد المراجعة", DISAPPROVED: "مرفوض", PREAPPROVED: "موافق مبدئياً", PENDING_BILLING_INFO: "ناقص معلومات الدفع", ACCOUNT_DISABLED: "الحساب موقوف" };
/** التسليم الفعلي مثل عمود Delivery بمدير الإعلانات: الحملة + مجموعاتها + إعلاناتها + الحساب */
export function deliveryOf(c, sets = [], ads = [], accountStatus = 1, now = Date.now()) {
  const eff = c.effective_status || c.status;
  if (![1, 201].includes(Number(accountStatus))) return { active: false, code: "ACCOUNT", label: "مشكلة بالحساب: " + (ACC_STATUS[accountStatus] || accountStatus) };
  if (eff !== "ACTIVE") return { active: false, code: eff, label: ST_AR[eff] || eff };
  if (c.stop_time && Date.parse(c.stop_time) < now) return { active: false, code: "ENDED", label: "انتهت" };
  if (!sets.length) return { active: false, code: "NO_ADSETS", label: "بدون مجموعات إعلانية" };
  const liveSets = sets.filter(s => (s.effective_status || s.status) === "ACTIVE" && !(s.end_time && Date.parse(s.end_time) < now));
  if (!liveSets.length) { const ended = sets.some(s => s.end_time && Date.parse(s.end_time) < now); return { active: false, code: ended ? "ENDED" : "ADSETS_OFF", label: ended ? "المجموعات انتهى وقتها" : "كل المجموعات موقوفة" }; }
  const notStarted = liveSets.every(s => s.start_time && Date.parse(s.start_time) > now);
  if (notStarted) return { active: false, code: "SCHEDULED", label: "مجدولة (لسا ما بلّشت)" };
  const liveIds = new Set(liveSets.map(s => s.id)), myAds = ads.filter(a => liveIds.has(a.adset_id));
  if (!myAds.length) return { active: false, code: "NO_ADS", label: "بدون إعلانات" };
  const st = myAds.map(a => a.effective_status);
  if (st.includes("ACTIVE")) { const bad = st.filter(x => x === "DISAPPROVED").length; return { active: true, code: "ACTIVE", label: "شغّالة فعلياً" + (bad ? ` (${bad} إعلان مرفوض)` : "") }; }
  if (st.includes("PENDING_REVIEW") || st.includes("IN_PROCESS")) return { active: false, code: "IN_REVIEW", label: "الإعلانات قيد المراجعة" };
  if (st.includes("WITH_ISSUES")) return { active: false, code: "WITH_ISSUES", label: "الإعلانات فيها مشاكل" };
  if (st.every(x => x === "DISAPPROVED")) return { active: false, code: "DISAPPROVED", label: "كل الإعلانات مرفوضة" };
  if (st.includes("PENDING_BILLING_INFO")) return { active: false, code: "BILLING", label: "ناقص معلومات الدفع" };
  return { active: false, code: "ADS_OFF", label: "كل الإعلانات موقوفة" };
}

export async function campaigns(range = "7d", o = {}) {
  const { account: A } = cfg(); const preset = PRESET[range] || "last_7d";
  const statusFilter = o.all ? {} : { filtering: [{ field: "effective_status", operator: "IN", value: ["ACTIVE", "PAUSED", "IN_PROCESS", "WITH_ISSUES", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO"] }] };
  const tr = o.since && o.until ? { time_range: { since: String(o.since), until: String(o.until) } } : { date_preset: preset };
  const [acc, list, ins, sets, ads, accIns] = await Promise.all([
    graph(A, { fields: "account_status,disable_reason,currency" }).catch(() => ({ account_status: 1 })),
    graphAll(`${A}/campaigns`, { fields: "id,name,status,configured_status,effective_status,objective,daily_budget,lifetime_budget,budget_remaining,bid_strategy,start_time,stop_time,created_time,issues_info", ...statusFilter }),
    graphAll(`${A}/insights`, { level: "campaign", fields: "campaign_id,campaign_name,spend,impressions,reach,frequency,clicks,inline_link_clicks,ctr,cpm,cpc,actions,cost_per_action_type,inline_post_engagement,video_thruplay_watched_actions,video_p50_watched_actions,video_p95_watched_actions", use_unified_attribution_setting: true,
      ...(o.since && o.until ? { time_range: { since: String(o.since), until: String(o.until) } } : { date_preset: preset }) }),
    graphAll(`${A}/adsets`, { fields: "id,campaign_id,name,status,effective_status,daily_budget,lifetime_budget,promoted_object,destination_type,optimization_goal,start_time,end_time", ...statusFilter }),
    graphAll(`${A}/ads`, { fields: "id,adset_id,campaign_id,effective_status", ...statusFilter }),
    graph(`${A}/insights`, { level: "account", fields: "spend,impressions,reach,frequency,clicks,inline_link_clicks,ctr,cpm,cpc,actions", use_unified_attribution_setting: true, ...tr }).catch(() => ({ data: [] }))
  ]);
  // حملات صرفت بالفترة بس مش بالقائمة (مؤرشفة/محذوفة من مدير الإعلانات) ⇒ بنضيفها حتى المجموع يطابق
  const known = new Set(list.map(c => c.id));
  for (const i of ins) if (!known.has(i.campaign_id) && Number(i.spend) > 0) list.push({ id: i.campaign_id, name: (i.campaign_name || i.campaign_id) + " (مؤرشفة)", effective_status: "ARCHIVED", status: "ARCHIVED" });
  const accStatus = Number(acc.account_status || 1);
  const insBy = new Map(ins.map(i => [i.campaign_id, i]));
  const setsBy = new Map(), adsBy = new Map();
  for (const s of sets) (setsBy.get(s.campaign_id) || setsBy.set(s.campaign_id, []).get(s.campaign_id)).push(s);
  for (const a of ads) (adsBy.get(a.campaign_id) || adsBy.set(a.campaign_id, []).get(a.campaign_id)).push(a);
  const [f, t] = o.since && o.until ? [Date.parse(o.since) - 3 * 3600000, Date.parse(o.until) - 3 * 3600000 + 86400000] : rangeMs(range);
  // 🎯 طلبات حقيقية من الإعلان نفسه (الزبون راسل من الإعلان وطلب خلال 7 أيام)
  const adCamp = new Map(ads.map(a => [String(a.id), String(a.campaign_id)])), realBy = new Map();
  try { for (const [ad, v] of ordersByAd(f, t)) { const c = adCamp.get(ad);   // من قائمة الإعلانات — بدون طلب إضافي لكل إعلان
    if (!c) continue; const x = realBy.get(c) || { orders: 0, revenue: 0 }; x.orders += v.orders; x.revenue += v.revenue; realBy.set(c, x); } } catch (e) { console.error("ordersByAd:", e && e.message); }
  const ordersBy = new Map(db.prepare(`SELECT page_id, page_name, COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE created_at >= ? AND created_at < ? AND status <> 'ملغي' GROUP BY page_id`).all(f, t).map(r => [String(r.page_id), r]));
  const rows = list.map(c => {
    const i = insBy.get(c.id) || {}, cs = setsBy.get(c.id) || [], ca = adsBy.get(c.id) || [], spend = r2(i.spend);
    const page = (cs.find(s => s.promoted_object?.page_id)?.promoted_object.page_id) || null;
    const msgs = act(i.actions, /^onsite_conversion\.messaging_conversation_started_7d$/);   // نوع واحد بس (كانوا نوعين ⇒ عدّ مضاعف)
    const setDaily = cs.filter(s => s.status !== "DELETED" && s.daily_budget).reduce((x, s) => x + Number(s.daily_budget), 0);
    const budget = c.daily_budget ? Number(c.daily_budget) / 100 : setDaily ? setDaily / 100 : null;
    const life = c.lifetime_budget && +c.lifetime_budget ? +c.lifetime_budget / 100 : null;
    const dv = deliveryOf(c, cs, ca, accStatus);
    return { id: c.id, name: c.name, status: dv.label, delivery: dv.code, configured: ST_AR[c.configured_status || c.status] || c.status, active: dv.active, objective: c.objective,
      daily_budget: budget, lifetime_budget: life, budget_level: c.daily_budget || life ? "campaign" : "adset", bid_strategy: c.bid_strategy || null,
      start: c.start_time || null, stop: c.stop_time || null, created: c.created_time, adsets: cs.length, ads: ca.length, ads_active: ca.filter(a => a.effective_status === "ACTIVE").length,
      issues: (c.issues_info || []).map(x => x.error_summary || x.error_message).filter(Boolean),
      page_id: page ? String(page) : null, spend, impressions: Number(i.impressions || 0), reach: Number(i.reach || 0), frequency: r2(i.frequency), clicks: Number(i.clicks || 0), link_clicks: Number(i.inline_link_clicks || 0),
      ctr: r2(i.ctr), cpm: r2(i.cpm), cpc: r2(i.cpc), messages: msgs, cost_per_message: msgs ? r2(spend / msgs) : null,
      ...(() => { const v3 = act(i.actions, /^video_view$/), tp = (i.video_thruplay_watched_actions || []).reduce((x, a) => x + Number(a.value || 0), 0), leads = act(i.actions, /^(lead|onsite_conversion\.lead_grouped|leadgen_grouped)$/);
        return { engagement: Number(i.inline_post_engagement || 0), video_3s: v3, thruplay: tp, hook_rate: +i.impressions ? r2(v3 / i.impressions * 100) : 0, video_50: (i.video_p50_watched_actions || []).reduce((x, a) => x + Number(a.value || 0), 0), video_95: (i.video_p95_watched_actions || []).reduce((x, a) => x + Number(a.value || 0), 0),
          leads, cost_per_lead: leads ? r2(spend / leads) : null }; })() };
  });
  // توزيع طلبات كل صفحة على حملاتها حسب الصرف ⇒ تكلفة الطلب
  const spendByPage = new Map(); for (const r of rows) if (r.page_id) spendByPage.set(r.page_id, (spendByPage.get(r.page_id) || 0) + r.spend);
  for (const r of rows) { const o2 = r.page_id && ordersBy.get(r.page_id), ps = spendByPage.get(r.page_id) || 0;
    r.page_name = o2?.page_name || null;
    r.orders_est = o2 && ps > 0 ? r2(o2.c * r.spend / ps) : 0; r.revenue_est = o2 && ps > 0 ? r2(o2.s * r.spend / ps) : 0;   // تقديري (طلبات الصفحة موزّعة حسب الصرف)
    const rr = realBy.get(r.id) || { orders: 0, revenue: 0 };
    r.orders = rr.orders; r.revenue = r2(rr.revenue); r.cost_per_order = r.orders > 0 ? r2(r.spend / r.orders) : null;   // حقيقي من الإعلان نفسه
    r.roas = r.spend > 0 ? r2(r.revenue * JOD_USD / r.spend) : null; r.conv = r.messages ? r2(r.orders / r.messages * 100) : null; }
  rows.sort((a, b) => (b.active - a.active) || b.spend - a.spend);
  const ai = (accIns.data || [])[0] || {}, aSpend = r2(ai.spend), aMsgs = act(ai.actions, /^onsite_conversion\.messaging_conversation_started_7d$/);
  const tot = rows.reduce((s, r) => ({ spend: s.spend + r.spend, messages: s.messages + r.messages, orders: s.orders + r.orders, revenue: s.revenue + r.revenue, impressions: s.impressions + r.impressions, reach: s.reach + r.reach }), { spend: 0, messages: 0, orders: 0, revenue: 0, impressions: 0, reach: 0 });
  return { range, account_status: ACC_STATUS[accStatus] || String(accStatus), counts: { total: rows.length, delivering: rows.filter(r => r.active).length }, campaigns: rows,
    // المجاميع من مستوى الحساب عند فيسبوك (نفس رقم مدير الإعلانات بالضبط) — الوصول ما بينجمع بين الحملات
    totals: { spend: accIns.data?.length ? aSpend : r2(tot.spend), messages: accIns.data?.length ? aMsgs : tot.messages, impressions: accIns.data?.length ? Number(ai.impressions || 0) : tot.impressions, reach: accIns.data?.length ? Number(ai.reach || 0) : tot.reach,
      frequency: r2(ai.frequency), ctr: r2(ai.ctr), cpm: r2(ai.cpm), link_clicks: Number(ai.inline_link_clicks || 0),
      orders: tot.orders, revenue: r2(tot.revenue), orders_page: [...ordersBy.values()].reduce((x, v) => x + v.c, 0),
      cost_per_order: tot.orders ? r2((accIns.data?.length ? aSpend : tot.spend) / tot.orders) : null, cost_per_message: (accIns.data?.length ? aMsgs : tot.messages) ? r2((accIns.data?.length ? aSpend : tot.spend) / (accIns.data?.length ? aMsgs : tot.messages)) : null,
      roas: (accIns.data?.length ? aSpend : tot.spend) > 0 ? r2(tot.revenue * JOD_USD / (accIns.data?.length ? aSpend : tot.spend)) : null },
    attribution: "طلبات = الزباين اللي راسلوا من إعلان الحملة نفسها وطلبوا خلال 7 أيام (من سجل البوت). الصرف والرسائل من فيسبوك بإعداد الإسناد الموحّد (نفس مدير الإعلانات)." };
}
const safeT = (t) => { try { return targetingAr(t); } catch { return "استهداف مخصص (شوف التفاصيل)"; } };
/** شجرة الحملة كاملة: الحملة ⇒ مجموعاتها (استهداف، ميزانية، حالة) ⇒ إعلاناتها (نص، صورة/فيديو، مراجعة) */
export async function campaignTree(id) {
  id = String(id || ""); if (!/^\d+$/.test(id)) throw E("رقم الحملة مش صحيح");
  const [c, sets, ads] = await Promise.all([
    graph(id, { fields: "id,name,objective,status,effective_status,daily_budget,lifetime_budget,bid_strategy,start_time,stop_time,issues_info" }),
    graphAll(`${id}/adsets`, { fields: "id,name,status,effective_status,daily_budget,lifetime_budget,optimization_goal,destination_type,billing_event,start_time,end_time,targeting,promoted_object,learning_stage_info,issues_info" }),
    graphAll(`${id}/ads`, { fields: "id,name,adset_id,effective_status,configured_status,issues_info,ad_review_feedback,creative{id,body,title,thumbnail_url,image_url,video_id,call_to_action_type,object_story_spec,effective_object_story_id}" })
  ]);
  return { campaign: { ...c, status_ar: ST_AR[c.effective_status] || c.effective_status, delivery: deliveryOf(c, sets, ads) },
    adsets: sets.map(s => ({ id: s.id, name: s.name, status: ST_AR[s.effective_status] || s.effective_status, daily_budget: s.daily_budget ? +s.daily_budget / 100 : null, lifetime_budget: +s.lifetime_budget ? +s.lifetime_budget / 100 : null,
      optimization: s.optimization_goal, destination: s.destination_type, start: s.start_time, end: s.end_time, learning: s.learning_stage_info?.status || null, targeting: s.targeting ? safeT({ age_min: 18, age_max: 65, ...s.targeting, geo_locations: s.targeting.geo_locations || { countries: ["JO"] } }) : "", targeting_raw: s.targeting || {},
      ads: ads.filter(a => a.adset_id === s.id).map(a => { const cr = a.creative || {}, oss = cr.object_story_spec || {}, vd = oss.video_data || {}, ld = oss.link_data || {};
        return { id: a.id, name: a.name, status: ST_AR[a.effective_status] || a.effective_status, review: a.ad_review_feedback?.global ? Object.values(a.ad_review_feedback.global).join(" · ") : null,
          issues: (a.issues_info || []).map(x => x.error_summary).filter(Boolean), text: cr.body || vd.message || ld.message || "", headline: cr.title || vd.title || ld.name || "",
          thumb: cr.thumbnail_url || cr.image_url || vd.image_url || "", video_id: cr.video_id || vd.video_id || null, post: cr.effective_object_story_id || null, cta: cr.call_to_action_type || "" }; }) })) };
}
/** صورة/فيديو طازة لأي فيديو برقمه (روابط فيسبوك بتنتهي) */
export async function videoInfo(id) {
  id = String(id || ""); if (!/^\d+$/.test(id)) throw E("رقم الفيديو مش صحيح");
  const v = await graph(id, { fields: "id,title,description,length,picture,source,permalink_url,thumbnails{uri,is_preferred}" });
  const th = (v.thumbnails?.data || []).find(t => t.is_preferred) || (v.thumbnails?.data || [])[0];
  return { id: v.id, title: v.title || v.description || "", seconds: Math.round(v.length || 0), thumb: th?.uri || v.picture || null, src: v.source || null, link: v.permalink_url ? "https://facebook.com" + v.permalink_url : null };
}

export function suggest(data) {
  const out = [];
  for (const c of data.campaigns.filter(c => c.active)) {
    if (c.spend >= 5 && !c.messages && !c.orders) out.push({ id: c.id, kind: "pause", text: `«${c.name}» صرفت ${c.spend}$ بدون ولا رسالة ولا طلب — اقتراح: وقّفها` });
    else if (c.cost_per_message != null && c.cost_per_message > 2 && c.spend >= 5) out.push({ id: c.id, kind: "review", text: `«${c.name}» تكلفة الرسالة ${c.cost_per_message}$ (عالية) — راجع الجمهور/الصورة` });
    else if (c.cost_per_order != null && c.orders >= 2) out.push({ id: c.id, kind: "scale", text: `«${c.name}» بتجيب طلب بـ ${c.cost_per_order}$ — اقتراح: انسخها أو زيد ميزانيتها` });
  }
  return out;
}

export async function setStatus(id, status, confirm) {
  if (!/^\d+$/.test(String(id))) throw Object.assign(new Error("رقم حملة غلط"), { code: 400 });
  status = String(status).toUpperCase(); if (!["ACTIVE", "PAUSED"].includes(status)) throw Object.assign(new Error("الحالة لازم ACTIVE أو PAUSED"), { code: 400 });
  if (status === "ACTIVE" && confirm !== true) throw Object.assign(new Error("التشغيل بصرف فلوس — لازم تأكيد صريح"), { code: 409, needConfirm: true });
  await graph(String(id), { status }, "POST"); return { ok: true, id, status };
}

export async function setBudget(id, dailyUsd, confirm) {
  const { maxDaily } = cfg(); const v = Number(dailyUsd);
  if (!/^\d+$/.test(String(id)) || !(v >= 1)) throw Object.assign(new Error("ميزانية غلط (أقل إشي 1$)"), { code: 400 });
  if (v > maxDaily) throw Object.assign(new Error(`أعلى من السقف اليومي ${maxDaily}$ — غيّر السقف من إعدادات السيرفر إذا بدك`), { code: 400 });
  if (confirm !== true) throw Object.assign(new Error("تغيير الميزانية بحتاج تأكيد صريح"), { code: 409, needConfirm: true });
  const c = await graph(String(id), { fields: "daily_budget" });
  if (c.daily_budget) { await graph(String(id), { daily_budget: Math.round(v * 100) }, "POST"); return { ok: true, level: "campaign", daily_budget: v }; }
  const sets = (await graph(`${id}/adsets`, { fields: "id,daily_budget,status", limit: 50 })).data?.filter(s => s.daily_budget && s.status !== "DELETED") || [];
  if (!sets.length) throw Object.assign(new Error("الحملة ما إلها ميزانية يومية قابلة للتعديل"), { code: 400 });
  // توزيع الميزانية على المجموعات بدون ما نتجاوز السقف المعتمد: الأساس + الباقي لأول مجموعة
  const totalCents = Math.round(v * 100), base = Math.floor(totalCents / sets.length);
  if (base < 100) throw Object.assign(new Error(`الميزانية ${v}$ صغيرة على ${sets.length} مجموعة (حد فيسبوك 1$ لكل مجموعة) — زد الميزانية أو وحّدها على الحملة`), { code: 400 });
  for (let i = 0; i < sets.length; i++) { const cents = base + (i === 0 ? totalCents - base * sets.length : 0); await graph(sets[i].id, { daily_budget: cents }, "POST"); }
  return { ok: true, level: "adset", adsets: sets.length, daily_budget: v };
}

// نسخة جديدة من حملة ناجحة — بتنعمل موقوفة دايماً
export async function duplicate(id) {
  if (!/^\d+$/.test(String(id))) throw Object.assign(new Error("رقم حملة غلط"), { code: 400 });
  const r = await graph(`${id}/copies`, { status_option: "PAUSED", deep_copy: true, rename_options: { rename_suffix: " — نسخة" } }, "POST");
  return { ok: true, new_id: r.copied_campaign_id || r.id || null, status: "PAUSED" };
}

const send = (res, p) => p.then(j => res.json({ ok: true, ...j })).catch(e => res.status(e.code || 500).json({ ok: false, error: e.message, needConfirm: !!e.needConfirm }));
router.get("/rate", (req, res) => res.json({ ok: true, ...rateStatus() }));
router.get("/status", (req, res) => { const c = cfg(); if (!c.token || !c.account) return res.json({ ok: true, connected: false, missing: [!c.token && "META_ADS_TOKEN", !c.account && "META_AD_ACCOUNT_ID"].filter(Boolean) }); send(res, account().then(a => ({ connected: true, account: a, max_daily: c.maxDaily }))); });
router.get("/campaigns/:id/tree", (req, res) => send(res, campaignTree(req.params.id)));
router.get("/video/:id", (req, res) => send(res, videoInfo(req.params.id)));
router.get("/video/:id/thumb", (req, res) => videoInfo(req.params.id).then(v => v.thumb ? res.redirect(302, v.thumb) : res.status(404).end(), () => res.status(404).end()));
router.get("/campaigns", (req, res) => send(res, campaigns(String(req.query.range || "7d"), { all: req.query.all === "1", since: req.query.since, until: req.query.until }).then(d => ({ ...d, suggestions: suggest(d) }))));
// كل كتابة بتنسجّل بـ ads_actions_log (نجحت أو فشلت)
const logged = (kind, actor, summary, req0, p) => p.then(r => { logAction(actor, kind, summary, req0, r, true); return r; }, e => { if (!e.needConfirm) logAction(actor, kind, summary, req0, { error: e.message }, false); throw e; });
router.post("/campaigns/:id/status", (req, res) => send(res, logged("status", req.body?.actor, `حالة ${req.params.id} ← ${req.body?.status}`, req.body, setStatus(req.params.id, req.body?.status, req.body?.confirm === true))));
router.post("/campaigns/:id/budget", (req, res) => send(res, logged("budget", req.body?.actor, `ميزانية ${req.params.id} ← ${req.body?.daily}`, req.body, setBudget(req.params.id, req.body?.daily, req.body?.confirm === true))));
router.post("/campaigns/:id/duplicate", (req, res) => send(res, logged("duplicate", req.body?.actor, `نسخ ${req.params.id} (موقوفة)`, req.body, duplicate(req.params.id))));

// ═══════════════════════════════════════════════════════════
// 🎯 قسم الإعلانات والأداء (مازن): قراءة عميقة + تدقيق + إنشاء كامل A→Z
//   🔒 كل كتابة على Meta: لازم confirm === true (بيجي بس من بطاقة الموافقة بعد ضغط المدير)
//   ⏸️ كل إشي بينعمل PAUSED، والميزانية ≤ META_ADS_MAX_DAILY، وكل كتابة بتنسجّل بـ ads_actions_log
// ═══════════════════════════════════════════════════════════
import crypto from "node:crypto";
try {
  db.exec(`CREATE TABLE IF NOT EXISTS ads_actions_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT DEFAULT '', kind TEXT NOT NULL,
    summary TEXT DEFAULT '', request TEXT DEFAULT '', result TEXT DEFAULT '', ok INTEGER DEFAULT 0)`);
  db.exec(`CREATE TABLE IF NOT EXISTS ads_drafts (owner TEXT PRIMARY KEY, spec TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL)`);
} catch (e) { console.error("ads tables:", e && e.message); }

const E = (msg, code = 400, extra = {}) => Object.assign(new Error(msg), { code, ...extra });
export function logAction(actor, kind, summary, request, result, ok) {
  try { db.prepare(`INSERT INTO ads_actions_log (at, actor, kind, summary, request, result, ok) VALUES (?,?,?,?,?,?,?)`)
    .run(Date.now(), String(actor || "owner").slice(0, 60), kind, String(summary || "").slice(0, 2000), JSON.stringify(request ?? {}).slice(0, 8000), JSON.stringify(result ?? {}).slice(0, 4000), ok ? 1 : 0); } catch {}
}
export const actionsLog = (limit = 30) => db.prepare(`SELECT * FROM ads_actions_log ORDER BY id DESC LIMIT ?`).all(Number(limit) || 30);
const needConfirm = (what) => E(`${what} بحتاج موافقة المدير الصريحة على البطاقة — ما انبعت إشي لفيسبوك`, 409, { needConfirm: true });
const acct = () => { const { account: A } = cfg(); if (!A) throw E("رقم الحساب الإعلاني ناقص (META_AD_ACCOUNT_ID)", 503); return A; };
// كتابات متسلسلة (ما منضرب Meta بطلبات متوازية)
let chain = Promise.resolve();
const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

// ═══ 📞 أرقام الزباين: توحيد أردني 9627XXXXXXXX ثم SHA-256 (ما بينبعت رقم خام أبداً) ═══
export function normalizeJoPhone(raw) {
  let d = String(raw || "").replace(/[٠-٩]/g, c => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("9620")) d = "962" + d.slice(4);
  if (/^07\d{8}$/.test(d)) d = "962" + d.slice(1);
  else if (/^7\d{8}$/.test(d)) d = "962" + d;
  return /^9627[789]\d{7}$/.test(d) ? d : null;
}
export const hashPhone = (e164) => crypto.createHash("sha256").update(String(e164)).digest("hex");
const DONE_SQL = "status NOT IN ('ملغي','ناقص')";
/** scope: buyers = اشتروا فعلاً · interested = بعتوا رقمهم/بلّشوا طلب وما كمّلوا (ناقص/ملغي) ومش مشترين · all = كل اللي بعتوا رقم */
function phoneRows(scope, page_id, since) {
  const pg = page_id ? "AND page_id = ?" : "", args = [since, ...(page_id ? [String(page_id)] : [])];
  if (scope === "interested") return db.prepare(`SELECT DISTINCT phone FROM orders o WHERE phone <> '' AND status IN ('ملغي','ناقص') AND created_at >= ? ${pg}
      AND NOT EXISTS (SELECT 1 FROM orders b WHERE b.phone = o.phone AND b.${DONE_SQL})`).all(...args);
  if (scope === "all") return db.prepare(`SELECT DISTINCT phone FROM orders WHERE phone <> '' AND created_at >= ? ${pg}`).all(...args);
  return db.prepare(`SELECT DISTINCT phone FROM orders WHERE phone <> '' AND ${DONE_SQL} AND created_at >= ? ${pg}`).all(...args);
}
export function buyersHashes({ page_id = null, days = 365, scope = "buyers" } = {}) {
  const rows = phoneRows(scope, page_id, Date.now() - Number(days || 365) * DAY);
  const set = new Set(); let bad = 0;
  for (const r of rows) { const n = normalizeJoPhone(r.phone); if (n) set.add(hashPhone(n)); else bad++; }
  return { hashes: [...set], valid: set.size, invalid: bad };
}
/** قوائم أرقام الزباين لكل صفحة (من عنا — بتشتغل حتى لو مفتاح فيسبوك واقف) */
export function customerLists({ days = 365 } = {}) {
  const since = Date.now() - Number(days || 365) * DAY;
  const pages = db.prepare(`SELECT page_id, MAX(page_name) name FROM orders WHERE created_at >= ? GROUP BY page_id`).all(since);
  const row = (pid) => { const o = {}; for (const sc of ["buyers", "interested", "all"]) o[sc] = buyersHashes({ page_id: pid, days, scope: sc }).valid; return o; };
  return { days, note: "buyers=اشتروا · interested=بعتوا رقم وما كمّلوا · all=كل اللي بعتوا رقم. فيسبوك بده 20 رقم على الأقل للقائمة، والأفضل 100+ للشبيه.",
    total: row(null), pages: pages.map(p => ({ page_id: p.page_id, name: p.name, ...row(p.page_id) })) };
}
/** أعمار وجنس الناس اللي راسلوا/اشتروا من إعلانات صفحة معيّنة (أرقام فيسبوك الحقيقية) */
export async function pageAges({ page_id, range = "90d" } = {}) {
  const sets = await adsets({}); const ids = new Set(sets.filter(s => !page_id || String(s.page_id) === String(page_id)).map(s => String(s.campaign_id)));
  if (page_id && !ids.size) throw E("ما لقيت حملات لهالصفحة بالحساب");
  const rows = await graphAll(`${acct()}/insights`, { level: "campaign", fields: "campaign_id,spend,actions", breakdowns: "age,gender", limit: 500, use_unified_attribution_setting: true, ...datesOf({ range }) });
  const m = new Map(); let tot = { spend: 0, messages: 0, purchases: 0 };
  for (const i of rows) { if (page_id && !ids.has(String(i.campaign_id))) continue;
    const k = `${i.age} · ${i.gender === "female" ? "نساء" : i.gender === "male" ? "رجال" : "غير محدد"}`, x = m.get(k) || { group: k, age: i.age, gender: i.gender, spend: 0, messages: 0, purchases: 0 };
    const sp = Number(i.spend || 0), ms = act(i.actions, /^onsite_conversion\.messaging_conversation_started_7d$/), pu = act(i.actions, /^(purchase|onsite_conversion\.purchase|offsite_conversion\.fb_pixel_purchase|onsite_web_purchase)$/);
    x.spend += sp; x.messages += ms; x.purchases += pu; tot.spend += sp; tot.messages += ms; tot.purchases += pu; m.set(k, x); }
  const groups = [...m.values()].map(g => ({ ...g, spend: r2(g.spend), share_messages: tot.messages ? r2(100 * g.messages / tot.messages) : 0, share_purchases: tot.purchases ? r2(100 * g.purchases / tot.purchases) : 0,
    cost_per_message: g.messages ? r2(g.spend / g.messages) : null, cost_per_purchase: g.purchases ? r2(g.spend / g.purchases) : null })).sort((a, b) => (b.purchases - a.purchases) || (b.messages - a.messages));
  return { page_id: page_id || "كل الصفحات", range, campaigns: ids.size, totals: { ...tot, spend: r2(tot.spend) }, groups,
    note: "الأعمار من فيسبوك للناس اللي راسلوا/اشتروا من الإعلانات (المشتريات بتوصل فيسبوك عن طريق CAPI). إحنا ما بنسجّل عمر الزبون بالطلب." };
}

// ═══ 📖 القراءة ═══
const PRESETS = { today: "today", yesterday: "yesterday", "7d": "last_7d", "14d": "last_14d", "30d": "last_30d", "90d": "last_90d", month: "this_month", last_month: "last_month", max: "maximum" };
const datesOf = (o) => o.since && o.until ? { time_range: { since: String(o.since), until: String(o.until) } } : { date_preset: PRESETS[o.range || "7d"] || "last_7d" };
const BREAKS = { age: "age", gender: "gender", age_gender: "age,gender", region: "region", placement: "publisher_platform,platform_position", device: "impression_device" };
export async function insights(o = {}) {
  const level = ["account", "campaign", "adset", "ad"].includes(o.level) ? o.level : "campaign";
  const target = o.id && /^\d+$/.test(String(o.id)) ? String(o.id) : acct();
  const p = { level, fields: "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,frequency,clicks,ctr,cpm,cpc,actions", limit: 300, use_unified_attribution_setting: true, ...datesOf(o) };
  if (o.breakdown && BREAKS[o.breakdown]) p.breakdowns = BREAKS[o.breakdown];
  const j = await graphAll(`${target}/insights`, p);
  return j.map(i => { const m = act(i.actions, /^onsite_conversion\.messaging_conversation_started_7d$/), spend = r2(i.spend);
    return { campaign: i.campaign_name, campaign_id: i.campaign_id, adset: i.adset_name, adset_id: i.adset_id, ad: i.ad_name, ad_id: i.ad_id,
      age: i.age, gender: i.gender, region: i.region, platform: i.publisher_platform, position: i.platform_position, device: i.impression_device,
      spend, impressions: +i.impressions || 0, reach: +i.reach || 0, frequency: r2(i.frequency), ctr: r2(i.ctr), cpm: r2(i.cpm), cpc: r2(i.cpc), messages: m, cost_per_message: m ? r2(spend / m) : null }; });
}
export async function adsets(o = {}) {
  const j = await graphAll(o.campaign_id ? `${o.campaign_id}/adsets` : `${acct()}/adsets`, { fields: "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,destination_type,promoted_object,targeting,billing_event,start_time,end_time" });
  return j.map(s => ({ id: s.id, name: s.name, campaign_id: s.campaign_id, status: s.effective_status || s.status, daily_budget: s.daily_budget ? +s.daily_budget / 100 : null,
    optimization: s.optimization_goal, destination: s.destination_type, page_id: s.promoted_object?.page_id || null, targeting: s.targeting || {} }));
}
export async function adsList(o = {}) {
  const parent = o.adset_id || o.campaign_id || acct();
  const j = await graphAll(`${parent}/ads`, { fields: "id,name,effective_status,adset_id,campaign_id,ad_review_feedback,creative{id,title,body,thumbnail_url,video_id,call_to_action_type,object_story_spec,effective_object_story_id}" });
  return j.map(a => { const ls = a.creative?.object_story_spec?.link_data || {};
    return { id: a.id, name: a.name, status: a.effective_status, adset_id: a.adset_id, campaign_id: a.campaign_id, creative_id: a.creative?.id,
      text: a.creative?.body || ls.message || "", headline: a.creative?.title || ls.name || "", cta: a.creative?.call_to_action_type || ls.call_to_action?.type || "", thumb: a.creative?.thumbnail_url || "", post: a.creative?.effective_object_story_id || "" }; });
}
export async function audiences() {
  const j = await graphAll(`${acct()}/customaudiences`, { fields: "id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,operation_status,delivery_status,lookalike_spec,time_updated" });
  return j.map(a => ({ id: a.id, name: a.name, subtype: a.subtype, size: a.approximate_count_lower_bound != null ? `${a.approximate_count_lower_bound}–${a.approximate_count_upper_bound}` : "غير معروف",
    lower: +a.approximate_count_lower_bound || 0, status: a.delivery_status?.description || a.operation_status?.description || "", lookalike: a.lookalike_spec ? { ratio: a.lookalike_spec.ratio, country: a.lookalike_spec.country } : null }));
}
export async function targetingSearch(q, type = "interest") {
  const t = { interest: "adinterest", region: "adgeolocation", city: "adgeolocation" }[type] || "adinterest";
  const p = { type: t, q: String(q || "").slice(0, 80), limit: 15 };
  if (t === "adgeolocation") { p.location_types = [type === "city" ? "city" : "region"]; p.country_code = "JO"; }
  const j = await graph("search", p);
  return (j.data || []).map(x => ({ id: String(x.id || x.key), key: x.key, name: x.name, type: x.type, audience: x.audience_size_lower_bound ? `${x.audience_size_lower_bound}–${x.audience_size_upper_bound}` : undefined, path: x.path }));
}
// الطلبات الحقيقية من البوت لكل صفحة (بدون نت) + المناطق + نسبة التحويل من الرسائل
export function pageOrders(range = "30d") {
  const days = { today: 1, "7d": 7, "14d": 14, "30d": 30, "90d": 90 }[range] || 30, since = Date.now() - days * DAY;
  const pages = db.prepare(`SELECT page_id, page_name, COUNT(*) orders, COALESCE(SUM(total),0) revenue, COUNT(DISTINCT phone) buyers FROM orders WHERE created_at >= ? AND status NOT IN ('ملغي','ناقص') GROUP BY page_id ORDER BY revenue DESC`).all(since);
  const areas = db.prepare(`SELECT page_id, COALESCE(NULLIF(area,''),'غير محدد') area, COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE created_at >= ? AND status NOT IN ('ملغي','ناقص') GROUP BY page_id, area ORDER BY c DESC`).all(since);
  let chats = []; try { chats = db.prepare(`SELECT page_id, COUNT(DISTINCT sender_id) senders FROM messages WHERE direction='in' AND created_at >= ? GROUP BY page_id`).all(since); } catch {}
  const ch = new Map(chats.map(c => [String(c.page_id), c.senders]));
  return { range, pages: pages.map(p => ({ ...p, revenue: r2(p.revenue), aov: p.orders ? r2(p.revenue / p.orders) : 0, chatters: ch.get(String(p.page_id)) || 0,
    conversion: ch.get(String(p.page_id)) ? r2(p.orders / ch.get(String(p.page_id)) * 100) : null,
    areas: areas.filter(a => a.page_id === p.page_id).slice(0, 8).map(a => ({ area: a.area, orders: a.c, revenue: r2(a.s) })) })) };
}
// كتالوج الصفحات (الأسعار والعروض) — بدون أي توكن
export async function pagesCatalog() {
  try { const { PAGES } = await import("../bot/brain.js");
    return Object.entries(PAGES).filter(([, p]) => p && p.name).map(([id, p]) => ({ page_id: id, name: p.name, prices: p.PRICES || {}, offers: p.OFFERS || {}, delivery: p.DELIVERY ?? null })); }
  catch { return []; }
}

// ═══ 🧠 تدقيق الحساب (من الأرقام فقط) ═══
export function auditReport({ camp, adsNow = [], adsPrev = [], sets = [], auds = [], maxDaily = 30 }) {
  const R = { winners: [], losers: [], wasted: 0, fatigue: [], overlap: [], audiences: [], recommendations: [] };
  const spent = camp.campaigns.filter(c => c.spend > 0);
  const cpos = spent.filter(c => c.cost_per_order != null).map(c => c.cost_per_order).sort((a, b) => a - b), med = cpos.length ? cpos[Math.floor(cpos.length / 2)] : null;
  for (const c of spent) {
    if (!c.messages && !c.orders && c.spend >= 3) { R.losers.push({ id: c.id, name: c.name, why: `صرفت ${c.spend} بدون ولا رسالة ولا طلب` }); R.wasted += c.spend;
      R.recommendations.push({ kind: "pause", id: c.id, text: `وقّف «${c.name}»`, impact: `توفير ~${c.spend} بنفس الفترة` }); }
    else if (c.cost_per_order != null && (med == null || c.cost_per_order <= med) && c.orders >= 2) { R.winners.push({ id: c.id, name: c.name, why: `طلب بـ ${c.cost_per_order} (${c.orders} طلب)` });
      const nb = Math.min(maxDaily, r2((c.daily_budget || 5) * 1.2));
      R.recommendations.push({ kind: "scale", id: c.id, text: `كبّر «${c.name}» 20% (${c.daily_budget || "?"} ← ${nb}) أو انسخها لجمهور شبيه`, impact: `~${r2(nb / c.cost_per_order)} طلب/يوم إذا ثبتت التكلفة` }); }
    else if (c.messages >= 5 && !c.orders) { R.losers.push({ id: c.id, name: c.name, why: `${c.messages} رسالة ولا طلب — المشكلة بالعرض/الرد مش بالإعلان` });
      R.recommendations.push({ kind: "offer", id: c.id, text: `«${c.name}»: الرسائل بتيجي وما بتتحوّل — قوّي العرض (باكج/توصيل) وراجع ردود البوت`, impact: "رفع التحويل" }); }
  }
  const prev = new Map(adsPrev.map(a => [a.ad_id, a]));
  for (const a of adsNow) { const p = prev.get(a.ad_id);
    if (a.frequency >= 3.5 || (p && p.ctr > 0 && a.ctr < p.ctr * 0.7 && a.impressions > 1000)) {
      R.fatigue.push({ id: a.ad_id, name: a.ad, frequency: a.frequency, ctr_now: a.ctr, ctr_before: p ? p.ctr : null });
      R.recommendations.push({ kind: "creative", id: a.ad_id, text: `«${a.ad}» تعب (تكرار ${a.frequency}${p ? `، CTR ${p.ctr}→${a.ctr}` : ""}) — بدّل الهوك/الصورة`, impact: "CPM وتكلفة رسالة أقل" }); } }
  const byPage = new Map();
  for (const s of sets.filter(s => s.status === "ACTIVE")) { const k = s.page_id || "?"; if (!byPage.has(k)) byPage.set(k, []); byPage.get(k).push(s); }
  for (const [pg, list] of byPage) if (list.length > 1) {
    const key = (s) => JSON.stringify([(s.targeting.custom_audiences || []).map(x => x.id).sort(), s.targeting.geo_locations?.countries || [], (s.targeting.geo_locations?.regions || []).map(x => x.key).sort()]);
    const groups = new Map(); for (const s of list) { const k = key(s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s.name); }
    for (const names of groups.values()) if (names.length > 1) R.overlap.push({ page_id: pg, adsets: names, text: `${names.length} مجموعات لنفس الصفحة بنفس الجمهور تقريباً — بتنافس حالها بالمزاد` }); }
  if (R.overlap.length) R.recommendations.push({ kind: "consolidate", text: "ادمج المجموعات المتداخلة بمجموعة وحدة (أو CBO) واستثني المشترين", impact: "CPM أقل وتعلّم أسرع" });
  const buyers = auds.filter(a => a.subtype === "CUSTOM" && /مشتر|buyer|زبائن|زباين/i.test(a.name)), lal = auds.filter(a => a.subtype === "LOOKALIKE"), eng = auds.filter(a => a.subtype === "ENGAGEMENT");
  if (!buyers.length) R.audiences.push("ما في جمهور مشترين — اعمل قائمة زباين من أرقام البوت (مشفّرة) وبعدها شبيه 1%");
  if (buyers.length && !lal.length) R.audiences.push("في جمهور مشترين بس ما في شبيه — اعمل Lookalike 1% الأردن منه");
  if (!eng.length) R.audiences.push("ما في جمهور «اللي راسلوا الصفحة» — ضروري لإعادة الاستهداف واستثنائه من حملات البرود");
  R.wasted = r2(R.wasted);
  if (R.wasted) R.recommendations.unshift({ kind: "waste", text: `صرف ضايع ${R.wasted} بالفترة`, impact: "أول إشي نوقفه" });
  return R;
}
export async function audit(range = "30d") {
  const { maxDaily } = cfg();
  const [camp, adsNow, adsPrev, sets, auds] = await Promise.all([campaigns(range === "7d" ? "7d" : "30d"), insights({ level: "ad", range: "7d" }), insights({ level: "ad", range: "30d" }), adsets(), audiences().catch(() => [])]);
  return { range, totals: camp.totals, ...auditReport({ camp, adsNow, adsPrev, sets, auds, maxDaily }) };
}

// ═══ 🏗️ الإنشاء (خطة ⇒ موافقة ⇒ تنفيذ) ═══
const GENDER = { "ذكور": [1], "رجال": [1], male: [1], m: [1], 1: [1], "إناث": [2], "ستات": [2], "نساء": [2], female: [2], f: [2], 2: [2] };
const list_ = (v) => v == null || v === "" ? [] : Array.isArray(v) ? v : String(v).split(/[،,]/).map(x => x.trim()).filter(Boolean);
export function buildTargeting(t = {}) {
  const geo = {};
  const regions = list_(t.regions).map(r => typeof r === "object" ? (r.key || r.id ? { key: String(r.key || r.id) } : r.name ? { name: String(r.name) } : null) : /^\d+$/.test(r) ? { key: r } : { name: String(r) }).filter(Boolean);
  const cities = list_(t.cities).map(c => typeof c === "object" ? { key: String(c.key || c.id), radius: Number(c.radius) || 15, distance_unit: "kilometer" } : /^\d+$/.test(c) ? { key: c, radius: 15, distance_unit: "kilometer" } : null).filter(Boolean);
  const pins = list_(t.custom_locations).filter(p => typeof p === "object" && +p.latitude && +p.longitude).map(p => ({ latitude: +p.latitude, longitude: +p.longitude, radius: Math.min(80, Math.max(1, +p.radius || 3)), distance_unit: "kilometer" }));
  if (regions.length) geo.regions = regions; if (cities.length) geo.cities = cities; if (pins.length) geo.custom_locations = pins;
  if (!regions.length && !cities.length && !pins.length) geo.countries = ["JO"];
  geo.location_types = ["home", "recent"];
  const out = { geo_locations: geo, age_min: Math.max(18, Number(t.age_min) || 18), age_max: Math.min(65, Number(t.age_max) || 65) };
  const g = GENDER[String(t.gender ?? "").toLowerCase()]; if (g) out.genders = g;
  const ints = list_(t.interests).map(i => typeof i === "object" ? { id: String(i.id), name: i.name } : /^\d+$/.test(i) ? { id: i } : null).filter(Boolean);
  if (ints.length) out.flexible_spec = [{ interests: ints }];
  const ids = (v) => list_(v).map(x => String(typeof x === "object" ? x.id : x)).filter(x => /^\d+$/.test(x)).map(id => ({ id }));
  if (ids(t.include_audiences).length) out.custom_audiences = ids(t.include_audiences);
  if (ids(t.exclude_audiences).length) out.excluded_custom_audiences = ids(t.exclude_audiences);
  // Advantage+ بيرفض حد أقصى للعمر < 65 أو حد أدنى > 25 كقيد ثابت ⇒ لما يتحدد عمر صريح بنطفيه
  const ageLocked = out.age_max < 65 || out.age_min > 25;
  out.targeting_automation = { advantage_audience: ageLocked || t.advantage === false || t.advantage === 0 || t.advantage === "0" ? 0 : 1 };
  const locs = list_(t.locales).map(Number).filter(n => n > 0); if (locs.length) out.locales = locs;
  const exInts = list_(t.exclude_interests).map(i => typeof i === "object" ? { id: String(i.id), name: i.name } : /^\d+$/.test(i) ? { id: i } : null).filter(Boolean);
  if (exInts.length) out.exclusions = { interests: exInts };
  if (t.positions && typeof t.positions === "object") {   // أماكن يدوية مثل مدير الإعلانات
    const P = t.positions, plat = [];
    for (const [k, f] of [["facebook", "facebook_positions"], ["instagram", "instagram_positions"], ["messenger", "messenger_positions"], ["audience_network", "audience_network_positions"]])
      if (list_(P[k]).length) { plat.push(k); out[f] = list_(P[k]).map(String); }
    if (plat.length) { out.publisher_platforms = plat; return out; }
  }
  if (t.placements === "facebook") { out.publisher_platforms = ["facebook", "messenger"]; out.facebook_positions = ["feed", "story", "marketplace"]; out.messenger_positions = ["messenger_home", "story"]; }
  else if (t.placements === "fb_ig") out.publisher_platforms = ["facebook", "instagram", "messenger"];
  return out;
}
export function targetingAr(t) {
  const g = t.geo_locations, where = g.countries ? "كل الأردن" : [...(g.regions || []).map(r => r.name ? "محافظة " + r.name : "محافظة#" + r.key), ...(g.cities || []).map(c => `مدينة#${c.key} (${c.radius}كم)`), ...(g.custom_locations || []).map(p => `دبوس ${p.latitude},${p.longitude} (${p.radius}كم)`)].join("، ");
  return `${where} · عمر ${t.age_min}–${t.age_max} · ${t.genders ? (t.genders[0] === 1 ? "ذكور" : "إناث") : "الجنسين"}` +
    (t.flexible_spec ? ` · اهتمامات: ${t.flexible_spec[0].interests.map(i => i.name || i.id).join("، ")}` : "") +
    (t.custom_audiences ? ` · يشمل جماهير: ${t.custom_audiences.map(x => x.id).join("، ")}` : "") +
    (t.excluded_custom_audiences ? ` · يستثني: ${t.excluded_custom_audiences.map(x => x.id).join("، ")}` : "") +
    ` · Advantage+ جمهور: ${t.targeting_automation.advantage_audience ? "شغّال" : "مطفي"}` + (t.publisher_platforms ? ` · أماكن: ${t.publisher_platforms.join("/")}` : " · أماكن تلقائية (Advantage+)");
}
const MSGR_LINK = "https://fb.com/messenger_doesnt_redirect";
/** كل أهداف مدير الإعلانات اللي بنستعملها: نوع الحملة + التحسين + الوجهة + الزر */
export const OBJECTIVES = {
  messages: { ar: "رسائل ماسنجر (طلبات دفع عند الاستلام) — تحسين على المحادثات", campaign: "OUTCOME_ENGAGEMENT", opt: "CONVERSATIONS", dest: "MESSENGER", page: true, cta: () => ({ type: "MESSAGE_PAGE", value: { app_destination: "MESSENGER" } }), link: () => MSGR_LINK },
  whatsapp: { ar: "رسائل واتساب — تحسين على المحادثات (لازم الصفحة مربوطة برقم واتساب بزنس)", campaign: "OUTCOME_ENGAGEMENT", opt: "CONVERSATIONS", dest: "WHATSAPP", page: true, cta: () => ({ type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } }), link: () => "https://api.whatsapp.com/send" },
  traffic: { ar: "زيارات لرابط — تحسين على نقرات الرابط", campaign: "OUTCOME_TRAFFIC", opt: "LINK_CLICKS", dest: "WEBSITE", page: false, cta: (s) => ({ type: "LEARN_MORE", value: { link: s.link } }), link: (s) => s.link },
  video_views: { ar: "مشاهدات فيديو (ThruPlay) — بناء جمهور لإعادة الاستهداف", campaign: "OUTCOME_ENGAGEMENT", opt: "THRUPLAY", dest: "ON_VIDEO", page: true, cta: () => ({ type: "MESSAGE_PAGE", value: { app_destination: "MESSENGER" } }), link: () => MSGR_LINK },
  engagement: { ar: "تفاعل على بوست (لايكات، تعليقات، مشاركات)", campaign: "OUTCOME_ENGAGEMENT", opt: "POST_ENGAGEMENT", dest: "ON_POST", page: true, cta: () => null, link: () => MSGR_LINK },
  leads: { ar: "ليدز (نموذج جوّا فيسبوك: اسم + رقم)", campaign: "OUTCOME_LEADS", opt: "LEAD_GENERATION", dest: "ON_AD", page: true, cta: (s) => ({ type: "SIGN_UP", value: { lead_gen_form_id: String(s.lead_form_id) } }), link: () => "http://fb.me/" },
  sales: { ar: "مبيعات موقع", campaign: "OUTCOME_SALES", opt: "OFFSITE_CONVERSIONS", dest: "WEBSITE", page: false, cta: (s) => ({ type: "SHOP_NOW", value: { link: s.link } }), link: (s) => s.link }
};
/** خطة حملة كاملة (بدون أي نداء لفيسبوك): الحمولات بالضبط + ملخص عربي للبطاقة */
/** الميزانية الكلية: المبلغ كامل، وما بيعدّي السقف اليومي × عدد الأيام */
const lifeCents = (s, cents) => { const days = Math.max(1, Math.ceil((Date.parse(s.end_time) - (s.start_time ? Date.parse(s.start_time) : Date.now())) / 86400000)), total = Math.round(Number(s.lifetime_budget || 0) * 100) || cents * days;
  if (total > cfg().maxDaily * 100 * days) throw E(`الميزانية الكلية أعلى من السقف (${cfg().maxDaily}×${days} يوم)`); return total; };
export function planCampaign(spec = {}) {
  const { maxDaily } = cfg(); const s = spec || {};
  const page_id = String(s.page_id || "").trim(); if (!/^\d+$/.test(page_id)) throw E("ناقص رقم الصفحة (page_id) اللي رح يروح الإعلان إلها");
  const budget = Number(s.daily_budget); if (!(budget >= 1)) throw E("ناقص الميزانية اليومية (رقم، أقل إشي 1)");
  if (budget > maxDaily) throw E(`الميزانية ${budget} أعلى من السقف اليومي ${maxDaily} — ما بنعدّيه إلا إذا المدير غيّر META_ADS_MAX_DAILY`);
  const OBJ = OBJECTIVES[s.objective || "messages"]; if (!OBJ) throw E("الهدف لازم واحد من: " + Object.keys(OBJECTIVES).join("، "));
  const objective = OBJ.campaign, kind = s.objective || "messages";
  if (kind === "sales" && !(/^\d+$/.test(String(s.pixel_id || "")) && /^https?:\/\//.test(String(s.link || "")))) throw E("حملة المبيعات (موقع) بدها pixel_id ورابط link — للطلب عالماسنجر استعمل objective=messages");
  if (kind === "traffic" && !/^https?:\/\//.test(String(s.link || ""))) throw E("حملة الزيارات بدها رابط (link) يبدأ بـ https://");
  if (kind === "video_views" && !s.video_id) throw E("حملة مشاهدات الفيديو بدها فيديو (video_id)");
  if (kind === "engagement" && !s.post_id) throw E("حملة التفاعل بدها بوست (post_id) من الصفحة");
  if (kind === "leads" && !/^\d+$/.test(String(s.lead_form_id || ""))) throw E("حملة الليدز بدها نموذج (lead_form_id) — اختاره من نماذج الصفحة");
  const primary = String(s.primary_text || "").trim(), headline = String(s.headline || "").trim();
  if (!s.post_id && !primary) throw E("ناقص نص الإعلان (primary_text)");
  // الصورة: رابط، أو صورة مرفوعة من الصفحة (base64)، أو تلقائياً صورة آخر إعلان لنفس الصفحة بالحساب
  if (s.image_url && !/^https:\/\//.test(String(s.image_url))) throw E("رابط الصورة لازم يبدأ بـ https://");
  const lifetime = s.budget_type === "lifetime";
  if (lifetime && !(s.end_time && Date.parse(s.end_time) > Date.now())) throw E("الميزانية الكلية (lifetime) بدها تاريخ نهاية بالمستقبل");
  const BID = { lowest: "LOWEST_COST_WITHOUT_CAP", cost_cap: "COST_CAP", bid_cap: "LOWEST_COST_WITH_BID_CAP" }[s.bid_strategy || "lowest"];
  if (!BID) throw E("استراتيجية العرض: lowest أو cost_cap أو bid_cap");
  if (BID !== "LOWEST_COST_WITHOUT_CAP" && !(Number(s.bid_amount) > 0)) throw E("حد التكلفة/العرض (bid_amount) لازم رقم أكبر من صفر");
  const bidExtra = BID === "LOWEST_COST_WITHOUT_CAP" ? {} : { bid_amount: Math.round(Number(s.bid_amount) * 100) };
  const cbo = s.budget_level === "campaign", name = String(s.name || `مازن — ${new Date().toISOString().slice(0, 10)}`).slice(0, 120), cents = Math.round(budget * 100);
  const campaign = { name, objective, status: "PAUSED", special_ad_categories: [], buying_type: "AUCTION",
    ...(cbo ? { [lifetime ? "lifetime_budget" : "daily_budget"]: lifetime ? lifeCents(s, cents) : cents, bid_strategy: BID } : { is_adset_budget_sharing_enabled: false }) };
  const targeting = buildTargeting(s.targeting || {});
  const msgr = kind === "messages";
  const sched = {}; if (s.start_time && !isNaN(Date.parse(s.start_time))) sched.start_time = new Date(s.start_time).toISOString(); if (s.end_time && !isNaN(Date.parse(s.end_time))) { if (sched.start_time && Date.parse(s.end_time) <= Date.parse(sched.start_time)) throw E("وقت النهاية لازم بعد البداية"); sched.end_time = new Date(s.end_time).toISOString(); }
  const po = kind === "sales" ? { pixel_id: String(s.pixel_id), custom_event_type: "PURCHASE" } : OBJ.page ? { page_id } : null;
  const adset = { name: name + " — مجموعة", status: "PAUSED", billing_event: "IMPRESSIONS", targeting, ...sched,
    ...(cbo ? bidExtra : { [lifetime ? "lifetime_budget" : "daily_budget"]: lifetime ? lifeCents(s, cents) : cents, bid_strategy: BID, ...bidExtra }),
    optimization_goal: OBJ.opt, ...(OBJ.dest ? { destination_type: OBJ.dest } : {}), ...(po ? { promoted_object: po } : {}) };
  const cta = OBJ.cta(s);
  const ld = { message: primary, link: OBJ.link(s), call_to_action: cta, image_hash: s.image_hash || (s.image_url || s.image_base64 ? "{{image_hash}}" : s.video_id ? "{{video}}" : "{{auto_image}}") };
  if (headline) ld.name = headline; if (s.description) ld.description = String(s.description);
  const cards = list_(s.cards).filter(c => c && (c.image_hash || c.image_url || c.image_base64 || c.video_id));
  if (s.cards && (cards.length < 2 || cards.length > 10)) throw E("الكاروسيل من 2 لـ 10 كروت، وكل كرت إله صورة أو فيديو");
  if (cards.length) { delete ld.image_hash; ld.multi_share_optimized = true; ld.multi_share_end_card = false;
    ld.child_attachments = cards.map(c => ({ link: OBJ.link(s), name: String(c.headline || headline || "").slice(0, 40) || undefined, description: c.description ? String(c.description).slice(0, 30) : undefined,
      ...(c.video_id ? { video_id: String(c.video_id) } : {}), ...(c.image_hash ? { image_hash: c.image_hash } : c.image_url ? { picture: c.image_url } : c.image_base64 ? { image_base64: c.image_base64 } : {}), ...(cta ? { call_to_action: cta } : {}) })); }
  const ig = /^\d+$/.test(String(s.instagram_id || "")) ? { instagram_user_id: String(s.instagram_id) } : {};
  const creative = s.post_id ? { name: name + " — بوست", object_story_id: /_/.test(String(s.post_id)) ? String(s.post_id) : `${page_id}_${s.post_id}`, ...ig }
    : { name: name + (cards.length ? " — كاروسيل" : " — تصميم"), object_story_spec: { page_id, ...ig, link_data: ld } };
  const ad = { name: name + " — إعلان", status: "PAUSED" };
  const lines = [
    `📣 حملة جديدة «${name}» — بتنعمل موقوفة (PAUSED)، ولا قرش بينصرف لحد ما تشغّلها بتأكيد ثاني`,
    `🎯 الهدف: ${OBJ.ar}${kind === "sales" ? " (Pixel " + s.pixel_id + ")" : ""} · الصفحة ${page_id}`,
    `💰 الميزانية: ${lifetime ? "كلية " + (lifeCents(s, cents) / 100) + " لحد " + String(s.end_time).slice(0, 10) : budget + "/يوم"} ${cbo ? "(مستوى الحملة CBO)" : "(مستوى المجموعة ABO)"} — السقف ${maxDaily} · العرض: ${{ LOWEST_COST_WITHOUT_CAP: "أقل تكلفة", COST_CAP: "حد تكلفة " + s.bid_amount + "$", LOWEST_COST_WITH_BID_CAP: "حد عرض " + s.bid_amount + "$" }[BID]}`,
    ...(cards.length ? [`🎠 كاروسيل ${cards.length} كروت`] : []), ...(ig.instagram_user_id ? [`📸 حساب إنستغرام: ${ig.instagram_user_id}`] : []),
    `👥 الجمهور: ${targetingAr(targeting)}`,
    `📍 الظهور: ${targeting.publisher_platforms ? targeting.publisher_platforms.join(" + ") : "تلقائي (Advantage+ placements)"} · Advantage+ جمهور: ${targeting.targeting_automation?.advantage_audience ? "شغّال" : "مطفي"}`,
    ...(sched.start_time || sched.end_time ? [`🗓️ الجدولة: ${sched.start_time ? "من " + sched.start_time.slice(0, 16).replace("T", " ") : "من لما تشغّلها"}${sched.end_time ? " لـ " + sched.end_time.slice(0, 16).replace("T", " ") : " (بدون نهاية)"}`] : []),
    s.post_id ? `🖼️ الإعلان: بوست موجود ${creative.object_story_id}` : `✍️ النص: «${primary}»${headline ? `\n🔤 العنوان: «${headline}»` : ""}\n🖼️ الصورة: ${s.video_id ? "فيديو " + s.video_id : s.image_url ? s.image_url : s.image_base64 ? "صورة مرفوعة" : s.image_hash ? "hash " + s.image_hash : "تلقائياً: صورة آخر إعلان لنفس الصفحة"}\n🔘 الزر: ${{ messages: "أرسل رسالة", whatsapp: "أرسل رسالة واتساب", traffic: "اعرف أكثر", video_views: "أرسل رسالة", engagement: "بدون زر (البوست نفسه)", leads: "سجّل", sales: "تسوّق الآن" }[kind]}`
  ];
  return { summary: `إنشاء حملة «${name}» موقوفة بميزانية ${budget}/يوم`, details: lines.join("\n"), payload: { campaign, adset, creative, ad, image_url: s.image_url || null, image_base64: s.image_base64 || null, page_id, video_id: s.video_id ? String(s.video_id) : null, video_thumb: s.video_thumb || null } };
}
async function uploadBytes(b64) {
  const raw = String(b64).replace(/^data:image\/\w+;base64,/, ""); if (raw.length > 11e6) throw E("الصورة أكبر من 8MB");
  const j = await graph(`${acct()}/adimages`, { bytes: raw }, "POST"); const img = Object.values(j.images || {})[0]; if (!img?.hash) throw E("فيسبوك ما رجّع hash للصورة", 502); return img.hash;
}
/** وسائط آخر إعلان لنفس الصفحة (فيديو/صورة/بوست) — عشان المدير ما يضطر يرفع إشي كل مرة */
export async function autoMedia(page_id) {
  // من إعلانات الصفحة نفسها (الأحدث أول) — أدق من تصفّح كل تصاميم الحساب
  const ads = await graph(`${acct()}/ads`, { fields: "created_time,creative{actor_id,image_hash,thumbnail_url,effective_object_story_id,object_story_spec{page_id,video_data{video_id,image_url,image_hash},link_data{image_hash},photo_data{image_hash}}}", limit: 300 });
  const items = (ads.data || []).sort((x, y) => String(y.created_time).localeCompare(String(x.created_time))).map(a => a.creative).filter(Boolean);
  let post = null;
  for (const c of items) {
    const pid = String(c.object_story_spec?.page_id || c.actor_id || ""); if (pid !== String(page_id)) continue;
    const v = c.object_story_spec?.video_data; if (v?.video_id) return { video_id: v.video_id, image_url: v.image_url || c.thumbnail_url || null, image_hash: v.image_hash || null };
    const h = c.object_story_spec?.link_data?.image_hash || c.object_story_spec?.photo_data?.image_hash || c.image_hash; if (h) return { image_hash: h };
    if (!post && c.effective_object_story_id) post = c.effective_object_story_id;
  }
  if (post) return { post_id: post };
  throw E("ما لقيت فيديو أو صورة من إعلان سابق لهالصفحة — ارفع صورة من صفحة الإعلانات أو ابعت رابطها");
}
export async function autoImage(page_id) { const m = await autoMedia(page_id); if (m.image_hash && !m.video_id) return m.image_hash; throw E("آخر إعلان للصفحة فيديو/بوست مش صورة"); }
// ═══ 🎬 مكتبة الوسائط: بوستات وفيديوهات الصفحات + صور وفيديوهات الحساب الإعلاني ═══
// البوستات/الفيديوهات بدها توكن صفحة من /me/accounts (لازم الصفحات مضافة لمستخدم النظام + pages_read_engagement)
let _pageTok = { at: 0, map: {} };
async function pageToken(page_id) {
  if (Date.now() - _pageTok.at > 30 * 60000) { _pageTok = { at: Date.now(), map: {} }; try { const j = await graph("me/accounts", { fields: "id,name,access_token", limit: 100 }); for (const p of j.data || []) _pageTok.map[p.id] = p.access_token; } catch {} }
  if (_pageTok.map[String(page_id)]) return _pageTok.map[String(page_id)];
  try { const { PAGES } = await import("../bot/brain.js"); return PAGES[String(page_id)]?.PAGE_TOKEN || null; } catch { return null; }   // توكن صفحة البوت
}
export const PAGE_ACCESS_HELP = "ما عندي وصول لبوستات/فيديوهات هالصفحة — لازم تضيف الصفحات لمستخدم النظام (تحكم كامل) وتطلّع مفتاح جديد فيه pages_read_engagement و pages_show_list";
async function pageGraph(page_id, path, params) {
  const tok = await pageToken(page_id); if (!tok) throw E(PAGE_ACCESS_HELP, 403);
  const u = new URL(`https://graph.facebook.com/${GV}/${path}`); for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v)); u.searchParams.set("access_token", tok);
  const r = await _fetch(u.toString(), {}); const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw E(metaErrorAr(j.error, r.status), 502); return j;
}
export async function pagePosts(page_id, limit = 15) {
  const j = await pageGraph(page_id, `${page_id}/posts`, { fields: "id,message,created_time,full_picture,permalink_url,attachments{media_type,type,media{source}},shares,reactions.summary(true),comments.summary(true)", limit: Math.min(50, Number(limit) || 15) });
  return (j.data || []).map(p => ({ id: p.id, at: p.created_time, text: String(p.message || "").slice(0, 300), image: p.full_picture || null, type: p.attachments?.data?.[0]?.media_type || p.attachments?.data?.[0]?.type || "status", video: p.attachments?.data?.[0]?.media?.source || null, link: p.permalink_url, reactions: p.reactions?.summary?.total_count || 0, comments: p.comments?.summary?.total_count || 0, shares: p.shares?.count || 0 }));
}
export async function pageVideos(page_id, limit = 15) {
  const j = await pageGraph(page_id, `${page_id}/videos`, { fields: "id,title,description,created_time,length,picture,permalink_url,views,source", limit: Math.min(50, Number(limit) || 15) });
  return (j.data || []).map(v => ({ id: v.id, src: v.source || null, title: v.title || "", text: String(v.description || "").slice(0, 200), at: v.created_time, seconds: Math.round(v.length || 0), thumb: v.picture, link: v.permalink_url ? "https://facebook.com" + v.permalink_url : null, views: v.views || 0 }));
}
export async function accountMedia(kind = "all", limit = 20) {
  const out = {};
  if (kind !== "images") out.videos = ((await graph(`${acct()}/advideos`, { fields: "id,title,created_time,length,picture,source,permalink_url", limit })).data || []).map(v => ({ id: v.id, title: v.title, at: v.created_time, seconds: Math.round(v.length || 0), thumb: v.picture, src: v.source || null, link: v.permalink_url ? "https://facebook.com" + v.permalink_url : null }));
  if (kind !== "videos") out.images = ((await graph(`${acct()}/adimages`, { fields: "hash,name,url,created_time,width,height", limit })).data || []).map(i => ({ hash: i.hash, name: i.name, url: i.url, at: i.created_time, size: `${i.width}x${i.height}` }));
  return out;
}
// ═══ 🔎 أي خاصية بالحساب الإعلاني (قائمة مسموحة — قراءة بس) ═══
// كل الحواف القابلة للقراءة بالحساب الإعلاني (قراءة فقط — ولا وحدة منها بتعدّل إشي)
export const ACCOUNT_EDGES = { info: "", campaigns: "campaigns", adsets: "adsets", ads: "ads", adcreatives: "adcreatives", adimages: "adimages", advideos: "advideos",
  customaudiences: "customaudiences", saved_audiences: "saved_audiences", customconversions: "customconversions", adspixels: "adspixels", offline_events: "offline_conversion_data_sets",
  rules: "adrules_library", rules_history: "adrules_history", activities: "activities", users: "users", assigned_users: "assigned_users", agencies: "agencies",
  insights: "insights", ads_volume: "ads_volume", reach_estimate: "reachestimate", delivery_estimate: "delivery_estimate", minimum_budgets: "minimum_budgets",
  instagram_accounts: "instagram_accounts", connected_instagram: "connected_instagram_accounts", promote_pages: "promote_pages", adlabels: "adlabels",
  ad_studies: "ad_studies", targeting_browse: "targetingbrowse", targeting_suggestions: "targetingsuggestions", broad_categories: "broadtargetingcategories",
  applications: "advertisable_applications", playables: "adplayables", deprecated_targeting: "deprecatedtargetingadsets", account_controls: "account_controls",
  tos: "customaudiencestos", tracking: "tracking", async_requests: "asyncadrequestsets", generate_previews: "generatepreviews" };
const INFO_FIELDS = "id,account_id,name,account_status,disable_reason,currency,timezone_name,timezone_offset_hours_utc,amount_spent,spend_cap,balance,min_daily_budget,min_campaign_group_spend_cap,funding_source,funding_source_details,business{id,name},owner,capabilities,is_prepay_account,is_personal,age,user_tasks,created_time,business_city,business_country_code,end_advertiser_name,media_agency,partner,tax_id_status,is_attribution_spec_system_default,is_direct_deals_enabled,is_in_3ds_authorization_enabled_market,is_notifications_enabled,offsetted_tax_ids,can_create_brand_lift_study,has_migrated_permissions,io_number,is_tax_id_required,rf_spec,extended_credit_invoice_group,brand_safety_content_filter_levels,default_dsa_beneficiary,default_dsa_payor,all_capabilities";
const OBJ_FIELDS = { campaign: "id,name,objective,status,effective_status,daily_budget,lifetime_budget,budget_remaining,bid_strategy,buying_type,special_ad_categories,start_time,stop_time,created_time,updated_time,issues_info,recommendations",
  adset: "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,budget_remaining,billing_event,optimization_goal,bid_amount,bid_strategy,destination_type,promoted_object,targeting,start_time,end_time,learning_stage_info,issues_info,recommendations",
  ad: "id,name,adset_id,campaign_id,status,effective_status,creative{id,name,body,title,thumbnail_url,image_url,video_id,object_story_spec,effective_object_story_id},issues_info,ad_review_feedback,recommendations,preview_shareable_link,created_time" };
/** قراءة أي عنصر بالحساب بكل خصائصه (حملة/مجموعة/إعلان/كرييتيف/فيديو…) — قراءة فقط */
export async function objectRead(id, fields) {
  id = String(id || "").trim(); if (!/^\d{5,25}$/.test(id)) throw E("رقم العنصر مش صحيح");
  if (fields) return graph(id, { fields: String(fields) });
  const meta = await graph(id, { metadata: 1, fields: "id" }).catch(() => ({}));
  const type = meta.metadata?.type || "";
  return { type, ...(await graph(id, OBJ_FIELDS[type] ? { fields: OBJ_FIELDS[type] } : {})) };
}
export async function accountRead(edge = "info", params = {}) {
  if (!Object.prototype.hasOwnProperty.call(ACCOUNT_EDGES, edge)) throw E("خاصية غير معروفة. المتاح: " + Object.keys(ACCOUNT_EDGES).join("، "));
  const p = { ...(params || {}) }; delete p.access_token; if (edge !== "info" && !p.limit) p.limit = 50;
  if (edge === "info" && !p.fields) p.fields = INFO_FIELDS;
  if (edge === "info") { try { return await graph(acct(), p); } catch { p.fields = "name,account_status,disable_reason,currency,timezone_name,amount_spent,spend_cap,balance,min_daily_budget,funding_source_details,business{name},owner,capabilities,is_prepay_account,age,user_tasks"; } }
  const j = await graph(ACCOUNT_EDGES[edge] ? `${acct()}/${ACCOUNT_EDGES[edge]}` : acct(), p);
  return j.data ? { rows: j.data, more: !!j.paging?.next } : j;
}
const JO_REG = { "عمان": "Amman", "عمّان": "Amman", "الزرقاء": "Zarqa", "الزرقا": "Zarqa", "اربد": "Irbid", "إربد": "Irbid", "البلقاء": "Balqa", "السلط": "Balqa", "مادبا": "Madaba", "الكرك": "Karak", "الطفيلة": "Tafilah", "معان": "Ma'an", "العقبة": "Aqaba", "جرش": "Jerash", "عجلون": "Ajloun", "المفرق": "Mafraq" };
/** أسماء المحافظات ⇒ مفاتيح Meta الحقيقية (بحث adgeolocation) */
export async function resolveGeo(t) {
  const g = t && t.geo_locations; if (!g || !g.regions) return t;
  const out = [];
  for (const r of g.regions) { if (r.key) { out.push({ key: r.key }); continue; }
    const q = JO_REG[String(r.name).trim()] || String(r.name).trim();
    const j = await graph("search", { type: "adgeolocation", location_types: ["region"], country_code: "JO", q, limit: 5 });
    const hit = (j.data || []).find(x => x.country_code === "JO") || (j.data || [])[0];
    if (!hit) throw E(`ما لقيت المحافظة «${r.name}» عند فيسبوك`); out.push({ key: String(hit.key) }); }
  return { ...t, geo_locations: { ...g, regions: out } };
}
async function uploadImage(url) {
  const r = await _fetch(url, {}); if (!r.ok) throw E("ما قدرت أنزّل الصورة من الرابط");
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 8e6) throw E("الصورة أكبر من 8MB");
  const j = await graph(`${acct()}/adimages`, { bytes: buf.toString("base64") }, "POST");
  const img = Object.values(j.images || {})[0]; if (!img?.hash) throw E("فيسبوك ما رجّع hash للصورة", 502); return img.hash;
}
/** تجهيز وسائط الكرييتيف (رفع صورة، فيديو المكتبة، وسائط تلقائية) — مشترك بين الحملة الجديدة والإعلان الجديد */
async function resolveCreative(P) {
  const LD = P.creative.object_story_spec && P.creative.object_story_spec.link_data;
  if (LD && LD.child_attachments) {   // كاروسيل: كل كرت صورته/فيديوه
    for (const c of LD.child_attachments) { if (c.image_base64) { c.image_hash = await uploadBytes(c.image_base64); delete c.image_base64; }
      if (c.video_id && !c.picture && !c.image_hash) { try { c.picture = (await videoInfo(c.video_id)).thumb; } catch {} } }
    return P;
  }
  if (LD && LD.image_hash === "{{image_hash}}") LD.image_hash = P.image_base64 ? await uploadBytes(P.image_base64) : await uploadImage(P.image_url);
  if (LD && P.video_id) {   // فيديو مختار من المكتبة + نص جديد
    let thumb = P.video_thumb || null; if (!thumb) { try { thumb = (await graph(String(P.video_id), { fields: "picture" })).picture || null; } catch {} }
    const ig = P.creative.object_story_spec.instagram_user_id;
    P.creative = { name: P.creative.name, object_story_spec: { page_id: P.page_id, ...(ig ? { instagram_user_id: ig } : {}), video_data: { video_id: String(P.video_id), message: LD.message, ...(LD.name ? { title: LD.name } : {}), ...(LD.call_to_action ? { call_to_action: LD.call_to_action } : {}), ...(thumb ? { image_url: thumb } : {}) } } };
  } else if (LD && LD.image_hash === "{{auto_image}}") {
    const md = await autoMedia(P.page_id), ig = P.creative.object_story_spec.instagram_user_id;
    if (md.video_id) P.creative = { name: P.creative.name, object_story_spec: { page_id: P.page_id, ...(ig ? { instagram_user_id: ig } : {}), video_data: { video_id: md.video_id, message: LD.message, ...(LD.name ? { title: LD.name } : {}), ...(LD.call_to_action ? { call_to_action: LD.call_to_action } : {}), ...(md.image_hash ? { image_hash: md.image_hash } : { image_url: md.image_url }) } } };
    else if (md.image_hash) LD.image_hash = md.image_hash;
    else P.creative = { name: P.creative.name, object_story_id: md.post_id };
  }
  return P;
}
export async function createCampaign(spec, confirm, actor = "owner") {
  const plan = planCampaign(spec);   // تحقق + سقف قبل أي إشي
  if (confirm !== true) throw needConfirm("إنشاء الحملة");
  return serial(async () => {
    const A = acct(), P = plan.payload, done = {};
    try {
      await resolveCreative(P);
      P.adset.targeting = await resolveGeo(P.adset.targeting);
      done.campaign_id = (await graph(`${A}/campaigns`, P.campaign, "POST")).id;
      done.adset_id = (await graph(`${A}/adsets`, { ...P.adset, campaign_id: done.campaign_id }, "POST")).id;
      done.creative_id = (await graph(`${A}/adcreatives`, P.creative, "POST")).id;
      done.ad_id = (await graph(`${A}/ads`, { ...P.ad, adset_id: done.adset_id, creative: { creative_id: done.creative_id } }, "POST")).id;
      const out = { ok: true, id: done.campaign_id, ...done, status: "PAUSED", summary: plan.summary };
      logAction(actor, "create_campaign", plan.summary, { spec, payload: P }, out, true); return out;
    } catch (e) {
      // ما بنحذف ولا إشي أبداً: الجزء اللي انعمل بيضل موقوف (ما بيصرف) وبنحكيلك أرقامه
      logAction(actor, "create_campaign", plan.summary, { spec }, { error: e.message, partial: done }, false);
      throw E(e.message + (done.campaign_id ? ` — الجزء اللي انعمل ضل موقوف (ما بيصرف): ${JSON.stringify(done)} — بتقدر تكمّله بـ«＋ مجموعة/إعلان» أو تتركه` : ""), e.code || 502);
    }
  });
}
const EVENTS = { messaged: "page_messaged", engaged: "page_engaged", visited: "page_visited", saved: "page_post_save", cta: "page_cta_clicked" };
export function planAudience(spec = {}) {
  const s = spec || {}, kind = String(s.kind || "");
  const days = Math.min(365, Math.max(1, Number(s.days) || (kind === "pixel" ? 180 : 365)));
  if (kind === "engagement") {
    if (!/^\d+$/.test(String(s.page_id || ""))) throw E("ناقص رقم الصفحة");
    const ev = EVENTS[s.event || "messaged"] || "page_messaged";
    const name = s.name || `مازن — ${ev === "page_messaged" ? "راسلوا الصفحة" : "تفاعلوا مع الصفحة"} ${days} يوم (${s.page_id})`;
    return { summary: `جمهور مخصص «${name}»`, details: `👥 جمهور تفاعل: الناس اللي ${ev === "page_messaged" ? "راسلوا" : "تفاعلوا مع"} صفحتنا ${s.page_id} آخر ${days} يوم\n(قاعدة عند فيسبوك — ما في بيانات بتطلع من عنا)`,
      payload: { name, prefill: 1, rule: { inclusions: { operator: "or", rules: [{ event_sources: [{ id: String(s.page_id), type: "page" }], retention_seconds: days * 86400, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: ev }] } }] } } } };
  }
  if (kind === "pixel") {
    if (!/^\d+$/.test(String(s.pixel_id || ""))) throw E("ناقص رقم البكسل (pixel_id)");
    const name = s.name || `مازن — زوار الموقع ${days} يوم`;
    return { summary: `جمهور مخصص «${name}»`, details: `🌐 زوار الموقع (Pixel ${s.pixel_id}) آخر ${days} يوم`,
      payload: { name, prefill: 1, rule: { inclusions: { operator: "or", rules: [{ event_sources: [{ id: String(s.pixel_id), type: "pixel" }], retention_seconds: days * 86400, filter: { operator: "and", filters: [{ field: "url", operator: "i_contains", value: "" }] } }] } } } };
  }
  if (kind === "buyers" || kind === "interested" || kind === "phones") {
    const scope = kind === "interested" ? "interested" : kind === "phones" ? (["buyers", "interested", "all"].includes(s.scope) ? s.scope : "all") : "buyers";
    const LAB = { buyers: "مشترين حقيقيين", interested: "بعتوا رقمهم وما كمّلوا", all: "كل اللي بعتوا رقمهم" }[scope];
    const b = buyersHashes({ page_id: s.page_id || null, days, scope });
    if (b.valid < 20) throw E(`عدد الأرقام الصحيحة (${LAB}) ${b.valid} بس — فيسبوك بده 20 على الأقل عشان يطابق`);
    const name = s.name || `مازن — ${LAB}${s.page_id ? " " + s.page_id : ""} (${b.valid})`;
    return { summary: `قائمة زباين «${name}» (${b.valid} رقم مشفّر)`, count: b.valid,
      details: `🔐 قائمة «${LAB}» من طلبات البوت: ${b.valid} رقم صحيح (${b.invalid} رقم غلط انشال)\nالأرقام بتتوحّد 9627XXXXXXXX وبتتشفّر SHA-256 قبل ما تطلع — ولا رقم خام بيوصل فيسبوك، وفيسبوك بيطابقها وبيمسح الهاش بعد المطابقة.\nبتستعمل للاستثناء (ما نعلن لزبون اشترى) ولبذرة الجمهور الشبيه.`,
      payload: { name, subtype: "CUSTOM", customer_file_source: "USER_PROVIDED_ONLY", description: LAB + " — من طلبات الماسنجر" }, hashes: b.hashes };
  }
  if (kind === "video") {
    const vids = list_(s.video_ids).map(String).filter(v => /^\d+$/.test(v)); if (!vids.length) throw E("اختار فيديو واحد على الأقل (video_ids)");
    const ev = { "3s": "video_watched", thruplay: "video_view_15s", "50": "video_view_50_percent", "95": "video_completed" }[String(s.watched || "3s")] || "video_watched";
    const lab = { video_watched: "شافوا 3 ثواني", video_view_15s: "ThruPlay", video_view_50_percent: "شافوا 50%", video_completed: "شافوا 95%" }[ev];
    const name = s.name || `مازن — ${lab} من ${vids.length} فيديو (${days} يوم)`;
    return { summary: `جمهور مشاهدي الفيديو «${name}»`, details: `🎬 الناس اللي ${lab} من ${vids.length} فيديو آخر ${days} يوم`,
      payload: { name, prefill: 1, rule: { inclusions: { operator: "or", rules: [{ event_sources: vids.map(id => ({ id, type: "video" })), retention_seconds: days * 86400, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: ev }] } }] } } } };
  }
  if (kind === "instagram") {
    if (!/^\d+$/.test(String(s.instagram_id || ""))) throw E("ناقص رقم حساب إنستغرام (instagram_id)");
    const ev = { all: "ig_business_profile_all", messaged: "ig_user_messaged_business", visit: "ig_business_profile_visit" }[s.event || "all"] || "ig_business_profile_all";
    const name = s.name || `مازن — متفاعلين إنستغرام ${days} يوم`;
    return { summary: `جمهور إنستغرام «${name}»`, details: `📸 الناس اللي ${{ ig_business_profile_all: "تفاعلوا مع", ig_user_messaged_business: "راسلوا", ig_business_profile_visit: "زاروا" }[ev]} حساب إنستغرام آخر ${days} يوم`,
      payload: { name, prefill: 1, rule: { inclusions: { operator: "or", rules: [{ event_sources: [{ id: String(s.instagram_id), type: "ig_business" }], retention_seconds: days * 86400, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: ev }] } }] } } } };
  }
  throw E("نوع الجمهور لازم: video أو instagram أو engagement (اللي راسلوا/تفاعلوا مع صفحتنا) أو pixel أو buyers (قائمة المشترين)");
}
export async function createAudience(spec, confirm, actor = "owner") {
  const plan = planAudience(spec); if (confirm !== true) throw needConfirm("إنشاء الجمهور");
  return serial(async () => {
    try {
      const id = (await graph(`${acct()}/customaudiences`, plan.payload, "POST")).id; let received = null;
      if (plan.hashes) { received = 0;
        for (let i = 0; i < plan.hashes.length; i += 10000) { const r = await graph(`${id}/users`, { payload: { schema: "PHONE", data: plan.hashes.slice(i, i + 10000).map(h => [h]) } }, "POST"); received += Number(r.num_received || 0); } }
      const out = { ok: true, id, summary: plan.summary, uploaded: received };
      logAction(actor, "create_audience", plan.summary, { spec, payload: plan.payload, hashed_count: plan.hashes ? plan.hashes.length : 0 }, out, true); return out;
    } catch (e) { logAction(actor, "create_audience", plan.summary, { spec }, { error: e.message }, false); throw e; }
  });
}
export function planLookalike(spec = {}) {
  const s = spec || {}; if (!/^\d+$/.test(String(s.origin_audience_id || ""))) throw E("ناقص رقم الجمهور الأصل (origin_audience_id)");
  const pct = Number(s.percent || 1); if (!(pct >= 1 && pct <= 10)) throw E("نسبة الشبيه بين 1 و 10%");
  const name = s.name || `مازن — شبيه ${pct}% الأردن من ${s.origin_audience_id}`;
  return { summary: `جمهور شبيه «${name}»`, details: `🧬 Lookalike ${pct}% بالأردن من الجمهور ${s.origin_audience_id}\n${pct <= 2 ? "أقرب ناس لزباينك (دقة عالية)" : "أوسع (حجم أكبر، دقة أقل)"}`,
    payload: { name, subtype: "LOOKALIKE", origin_audience_id: String(s.origin_audience_id), lookalike_spec: { type: "similarity", ratio: r2(pct / 100), country: "JO" } } };
}
export async function createLookalike(spec, confirm, actor = "owner") {
  const plan = planLookalike(spec); if (confirm !== true) throw needConfirm("إنشاء الجمهور الشبيه");
  return serial(async () => {
    try { const id = (await graph(`${acct()}/customaudiences`, plan.payload, "POST")).id; const out = { ok: true, id, summary: plan.summary };
      logAction(actor, "create_lookalike", plan.summary, plan.payload, out, true); return out; }
    catch (e) { logAction(actor, "create_lookalike", plan.summary, plan.payload, { error: e.message }, false); throw e; }
  });
}

// ═══ 📝 مسودة الحملة: حوار مع المدير قبل الإرسال (مسودة لكل محادثة) ═══
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
export function getDraft(owner = "mazen") { const r = db.prepare(`SELECT spec FROM ads_drafts WHERE owner=?`).get(String(owner)); try { return r ? JSON.parse(r.spec) : {}; } catch { return {}; } }
export function draftText(d = {}) {
  const t = d.targeting || {};
  return [d.name && `«${d.name}»`, d.page_id && `صفحة ${d.page_id}`, d.daily_budget && `${d.daily_budget}/يوم`, d.objective && `هدف ${d.objective}`,
    (t.regions || t.cities || t.custom_locations) && `مناطق ${JSON.stringify(t.regions || t.cities || t.custom_locations)}`, (t.age_min || t.age_max) && `عمر ${t.age_min || 18}-${t.age_max || 65}`, t.gender && `جنس ${t.gender}`,
    t.interests && `اهتمامات ${JSON.stringify(t.interests)}`, t.exclude_audiences && "استثناء ✓",
    d.primary_text && `نص: «${String(d.primary_text).slice(0, 160)}»`, d.headline && `عنوان «${d.headline}»`, (d.image_url || d.post_id) && "صورة/بوست ✓"].filter(Boolean).join(" · ") || "فاضية";
}
export function updateDraft(owner = "mazen", patch = {}, { reset = false } = {}) {
  const cur = reset ? {} : getDraft(owner), p = isObj(patch) ? patch : {};
  for (const [k, v] of Object.entries(p)) { if (v === null) delete cur[k]; else if (isObj(v) && isObj(cur[k])) cur[k] = { ...cur[k], ...v }; else cur[k] = v; }
  db.prepare(`INSERT INTO ads_drafts (owner, spec, updated_at) VALUES (?,?,?) ON CONFLICT(owner) DO UPDATE SET spec=excluded.spec, updated_at=excluded.updated_at`).run(String(owner), JSON.stringify(cur), Date.now());
  let ready = true; try { planCampaign(cur); } catch (e) { ready = e.message; }
  return { ok: true, draft: cur, ready: ready === true, missing: ready === true ? null : ready, summary: "📝 المسودة: " + draftText(cur) + (ready === true ? " — جاهزة للإرسال" : ` — ناقص: ${ready}`) };
}
export const clearDraft = (owner = "mazen") => db.prepare(`DELETE FROM ads_drafts WHERE owner=?`).run(String(owner));

// ═══ ⚔️ المنافسين (ضمن قوانين Meta) ═══
// ❌ Meta ما بتسمح نستهدف متابعين/متفاعلين صفحة مش إلنا، ولا نستعمل اسم منافس كاستهداف.
// ✅ المسموح: اهتمامات حقيقية من بحث الاستهداف، دبوس جغرافي حول مناطق السوق، شبيه مشترينا، إعادة استهداف اللي راسلونا، واستثناء المشترين.
export const POLICY_NOTES = [
  "ممنوع عند Meta: استهداف متابعين أو متفاعلين صفحة منافس، أو رفع قائمة أرقام ما أخذنا إذن أصحابها. البديل: اهتمامات الأجبان/الطبخ + دبوس حول أسواقهم + شبيه مشترينا.",
  "ممنوع بالإعلان: ذكر المنافس بالاسم بشكل مسيء أو ادعاءات مش مثبتة («أرخص من فلان»). البديل: نربح بالقيمة — باكج أقوى، توصيل أسرع، ضمان طزاجة، مطابقة سعر.",
  "ممنوع: صفات شخصية بالنص («إنت سمين/مريض…») — Meta بترفض. خاطب المنتج والعرض."
];
export const libraryUrl = (q) => `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=JO&q=${encodeURIComponent(String(q || ""))}&search_type=keyword_unordered`;
/** مكتبة الإعلانات: API (ads_archive) إذا المفتاح إله صلاحية — وإلا رابط البحث العام بدون فشل */
export async function adLibrary(q) {
  const url = libraryUrl(q);
  try {
    const j = await graph("ads_archive", { search_terms: String(q || "").slice(0, 100), ad_reached_countries: ["JO"], ad_active_status: "ACTIVE", ad_type: "ALL",
      fields: "id,page_id,page_name,ad_creative_bodies,ad_creative_link_titles,ad_delivery_start_time,publisher_platforms", limit: 25 });
    const ads = (j.data || []).map(a => ({ page: a.page_name, page_id: a.page_id, text: (a.ad_creative_bodies || [])[0] || "", title: (a.ad_creative_link_titles || [])[0] || "", since: a.ad_delivery_start_time, platforms: a.publisher_platforms }));
    return { ok: true, source: "api", ads, url, note: ads.length ? null : "المكتبة ما رجّعت إعلانات تجارية للأردن عبر الـ API (فيسبوك بيعطي التجاري بس لأوروبا) — افتح الرابط العام" };
  } catch (e) { return { ok: false, source: "link", ads: [], url, note: "مكتبة الإعلانات عبر الـ API مش متاحة لهالمفتاح (" + e.message + ") — الرابط العام شغّال" }; }
}
// استخراج أسعار/عروض/هوكات من نصوص إعلانات المنافسين (بدون اختراع — بس اللي مكتوب)
export function summarizeCompetitorAds(ads = []) {
  const prices = [], hooks = [], offers = [];
  for (const a of ads) { const t = `${a.title || ""} ${a.text || ""}`;
    for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(?:د\b|دينار|JD|jod)/gi)) prices.push({ page: a.page, price: +m[1] });
    if (/مجان|ببلاش|توصيل مجاني|free/i.test(t)) offers.push({ page: a.page, offer: "توصيل مجاني/هدية" });
    if (/خصم|عرض|\d+\s*\+\s*\d+|حبتين|نصيتين/i.test(t)) offers.push({ page: a.page, offer: t.slice(0, 90) });
    const first = String(a.text || "").split(/[\n.!؟]/)[0].trim(); if (first) hooks.push({ page: a.page, hook: first.slice(0, 90) }); }
  return { prices, offers: offers.slice(0, 12), hooks: hooks.slice(0, 12) };
}
const KEYWORDS = ["Cheese", "Dairy", "Nabulsi cheese", "Halloumi", "Cooking", "Home cooking", "Arabic cuisine", "Baking", "Breakfast", "Labneh"];
/** خطة هجوم قانونية + مسودات حملات جاهزة للموافقة */
export async function competitorPlan(o = {}) {
  const cat = await pagesCatalog(), page = cat.find(p => p.page_id === String(o.page_id)) || cat.find(p => o.page && p.name.includes(String(o.page))) || null;
  const comps = list_(o.competitors).slice(0, 5), { maxDaily } = cfg();
  const lib = []; for (const c of comps) lib.push({ competitor: c, ...(await adLibrary(c)) });
  const intel = summarizeCompetitorAds(lib.flatMap(l => l.ads));
  const interests = []; const kw = list_(o.keywords).length ? list_(o.keywords) : KEYWORDS;
  for (const k of kw.slice(0, 8)) { try { const r = await targetingSearch(k, "interest"); for (const x of r.slice(0, 2)) if (!interests.some(i => i.id === x.id)) interests.push({ id: x.id, name: x.name, audience: x.audience }); } catch { break; } }
  let auds = []; try { auds = await audiences(); } catch {}
  const buyers = auds.find(a => a.subtype === "CUSTOM" && /مشتر|buyer|زباين|زبائن/i.test(a.name)), lal = auds.find(a => a.subtype === "LOOKALIKE"), eng = auds.find(a => a.subtype === "ENGAGEMENT");
  const ours = page ? Object.entries(page.prices).map(([k, v]) => `${k} ${v}د`).join("، ") : "";
  const bundles = page ? Object.entries(page.offers).flatMap(([k, o2]) => Object.entries(o2 || {}).map(([q, p]) => `${q} ${k} بـ ${p}د`)) : [];
  const cheapest = intel.prices.length ? Math.min(...intel.prices.map(p => p.price)) : null;
  const angles = [
    bundles.length ? `باكج: ${bundles[0]} — أقوى من الحبة الوحدة${cheapest != null ? ` (أرخص سعر شفناه بإعلاناتهم ${cheapest}د — قارن وزن مقابل وزن قبل ما نوعد)` : ""}` : "باكج «اطلب اثنين ووفّر» من عروض الصفحة الحقيقية",
    "سرعة: «اطلب عالماسنجر وبتوصلك» — بس إذا التوصيل فعلاً سريع بالمنطقة",
    "ضمان طزاجة: «إذا مش عاجبتك بنرجعلك» — لازم المدير يوافق على السياسة",
    "مطابقة سعر على نفس الوزن والنوع (اختياري — قرار المدير)"
  ];
  const base = (name, targeting, text) => ({ name, page_id: page ? page.page_id : String(o.page_id || ""), objective: "messages", daily_budget: Math.min(maxDaily, Number(o.daily_budget) || 10), targeting, primary_text: text, headline: page ? page.name : "", image_url: o.image_url || "" });
  const excl = buyers ? { exclude_audiences: [buyers.id] } : {};
  const drafts = [
    base("غزو — اهتمامات الأجبان", { interests: interests.slice(0, 6), ...(o.custom_locations ? { custom_locations: o.custom_locations } : {}), ...excl, advantage: true }, `🧀 ${bundles[0] || ours || "أجبان طازجة"} — اطلب هلأ برسالة وبنوصلك لعندك. الدفع عند الاستلام.`),
    ...(lal ? [base("غزو — شبيه المشترين", { include_audiences: [lal.id], ...excl }, `🧀 زي ما بيحبها زباينّا: ${bundles[0] || ours}. ابعتلنا رسالة وبنرتبلك الطلب.`)] : []),
    ...(eng ? [base("إعادة استهداف — اللي راسلونا", { include_audiences: [eng.id], ...excl }, `لسا بتفكر؟ ${bundles[0] || "العرض"} لفترة محدودة — ردّ برسالة وبنثبتلك الطلب.`)] : [])
  ];
  const missing = [!buyers && "جمهور المشترين (buyers) — اعمله أول للاستثناء والشبيه", buyers && !lal && "شبيه 1% من المشترين", !eng && "جمهور اللي راسلوا الصفحة (engagement)", !o.image_url && "صورة الإعلان (image_url)"].filter(Boolean);
  return { ok: true, page: page ? { id: page.page_id, name: page.name, prices: ours, bundles } : null, policy: POLICY_NOTES, library: lib.map(l => ({ competitor: l.competitor, source: l.source, url: l.url, note: l.note, ads: l.ads.slice(0, 6) })),
    intel, interests, angles, drafts, missing_first: missing };
}

// ═══ API ═══
router.get("/insights", (req, res) => send(res, insights(req.query).then(rows => ({ rows }))));
router.get("/adsets", (req, res) => send(res, adsets(req.query).then(rows => ({ rows }))));
router.get("/ads", (req, res) => send(res, adsList(req.query).then(rows => ({ rows }))));
router.get("/audiences", (req, res) => soft(res, audiences().then(rows => ({ rows }))));
router.get("/targeting", (req, res) => send(res, targetingSearch(req.query.q, req.query.type).then(rows => ({ rows }))));
router.get("/orders", (req, res) => res.json({ ok: true, ...pageOrders(String(req.query.range || "30d")) }));
router.get("/audit", (req, res) => send(res, audit(String(req.query.range || "30d"))));
router.get("/library", (req, res) => send(res, adLibrary(req.query.q)));
router.get("/log", (req, res) => res.json({ ok: true, rows: actionsLog(req.query.limit) }));
router.post("/plan/campaign", express.json({ limit: "12mb" }), (req, res) => { try { const p = planCampaign(req.body?.spec || {}); res.json({ ok: true, summary: p.summary, details: p.details }); } catch (e) { res.status(e.code || 400).json({ ok: false, error: e.message }); } });
// مكتبة الوسائط اختيارية بالصفحة: الفشل (بلا ربط/صلاحية) بيرجع ok:false بدون خطأ HTTP
const soft = (res, p) => Promise.resolve().then(() => p).then(r => res.json({ ok: true, ...r }), e => res.json({ ok: false, error: e.message, rows: [] }));
router.get("/media", (req, res) => soft(res, accountMedia(String(req.query.kind || "all"))));
router.get("/posts", (req, res) => soft(res, pagePosts(String(req.query.page_id || ""), req.query.limit).then(rows => ({ rows }))));
router.get("/videos", (req, res) => soft(res, pageVideos(String(req.query.page_id || ""), req.query.limit).then(rows => ({ rows }))));
router.get("/edges", (req, res) => res.json({ ok: true, edges: Object.keys(ACCOUNT_EDGES) }));
router.get("/object/:id", (req, res) => send(res, objectRead(req.params.id, req.query.fields)));
router.get("/account/:edge", (req, res) => { const q = { ...req.query }; send(res, accountRead(req.params.edge, q)); });
router.get("/pages", (req, res) => pagesCatalog().then(p => res.json({ ok: true, pages: p })));
router.post("/create/campaign", express.json({ limit: "12mb" }), (req, res) => send(res, createCampaign(req.body?.spec, req.body?.confirm === true, req.body?.actor).then(r => { if (req.body?.draft_owner) clearDraft(req.body.draft_owner); return r; })));
router.post("/create/audience", (req, res) => send(res, createAudience(req.body?.spec, req.body?.confirm === true, req.body?.actor)));
router.post("/create/lookalike", (req, res) => send(res, createLookalike(req.body?.spec, req.body?.confirm === true, req.body?.actor)));

// ═══════════ ✏️ تعديل الموجود (مجموعة/إعلان) — كل تعديل بتأكيد صريح ومسجّل ═══════════
const idOk = (id, what = "الرقم") => { if (!/^\d+$/.test(String(id || ""))) throw E(`${what} مش صحيح`); return String(id); };
/** تعديل مجموعة إعلانية: الاستهداف (نفس حقول الفورم) / الميزانية / النهاية / الاسم */
export async function editAdset(id, patch = {}, confirm, actor = "owner") {
  id = idOk(id, "رقم المجموعة"); const { maxDaily } = cfg(); const body = {}, lines = [];
  if (patch.name) { body.name = String(patch.name).slice(0, 120); lines.push("الاسم ← " + body.name); }
  if (patch.daily_budget != null) { const v = Number(patch.daily_budget); if (!(v >= 1) || v > maxDaily) throw E(`الميزانية بين 1 و ${maxDaily}`); body.daily_budget = Math.round(v * 100); lines.push(`الميزانية ← ${v}/يوم`); }
  if (patch.end_time !== undefined) { if (patch.end_time && isNaN(Date.parse(patch.end_time))) throw E("وقت النهاية غلط"); body.end_time = patch.end_time ? new Date(patch.end_time).toISOString() : 0; lines.push("النهاية ← " + (patch.end_time || "بدون نهاية")); }
  if (patch.targeting) { body.targeting = buildTargeting(patch.targeting); lines.push("الجمهور ← " + targetingAr(body.targeting)); }
  if (!lines.length) throw E("ما في إشي للتعديل");
  const summary = `تعديل المجموعة ${id}: ${lines.join(" · ")}`;
  if (confirm !== true) throw needConfirm("تعديل المجموعة");
  return serial(async () => { try {
    if (body.targeting) body.targeting = await resolveGeo(body.targeting);
    await graph(id, body, "POST"); const out = { ok: true, id, summary }; logAction(actor, "edit_adset", summary, body, out, true); return out;
  } catch (e) { logAction(actor, "edit_adset", summary, body, { error: e.message }, false); throw e; } });
}
/** تعديل إعلان: نص/عنوان/فيديو/صورة ⇒ كرييتيف جديد بنفس الإعدادات (الإعلان بيرجع للمراجعة) */
export async function editAd(id, patch = {}, confirm, actor = "owner", nested = false) {
  id = idOk(id, "رقم الإعلان");
  if (!patch.primary_text && !patch.headline && !patch.video_id && !patch.image_hash && !patch.image_base64 && !patch.post_id && !patch.name) throw E("ما في إشي للتعديل");
  const summary = `تعديل الإعلان ${id}: ${[patch.primary_text && "نص جديد", patch.headline && "عنوان جديد", patch.video_id && "فيديو " + patch.video_id, (patch.image_hash || patch.image_base64) && "صورة جديدة", patch.post_id && "بوست " + patch.post_id, patch.name && "اسم"].filter(Boolean).join(" · ")} — الإعلان بيرجع لمراجعة فيسبوك`;
  if (confirm !== true) throw needConfirm("تعديل الإعلان");
  const run = async () => { try {
    const ad = await graph(id, { fields: "id,name,creative{id,name,object_story_spec,effective_object_story_id}" });
    const body = {}; if (patch.name) body.name = String(patch.name).slice(0, 120);
    if (patch.primary_text || patch.headline || patch.video_id || patch.image_hash || patch.image_base64 || patch.post_id) {
      let cr;
      if (patch.post_id) cr = { name: (ad.creative?.name || "إعلان") + " — بوست", object_story_id: String(patch.post_id) };
      else {
        const oss = JSON.parse(JSON.stringify(ad.creative?.object_story_spec || {})); if (!oss.page_id) throw E("الإعلان الحالي مبني على بوست — اختار بوست جديد (post_id) أو أنشئ إعلان جديد");
        const ld = oss.link_data, vd = oss.video_data, img = patch.image_base64 ? await uploadBytes(patch.image_base64) : patch.image_hash;
        if (patch.video_id) { const base = vd || {}; oss.video_data = { ...base, video_id: String(patch.video_id), message: patch.primary_text || base.message || ld?.message || "", call_to_action: base.call_to_action || ld?.call_to_action };
          const v = await videoInfo(patch.video_id).catch(() => ({})); delete oss.video_data.image_hash; oss.video_data.image_url = v.thumb || base.image_url; if (patch.headline) oss.video_data.title = patch.headline; delete oss.link_data; }
        else if (vd) { if (patch.primary_text) vd.message = patch.primary_text; if (patch.headline) vd.title = patch.headline; if (img) { vd.image_hash = img; delete vd.image_url; } }
        else if (ld) { if (patch.primary_text) ld.message = patch.primary_text; if (patch.headline) ld.name = patch.headline; if (img) { ld.image_hash = img; delete ld.picture; } }
        cr = { name: (ad.creative?.name || "إعلان") + " — معدّل", object_story_spec: oss };
      }
      body.creative = { creative_id: (await graph(`${acct()}/adcreatives`, cr, "POST")).id };
    }
    await graph(id, body, "POST"); const out = { ok: true, id, summary, creative_id: body.creative?.creative_id || null }; logAction(actor, "edit_ad", summary, body, out, true); return out;
  } catch (e) { logAction(actor, "edit_ad", summary, patch, { error: e.message }, false); throw e; } };
  return nested ? run() : serial(run);
}
/** تشغيل/إيقاف أي مستوى (حملة/مجموعة/إعلان) + إعادة تسمية */
export async function setAnyStatus(id, status, confirm, actor = "owner") { const r = await setStatus(id, status, confirm); logAction(actor, "status", `${id} ← ${status}`, { id, status }, r, true); return r; }

// ═══════════ 🤖 القواعد التلقائية (Automated Rules) — حماية الفلوس وأنت نايم ═══════════
export const RULE_TEMPLATES = {
  stop_no_results: { ar: (p) => `وقّف أي مجموعة صرفت أكثر من ${p.spend}$ آخر 3 أيام بدون ولا نتيجة`, need: ["spend"],
    spec: (p) => ({ execution_type: "PAUSE", filters: [{ field: "spent", value: Math.round(p.spend * 100), operator: "GREATER_THAN" }, { field: "results", value: 1, operator: "LESS_THAN" }], preset: "LAST_3_DAYS" }) },
  stop_expensive: { ar: (p) => `وقّف أي مجموعة تكلفة النتيجة فيها أكثر من ${p.cpr}$ (بعد ما تصرف ${p.spend}$) آخر 3 أيام`, need: ["cpr", "spend"],
    spec: (p) => ({ execution_type: "PAUSE", filters: [{ field: "cost_per_result", value: Math.round(p.cpr * 100), operator: "GREATER_THAN" }, { field: "spent", value: Math.round(p.spend * 100), operator: "GREATER_THAN" }], preset: "LAST_3_DAYS" }) },
  stop_fatigue: { ar: (p) => `وقّف أي مجموعة التكرار فيها أكثر من ${p.frequency} آخر 7 أيام (الجمهور تعب من الإعلان)`, need: ["frequency"],
    spec: (p) => ({ execution_type: "PAUSE", filters: [{ field: "frequency", value: Number(p.frequency), operator: "GREATER_THAN" }], preset: "LAST_7_DAYS" }) },
  notify_low_ctr: { ar: (p) => `نبّهني إذا CTR أي مجموعة نزل تحت ${p.ctr}% آخر 3 أيام`, need: ["ctr"],
    spec: (p) => ({ execution_type: "NOTIFICATION", filters: [{ field: "ctr", value: Number(p.ctr), operator: "LESS_THAN" }, { field: "impressions", value: 1000, operator: "GREATER_THAN" }], preset: "LAST_3_DAYS" }) }
};
export function planRule(spec = {}) {
  const t = RULE_TEMPLATES[spec.template]; if (!t) throw E("نوع القاعدة لازم: " + Object.keys(RULE_TEMPLATES).join("، "));
  for (const k of t.need) if (!(Number(spec[k]) > 0)) throw E(`ناقص ${k} للقاعدة`);
  const sp = t.spec(spec), name = String(spec.name || "مازن — " + t.ar(spec)).slice(0, 100);
  return { summary: `قاعدة تلقائية: ${t.ar(spec)}`, payload: { name, status: "ENABLED",
    evaluation_spec: { evaluation_type: "SCHEDULE", filters: [{ field: "entity_type", value: "ADSET", operator: "EQUAL" }, { field: "adset.effective_status", value: ["ACTIVE"], operator: "IN" }, { field: "time_preset", value: sp.preset, operator: "EQUAL" }, ...sp.filters] },
    execution_spec: { execution_type: sp.execution_type }, schedule_spec: { schedule_type: "SEMI_HOURLY" } } };
}
export async function createRule(spec, confirm, actor = "owner") {
  const pl = planRule(spec); if (confirm !== true) throw needConfirm("إنشاء القاعدة");
  return serial(async () => { try { const id = (await graph(`${acct()}/adrules_library`, pl.payload, "POST")).id; const out = { ok: true, id, summary: pl.summary }; logAction(actor, "create_rule", pl.summary, pl.payload, out, true); return out; }
    catch (e) { logAction(actor, "create_rule", pl.summary, pl.payload, { error: e.message }, false); throw e; } });
}
export async function listRules() {
  const rows = await graphAll(`${acct()}/adrules_library`, { fields: "id,name,status,evaluation_spec,execution_spec,created_time" });
  return rows.map(r => ({ id: r.id, name: r.name, status: r.status, action: r.execution_spec?.execution_type, created: r.created_time }));
}
export async function setRule(id, status, confirm, actor = "owner") {
  id = idOk(id, "رقم القاعدة"); status = String(status || "").toUpperCase();
  if (!["ENABLED", "DISABLED", "DELETED"].includes(status)) throw E("الحالة ENABLED أو DISABLED أو DELETED"); if (confirm !== true) throw needConfirm("تعديل القاعدة");
  // حماية: لازم يكون قاعدة فعلاً (ما بنحذف حملة/مجموعة/إعلان أبداً حتى لو انبعت رقمها هون)
  const chk = await graph(id, { fields: "id,evaluation_spec,execution_spec" }).catch(() => ({}));
  if (!chk.evaluation_spec || !chk.execution_spec) throw E("هالرقم مش قاعدة تلقائية — ممنوع الحذف");
  if (status === "DELETED") await graph(id, {}, "DELETE"); else await graph(id, { status }, "POST");
  const out = { ok: true, id, status }; logAction(actor, "rule", `${id} ← ${status}`, { id, status }, out, true); return out;
}

// ═══════════ 📝 النشر على الصفحة + نماذج الليدز ═══════════
async function pagePost(page_id, path, params) {
  const tok = await pageToken(page_id); if (!tok) throw E(PAGE_ACCESS_HELP, 403);
  const body = new URLSearchParams(); for (const [k, v] of Object.entries(params || {})) body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v)); body.set("access_token", tok);
  const r = await _fetch(`https://graph.facebook.com/${GV}/${path}`, { method: "POST", body }); const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw E(metaErrorAr(j.error, r.status), 502); return j;
}
/** بوست جديد على الصفحة (نص + صورة رابط/مرفوعة) — بعدين بنقدر نعمله إعلان */
export async function publishPost(spec = {}, confirm, actor = "owner") {
  const page_id = idOk(spec.page_id, "رقم الصفحة"), message = String(spec.message || "").trim(); if (!message) throw E("اكتب نص البوست");
  if (spec.image_url && !/^https:\/\//.test(String(spec.image_url))) throw E("رابط الصورة لازم https");
  const summary = `نشر بوست على الصفحة ${page_id}${spec.image_url || spec.image_base64 ? " مع صورة" : ""}: «${message.slice(0, 60)}»`;
  if (confirm !== true) throw needConfirm("نشر البوست");
  try {
    let r;
    if (spec.image_base64) { const tok = await pageToken(page_id); if (!tok) throw E(PAGE_ACCESS_HELP, 403);
      const fd = new FormData(); const raw = Buffer.from(String(spec.image_base64).replace(/^data:image\/\w+;base64,/, ""), "base64");
      fd.set("source", new Blob([raw], { type: "image/jpeg" }), "post.jpg"); fd.set("caption", message); fd.set("access_token", tok);
      const x = await _fetch(`https://graph.facebook.com/${GV}/${page_id}/photos`, { method: "POST", body: fd }); r = await x.json().catch(() => ({})); if (!x.ok || r.error) throw E(metaErrorAr(r.error, x.status), 502); }
    else if (spec.image_url) r = await pagePost(page_id, `${page_id}/photos`, { url: spec.image_url, caption: message });
    else r = await pagePost(page_id, `${page_id}/feed`, { message, ...(spec.link ? { link: spec.link } : {}) });
    const out = { ok: true, post_id: r.post_id || r.id, summary }; logAction(actor, "publish_post", summary, { page_id, message }, out, true); return out;
  } catch (e) { logAction(actor, "publish_post", summary, { page_id }, { error: e.message }, false); throw e; }
}
export async function leadForms(page_id) {
  page_id = idOk(page_id, "رقم الصفحة");
  const j = await pageGraph(page_id, `${page_id}/leadgen_forms`, { fields: "id,name,status,leads_count,created_time", limit: 50 });
  return (j.data || []).map(f => ({ id: f.id, name: f.name, status: f.status, leads: f.leads_count || 0, created: f.created_time }));
}
export async function formLeads(form_id, page_id, limit = 50) {
  form_id = idOk(form_id, "رقم النموذج"); page_id = idOk(page_id, "رقم الصفحة");
  const j = await pageGraph(page_id, `${form_id}/leads`, { fields: "id,created_time,field_data", limit: Math.min(200, Number(limit) || 50) });
  return (j.data || []).map(l => ({ id: l.id, at: l.created_time, fields: Object.fromEntries((l.field_data || []).map(f => [f.name, (f.values || []).join(", ")])) }));
}

// ═══════════ 📊 التقسيمات + التقرير اليومي ═══════════
export async function breakdown(o = {}) {
  const rows = await insights({ level: "account", range: o.range || "7d", breakdown: o.by || "age_gender", id: o.id });
  return rows.map(r => ({ key: [r.age, r.gender, r.region, r.platform, r.position, r.device].filter(Boolean).join(" · ") || "الكل", spend: r.spend, impressions: r.impressions, reach: r.reach, ctr: r.ctr, cpm: r.cpm, messages: r.messages, cost_per_message: r.cost_per_message }))
    .sort((a, b) => b.spend - a.spend);
}
export async function dailyReport() {
  const d = await campaigns("yesterday"), w = await campaigns("7d").catch(() => null), t = d.totals, L = [];
  L.push(`📊 تقرير الإعلانات لمبارح — الحساب: ${d.account_status}`);
  L.push(`💸 الصرف ${t.spend}$ · 💬 ${t.messages} رسالة${t.cost_per_message != null ? ` (${t.cost_per_message}$ للرسالة)` : ""} · 🛒 ${t.orders} طلب · 💰 ${t.revenue} د${t.cost_per_order != null ? ` · تكلفة الطلب ${t.cost_per_order}$` : ""}`);
  L.push(`📁 ${d.counts.total} حملة، شغّالة فعلياً ${d.counts.delivering}`);
  const best = d.campaigns.filter(c => c.cost_per_message != null && c.messages >= 3).sort((a, b) => a.cost_per_message - b.cost_per_message)[0];
  if (best) L.push(`🏆 الأحسن: «${best.name}» ${best.messages} رسالة بـ ${best.cost_per_message}$`);
  for (const c of d.campaigns) if (c.configured === "شغّال" && !c.active) L.push(`⚠️ «${c.name}» مضبوطة شغّالة بس مش عم تسلّم: ${c.status}`);
  for (const s of suggest(d)) L.push("💡 " + s.text);
  if (w) L.push(`📅 آخر 7 أيام: ${w.totals.spend}$ · ${w.totals.messages} رسالة · ${w.totals.orders} طلب`);
  return { text: L.join("\n"), totals: t };
}
let _repDay = "";
export async function reportTick(now = Date.now()) {
  const c = cfg(); if (!c.token || !c.account || cooling()) return null;
  const local = new Date(now + 3 * 3600000), day = local.toISOString().slice(0, 10);
  if (local.getUTCHours() < 9 || _repDay === day) return null; _repDay = day;
  try { const r = await dailyReport();
    db.exec(`CREATE TABLE IF NOT EXISTS hq_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER DEFAULT 0, sig TEXT)`);
    db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES (?,?,?,?,0,?)`).run("mazen", "mazen", r.text, Date.now(), "ads-report|" + day);
    db.prepare(`INSERT OR REPLACE INTO ads_reports (day, text, at) VALUES (?,?,?)`).run(day, r.text, Date.now()); return r;
  } catch (e) { _repDay = ""; console.error("ads report:", e && e.message); return null; }
}
try { db.exec(`CREATE TABLE IF NOT EXISTS ads_reports (day TEXT PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL)`); } catch {}
export const reports = (n = 14) => db.prepare(`SELECT * FROM ads_reports ORDER BY day DESC LIMIT ?`).all(Number(n) || 14);
if (process.env.NODE_ENV !== "test") { const t = setInterval(() => { reportTick().catch(() => {}); }, 15 * 60000); t.unref && t.unref(); }

router.post("/objects/:id/status", (req, res) => send(res, setAnyStatus(req.params.id, req.body?.status, req.body?.confirm === true, req.body?.actor)));
router.post("/adsets/:id/edit", (req, res) => send(res, editAdset(req.params.id, req.body?.patch || {}, req.body?.confirm === true, req.body?.actor)));
router.post("/ads/:id/edit", express.json({ limit: "12mb" }), (req, res) => send(res, editAd(req.params.id, req.body?.patch || {}, req.body?.confirm === true, req.body?.actor)));
router.get("/rules", (req, res) => soft(res, listRules().then(rows => ({ rows, templates: Object.fromEntries(Object.entries(RULE_TEMPLATES).map(([k, v]) => [k, v.need])) }))));
router.post("/rules", (req, res) => send(res, createRule(req.body?.spec, req.body?.confirm === true, req.body?.actor)));
router.post("/rules/:id", (req, res) => send(res, setRule(req.params.id, req.body?.status, req.body?.confirm === true, req.body?.actor)));
router.post("/posts", express.json({ limit: "12mb" }), (req, res) => send(res, publishPost(req.body?.spec, req.body?.confirm === true, req.body?.actor)));
router.get("/leadforms", (req, res) => soft(res, leadForms(req.query.page_id).then(rows => ({ rows }))));
router.get("/leads", (req, res) => soft(res, formLeads(req.query.form_id, req.query.page_id, req.query.limit).then(rows => ({ rows }))));
router.get("/breakdown", (req, res) => soft(res, breakdown(req.query).then(rows => ({ rows }))));
router.get("/reports", (req, res) => res.json({ ok: true, rows: reports() }));
router.post("/reports/now", (req, res) => send(res, dailyReport()));

// ═══════════ ＋ إضافة جوّا الموجود (مثل مدير الإعلانات) — كله بينعمل موقوف ═══════════
const DEST_KIND = { MESSENGER: "messages", WHATSAPP: "whatsapp", ON_POST: "engagement", ON_VIDEO: "video_views", ON_AD: "leads", WEBSITE: "traffic" };
const CAMP_KIND = { OUTCOME_ENGAGEMENT: "messages", OUTCOME_TRAFFIC: "traffic", OUTCOME_LEADS: "leads", OUTCOME_SALES: "sales" };
/** مجموعة إعلانية جديدة (+ إعلانها) جوّا حملة موجودة */
export async function addAdset(campaign_id, spec = {}, confirm, actor = "owner") {
  campaign_id = idOk(campaign_id, "رقم الحملة");
  const c = await graph(campaign_id, { fields: "id,name,objective,daily_budget,lifetime_budget,bid_strategy" });
  const cbo = !!(+c.daily_budget || +c.lifetime_budget);
  const sp = { ...spec, objective: spec.objective || CAMP_KIND[c.objective] || "messages", name: spec.name || c.name + " — مجموعة جديدة", ...(cbo ? { budget_level: "adset" } : {}) };
  const pl = planCampaign(sp), P = pl.payload;
  if (cbo) { delete P.adset.daily_budget; delete P.adset.lifetime_budget; delete P.adset.bid_strategy; }
  const summary = `＋ مجموعة جديدة بالحملة «${c.name}»: ${targetingAr(P.adset.targeting)}${cbo ? " (ميزانية الحملة)" : ` · ${sp.daily_budget}/يوم`}`;
  if (confirm !== true) throw needConfirm("إضافة المجموعة");
  return serial(async () => { const A = acct(), done = {}; try {
    await resolveCreative(P); P.adset.targeting = await resolveGeo(P.adset.targeting);
    done.adset_id = (await graph(`${A}/adsets`, { ...P.adset, campaign_id }, "POST")).id;
    done.creative_id = (await graph(`${A}/adcreatives`, P.creative, "POST")).id;
    done.ad_id = (await graph(`${A}/ads`, { ...P.ad, adset_id: done.adset_id, creative: { creative_id: done.creative_id } }, "POST")).id;
    const out = { ok: true, ...done, summary, status: "PAUSED" }; logAction(actor, "add_adset", summary, { campaign_id, spec: sp }, out, true); return out;
  } catch (e) { logAction(actor, "add_adset", summary, { campaign_id }, { error: e.message, partial: done }, false); throw E(e.message + (done.adset_id ? ` — الجزء اللي انعمل ضل موقوف: ${JSON.stringify(done)}` : ""), e.code || 502); } });
}
/** إعلان جديد جوّا مجموعة موجودة (نفس هدفها وصفحتها) */
export async function addAd(adset_id, spec = {}, confirm, actor = "owner") {
  adset_id = idOk(adset_id, "رقم المجموعة");
  const st = await graph(adset_id, { fields: "id,name,destination_type,promoted_object,campaign{objective}" });
  const page_id = String(spec.page_id || st.promoted_object?.page_id || ""); if (!/^\d+$/.test(page_id)) throw E("ما عرفت صفحة المجموعة — حدد page_id");
  const kind = spec.objective || DEST_KIND[st.destination_type] || CAMP_KIND[st.campaign?.objective] || "messages";
  const pl = planCampaign({ ...spec, page_id, objective: kind, daily_budget: 1, name: spec.name || st.name + " — إعلان جديد", ...(kind === "sales" ? { pixel_id: st.promoted_object?.pixel_id, link: spec.link } : {}) }), P = pl.payload;
  const summary = `＋ إعلان جديد بالمجموعة «${st.name}»${spec.cards ? " (كاروسيل)" : spec.video_id ? " (فيديو)" : ""}: «${String(spec.primary_text || "").slice(0, 60)}»`;
  if (confirm !== true) throw needConfirm("إضافة الإعلان");
  return serial(async () => { const A = acct(); try {
    await resolveCreative(P);
    const creative_id = (await graph(`${A}/adcreatives`, P.creative, "POST")).id;
    const ad_id = (await graph(`${A}/ads`, { ...P.ad, adset_id, creative: { creative_id } }, "POST")).id;
    const out = { ok: true, ad_id, creative_id, summary, status: "PAUSED" }; logAction(actor, "add_ad", summary, { adset_id, spec }, out, true); return out;
  } catch (e) { logAction(actor, "add_ad", summary, { adset_id }, { error: e.message }, false); throw e; } });
}
/** إعادة تسمية أي مستوى + جدولة/ميزانية الحملة */
export async function editCampaign(id, patch = {}, confirm, actor = "owner") {
  id = idOk(id, "رقم الحملة"); const body = {}, L = [];
  if (patch.name) { body.name = String(patch.name).slice(0, 120); L.push("الاسم ← " + body.name); }
  if (patch.stop_time !== undefined) { if (patch.stop_time && isNaN(Date.parse(patch.stop_time))) throw E("تاريخ النهاية غلط"); body.stop_time = patch.stop_time ? new Date(patch.stop_time).toISOString() : 0; L.push("النهاية ← " + (patch.stop_time || "بدون")); }
  if (patch.spend_cap != null) { const v = Number(patch.spend_cap); if (!(v >= 0)) throw E("سقف صرف الحملة غلط"); body.spend_cap = Math.round(v * 100); L.push(v ? `سقف الصرف ← ${v}$` : "بدون سقف صرف"); }
  if (!L.length) throw E("ما في إشي للتعديل"); const summary = `تعديل الحملة ${id}: ${L.join(" · ")}`;
  if (confirm !== true) throw needConfirm("تعديل الحملة");
  await graph(id, body, "POST"); const out = { ok: true, id, summary }; logAction(actor, "edit_campaign", summary, body, out, true); return out;
}
export async function renameObject(id, name, confirm, actor = "owner") {
  id = idOk(id); name = String(name || "").trim().slice(0, 120); if (!name) throw E("اكتب الاسم الجديد"); if (confirm !== true) throw needConfirm("إعادة التسمية");
  await graph(id, { name }, "POST"); const out = { ok: true, id, name, summary: `اسم ${id} ← ${name}` }; logAction(actor, "rename", out.summary, { id, name }, out, true); return out;
}

// ═══════════ 🧪 اختبار A/B: نسخة من المجموعة بمتغيّر واحد مختلف ═══════════
export async function abTest(adset_id, spec = {}, confirm, actor = "owner") {
  adset_id = idOk(adset_id, "رقم المجموعة"); const v = spec.variable;
  if (!["audience", "creative", "placement"].includes(v)) throw E("المتغيّر: audience أو creative أو placement");
  if (v === "audience" && !spec.targeting) throw E("اختبار الجمهور بده targeting للنسخة B");
  if (v === "creative" && !spec.primary_text && !spec.video_id && !spec.image_hash) throw E("اختبار الإعلان بده نص أو فيديو أو صورة للنسخة B");
  if (v === "placement" && !spec.placements && !spec.positions) throw E("اختبار أماكن الظهور بده placements أو positions");
  const summary = `🧪 اختبار A/B على المجموعة ${adset_id} — المتغيّر: ${{ audience: "الجمهور", creative: "الإعلان (نص/فيديو)", placement: "أماكن الظهور" }[v]} — النسخة B بتنعمل موقوفة`;
  if (confirm !== true) throw needConfirm("اختبار A/B");
  return serial(async () => { try {
    const cp = await graph(`${adset_id}/copies`, { deep_copy: true, status_option: "PAUSED", rename_options: { rename_suffix: " — B" } }, "POST");
    const b = String(cp.copied_adset_id || cp.id || ""); if (!b) throw E("فيسبوك ما رجّع رقم النسخة", 502);
    if (v === "audience") await graph(b, { targeting: await resolveGeo(buildTargeting(spec.targeting)) }, "POST");
    if (v === "placement") { const cur = (await graph(b, { fields: "targeting" })).targeting || {}; const t2 = buildTargeting({ placements: spec.placements, positions: spec.positions });
      for (const k of ["publisher_platforms", "facebook_positions", "instagram_positions", "messenger_positions", "audience_network_positions"]) { delete cur[k]; if (t2[k]) cur[k] = t2[k]; } await graph(b, { targeting: cur }, "POST"); }
    if (v === "creative") { const ads = await graphAll(`${b}/ads`, { fields: "id" }); for (const a of ads) await editAd(a.id, { primary_text: spec.primary_text, headline: spec.headline, video_id: spec.video_id, image_hash: spec.image_hash }, true, actor, true); }
    const out = { ok: true, a: adset_id, b, summary }; logAction(actor, "ab_test", summary, { adset_id, spec }, out, true); return out;
  } catch (e) { logAction(actor, "ab_test", summary, { adset_id }, { error: e.message }, false); throw e; } });
}
export async function abCompare(a, b, range = "7d") {
  const [ra, rb] = await Promise.all([insights({ level: "adset", id: idOk(a), range }), insights({ level: "adset", id: idOk(b), range })]);
  const pick = (r) => r[0] || { spend: 0, impressions: 0, ctr: 0, messages: 0, cost_per_message: null };
  const A = pick(ra), B = pick(rb); const win = A.cost_per_message != null && B.cost_per_message != null ? (A.cost_per_message <= B.cost_per_message ? "A" : "B") : null;
  return { a: { id: a, ...A }, b: { id: b, ...B }, winner: win, note: win ? `الفايز ${win} (تكلفة رسالة أقل)` : "لسا ما في رسائل كفاية للحكم — استنى 3–4 أيام" };
}

// ═══════════ 👁️ معاينات حقيقية من فيسبوك لكل مكان ظهور ═══════════
export const PREVIEW_FORMATS = { MOBILE_FEED_STANDARD: "فيسبوك موبايل", DESKTOP_FEED_STANDARD: "فيسبوك كمبيوتر", FACEBOOK_STORY_MOBILE: "ستوري فيسبوك", FACEBOOK_REELS_MOBILE: "ريلز فيسبوك", INSTAGRAM_STANDARD: "إنستغرام", INSTAGRAM_STORY: "ستوري إنستغرام", INSTAGRAM_REELS: "ريلز إنستغرام", MESSENGER_MOBILE_INBOX_MEDIA: "ماسنجر", MARKETPLACE_MOBILE: "ماركت بليس" };
export async function adPreviews(ad_id, formats) {
  ad_id = idOk(ad_id, "رقم الإعلان"); const F = list_(formats).filter(f => PREVIEW_FORMATS[f]); const use = F.length ? F : Object.keys(PREVIEW_FORMATS);
  const out = await Promise.all(use.map(f => graph(`${ad_id}/previews`, { ad_format: f }).then(j => ({ format: f, label: PREVIEW_FORMATS[f], html: j.data?.[0]?.body || "" }), e => ({ format: f, label: PREVIEW_FORMATS[f], error: e.message }))));
  return out;
}

// ═══════════ 🎯 البكسل + 💳 الفوترة + 📈 المقارنة ═══════════
export async function pixels() {
  const px = await graphAll(`${acct()}/adspixels`, { fields: "id,name,last_fired_time,is_unavailable,creation_time" });
  return Promise.all(px.map(async p => { let events = []; try { const st = await graph(`${p.id}/stats`, { aggregation: "event" }); const m = {}; for (const b of st.data || []) for (const d of b.data || []) m[d.value] = (m[d.value] || 0) + Number(d.count || 0); events = Object.entries(m).map(([k, v]) => ({ event: k, count: v })).sort((a, b) => b.count - a.count); } catch {}
    return { id: p.id, name: p.name, last_fired: p.last_fired_time || null, active: !p.is_unavailable && !!p.last_fired_time, events }; }));
}
const DISABLE = { 0: "", 1: "مخالفة سياسات الإعلانات", 2: "مراجعة نزاهة الإعلانات", 3: "دفعة فاشلة/مشكلة دفع", 4: "حساب مؤقت مغلق", 5: "مراجعة نشاط", 7: "إغلاق دائم", 8: "حساب غير نشط", 9: "إعادة نشاط" };
export async function billing() {
  const a = await graph(acct(), { fields: "name,currency,amount_spent,spend_cap,balance,account_status,disable_reason,funding_source_details,is_prepay_account,min_daily_budget,timezone_name,business{name}" });
  const c = (v) => v == null ? null : Math.round(Number(v)) / 100;
  return { name: a.name, business: a.business?.name || "", currency: a.currency, status: ACC_STATUS[a.account_status] || a.account_status, disable_reason: DISABLE[a.disable_reason] || (a.disable_reason ? String(a.disable_reason) : ""),
    spent: c(a.amount_spent), spend_cap: +a.spend_cap ? c(a.spend_cap) : null, remaining: +a.spend_cap ? c(+a.spend_cap - +a.amount_spent) : null, balance: c(a.balance), prepaid: !!a.is_prepay_account,
    funding: a.funding_source_details?.display_string || "", min_daily: c(a.min_daily_budget), timezone: a.timezone_name };
}
const PRESET_DAYS = { today: 1, yesterday: 1, "7d": 7, "14d": 14, "30d": 30, "90d": 90 };
const ymd = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
export async function compare(range = "7d", o = {}) {
  const D = 86400000, today = Date.now(); let since, until;
  if (o.since && o.until) { since = String(o.since); until = String(o.until); }
  else if (range === "yesterday") { since = until = ymd(today - D); }
  else { const n = PRESET_DAYS[range] || 7; until = ymd(today); since = ymd(today - (n - 1) * D); }
  const days = Math.round((Date.parse(until) - Date.parse(since)) / D) + 1, pu = new Date(Date.parse(since) - D).toISOString().slice(0, 10), ps = new Date(Date.parse(pu) - (days - 1) * D).toISOString().slice(0, 10);
  const tot = async (s, u) => { const r = await insights({ level: "account", since: s, until: u }); const x = r[0] || {}; return { spend: x.spend || 0, impressions: x.impressions || 0, reach: x.reach || 0, ctr: x.ctr || 0, messages: x.messages || 0, cost_per_message: x.cost_per_message ?? null }; };
  const [cur, prev] = await Promise.all([tot(since, until), tot(ps, pu)]);
  const delta = Object.fromEntries(Object.keys(cur).map(k => [k, prev[k] ? Math.round((cur[k] - prev[k]) / prev[k] * 1000) / 10 : null]));
  return { current: { since, until, ...cur }, previous: { since: ps, until: pu, ...prev }, delta };
}

router.post("/campaigns/:id/adsets", express.json({ limit: "12mb" }), (req, res) => send(res, addAdset(req.params.id, req.body?.spec || {}, req.body?.confirm === true, req.body?.actor)));
router.post("/adsets/:id/ads", express.json({ limit: "12mb" }), (req, res) => send(res, addAd(req.params.id, req.body?.spec || {}, req.body?.confirm === true, req.body?.actor)));
router.post("/campaigns/:id/edit", (req, res) => send(res, editCampaign(req.params.id, req.body?.patch || {}, req.body?.confirm === true, req.body?.actor)));
router.post("/objects/:id/rename", (req, res) => send(res, renameObject(req.params.id, req.body?.name, req.body?.confirm === true, req.body?.actor)));
router.post("/adsets/:id/abtest", (req, res) => send(res, abTest(req.params.id, req.body?.spec || {}, req.body?.confirm === true, req.body?.actor)));
router.get("/abtest", (req, res) => send(res, abCompare(req.query.a, req.query.b, req.query.range)));
router.get("/ads/:id/previews", (req, res) => send(res, adPreviews(req.params.id, req.query.formats).then(rows => ({ rows }))));
router.get("/pixels", (req, res) => soft(res, pixels().then(rows => ({ rows }))));
router.get("/billing", (req, res) => soft(res, billing()));
router.get("/compare", (req, res) => soft(res, compare(String(req.query.range || "7d"), req.query)));
router.get("/instagram", (req, res) => soft(res, Promise.resolve().then(() => graphAll(`${acct()}/instagram_accounts`, { fields: "id,username,profile_pic" })).then(rows => ({ rows }))));
router.get("/locales", (req, res) => soft(res, graph("search", { type: "adlocale", q: String(req.query.q || "") , limit: 20 }).then(j => ({ rows: (j.data || []).map(x => ({ key: x.key, name: x.name })) }))));

// ═════════════════════ 🧠 خدمات مازن (10) ═════════════════════
const D1 = 86400000;
const pagesAll = async () => (await pagesCatalog()).filter(p => /^\d+$/.test(p.page_id));
const pct = (a, b) => b ? r2(a / b * 100) : null;

// 1) 🎯 مركز إعادة الاستهداف: كل اللي راسلوا كل الصفحات
export async function retargetHub() {
  const now = Date.now(), pages = await pagesAll();
  const per = db.prepare(`SELECT page_id, page_name, COUNT(DISTINCT sender_id) n, MAX(created_at) last FROM messages WHERE direction='in' AND created_at >= ? GROUP BY page_id`).all(now - 365 * D1);
  const buyers = db.prepare(`SELECT COUNT(DISTINCT page_id || '_' || sender_id) n FROM orders WHERE status <> 'ملغي' AND created_at >= ?`).get(now - 365 * D1).n;
  const windows = [7, 30, 90, 180, 365].map(d => ({ days: d, people: db.prepare(`SELECT COUNT(DISTINCT page_id || '_' || sender_id) n FROM messages WHERE direction='in' AND created_at >= ?`).get(now - d * D1).n }));
  const notBought = db.prepare(`SELECT COUNT(*) n FROM (SELECT DISTINCT m.page_id, m.sender_id FROM messages m WHERE m.direction='in' AND m.created_at >= ? AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.page_id=m.page_id AND o.sender_id=m.sender_id AND o.status <> 'ملغي'))`).get(now - 365 * D1).n;
  let existing = []; try { existing = (await audiences()).filter(a => /راسلوا|messaged|مشترين/.test(a.name)); } catch {}
  return { pages: per.map(p => ({ page_id: p.page_id, name: p.page_name, people: p.n, last: p.last })), total_pages: pages.length, windows, buyers, messaged_not_bought: notBought, existing,
    note: "فيسبوك بيبني الجمهور من سجله هو (كل اللي راسلوا الصفحات) — أدق وأكبر من سجلنا، وما بتطلع ولا بيانات من عنا. المشترين بيطلعوا كأرقام مشفّرة بس." };
}
/** بيعمل الجماهير دفعة وحدة: كل اللي راسلوا كل الصفحات (365 و30 يوم) + المشترين — وبيجهّز مسودة حملة «راسلوا وما اشتروا» */
export async function buildRetarget(confirm, actor = "owner", o = {}) {
  const pages = (await pagesAll()).map(p => p.page_id); if (!pages.length) throw E("ما في صفحات");
  const days = Math.min(365, Math.max(1, Number(o.days) || 365));
  const mk = (d, nm) => ({ name: nm, prefill: 1, rule: { inclusions: { operator: "or", rules: [{ event_sources: pages.map(id => ({ id, type: "page" })), retention_seconds: d * 86400, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: "page_messaged" }] } }] } } });
  const plan = [mk(days, `مازن — كل اللي راسلوا كل الصفحات (${days} يوم)`), mk(30, "مازن — راسلوا آخر 30 يوم (ساخنين)")];
  const summary = `🎯 إعادة استهداف: جمهور «كل اللي راسلوا ${pages.length} صفحة» ${days} يوم + «آخر 30 يوم» + قائمة المشترين (للاستثناء)`;
  if (confirm !== true) throw needConfirm("بناء جماهير إعادة الاستهداف");
  return (async () => { const out = { ok: true, summary, created: [] };
    for (const pl of plan) { try { const id = (await graph(`${acct()}/customaudiences`, pl, "POST")).id; out.created.push({ id, name: pl.name }); } catch (e) { out.created.push({ name: pl.name, error: e.message }); } }
    try { const b = buyersHashes({ days: 365 }); if (b.valid >= 20) { const r = await createAudience({ kind: "buyers", days: 365, name: `مازن — كل المشترين (${b.valid})` }, true, actor); out.created.push({ id: r.id, name: `كل المشترين (${b.valid})`, buyers: true }); } else out.created.push({ name: "المشترين", skipped: `عددهم ${b.valid} (لازم 20+)` }); } catch (e) { out.created.push({ name: "المشترين", error: e.message }); }
    const all = out.created.find(c => c.id && /كل اللي راسلوا/.test(c.name)), buy = out.created.find(c => c.buyers);
    if (all) { out.draft = updateDraft("mazen", { objective: "messages", name: "إعادة استهداف — راسلوا وما اشتروا", targeting: { include_audiences: [all.id], ...(buy ? { exclude_audiences: [buy.id] } : {}), advantage: false } }); }
    logAction(actor, "retarget", summary, { pages: pages.length }, out, true); return out; })();
}

// 2) 💰 الربحية الحقيقية لكل حملة (ROAS، تكلفة الطلب، نسبة التحويل) — من ربط الإعلان بالطلب
export async function profitability(range = "30d", o = {}) {
  const d = await campaigns(range, o);
  return { range, totals: d.totals, campaigns: d.campaigns.filter(c => c.spend > 0).map(c => ({ id: c.id, name: c.name, spend: c.spend, messages: c.messages, orders: c.orders, revenue_jod: c.revenue, roas: c.roas, cost_per_order: c.cost_per_order, conversion: c.conv,
    verdict: c.orders >= 2 && c.roas >= 3 ? "🟢 رابحة — وسّعها" : c.orders && c.roas >= 1.5 ? "🟡 مقبولة" : c.spend >= 5 && !c.orders ? "🔴 بتصرف بدون طلبات" : "⚪ لسا بدري" })).sort((a, b) => (b.roas || 0) - (a.roas || 0)),
    note: "ROAS = إيراد الطلبات اللي إجت من الإعلان (بالدولار) ÷ الصرف. فوق 3 ممتاز لبضاعة هامشها عادي." };
}

// 3) 🎨 تقييم الإعلانات: رابح/خاسر/تعبان (هوك، CTR، تكلفة الرسالة، تكرار، اتجاه)
export async function creativeScores(range = "7d") {
  const n = PRESET_DAYS[range] || 7, today = Date.now(), cur = { since: ymd(today - (n - 1) * D1), until: ymd(today) }, prev = { since: ymd(today - (2 * n - 1) * D1), until: ymd(today - n * D1) };
  const F = "ad_id,ad_name,campaign_name,spend,impressions,reach,frequency,ctr,actions";
  const [a, b, list] = await Promise.all([graphAll(`${acct()}/insights`, { level: "ad", fields: F, use_unified_attribution_setting: true, time_range: cur }), graphAll(`${acct()}/insights`, { level: "ad", fields: F, use_unified_attribution_setting: true, time_range: prev }), adsList().catch(() => [])]);
  const P = new Map(b.map(x => [x.ad_id, x])), L = new Map(list.map(x => [x.id, x]));
  const rows = a.filter(x => Number(x.spend) > 0).map(x => { const m = act(x.actions, /^onsite_conversion\.messaging_conversation_started_7d$/), v3 = act(x.actions, /^video_view$/), sp = r2(x.spend), p = P.get(x.ad_id);
    const cpm = m ? r2(sp / m) : null, hook = +x.impressions ? r2(v3 / x.impressions * 100) : 0, ctrNow = r2(x.ctr), ctrPrev = p ? r2(p.ctr) : null, ad = L.get(x.ad_id) || {};
    return { ad_id: x.ad_id, name: x.ad_name, campaign: x.campaign_name, spend: sp, messages: m, cost_per_message: cpm, ctr: ctrNow, ctr_prev: ctrPrev, frequency: r2(x.frequency), hook_rate: hook, thumb: ad.thumb || "", text: (ad.text || "").slice(0, 120) }; });
  const ms = rows.filter(r => r.cost_per_message != null).map(r => r.cost_per_message).sort((x, y) => x - y), med = ms.length ? ms[Math.floor(ms.length / 2)] : null;
  for (const r of rows) { const tags = [];
    if (r.cost_per_message != null && med != null && r.cost_per_message <= med * 0.8 && r.messages >= 3) tags.push("🏆 رابح");
    if (r.spend >= 5 && !r.messages) tags.push("🔴 بيصرف بلا رسائل");
    else if (r.cost_per_message != null && med != null && r.cost_per_message >= med * 1.5) tags.push("🟠 غالي");
    if (r.frequency >= 3 || (r.ctr_prev && r.ctr < r.ctr_prev * 0.7)) tags.push("😴 تعبان (غيّر الفيديو/النص)");
    if (r.hook_rate && r.hook_rate < 15) tags.push("🎬 أول 3 ثواني ضعيفة");
    r.tags = tags.length ? tags : ["⚪ عادي"]; }
  return { range, median_cost_per_message: med, ads: rows.sort((x, y) => (x.cost_per_message ?? 99) - (y.cost_per_message ?? 99)) };
}

// 4) 📈 مستشار الميزانية: وين نزيد ووين نقص (بخطوات 20% مثل ما بينصح فيسبوك)
export async function budgetAdvisor(range = "7d") {
  const d = await campaigns(range), live = d.campaigns.filter(c => c.active && c.spend > 0), avgCpm = d.totals.cost_per_message, out = [];
  for (const c of live) { const b = c.daily_budget;
    if (c.orders >= 2 && c.roas >= 3 && b) out.push({ id: c.id, name: c.name, action: "زيادة", from: b, to: r2(Math.min(cfg().maxDaily, b * 1.2)), why: `ROAS ${c.roas} و${c.orders} طلبات — زيد 20% بس عشان ما يرجع للتعلّم` });
    else if (c.spend >= 5 && !c.messages) out.push({ id: c.id, name: c.name, action: "إيقاف", why: `صرف ${c.spend}$ بدون ولا رسالة` });
    else if (avgCpm && c.cost_per_message > avgCpm * 1.6 && c.spend >= 5) out.push({ id: c.id, name: c.name, action: "تخفيض", from: b, to: b ? r2(Math.max(1, b * 0.7)) : null, why: `تكلفة الرسالة ${c.cost_per_message}$ أعلى بكثير من معدل الحساب ${avgCpm}$` });
    else if (c.messages >= 10 && !c.orders) out.push({ id: c.id, name: c.name, action: "راجع العرض/الرد", why: `${c.messages} رسالة بدون طلب — المشكلة غالباً بالسعر أو رد البوت مش بالإعلان` }); }
  return { range, account_cost_per_message: avgCpm, recommendations: out, note: "التوصيات بس — التنفيذ ببطاقة موافقة." };
}

// 5) ⏰ أحسن ساعات وأيام: من فيسبوك (الرسائل حسب الساعة) + من البوت (متى الناس بتراسل وبتطلب)
export async function bestTimes(days = 14) {
  let ads = []; try { ads = (await graphAll(`${acct()}/insights`, { level: "account", fields: "spend,actions", breakdowns: "hourly_stats_aggregated_by_advertiser_time_zone", time_range: { since: ymd(Date.now() - (days - 1) * D1), until: ymd(Date.now()) }, use_unified_attribution_setting: true }))
    .map(x => { const m = act(x.actions, /^onsite_conversion\.messaging_conversation_started_7d$/), h = Number(String(x.hourly_stats_aggregated_by_advertiser_time_zone || "").slice(0, 2)); return { hour: h, spend: r2(x.spend), messages: m, cost_per_message: m ? r2(x.spend / m) : null }; }).sort((a, b) => a.hour - b.hour); } catch {}
  const since = Date.now() - days * D1, H = (col) => `CAST(strftime('%H', ${col}/1000 + 10800, 'unixepoch') AS INTEGER)`, W = (col) => `CAST(strftime('%w', ${col}/1000 + 10800, 'unixepoch') AS INTEGER)`;
  const msgH = db.prepare(`SELECT ${H("created_at")} h, COUNT(*) n FROM messages WHERE direction='in' AND created_at >= ? GROUP BY h`).all(since);
  const ordH = db.prepare(`SELECT ${H("created_at")} h, COUNT(*) n FROM orders WHERE status <> 'ملغي' AND created_at >= ? GROUP BY h`).all(since);
  const ordW = db.prepare(`SELECT ${W("created_at")} w, COUNT(*) n FROM orders WHERE status <> 'ملغي' AND created_at >= ? GROUP BY w`).all(since);
  const WD = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, ad: ads.find(a => a.hour === h) || null, messages_in: msgH.find(x => x.h === h)?.n || 0, orders: ordH.find(x => x.h === h)?.n || 0 }));
  const bestOrders = [...hours].sort((a, b) => b.orders - a.orders).slice(0, 3).map(h => h.hour), cheap = ads.filter(a => a.cost_per_message != null && a.messages >= 2).sort((a, b) => a.cost_per_message - b.cost_per_message).slice(0, 3).map(a => a.hour);
  return { days, hours, weekdays: WD.map((n, i) => ({ day: n, orders: ordW.find(x => x.w === i)?.n || 0 })), best_order_hours: bestOrders, cheapest_message_hours: cheap,
    note: "الجدولة بالساعة بتنفع مع الميزانية الكلية (lifetime) بس — وإلا استعملها لتوقيت الردود والعروض." };
}

// 6) 🗺️ المناطق: وين الطلبات الحقيقية مقابل وين بينصرف الإعلان
export async function geoPlanner(range = "30d") {
  const [f, t] = rangeMs(range);
  const ord = db.prepare(`SELECT COALESCE(NULLIF(TRIM(area),''),'غير محدد') area, COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE status <> 'ملغي' AND created_at >= ? AND created_at < ? GROUP BY area ORDER BY n DESC LIMIT 40`).all(f, t);
  let ads = []; try { ads = await breakdown({ by: "region", range }); } catch {}
  const totO = ord.reduce((x, r) => x + r.n, 0), totS = ads.reduce((x, r) => x + r.spend, 0);
  return { range, orders_by_area: ord.map(r => ({ area: r.area, orders: r.n, revenue: r2(r.s), share: pct(r.n, totO) })), spend_by_region: ads.map(r => ({ region: r.key, spend: r.spend, share: pct(r.spend, totS), messages: r.messages, cost_per_message: r.cost_per_message })),
    note: "قارن نسبة الطلبات بنسبة الصرف: منطقة طلباتها أعلى من صرفها = فرصة زيادة، والعكس = صرف ضايع." };
}

// 7) 💬 جودة الرسائل: كم رسالة بتصير طلب، من الإعلانات مقابل العضوي
export function messageQuality(range = "30d") {
  const [f, t] = rangeMs(range);
  const rows = db.prepare(`SELECT m.page_id, MAX(m.page_name) name, COUNT(DISTINCT m.sender_id) people,
      COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM ad_referrals r WHERE r.page_id=m.page_id AND r.sender_id=m.sender_id) THEN m.sender_id END) from_ads
    FROM messages m WHERE m.direction='in' AND m.created_at >= ? AND m.created_at < ? GROUP BY m.page_id`).all(f, t);
  const ord = new Map(db.prepare(`SELECT page_id, COUNT(DISTINCT sender_id) buyers FROM orders WHERE status <> 'ملغي' AND created_at >= ? AND created_at < ? GROUP BY page_id`).all(f, t).map(r => [r.page_id, r.buyers]));
  const adBuy = new Map(db.prepare(`SELECT o.page_id, COUNT(DISTINCT o.sender_id) n FROM orders o WHERE o.status <> 'ملغي' AND o.created_at >= ? AND o.created_at < ? AND EXISTS (SELECT 1 FROM ad_referrals r WHERE r.page_id=o.page_id AND r.sender_id=o.sender_id AND r.at <= o.created_at) GROUP BY o.page_id`).all(f, t).map(r => [r.page_id, r.n]));
  return { range, pages: rows.map(r => ({ page_id: r.page_id, name: r.name, people: r.people, buyers: ord.get(r.page_id) || 0, conversion: pct(ord.get(r.page_id) || 0, r.people), from_ads: r.from_ads, ad_buyers: adBuy.get(r.page_id) || 0, ad_conversion: pct(adBuy.get(r.page_id) || 0, r.from_ads) })).sort((a, b) => b.people - a.people),
    note: "إذا تحويل الإعلانات أقل بكثير من العضوي ⇒ الجمهور أو الوعد بالإعلان مش مطابق للعرض. إذا الاثنين واطيين ⇒ السعر أو رد البوت." };
}

// 8) 🚨 إنذارات فورية (كل ساعة): صرف غير طبيعي، تكلفة رسالة طارت، إعلان انرفض، مشكلة بالحساب
export async function anomalies() {
  const [t, w] = await Promise.all([campaigns("today"), campaigns("7d")]), out = [];
  if (!/شغّال/.test(t.account_status)) out.push({ key: "account", text: `🚨 الحساب الإعلاني: ${t.account_status} — الإعلانات واقفة!` });
  const hour = new Date(Date.now() + 3 * 3600000).getUTCHours(), pace = hour >= 6 ? t.totals.spend / Math.max(1, hour) * 24 : null, avg = w.totals.spend / 7;
  if (pace && avg > 0 && pace > avg * 1.8) out.push({ key: "pace", text: `⚠️ الصرف اليوم ماشي أسرع من العادة: متوقع ${r2(pace)}$ مقابل معدل ${r2(avg)}$ باليوم` });
  if (t.totals.cost_per_message && w.totals.cost_per_message && t.totals.messages >= 5 && t.totals.cost_per_message > w.totals.cost_per_message * 1.8) out.push({ key: "cpm", text: `⚠️ تكلفة الرسالة اليوم ${t.totals.cost_per_message}$ — ضعف معدل الأسبوع (${w.totals.cost_per_message}$)` });
  for (const c of t.campaigns) { if (c.configured === "شغّال" && /مرفوض|مشاكل|ناقص|مشكلة/.test(c.status)) out.push({ key: "c" + c.id, text: `🚫 «${c.name}»: ${c.status}` });
    if (c.spend >= 5 && !c.messages && c.active) out.push({ key: "z" + c.id, text: `🔴 «${c.name}» صرفت ${c.spend}$ اليوم بدون ولا رسالة` }); }
  return out;
}
export async function anomalyTick() {
  const c = cfg(); if (!c.token || !c.account || cooling()) return [];
  const day = ymd(Date.now()), list = await anomalies().catch(() => []);
  db.exec(`CREATE TABLE IF NOT EXISTS hq_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER DEFAULT 0, sig TEXT)`);
  for (const a of list) db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES (?,?,?,?,0,?)`).run("mazen", "mazen", a.text, Date.now(), `ads-alert|${day}|${a.key}`);
  for (const a of list) busEmit("ads.alert", { data: { key: a.key, text: String(a.text || "").slice(0, 300) }, source: "ads", key: `ads.alert|${day}|${a.key}` });
  return list;
}
if (process.env.NODE_ENV !== "test") { const t2 = setInterval(() => { anomalyTick().catch(() => {}); }, 60 * 60000); t2.unref && t2.unref(); }

// 9) 🔁 تشبّع الجمهور: التكرار بيطلع والوصول الجديد بينزل
export async function saturation() {
  const today = Date.now(), cur = { since: ymd(today - 6 * D1), until: ymd(today) }, prev = { since: ymd(today - 13 * D1), until: ymd(today - 7 * D1) }, F = "adset_id,adset_name,campaign_name,spend,reach,impressions,frequency,ctr";
  const [a, b] = await Promise.all([graphAll(`${acct()}/insights`, { level: "adset", fields: F, time_range: cur, use_unified_attribution_setting: true }), graphAll(`${acct()}/insights`, { level: "adset", fields: F, time_range: prev, use_unified_attribution_setting: true })]);
  const P = new Map(b.map(x => [x.adset_id, x]));
  return { adsets: a.filter(x => Number(x.spend) > 0).map(x => { const p = P.get(x.adset_id), fr = r2(x.frequency), rg = p && +p.reach ? r2((x.reach - p.reach) / p.reach * 100) : null;
    const lvl = fr >= 4 ? "🔴 مشبّع" : fr >= 2.5 && (rg == null || rg < 10) ? "🟠 قرّب يتشبّع" : "🟢 تمام";
    return { adset_id: x.adset_id, name: x.adset_name, campaign: x.campaign_name, frequency: fr, reach: +x.reach, reach_change: rg, ctr: r2(x.ctr), ctr_prev: p ? r2(p.ctr) : null, level: lvl,
      advice: lvl === "🟢 تمام" ? "" : "وسّع الجمهور (Advantage+ أو مناطق أكثر)، أو بدّل الفيديو، أو أعمل جمهور مشابه من المشترين" }; }).sort((x, y) => y.frequency - x.frequency) };
}

// 10) 🧠 ذاكرة مازن: التجارب والدروس (شو نفع وشو ما نفع) — بيرجعلها قبل أي اقتراح
try { db.exec(`CREATE TABLE IF NOT EXISTS ads_memory (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, ref TEXT)`); } catch {}
export function remember(kind, text, ref = "") {
  kind = ["lesson", "test", "idea", "rule"].includes(kind) ? kind : "lesson"; text = String(text || "").trim().slice(0, 600); if (!text) throw E("اكتب الملاحظة");
  db.prepare(`INSERT INTO ads_memory (at, kind, text, ref) VALUES (?,?,?,?)`).run(Date.now(), kind, text, String(ref || "").slice(0, 100)); return { ok: true };
}
export const recall = (n = 30) => db.prepare(`SELECT * FROM ads_memory ORDER BY id DESC LIMIT ?`).all(Number(n) || 30);

router.get("/retarget", (req, res) => soft(res, retargetHub()));
router.post("/retarget", (req, res) => send(res, buildRetarget(req.body?.confirm === true, req.body?.actor, req.body || {})));
router.get("/intel/profit", (req, res) => soft(res, profitability(String(req.query.range || "30d"), req.query)));
router.get("/intel/creatives", (req, res) => soft(res, creativeScores(String(req.query.range || "7d"))));
router.get("/intel/budget", (req, res) => soft(res, budgetAdvisor(String(req.query.range || "7d"))));
router.get("/intel/times", (req, res) => soft(res, bestTimes(Number(req.query.days) || 14)));
router.get("/intel/geo", (req, res) => soft(res, geoPlanner(String(req.query.range || "30d"))));
router.get("/intel/quality", (req, res) => { try { res.json({ ok: true, ...messageQuality(String(req.query.range || "30d")) }); } catch (e) { res.json({ ok: false, error: e.message }); } });
router.get("/intel/alerts", (req, res) => soft(res, anomalies().then(rows => ({ rows }))));
router.get("/intel/saturation", (req, res) => soft(res, saturation()));
router.get("/memory", (req, res) => res.json({ ok: true, rows: recall(50) }));
router.post("/memory", (req, res) => { try { res.json(remember(req.body?.kind, req.body?.text, req.body?.ref)); } catch (e) { res.status(400).json({ ok: false, error: e.message }); } });

// ═════════════════════ 🚀 أفضل ما عندي ═════════════════════
// 1) 📡 Conversions API للماسنجر: كل طلب حقيقي من البوت بيرجع لفيسبوك كـ Purchase مربوط بالزبون (page_id + PSID)
//    ⇒ فيسبوك بيتعلم مين بيشتري فعلاً (مش بس مين بيراسل) وبيجيب ناس شبههم. ولا رقم خام بيطلع (التلفون مشفّر SHA-256).
try { db.exec(`CREATE TABLE IF NOT EXISTS capi_sent (order_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, ok INTEGER NOT NULL, info TEXT)`); } catch {}
export const capiCfg = () => ({ dataset: String(process.env.META_DATASET_ID || "").trim(), on: process.env.META_CAPI !== "0" });
try { db.exec(`CREATE TABLE IF NOT EXISTS capi_datasets (page_id TEXT PRIMARY KEY, dataset_id TEXT, at INTEGER NOT NULL, error TEXT)`); } catch {}
/** Dataset الصفحة للماسنجر: فيسبوك بيعطيه تلقائياً عبر POST /{page}/dataset بتوكن الصفحة (أو بيرجّع الموجود) */
try { db.exec(`ALTER TABLE capi_datasets ADD COLUMN via TEXT`); } catch {}
async function postWithToken(tok, path, params = {}) {
  if (cooling()) throw Object.assign(E(coolMsg(), 429), { cooling: true });
  const body = new URLSearchParams(); for (const [k, v] of Object.entries(params)) body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v)); body.set("access_token", tok);
  const r = await _fetch(`https://graph.facebook.com/${GV}/${path}`, { method: "POST", body }); const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw E(metaErrorAr(j.error, r.status), 502); return j;
}
/** Dataset الحساب الإعلاني (البكسل الموجود، أو بنعمل واحد) — بديل لما الصفحة ما تسمح */
let _accDs = null;
async function accountDataset() {
  if (_accDs) return _accDs;
  const px = await graphAll(`${acct()}/adspixels`, { fields: "id,name" }).catch(() => []);
  if (px.length) return (_accDs = String(px[0].id));
  const r = await graph(`${acct()}/adspixels`, { name: "طلبات الماسنجر (مازن)" }, "POST"); return (_accDs = String(r.id));
}
/** Dataset الصفحة: (1) بتوكن مستخدم النظام (2) بتوكن البوت (3) Dataset الحساب الإعلاني — أول وحدة بتزبط */
export async function ensureDataset(page_id) {
  page_id = String(page_id);
  const env = capiCfg().dataset; if (env) return { dataset: env, via: "env" };
  const row = db.prepare(`SELECT * FROM capi_datasets WHERE page_id=?`).get(page_id);
  if (row?.dataset_id) return { dataset: row.dataset_id, via: row.via || "page" };
  if (row?.error && Date.now() - row.at < 30 * 60000) throw E(row.error);
  if (cooling()) throw Object.assign(E(coolMsg(), 429), { cooling: true });   // ما بنسجّل فشل بسبب التهدئة
  const errs = [], toks = [];
  try { await pageToken(page_id); if (_pageTok.map[page_id]) toks.push(["مستخدم النظام", _pageTok.map[page_id]]); } catch {}
  try { const { PAGES } = await import("../bot/brain.js"); const t = PAGES[page_id]?.PAGE_TOKEN; if (t && !toks.some(x => x[1] === t)) toks.push(["البوت", t]); } catch {}
  const save = (id, via) => { db.prepare(`INSERT OR REPLACE INTO capi_datasets (page_id, dataset_id, at, error, via) VALUES (?,?,?,NULL,?)`).run(page_id, id, Date.now(), via); return { dataset: id, via }; };
  for (const [lab, tok] of toks) {
    try { const r = await postWithToken(tok, `${page_id}/dataset`, {}); const id = String(r.id || r.dataset_id || ""); if (/^\d+$/.test(id)) return save(id, "page"); errs.push(lab + ": ما رجع رقم"); }
    catch (e) { if (e.cooling) throw e; errs.push(`${lab}: ${e.message}`); }
  }
  try { return save(await accountDataset(), "account"); }
  catch (e) { if (e.cooling) throw e; errs.push("حساب الإعلانات: " + e.message); }
  const msg = (toks.length ? "" : "ما في توكن للصفحة. ") + errs.join(" | ");
  db.prepare(`INSERT OR REPLACE INTO capi_datasets (page_id, dataset_id, at, error, via) VALUES (?,NULL,?,?,NULL)`).run(page_id, Date.now(), msg.slice(0, 600));
  throw E(msg);
}
export async function enableCapi() {
  if (cooling()) throw E(coolMsg() + " — جرّب «فعّل تلقائياً» بعدها.", 429);
  _accDs = null; db.prepare(`DELETE FROM capi_datasets WHERE dataset_id IS NULL`).run();   // إعادة محاولة الصفحات اللي فشلت
  const pages = (await pagesCatalog()).filter(p => /^\d+$/.test(p.page_id)), out = [];
  for (const p of pages) { try { const d = await ensureDataset(p.page_id); out.push({ page: p.name, dataset: d.dataset }); } catch (e) { out.push({ page: p.name, error: e.message }); } }
  return { ok: out.some(x => x.dataset), pages: out };
}
export function capiEvent(o) {
  const e164 = normalizeJoPhone(o.phone);
  return { event_name: "Purchase", event_time: Math.floor(Number(o.created_at) / 1000), event_id: "order-" + o.id, action_source: "business_messaging", messaging_channel: "messenger",
    user_data: { page_id: String(o.page_id), page_scoped_user_id: String(o.sender_id), ...(e164 ? { ph: [hashPhone(e164)] } : {}) },
    custom_data: { currency: "JOD", value: Math.round(Number(o.total || 0) * 100) / 100, order_id: String(o.id), content_name: String(o.order_string || "").slice(0, 100) } };
}
export async function capiTick(now = Date.now()) {
  const c = capiCfg(); if (!c.on || !cfg().token || cooling()) return { sent: 0, skipped: !c.on ? "مطفي" : "تهدئة/بدون توكن" };
  // بس الطلبات الأكيدة: مش ملغية، عمرها 30 دقيقة+ (فرصة للإلغاء)، وآخر 7 أيام (حد فيسبوك)
  const rows = db.prepare(`SELECT o.* FROM orders o LEFT JOIN capi_sent c ON c.order_id = o.id WHERE c.order_id IS NULL AND o.status NOT IN ('ملغي','ناقص') AND o.sender_id IS NOT NULL AND o.sender_id <> ''
      AND o.created_at <= ? AND o.created_at >= ? ORDER BY o.id LIMIT 300`).all(now - 30 * 60000, now - 7 * 86400000 + 3600000);
  if (!rows.length) return { sent: 0 };
  const byPage = new Map(); for (const o of rows) (byPage.get(o.page_id) || byPage.set(o.page_id, []).get(o.page_id)).push(o);
  let sent = 0; const errors = [];
  for (const [pid, list] of byPage) {
    let ds; try { ds = await ensureDataset(pid); } catch (e) { errors.push(e.message); continue; }
    try { const body = { data: list.map(capiEvent), partner_agent: "mysite-bot" };
      const r = ds.via === "page" ? await pagePost(pid, `${ds.dataset}/events`, body) : await graph(`${ds.dataset}/events`, body, "POST");
      const ins = db.prepare(`INSERT OR REPLACE INTO capi_sent (order_id, at, ok, info) VALUES (?,?,1,?)`); for (const o of list) ins.run(o.id, now, String(r.fbtrace_id || "")); sent += list.length;
    } catch (e) { errors.push(e.message); if (/قيمة مش مقبولة|Invalid/.test(e.message)) { const ins = db.prepare(`INSERT OR IGNORE INTO capi_sent (order_id, at, ok, info) VALUES (?,?,0,?)`); for (const o of list) ins.run(o.id, now, e.message.slice(0, 300)); } }
  }
  return { sent, ...(errors.length ? { error: [...new Set(errors)].join(" | ") } : {}) };
}
export function capiStatus() {
  const c = capiCfg(), s2 = db.prepare(`SELECT COUNT(*) n, SUM(ok) good, MAX(at) last FROM capi_sent`).get(), last = db.prepare(`SELECT info FROM capi_sent WHERE ok=0 ORDER BY at DESC LIMIT 1`).get();
  const ds = db.prepare(`SELECT page_id, dataset_id, error, via FROM capi_datasets`).all();
  const configured = !!c.dataset || ds.some(d => d.dataset_id);
  return { configured, enabled: c.on, dataset: c.dataset || null, datasets: ds, sent: s2.good || 0, failed: (s2.n || 0) - (s2.good || 0), last: s2.last || null, last_error: last?.info || ds.find(d => d.error)?.error || null,
    help: configured ? "" : "اكبس «فعّل تلقائياً» — بنطلب من فيسبوك Dataset لكل صفحة بتوكن الصفحة (ما في داعي تعمل إشي بإيدك). إذا فشل، فعّلها يدوي: Events Manager ← Data sources ← Dataset، وحط رقمه بـ META_DATASET_ID على Render." };
}
if (process.env.NODE_ENV !== "test") { const t3 = setInterval(() => { capiTick().catch(() => {}); }, 10 * 60000); t3.unref && t3.unref(); }

// 2) 📋 خطة اليوم: مازن بيجهّز الحركات (زيادة/تخفيض/إيقاف/تجديد إعلان) وانت بتوافق بكبسة
try { db.exec(`CREATE TABLE IF NOT EXISTS ads_plan (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, title TEXT NOT NULL, why TEXT, params TEXT, status TEXT NOT NULL DEFAULT 'pending', result TEXT, at INTEGER NOT NULL)`); } catch {}
export async function buildPlan(now = Date.now()) {
  const day = ymd(now); const exists = db.prepare(`SELECT COUNT(*) n FROM ads_plan WHERE day=?`).get(day).n; if (exists) return listPlan(day);
  const add = db.prepare(`INSERT INTO ads_plan (day, kind, target, title, why, params, at) VALUES (?,?,?,?,?,?,?)`);
  try { const b = await budgetAdvisor("7d");
    for (const r of b.recommendations) {
      if (r.action === "زيادة" || r.action === "تخفيض") add.run(day, "budget", r.id, `${r.action === "زيادة" ? "📈 زيد" : "📉 خفّض"} ميزانية «${r.name}» من $${r.from} لـ $${r.to}`, r.why, JSON.stringify({ daily: r.to }), now);
      else if (r.action === "إيقاف") add.run(day, "pause", r.id, `⏸️ وقّف «${r.name}»`, r.why, "{}", now);
      else add.run(day, "note", r.id, `🔎 «${r.name}»: ${r.action}`, r.why, "{}", now); } } catch {}
  try { const c = await creativeScores("7d");
    for (const a of c.ads.filter(x => x.tags.some(t => /تعبان|بلا رسائل/.test(t))).slice(0, 5))
      add.run(day, a.tags.some(t => /بلا رسائل/.test(t)) ? "pause_ad" : "note", a.ad_id, a.tags.some(t => /بلا رسائل/.test(t)) ? `⏸️ وقّف الإعلان «${a.name}»` : `🎬 جدّد الإعلان «${a.name}» (فيديو/نص جديد)`, a.tags.join(" "), "{}", now); } catch {}
  try { const s = await saturation(); for (const x of s.adsets.filter(x => /مشبّع/.test(x.level)).slice(0, 3)) add.run(day, "note", x.adset_id, `🔁 وسّع جمهور «${x.name}»`, `تكرار ${x.frequency}`, "{}", now); } catch {}
  return listPlan(day);
}
export const listPlan = (day = ymd(Date.now())) => ({ day, items: db.prepare(`SELECT * FROM ads_plan WHERE day=? ORDER BY id`).all(day).map(r => ({ ...r, params: JSON.parse(r.params || "{}") })) });
export async function decidePlan(id, approve, actor = "owner") {
  const it = db.prepare(`SELECT * FROM ads_plan WHERE id=?`).get(Number(id)); if (!it) throw E("البند مش موجود"); if (it.status !== "pending") throw E("انحسم قبل");
  if (!approve) { db.prepare(`UPDATE ads_plan SET status='skipped' WHERE id=?`).run(it.id); return { ok: true, status: "skipped" }; }
  const p = JSON.parse(it.params || "{}"); let r;
  if (it.kind === "budget") r = await setBudget(it.target, p.daily, true);
  else if (it.kind === "pause" || it.kind === "pause_ad") r = await setStatus(it.target, "PAUSED");
  else r = { ok: true, note: "ملاحظة — نفّذها مع مازن" };
  db.prepare(`UPDATE ads_plan SET status='done', result=? WHERE id=?`).run(JSON.stringify(r).slice(0, 500), it.id); logAction(actor, "plan", it.title, p, r, true);
  return { ok: true, status: "done", result: r };
}

// 3) 🗓️ تقرير الأسبوع الاستراتيجي (كل أحد الصبح بمحادثة مازن)
export async function weeklyReport() {
  const [w, prev, prof, q] = await Promise.all([campaigns("7d"), compare("7d"), profitability("7d").catch(() => null), Promise.resolve().then(() => messageQuality("7d")).catch(() => null)]);
  const t = w.totals, d = prev.delta, L = [];
  const ar = (x) => x == null ? "" : ` (${x > 0 ? "▲" : "▼"}${Math.abs(x)}%)`;
  L.push(`🗓️ تقرير الأسبوع — ${prev.current.since} ← ${prev.current.until}`);
  L.push(`💸 الصرف $${t.spend}${ar(d.spend)} · 💬 ${t.messages} رسالة${ar(d.messages)} · تكلفة الرسالة $${t.cost_per_message ?? "—"}${ar(d.cost_per_message)}`);
  L.push(`🛒 ${t.orders} طلب حقيقي من الإعلانات · ${t.revenue} د · ROAS ${t.roas ?? "—"} · تكلفة الطلب $${t.cost_per_order ?? "—"}`);
  if (prof) { const top = prof.campaigns.slice(0, 3); if (top.length) L.push("🏆 الأحسن: " + top.map(c => `«${c.name}» ROAS ${c.roas ?? "—"}`).join(" · "));
    const bad = prof.campaigns.filter(c => /🔴/.test(c.verdict)); if (bad.length) L.push("🔴 بتصرف بدون طلبات: " + bad.map(c => `«${c.name}» $${c.spend}`).join(" · ")); }
  if (q) { const low = q.pages.filter(p => p.from_ads >= 10 && (p.ad_conversion ?? 0) < 5); if (low.length) L.push("💬 تحويل ضعيف من الإعلانات: " + low.map(p => `${p.name} ${p.ad_conversion ?? 0}%`).join(" · ") + " — راجع العرض/رد البوت"); }
  const cs = capiStatus(); L.push(cs.configured ? `📡 أرسلنا ${cs.sent} طلب لفيسبوك (Conversions API) حتى يتعلم مين بيشتري` : "📡 ربط الطلبات بفيسبوك (Conversions API) لسا مش مفعّل — بيحسّن الاستهداف كثير");
  L.push("➡️ خطة الأسبوع الجاي: وسّع الرابح 20%، جدّد الإعلانات التعبانة، وجرّب إعادة استهداف «راسلوا وما اشتروا».");
  return { text: L.join("\n") };
}
let _wk = "";
async function weeklyTick(now = Date.now()) {
  const c = cfg(); if (!c.token || !c.account || cooling()) return; const l = new Date(now + 3 * 3600000), wk = ymd(now);
  if (l.getUTCDay() !== 0 || l.getUTCHours() < 10 || _wk === wk) return; _wk = wk;
  try { const r = await weeklyReport(); db.exec(`CREATE TABLE IF NOT EXISTS hq_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER DEFAULT 0, sig TEXT)`);
    db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES (?,?,?,?,0,?)`).run("mazen", "mazen", r.text, Date.now(), "ads-weekly|" + wk); } catch { _wk = ""; }
}
let _planDay = "";
async function planTick(now = Date.now()) { const c = cfg(); if (!c.token || !c.account || cooling()) return; const h = new Date(now + 3 * 3600000).getUTCHours(); if (h < 9 || _planDay === ymd(now)) return; _planDay = ymd(now);
  const p = await buildPlan(now).catch(() => null); if (!p || !p.items.length) return;
  try { db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES (?,?,?,?,0,?)`).run("mazen", "mazen", `📋 خطة اليوم جاهزة (${p.items.length} حركة) — افتح صفحة الإعلانات ← 📋 خطة اليوم ووافق بكبسة:\n` + p.items.map(i => "• " + i.title).join("\n"), Date.now(), "ads-plan|" + p.day); } catch {} }
if (process.env.NODE_ENV !== "test") { const t4 = setInterval(() => { weeklyTick().catch(() => {}); planTick().catch(() => {}); }, 20 * 60000); t4.unref && t4.unref(); }

router.get("/capi", (req, res) => res.json({ ok: true, ...capiStatus() }));
router.post("/capi/now", (req, res) => send(res, capiTick()));
router.post("/capi/enable", (req, res) => send(res, enableCapi()));
router.get("/plan", (req, res) => res.json({ ok: true, ...listPlan() }));
router.post("/plan/build", (req, res) => send(res, buildPlan()));
router.post("/plan/:id", (req, res) => send(res, decidePlan(req.params.id, req.body?.approve === true, req.body?.actor)));
router.get("/weekly", (req, res) => soft(res, weeklyReport()));
