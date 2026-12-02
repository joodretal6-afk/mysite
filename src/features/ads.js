// ═══════════════════════════════════════════════════════════
// 📣 إعلانات فيسبوك (Meta Marketing API): الحملات، الصرف، الرسائل، وتكلفة الطلب الحقيقية من طلبات البوت.
// 🔐 المفتاح ما بيتخزّن بالكود: META_ADS_TOKEN و META_AD_ACCOUNT_ID من إعدادات السيرفر (Render).
// 💸 ولا قرش بينصرف بدون المدير: التشغيل وتغيير الميزانية بدهم تأكيد صريح، والنسخ الجديدة بتنعمل موقوفة،
//    وفي سقف يومي (META_ADS_MAX_DAILY بالدولار، افتراضي 30).
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "ads";
export const title = "إعلانات فيسبوك";
export const icon = "📣";
export const router = Router();
router.use(express.json());

const GV = "v21.0";
const TZ = 3 * 3600000, DAY = 864e5;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
export const cfg = () => {
  const acc = String(process.env.META_AD_ACCOUNT_ID || "").trim();
  return { token: String(process.env.META_ADS_TOKEN || "").trim(), account: acc ? (acc.startsWith("act_") ? acc : "act_" + acc) : "", maxDaily: Number(process.env.META_ADS_MAX_DAILY) || 30 };
};
let _fetch = (...a) => fetch(...a);
export const _setFetch = (f) => { _fetch = f; };   // للاختبار

async function graph(path, params = {}, method = "GET") {
  const { token } = cfg(); if (!token) throw Object.assign(new Error("الإعلانات مش مربوطة — حط META_ADS_TOKEN بإعدادات السيرفر"), { code: 503 });
  const u = new URL(`https://graph.facebook.com/${GV}/${path}`); const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) (method === "GET" ? u.searchParams : body).set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  (method === "GET" ? u.searchParams : body).set("access_token", token);
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await _fetch(u.toString(), { method, body: method === "GET" ? undefined : body, signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw Object.assign(new Error(j.error?.error_user_msg || j.error?.message || `خطأ من فيسبوك (${r.status})`), { code: 502 });
    return j;
  } finally { clearTimeout(tm); }
}

const PRESET = { today: "today", yesterday: "yesterday", "7d": "last_7d", "30d": "last_30d" };
const rangeMs = (range, now = Date.now()) => { const d0 = Math.floor((now + TZ) / DAY) * DAY - TZ; return range === "yesterday" ? [d0 - DAY, d0] : range === "7d" ? [d0 - 6 * DAY, d0 + DAY] : range === "30d" ? [d0 - 29 * DAY, d0 + DAY] : [d0, d0 + DAY]; };
const act = (actions, re) => (actions || []).filter(a => re.test(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);

export async function account() {
  const { account: A } = cfg(); if (!A) throw Object.assign(new Error("رقم الحساب الإعلاني ناقص (META_AD_ACCOUNT_ID)"), { code: 503 });
  const a = await graph(A, { fields: "name,account_status,currency,timezone_name,amount_spent,spend_cap,business{name}" });
  return { id: a.id, name: a.name, business: a.business?.name || "", status: a.account_status === 1 ? "شغّال" : "موقوف/مشكلة (" + a.account_status + ")", currency: a.currency };
}

// الحملات + أداؤها + ربطها بطلبات البوت الحقيقية (حسب الصفحة اللي الحملة بتروّج إلها)
export async function campaigns(range = "today") {
  const { account: A } = cfg(); const preset = PRESET[range] || "today";
  const [list, ins, sets] = await Promise.all([
    graph(`${A}/campaigns`, { fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,created_time", limit: 100 }),
    graph(`${A}/insights`, { level: "campaign", fields: "campaign_id,spend,impressions,clicks,ctr,cpm,actions", date_preset: preset, limit: 200 }),
    graph(`${A}/adsets`, { fields: "campaign_id,daily_budget,promoted_object,status", limit: 300 })
  ]);
  const insBy = new Map((ins.data || []).map(i => [i.campaign_id, i]));
  const pageBy = new Map(), setBudget = new Map();
  for (const s of sets.data || []) { if (s.promoted_object?.page_id && !pageBy.has(s.campaign_id)) pageBy.set(s.campaign_id, String(s.promoted_object.page_id)); if (s.daily_budget && s.status !== "DELETED") setBudget.set(s.campaign_id, (setBudget.get(s.campaign_id) || 0) + Number(s.daily_budget)); }
  const [f, t] = rangeMs(range);
  const ordersBy = new Map(db.prepare(`SELECT page_id, page_name, COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE created_at >= ? AND created_at < ? AND status <> 'ملغي' GROUP BY page_id`).all(f, t).map(r => [String(r.page_id), r]));
  const rows = (list.data || []).map(c => {
    const i = insBy.get(c.id) || {}, page = pageBy.get(c.id) || null, spend = r2(i.spend);
    const msgs = act(i.actions, /^onsite_conversion\.messaging_conversation_started_7d$/);   // نوع واحد بس (كانوا نوعين ⇒ عدّ مضاعف)
    const budget = c.daily_budget ? Number(c.daily_budget) / 100 : setBudget.has(c.id) ? setBudget.get(c.id) / 100 : null;
    return { id: c.id, name: c.name, status: c.effective_status || c.status, active: (c.effective_status || c.status) === "ACTIVE", objective: c.objective, daily_budget: budget, budget_level: c.daily_budget ? "campaign" : "adset",
      page_id: page, spend, impressions: Number(i.impressions || 0), clicks: Number(i.clicks || 0), ctr: r2(i.ctr), cpm: r2(i.cpm), messages: msgs, cost_per_message: msgs ? r2(spend / msgs) : null };
  });
  // توزيع طلبات كل صفحة على حملاتها حسب الصرف ⇒ تكلفة الطلب
  const spendByPage = new Map(); for (const r of rows) if (r.page_id) spendByPage.set(r.page_id, (spendByPage.get(r.page_id) || 0) + r.spend);
  for (const r of rows) { const o = r.page_id && ordersBy.get(r.page_id), ps = spendByPage.get(r.page_id) || 0;
    r.page_name = o?.page_name || null; r.orders = o && ps > 0 ? r2(o.c * r.spend / ps) : 0; r.revenue = o && ps > 0 ? r2(o.s * r.spend / ps) : 0; r.cost_per_order = r.orders > 0 ? r2(r.spend / r.orders) : null; }
  rows.sort((a, b) => (b.active - a.active) || b.spend - a.spend);
  const tot = rows.reduce((s, r) => ({ spend: s.spend + r.spend, messages: s.messages + r.messages, orders: s.orders + r.orders, revenue: s.revenue + r.revenue }), { spend: 0, messages: 0, orders: 0, revenue: 0 });
  return { range, campaigns: rows, totals: { spend: r2(tot.spend), messages: tot.messages, orders: r2(tot.orders), revenue: r2(tot.revenue), cost_per_order: tot.orders ? r2(tot.spend / tot.orders) : null } };
}

// اقتراحات من الأرقام فقط (ما بتنفّذ إشي لحالها)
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
  const each = Math.max(100, Math.round(v * 100 / sets.length)); for (const s of sets) await graph(s.id, { daily_budget: each }, "POST");
  return { ok: true, level: "adset", adsets: sets.length, daily_budget: v };
}

// نسخة جديدة من حملة ناجحة — بتنعمل موقوفة دايماً
export async function duplicate(id) {
  if (!/^\d+$/.test(String(id))) throw Object.assign(new Error("رقم حملة غلط"), { code: 400 });
  const r = await graph(`${id}/copies`, { status_option: "PAUSED", deep_copy: true, rename_options: { rename_suffix: " — نسخة" } }, "POST");
  return { ok: true, new_id: r.copied_campaign_id || r.id || null, status: "PAUSED" };
}

const send = (res, p) => p.then(j => res.json({ ok: true, ...j })).catch(e => res.status(e.code || 500).json({ ok: false, error: e.message, needConfirm: !!e.needConfirm }));
router.get("/status", (req, res) => { const c = cfg(); if (!c.token || !c.account) return res.json({ ok: true, connected: false, missing: [!c.token && "META_ADS_TOKEN", !c.account && "META_AD_ACCOUNT_ID"].filter(Boolean) }); send(res, account().then(a => ({ connected: true, account: a, max_daily: c.maxDaily }))); });
router.get("/campaigns", (req, res) => send(res, campaigns(String(req.query.range || "today")).then(d => ({ ...d, suggestions: suggest(d) }))));
router.post("/campaigns/:id/status", (req, res) => send(res, setStatus(req.params.id, req.body?.status, req.body?.confirm === true)));
router.post("/campaigns/:id/budget", (req, res) => send(res, setBudget(req.params.id, req.body?.daily, req.body?.confirm === true)));
router.post("/campaigns/:id/duplicate", (req, res) => send(res, duplicate(req.params.id)));
