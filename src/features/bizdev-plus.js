// ═══════════════════════════════════════════════════════════
// 🚀 تطوير الأعمال والأرشيف — الإضافات العشر (رامي + سهى)
//
//  1) رادار التوسّع بالمناطق: وين الطلب طالع وين الإلغاء عالي
//  2) منحنى تبنّي الأصناف الجديدة: هل الصنف الجديد عم يتكرر شراؤه؟
//  3) صيّاد الفرص: شو بيسألوا الزباين عنه وإحنا ما بنبيعه
//  4) حاسبة "لو فتحنا صفحة/منطقة جديدة" على متوسطاتك الحقيقية
//  5) مؤشر الاعتماد الخطر: تركّز المبيعات بصفحة/صنف/منطقة (HHI)
//  6) دليل الصفحة الأقوى: ننقل شو بتعمل أحسن صفحة للأضعف
//  7) سجل القرارات بمراجعة: لقطة أرقام وقت القرار ومقارنتها لاحقاً
//  8) جاهزية الأرشيف الشهري: تغطية الفواتير والإلغاءات بلا سبب
//  9) تنظيف الأرشيف: مكررات، وثائق بلا نص/وسوم، عقود ورخص بلا ملف
// 10) تقويم المواعيد الموحّد 90 يوم + مسودة رسالة تجديد للمورّد (مسودة فقط)
//
// 🔴 القاعدة: أرقام حقيقية فقط من الجداول. الناقص بينقال ناقص.
//    ما في أي إرسال تلقائي لأي زبون أو مورّد — مسودات بس.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "bizdev-plus";
export const title = "تطوير الأعمال والأرشيف+";
export const icon = "🚀";

const TZ = 3 * 3600 * 1000;
const DAY = 86400000;

try {
  db.exec(`CREATE TABLE IF NOT EXISTS bizdev_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    hypothesis TEXT NOT NULL DEFAULT '',
    metric TEXT NOT NULL DEFAULT 'revenue',
    baseline REAL,
    review_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    outcome TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`);
} catch (e) { console.error("bizdev-plus schema:", e && e.message); }

// ── أدوات ──
const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
const cols = (t) => hasTable(t) ? db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name) : [];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pct = (a, b) => b ? Math.round((a / b) * 1000) / 10 : null;
const dayStr = (ms) => new Date(Number(ms) + TZ).toISOString().slice(0, 10);
const monthOf = (ms) => dayStr(ms).slice(0, 7);
const dayNum = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "")); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY) : null; };
const todayNum = (now) => dayNum(dayStr(now));
const CANCEL = "ملغي";

export function parseItems(s) {
  const out = [];
  String(s || "").split("+").forEach(part => {
    const p = part.trim(); if (!p) return;
    const m = p.match(/(.+?)\s*\((\d+(?:\.\d+)?)\s*([^)]*)/);
    out.push(m ? { name: m[1].trim(), qty: parseFloat(m[2]) || 1 } : { name: p, qty: 1 });
  });
  return out;
}

function orders(sinceMs) {
  if (!hasTable("orders")) return [];
  return db.prepare("SELECT id,page_id,page_name,sender_id,order_string,total,area,status,created_at FROM orders WHERE created_at >= ? ORDER BY created_at LIMIT 50000").all(sinceMs);
}
const missing = (what) => ({ missing: true, note: `البيانات ناقصة: ${what}` });

// 1) رادار التوسّع بالمناطق
export function areaRadar(now = Date.now()) {
  const rows = orders(now - 60 * DAY);
  if (!rows.length) return { ...missing("ما في طلبات آخر 60 يوم"), rows: [] };
  const mid = now - 30 * DAY, m = new Map();
  for (const o of rows) {
    const a = String(o.area || "").trim() || "(بدون منطقة)";
    const x = m.get(a) || { area: a, recent: 0, prev: 0, cancel: 0, total: 0, revenue: 0 };
    o.created_at >= mid ? x.recent++ : x.prev++;
    x.total++;
    if (o.status === CANCEL) x.cancel++; else x.revenue += Number(o.total) || 0;
    m.set(a, x);
  }
  const out = [...m.values()].map(x => {
    const growth = x.prev ? pct(x.recent - x.prev, x.prev) : null;
    const cancelRate = pct(x.cancel, x.total);
    let verdict = "ثابتة";
    if (x.total < 3) verdict = "عيّنة صغيرة";
    else if (cancelRate >= 30) verdict = "نزيف إلغاء — راجع المندوب/العنوان";
    else if (growth === null && x.recent >= 3) verdict = "منطقة جديدة طالعة";
    else if (growth >= 30) verdict = "فرصة توسّع — زيد إعلان موجّه";
    else if (growth <= -30) verdict = "عم تبرد — افحص السبب";
    return { ...x, revenue: r2(x.revenue), growth_pct: growth, cancel_pct: cancelRate, verdict };
  }).sort((a, b) => b.total - a.total);
  return { rows: out, basis: "مقارنة آخر 30 يوم بالـ30 اللي قبلها من جدول orders" };
}

// 2) منحنى تبنّي الأصناف الجديدة
export function newProductAdoption(now = Date.now()) {
  const all = hasTable("orders") ? db.prepare("SELECT sender_id,order_string,status,created_at FROM orders WHERE status != ? ORDER BY created_at").all(CANCEL) : [];
  if (!all.length) return { ...missing("ما في طلبات"), rows: [] };
  const first = new Map(), buyers = new Map();
  for (const o of all) for (const it of parseItems(o.order_string)) {
    if (!first.has(it.name)) first.set(it.name, o.created_at);
    const b = buyers.get(it.name) || new Map();
    if (o.sender_id) b.set(o.sender_id, (b.get(o.sender_id) || 0) + 1);
    buyers.set(it.name, b);
  }
  const rows = [];
  for (const [name, t] of first) {
    if (t < now - 90 * DAY) continue;
    const b = buyers.get(name) || new Map();
    const uniq = b.size, repeat = [...b.values()].filter(c => c > 1).length;
    const age = Math.max(1, Math.round((now - t) / DAY));
    rows.push({ product: name, first_seen: dayStr(t), age_days: age, buyers: uniq, repeat_buyers: repeat, repeat_pct: pct(repeat, uniq),
      verdict: uniq < 3 ? "لسا بكير — عيّنة صغيرة" : repeat / uniq >= 0.2 ? "ناجح: الناس رجعت تشتريه" : age > 30 ? "ما في تكرار — راجع الجودة/السعر" : "تحت المراقبة" });
  }
  return { rows: rows.sort((a, b) => b.buyers - a.buyers), basis: "أصناف أول ظهور إلها آخر 90 يوم، الشاري المكرر = نفس sender_id اشترى مرتين أو أكثر" };
}

// 3) صيّاد الفرص: أشياء الزباين بيسألوا عنها وإحنا ما بنبيعها
const ASK = /(?:عندكم|عندك|في عندكم|بتبيعو|بتبيعوا|متوفر|متوفرة|بدي|بدّي|بدنا)\s+([^\s؟?،,.!]+)/g;
const STOP = new Set(["اطلب","أطلب","اسأل","أسأل","اعرف","أعرف","سعر","كم","شو","هاد","هاي","هذا","هذه","اشي","إشي","حدا","توصيل","طلب","الطلب","رقم","العنوان","تفاصيل","اياه","إياه","منه","منها","وحدة","واحد","كيلو","علبة","حبة","اشتري","أشتري","اكلم","أحكي","احكي","مرة","كمان","انا","أنا","يا","ب","على","من","في","مع"]);
const norm = (w) => String(w || "").replace(/[ًٌٍَُِّْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة$/, "ه").replace(/^ال/, "").trim();
function knownProducts() {
  const names = new Set();
  for (const t of ["product_costs", "inventory", "price_overrides"]) if (hasTable(t)) for (const r of db.prepare(`SELECT DISTINCT product FROM ${t}`).all()) names.add(r.product);
  if (hasTable("orders")) for (const o of db.prepare("SELECT order_string FROM orders ORDER BY id DESC LIMIT 5000").all()) parseItems(o.order_string).forEach(i => names.add(i.name));
  return [...names].filter(Boolean);
}
export function demandGaps(now = Date.now()) {
  if (!hasTable("messages")) return { ...missing("جدول الرسائل"), rows: [] };
  const msgs = db.prepare("SELECT sender_id,page_name,body FROM messages WHERE direction='in' AND created_at >= ? LIMIT 100000").all(now - 90 * DAY);
  if (!msgs.length) return { ...missing("ما في رسائل واردة آخر 90 يوم"), rows: [] };
  const catalog = knownProducts().map(norm).join(" | ");
  const m = new Map();
  for (const x of msgs) {
    for (const g of String(x.body || "").matchAll(ASK)) {
      const w = norm(g[1]); if (w.length < 3 || STOP.has(w) || STOP.has(g[1])) continue;
      const e = m.get(w) || { term: w, sample: g[0], senders: new Set(), pages: new Set(), asks: 0 };
      e.asks++; if (x.sender_id) e.senders.add(x.sender_id); if (x.page_name) e.pages.add(x.page_name); m.set(w, e);
    }
  }
  const rows = [...m.values()].filter(e => e.senders.size >= 2).map(e => {
    const inCatalog = catalog.includes(e.term);
    return { term: e.term, sample: e.sample, askers: e.senders.size, asks: e.asks, pages: [...e.pages].join("، "), in_catalog: inCatalog,
      verdict: inCatalog ? "موجود عندنا — بس الزبون مش لاقيه: وضّحه بالبوت/المنشورات" : e.senders.size >= 5 ? "فرصة صنف جديد — ادرس مورّد وسعر" : "راقبه" };
  }).sort((a, b) => (a.in_catalog - b.in_catalog) || b.askers - a.askers).slice(0, 40);
  return { rows, scanned: msgs.length, catalog_size: knownProducts().length, basis: "جمل زي «عندكم/بدي/متوفر + كلمة» بالرسائل الواردة آخر 90 يوم، مقارنة بأصناف الطلبات والتكاليف والمخزون" };
}

// متوسطات حقيقية مشتركة
export function baseline(now = Date.now(), days = 30) {
  const rows = orders(now - days * DAY);
  const ok = rows.filter(o => o.status !== CANCEL);
  const rev = ok.reduce((s, o) => s + (Number(o.total) || 0), 0);
  return { orders: rows.length, valid: ok.length, revenue: r2(rev), aov: ok.length ? r2(rev / ok.length) : null,
    cancel_pct: pct(rows.length - ok.length, rows.length), per_day: r2(rows.length / days) };
}

// 4) حاسبة "لو فتحنا صفحة/منطقة"
export function whatIf({ orders_per_day, margin_pct, ad_budget_month = 0, delivery_cost = 0 } = {}, now = Date.now()) {
  const b = baseline(now);
  if (!b.valid) return { ...missing("ما في طلبات آخر 30 يوم لحساب المتوسطات"), baseline: b };
  const opd = Number(orders_per_day) > 0 ? Number(orders_per_day) : r2(b.per_day * 0.3);
  const cancel = (b.cancel_pct || 0) / 100;
  const delivered = opd * 30 * (1 - cancel);
  const m = Number(margin_pct) > 0 ? Number(margin_pct) / 100 : null;
  const revenue = delivered * b.aov;
  const gross = m != null ? revenue * m : null;
  const net = gross != null ? gross - Number(ad_budget_month) - delivered * Number(delivery_cost) : null;
  return { baseline: b, assumptions: { orders_per_day: opd, margin_pct: m != null ? m * 100 : null, ad_budget_month: Number(ad_budget_month), delivery_cost: Number(delivery_cost) },
    month: { delivered: Math.round(delivered), revenue: r2(revenue), gross: gross != null ? r2(gross) : null, net: net != null ? r2(net) : null,
      breakeven_orders_per_day: m != null && b.aov * m - Number(delivery_cost) > 0 ? r2(Number(ad_budget_month) / ((b.aov * m - Number(delivery_cost)) * (1 - cancel)) / 30) : null },
    note: m == null ? "هامش الربح مش مدخل — الربح ما بينحسب" : "" };
}

// 5) مؤشر الاعتماد الخطر
export function concentration(now = Date.now()) {
  const rows = orders(now - 90 * DAY).filter(o => o.status !== CANCEL);
  if (!rows.length) return { ...missing("ما في طلبات آخر 90 يوم"), dims: [] };
  const dim = (label, key) => {
    const m = new Map(); let tot = 0;
    for (const o of rows) { const v = Number(o.total) || 0; tot += v; const k = key(o) || "(غير محدد)"; m.set(k, (m.get(k) || 0) + v); }
    const shares = [...m.entries()].map(([k, v]) => ({ k, share: tot ? v / tot : 0 })).sort((a, b) => b.share - a.share);
    const hhi = Math.round(shares.reduce((s, x) => s + (x.share * 100) ** 2, 0));
    return { dim: label, hhi, top: shares[0] ? { name: shares[0].k, share_pct: r2(shares[0].share * 100) } : null, count: shares.length,
      risk: hhi > 5000 ? "خطر عالي — اعتماد على مصدر واحد" : hhi > 2500 ? "متوسط — نوّع" : "موزّع وصحي" };
  };
  const itemRows = [];
  for (const o of rows) { const its = parseItems(o.order_string); its.forEach(i => itemRows.push({ total: (Number(o.total) || 0) / (its.length || 1), name: i.name })); }
  const prodDim = (() => {
    const m = new Map(); let tot = 0;
    for (const r of itemRows) { tot += r.total; m.set(r.name, (m.get(r.name) || 0) + r.total); }
    const s = [...m.entries()].map(([k, v]) => ({ k, share: tot ? v / tot : 0 })).sort((a, b) => b.share - a.share);
    const hhi = Math.round(s.reduce((a, x) => a + (x.share * 100) ** 2, 0));
    return { dim: "الصنف (تقريبي: قيمة الطلب مقسومة على أصنافه)", hhi, top: s[0] ? { name: s[0].k, share_pct: r2(s[0].share * 100) } : null, count: s.length,
      risk: hhi > 5000 ? "خطر عالي — اعتماد على مصدر واحد" : hhi > 2500 ? "متوسط — نوّع" : "موزّع وصحي" };
  })();
  return { dims: [dim("الصفحة", o => o.page_name || o.page_id), dim("المنطقة", o => String(o.area || "").trim()), prodDim], basis: "HHI على قيمة المبيعات آخر 90 يوم (فوق 2500 = تركّز)" };
}

// 6) دليل الصفحة الأقوى: شو بتعمل أحسن صفحة وكيف ننقله للأضعف
export function pagePlaybook(now = Date.now()) {
  const rows = orders(now - 60 * DAY);
  if (!rows.length) return { ...missing("ما في طلبات آخر 60 يوم"), pages: [], tips: [] };
  const chat = new Map();
  if (hasTable("messages")) for (const r of db.prepare("SELECT page_id,COUNT(DISTINCT sender_id) n FROM messages WHERE direction='in' AND created_at >= ? GROUP BY page_id").all(now - 60 * DAY)) chat.set(r.page_id, r.n);
  const m = new Map();
  for (const o of rows) {
    const k = o.page_id || "(بدون)";
    const x = m.get(k) || { page_id: k, page: o.page_name || k, orders: 0, cancel: 0, revenue: 0, buyers: new Set(), items: new Map() };
    x.orders++; if (o.sender_id) x.buyers.add(o.sender_id);
    if (o.status === CANCEL) x.cancel++; else { x.revenue += Number(o.total) || 0; parseItems(o.order_string).forEach(i => x.items.set(i.name, (x.items.get(i.name) || 0) + 1)); }
    m.set(k, x);
  }
  const pages = [...m.values()].map(x => {
    const ok = x.orders - x.cancel, chatters = chat.get(x.page_id) || null;
    return { page_id: x.page_id, page: x.page, orders: x.orders, chatters, buyers: x.buyers.size, conv_pct: chatters ? pct(x.buyers.size, chatters) : null,
      cancel_pct: pct(x.cancel, x.orders), aov: ok ? r2(x.revenue / ok) : null, revenue: r2(x.revenue),
      top_items: [...x.items.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]) };
  });
  const score = (p) => (p.conv_pct ?? 0) * 2 + (p.aov ?? 0) / 2 - (p.cancel_pct ?? 0);
  const eligible = pages.filter(p => p.orders >= 5);
  const best = [...(eligible.length ? eligible : pages)].sort((a, b) => score(b) - score(a))[0];
  const prices = hasTable("price_overrides") ? db.prepare("SELECT page_id,product,price FROM price_overrides").all() : [];
  const priceOf = (pg, pr) => prices.find(r => r.page_id === pg && r.product === pr)?.price;
  const tips = [];
  for (const p of pages) {
    if (p.page_id === best.page_id) continue;
    const t = [];
    if (best.conv_pct != null && p.conv_pct != null && p.conv_pct < best.conv_pct * 0.7) t.push(`التحويل ${p.conv_pct}% مقابل ${best.conv_pct}% — انسخ سكربت ردود البوت تبع «${best.page}»`);
    if (best.aov != null && p.aov != null && p.aov < best.aov * 0.8) t.push(`متوسط السلة ${p.aov} مقابل ${best.aov} — اعرض أصنافهم الأولى: ${best.top_items.join("، ")}`);
    if (p.cancel_pct != null && best.cancel_pct != null && p.cancel_pct > best.cancel_pct + 10) t.push(`الإلغاء ${p.cancel_pct}% مقابل ${best.cancel_pct}% — طبّق نفس خطوة تأكيد الطلب`);
    for (const it of best.top_items) { const a = priceOf(best.page_id, it), b = priceOf(p.page_id, it); if (a != null && b != null && a !== b) t.push(`سعر «${it}» هون ${b} وبالصفحة الأقوى ${a}`); }
    const missingItems = best.top_items.filter(i => !p.top_items.includes(i));
    if (missingItems.length) t.push(`أصناف ناجحة بالأقوى مش بارزة هون: ${missingItems.join("، ")}`);
    if (p.chatters == null) t.push("ما في رسائل مسجّلة لهالصفحة — التحويل ناقص");
    tips.push({ page: p.page, tips: t.length ? t : ["قريبة من الأقوى — ما في فجوة واضحة"] });
  }
  return { best: best.page, pages: pages.sort((a, b) => score(b) - score(a)), tips, basis: "آخر 60 يوم: محادثين (messages) ← مشترين ← إلغاء ومتوسط سلة (orders) + أسعار الصفحات (price_overrides)" };
}

// 7) سجل القرارات
function metricValue(metric, now) {
  const b = baseline(now);
  return metric === "orders" ? b.orders : metric === "aov" ? b.aov : metric === "cancel_pct" ? b.cancel_pct : b.revenue;
}
export function addDecision({ title, hypothesis = "", metric = "revenue", review_days = 30 } = {}, now = Date.now()) {
  if (!String(title || "").trim()) throw new Error("العنوان مطلوب");
  if (!["revenue", "orders", "aov", "cancel_pct"].includes(metric)) metric = "revenue";
  const info = db.prepare("INSERT INTO bizdev_decisions (title,hypothesis,metric,baseline,review_at,created_at) VALUES (?,?,?,?,?,?)")
    .run(String(title).trim(), String(hypothesis), metric, metricValue(metric, now), dayStr(now + Math.max(1, Number(review_days) || 30) * DAY), now);
  return info.lastInsertRowid;
}
export function closeDecision(id, outcome = "") {
  return db.prepare("UPDATE bizdev_decisions SET status='closed', outcome=? WHERE id=?").run(String(outcome), Number(id)).changes;
}
export function decisions(now = Date.now()) {
  const t = todayNum(now);
  return { rows: db.prepare("SELECT * FROM bizdev_decisions ORDER BY status, review_at").all().map(d => {
    const cur = metricValue(d.metric, now);
    return { ...d, current: cur, change_pct: d.baseline ? pct(cur - d.baseline, d.baseline) : null, due: d.status === "open" && dayNum(d.review_at) <= t };
  }), basis: "المؤشر الحالي = آخر 30 يوم من orders؛ الأساس = نفس المؤشر لحظة تسجيل القرار" };
}

// 8) جاهزية الأرشيف الشهري
export function monthlyArchive(now = Date.now()) {
  if (!hasTable("orders")) return { ...missing("جدول الطلبات"), rows: [] };
  const c = cols("orders"), hasInv = c.includes("invoice_no"), hasReason = c.includes("cancel_reason");
  const rows = db.prepare(`SELECT status,created_at${hasInv ? ",invoice_no" : ""}${hasReason ? ",cancel_reason" : ""} FROM orders WHERE created_at >= ?`).all(now - 180 * DAY);
  const m = new Map();
  for (const o of rows) {
    const k = monthOf(o.created_at);
    const x = m.get(k) || { month: k, orders: 0, delivered: 0, delivered_no_invoice: 0, cancelled: 0, cancel_no_reason: 0 };
    x.orders++;
    if (o.status === "تم التسليم") { x.delivered++; if (hasInv && !String(o.invoice_no || "").trim()) x.delivered_no_invoice++; }
    if (o.status === CANCEL) { x.cancelled++; if (hasReason && !String(o.cancel_reason || "").trim()) x.cancel_no_reason++; }
    m.set(k, x);
  }
  const docsByMonth = new Map();
  if (hasTable("docs_files")) for (const r of db.prepare("SELECT doc_date FROM docs_files").all()) { const k = String(r.doc_date || "").slice(0, 7); if (k) docsByMonth.set(k, (docsByMonth.get(k) || 0) + 1); }
  const out = [...m.values()].sort((a, b) => b.month.localeCompare(a.month)).map(x => {
    const gaps = x.delivered_no_invoice + x.cancel_no_reason;
    const docs = docsByMonth.get(x.month) || 0;
    const score = Math.max(0, 100 - (x.delivered ? Math.round(x.delivered_no_invoice / x.delivered * 50) : 0) - (x.cancelled ? Math.round(x.cancel_no_reason / x.cancelled * 30) : 0) - (docs ? 0 : 20));
    return { ...x, archived_docs: docs, gaps, score };
  });
  return { rows: out, invoice_tracked: hasInv, reason_tracked: hasReason, docs_table: hasTable("docs_files"), basis: "تغطية الفواتير للمسلّم، سبب الإلغاء، ووجود وثائق مؤرشفة بتاريخ الشهر" };
}

// 9) تنظيف الأرشيف
export function archiveHygiene() {
  if (!hasTable("docs_files")) return { ...missing("جدول docs_files (وحدة الأرشيف ما اشتغلت بعد)"), items: [] };
  const items = [];
  for (const g of db.prepare("SELECT size,ext,GROUP_CONCAT(id) ids,GROUP_CONCAT(title,' | ') titles,COUNT(*) n FROM docs_files WHERE size>0 GROUP BY size,ext HAVING n>1").all())
    items.push({ kind: "مكرر محتمل", priority: 2, detail: `${g.n} ملفات بنفس الحجم والنوع: ${g.titles}`, ids: g.ids });
  for (const f of db.prepare("SELECT id,title FROM docs_files WHERE extracted=0").all()) items.push({ kind: "بلا نص قابل للبحث", priority: 3, detail: f.title, ids: String(f.id) });
  for (const f of db.prepare("SELECT id,title FROM docs_files WHERE TRIM(tags)='' AND (folder='عام' OR folder='')").all()) items.push({ kind: "بلا وسوم ولا مجلد", priority: 4, detail: f.title, ids: String(f.id) });
  if (hasTable("docs_contracts")) for (const c of db.prepare("SELECT id,title FROM docs_contracts WHERE file_id IS NULL").all()) items.push({ kind: "عقد بلا نسخة موقعة", priority: 1, detail: c.title, ids: "c" + c.id });
  if (hasTable("docs_licenses")) for (const l of db.prepare("SELECT id,name FROM docs_licenses WHERE file_id IS NULL").all()) items.push({ kind: "رخصة بلا صورة", priority: 1, detail: l.name, ids: "l" + l.id });
  if (hasTable("docs_required")) for (const r of db.prepare("SELECT doc_type FROM docs_required WHERE doc_type NOT IN (SELECT DISTINCT doc_type FROM docs_files)").all()) items.push({ kind: "نوع وثيقة مطلوب وما في ولا نسخة", priority: 1, detail: r.doc_type, ids: "" });
  const total = db.prepare("SELECT COUNT(*) n FROM docs_files").get().n;
  return { items: items.sort((a, b) => a.priority - b.priority), total_files: total, score: total ? Math.max(0, 100 - items.length * 5) : null };
}

// 10) تقويم المواعيد الموحّد + مسودة تجديد
export function deadlines(now = Date.now(), horizon = 90) {
  const t = todayNum(now), out = [];
  const push = (date, kind, name, extra = {}) => { const d = dayNum(date); if (d == null) return; const left = d - t; if (left <= horizon) out.push({ date, kind, name, days_left: left, overdue: left < 0, ...extra }); };
  if (hasTable("docs_licenses")) for (const l of db.prepare("SELECT id,name,expires_at FROM docs_licenses").all()) push(l.expires_at, "انتهاء رخصة", l.name);
  if (hasTable("docs_contracts")) for (const c of db.prepare("SELECT id,title,party,ends_at,notice_days FROM docs_contracts").all()) {
    const e = dayNum(c.ends_at); if (e == null) continue;
    push(dayStr((e - (Number(c.notice_days) || 0)) * DAY), "آخر يوم إشعار عقد", c.title, { contract_id: c.id, party: c.party });
    push(c.ends_at, "انتهاء عقد", c.title, { contract_id: c.id, party: c.party });
  }
  for (const d of db.prepare("SELECT id,title,review_at FROM bizdev_decisions WHERE status='open'").all()) push(d.review_at, "مراجعة قرار", d.title);
  return { rows: out.sort((a, b) => a.days_left - b.days_left), missing_sources: ["docs_licenses", "docs_contracts"].filter(x => !hasTable(x)) };
}
export function renewalDraft(contractId) {
  if (!hasTable("docs_contracts")) return null;
  const c = db.prepare("SELECT * FROM docs_contracts WHERE id=?").get(Number(contractId));
  if (!c) return null;
  return { contract: c.title, party: c.party, draft: `مرحبا ${c.party || "حضرتكم"}،\nبالإشارة لاتفاقية "${c.title}" اللي بتنتهي بتاريخ ${c.ends_at}، حابين نبلّغكم برغبتنا بمناقشة التجديد ومراجعة الشروط (الأسعار، مواعيد التوريد، شروط الدفع) قبل موعد الانتهاء.\nياريت تحددولنا وقت مناسب للتواصل.\nمع الشكر.`, note: "مسودة فقط — انسخها وابعثها بنفسك" };
}

// ═══════════════ المسارات ═══════════════
export const router = Router();
const wrap = (fn) => (req, res) => { try { res.json({ ok: true, ...fn(req) }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); } };
router.get("/areas", wrap(() => areaRadar()));
router.get("/adoption", wrap(() => newProductAdoption()));
router.get("/gaps", wrap(() => demandGaps()));
router.get("/whatif", wrap((req) => whatIf(req.query)));
router.get("/concentration", wrap(() => concentration()));
router.get("/playbook", wrap(() => pagePlaybook()));
router.get("/decisions", wrap(() => decisions()));
router.post("/decisions", wrap((req) => ({ id: addDecision(req.body || {}) })));
router.post("/decisions/:id/close", wrap((req) => ({ changed: closeDecision(req.params.id, (req.body || {}).outcome) })));
router.get("/archive-month", wrap(() => monthlyArchive()));
router.get("/hygiene", wrap(() => archiveHygiene()));
router.get("/deadlines", wrap(() => deadlines()));
router.get("/renewal-draft/:id", wrap((req) => { const d = renewalDraft(req.params.id); if (!d) throw new Error("العقد مش موجود"); return d; }));

let started = false;
export function start() { if (started) return; started = true; }
