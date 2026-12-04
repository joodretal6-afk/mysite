// ═══════════════════════════════════════════════════════════
// 🚀 علاقات العملاء بلس (crm-plus) — 10 إضافات ما بتخطر عالبال
//  ما بتكرر الموجود (churn/CLV/VIP/next-buy/lost/dna/objections).
//  كل شي من جداول حقيقية: orders, messages, reviews, service_tickets.
//  🔴 ولا رسالة بتنبعث تلقائياً — مسودات بس، والمالك بيبعث بإيده.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "crm-plus";
export const title = "علاقات العملاء بلس";
export const icon = "🚀";
export const router = Router();

const DAY = 86400000;
const CANCEL = "ملغي";
const now = () => Date.now();

db.exec(`CREATE TABLE IF NOT EXISTS crm_plus_done (
  feature TEXT, sender_id TEXT, at INTEGER, PRIMARY KEY (feature, sender_id))`);

function hasTable(t) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
}
function doneSet(feature) {
  const rows = db.prepare("SELECT sender_id FROM crm_plus_done WHERE feature=? AND at>=?").all(feature, now() - 14 * DAY);
  return new Set(rows.map(r => r.sender_id));
}
const r1 = n => Math.round(n * 10) / 10;
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const maskPhone = p => { const s = String(p || ""); return s.length > 3 ? "•••" + s.slice(-3) : (s ? "•••" : ""); };
const firstItem = os => String(os || "").split("+")[0].replace(/\(.*/, "").trim();

function customers() {
  const rows = db.prepare(`SELECT id, page_id, page_name, sender_id, order_string, total, area, phone, status, created_at
    FROM orders WHERE sender_id IS NOT NULL AND sender_id<>'' ORDER BY created_at`).all();
  const m = new Map();
  for (const o of rows) {
    if (!m.has(o.sender_id)) m.set(o.sender_id, { sender_id: o.sender_id, page_name: o.page_name, page_id: o.page_id, orders: [], cancels: 0 });
    const c = m.get(o.sender_id);
    if (o.status === CANCEL) c.cancels++; else c.orders.push(o);
    c.area = o.area || c.area;
  }
  return m;
}

// 1) 🥈 مصنع الطلبية الثانية — أهم لحظة بعمر الزبون
export function secondOrder() {
  const done = doneSet("second"); const t = now(); const out = [];
  let one = 0, two = 0;
  for (const c of customers().values()) {
    if (c.orders.length >= 2) two++;
    if (c.orders.length !== 1) continue;
    one++;
    const o = c.orders[0]; const age = Math.floor((t - o.created_at) / DAY);
    if (age < 5 || age > 45 || done.has(c.sender_id)) continue;
    const item = firstItem(o.order_string);
    out.push({ sender_id: c.sender_id, page_name: c.page_name, days_since: age, first_order: o.order_string, total: o.total,
      priority: age >= 10 && age <= 25 ? "عالي" : "عادي",
      draft: `مرحبا 🌸 إن شاء الله عجبك ${item || "الطلب"} اللي أخذته قبل ${age} يوم؟ إذا بدك نجهزلك طلبية ثانية بس احكيلنا وبنوصلك لعند الباب 🚚` });
  }
  out.sort((a, b) => (a.priority === "عالي" ? 0 : 1) - (b.priority === "عالي" ? 0 : 1) || a.days_since - b.days_since);
  const conv = one + two ? r1(100 * two / (one + two)) : null;
  return { conversion_pct: conv, one_timers: one, repeaters: two, list: out.slice(0, 100) };
}

// 2) 📅 مصفوفة الأفواج الشهرية — مين برجع بعد شهر/شهرين/ثلاث
export function cohorts() {
  const key = ts => { const d = new Date(ts); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
  const idx = ts => { const d = new Date(ts); return d.getFullYear() * 12 + d.getMonth(); };
  const map = new Map();
  for (const c of customers().values()) {
    if (!c.orders.length) continue;
    const f = c.orders[0].created_at; const k = key(f);
    if (!map.has(k)) map.set(k, { cohort: k, size: 0, back: [0, 0, 0, 0, 0, 0, 0] });
    const g = map.get(k); g.size++;
    const months = new Set(c.orders.slice(1).map(o => idx(o.created_at) - idx(f)).filter(x => x >= 1 && x <= 6));
    months.forEach(m => g.back[m]++);
  }
  const rows = [...map.values()].sort((a, b) => a.cohort < b.cohort ? 1 : -1).slice(0, 12)
    .map(g => ({ cohort: g.cohort, size: g.size, pct: g.back.slice(1).map(n => r1(100 * n / g.size)) }));
  return { rows };
}

// 3) ⏱️ مؤقت الرد — زباين كتبوا وما حدا رد عليهم
export function slaInbox() {
  if (!hasTable("messages")) return { missing: "جدول الرسائل مش موجود", list: [] };
  const rows = db.prepare(`SELECT m.page_id, m.page_name, m.sender_id, m.body, m.created_at FROM messages m
    JOIN (SELECT page_id, sender_id, MAX(created_at) mx FROM messages WHERE created_at>=? GROUP BY page_id, sender_id) l
      ON l.page_id=m.page_id AND l.sender_id=m.sender_id AND l.mx=m.created_at
    WHERE m.direction='in'`).all(now() - 7 * DAY);
  const t = now();
  const list = rows.map(r => {
    const mins = Math.round((t - r.created_at) / 60000);
    return { ...r, body: String(r.body || "").slice(0, 140), waiting_min: mins,
      level: mins > 1380 ? "🔴 قربت تسكر نافذة 24 ساعة" : mins > 240 ? "🟠 متأخر" : mins > 30 ? "🟡 انتباه" : "🟢 جديد" };
  }).sort((a, b) => b.waiting_min - a.waiting_min);
  const byPage = {};
  list.forEach(x => { const k = x.page_name || x.page_id || "؟"; byPage[k] = (byPage[k] || 0) + 1; });
  return { count: list.length, by_page: byPage, list: list.slice(0, 150) };
}

// 4) 👥 كاشف الهويات المكررة — نفس الرقم بأكثر من حساب/صفحة
export function duplicates() {
  const rows = db.prepare(`SELECT phone, GROUP_CONCAT(DISTINCT sender_id) sids, GROUP_CONCAT(DISTINCT page_name) pages,
      COUNT(*) n, SUM(CASE WHEN status<>? THEN total ELSE 0 END) rev
    FROM orders WHERE phone IS NOT NULL AND phone<>'' AND sender_id IS NOT NULL GROUP BY phone
    HAVING COUNT(DISTINCT sender_id)>1 ORDER BY n DESC LIMIT 100`).all(CANCEL);
  return { count: rows.length, list: rows.map(r => ({ phone_masked: maskPhone(r.phone), accounts: String(r.sids).split(",").length,
    sender_ids: String(r.sids).split(","), pages: r.pages, orders: r.n, revenue: Math.round(r.rev || 0),
    hint: "نفس الزبون — احسب قيمته مجتمعة ولا تعامله كزبون جديد" })) };
}

// 5) 🗺️ بؤر الإلغاء حسب المنطقة — شذوذ مقارنة بالمعدل
export function cancelHotspots() {
  const rows = db.prepare(`SELECT COALESCE(NULLIF(TRIM(area),''),'غير محدد') area, COUNT(*) n,
    SUM(status=?) c FROM orders WHERE created_at>=? GROUP BY 1`).all(CANCEL, now() - 90 * DAY);
  const tot = rows.reduce((s, r) => s + r.n, 0), tc = rows.reduce((s, r) => s + r.c, 0);
  const avg = tot ? tc / tot : 0;
  const list = rows.filter(r => r.n >= 5).map(r => {
    const rate = r.c / r.n; const se = Math.sqrt(avg * (1 - avg) / r.n) || 1;
    const z = (rate - avg) / se;
    return { area: r.area, orders: r.n, cancels: r.c, rate_pct: r1(rate * 100), z: r1(z),
      flag: z > 2 ? "🔴 شاذ — اطلب تأكيد قبل الشحن" : z > 1 ? "🟠 أعلى من المعدل" : "🟢" };
  }).sort((a, b) => b.z - a.z);
  return { avg_cancel_pct: r1(avg * 100), total_orders_90d: tot, list };
}

// 6) 🏅 بطاقة أداء الصفحات بالعلاقات
export function pageScorecard() {
  const pages = new Map();
  for (const c of customers().values()) {
    const k = c.page_name || c.page_id || "؟";
    if (!pages.has(k)) pages.set(k, { page: k, customers: 0, repeat: 0, orders: 0, cancels: 0, revenue: 0 });
    const p = pages.get(k); p.customers++; if (c.orders.length >= 2) p.repeat++;
    p.orders += c.orders.length; p.cancels += c.cancels; p.revenue += c.orders.reduce((s, o) => s + (o.total || 0), 0);
  }
  const rev = hasTable("reviews") ? db.prepare("SELECT page_name, AVG(rating) a, COUNT(*) n FROM reviews GROUP BY page_name").all() : [];
  const rm = new Map(rev.map(r => [r.page_name, r]));
  const list = [...pages.values()].map(p => {
    const rr = p.customers ? p.repeat / p.customers : 0, cr = p.orders + p.cancels ? p.cancels / (p.orders + p.cancels) : 0;
    const r = rm.get(p.page);
    const score = Math.round(rr * 50 + (1 - cr) * 30 + (r ? (r.a / 5) * 20 : 10));
    return { page: p.page, customers: p.customers, repeat_pct: r1(rr * 100), cancel_pct: r1(cr * 100),
      avg_basket: p.orders ? Math.round(p.revenue / p.orders) : 0, rating: r ? r1(r.a) : null, reviews: r ? r.n : 0,
      score, note: r ? "" : "ما في تقييمات لهاي الصفحة (التقييم محسوب محايد)" };
  }).sort((a, b) => b.score - a.score);
  return { list };
}

// 7) 📉 إنذار انكماش السلة — زبون وفي صار يطلب أقل
export function basketShrink() {
  const done = doneSet("shrink"); const out = [];
  for (const c of customers().values()) {
    if (c.orders.length < 3 || done.has(c.sender_id)) continue;
    const last = c.orders[c.orders.length - 1]; const prev = c.orders.slice(0, -1).map(o => o.total || 0);
    const avg = prev.reduce((s, x) => s + x, 0) / prev.length;
    if (!avg || !last.total) continue;
    const drop = 1 - last.total / avg;
    if (drop < 0.35 || now() - last.created_at > 60 * DAY) continue;
    out.push({ sender_id: c.sender_id, page_name: c.page_name, orders: c.orders.length, avg_before: Math.round(avg),
      last_total: last.total, drop_pct: r1(drop * 100), last_order: last.order_string,
      why: "ممكن صار يشتري جزء من منافس — اسأله بلطف",
      draft: `أهلين 🌸 لاحظنا إنك آخر مرة أخذت كمية أقل من العادة — إذا في أي ملاحظة على الجودة أو السعر بنحب نسمعها منك، رضاك بهمنا 🙏` });
  }
  return { list: out.sort((a, b) => b.drop_pct - a.drop_pct).slice(0, 100) };
}

// 8) 🤐 الزعلانين الساكتين — تقييم سيء أو شكوى وما رجعوا اشتروا
export function silentUnhappy() {
  const done = doneSet("unhappy"); const out = []; const missing = [];
  const lastOrder = db.prepare("SELECT MAX(created_at) t FROM orders WHERE sender_id=? AND status<>?");
  if (hasTable("reviews")) {
    for (const r of db.prepare("SELECT sender_id, page_name, rating, comment, created_at FROM reviews WHERE rating<=3 AND sender_id IS NOT NULL AND created_at>=?").all(now() - 120 * DAY)) {
      const lo = lastOrder.get(r.sender_id, CANCEL).t || 0;
      if (lo > r.created_at || done.has(r.sender_id)) continue;
      out.push({ sender_id: r.sender_id, page_name: r.page_name, source: `تقييم ${r.rating}/5`, detail: String(r.comment || "").slice(0, 160),
        days_since: Math.floor((now() - r.created_at) / DAY),
        draft: "مرحبا، شفنا تقييمك وبصراحة زعلنا إن التجربة ما كانت مثل ما بتستاهل 🙏 احكيلنا شو صار عشان نعوضك عالطلبية الجاية." });
    }
  } else missing.push("reviews");
  if (hasTable("service_tickets")) {
    for (const t of db.prepare("SELECT sender_id, page_id, reason, subject, created_at FROM service_tickets WHERE sender_id<>'' AND created_at>=?").all(now() - 120 * DAY)) {
      const lo = lastOrder.get(t.sender_id, CANCEL).t || 0;
      if (lo > t.created_at || done.has(t.sender_id) || out.some(x => x.sender_id === t.sender_id)) continue;
      out.push({ sender_id: t.sender_id, page_name: t.page_id, source: "شكوى خدمة", detail: [t.reason, t.subject].filter(Boolean).join(" — ").slice(0, 160),
        days_since: Math.floor((now() - t.created_at) / DAY),
        draft: "أهلين، حبينا نطمن إنه مشكلتك الأخيرة انحلت تمام؟ إذا لسا في أي شي احكيلنا مباشرة 🙏" });
    }
  } else missing.push("service_tickets");
  return { missing, list: out.sort((a, b) => a.days_since - b.days_since).slice(0, 100) };
}

// 9) 🕐 أفضل ساعة للتواصل مع كل زبون (من ساعات رسائله الحقيقية)
export function bestHour() {
  if (!hasTable("messages")) return { missing: "جدول الرسائل مش موجود", global: [], list: [] };
  const rows = db.prepare("SELECT sender_id, created_at FROM messages WHERE direction='in' AND created_at>=?").all(now() - 90 * DAY);
  const g = Array(24).fill(0); const per = new Map();
  for (const r of rows) {
    const h = new Date(r.created_at + 3 * 3600000).getUTCHours(); // توقيت الأردن +3
    g[h]++;
    if (!per.has(r.sender_id)) per.set(r.sender_id, Array(24).fill(0));
    per.get(r.sender_id)[h]++;
  }
  const list = [];
  for (const [sid, hs] of per) {
    const n = hs.reduce((s, x) => s + x, 0); if (n < 3) continue;
    const h = hs.indexOf(Math.max(...hs));
    list.push({ sender_id: sid, messages: n, best_hour: h, confidence: n >= 10 ? "عالية" : "متوسطة" });
  }
  return { tz: "Asia/Amman (+3)", global: g, peak_hour: rows.length ? g.indexOf(Math.max(...g)) : null, list: list.sort((a, b) => b.messages - a.messages).slice(0, 150) };
}

// 10) 🧮 حاسبة "ماذا لو" للاحتفاظ — مبنية على أرقامك الحقيقية
export function whatIf({ repeat_up = 10, basket_up = 0, cancel_down = 0 } = {}) {
  const from = now() - 90 * DAY;
  const o = db.prepare(`SELECT COUNT(*) n, SUM(status=?) c, SUM(CASE WHEN status<>? THEN total ELSE 0 END) rev,
     COUNT(DISTINCT sender_id) cust FROM orders WHERE created_at>=?`).get(CANCEL, CANCEL, from);
  if (!o.n) return { missing: "ما في أوردرات بآخر 90 يوم لنحسب عليها" };
  const good = o.n - (o.c || 0); const avgB = good ? o.rev / good : 0;
  const rep = db.prepare(`SELECT COUNT(*) k FROM (SELECT sender_id FROM orders WHERE created_at>=? AND status<>? GROUP BY sender_id HAVING COUNT(*)>=2)`).get(from, CANCEL).k;
  const base = { orders_90d: o.n, cancels: o.c || 0, revenue_90d: Math.round(o.rev || 0), avg_basket: Math.round(avgB), customers: o.cust, repeaters: rep };
  const extraRepeatOrders = rep * (repeat_up / 100) * (good / Math.max(1, o.cust));
  const recovered = (o.c || 0) * (cancel_down / 100);
  const newRev = (good + extraRepeatOrders + recovered) * avgB * (1 + basket_up / 100);
  return { base, inputs: { repeat_up, basket_up, cancel_down }, projected_revenue_90d: Math.round(newRev),
    uplift: Math.round(newRev - (o.rev || 0)), uplift_monthly: Math.round((newRev - (o.rev || 0)) / 3) };
}

export function markDone(feature, sender_id) {
  if (!["second", "shrink", "unhappy"].includes(feature) || !sender_id) return false;
  db.prepare("INSERT OR REPLACE INTO crm_plus_done (feature, sender_id, at) VALUES (?,?,?)").run(feature, String(sender_id), now());
  return true;
}

const wrap = fn => (req, res) => { try { res.json({ ok: true, ...fn(req) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } };
router.get("/second-order", wrap(() => secondOrder()));
router.get("/cohorts", wrap(() => cohorts()));
router.get("/sla", wrap(() => slaInbox()));
router.get("/duplicates", wrap(() => duplicates()));
router.get("/cancel-hotspots", wrap(() => cancelHotspots()));
router.get("/page-scorecard", wrap(() => pageScorecard()));
router.get("/basket-shrink", wrap(() => basketShrink()));
router.get("/silent-unhappy", wrap(() => silentUnhappy()));
router.get("/best-hour", wrap(() => bestHour()));
router.get("/what-if", wrap(req => whatIf({ repeat_up: +req.query.repeat_up || 0, basket_up: +req.query.basket_up || 0, cancel_down: +req.query.cancel_down || 0 })));
router.post("/done", (req, res) => {
  const b = req.body || {};
  res.json({ ok: markDone(b.feature, b.sender_id) });
});
