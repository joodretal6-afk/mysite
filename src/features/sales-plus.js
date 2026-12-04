// ═══════════════════════════════════════════════════════════
// 🚀 المبيعات بلس (sales-plus) — 10 أدوات ذكية فوق الطلبات الحقيقية
// كلها قراءة من جداول موجودة (orders, messages, product_costs)
// ما في أي إرسال تلقائي للزباين — مسودات بس، المالك هو اللي بيبعت.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "sales-plus";
export const title = "المبيعات بلس";
export const icon = "🚀";

const H = 3600e3, D = 24 * H;
const TZ = 3 * H; // الأردن UTC+3
const DONE = "تم التسليم", CANCEL = "ملغي", PARTIAL = "ناقص", SHIPPED = "تم الشحن";
const OPEN = ["جديد", "تم التواصل"];
const DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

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
const r1 = x => Math.round(x * 10) / 10;
const pct = (a, b) => b ? r1(100 * a / b) : null;
const dayStart = now => { const j = now + TZ; return j - (j % D) - TZ; };
const jHour = t => new Date(t + TZ).getUTCHours();
const jDow = t => new Date(t + TZ).getUTCDay();
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ordersSince = since => db.prepare("SELECT * FROM orders WHERE created_at >= ? ORDER BY created_at").all(since);
const hasTable = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);
const custKey = o => o.phone ? "p:" + String(o.phone).replace(/\D/g, "").slice(-9) : "s:" + o.page_id + "_" + o.sender_id;
const shortName = o => `#${o.id} · ${o.page_name || "صفحة"} · ${o.area || "منطقة غير معروفة"}`;

// 1) ⏱️ مؤقّت SLA — كل طلب مفتوح قديش صار له مستني، مرتّب حسب الخطر × القيمة
export function slaBoard(now = Date.now()) {
  const rows = db.prepare(`SELECT id,page_name,area,total,status,created_at,COALESCE(updated_at,0) updated_at FROM orders
    WHERE status IN ('جديد','تم التواصل','تم الشحن') AND created_at >= ?`).all(now - 30 * D);
  const limits = { "جديد": 1 * H, "تم التواصل": 24 * H, "تم الشحن": 72 * H };
  const items = rows.map(o => {
    const since = Math.max(o.updated_at || 0, o.created_at);
    const age = now - since, lim = limits[o.status];
    return { id: o.id, label: shortName(o), status: o.status, total: o.total || 0, age_h: r1(age / H), limit_h: lim / H,
      breach: age > lim, ratio: r1(age / lim), priority: r1((age / lim) * (1 + (o.total || 0) / 20)) };
  }).sort((a, b) => b.priority - a.priority);
  const breached = items.filter(i => i.breach);
  return { limits_h: { "جديد": 1, "تم التواصل": 24, "تم الشحن": 72 }, open: items.length, breached: breached.length,
    money_at_risk: r1(breached.reduce((s, i) => s + i.total, 0)), items: items.slice(0, 60) };
}

// 2) 🎯 خطر الإلغاء/المرتجع — نقاط لكل طلب مفتوح + مسودة رسالة تأكيد
export function cancelRisk(now = Date.now()) {
  const hist = ordersSince(now - 180 * D);
  const closed = hist.filter(o => o.status === DONE || o.status === CANCEL);
  const baseRate = closed.length ? closed.filter(o => o.status === CANCEL).length / closed.length : null;
  const byArea = {}, byCust = {};
  for (const o of closed) {
    const a = (o.area || "").trim(); byArea[a] ||= { n: 0, c: 0 }; byArea[a].n++; if (o.status === CANCEL) byArea[a].c++;
    const k = custKey(o); byCust[k] ||= { n: 0, c: 0 }; byCust[k].n++; if (o.status === CANCEL) byCust[k].c++;
  }
  const avg = hist.length ? hist.reduce((s, o) => s + (o.total || 0), 0) / hist.length : 0;
  const open = hist.filter(o => OPEN.includes(o.status));
  const items = open.map(o => {
    let score = 10; const why = [];
    const c = byCust[custKey(o)];
    if (c && c.c > 0) { score += 35 * (c.c / c.n) + 10; why.push(`ألغى ${c.c} من ${c.n} طلبات سابقة`); }
    else if (!c) { score += 10; why.push("زبون جديد"); }
    else { score -= 8; why.push(`استلم ${c.n} طلب قبل`); }
    const a = byArea[(o.area || "").trim()];
    if (a && a.n >= 3 && baseRate != null) { const ar = a.c / a.n; if (ar > baseRate * 1.3) { score += 20; why.push(`منطقة إلغاؤها ${Math.round(ar * 100)}%`); } }
    if (o.address_score != null && o.address_score >= 0 && o.address_score < 50) { score += 15; why.push("العنوان ناقص"); }
    if (!o.phone) { score += 15; why.push("ما في رقم"); }
    if (avg && (o.total || 0) > avg * 2) { score += 8; why.push("قيمة أعلى من المعتاد بكثير"); }
    score = Math.max(0, Math.min(100, Math.round(score)));
    const draft = `مرحبا 🌷 معك ${o.page_name || "المحل"}، بنأكد طلبك (${o.order_string || ""}) بقيمة ${o.total || 0} دينار للتوصيل على ${o.area || "عنوانك"}. الدفع عند الاستلام. ممكن تأكدلنا الموقع بالتفصيل ووقت يناسبك للاستلام؟`;
    return { id: o.id, label: shortName(o), total: o.total || 0, score, level: score >= 60 ? "عالي" : score >= 35 ? "متوسط" : "منخفض", why, draft };
  }).sort((a, b) => b.score - a.score);
  return { base_cancel_rate: baseRate == null ? null : r1(baseRate * 100), sample: closed.length, items: items.slice(0, 50),
    note: closed.length < 10 ? "عينة الطلبات المسلّمة/الملغاة قليلة — النقاط تقريبية" : "" };
}

// 3) 🧺 سلّة مشتريات — أصناف بتنطلب مع بعض (فرص بكج/بيع إضافي)
export function basketPairs(now = Date.now(), days = 120) {
  const os = ordersSince(now - days * D).filter(o => o.status !== CANCEL);
  const single = {}, pair = {};
  for (const o of os) {
    const names = [...new Set(parseItems(o.order_string).map(i => i.name))];
    names.forEach(n => single[n] = (single[n] || 0) + 1);
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const k = [names[i], names[j]].sort().join(" + "); pair[k] = (pair[k] || 0) + 1;
    }
  }
  const N = os.length;
  const pairs = Object.entries(pair).map(([k, n]) => {
    const [a, b] = k.split(" + ");
    const lift = N ? (n / N) / ((single[a] / N) * (single[b] / N)) : 0;
    return { pair: k, together: n, lift: r1(lift), offer_draft: `جرّب بكج "${a} + ${b}" بسعر مميّز — ${n} زبون طلبوهم مع بعض بآخر ${days} يوم.` };
  }).filter(p => p.together >= 2).sort((a, b) => b.lift * b.together - a.lift * a.together).slice(0, 15);
  const solo = Object.entries(single).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, n]) => ({ name, orders: n, share: pct(n, N) }));
  return { orders: N, pairs, top_items: solo };
}

// 4) 🔥 خريطة الساعات — متى بتيجي الرسائل ومتى بتنقفل الطلبات (توزيع دوام)
export function heatmap(now = Date.now(), days = 56) {
  const since = now - days * D;
  const grid = () => Array.from({ length: 7 }, () => Array(24).fill(0));
  const ord = grid(), msg = grid();
  for (const o of db.prepare("SELECT created_at FROM orders WHERE created_at>=? AND status<>?").all(since, CANCEL)) ord[jDow(o.created_at)][jHour(o.created_at)]++;
  let msgsAvailable = hasTable("messages");
  if (msgsAvailable) for (const m of db.prepare("SELECT created_at FROM messages WHERE created_at>=? AND direction='in'").all(since)) msg[jDow(m.created_at)][jHour(m.created_at)]++;
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, orders: ord.reduce((s, r) => s + r[h], 0), msgs: msg.reduce((s, r) => s + r[h], 0) }));
  const busiest = [...hours].sort((a, b) => b.msgs - a.msgs).slice(0, 3).map(x => x.h);
  const weak = hours.filter(x => x.msgs >= 10 && x.orders / x.msgs < 0.05).map(x => x.h);
  return { days, orders: ord, messages: msg, hours, busiest_msg_hours: busiest, low_conversion_hours: weak, day_names: DAYS };
}

// 5) 🗺️ بطاقة المناطق — وين بنخسر بالتوصيل
export function areaScorecard(now = Date.now(), days = 90) {
  const g = {};
  for (const o of ordersSince(now - days * D)) {
    const a = (o.area || "").trim() || "غير محدد"; g[a] ||= { area: a, orders: 0, delivered: 0, cancelled: 0, value: 0, lost: 0 };
    const x = g[a]; x.orders++; x.value += o.total || 0;
    if (o.status === DONE) x.delivered++; if (o.status === CANCEL) { x.cancelled++; x.lost += o.total || 0; }
  }
  const rows = Object.values(g).map(x => ({ ...x, value: r1(x.value), lost: r1(x.lost), aov: r1(x.value / x.orders),
    delivery_rate: pct(x.delivered, x.delivered + x.cancelled), cancel_rate: pct(x.cancelled, x.delivered + x.cancelled) }))
    .sort((a, b) => b.lost - a.lost);
  return { days, areas: rows, total_lost: r1(rows.reduce((s, r) => s + r.lost, 0)) };
}

// 6) 📄 بطاقة الصفحات — محادثات → طلبات → تسليم لكل صفحة
export function pageScorecard(now = Date.now(), days = 30) {
  const since = now - days * D, g = {};
  for (const o of ordersSince(since)) {
    const k = o.page_id || "?"; g[k] ||= { page_id: k, page: o.page_name || k, orders: 0, delivered: 0, cancelled: 0, partial: 0, value: 0, buyers: new Set(), chatters: 0 };
    const x = g[k]; x.orders++; x.value += o.total || 0; x.buyers.add(o.sender_id);
    if (o.status === DONE) x.delivered++; if (o.status === CANCEL) x.cancelled++; if (o.status === PARTIAL) x.partial++;
  }
  const msgsAvailable = hasTable("messages");
  if (msgsAvailable) for (const m of db.prepare("SELECT page_id, MAX(page_name) pn, COUNT(DISTINCT sender_id) n FROM messages WHERE created_at>=? AND direction='in' GROUP BY page_id").all(since)) {
    g[m.page_id] ||= { page_id: m.page_id, page: m.pn || m.page_id, orders: 0, delivered: 0, cancelled: 0, partial: 0, value: 0, buyers: new Set(), chatters: 0 };
    g[m.page_id].chatters = m.n;
  }
  const rows = Object.values(g).map(x => ({ page_id: x.page_id, page: x.page, chatters: x.chatters, buyers: x.buyers.size, orders: x.orders,
    conv: x.chatters ? pct(x.buyers.size, x.chatters) : null, partial: x.partial, delivered: x.delivered, cancelled: x.cancelled,
    value: r1(x.value), aov: x.orders ? r1(x.value / x.orders) : null })).sort((a, b) => b.value - a.value);
  return { days, pages: rows };
}

// 7) 📈 توقّع الأسبوع + سرعة اليوم مقارنة بنفس اليوم بالأسابيع الماضية
export function forecast(now = Date.now(), weeks = 8) {
  const today = dayStart(now);
  const rows = db.prepare("SELECT created_at,total FROM orders WHERE created_at>=? AND status NOT IN ('ملغي','ناقص')").all(today - weeks * 7 * D);
  const perDay = {};
  for (const o of rows) { const d = dayStart(o.created_at); perDay[d] ||= { n: 0, v: 0 }; perDay[d].n++; perDay[d].v += o.total || 0; }
  const next = [];
  for (let i = 0; i < 7; i++) {
    const d = today + i * D, past = [];
    for (let w = 1; w <= weeks; w++) { const pd = d - w * 7 * D; if (pd < today) past.push(perDay[pd] || { n: 0, v: 0 }); }
    next.push({ day: DAYS[jDow(d + 12 * H)], date: new Date(d + TZ).toISOString().slice(0, 10), orders: r1(past.reduce((s, x) => s + x.n, 0) / past.length), value: r1(past.reduce((s, x) => s + x.v, 0) / past.length) });
  }
  // سرعة اليوم: كم طلب لحد هالساعة مقارنة بنفس الساعة بنفس يوم الأسابيع الماضية
  const elapsed = now - today, sameTime = [];
  for (let w = 1; w <= weeks; w++) { const s = today - w * 7 * D; sameTime.push(rows.filter(o => o.created_at >= s && o.created_at < s + elapsed).length); }
  const todayN = rows.filter(o => o.created_at >= today).length, exp = sameTime.length ? sameTime.reduce((a, b) => a + b, 0) / sameTime.length : 0;
  const hasHistory = rows.some(o => o.created_at < today);
  return { has_history: hasHistory, next7: next, week_orders: r1(next.reduce((s, x) => s + x.orders, 0)), week_value: r1(next.reduce((s, x) => s + x.value, 0)),
    pace: { today: todayN, expected_by_now: r1(exp), delta_pct: exp ? r1(100 * (todayN - exp) / exp) : null } };
}

// 8) 🚨 كاشف الشذوذ — صفحة سكتت، قفزة غريبة، طلب قيمته شاذة
export function anomalies(now = Date.now()) {
  const today = dayStart(now), out = [];
  const hist = db.prepare("SELECT * FROM orders WHERE created_at>=?").all(today - 28 * D);
  const elapsedFrac = Math.max(0.15, (now - today) / D);
  const pages = {};
  for (const o of hist) { const k = o.page_id; pages[k] ||= { name: o.page_name || k, past: 0, today: 0 }; if (o.created_at >= today) pages[k].today++; else pages[k].past++; }
  for (const p of Object.values(pages)) {
    const expect = (p.past / 28) * elapsedFrac;
    if (expect >= 2 && p.today === 0) out.push({ kind: "صفحة ساكتة", severity: "عالي", text: `صفحة ${p.name} ما جابت ولا طلب اليوم، والمتوقع لحد هلأ ~${r1(expect)} — افحص البوت/الإعلان/التوكن` });
    else if (expect >= 1 && p.today >= expect * 3 + 2) out.push({ kind: "قفزة", severity: "متوسط", text: `صفحة ${p.name} جابت ${p.today} طلب اليوم مقابل ~${r1(expect)} متوقع — شوف شو اشتغل وكرّره` });
  }
  const vals = hist.filter(o => o.created_at < today && o.total > 0).map(o => o.total);
  if (vals.length >= 10) {
    const m = vals.reduce((a, b) => a + b, 0) / vals.length, sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length);
    for (const o of hist.filter(o => o.created_at >= now - 2 * D && sd > 0 && Math.abs(o.total - m) > 3 * sd))
      out.push({ kind: "قيمة شاذة", severity: "متوسط", order_id: o.id, text: `طلب #${o.id} قيمته ${o.total} والمعتاد ~${r1(m)} — تأكد إنه مش غلط إدخال أو تكرار` });
  }
  const recent = hist.filter(o => o.created_at >= now - 2 * D);
  const zero = recent.filter(o => !(o.total > 0) && o.status !== CANCEL);
  if (zero.length) out.push({ kind: "طلبات بدون قيمة", severity: "عالي", text: `${zero.length} طلب بآخر يومين قيمتهم صفر: ${zero.slice(0, 8).map(o => "#" + o.id).join("، ")}` });
  const pastCancel = hist.filter(o => o.created_at < now - 2 * D), pc = pastCancel.length ? pastCancel.filter(o => o.status === CANCEL).length / pastCancel.length : null;
  const rc = recent.length >= 5 ? recent.filter(o => o.status === CANCEL).length / recent.length : null;
  if (pc != null && rc != null && rc > pc * 1.8 && rc > 0.15) out.push({ kind: "إلغاءات مرتفعة", severity: "عالي", text: `نسبة الإلغاء بآخر يومين ${Math.round(rc * 100)}% مقابل ${Math.round(pc * 100)}% قبلها` });
  return { checked_orders: hist.length, items: out };
}

// 9) 💸 كاشف تسرّب الهامش — طلبات ربحها قليل/سالب، وأصناف ما إلها تكلفة مسجّلة
export function marginLeaks(now = Date.now(), days = 60) {
  const costs = {}; for (const c of db.prepare("SELECT product,cost FROM product_costs").all()) costs[c.product.trim()] = c.cost;
  const missing = {}, rows = [];
  for (const o of ordersSince(now - days * D).filter(o => o.status !== CANCEL)) {
    let cost = 0, known = true;
    for (const it of parseItems(o.order_string)) {
      const c = costs[it.name]; if (c == null) { known = false; missing[it.name] = (missing[it.name] || 0) + 1; } else cost += c * it.qty;
    }
    if (known && o.total > 0) rows.push({ id: o.id, label: shortName(o), total: o.total, cost: r1(cost), margin: r1(o.total - cost), margin_pct: pct(o.total - cost, o.total) });
  }
  rows.sort((a, b) => a.margin_pct - b.margin_pct);
  const avgM = rows.length ? r1(rows.reduce((s, r) => s + r.margin_pct, 0) / rows.length) : null;
  return { costs_known: Object.keys(costs).length, measured_orders: rows.length, avg_margin_pct: avgM,
    low_margin: rows.filter(r => r.margin_pct < 20).slice(0, 30),
    missing_costs: Object.entries(missing).sort((a, b) => b[1] - a[1]).map(([product, orders]) => ({ product, orders })) };
}

// 10) 👥 مجموعات الزباين (Cohorts) — من اللي اشترى أول مرة بشهر معيّن، كم واحد رجع؟
export function cohorts(now = Date.now(), months = 6) {
  const all = db.prepare("SELECT phone,page_id,sender_id,created_at,total FROM orders WHERE status NOT IN ('ملغي','ناقص') ORDER BY created_at").all();
  const first = {}, orders = {};
  for (const o of all) { const k = custKey(o); first[k] ??= o.created_at; (orders[k] ||= []).push(o.created_at); }
  const mk = t => new Date(t + TZ).toISOString().slice(0, 7);
  const g = {};
  for (const [k, f] of Object.entries(first)) {
    const m = mk(f); g[m] ||= { month: m, customers: 0, repeat30: 0, repeat90: 0, repeatAny: 0, gaps: [] };
    const x = g[m], os = orders[k]; x.customers++;
    if (os.length > 1) { x.repeatAny++; const gap = os[1] - f; x.gaps.push(gap / D); if (gap <= 30 * D) x.repeat30++; if (gap <= 90 * D) x.repeat90++; }
  }
  const rows = Object.values(g).sort((a, b) => b.month.localeCompare(a.month)).slice(0, months).map(x => ({ month: x.month, customers: x.customers,
    repeat30_pct: pct(x.repeat30, x.customers), repeat90_pct: pct(x.repeat90, x.customers), repeat_any_pct: pct(x.repeatAny, x.customers),
    median_days_to_2nd: x.gaps.length ? r1(median(x.gaps)) : null }));
  return { customers: Object.keys(first).length, cohorts: rows };
}

// 🧮 حاسبة "ماذا لو" — أثر تقليل الإلغاء/رفع متوسط السلة/رفع التحويل على الشهر
export function whatIf({ cancel_cut = 0, aov_up = 0, conv_up = 0 } = {}, now = Date.now()) {
  const os = ordersSince(now - 30 * D);
  const del = os.filter(o => o.status === DONE), can = os.filter(o => o.status === CANCEL);
  const value = del.reduce((s, o) => s + (o.total || 0), 0), aov = del.length ? value / del.length : 0;
  const saved = can.length * (Math.min(100, +cancel_cut || 0) / 100);
  const n2 = (del.length + saved) * (1 + (+conv_up || 0) / 100), v2 = n2 * aov * (1 + (+aov_up || 0) / 100);
  return { base: { delivered: del.length, cancelled: can.length, value: r1(value), aov: r1(aov) }, scenario: { delivered: r1(n2), value: r1(v2), gain: r1(v2 - value) } };
}

export const FEATURES = { sla: slaBoard, risk: cancelRisk, basket: basketPairs, heatmap, areas: areaScorecard, pages: pageScorecard, forecast, anomalies, margin: marginLeaks, cohorts };

export const router = Router();
for (const [k, fn] of Object.entries(FEATURES))
  router.get("/" + k, (req, res) => { try { res.json({ ok: true, ...fn(Date.now(), req.query.days ? Math.max(1, Math.min(365, +req.query.days)) : undefined) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
router.post("/whatif", (req, res) => { try { res.json({ ok: true, ...whatIf(req.body || {}) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });

// اشتراك اختياري بالناقل: كل طلب جديد بيحدّث ذاكرة آخر فحص شذوذ (بدون أي إرسال للزباين)
let started = false, lastAnoms = null;
export async function start() {
  if (started) return true; started = true;
  try {
    const bus = await import("./bus.js");
    bus.on("order.created", () => { try { lastAnoms = { at: Date.now(), ...anomalies() }; } catch {} });
  } catch {}
  return true;
}
router.get("/last-anomalies", (_req, res) => res.json({ ok: true, cached: lastAnoms }));

export default { slug, title, icon, router, start };
