// ═══════════════════════════════════════════════════════════
// 🚀 خدمة العملاء بلس (service-plus) — 10 أدوات ذكية فوق البيانات الحقيقية
//
//  1) دقيقة الذهب: سرعة الرد ← نسبة الطلب (+ حاسبة "لو ردّينا أسرع")
//  2) الزباين اللي سكتوا بعد ما سألوا (قائمة استرجاع + مسودة رد)
//  3) خريطة ضغط المحادثات بالساعة واليوم ← متى لازم حدا يكون أونلاين
//  4) تسريب التدخّل البشري: بوت موقّف والزبون مستني
//  5) رادار الغضب قبل الإلغاء (زبون زعلان وعنده طلب مفتوح)
//  6) إنقاذ التقييمات السيئة (بدون تذكرة/بدون رد) + مسودة اعتذار
//  7) "وين طلبي؟" — مؤشر تأخير التوصيل حسب المنطقة
//  8) كاشف تكرار البوت (البوت بيعيد نفس الرد لنفس الزبون)
//  9) قمع كل صفحة: محادثة ← رد ← طلب ← تسليم، ووين التسريب
// 10) قائمة الوردية الذكية لليوم (مبنية من كل اللي فوق) مع تأشير "تم"
//
// قواعد: ما في أرقام مخترعة (لو البيانات ناقصة بنقول ناقصة)،
// ما في إرسال تلقائي لأي زبون (مسودات للنسخ فقط)، ولا أرقام هواتف.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "service-plus";
export const title = "خدمة العملاء بلس — أدوات ذكية";
export const icon = "🚀";

const H = 3600000, D = 86400000, M = 60000;
const TZ = 3 * H; // توقيت الأردن UTC+3

let _inited = false;
export function init() {
  if (_inited) return;
  db.exec(`CREATE TABLE IF NOT EXISTS service_plus_checks (
    day TEXT NOT NULL, key TEXT NOT NULL, done_at INTEGER, done_by TEXT DEFAULT '',
    PRIMARY KEY (day, key));`);
  _inited = true;
}
try { init(); } catch (e) { console.error("service-plus init:", e && e.message); }

const hasTable = (t) => { try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; } };
const key = (p, s) => `${p || ""}_${s || ""}`;
const round = (x, n = 1) => (x == null || !isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const DELIVERED = ["تم التسليم"], CANCELLED = ["ملغي"];
const isDone = (st) => DELIVERED.includes(st) || CANCELLED.includes(st);

function loadMessages(since, until) {
  return db.prepare("SELECT page_id,page_name,sender_id,direction,body,created_at FROM messages WHERE created_at>=? AND created_at<=? ORDER BY created_at ASC LIMIT 300000").all(since, until);
}
function groupConv(msgs) {
  const m = new Map();
  for (const x of msgs) { const k = key(x.page_id, x.sender_id); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}
function ordersBySender(since) {
  const m = new Map();
  for (const o of db.prepare("SELECT id,page_id,page_name,sender_id,total,area,status,created_at,order_string FROM orders WHERE created_at>=? ORDER BY created_at ASC").all(since)) {
    const k = key(o.page_id, o.sender_id); if (!m.has(k)) m.set(k, []); m.get(k).push(o);
  }
  return m;
}

// ── 1) دقيقة الذهب ──
const BUCKETS = [["أقل من دقيقة", 0, M], ["1-5 دقايق", M, 5 * M], ["5-30 دقيقة", 5 * M, 30 * M], ["30د - ساعتين", 30 * M, 2 * H], ["أكثر من ساعتين", 2 * H, Infinity]];
export function responseSpeed(now = Date.now(), days = 30) {
  const since = now - days * D;
  const conv = groupConv(loadMessages(since, now));
  const ords = ordersBySender(since);
  const b = BUCKETS.map(([label]) => ({ label, convs: 0, ordered: 0 })); const noReply = { label: "بلا رد", convs: 0, ordered: 0 };
  for (const [k, list] of conv) {
    const first = list.find((x) => x.direction === "in"); if (!first) continue;
    const reply = list.find((x) => x.direction === "out" && x.created_at >= first.created_at);
    const os = ords.get(k) || [];
    const ordered = os.some((o) => o.created_at >= first.created_at && o.created_at <= first.created_at + 7 * D);
    let tgt = noReply;
    if (reply) { const d = reply.created_at - first.created_at; const i = BUCKETS.findIndex(([, a, z]) => d >= a && d < z); tgt = b[i]; }
    tgt.convs++; if (ordered) tgt.ordered++;
  }
  const all = [...b, noReply].map((x) => ({ ...x, rate: x.convs ? round((x.ordered / x.convs) * 100) : null }));
  const fast = b.slice(0, 2).reduce((a, x) => ({ c: a.c + x.convs, o: a.o + x.ordered }), { c: 0, o: 0 });
  const fastRate = fast.c ? fast.o / fast.c : null;
  const aov = db.prepare("SELECT AVG(total) a, COUNT(*) n FROM orders WHERE created_at>=? AND total>0").get(since);
  let extraOrders = null, extraRevenue = null;
  if (fastRate != null && fast.c >= 5) {
    extraOrders = 0;
    for (const x of [...b.slice(2), noReply]) extraOrders += Math.max(0, x.convs * fastRate - x.ordered);
    extraOrders = Math.round(extraOrders);
    extraRevenue = aov && aov.n ? Math.round(extraOrders * aov.a) : null;
  }
  const total = all.reduce((a, x) => a + x.convs, 0);
  return { days, total_conversations: total, buckets: all, fast_rate: fastRate == null ? null : round(fastRate * 100),
    what_if: { extra_orders: extraOrders, extra_revenue: extraRevenue, avg_order: aov && aov.n ? round(aov.a) : null,
      note: extraOrders == null ? "عيّنة الردود السريعة أقل من 5 محادثات — ما بنقدر نحسب تقدير موثوق" : "تقدير: لو كل المحادثات انردّ عليها بأقل من 5 دقايق وبنفس نسبة التحويل" },
    missing: total ? null : "ما في رسائل مسجّلة بهالفترة" };
}

// ── 2) سكتوا بعد ما سألوا ──
const INTENT = /(بكم|بقديش|قديش|سعر|اسعار|أسعار|كم سعر|توصيل|متوفر|موجود|بدي|اطلب|أطلب|حجز|عرض|كيلو)/;
export function silentDropoffs(now = Date.now(), hours = 72) {
  const since = now - hours * H;
  const conv = groupConv(loadMessages(since, now));
  const ords = ordersBySender(now - 365 * D);
  const openHand = new Set(hasTable("handoffs") ? db.prepare("SELECT session_key FROM handoffs WHERE status='open'").all().map((r) => r.session_key) : []);
  const items = [];
  for (const [k, list] of conv) {
    const ins = list.filter((x) => x.direction === "in"); if (!ins.length) continue;
    const hits = ins.filter((x) => INTENT.test(x.body || "")).length; if (!hits) continue;
    const firstIn = ins[0].created_at, last = list[list.length - 1];
    if (now - last.created_at < 2 * H) continue; // لسا المحادثة حيّة
    const os = ords.get(k) || [];
    if (os.some((o) => o.created_at >= firstIn - H)) continue; // طلب فعلاً
    const past = os.filter((o) => DELIVERED.includes(o.status)).length;
    const score = hits * 10 + past * 25 + (last.direction === "in" ? 20 : 0);
    items.push({ page_id: last.page_id, page_name: last.page_name, sender_id: last.sender_id, last_question: (ins[ins.length - 1].body || "").slice(0, 140),
      silent_hours: round((now - last.created_at) / H), last_was_customer: last.direction === "in", past_delivered: past, in_handoff: openHand.has(k), score,
      draft: (past ? "هلا فيك من جديد 🌷 " : "هلا وغلا 🌷 ") + "شفنا سؤالك وحبينا نطمّن إنك لقيت اللي بدك إياه. إذا حاب نجهّزلك الطلب اليوم، ابعتلنا المنطقة والكمية وبنرتّب التوصيل والدفع عند الاستلام." });
  }
  items.sort((a, b) => b.score - a.score);
  return { hours, count: items.length, items: items.slice(0, 100), note: "مسودات فقط — الإرسال يدوي من صاحب الصفحة" };
}

// ── 3) خريطة الضغط ──
export function staffingHeatmap(now = Date.now(), days = 28) {
  const msgs = loadMessages(now - days * D, now);
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  const delays = Array.from({ length: 24 }, () => []);
  const conv = groupConv(msgs);
  for (const list of conv.values()) {
    for (let i = 0; i < list.length; i++) {
      const x = list[i]; if (x.direction !== "in") continue;
      const t = new Date(x.created_at + TZ); grid[t.getUTCDay()][t.getUTCHours()]++;
      if (i > 0 && list[i - 1].direction === "in") continue; // أول رسالة بسلسلة الزبون
      const r = list.slice(i + 1).find((y) => y.direction === "out"); if (r) delays[t.getUTCHours()].push((r.created_at - x.created_at) / M);
    }
  }
  const days_ar = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  const slots = [];
  grid.forEach((row, d) => row.forEach((n, h) => { if (n) slots.push({ day: days_ar[d], hour: h, inbound: n }); }));
  slots.sort((a, b) => b.inbound - a.inbound);
  const hourly = delays.map((a, h) => ({ hour: h, inbound: grid.reduce((s, r) => s + r[h], 0), median_reply_min: round(median(a)) }));
  const slowPeaks = hourly.filter((x) => x.inbound > 0 && x.median_reply_min != null).sort((a, b) => b.inbound * b.median_reply_min - a.inbound * a.median_reply_min).slice(0, 3);
  return { days, grid, days_ar, peaks: slots.slice(0, 5), hourly, slow_peaks: slowPeaks, missing: msgs.length ? null : "ما في رسائل بهالفترة" };
}

// ── 4) تسريب التدخّل البشري ──
export function handoffLeaks(now = Date.now()) {
  if (!hasTable("handoffs")) return { missing: "جدول التدخّل البشري غير موجود", items: [], reasons: [] };
  const rows = db.prepare("SELECT * FROM handoffs WHERE status='open' ORDER BY created_at ASC").all();
  const lastIn = db.prepare("SELECT MAX(created_at) t FROM messages WHERE page_id=? AND sender_id=? AND direction='in'");
  const lastOut = db.prepare("SELECT MAX(created_at) t FROM messages WHERE page_id=? AND sender_id=? AND direction='out'");
  const items = rows.map((h) => {
    const li = lastIn.get(h.page_id, h.sender_id).t, lo = lastOut.get(h.page_id, h.sender_id).t;
    const waiting = li && (!lo || lo < li);
    const age = round((now - (h.created_at || now)) / H);
    let level = "عادي"; if (h.paused && age >= 2) level = "حرج"; else if (waiting && age >= 1) level = "عاجل";
    return { page_name: h.page_name, sender_id: h.sender_id, reason: h.reason, snippet: (h.snippet || "").slice(0, 120), paused: !!h.paused, age_hours: age,
      customer_waiting: !!waiting, waiting_min: waiting ? Math.round((now - li) / M) : 0, level };
  }).sort((a, b) => (b.level === "حرج") - (a.level === "حرج") || b.waiting_min - a.waiting_min);
  const reasons = db.prepare("SELECT COALESCE(NULLIF(reason,''),'غير محدد') reason, COUNT(*) n FROM handoffs WHERE created_at>=? GROUP BY 1 ORDER BY n DESC").all(now - 30 * D);
  return { open: items.length, critical: items.filter((x) => x.level === "حرج").length, waiting: items.filter((x) => x.customer_waiting).length, items, reasons };
}

// ── 5) رادار الغضب ──
const ANGER = /(نصب|نصابين|حرامي|سرقة|زفت|مقرف|خربان|خربانة|سيء|سيئ|ما وصل|تأخر|تاخر|ليش|بلغ|ببلغ|شكوى|ما بدي|الغ|إلغاء|الغاء|ريحة|مخرب|فاسد|منتهي|غلط|زعلان|مش مبسوط|😡|🤬|😠)/;
export function angerRadar(now = Date.now(), hours = 48) {
  const rows = db.prepare("SELECT page_id,page_name,sender_id,body,created_at FROM messages WHERE direction='in' AND created_at>=? ORDER BY created_at DESC").all(now - hours * H);
  const latestOrder = db.prepare("SELECT id,status,total,area,created_at FROM orders WHERE page_id=? AND sender_id=? ORDER BY created_at DESC LIMIT 1");
  const seen = new Map();
  for (const r of rows) {
    const m = (r.body || "").match(ANGER); if (!m) continue;
    const k = key(r.page_id, r.sender_id);
    if (!seen.has(k)) seen.set(k, { page_name: r.page_name, sender_id: r.sender_id, last_msg: (r.body || "").slice(0, 140), at: r.created_at, hits: 0, words: new Set() , page_id: r.page_id });
    const s = seen.get(k); s.hits++; s.words.add(m[0]);
  }
  const items = [...seen.values()].map((s) => {
    const o = latestOrder.get(s.page_id, s.sender_id);
    const open = o && !isDone(o.status);
    const score = s.hits * 10 + (open ? 50 : 0) + (o ? Math.min(30, (o.total || 0) / 5) : 0);
    return { page_name: s.page_name, sender_id: s.sender_id, last_msg: s.last_msg, minutes_ago: Math.round((now - s.at) / M), words: [...s.words], hits: s.hits,
      order: o ? { id: o.id, status: o.status, total: o.total } : null, open_order_at_risk: !!open, score: Math.round(score),
      draft: "حقك علينا 🙏 آسفين على الإزعاج. احكيلنا بالضبط شو صار" + (open ? ` بطلبك رقم ${o.id}` : "") + " وبنحلّها معك اليوم بإذن الله." };
  }).sort((a, b) => b.score - a.score);
  return { hours, count: items.length, at_risk_orders: items.filter((x) => x.open_order_at_risk).length, items: items.slice(0, 100) };
}

// ── 6) إنقاذ التقييمات ──
export function reviewRecovery(now = Date.now(), days = 60) {
  if (!hasTable("reviews")) return { missing: "جدول التقييمات غير موجود", items: [] };
  const rows = db.prepare("SELECT id,page_id,page_name,sender_id,rating,comment,created_at FROM reviews WHERE created_at>=? ORDER BY created_at DESC").all(now - days * D);
  const tickets = hasTable("service_tickets");
  const tq = tickets ? db.prepare("SELECT id,status FROM service_tickets WHERE sender_id=? AND sender_id<>'' AND opened_at>=? LIMIT 1") : null;
  const outAfter = db.prepare("SELECT 1 FROM messages WHERE page_id=? AND sender_id=? AND direction='out' AND created_at>? LIMIT 1");
  const dist = [1, 2, 3, 4, 5].map((r) => ({ rating: r, n: rows.filter((x) => x.rating === r).length }));
  const items = rows.filter((r) => r.rating != null && r.rating <= 3).map((r) => {
    const t = tq ? tq.get(r.sender_id, r.created_at - D) : null;
    const replied = !!outAfter.get(r.page_id, r.sender_id, r.created_at);
    return { id: r.id, page_name: r.page_name, sender_id: r.sender_id, rating: r.rating, comment: (r.comment || "").slice(0, 160), days_ago: round((now - r.created_at) / D),
      has_ticket: !!t, ticket_id: t ? t.id : null, replied_after: replied, orphan: !t && !replied,
      draft: `مرحبا 🌷 شفنا تقييمك (${r.rating}/5) ويهمّنا رأيك كثير. شو اللي ما عجبك بالضبط؟ بدنا نعوّضك ونصلّح الغلط.` };
  }).sort((a, b) => b.orphan - a.orphan || a.rating - b.rating);
  const avg = rows.length ? round(rows.reduce((s, x) => s + (x.rating || 0), 0) / rows.length, 2) : null;
  return { days, total: rows.length, avg, dist, low: items.length, orphans: items.filter((x) => x.orphan).length, items, tickets_table: tickets, missing: rows.length ? null : "ما في تقييمات بهالفترة" };
}

// ── 7) وين طلبي ──
const WISMO = /(وين الطلب|وين طلبي|وين الطلبيه|وين الطلبية|متى بوصل|امتى بوصل|إمتى بيوصل|ما وصل|لسا ما وصل|لسه ما وصل|وين المندوب|وين السائق|متى يوصل|وصل الطلب)/;
export function wismo(now = Date.now(), days = 30) {
  const rows = db.prepare("SELECT page_id,sender_id,body,created_at FROM messages WHERE direction='in' AND created_at>=?").all(now - days * D).filter((r) => WISMO.test(r.body || ""));
  const ordQ = db.prepare("SELECT id,area,status,created_at FROM orders WHERE page_id=? AND sender_id=? AND created_at<=? ORDER BY created_at DESC LIMIT 1");
  const byArea = new Map(); const perOrder = new Map(); let unmatched = 0;
  for (const r of rows) {
    const o = ordQ.get(r.page_id, r.sender_id, r.created_at); if (!o) { unmatched++; continue; }
    if (!perOrder.has(o.id)) perOrder.set(o.id, { o, asks: 0, firstAge: (r.created_at - o.created_at) / H });
    perOrder.get(o.id).asks++;
  }
  for (const { o, asks, firstAge } of perOrder.values()) {
    const a = o.area || "غير محددة"; if (!byArea.has(a)) byArea.set(a, { area: a, orders_asked: 0, asks: 0, ages: [] });
    const x = byArea.get(a); x.orders_asked++; x.asks += asks; x.ages.push(firstAge);
  }
  const totals = new Map(db.prepare("SELECT COALESCE(NULLIF(area,''),'غير محددة') a, COUNT(*) n FROM orders WHERE created_at>=? GROUP BY 1").all(now - days * D).map((r) => [r.a, r.n]));
  const areas = [...byArea.values()].map((x) => ({ area: x.area, orders_asked: x.orders_asked, asks: x.asks, orders_total: totals.get(x.area) || null,
    ask_rate: totals.get(x.area) ? round((x.orders_asked / totals.get(x.area)) * 100) : null, median_hours_at_first_ask: round(median(x.ages)) })).sort((a, b) => (b.ask_rate || 0) - (a.ask_rate || 0));
  return { days, messages: rows.length, orders_asked: perOrder.size, unmatched, areas,
    tip: areas[0] && areas[0].ask_rate >= 20 ? `منطقة ${areas[0].area}: ${areas[0].ask_rate}% من طلباتها الزبون سأل وينها — راجع المندوب/الشركة هناك أو ابعت تتبّع استباقي` : null,
    missing: rows.length ? null : "ما في رسائل 'وين طلبي' بهالفترة" };
}

// ── 8) البوت بيكرر حاله ──
export function botLoops(now = Date.now(), days = 7, minRepeat = 3) {
  const rows = db.prepare("SELECT page_id,page_name,sender_id,body,created_at FROM messages WHERE direction='out' AND created_at>=?").all(now - days * D);
  const m = new Map();
  for (const r of rows) {
    const b = (r.body || "").trim().replace(/\s+/g, " "); if (b.length < 8) continue;
    const k = key(r.page_id, r.sender_id) + "|" + b.slice(0, 200);
    if (!m.has(k)) m.set(k, { page_name: r.page_name, sender_id: r.sender_id, reply: b.slice(0, 160), n: 0, last: 0 });
    const x = m.get(k); x.n++; x.last = Math.max(x.last, r.created_at);
  }
  const items = [...m.values()].filter((x) => x.n >= minRepeat).sort((a, b) => b.n - a.n);
  const phrases = new Map(); for (const x of items) phrases.set(x.reply, (phrases.get(x.reply) || 0) + 1);
  return { days, loops: items.length, customers: new Set(items.map((x) => x.sender_id)).size, items: items.slice(0, 100).map((x) => ({ ...x, hours_ago: round((now - x.last) / H) })),
    top_phrases: [...phrases.entries()].map(([reply, customers]) => ({ reply, customers })).sort((a, b) => b.customers - a.customers).slice(0, 10),
    tip: "الرد اللي بيتكرر عند أكثر من زبون غالباً معناه البوت مش فاهم سؤال معيّن — ضيفه لقاموس جودة البوت" };
}

// ── 9) قمع كل صفحة ──
export function pageFunnel(now = Date.now(), days = 30) {
  const since = now - days * D;
  const conv = groupConv(loadMessages(since, now));
  const ords = ordersBySender(since);
  const pages = new Map();
  const P = (id, name) => { if (!pages.has(id)) pages.set(id, { page_id: id, page_name: name || id, conversations: 0, replied: 0, ordered: 0, delivered: 0, cancelled: 0, revenue: 0 }); return pages.get(id); };
  for (const [k, list] of conv) {
    if (!list.some((x) => x.direction === "in")) continue;
    const p = P(list[0].page_id, list[0].page_name); p.conversations++;
    if (list.some((x) => x.direction === "out")) p.replied++;
    const os = ords.get(k) || []; if (os.length) p.ordered++;
    if (os.some((o) => DELIVERED.includes(o.status))) { p.delivered++; p.revenue += os.filter((o) => DELIVERED.includes(o.status)).reduce((s, o) => s + (o.total || 0), 0); }
    if (os.length && os.every((o) => CANCELLED.includes(o.status))) p.cancelled++;
  }
  const rows = [...pages.values()].map((p) => {
    const st = [["رد", p.conversations ? p.replied / p.conversations : null], ["طلب", p.replied ? p.ordered / p.replied : null], ["تسليم", p.ordered ? p.delivered / p.ordered : null]];
    const worst = st.filter((x) => x[1] != null).sort((a, b) => a[1] - b[1])[0];
    return { ...p, revenue: round(p.revenue), reply_rate: round((st[0][1] ?? NaN) * 100), order_rate: round((st[1][1] ?? NaN) * 100), delivery_rate: round((st[2][1] ?? NaN) * 100), leak: worst ? worst[0] : null };
  }).sort((a, b) => b.conversations - a.conversations);
  return { days, pages: rows, missing: rows.length ? null : "ما في محادثات بهالفترة" };
}

// ── 10) قائمة الوردية الذكية ──
const dayStr = (now) => new Date(now + TZ).toISOString().slice(0, 10);
export function dailyChecklist(now = Date.now()) {
  init();
  const h = handoffLeaks(now), a = angerRadar(now, 24), s = silentDropoffs(now, 48), r = reviewRecovery(now, 14), l = botLoops(now, 2), w = wismo(now, 3);
  const items = [
    { key: "handoff_critical", n: h.critical || 0, text: `فك التعليق عن ${h.critical || 0} زبون البوت موقّف عنهم من أكثر من ساعتين`, link: "/admin/handoffs" },
    { key: "handoff_waiting", n: h.waiting || 0, text: `رد على ${h.waiting || 0} زبون بالتدخّل البشري لسا مستنيين`, link: "/admin/handoffs" },
    { key: "anger", n: a.at_risk_orders, text: `اتصل/رد على ${a.at_risk_orders} زبون زعلان وعنده طلب مفتوح قبل ما يلغي`, link: "#anger" },
    { key: "silent", n: Math.min(10, s.count), text: `راجع أعلى ${Math.min(10, s.count)} زباين سألوا وسكتوا وابعتلهم المسودة يدوياً`, link: "#silent" },
    { key: "reviews", n: r.orphans || 0, text: `تابع ${r.orphans || 0} تقييم سيء ما إله تذكرة ولا رد`, link: "#reviews" },
    { key: "loops", n: l.loops, text: `صلّح ${l.top_phrases.length} رد بيكرره البوت (${l.loops} حالة)`, link: "#loops" },
    { key: "wismo", n: w.orders_asked, text: `${w.orders_asked} طلب سألوا عنه "وين طلبي" آخر 3 أيام — تابع مع المندوب`, link: "#wismo" }
  ].filter((x) => x.n > 0);
  const done = new Map(db.prepare("SELECT key,done_at,done_by FROM service_plus_checks WHERE day=?").all(dayStr(now)).map((x) => [x.key, x]));
  const out = items.map((x) => ({ ...x, done: done.has(x.key), done_at: done.get(x.key)?.done_at || null, done_by: done.get(x.key)?.done_by || "" }));
  return { day: dayStr(now), items: out, remaining: out.filter((x) => !x.done).length, all_clear: out.length === 0 };
}
export function toggleCheck(k, by = "", now = Date.now()) {
  init(); const d = dayStr(now);
  const ex = db.prepare("SELECT 1 FROM service_plus_checks WHERE day=? AND key=?").get(d, k);
  if (ex) db.prepare("DELETE FROM service_plus_checks WHERE day=? AND key=?").run(d, k);
  else db.prepare("INSERT INTO service_plus_checks (day,key,done_at,done_by) VALUES (?,?,?,?)").run(d, k, now, String(by || "").slice(0, 40));
  return { day: d, key: k, done: !ex };
}

// ── الموجّه ──
export const router = Router();
router.use(express.json());
const num = (v, d, lo, hi) => { const n = Number(v); return isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, n)) : d; };
const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(500).json({ error: e.message }); } };
router.get("/speed", wrap((q) => responseSpeed(Date.now(), num(q.query.days, 30, 1, 180))));
router.get("/silent", wrap((q) => silentDropoffs(Date.now(), num(q.query.hours, 72, 3, 336))));
router.get("/heatmap", wrap((q) => staffingHeatmap(Date.now(), num(q.query.days, 28, 1, 120))));
router.get("/handoffs", wrap(() => handoffLeaks()));
router.get("/anger", wrap((q) => angerRadar(Date.now(), num(q.query.hours, 48, 1, 336))));
router.get("/reviews", wrap((q) => reviewRecovery(Date.now(), num(q.query.days, 60, 1, 365))));
router.get("/wismo", wrap((q) => wismo(Date.now(), num(q.query.days, 30, 1, 180))));
router.get("/loops", wrap((q) => botLoops(Date.now(), num(q.query.days, 7, 1, 60))));
router.get("/funnel", wrap((q) => pageFunnel(Date.now(), num(q.query.days, 30, 1, 180))));
router.get("/checklist", wrap(() => dailyChecklist()));
router.post("/checklist/:key/toggle", wrap((q) => toggleCheck(String(q.params.key).slice(0, 40), (q.session && q.session.user && q.session.user.username) || "")));

let _started = false;
export async function start() { if (_started) return; _started = true; init(); }
export default { slug, title, icon, router, start, init };
