// ═══════════════════════════════════════════════════════════
// 📋 متابعة الطلبات الناقصة — حملة بيطلقها المالك فقط
//
// 1) planCampaign: طلبات «ناقص» ليوم معيّن (توقيت عمّان)، مجمّعة لكل زبون
//    (page_id+sender_id). نافذة ميتا 24 ساعة من آخر رسالة **واردة** من
//    الزبون (جدول messages، وللواتساب جدول customer_last_inbound).
//    اللي برّا النافذة: «برّا 24 ساعة — ما انبعتلهم».
// 2) runCampaign: بعد تأكيد المالك بس، إرسال واحد بالثانية، وكل إرسال
//    بينسجّل بـ order_followups + followup_sends. النافذة بتنفحص مرة ثانية
//    قبل كل إرسال.
// 3) captureInbound: الزبون ردّ ⇒ الرد بينحفظ، بيتصنّف بالذكاء (ملخص+فئة)،
//    والبوت بيكمّل رده الطبيعي — بس الحالة بتصير «بانتظار مراجعة المالك».
// 4) أوامر المالك: رد يدوي / خلّي البوت يرد بتعليمات / أكمل الطلب / تجاهل.
//
// ⚠️ جدول followups القديم (تذكيرات) مختلف — هون order_followups.
// ═══════════════════════════════════════════════════════════
import { db, retryDb, logMessage, updateOrderStatus, getChatMessages } from "../db/database.js";
import { PAGES } from "./brain.js";
import { graphSend } from "./messenger.js";
import { aiComplete, aiJSON } from "./aiCore.js";
import { ammanDayRange, effectivePrices, trainingAddendum } from "./botTraining.js";

const H24 = 24 * 3600 * 1000;
const SAFETY = 10 * 60 * 1000;   // هامش أمان: منعتبر النافذة مسكّرة قبل 10 دقايق من نهايتها

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, order_id INTEGER, page_id TEXT, sender_id TEXT, channel TEXT,
      message TEXT, sent_at INTEGER, status TEXT, customer_reply TEXT, reply_at INTEGER, problem_summary TEXT, category TEXT,
      resolution TEXT, needs_review INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS followup_sends (
      id INTEGER PRIMARY KEY AUTOINCREMENT, followup_id INTEGER, kind TEXT, text TEXT, ok INTEGER, error TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS followup_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT, planned INTEGER, skipped INTEGER, sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0,
      status TEXT, actor TEXT, created_at INTEGER, finished_at INTEGER);
    CREATE TABLE IF NOT EXISTS customer_last_inbound (
      page_id TEXT, sender_id TEXT, at INTEGER, PRIMARY KEY (page_id, sender_id));
  `);
} catch (e) { console.error("followups tables:", e && e.message); }

export const CATEGORIES = { address: "العنوان", phone: "رقم التلفون", price: "السعر", quantity: "الكمية", changed_mind: "غيّر رأيه", other: "غير ذلك" };

// إرسال قابل للاستبدال بالاختبارات (الافتراضي: واجهات ميتا الحقيقية)
const transport = {
  async messenger(pageId, senderId, text) {
    const token = PAGES[pageId]?.PAGE_TOKEN;
    if (!token) return { ok: false, error: "ما في توكن للصفحة" };
    const ok = await graphSend(token, { recipient: { id: senderId }, messaging_type: "RESPONSE", message: { text: String(text).slice(0, 1900) } });
    return ok ? { ok: true } : { ok: false, error: "فشل إرسال ماسنجر" };
  },
  async whatsapp(pageId, to, text) {
    const { CONFIG } = await import("../config.js");
    if (!CONFIG.WHATSAPP_TOKEN || !CONFIG.WHATSAPP_PHONE_ID) return { ok: false, error: "واتساب مش مربوط" };
    try {
      const r = await fetch(`https://graph.facebook.com/${CONFIG.GRAPH_VERSION}/${CONFIG.WHATSAPP_PHONE_ID}/messages`, {
        method: "POST", headers: { Authorization: `Bearer ${CONFIG.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: String(text).slice(0, 4000) } }) });
      return r.ok ? { ok: true } : { ok: false, error: "واتساب HTTP " + r.status };
    } catch (e) { return { ok: false, error: e && e.message }; }
  }
};
export function setTransport(t) { Object.assign(transport, t || {}); }
let RATE_MS = 1000;
export function setRateMs(ms) { RATE_MS = Number(ms) || 0; }

const isWa = (o) => /wa\.me\//.test(String(o.messenger_url || "")) || /واتساب/.test(String(o.page_name || ""));

export function lastInboundAt(pageId, senderId) {
  const a = retryDb(() => db.prepare(`SELECT MAX(created_at) at FROM messages WHERE page_id=? AND sender_id=? AND direction='in'`).get(String(pageId), String(senderId)));
  const b = db.prepare(`SELECT at FROM customer_last_inbound WHERE page_id=? AND sender_id=?`).get(String(pageId), String(senderId));
  return Math.max(Number(a && a.at) || 0, Number(b && b.at) || 0);
}
export function inWindow(pageId, senderId, now = Date.now()) {
  const at = lastInboundAt(pageId, senderId);
  return { ok: !!at && now - at < H24 - SAFETY, at, hoursAgo: at ? Math.floor((now - at) / 3600000) : null };
}

function pageName(pageId, fallback) { return PAGES[pageId]?.name || fallback || "الصفحة"; }

/** رسالة المتابعة: قصيرة ومهذبة وباسم الصفحة — بدون أي سعر */
export function composeFollowup(pageId, order = {}) {
  const name = pageName(pageId, order.page_name);
  const what = String(order.order_string || "").trim();
  return `مرحبا 🌹 معك ${name}.\n` +
    (what ? `شفنا إنه طلبك (${what.slice(0, 80)}) ما كمل.` : "شفنا إنه طلبك ما كمل.") +
    ` في إشي وقّفك؟ (العنوان، رقم التلفون، الكمية، أو استفسار عن السعر) — احكيلنا ومنكمّله إلك 🙏`;
}

// ═══ 1) الخطة (بدون أي إرسال) ═══
export function planCampaign({ date } = {}, now = Date.now()) {
  const { from, to } = ammanDayRange(date, now);
  const rows = retryDb(() => db.prepare(`SELECT id, page_id, page_name, sender_id, order_string, total, messenger_url, created_at FROM orders
    WHERE status='ناقص' AND created_at BETWEEN ? AND ? ORDER BY created_at DESC`).all(from, to));
  const seen = new Map();
  for (const o of rows) { if (!o.sender_id) continue; const k = o.page_id + "_" + o.sender_id; if (!seen.has(k)) seen.set(k, o); }
  const eligible = [], skipped = [], already = [];
  for (const o of seen.values()) {
    const w = inWindow(o.page_id, o.sender_id, now);
    const item = { order_id: o.id, page_id: o.page_id, page: pageName(o.page_id, o.page_name), sender_id: o.sender_id,
      channel: isWa(o) ? "wa" : "messenger", order_string: o.order_string, last_in: w.at, hours_ago: w.hoursAgo };
    // نفس الطلب، أو نفس الزبون انبعتله متابعة من بداية هاليوم ⇒ ما منعيد
    const prev = db.prepare(`SELECT id FROM order_followups WHERE (order_id=? OR (page_id=? AND sender_id=? AND created_at >= ?)) AND status NOT IN ('failed','skipped','pending')`)
      .get(o.id, o.page_id, o.sender_id, from);
    if (prev) already.push({ ...item, reason: "انبعتله متابعة قبل" });
    else if (!w.ok) skipped.push({ ...item, reason: "برّا 24 ساعة — ما انبعتلهم" });
    else eligible.push({ ...item, message: composeFollowup(o.page_id, o) });
  }
  const day = new Date(to).toISOString().slice(0, 10);
  const summary = `متابعة الطلبات الناقصة (${day}): ${eligible.length} زبون رح ينبعتلهم، ${skipped.length} برّا 24 ساعة — ما انبعتلهم` +
    (already.length ? `، ${already.length} انبعتلهم قبل` : "") + `. (من ${rows.length} طلب ناقص)`;
  return { ok: true, day, from, to, orders: rows.length, eligible, skipped, already, summary };
}

let running = null;
export function campaignStatus() {
  const c = db.prepare(`SELECT * FROM followup_campaigns ORDER BY id DESC LIMIT 1`).get() || null;
  return { running: !!running, campaign: c };
}

async function sendLogged(f, text, kind) {
  const w = inWindow(f.page_id, f.sender_id);
  let r;
  if (!w.ok) r = { ok: false, error: "برّا 24 ساعة — ممنوع الإرسال (سياسة ميتا)", outside: true };
  else {
    try { r = f.channel === "wa" ? await transport.whatsapp(f.page_id, f.sender_id, text) : await transport.messenger(f.page_id, f.sender_id, text); }
    catch (e) { r = { ok: false, error: (e && e.message) || "فشل الإرسال" }; }
  }
  db.prepare(`INSERT INTO followup_sends (followup_id,kind,text,ok,error,at) VALUES (?,?,?,?,?,?)`).run(f.id || 0, kind, text, r.ok ? 1 : 0, r.error || null, Date.now());
  if (r.ok) logMessage({ page_id: f.page_id, page_name: pageName(f.page_id), sender_id: f.sender_id, direction: "out", body: (kind === "owner_reply" ? "👤 " : "📋 ") + text, created_at: Date.now() });
  return r;
}

// ═══ 2) التنفيذ (بعد تأكيد المالك فقط) ═══
export async function runCampaign({ date, confirm, actor = "owner" } = {}) {
  const plan = planCampaign({ date });
  if (!confirm) return { ...plan, confirm_required: true };
  if (running) return { ok: false, error: "في حملة شغّالة هلأ" };
  const cid = Number(db.prepare(`INSERT INTO followup_campaigns (day,planned,skipped,status,actor,created_at) VALUES (?,?,?,?,?,?)`)
    .run(plan.day, plan.eligible.length, plan.skipped.length, "running", String(actor), Date.now()).lastInsertRowid);
  const results = [];
  running = (async () => {
    let sent = 0, failed = 0;
    for (let i = 0; i < plan.eligible.length; i++) {
      const e = plan.eligible[i];
      if (i && RATE_MS) await new Promise(r => setTimeout(r, RATE_MS));
      const fid = Number(db.prepare(`INSERT INTO order_followups (campaign_id,order_id,page_id,sender_id,channel,message,status,created_at) VALUES (?,?,?,?,?,?,?,?)`)
        .run(cid, e.order_id, e.page_id, e.sender_id, e.channel, e.message, "pending", Date.now()).lastInsertRowid);
      const r = await sendLogged({ ...e, id: fid }, e.message, "campaign");
      db.prepare(`UPDATE order_followups SET status=?, sent_at=?, resolution=? WHERE id=?`)
        .run(r.ok ? "sent" : (r.outside ? "skipped" : "failed"), r.ok ? Date.now() : null, r.ok ? null : r.error, fid);
      r.ok ? sent++ : failed++;
      results.push({ followup_id: fid, order_id: e.order_id, ok: r.ok, error: r.error || null });
    }
    db.prepare(`UPDATE followup_campaigns SET sent=?, failed=?, status='done', finished_at=? WHERE id=?`).run(sent, failed, Date.now(), cid);
  })().finally(() => { running = null; });
  return { ...plan, campaign_id: cid, started: true, done: running, results };
}

// ═══ 3) التقاط رد الزبون ═══
function heuristicCategory(t) {
  const s = String(t || "");
  if (/عنوان|منطق[هة]|وين|موقع|شارع|حي /.test(s)) return "address";
  if (/رقم|تلفون|موبايل|جوال|هاتف/.test(s)) return "phone";
  if (/غالي|سعر|بكم|خصم|ارخص|أرخص|مصاري/.test(s)) return "price";
  if (/كمي[هة]|كيلو|نصي[هة]|عبو[هة]|واحد[هة]? بس/.test(s)) return "quantity";
  if (/ما بدي|مش حاب|غيرت رأيي|غيّرت|بلاش|بعدين|لا شكرا/.test(s)) return "changed_mind";
  return "other";
}
export async function classifyReply(text, ctx = {}) {
  const prompt = `زبون عنده طلب ناقص على صفحة «${ctx.page || ""}» (${ctx.order || ""}). سألناه شو اللي وقّفه، وردّ:\n«${String(text).slice(0, 800)}»\n` +
    `صنّف المشكلة. أعد JSON فقط: {"summary":"<ملخص عربي قصير جداً (≤ 12 كلمة) للمشكلة>","category":"address|phone|price|quantity|changed_mind|other"}`;
  let j = null; try { const r = await aiJSON(prompt, { maxTokens: 200 }); j = r && r.ok ? r.data : null; } catch { j = null; }
  const category = j && CATEGORIES[j.category] ? j.category : heuristicCategory(text);
  const summary = (j && typeof j.summary === "string" && j.summary.trim()) ? j.summary.trim().slice(0, 160) : `${CATEGORIES[category]}: ${String(text).slice(0, 80)}`;
  return { summary, category, ai: !!(j && j.summary) };
}

/** من المعالج: كل رسالة واردة. ما بيوقف رد البوت الطبيعي. */
export function captureInbound({ page_id, sender_id, text, at = Date.now() } = {}) {
  if (!page_id || !sender_id) return null;
  try {
    db.prepare(`INSERT INTO customer_last_inbound (page_id,sender_id,at) VALUES (?,?,?) ON CONFLICT(page_id,sender_id) DO UPDATE SET at=excluded.at`)
      .run(String(page_id), String(sender_id), at);
    const f = db.prepare(`SELECT * FROM order_followups WHERE page_id=? AND sender_id=? AND status IN ('sent','replied','answered') AND sent_at >= ? ORDER BY id DESC LIMIT 1`)
      .get(String(page_id), String(sender_id), at - 3 * H24);
    if (!f || !String(text || "").trim()) return null;
    const reply = (f.customer_reply ? f.customer_reply + "\n" : "") + String(text).slice(0, 1000);
    db.prepare(`UPDATE order_followups SET customer_reply=?, reply_at=?, status='replied', needs_review=1 WHERE id=?`).run(reply, at, f.id);
    const o = db.prepare(`SELECT order_string FROM orders WHERE id=?`).get(f.order_id) || {};
    return classifyReply(reply, { page: pageName(f.page_id), order: o.order_string }).then(c => {
      db.prepare(`UPDATE order_followups SET problem_summary=?, category=? WHERE id=?`).run(c.summary, c.category, f.id);
      return { followup_id: f.id, ...c };
    }).catch(e => { console.error("followup classify:", e && e.message); return null; });
  } catch (e) { console.error("followup capture:", e && e.message); return null; }
}

// ═══ 4) قائمة المالك + أوامره ═══
export function listFollowups({ status } = {}) {
  const rows = db.prepare(`SELECT f.*, o.order_string, o.total, o.status AS order_status, o.phone, o.area, o.page_name FROM order_followups f
    LEFT JOIN orders o ON o.id=f.order_id ${status ? "WHERE f.status=?" : "WHERE f.status NOT IN ('pending')"} ORDER BY f.needs_review DESC, COALESCE(f.reply_at, f.sent_at, f.created_at) DESC LIMIT 200`)
    .all(...(status ? [status] : []));
  return rows.map(r => {
    const last = db.prepare(`SELECT direction, body, created_at FROM messages WHERE page_id=? AND sender_id=? ORDER BY id DESC LIMIT 1`).get(r.page_id, r.sender_id);
    const w = inWindow(r.page_id, r.sender_id);
    return { id: r.id, order_id: r.order_id, page: pageName(r.page_id, r.page_name), page_id: r.page_id, sender_id: r.sender_id, channel: r.channel,
      order: r.order_string, total: r.total, order_status: r.order_status, status: r.status, needs_review: !!r.needs_review,
      customer_reply: r.customer_reply, problem_summary: r.problem_summary, category: r.category, category_label: CATEGORIES[r.category] || null,
      resolution: r.resolution, sent_at: r.sent_at, reply_at: r.reply_at, last_message: last || null, in_window: w.ok, hours_since_inbound: w.hoursAgo };
  });
}
const getF = (id) => db.prepare(`SELECT * FROM order_followups WHERE id=?`).get(Number(id));

export async function ownerReply(id, text) {
  const f = getF(id); if (!f) return { ok: false, error: "المتابعة مش موجودة" };
  const t = String(text || "").trim(); if (!t) return { ok: false, error: "شو الرد؟" };
  const r = await sendLogged(f, t, "owner_reply");
  if (!r.ok) return { ok: false, error: r.error, outside: !!r.outside };
  db.prepare(`UPDATE order_followups SET status='answered', needs_review=0, resolution=? WHERE id=?`).run("رد المالك: " + t.slice(0, 200), f.id);
  return { ok: true, sent: t, summary: `انبعت الرد لزبون ${pageName(f.page_id)}` };
}

/** البوت بيكتب الرد حسب تعليمات المالك (بدون اختراع أسعار) — dry=true للمعاينة بس */
export async function botReply(id, instruction, { dry = false } = {}) {
  const f = getF(id); if (!f) return { ok: false, error: "المتابعة مش موجودة" };
  const ins = String(instruction || "").trim(); if (!ins) return { ok: false, error: "شو التعليمات؟" };
  if (!dry && !inWindow(f.page_id, f.sender_id).ok) return { ok: false, error: "برّا 24 ساعة — ممنوع الإرسال (سياسة ميتا)", outside: true };
  const page = PAGES[f.page_id] || {};
  const prices = Object.entries(effectivePrices(f.page_id)).map(([k, v]) => `${k}: ${v} دينار`).join("، ") || "غير متوفرة";
  const convo = (getChatMessages(f.page_id, f.sender_id) || []).slice(-10).map(m => `${m.direction === "in" ? "الزبون" : "نحن"}: ${String(m.body).slice(0, 300)}`).join("\n");
  const o = db.prepare(`SELECT order_string, total FROM orders WHERE id=?`).get(f.order_id) || {};
  const prompt = `أنت موظف مبيعات صفحة «${page.name || ""}» (أجبان/منتجات أردنية) وبتحكي بلهجة أردنية دافية ومختصرة.\n` +
    `الأسعار الرسمية الحالية فقط: ${prices}.${trainingAddendum(f.page_id)}\n` +
    `طلب الزبون الناقص: ${o.order_string || "—"}.\nمشكلته حسب رده: ${f.problem_summary || f.customer_reply || "غير معروفة"}.\n` +
    `آخر المحادثة:\n${convo || "—"}\n\nتعليمات المدير لهالرد: «${ins}»\n` +
    `اكتب رسالة واحدة قصيرة للزبون (سطرين بالكثير) تنفّذ تعليمات المدير. ممنوع تذكر أي سعر غير الأسعار الرسمية أو اللي بالتعليمات، وممنوع تعد بإشي مش بالتعليمات. اكتب الرسالة بس.`;
  const r = await aiComplete(prompt, { maxTokens: 300, temperature: 0.4 });
  const text = r && r.ok ? String(r.text || "").trim().replace(/^["«]|["»]$/g, "") : "";
  if (!text) return { ok: false, error: "الذكاء ما كتب رد" + (r && r.error ? ` (${r.error})` : "") };
  if (dry) return { ok: true, preview: text };
  const s = await sendLogged(f, text, "bot_reply");
  if (!s.ok) return { ok: false, error: s.error, preview: text };
  db.prepare(`UPDATE order_followups SET status='answered', needs_review=0, resolution=? WHERE id=?`).run(`البوت رد حسب «${ins.slice(0, 120)}»: ${text.slice(0, 200)}`, f.id);
  return { ok: true, sent: text, summary: `البوت رد على زبون ${pageName(f.page_id)}: «${text}»` };
}

export function completeOrder(id) {
  const f = getF(id); if (!f) return { ok: false, error: "المتابعة مش موجودة" };
  if (f.order_id) updateOrderStatus(f.order_id, "جديد");
  db.prepare(`UPDATE order_followups SET status='resolved', needs_review=0, resolution='الطلب اكتمل (جديد)' WHERE id=?`).run(f.id);
  return { ok: true, summary: `الطلب #${f.order_id} صار «جديد»` };
}
export function ignoreFollowup(id) {
  const f = getF(id); if (!f) return { ok: false, error: "المتابعة مش موجودة" };
  db.prepare(`UPDATE order_followups SET status='ignored', needs_review=0, resolution='تجاهل' WHERE id=?`).run(f.id);
  return { ok: true, summary: `تجاهلنا متابعة #${f.id}` };
}

/** أمر واحد من الصوت/النص: followup_reply {followup_id, text | instruction} */
export async function followupReply({ followup_id, text, instruction } = {}) {
  if (text && String(text).trim()) return ownerReply(followup_id, text);
  if (instruction && String(instruction).trim()) return botReply(followup_id, instruction);
  return { ok: false, error: "بدي نص الرد أو تعليمات للبوت" };
}
