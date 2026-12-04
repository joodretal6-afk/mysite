// ═══════════════════════════════════════════════════════════
// 🌱 النمو بلس (growth-plus) — 10 أدوات تسويق ونمو فوق البيانات الحقيقية
// قراءة فقط من: orders, messages, coupons, reviews, inventory, product_costs,
// marketing_calendar, product_videos (لو موجودة). ما في أي إرسال للزباين —
// كل الرسائل مسودات، المالك هو اللي بينسخها وبيبعتها بنفسه.
// لا يكرر وحدة الإعلانات (ads) ولا المبيعات بلس.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "growth-plus";
export const title = "النمو بلس";
export const icon = "🌱";

const H = 3600e3, D = 24 * H, TZ = 3 * H;
const DONE = "تم التسليم", CANCEL = "ملغي";
const r1 = x => Math.round(x * 10) / 10;
const pct = (a, b) => b ? r1(100 * a / b) : null;
const hasTable = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);
const hasCol = (t, c) => { try { return db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c); } catch { return false; } };
const jDay = t => new Date(t + TZ).toISOString().slice(0, 10);
const DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const normPhone = p => String(p || "").replace(/\D/g, "").slice(-9);
const maskPhone = p => { const n = normPhone(p); return n ? "•••" + n.slice(-3) : null; };
const norm = s => String(s || "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").toLowerCase();

function parseItems(s) {
  const out = [];
  String(s || "").split("+").forEach(part => {
    const p = part.trim(); if (!p) return;
    const m = p.match(/(.+?)\s*\((\d+)\s*([^)]*)/);
    if (m) out.push({ name: m[1].trim(), qty: parseInt(m[2], 10) || 1 });
    else { const m2 = p.match(/^(\d+)\s+(.+)$/); out.push(m2 ? { name: m2[2].trim(), qty: +m2[1] } : { name: p, qty: 1 }); }
  });
  return out;
}

const INTENT = ["بكم", "قديش", "سعر", "السعر", "اسعار", "كم سعر", "بدي", "اطلب", "توصيل", "متوفر", "كيلو", "عرض"];
const OBJECTIONS = {
  "السعر غالي": { k: ["غالي", "غاليه", "ارخص", "خصم", "نزل", "كثير عليه"], reply: "بنفهمك 🙏 السعر عنا لأن البضاعة طازة ومضمونة، وإذا أخدت كمية أكبر بنعطيك سعر أحسن. شو الكمية اللي بتناسبك؟" },
  "التوصيل/المنطقة": { k: ["توصيل", "بتوصلو", "بعيد", "اجره", "اجرة", "منطقه", "منطقتي"], reply: "بنوصل لعندك 🚚 والدفع عند الاستلام. احكيلي منطقتك بالضبط وبحكيلك وقت التوصيل وأجرته." },
  "الثقة/الجودة": { k: ["مضمون", "اصلي", "طازه", "جوده", "نوعيه", "تجربه", "مالح"], reply: "حقك تتأكد 👍 الدفع عند الاستلام، افحص الطلب قبل ما تدفع. وفي زباين كثير رجعوا طلبوا مرة ثانية." },
  "بعدين/بفكر": { k: ["بعدين", "بفكر", "بشوف", "مش هلا", "الشهر الجاي", "راتب", "بكرا"], reply: "ولا يهمك 🌸 بحجزلك الطلب وبنبعته بالوقت اللي بناسبك، بس احكيلي اليوم." },
  "الكمية/الوزن": { k: ["اقل", "نص كيلو", "حبه", "صغير", "كميه قليله", "الحد الادنى"], reply: "في عنا أحجام مختلفة، احكيلي قديش بدك وبرتبلك أنسب خيار." }
};

// 1) 👻 صائد المحادثات الضايعة — ناس سألوا بنيّة شراء وما طلبوا
export function ghostChats(now = Date.now(), days = 14) {
  const since = now - days * D;
  const conv = db.prepare(`SELECT page_id, MAX(page_name) page_name, sender_id, COUNT(*) n, MAX(created_at) last_at,
    GROUP_CONCAT(CASE WHEN direction='in' THEN body END, ' | ') txt FROM messages WHERE created_at >= ? GROUP BY page_id, sender_id`).all(since);
  const buyers = new Set(db.prepare("SELECT page_id||'_'||sender_id k FROM orders WHERE created_at >= ?").all(since - 7 * D).map(r => r.k));
  const items = [];
  for (const c of conv) {
    if (buyers.has(c.page_id + "_" + c.sender_id)) continue;
    const t = norm(c.txt);
    const hits = INTENT.filter(k => t.includes(norm(k)));
    if (!hits.length) continue;
    const ageH = (now - c.last_at) / H;
    const score = r1(hits.length * 10 + Math.min(c.n, 20) + (ageH < 48 ? 20 : ageH < 120 ? 10 : 0));
    items.push({ page: c.page_name || c.page_id, page_id: c.page_id, sender_id: c.sender_id, messages: c.n, hours_ago: r1(ageH), signals: hits, score,
      draft: "مرحبا 🌸 شفنا إنك سألت عن منتجاتنا وما لحقنا نكمّل معك. لسا العرض موجود والدفع عند الاستلام — بتحب أجهزلك الطلب؟" });
  }
  items.sort((a, b) => b.score - a.score);
  const byPage = {};
  items.forEach(i => { byPage[i.page] = (byPage[i.page] || 0) + 1; });
  return { days, conversations: conv.length, lost: items.length, lost_pct: pct(items.length, conv.length), by_page: byPage, items: items.slice(0, 80),
    note: conv.length ? null : "ما في رسائل مسجّلة بهالفترة — البيانات ناقصة" };
}

// 2) 🧱 منجم الاعتراضات — شو اللي بيوقّف الزبون، وهل عم يزيد
export function objections(now = Date.now(), days = 30) {
  const cur = db.prepare("SELECT page_name, body FROM messages WHERE direction='in' AND created_at >= ?").all(now - days * D);
  const prev = db.prepare("SELECT body FROM messages WHERE direction='in' AND created_at >= ? AND created_at < ?").all(now - 2 * days * D, now - days * D);
  const count = rows => { const o = {}; for (const [name, def] of Object.entries(OBJECTIONS)) o[name] = rows.filter(r => { const t = norm(r.body); return def.k.some(k => t.includes(norm(k))); }).length; return o; };
  const a = count(cur), b = count(prev);
  const list = Object.keys(OBJECTIONS).map(name => ({ objection: name, count: a[name], prev: b[name], change_pct: b[name] ? r1(100 * (a[name] - b[name]) / b[name]) : null,
    share: pct(a[name], cur.length), suggested_reply: OBJECTIONS[name].reply })).sort((x, y) => y.count - x.count);
  return { days, inbound: cur.length, items: list, note: cur.length ? null : "ما في رسائل واردة بهالفترة" };
}

// 3) ⏳ محادثات معلّقة — آخر رسالة من الزبون وما حدا رد
export function unanswered(now = Date.now(), days = 7) {
  const rows = db.prepare(`SELECT m.page_id, m.page_name, m.sender_id, m.body, m.created_at FROM messages m
    JOIN (SELECT page_id, sender_id, MAX(id) mid FROM messages WHERE created_at >= ? GROUP BY page_id, sender_id) x ON x.mid = m.id
    WHERE m.direction = 'in'`).all(now - days * D);
  const items = rows.map(r => ({ page: r.page_name || r.page_id, sender_id: r.sender_id, snippet: String(r.body || "").slice(0, 120), waiting_h: r1((now - r.created_at) / H),
    level: (now - r.created_at) > 24 * H ? "عالي" : (now - r.created_at) > 2 * H ? "متوسط" : "منخفض" })).sort((a, b) => b.waiting_h - a.waiting_h);
  return { days, waiting: items.length, over_24h: items.filter(i => i.waiting_h > 24).length, items: items.slice(0, 80) };
}

// 4) 🎟️ صحة الكوبونات — كوبونات ميتة، ونسبة الطلبات اللي ذكرت كود
export function coupons(now = Date.now(), days = 60) {
  if (!hasTable("coupons")) return { items: [], note: "جدول الكوبونات غير موجود" };
  const list = db.prepare("SELECT code,type,value,active,uses,created_at FROM coupons").all();
  const orders = db.prepare("SELECT order_string,total,status FROM orders WHERE created_at >= ?").all(now - days * D);
  const items = list.map(c => {
    const ord = orders.filter(o => norm(o.order_string).includes(norm(c.code)));
    const ageD = c.created_at ? r1((now - c.created_at) / D) : null;
    let verdict = "شغّال";
    if (c.active && !c.uses && ageD != null && ageD > 14) verdict = "ميت — احذفه أو غيّر العرض";
    else if (!c.active) verdict = "موقوف";
    else if (c.type === "percent" && c.value >= 25) verdict = "خصم كبير — راقب الهامش";
    return { code: c.code, type: c.type === "percent" ? "%" : "د.أ", value: c.value, active: !!c.active, uses: c.uses || 0, age_days: ageD,
      orders_mentioning: ord.length, delivered_value: r1(ord.filter(o => o.status === DONE).reduce((s, o) => s + (o.total || 0), 0)), verdict };
  }).sort((a, b) => b.uses - a.uses);
  return { coupons: list.length, dead: items.filter(i => i.verdict.startsWith("ميت")).length, total_uses: items.reduce((s, i) => s + i.uses, 0), items,
    note: list.length ? null : "ما في كوبونات مسجّلة — جرّب كوبون لصفحة واحدة وقيس" };
}

// 5) ⭐ مصنع الشهادات — تقييمات حلوة جاهزة كمنشور (بدون أسماء أو أرقام)
export function testimonials(now = Date.now(), days = 120) {
  if (!hasTable("reviews")) return { items: [], note: "جدول التقييمات غير موجود" };
  const rows = db.prepare("SELECT page_name, rating, comment, created_at FROM reviews WHERE created_at >= ? ORDER BY created_at DESC").all(now - days * D);
  const good = rows.filter(r => r.rating >= 4 && String(r.comment || "").trim().length >= 6);
  const bad = rows.filter(r => r.rating && r.rating <= 2);
  const byPage = {};
  rows.forEach(r => { const p = r.page_name || "صفحة"; (byPage[p] ||= { page: p, n: 0, sum: 0, low: 0 }); byPage[p].n++; byPage[p].sum += r.rating || 0; if (r.rating <= 2) byPage[p].low++; });
  const clean = s => String(s).replace(/\+?\d[\d\s-]{6,}/g, "").trim();
  return { reviews: rows.length, avg: rows.length ? r1(rows.reduce((s, r) => s + (r.rating || 0), 0) / rows.length) : null,
    pages: Object.values(byPage).map(p => ({ page: p.page, reviews: p.n, avg: r1(p.sum / p.n), low: p.low })),
    items: good.slice(0, 30).map(r => ({ page: r.page_name, rating: r.rating, date: jDay(r.created_at), quote: clean(r.comment),
      post_draft: `⭐`.repeat(r.rating) + `\n"${clean(r.comment)}"\n— من زباينا الكرام 💛\nاطلب هلأ والدفع عند الاستلام 🚚` })),
    complaints: bad.slice(0, 20).map(r => ({ page: r.page_name, rating: r.rating, date: jDay(r.created_at), comment: clean(r.comment || "") })),
    note: rows.length ? null : "ما في تقييمات مسجّلة بهالفترة" };
}

// 6) 📅 فجوات تقويم المحتوى — أيام بدون نشر بالأسبوعين الجايين، مقابل أنشط أيام الرسائل
export function calendarGaps(now = Date.now(), days = 14) {
  const msgs = db.prepare("SELECT created_at FROM messages WHERE direction='in' AND created_at >= ?").all(now - 56 * D);
  const dow = Array(7).fill(0); msgs.forEach(m => dow[new Date(m.created_at + TZ).getUTCDay()]++);
  const has = hasTable("marketing_calendar");
  const planned = has ? db.prepare("SELECT day, COUNT(*) n FROM marketing_calendar WHERE day >= ? AND day <= ? GROUP BY day").all(jDay(now), jDay(now + days * D)) : [];
  const pmap = Object.fromEntries(planned.map(p => [p.day, p.n]));
  const maxDow = Math.max(1, ...dow);
  const out = [];
  for (let i = 0; i < days; i++) {
    const t = now + i * D, d = jDay(t), w = new Date(t + TZ).getUTCDay();
    out.push({ day: d, weekday: DAYS[w], posts: pmap[d] || 0, activity_index: msgs.length ? Math.round(100 * dow[w] / maxDow) : null,
      gap: !(pmap[d] > 0), priority: !(pmap[d] > 0) && dow[w] / maxDow >= 0.7 ? "عالي" : !(pmap[d] > 0) ? "متوسط" : "منخفض" });
  }
  return { days, calendar_table: has, planned_days: out.filter(o => !o.gap).length, gaps: out.filter(o => o.gap).length,
    best_weekdays: dow.map((n, i) => ({ d: DAYS[i], n })).sort((a, b) => b.n - a.n).slice(0, 3).map(x => x.d), items: out,
    note: has ? (msgs.length ? null : "ما في رسائل كافية لقياس النشاط") : "جدول التقويم غير موجود (افتح استوديو التسويق مرة)" };
}

// 7) 📦 قائمة الدفع — أصناف مخزونها عالي ومبيعاتها نازلة (روّج إلها هلأ)
export function pushList(now = Date.now()) {
  const rows = db.prepare("SELECT order_string, created_at FROM orders WHERE status != ? AND created_at >= ?").all(CANCEL, now - 28 * D);
  const cur = {}, prev = {};
  rows.forEach(o => parseItems(o.order_string).forEach(i => { const m = o.created_at >= now - 14 * D ? cur : prev; m[i.name] = (m[i.name] || 0) + i.qty; }));
  const inv = hasTable("inventory") ? db.prepare("SELECT product, stock, low FROM inventory").all() : [];
  const invMap = Object.fromEntries(inv.map(i => [i.product, i]));
  const names = new Set([...Object.keys(cur), ...Object.keys(prev), ...inv.map(i => i.product)]);
  const items = [...names].map(n => {
    const c = cur[n] || 0, p = prev[n] || 0, st = invMap[n]?.stock;
    const daily = c / 14;
    const cover = st != null ? (daily ? r1(st / daily) : null) : null;
    const trend = p ? r1(100 * (c - p) / p) : (c ? null : 0);
    let action = "عادي";
    if (st != null && st > 0 && (cover == null || cover > 30) && (trend == null || trend <= -20 || c === 0)) action = "روّج فوراً — مخزون راكد";
    else if (trend != null && trend >= 30) action = "صاعد — زوّد المحتوى عنه";
    else if (st != null && invMap[n] && st <= invMap[n].low && c > 0) action = "لا تروّج — المخزون قليل";
    return { product: n, last14: c, prev14: p, trend_pct: trend, stock: st ?? null, days_cover: cover, action };
  }).sort((a, b) => (b.action.startsWith("روّج") - a.action.startsWith("روّج")) || ((b.stock || 0) - (a.stock || 0)));
  return { products: items.length, push: items.filter(i => i.action.startsWith("روّج")).length, items,
    note: inv.length ? null : "ما في مخزون مسجّل — الترتيب حسب المبيعات بس" };
}

// 8) 🎬 فجوة الفيديو — صفحات بتبيع بدون فيديوهات، وتحويل الصفحات اللي عندها فيديو مقابل بدون
export function videoGaps(now = Date.now(), days = 30) {
  const has = hasTable("product_videos");
  const vids = has ? db.prepare("SELECT page_id, COUNT(*) n FROM product_videos WHERE active=1 GROUP BY page_id").all() : [];
  const vmap = Object.fromEntries(vids.map(v => [v.page_id, v.n]));
  const chat = db.prepare("SELECT page_id, MAX(page_name) page_name, COUNT(DISTINCT sender_id) n FROM messages WHERE created_at >= ? GROUP BY page_id").all(now - days * D);
  const ord = db.prepare("SELECT page_id, MAX(page_name) page_name, COUNT(DISTINCT sender_id) b, COUNT(*) o FROM orders WHERE created_at >= ? AND status != ? GROUP BY page_id").all(now - days * D, CANCEL);
  const omap = Object.fromEntries(ord.map(o => [o.page_id, o]));
  const ids = new Set([...chat.map(c => c.page_id), ...ord.map(o => o.page_id)]);
  const cmap = Object.fromEntries(chat.map(c => [c.page_id, c]));
  const vidAsk = db.prepare("SELECT page_id, COUNT(*) n FROM messages WHERE direction='in' AND created_at >= ? AND (body LIKE '%فيديو%' OR body LIKE '%صوره%' OR body LIKE '%صورة%' OR body LIKE '%شكله%') GROUP BY page_id").all(now - days * D);
  const amap = Object.fromEntries(vidAsk.map(a => [a.page_id, a.n]));
  const items = [...ids].map(id => { const c = cmap[id], o = omap[id];
    return { page: c?.page_name || o?.page_name || id, videos: vmap[id] || 0, chatters: c?.n || 0, buyers: o?.b || 0, conv: c?.n ? pct(o?.b || 0, c.n) : null, asked_for_media: amap[id] || 0,
      action: !(vmap[id] > 0) ? ((amap[id] || 0) > 0 ? "عالي" : "متوسط") : "منخفض" }; }).sort((a, b) => b.asked_for_media - a.asked_for_media);
  const avg = arr => { const v = arr.filter(x => x.conv != null); return v.length ? r1(v.reduce((s, x) => s + x.conv, 0) / v.length) : null; };
  return { days, videos_table: has, with_video_conv: avg(items.filter(i => i.videos > 0)), without_video_conv: avg(items.filter(i => !i.videos)), items,
    note: has ? null : "جدول الفيديوهات غير موجود — افتح صفحة الفيديوهات مرة" };
}

// 9) 🤝 سفراء الماركة — أوفى الزباين + مسودة طلب ترشيح (رقم مخفي)
export function ambassadors(now = Date.now(), days = 180) {
  const rows = db.prepare("SELECT page_name, sender_id, phone, total, status, created_at FROM orders WHERE created_at >= ? AND status = ?").all(now - days * D, DONE);
  const m = {};
  rows.forEach(o => { const k = normPhone(o.phone) || ("s:" + o.sender_id); (m[k] ||= { phone: o.phone, page: o.page_name, n: 0, value: 0, last: 0 }); m[k].n++; m[k].value += o.total || 0; m[k].last = Math.max(m[k].last, o.created_at); });
  let low = new Set();
  if (hasTable("reviews")) low = new Set(db.prepare("SELECT phone FROM reviews WHERE rating <= 2").all().map(r => normPhone(r.phone)).filter(Boolean));
  const items = Object.entries(m).filter(([k, c]) => c.n >= 3 && !low.has(k)).map(([, c]) => ({ customer: maskPhone(c.phone) || "زبون ماسنجر", page: c.page, orders: c.n, value: r1(c.value),
    days_since_last: r1((now - c.last) / D),
    draft: "أهلين 💛 إنت من أغلى زباينا وشكراً على ثقتك. إذا عندك حدا من أهلك أو جيرانك بحب الجبنة/المنظفات الأصلية، ابعتلنا رقمه أو خليه يحكي معنا باسمك، وإلك هدية بطلبك الجاي 🎁" }))
    .sort((a, b) => b.orders - a.orders || b.value - a.value);
  return { days, delivered_customers: Object.keys(m).length, ambassadors: items.length, share_pct: pct(items.length, Object.keys(m).length), items: items.slice(0, 50) };
}

// 10) 🧮 حاسبة نقطة التعادل للتسويق — قديش بتقدر تصرف على الطلب الواحد
export function breakeven({ spend = 0, cpm_orders = null } = {}, now = Date.now()) {
  const rows = db.prepare("SELECT order_string,total,status FROM orders WHERE created_at >= ?").all(now - 60 * D);
  const closed = rows.filter(o => o.status === DONE || o.status === CANCEL);
  const delivered = rows.filter(o => o.status === DONE);
  const aov = delivered.length ? delivered.reduce((s, o) => s + (o.total || 0), 0) / delivered.length : null;
  const dRate = closed.length ? delivered.length / closed.length : null;
  const costs = Object.fromEntries(db.prepare("SELECT product,cost FROM product_costs").all().map(c => [c.product, c.cost]));
  let measured = 0, rev = 0, cogs = 0;
  delivered.forEach(o => { const it = parseItems(o.order_string); if (!it.length || !it.every(i => costs[i.name] != null)) return; measured++; rev += o.total || 0; cogs += it.reduce((s, i) => s + costs[i.name] * i.qty, 0); });
  const margin = rev ? (rev - cogs) / rev : null;
  const maxCpo = aov != null && margin != null && dRate != null ? r1(aov * margin * dRate) : null;
  spend = Math.max(0, +spend || 0);
  const need = maxCpo ? Math.ceil(spend / maxCpo) : null;
  const missing = [];
  if (aov == null) missing.push("ما في طلبات مسلّمة");
  if (margin == null) missing.push("تكاليف الأصناف ناقصة (product_costs)");
  if (dRate == null) missing.push("ما في طلبات مغلقة لحساب نسبة التسليم");
  return { aov: aov != null ? r1(aov) : null, gross_margin_pct: margin != null ? r1(100 * margin) : null, delivery_rate_pct: dRate != null ? r1(100 * dRate) : null,
    measured_orders: measured, max_cost_per_order: maxCpo, spend, orders_needed_to_break_even: need,
    expected_orders: cpm_orders != null ? +cpm_orders : null, missing };
}

export const FEATURES = { ghosts: ghostChats, objections, unanswered, coupons, testimonials, calendar: calendarGaps, push: pushList, videos: videoGaps, ambassadors };

export const router = Router();
for (const [k, fn] of Object.entries(FEATURES))
  router.get("/" + k, (req, res) => { try { res.json({ ok: true, ...fn(Date.now(), req.query.days ? Math.max(1, Math.min(365, +req.query.days)) : undefined) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
router.get("/breakeven", (req, res) => { try { res.json({ ok: true, ...breakeven({ spend: req.query.spend }) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
router.post("/breakeven", (req, res) => { try { res.json({ ok: true, ...breakeven(req.body || {}) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });

// اشتراك اختياري بالناقل: عدّاد خفيف للطلبات الجديدة اليوم (بدون أي إرسال)
let started = false; const live = { since: Date.now(), orders: 0 };
export async function start() {
  if (started) return true; started = true;
  try { const bus = await import("./bus.js"); bus.on("order.created", () => { live.orders++; }); } catch {}
  return true;
}
router.get("/live", (_req, res) => res.json({ ok: true, ...live }));

export default { slug, title, icon, router, start };
