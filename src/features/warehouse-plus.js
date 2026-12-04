// ═══════════════════════════════════════════════════════════
// 🧠 المستودع الذكي — 10 إضافات فوق «الجرد والمخزون» و«المشتريات»
//  1) reorder      متى لازم تطلب (مهلة المورد + سرعة البيع) + مسودة رسالة للمورد
//  2) expiry       خطة إنقاذ الصلاحية: كم رح يخرب فعلياً بسرعة البيع الحالية + مسودة عرض
//  3) leaks        كاشف التسريب: تسويات الجرد السالبة والهدر كنسبة من البيع وبالدينار
//  4) dead         المخزون الميت: أصناف ما بتتحرك وكم مصاري محبوسة فيها
//  5) margin       تآكل الهامش: سعر الشراء الأخير مقابل سعر البيع ومقابل قبل 90 يوم
//  6) doctor       طبيب البيانات: أرصدة سالبة، تكلفة صفر، سعر أقل من التكلفة، استلام بلا صلاحية
//  7) cycle        تصنيف ABC + قائمة جرد اليوم المرتّبة تلقائياً
//  8) prep         تحضير بكرة: الكمية المتوقعة لليوم الجاي من نمط نفس يوم الأسبوع
//  9) unmatched    أسماء بالطلبات ما انربطت بصنف (بتخلي المخزون يكذب)
// 10) whatif       حاسبة «لو اشتريت»: تغطية، خطر صلاحية، كاش محبوس، ربح متوقع
// كل الأرقام من الجداول الحقيقية؛ أي بيانات ناقصة بتنعرض كـ«ناقص».
// ما في إرسال لأي حدا — كل الرسائل مسودات المدير بينسخها ويرسلها.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "warehouse-plus";
export const title = "المستودع الذكي";
export const icon = "🧠";

const DAY = 86400000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const dayStr = (ts) => new Date(Number(ts) + 10800 * 1000).toISOString().slice(0, 10);
const dayStart = (s) => Date.parse(s + "T00:00:00+03:00");
const norm = (s) => String(s ?? "").trim().replace(/\s+/g, " ").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").toLowerCase();

function hasTable(t) {
  try { return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
function all(sql, ...a) { try { return db.prepare(sql).all(...a); } catch { return []; } }

try {
  db.exec(`CREATE TABLE IF NOT EXISTS wplus_counted (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, note TEXT DEFAULT '', at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS wplus_counted_i ON wplus_counted(item_id, at);`);
} catch (e) { console.error("warehouse-plus tables:", e && e.message); }

function missing(tables) { return tables.filter((t) => !hasTable(t)); }

function baseItems(days = 30) {
  if (!hasTable("stock_items") || !hasTable("stock_moves")) return null;
  const since = Date.now() - days * DAY;
  const items = all("SELECT * FROM stock_items WHERE active=1 ORDER BY name");
  const oh = new Map(all("SELECT item_id, SUM(qty) q FROM stock_moves GROUP BY item_id").map((r) => [Number(r.item_id), r3(r.q)]));
  const sold = new Map(all("SELECT item_id, SUM(-qty) q FROM stock_moves WHERE kind='بيع' AND at>=? GROUP BY item_id", since).map((r) => [Number(r.item_id), Number(r.q)]));
  const lastSale = new Map(all("SELECT item_id, MAX(at) at FROM stock_moves WHERE kind='بيع' GROUP BY item_id").map((r) => [Number(r.item_id), r.at]));
  return items.map((it) => {
    const s = sold.get(it.id) || 0;
    const v = s > 0 ? s / days : null;
    return { ...it, stock: oh.get(it.id) || 0, sold: r3(s), velocity: v ? r3(v) : null, last_sale: lastSale.get(it.id) || null };
  });
}
const noStock = { ok: true, missing: ["stock_items", "stock_moves"], rows: [], note: "جداول المخزون مش موجودة بعد — افتح صفحة الجرد والمخزون أولاً." };

// ── 1) متى لازم تطلب ──
export function reorderTiming({ days = 30, safety = 3 } = {}) {
  const items = baseItems(days); if (!items) return noStock;
  const sups = hasTable("procure_suppliers") ? all("SELECT id,name,lead_days,items_text FROM procure_suppliers WHERE active=1") : [];
  const rows = [];
  for (const it of items) {
    const sup = sups.find((s) => norm(s.items_text).includes(norm(it.name)));
    const lead = sup ? Number(sup.lead_days) || 0 : null;
    if (!it.velocity) { rows.push({ item_id: it.id, name: it.name, stock: it.stock, velocity: null, supplier: sup ? sup.name : null, lead_days: lead, state: "ناقص: ما في مبيعات مسجّلة نحسب منها" }); continue; }
    const cover = it.stock / it.velocity;
    const needLead = (lead ?? 2) + safety;
    const orderIn = Math.floor(cover - needLead);
    const qty = Math.max(0, Math.ceil(it.velocity * (needLead + 14) - it.stock));
    const state = orderIn <= 0 ? "اطلب اليوم" : orderIn <= 3 ? "اطلب خلال أيام" : "مطمّن";
    rows.push({ item_id: it.id, name: it.name, unit: it.unit, stock: it.stock, velocity: it.velocity, cover_days: Math.floor(cover),
      supplier: sup ? sup.name : null, lead_days: lead, lead_assumed: lead === null, order_in_days: Math.max(0, orderIn),
      order_by: dayStr(Date.now() + Math.max(0, orderIn) * DAY), stockout_on: dayStr(Date.now() + cover * DAY), suggest_qty: qty, state });
  }
  const rank = { "اطلب اليوم": 0, "اطلب خلال أيام": 1, "مطمّن": 2 };
  rows.sort((a, b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3) || (a.order_in_days ?? 99) - (b.order_in_days ?? 99));
  const bySup = {};
  for (const r of rows.filter((r) => r.state === "اطلب اليوم" && r.suggest_qty > 0)) (bySup[r.supplier || "بدون مورد محدد"] ||= []).push(r);
  const drafts = Object.entries(bySup).map(([s, rs]) => ({ supplier: s,
    text: `مرحبا ${s === "بدون مورد محدد" ? "" : s}، بدنا لو سمحت:\n` + rs.map((r) => `• ${r.name}: ${r.suggest_qty} ${r.unit || ""}`).join("\n") + "\nشو أقرب موعد توصيل؟ ويعطيك العافية." }));
  return { ok: true, rows, drafts, missing: hasTable("procure_suppliers") ? [] : ["procure_suppliers"] };
}

// ── 2) إنقاذ الصلاحية ──
export function expiryRescue({ days = 30, horizon = 45 } = {}) {
  const items = baseItems(days); if (!items) return noStock;
  const vel = new Map(items.map((i) => [i.id, i]));
  const batches = all(`SELECT m.item_id, i.name, i.cost, i.price, i.unit, m.expiry, ROUND(SUM(m.qty),3) qty FROM stock_moves m JOIN stock_items i ON i.id=m.item_id
    WHERE m.expiry<>'' GROUP BY m.item_id, m.batch, m.expiry HAVING SUM(m.qty)>0.0001 ORDER BY m.expiry`);
  const limit = dayStr(Date.now() + horizon * DAY);
  const used = new Map(); const rows = [];
  for (const b of batches) {
    if (b.expiry > limit) continue;
    const v = vel.get(b.item_id)?.velocity || 0;
    const daysLeft = Math.max(0, Math.round((dayStart(b.expiry) - Date.now()) / DAY));
    const before = used.get(b.item_id) || 0;
    const canSell = Math.max(0, v * daysLeft - before);
    const sell = Math.min(b.qty, canSell); used.set(b.item_id, before + sell);
    const atRisk = r3(b.qty - sell);
    const needVel = daysLeft > 0 ? r3((b.qty + before) / daysLeft) : null;
    rows.push({ item_id: b.item_id, name: b.name, expiry: b.expiry, days_left: daysLeft, qty: b.qty, velocity: v || null,
      at_risk_qty: atRisk, at_risk_cost: r2(atRisk * b.cost), needed_velocity: needVel,
      draft: atRisk > 0 ? `🔥 عرض لفترة محدودة على ${b.name}! اطلب هلأ قبل ما يخلص — التوصيل لباب البيت والدفع عند الاستلام.` : "" });
  }
  rows.sort((a, b) => b.at_risk_cost - a.at_risk_cost);
  return { ok: true, rows, total_at_risk: r2(rows.reduce((s, r) => s + r.at_risk_cost, 0)), note: batches.length ? "" : "ناقص: ما في استلامات مسجّلة بتاريخ صلاحية." };
}

// ── 3) كاشف التسريب ──
export function leaks({ days = 90 } = {}) {
  if (!hasTable("stock_moves")) return noStock;
  const since = Date.now() - days * DAY;
  const rows = all(`SELECT i.id item_id, i.name, i.cost,
      SUM(CASE WHEN m.kind='تسوية جرد' AND m.qty<0 THEN -m.qty ELSE 0 END) shrink,
      SUM(CASE WHEN m.kind='تسوية جرد' AND m.qty>0 THEN m.qty ELSE 0 END) surplus,
      SUM(CASE WHEN m.kind='هدر' THEN -m.qty ELSE 0 END) waste,
      SUM(CASE WHEN m.kind='بيع' THEN -m.qty ELSE 0 END) sold
    FROM stock_moves m JOIN stock_items i ON i.id=m.item_id WHERE m.at>=? GROUP BY i.id`, since)
    .map((r) => { const lost = Number(r.shrink) + Number(r.waste);
      return { ...r, shrink: r3(r.shrink), surplus: r3(r.surplus), waste: r3(r.waste), sold: r3(r.sold), lost_qty: r3(lost),
        lost_value: r2(lost * r.cost), loss_pct: r.sold > 0 ? r2((lost / r.sold) * 100) : null }; })
    .filter((r) => r.lost_qty > 0 || r.surplus > 0).sort((a, b) => b.lost_value - a.lost_value);
  const reasons = all(`SELECT COALESCE(NULLIF(note,''),'بدون سبب') reason, SUM(-qty) qty, COUNT(*) n FROM stock_moves WHERE kind='هدر' AND at>=? GROUP BY reason ORDER BY qty DESC`, since);
  return { ok: true, rows, reasons, total_lost_value: r2(rows.reduce((s, r) => s + r.lost_value, 0)), days };
}

// ── 4) المخزون الميت ──
export function deadStock({ days = 30 } = {}) {
  const items = baseItems(days); if (!items) return noStock;
  const rows = items.filter((i) => i.stock > 0 && (!i.last_sale || i.last_sale < Date.now() - days * DAY))
    .map((i) => ({ item_id: i.id, name: i.name, stock: i.stock, cash_tied: r2(i.stock * i.cost),
      idle_days: i.last_sale ? Math.floor((Date.now() - i.last_sale) / DAY) : null, never_sold: !i.last_sale,
      idea: i.shelf_life > 0 ? "اعمله بكج مع صنف ماشي أو عرض حبتين" : "خفّف الطلب منه أو حطه هدية مع الطلبات الكبيرة" }))
    .sort((a, b) => b.cash_tied - a.cash_tied);
  return { ok: true, rows, total_cash_tied: r2(rows.reduce((s, r) => s + r.cash_tied, 0)) };
}

// ── 5) تآكل الهامش ──
export function marginErosion() {
  if (!hasTable("stock_items")) return noStock;
  const items = all("SELECT id,name,cost,price FROM stock_items WHERE active=1");
  const hist = hasTable("procure_cost_hist");
  const rows = items.map((i) => {
    const last = hist ? all("SELECT price,at FROM procure_cost_hist WHERE item_name=? ORDER BY at DESC LIMIT 1", i.name)[0] : null;
    const old = hist ? all("SELECT price,at FROM procure_cost_hist WHERE item_name=? AND at<=? ORDER BY at DESC LIMIT 1", i.name, Date.now() - 90 * DAY)[0] : null;
    const cost = last ? Number(last.price) : Number(i.cost) || null;
    const margin = i.price > 0 && cost ? r2(((i.price - cost) / i.price) * 100) : null;
    const oldMargin = old && i.price > 0 ? r2(((i.price - old.price) / i.price) * 100) : null;
    return { item_id: i.id, name: i.name, price: i.price || null, cost_now: cost, cost_90d_ago: old ? old.price : null,
      cost_change_pct: old && old.price > 0 && cost ? r2(((cost - old.price) / old.price) * 100) : null,
      margin_pct: margin, margin_90d_ago: oldMargin,
      flag: !i.price ? "ناقص: سعر البيع" : !cost ? "ناقص: التكلفة" : margin < 0 ? "بخسارة!" : margin < 15 ? "هامش ضعيف" : (oldMargin != null && margin < oldMargin - 5) ? "الهامش نازل" : "سليم",
      new_price_for_old_margin: oldMargin != null && cost && oldMargin < 100 ? r2(cost / (1 - oldMargin / 100)) : null };
  });
  const order = { "بخسارة!": 0, "هامش ضعيف": 1, "الهامش نازل": 2 };
  rows.sort((a, b) => (order[a.flag] ?? 5) - (order[b.flag] ?? 5));
  return { ok: true, rows, missing: hist ? [] : ["procure_cost_hist"] };
}

// ── 6) طبيب البيانات ──
export function dataDoctor() {
  const items = baseItems(30); if (!items) return noStock;
  const issues = [];
  for (const i of items) {
    if (i.stock < 0) issues.push({ item_id: i.id, name: i.name, sev: 3, issue: `رصيد سالب (${i.stock}) — في بيع بدون استلام مسجّل`, fix: "سجّل الاستلام الناقص أو اعمل جرد" });
    if (!(i.cost > 0)) issues.push({ item_id: i.id, name: i.name, sev: 2, issue: "تكلفة الصنف صفر — الأرباح والقيمة مش حقيقية", fix: "سجّل سعر الشراء" });
    if (!(i.price > 0)) issues.push({ item_id: i.id, name: i.name, sev: 1, issue: "سعر البيع صفر", fix: "حدّد سعر البيع" });
    if (i.price > 0 && i.cost > i.price) issues.push({ item_id: i.id, name: i.name, sev: 3, issue: `التكلفة (${i.cost}) أعلى من سعر البيع (${i.price})`, fix: "راجع السعر" });
    if (!(i.reorder_point > 0) && i.velocity) issues.push({ item_id: i.id, name: i.name, sev: 1, issue: "ما في حد إعادة طلب لصنف بينباع", fix: `اقتراح: ${Math.ceil(i.velocity * 5)}` });
  }
  for (const r of all(`SELECT i.id item_id, i.name, COUNT(*) n FROM stock_moves m JOIN stock_items i ON i.id=m.item_id
      WHERE m.kind='استلام' AND m.expiry='' AND i.shelf_life>0 AND i.active=1 GROUP BY i.id`))
    issues.push({ item_id: r.item_id, name: r.name, sev: 2, issue: `${r.n} استلام لصنف بيخرب بدون تاريخ صلاحية`, fix: "سجّل الصلاحية مع كل استلام" });
  issues.sort((a, b) => b.sev - a.sev);
  const score = Math.max(0, 100 - issues.reduce((s, x) => s + x.sev * 4, 0));
  return { ok: true, rows: issues, health_score: score };
}

// ── 7) ABC + جرد اليوم ──
export function cycleCount({ days = 90, take = 8 } = {}) {
  const items = baseItems(days); if (!items) return noStock;
  const withVal = items.map((i) => ({ ...i, sale_value: r2(i.sold * (i.price || 0)) })).sort((a, b) => b.sale_value - a.sale_value);
  const total = withVal.reduce((s, i) => s + i.sale_value, 0);
  let acc = 0;
  const lastCount = new Map(all("SELECT item_id, MAX(at) at FROM wplus_counted GROUP BY item_id").map((r) => [Number(r.item_id), r.at]));
  for (const r of all("SELECT l.item_id, MAX(c.closed_at) at FROM stock_count_lines l JOIN stock_counts c ON c.id=l.count_id WHERE l.counted IS NOT NULL GROUP BY l.item_id"))
    lastCount.set(Number(r.item_id), Math.max(lastCount.get(Number(r.item_id)) || 0, Number(r.at) || 0));
  const adj = new Map(all("SELECT item_id, COUNT(*) n FROM stock_moves WHERE kind IN ('تسوية جرد','هدر') AND at>=? GROUP BY item_id", Date.now() - 90 * DAY).map((r) => [Number(r.item_id), r.n]));
  const rows = withVal.map((i) => {
    acc += i.sale_value;
    const cls = total <= 0 ? "C" : acc - i.sale_value < total * 0.8 ? "A" : acc - i.sale_value < total * 0.95 ? "B" : "C";
    const every = { A: 7, B: 14, C: 30 }[cls];
    const lc = lastCount.get(i.id) || 0;
    const since = lc ? Math.floor((Date.now() - lc) / DAY) : null;
    const prio = (since == null ? every * 2 : since) / every + (adj.get(i.id) || 0) * 0.5 + (i.stock < 0 ? 3 : 0);
    return { item_id: i.id, name: i.name, cls, sale_value: i.sale_value, share_pct: total > 0 ? r2((i.sale_value / total) * 100) : 0,
      count_every_days: every, days_since_count: since, adjustments_90d: adj.get(i.id) || 0, priority: r2(prio) };
  });
  const today = [...rows].sort((a, b) => b.priority - a.priority).filter((r) => r.priority >= 1).slice(0, take);
  return { ok: true, rows, today, note: total > 0 ? "" : "ناقص: ما في مبيعات بقيمة — التصنيف كله C لحد ما تتسجل مبيعات بأسعار." };
}
export function markCounted(item_id, note = "") {
  const id = Number(item_id);
  if (!db.prepare("SELECT id FROM stock_items WHERE id=?").get(id)) throw new Error("الصنف غير موجود");
  db.prepare("INSERT INTO wplus_counted (item_id,note,at) VALUES (?,?,?)").run(id, String(note).slice(0, 200), Date.now());
  return true;
}

// ── 8) تحضير بكرة (نمط يوم الأسبوع) ──
export function prepTomorrow({ weeks = 8 } = {}) {
  if (!hasTable("stock_moves")) return noStock;
  const tomorrow = new Date(Date.now() + DAY + 10800 * 1000); const wd = tomorrow.getUTCDay();
  const names = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  const since = Date.now() - weeks * 7 * DAY;
  const moves = all("SELECT m.item_id, i.name, i.unit, -m.qty q, m.at FROM stock_moves m JOIN stock_items i ON i.id=m.item_id WHERE m.kind='بيع' AND m.at>=?", since);
  const per = new Map(); const allDays = new Map();
  for (const m of moves) {
    const d = new Date(m.at + 10800 * 1000).getUTCDay();
    const o = per.get(m.item_id) || { name: m.name, unit: m.unit, wd: 0, total: 0 };
    o.total += m.q; if (d === wd) o.wd += m.q; per.set(m.item_id, o);
    allDays.set(d, (allDays.get(d) || 0) + m.q);
  }
  const oh = new Map(all("SELECT item_id, SUM(qty) q FROM stock_moves GROUP BY item_id").map((r) => [Number(r.item_id), r.q]));
  const rows = [...per.entries()].map(([id, o]) => {
    const exp = r3(o.wd / weeks); const avg = r3(o.total / (weeks * 7));
    return { item_id: id, name: o.name, unit: o.unit, expected: exp, daily_avg: avg, vs_avg_pct: avg > 0 ? r2(((exp - avg) / avg) * 100) : null,
      stock: r3(oh.get(id) || 0), short: (oh.get(id) || 0) < exp };
  }).sort((a, b) => b.expected - a.expected);
  const tot = [...allDays.values()].reduce((s, v) => s + v, 0);
  const weekday = names.map((n, i) => ({ day: n, share_pct: tot > 0 ? r2(((allDays.get(i) || 0) / tot) * 100) : 0 }));
  return { ok: true, day: names[wd], date: dayStr(Date.now() + DAY), rows, weekday, note: moves.length ? "" : "ناقص: ما في حركات بيع بآخر " + weeks + " أسابيع." };
}

// ── 9) أسماء ما انربطت ──
export function unmatched() {
  if (!hasTable("courier_stock_unmatched")) return { ok: true, rows: [], missing: ["courier_stock_unmatched"], note: "ناقص: ربط شركة التوصيل ما اشتغل بعد." };
  const rows = all(`SELECT label, COUNT(*) times, SUM(COALESCE(qty,1)) qty, MAX(at) last_at FROM courier_stock_unmatched WHERE resolved=0 GROUP BY label ORDER BY qty DESC`);
  const items = hasTable("stock_items") ? all("SELECT id,name FROM stock_items WHERE active=1") : [];
  for (const r of rows) {
    const n = norm(r.label);
    const best = items.map((i) => { const a = norm(i.name); const words = a.split(" ").filter((w) => w.length > 2 && n.includes(w)).length; return { i, s: words + (n.includes(a) ? 5 : 0) }; })
      .sort((a, b) => b.s - a.s)[0];
    r.suggest = best && best.s > 0 ? best.i.name : null;
  }
  return { ok: true, rows, total_qty_untracked: r3(rows.reduce((s, r) => s + Number(r.qty || 0), 0)) };
}

// ── 10) حاسبة لو اشتريت ──
export function whatIf({ item_id, qty, unit_cost, days = 30 } = {}) {
  const items = baseItems(days); if (!items) return noStock;
  const it = items.find((i) => i.id === Number(item_id));
  if (!it) throw new Error("اختار صنف");
  const q = Number(qty); if (!(q > 0)) throw new Error("الكمية لازم أكبر من صفر");
  const c = Number(unit_cost) > 0 ? Number(unit_cost) : Number(it.cost) || 0;
  const after = it.stock + q;
  const cover = it.velocity ? Math.floor(after / it.velocity) : null;
  const expiryRisk = it.shelf_life > 0 && cover != null ? cover > it.shelf_life : null;
  const willSell = it.velocity && it.shelf_life > 0 ? Math.min(after, it.velocity * it.shelf_life) : after;
  const wasteQty = expiryRisk ? r3(after - willSell) : 0;
  return { ok: true, item: it.name, stock_now: it.stock, stock_after: r3(after), velocity: it.velocity,
    cover_days: cover, shelf_life: it.shelf_life || null, expiry_risk: expiryRisk, expected_waste_qty: wasteQty,
    expected_waste_value: r2(wasteQty * c), cash_out: r2(q * c),
    expected_profit: it.price > 0 ? r2((Math.min(q, willSell) * (it.price - c)) - wasteQty * c) : null,
    max_safe_qty: it.velocity && it.shelf_life > 0 ? Math.max(0, Math.floor(it.velocity * it.shelf_life - it.stock)) : null,
    notes: [!it.velocity && "ناقص: ما في مبيعات نحسب التغطية منها", !(it.shelf_life > 0) && "ناقص: مدة صلاحية الصنف مش مسجّلة", !(it.price > 0) && "ناقص: سعر البيع"].filter(Boolean) };
}

// ── الناقل: نخزّن آخر تنبيهات النقص (اختياري) ──
const recentLows = [];
let started = false;
export async function start() {
  if (started) return true; started = true;
  try {
    const bus = await import("./bus.js");
    bus.on("stock.low", (e) => { recentLows.unshift({ at: Date.now(), data: e && (e.data || e) }); recentLows.length = Math.min(recentLows.length, 20); });
  } catch { /* الناقل مش متاح */ }
  return true;
}

// ── الراوتر ──
export const router = Router();
router.use(express.json({ limit: "1mb" }));
const g = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(400).json({ ok: false, error: e && e.message || "خطأ" }); } };
const n = (v, d) => (Number(v) > 0 ? Number(v) : d);
router.get("/reorder", g((q) => reorderTiming({ days: n(q.query.days, 30), safety: n(q.query.safety, 3) })));
router.get("/expiry", g((q) => expiryRescue({ days: n(q.query.days, 30), horizon: n(q.query.horizon, 45) })));
router.get("/leaks", g((q) => leaks({ days: n(q.query.days, 90) })));
router.get("/dead", g((q) => deadStock({ days: n(q.query.days, 30) })));
router.get("/margin", g(() => marginErosion()));
router.get("/doctor", g(() => dataDoctor()));
router.get("/cycle", g((q) => cycleCount({ days: n(q.query.days, 90) })));
router.post("/cycle/:id/counted", g((q) => ({ ok: markCounted(q.params.id, q.body && q.body.note) })));
router.get("/prep", g((q) => prepTomorrow({ weeks: n(q.query.weeks, 8) })));
router.get("/unmatched", g(() => unmatched()));
router.get("/items", g(() => ({ ok: true, rows: all("SELECT id,name,unit,cost,price,shelf_life FROM stock_items WHERE active=1 ORDER BY name") })));
router.get("/whatif", g((q) => whatIf(q.query)));
router.post("/whatif", g((q) => whatIf(q.body || {})));
router.get("/bus", g(() => ({ ok: true, rows: recentLows })));
