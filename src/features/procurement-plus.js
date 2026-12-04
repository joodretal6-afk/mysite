// ═══════════════════════════════════════════════════════════
// 🧠 المشتريات الذكية (procurement-plus) — 10 إضافات فوق وحدة «procure»
//
//  1) runway      — متى بخلص كل صنف؟ (سرعة البيع الحقيقية ÷ الرصيد) + «آخر يوم تطلب فيه» حسب مدة توريد المورد
//  2) creep       — كاشف زحف الأسعار: آخر سعر شراء مقابل وسيط الأسعار السابقة
//  3) leak        — تسريب الفلوس: اشتريت أغلى من أرخص سعر مسجّل عند مورد ثاني
//  4) risk        — خطر الاعتماد على مورد واحد (حصة الإنفاق + أصناف بمصدر وحيد)
//  5) stale       — قوائم أسعار قديمة + رسالة جاهزة تطلب فيها أسعار جديدة (مسودة، إنت بتبعتها)
//  6) sla         — مؤقت تأخير أوامر الشراء + رسالة متابعة جاهزة للمورد
//  7) cashplan    — تقويم الدفع: شو لازم تدفع للموردين خلال 7/14/30 يوم حسب شروط الدفع
//  8) deadbuy     — أصناف اشتريتها وما بتتحرك: وقف شراءها (فلوس نايمة)
//  9) squeeze     — ضغط الهامش: أصناف ارتفعت كلفتها وصار هامشها رفيع أو سالب
// 10) whatif      — حاسبة «لو اشتريت بالجملة»: التوفير، الفلوس المحجوزة، وأيام التغطية
//
// 🔴 القاعدة: ولا رقم مخترع. أي جدول ناقص → missing مع شرح. ولا رسالة بتنبعت تلقائياً.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "procurement-plus";
export const title = "المشتريات الذكية";
export const icon = "🧠";

const DAY = 864e5, TZ = 3 * 3600000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const dayStr = (ts) => new Date(Number(ts) + TZ).toISOString().slice(0, 10);
const norm = (s) => String(s ?? "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim().replace(/\s+/g, " ");

function hasTable(name) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name); } catch { return false; }
}
function need(...tables) {
  const miss = tables.filter((t) => !hasTable(t));
  return miss.length ? { ok: true, missing: miss, note: `ما في بيانات: الجداول (${miss.join("، ")}) مش موجودة بعد — فعّل وحدة الجرد/المشتريات وسجّل حركات.`, rows: [] } : null;
}
function median(a) {
  const s = [...a].sort((x, y) => x - y); if (!s.length) return null;
  const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function stockMap() {
  const m = new Map();
  for (const r of db.prepare(`SELECT i.id, i.name, i.unit, i.cost, i.price, i.reorder_point,
      COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.item_id=i.id),0) stock FROM stock_items i WHERE i.active=1`).all()) m.set(r.id, r);
  return m;
}
function salesRate(days, now) {
  const since = now - days * DAY, out = new Map();
  for (const r of db.prepare(`SELECT item_id, SUM(-qty) q FROM stock_moves WHERE kind='بيع' AND at>=? GROUP BY item_id`).all(since))
    out.set(r.item_id, (Number(r.q) || 0) / days);
  return out;
}
function supplierLeadFor(itemName) {
  if (!hasTable("procure_prices")) return null;
  const all = db.prepare(`SELECT s.name, s.lead_days, p.price, p.item_name FROM procure_prices p JOIN procure_suppliers s ON s.id=p.supplier_id
    WHERE s.active=1 ORDER BY p.price`).all();
  return all.find((x) => norm(x.item_name) === norm(itemName)) || null;
}

// 1) متى بخلص كل صنف
export function runway({ days = 30, now = Date.now() } = {}) {
  const m = need("stock_items", "stock_moves"); if (m) return m;
  const items = stockMap(), rate = salesRate(days, now), rows = [];
  for (const it of items.values()) {
    const v = rate.get(it.id) || 0, stock = r2(it.stock);
    const sup = supplierLeadFor(it.name);
    const lead = sup ? Number(sup.lead_days) || 0 : null;
    if (v <= 0) { rows.push({ item: it.name, unit: it.unit, stock, daily: 0, days_left: null, order_by: null, lead_days: lead, supplier: sup?.name || null, status: "ما في مبيعات مسجّلة بالفترة", level: "none" }); continue; }
    const left = stock / v;
    const orderIn = lead == null ? null : left - lead;
    const level = left <= 0 ? "out" : orderIn != null && orderIn <= 0 ? "late" : left <= 7 ? "soon" : "ok";
    rows.push({ item: it.name, unit: it.unit, stock, daily: r2(v), days_left: r1(left),
      stockout_date: left > 0 ? dayStr(now + left * DAY) : dayStr(now),
      lead_days: lead, supplier: sup?.name || null,
      order_by: orderIn == null ? null : dayStr(now + Math.max(0, orderIn) * DAY),
      status: level === "out" ? "خلص" : level === "late" ? "متأخر! اطلب اليوم" : level === "soon" ? "قرّب يخلص" : "تمام",
      lead_note: lead == null ? "ما في مورد مسجّل بسعر لهالصنف — مدة التوريد مجهولة" : `مدة توريد ${sup.name}: ${lead} يوم`, level });
  }
  const ord = { out: 0, late: 1, soon: 2, ok: 3, none: 4 };
  rows.sort((a, b) => ord[a.level] - ord[b.level] || (a.days_left ?? 1e9) - (b.days_left ?? 1e9));
  return { ok: true, window_days: days, rows };
}

function purchaseHistory() {
  // مصدران حقيقيان: سجل المقر + تاريخ تكلفة procure
  const out = [];
  if (hasTable("hq_purchase_log"))
    for (const r of db.prepare(`SELECT item_name item, supplier_name supplier, unit_cost price, qty, created_at at FROM hq_purchase_log WHERE undone_at IS NULL AND unit_cost>0`).all()) out.push({ ...r, src: "hq" });
  if (hasTable("procure_cost_hist") && hasTable("procure_suppliers"))
    for (const r of db.prepare(`SELECT h.item_name item, s.name supplier, h.price, NULL qty, h.at FROM procure_cost_hist h LEFT JOIN procure_suppliers s ON s.id=h.supplier_id WHERE h.price>0`).all()) out.push({ ...r, src: "procure" });
  return out.sort((a, b) => a.at - b.at);
}

// 2) زحف الأسعار
export function creep({ threshold = 8 } = {}) {
  const h = purchaseHistory();
  if (!h.length) return { ok: true, missing: ["purchase history"], note: "ما في مشتريات مسجّلة بسعر — سجّل مشترياتك عشان نراقب الأسعار.", rows: [] };
  const by = new Map(); for (const r of h) { const k = norm(r.item); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const rows = [];
  for (const list of by.values()) {
    if (list.length < 3) continue;
    const last = list[list.length - 1], prev = list.slice(0, -1).map((x) => Number(x.price));
    const med = median(prev), pct = med ? ((last.price - med) / med) * 100 : 0;
    const first = list[0], spanPct = first.price ? ((last.price - first.price) / first.price) * 100 : 0;
    if (Math.abs(pct) >= threshold) rows.push({ item: last.item, last_price: r2(last.price), last_supplier: last.supplier, last_at: dayStr(last.at),
      median_before: r2(med), change_pct: r1(pct), since_first_pct: r1(spanPct), samples: list.length,
      verdict: pct > 0 ? "السعر طالع عن معدله — فاوض أو قارن" : "السعر نازل — فرصة تخزّن" });
  }
  rows.sort((a, b) => b.change_pct - a.change_pct);
  return { ok: true, threshold, note: "بنحتاج 3 مشتريات على الأقل للصنف عشان نحكم.", rows };
}

// 3) تسريب الفلوس
export function leak({ days = 90, now = Date.now() } = {}) {
  if (!hasTable("hq_purchase_log")) return { ok: true, missing: ["hq_purchase_log"], note: "ما في سجل مشتريات.", rows: [], total_leak: null };
  if (!hasTable("procure_prices")) return { ok: true, missing: ["procure_prices"], note: "ما في قائمة أسعار موردين نقارن فيها.", rows: [], total_leak: null };
  const prices = db.prepare(`SELECT p.item_name, p.price, s.name sup FROM procure_prices p JOIN procure_suppliers s ON s.id=p.supplier_id WHERE s.active=1`).all();
  const rows = []; let total = 0;
  for (const b of db.prepare(`SELECT item_name, supplier_name, unit_cost, qty, created_at FROM hq_purchase_log WHERE undone_at IS NULL AND created_at>=?`).all(now - days * DAY)) {
    const alt = prices.filter((p) => norm(p.item_name) === norm(b.item_name) && norm(p.sup) !== norm(b.supplier_name)).sort((a, c) => a.price - c.price)[0];
    if (!alt || alt.price >= b.unit_cost) continue;
    const extra = (b.unit_cost - alt.price) * (Number(b.qty) || 0); total += extra;
    rows.push({ at: dayStr(b.created_at), item: b.item_name, bought_from: b.supplier_name, paid: r2(b.unit_cost), qty: b.qty, cheaper: alt.sup, cheaper_price: r2(alt.price), extra: r2(extra) });
  }
  rows.sort((a, b) => b.extra - a.extra);
  return { ok: true, window_days: days, total_leak: r2(total), note: "المقارنة مع قائمة الأسعار الحالية — ممكن السعر الأرخص انسجل بعد الشراء.", rows };
}

// 4) خطر الاعتماد على مورد
export function risk({ days = 90, now = Date.now() } = {}) {
  const m = need("hq_purchase_log"); if (m) return { ...m, single_source: [] };
  const sp = db.prepare(`SELECT supplier_name sup, SUM(total) t, COUNT(DISTINCT item_name) items FROM hq_purchase_log WHERE undone_at IS NULL AND created_at>=? GROUP BY supplier_name ORDER BY t DESC`).all(now - days * DAY);
  const tot = sp.reduce((a, r) => a + (Number(r.t) || 0), 0);
  const rows = sp.map((r) => ({ supplier: r.sup || "بدون مورد", spend: r2(r.t), share_pct: tot ? r1((r.t / tot) * 100) : null, items: r.items }));
  const hhi = tot ? Math.round(rows.reduce((a, r) => a + (r.share_pct || 0) ** 2, 0)) : null;
  const single = [];
  const itemSups = db.prepare(`SELECT item_name, COUNT(DISTINCT supplier_name) n, MAX(supplier_name) sup FROM hq_purchase_log WHERE undone_at IS NULL GROUP BY item_name`).all();
  const alt = hasTable("procure_prices") ? db.prepare("SELECT item_name, COUNT(DISTINCT supplier_id) n FROM procure_prices GROUP BY item_name").all() : [];
  for (const r of itemSups) {
    const a = alt.find((x) => norm(x.item_name) === norm(r.item_name));
    if (r.n <= 1 && (!a || a.n <= 1)) single.push({ item: r.item_name, only_supplier: r.sup, advice: "دوّر على مورد بديل وسجّل سعره — لو وقف هالمورد بيوقف الصنف" });
  }
  return { ok: true, window_days: days, total_spend: r2(tot), hhi, level: hhi == null ? null : hhi > 5000 ? "عالي" : hhi > 2500 ? "متوسط" : "منخفض", rows, single_source: single };
}

// 5) قوائم أسعار قديمة + مسودة طلب أسعار
export function stale({ days = 30, now = Date.now() } = {}) {
  const m = need("procure_prices", "procure_suppliers"); if (m) return m;
  const rows = [];
  for (const s of db.prepare("SELECT id, name, phone FROM procure_suppliers WHERE active=1").all()) {
    const its = db.prepare("SELECT item_name, unit, price, updated_at FROM procure_prices WHERE supplier_id=? AND updated_at<? ORDER BY updated_at").all(s.id, now - days * DAY);
    if (!its.length) continue;
    const oldest = Math.floor((now - its[0].updated_at) / DAY);
    const draft = `مرحبا ${s.name}، كيفك؟ بدنا نحدّث أسعارك عنا لو سمحت:\n` + its.map((i) => `• ${i.item_name} (${i.unit}) — آخر سعر عنا ${r2(i.price)}`).join("\n") + `\nابعتلنا الأسعار الحالية والكمية المتوفرة. يعطيك العافية 🙏`;
    rows.push({ supplier_id: s.id, supplier: s.name, has_phone: !!s.phone, items: its.length, oldest_days: oldest, draft });
  }
  rows.sort((a, b) => b.oldest_days - a.oldest_days);
  return { ok: true, stale_after_days: days, note: "الرسائل مسودات — انسخها وابعتها إنت.", rows };
}

// 6) مؤقت تأخير أوامر الشراء
export function sla({ now = Date.now() } = {}) {
  const m = need("procure_orders", "procure_suppliers"); if (m) return m;
  const rows = [];
  for (const o of db.prepare(`SELECT o.*, s.name sup, s.lead_days FROM procure_orders o LEFT JOIN procure_suppliers s ON s.id=o.supplier_id WHERE o.status IN ('مرسل','مستلم جزئي')`).all()) {
    let due = null, basis;
    if (/^\d{4}-\d{2}-\d{2}$/.test(o.expected_at || "")) { due = Date.parse(o.expected_at + "T23:59:59Z") - TZ; basis = "الموعد المتفق عليه"; }
    else if (o.sent_at && Number(o.lead_days) > 0) { due = o.sent_at + o.lead_days * DAY; basis = `مدة التوريد (${o.lead_days} يوم)`; }
    else basis = "ما في موعد ولا مدة توريد مسجّلة";
    const late = due == null ? null : r1((now - due) / DAY);
    const lines = db.prepare("SELECT item_name, qty, received_qty FROM procure_order_lines WHERE order_id=?").all(o.id);
    const missing = lines.filter((l) => l.received_qty < l.qty).map((l) => `${l.item_name}: ${r2(l.qty - l.received_qty)}`);
    rows.push({ order_id: o.id, supplier: o.sup, status: o.status, sent: o.sent_at ? dayStr(o.sent_at) : null, due: due ? dayStr(due) : null, basis,
      late_days: late, level: late == null ? "unknown" : late > 0 ? "late" : late > -1 ? "today" : "ok",
      draft: `مرحبا ${o.sup || ""}، بخصوص طلبيتنا رقم ${o.id}${due ? ` (موعدها ${dayStr(due)})` : ""}. لسا ناقص: ${missing.join("، ") || "—"}. إيمتى بتوصل؟`});
  }
  rows.sort((a, b) => (b.late_days ?? -1e9) - (a.late_days ?? -1e9));
  return { ok: true, rows };
}

// 7) تقويم الدفع
const TERM_DAYS = { "نقدي": 0, "آجل 7 أيام": 7, "آجل 15 يوم": 15, "آجل 30 يوم": 30 };
export function cashplan({ now = Date.now() } = {}) {
  const m = need("procure_bills", "procure_suppliers", "procure_payments"); if (m) return m;
  const rows = []; const buckets = { overdue: 0, d7: 0, d14: 0, d30: 0, later: 0, unknown: 0 };
  for (const s of db.prepare("SELECT id, name, pay_terms FROM procure_suppliers").all()) {
    const bills = db.prepare("SELECT id, amount, bill_date, created_at FROM procure_bills WHERE supplier_id=? ORDER BY COALESCE(NULLIF(bill_date,''), created_at), id").all(s.id);
    let paid = db.prepare("SELECT COALESCE(SUM(amount),0) t FROM procure_payments WHERE supplier_id=?").get(s.id).t;
    for (const b of bills) {                       // FIFO: الدفعات بتسكّر أقدم فاتورة
      const use = Math.min(paid, b.amount); paid -= use; const open = r2(b.amount - use);
      if (open <= 0) continue;
      const base = /^\d{4}-\d{2}-\d{2}$/.test(b.bill_date || "") ? Date.parse(b.bill_date + "T00:00:00Z") - TZ : b.created_at;
      const td = TERM_DAYS[s.pay_terms];
      const due = td == null ? null : base + td * DAY, dd = due == null ? null : (due - now) / DAY;
      const k = dd == null ? "unknown" : dd < 0 ? "overdue" : dd <= 7 ? "d7" : dd <= 14 ? "d14" : dd <= 30 ? "d30" : "later";
      buckets[k] = r2(buckets[k] + open);
      rows.push({ supplier: s.name, bill_id: b.id, open, terms: s.pay_terms, due: due ? dayStr(due) : null, days_to_due: dd == null ? null : r1(dd), bucket: k });
    }
  }
  rows.sort((a, b) => (a.days_to_due ?? 1e9) - (b.days_to_due ?? 1e9));
  return { ok: true, buckets, note: "الدفعات بتتوزّع على أقدم فاتورة أول. «بالأمانة» ما إلها موعد → unknown.", rows };
}

// 8) أصناف نايمة
export function deadbuy({ days = 30, now = Date.now() } = {}) {
  const m = need("stock_items", "stock_moves"); if (m) return m;
  const items = stockMap(), rate = salesRate(days, now), rows = [];
  const lastBuy = new Map();
  if (hasTable("hq_purchase_log")) for (const r of db.prepare("SELECT item_id, MAX(created_at) at FROM hq_purchase_log WHERE undone_at IS NULL GROUP BY item_id").all()) lastBuy.set(r.item_id, r.at);
  for (const it of items.values()) {
    if (it.stock <= 0) continue;
    const v = rate.get(it.id) || 0, value = r2(it.stock * (Number(it.cost) || 0));
    const cover = v > 0 ? it.stock / v : null;
    if (v > 0 && cover <= 60) continue;
    rows.push({ item: it.name, stock: r2(it.stock), unit: it.unit, cost: r2(it.cost), tied_cash: value, daily_sales: r2(v),
      cover_days: cover == null ? null : Math.round(cover), last_bought: lastBuy.has(it.id) ? dayStr(lastBuy.get(it.id)) : null,
      advice: v === 0 ? `ما انباع ولا حبة آخر ${days} يوم — وقّف شراءه واعمل عليه عرض` : "مخزونه بيكفي أكثر من شهرين — لا تشتري منه" });
  }
  rows.sort((a, b) => b.tied_cash - a.tied_cash);
  return { ok: true, window_days: days, total_tied: r2(rows.reduce((a, r) => a + r.tied_cash, 0)), rows };
}

// 9) ضغط الهامش
export function squeeze({ min_margin = 15 } = {}) {
  const m = need("stock_items"); if (m) return m;
  const rows = [];
  for (const it of db.prepare("SELECT name, cost, price FROM stock_items WHERE active=1").all()) {
    if (!(it.price > 0)) { if (it.cost > 0) rows.push({ item: it.name, cost: r2(it.cost), price: null, margin_pct: null, verdict: "سعر البيع مش مسجّل — ما بنقدر نحسب الهامش" }); continue; }
    if (!(it.cost > 0)) continue;
    const mp = ((it.price - it.cost) / it.price) * 100;
    if (mp < min_margin) rows.push({ item: it.name, cost: r2(it.cost), price: r2(it.price), margin_pct: r1(mp),
      fair_price: r2(it.cost / (1 - min_margin / 100)), verdict: mp < 0 ? "بتخسر بكل حبة!" : "هامش رفيع — راجع السعر أو المورد" });
  }
  rows.sort((a, b) => (a.margin_pct ?? 1e9) - (b.margin_pct ?? 1e9));
  return { ok: true, min_margin, note: "الهامش = (سعر البيع − الكلفة) ÷ سعر البيع. التوصيل مش محسوب.", rows };
}

// 10) حاسبة الشراء بالجملة
export function whatif({ item, qty, price, now = Date.now() } = {}) {
  const m = need("stock_items", "stock_moves"); if (m) return m;
  const it = [...stockMap().values()].find((x) => norm(x.name) === norm(item));
  if (!it) return { ok: false, error: "الصنف مش موجود بالجرد" };
  const q = Number(qty), p = Number(price);
  if (!(q > 0) || !(p > 0)) return { ok: false, error: "لازم كمية وسعر أكبر من صفر" };
  const v = salesRate(30, now).get(it.id) || 0, cur = Number(it.cost) || 0;
  const cover = v > 0 ? (it.stock + q) / v : null;
  return { ok: true, item: it.name, current_cost: r2(cur), new_price: r2(p), qty: q, cash_out: r2(q * p),
    saving: cur > 0 ? r2((cur - p) * q) : null, daily_sales: r2(v), cover_days: cover == null ? null : Math.round(cover),
    verdict: v === 0 ? "ما في مبيعات بآخر 30 يوم — شراء جملة خطر" : cover > 90 ? "بيكفي أكثر من 3 شهور — فلوسك بتنام والجبنة ممكن تخرب" : cur > 0 && p >= cur ? "ما في توفير بالسعر" : "صفقة منطقية" };
}

export const FEATURES = { runway, creep, leak, risk, stale, sla, cashplan, deadbuy, squeeze, whatif };

export const router = Router();
router.use(express.json({ limit: "20kb" }));
for (const [k, fn] of Object.entries(FEATURES)) {
  router.get("/" + k, (req, res) => {
    try {
      const q = {}; for (const [a, b] of Object.entries(req.query)) q[a] = ["item"].includes(a) ? String(b) : Number(b) || undefined;
      for (const a of Object.keys(q)) if (q[a] === undefined) delete q[a];
      res.json(fn(q));
    } catch (e) { res.status(500).json({ ok: false, error: e && e.message }); }
  });
}
router.get("/all", (req, res) => {
  const out = {};
  for (const [k, fn] of Object.entries(FEATURES)) if (k !== "whatif") { try { out[k] = fn({}); } catch (e) { out[k] = { ok: false, error: e.message }; } }
  res.json({ ok: true, ...out });
});
