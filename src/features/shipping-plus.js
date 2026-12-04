// ═══════════════════════════════════════════════════════════
// 🛰️ الشحن والتوصيل بلس — 10 إضافات فوق «شركات التوصيل» و«ربط شركة التوصيل»
//
//  1) قائمة الشحن الذكية: طلبات جاهزة بدون بوليصة، مرتّبة بعدّاد SLA
//  2) الكاش العالق: بوالص انسلّمت وفلوسها لسا عند شركة التوصيل (بأعمار)
//  3) خريطة خطر الرفض حسب المنطقة (من بوالص مغلقة حقيقية)
//  4) زبائن متكرري الرفض: أي طلب مفتوح منهم بيتعلّم قبل ما ينشحن
//  5) بوالص عالقة غير طبيعية: أطول من المعتاد لنفس المنطقة (من تاريخك)
//  6) كاشف تسريب الأجور: أجرة أعلى من تسعيرة الشركة أو أجرة ناقصة
//  7) التوصيل بياكل الربح: نسبة الأجرة من قيمة الطلب لكل منطقة + حد أدنى مقترح
//  8) أفضل أيام الشحن: نسبة الرفض حسب يوم الإرسال
//  9) مسودات رسائل تأكيد قبل الشحن للطلبات الخطرة (المدير بيبعت بإيده)
// 10) حاسبة «لو غيّرت شركة التوصيل»: التوفير الشهري من حجمك الحقيقي
//
// 🔴 ما منخترع أرقام: أي مؤشر ما إلو بيانات بيرجع missing مع السبب.
// 🔒 الأرقام مقنّعة (آخر 4 خانات) ولا رسالة بتنبعت تلقائياً.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "shipping-plus";
export const title = "الشحن الذكي — 10 إضافات";
export const icon = "🛰️";
export const router = Router();
router.use(express.json());

const DAY = 864e5, HOUR = 36e5;
const CLOSED = ["تم التسليم", "رفض عند الاستلام", "مرتجع", "ضايع"];
const FAILED = ["رفض عند الاستلام", "مرتجع"];
const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const ms = (t) => (t && t < 1e12 ? t * 1000 : t || 0);   // يقبل ثواني أو ملّي
const mask = (p) => { const d = String(p || "").replace(/\D/g, ""); return d ? "•••" + d.slice(-4) : ""; };
const normPhone = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 9 ? d.slice(-9) : ""; };
const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
const missing = (why) => ({ missing: true, reason: why, rows: [] });
const need = (...ts) => { const m = ts.filter((t) => !hasTable(t)); return m.length ? missing("الجداول غير موجودة بعد: " + m.join("، ") + " — فعّل وحدة شركات التوصيل وسجّل بوالص") : null; };

export function ensure() {
  db.exec(`CREATE TABLE IF NOT EXISTS shipping_plus_settled (
    waybill_id INTEGER PRIMARY KEY, amount REAL, note TEXT DEFAULT '', at INTEGER NOT NULL);`);
}
try { ensure(); } catch (e) { console.error("shipping-plus:", e && e.message); }

function closedWaybills() {
  return db.prepare(`SELECT w.*, c.name courier FROM delivery_waybills w LEFT JOIN delivery_couriers c ON c.id=w.courier_id
    WHERE w.status IN (${CLOSED.map(() => "?").join(",")})`).all(...CLOSED);
}
function failedPhones() {
  if (!hasTable("delivery_waybills")) return new Map();
  const m = new Map();
  for (const r of db.prepare(`SELECT o.phone, w.status FROM delivery_waybills w JOIN orders o ON o.id=w.order_id
      WHERE w.status IN (${CLOSED.map(() => "?").join(",")})`).all(...CLOSED)) {
    const k = normPhone(r.phone); if (!k) continue;
    const e = m.get(k) || { failed: 0, total: 0 }; e.total++; if (FAILED.includes(r.status)) e.failed++; m.set(k, e);
  }
  return m;
}
function areaRiskMap() {
  if (!hasTable("delivery_waybills")) return new Map();
  const m = new Map();
  for (const r of closedWaybills()) {
    const e = m.get(r.area) || { area: r.area, closed: 0, failed: 0 }; e.closed++; if (FAILED.includes(r.status)) e.failed++; m.set(r.area, e);
  }
  return m;
}

// 1) قائمة الشحن الذكية
export function shipQueue({ now = Date.now(), slaHours = 24 } = {}) {
  const hasWb = hasTable("delivery_waybills");
  const orders = db.prepare(`SELECT id, page_name, area, total, phone, status, created_at FROM orders
    WHERE status IN ('جديد','قيد المعالجة') ${hasWb ? "AND id NOT IN (SELECT order_id FROM delivery_waybills WHERE order_id IS NOT NULL)" : ""}`).all();
  const risk = areaRiskMap(), ref = failedPhones();
  const rows = orders.map((o) => {
    const age = r2((now - ms(o.created_at)) / HOUR);
    const ar = risk.get(o.area), fp = ref.get(normPhone(o.phone));
    const areaRisk = ar && ar.closed >= 3 ? pct(ar.failed, ar.closed) : null;
    const flags = [];
    if (age > slaHours) flags.push("تجاوز SLA");
    if (areaRisk != null && areaRisk >= 30) flags.push("منطقة رفض عالي");
    if (fp && fp.failed >= 2) flags.push("زبون رفض قبل");
    if (!o.area) flags.push("بدون منطقة");
    const score = Math.min(age / slaHours, 3) * 40 + (Number(o.total) || 0) / 5 + (flags.includes("تجاوز SLA") ? 30 : 0);
    return { id: o.id, page: o.page_name, area: o.area || null, total: o.total, phone: mask(o.phone), status: o.status, age_hours: age,
      sla_left_hours: r2(slaHours - age), area_refusal_pct: areaRisk, flags, priority: Math.round(score) };
  }).sort((a, b) => b.priority - a.priority);
  return { slaHours, count: rows.length, breached: rows.filter((r) => r.age_hours > slaHours).length, rows,
    note: hasWb ? null : "جدول البوالص غير موجود — كل الطلبات المفتوحة معروضة" };
}

// 2) الكاش العالق
export function stuckCash({ now = Date.now() } = {}) {
  const m = need("delivery_waybills"); if (m) return m;
  const rows = db.prepare(`SELECT w.id, w.tracking, w.area, w.cod_amount, w.closed_at, w.shipped_at, c.name courier FROM delivery_waybills w
    LEFT JOIN delivery_couriers c ON c.id=w.courier_id
    WHERE w.status='تم التسليم' AND w.id NOT IN (SELECT waybill_id FROM shipping_plus_settled)`).all()
    .map((r) => ({ ...r, days: Math.floor((now - ms(r.closed_at || r.shipped_at)) / DAY) }));
  const buckets = { "0-3": 0, "4-7": 0, "8-14": 0, "15+": 0 }, byCourier = {};
  let total = 0, unknown = 0;
  for (const r of rows) {
    if (r.cod_amount == null) { unknown++; continue; }
    total += r.cod_amount;
    const b = r.days <= 3 ? "0-3" : r.days <= 7 ? "4-7" : r.days <= 14 ? "8-14" : "15+";
    buckets[b] = r2(buckets[b] + r.cod_amount);
    byCourier[r.courier || "؟"] = r2((byCourier[r.courier || "؟"] || 0) + r.cod_amount);
  }
  return { total: r2(total), count: rows.length, unknown_amount: unknown, buckets, byCourier, rows: rows.sort((a, b) => b.days - a.days) };
}
export function markSettled(id, amount, note = "") {
  db.prepare("INSERT OR REPLACE INTO shipping_plus_settled(waybill_id,amount,note,at) VALUES(?,?,?,?)").run(Number(id), amount == null ? null : Number(amount), String(note || ""), Date.now());
  return true;
}

// 3) خريطة خطر الرفض
export function areaRisk() {
  const m = need("delivery_waybills"); if (m) return m;
  const rows = [...areaRiskMap().values()].map((e) => ({ ...e, refusal_pct: pct(e.failed, e.closed),
    confidence: e.closed >= 10 ? "عالية" : e.closed >= 3 ? "متوسطة" : "ضعيفة (أقل من 3 بوالص)",
    advice: e.closed >= 3 && pct(e.failed, e.closed) >= 30 ? "اتصل تأكيد قبل الشحن أو اطلب عربون" : "" }))
    .sort((a, b) => (b.refusal_pct ?? -1) - (a.refusal_pct ?? -1));
  if (!rows.length) return missing("ما في بوالص مغلقة بعد");
  return { rows };
}

// 4) متكرري الرفض مع طلبات مفتوحة
export function repeatRefusers({ min = 2 } = {}) {
  const m = need("delivery_waybills"); if (m) return m;
  const fp = failedPhones();
  const bad = [...fp.entries()].filter(([, e]) => e.failed >= min);
  const open = db.prepare("SELECT id, phone, area, total, status, page_name FROM orders WHERE status IN ('جديد','قيد المعالجة','تم الشحن')").all();
  const rows = bad.map(([k, e]) => {
    const pending = open.filter((o) => normPhone(o.phone) === k).map((o) => ({ id: o.id, area: o.area, total: o.total, status: o.status }));
    return { phone: "•••" + k.slice(-4), failed: e.failed, total: e.total, refusal_pct: pct(e.failed, e.total), pending };
  }).sort((a, b) => b.pending.length - a.pending.length || b.failed - a.failed);
  return { count: rows.length, with_open_orders: rows.filter((r) => r.pending.length).length, rows };
}

// 5) بوالص عالقة بشكل غير طبيعي
export function anomalies({ now = Date.now() } = {}) {
  const m = need("delivery_waybills"); if (m) return m;
  const hist = {};
  for (const r of db.prepare("SELECT area, shipped_at, closed_at FROM delivery_waybills WHERE status='تم التسليم' AND closed_at IS NOT NULL").all())
    (hist[r.area] ||= []).push((ms(r.closed_at) - ms(r.shipped_at)) / DAY);
  const p75 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * 0.75))]; };
  const rows = [];
  for (const w of db.prepare(`SELECT w.id, w.tracking, w.area, w.status, w.shipped_at, w.cod_amount, c.name courier FROM delivery_waybills w
      LEFT JOIN delivery_couriers c ON c.id=w.courier_id WHERE w.status IN ('قيد التجهيز','بالطريق')`).all()) {
    const days = r2((now - ms(w.shipped_at)) / DAY), h = hist[w.area];
    const norm = h && h.length >= 3 ? r2(p75(h)) : null;
    const limit = norm != null ? Math.max(norm * 1.5, 1) : 3;
    if (days > limit) rows.push({ ...w, days, normal_days: norm, basis: norm != null ? `75% من بوالص ${w.area} بتوصل خلال ${norm} يوم` : "ما في تاريخ كافي للمنطقة — الحد الافتراضي 3 أيام" });
  }
  return { count: rows.length, rows: rows.sort((a, b) => b.days - a.days) };
}

// 6) تسريب الأجور
export function feeLeaks() {
  const m = need("delivery_waybills", "delivery_rates"); if (m) return m;
  const rates = new Map(db.prepare("SELECT courier_id, area, price FROM delivery_rates").all().map((r) => [r.courier_id + "|" + r.area, r.price]));
  const over = [], noFee = [];
  for (const w of db.prepare(`SELECT w.id, w.tracking, w.area, w.fee, w.courier_id, c.name courier FROM delivery_waybills w LEFT JOIN delivery_couriers c ON c.id=w.courier_id`).all()) {
    const rate = rates.get(w.courier_id + "|" + w.area);
    if (w.fee == null) { noFee.push({ ...w, rate: rate ?? null }); continue; }
    if (rate != null && w.fee > rate + 0.001) over.push({ ...w, rate, diff: r2(w.fee - rate) });
  }
  return { overcharged_total: r2(over.reduce((s, r) => s + r.diff, 0)), over, missing_fee: noFee.length, noFee: noFee.slice(0, 50), rows: over };
}

// 7) التوصيل بياكل الربح
export function feeShare({ threshold = 15 } = {}) {
  const m = need("delivery_waybills"); if (m) return m;
  const by = {};
  for (const w of db.prepare("SELECT w.area, w.fee, COALESCE(w.cod_amount, o.total) val FROM delivery_waybills w LEFT JOIN orders o ON o.id=w.order_id WHERE w.fee IS NOT NULL").all()) {
    if (!(w.val > 0)) continue;
    const e = (by[w.area] ||= { area: w.area, n: 0, fee: 0, val: 0 }); e.n++; e.fee += w.fee; e.val += w.val;
  }
  const rows = Object.values(by).map((e) => {
    const share = pct(e.fee, e.val), avgFee = e.fee / e.n;
    return { area: e.area, waybills: e.n, avg_fee: r2(avgFee), avg_order: r2(e.val / e.n), fee_share_pct: share,
      suggested_min_order: share > threshold ? Math.ceil(avgFee / (threshold / 100)) : null };
  }).sort((a, b) => b.fee_share_pct - a.fee_share_pct);
  if (!rows.length) return missing("ما في بوالص فيها أجرة وقيمة معروفتين");
  return { threshold, rows };
}

// 8) أفضل أيام الشحن
export function weekdayPattern() {
  const m = need("delivery_waybills"); if (m) return m;
  const d = DAYS_AR.map((name) => ({ day: name, closed: 0, failed: 0 }));
  for (const w of closedWaybills()) { const x = d[new Date(ms(w.shipped_at) + 3 * HOUR).getUTCDay()]; x.closed++; if (FAILED.includes(w.status)) x.failed++; }
  const rows = d.map((x) => ({ ...x, refusal_pct: x.closed >= 3 ? pct(x.failed, x.closed) : null }));
  const valid = rows.filter((r) => r.refusal_pct != null);
  if (!valid.length) return missing("بدنا 3 بوالص مغلقة على الأقل بيوم واحد");
  valid.sort((a, b) => a.refusal_pct - b.refusal_pct);
  return { rows, best: valid[0].day, worst: valid[valid.length - 1].day };
}

// 9) مسودات تأكيد
export function confirmDrafts({ now = Date.now() } = {}) {
  const q = shipQueue({ now });
  const risky = q.rows.filter((r) => r.flags.some((f) => f === "منطقة رفض عالي" || f === "زبون رفض قبل" || f === "بدون منطقة"));
  const rows = risky.map((r) => ({ order_id: r.id, phone: r.phone, area: r.area, why: r.flags,
    draft: `مرحبا 🌷 معك ${r.page || "المتجر"}. طلبك رقم ${r.id}${r.total ? ` بقيمة ${r.total} دينار` : ""} جاهز للشحن${r.area ? ` على ${r.area}` : ""}. ` +
      (r.area ? "" : "ممكن تبعتلنا العنوان بالتفصيل؟ ") + "بتأكدلنا إنك موجود لاستلامه خلال يوم-يومين؟ الدفع عند الاستلام. شكراً إلك 🙏" }));
  return { count: rows.length, note: "مسودات فقط — ما بينبعت إشي تلقائياً، انسخ وابعت بإيدك", rows };
}

// 10) حاسبة تغيير الشركة
export function switchWhatIf({ now = Date.now(), days = 30 } = {}) {
  const m = need("delivery_waybills", "delivery_rates", "delivery_couriers"); if (m) return m;
  const since = now - days * DAY;
  const rates = db.prepare("SELECT r.courier_id, r.area, r.price, r.eta_days, c.name FROM delivery_rates r JOIN delivery_couriers c ON c.id=r.courier_id WHERE c.active=1").all();
  const vol = db.prepare(`SELECT w.area, w.courier_id, COUNT(*) n, AVG(w.fee) avg_fee FROM delivery_waybills w
    WHERE w.shipped_at >= ? OR w.shipped_at >= ? GROUP BY w.area, w.courier_id`).all(since, Math.floor(since / 1000));
  const rows = [];
  for (const v of vol) {
    const cur = rates.find((r) => r.courier_id === v.courier_id && r.area === v.area);
    const curPrice = v.avg_fee ?? cur?.price; if (curPrice == null) continue;
    const alt = rates.filter((r) => r.area === v.area && r.courier_id !== v.courier_id).sort((a, b) => a.price - b.price)[0];
    if (!alt || alt.price >= curPrice) continue;
    rows.push({ area: v.area, current_courier: rates.find((r) => r.courier_id === v.courier_id)?.name || "#" + v.courier_id, parcels: v.n,
      current_fee: r2(curPrice), alt_courier: alt.name, alt_fee: alt.price, alt_eta_days: alt.eta_days, saving: r2((curPrice - alt.price) * v.n) });
  }
  if (!vol.length) return missing(`ما في بوالص آخر ${days} يوم`);
  return { days, total_saving: r2(rows.reduce((s, r) => s + r.saving, 0)), rows: rows.sort((a, b) => b.saving - a.saving),
    note: "التوفير محسوب من حجمك الفعلي × فرق التسعيرة المسجّلة. انتبه لنسبة الرفض عند الشركة البديلة قبل ما تحوّل." };
}

export function summary(opts = {}) {
  const safe = (f) => { try { return f(opts); } catch (e) { return { error: e.message }; } };
  return { queue: safe(shipQueue), cash: safe(stuckCash), risk: safe(areaRisk), refusers: safe(repeatRefusers), anomalies: safe(anomalies),
    leaks: safe(feeLeaks), share: safe(feeShare), weekday: safe(weekdayPattern), drafts: safe(confirmDrafts), whatif: safe(switchWhatIf) };
}

let _started = false;
export function start() { if (_started) return; _started = true; try { ensure(); } catch {} }

const h = (fn) => (req, res) => { try { res.json({ ok: true, ...fn(req) }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); } };
router.get("/summary", h(() => summary()));
router.get("/queue", h((q) => shipQueue({ slaHours: Number(q.query.sla) || 24 })));
router.get("/stuck-cash", h(() => stuckCash()));
router.post("/stuck-cash/:id/settle", h((q) => ({ done: markSettled(q.params.id, q.body?.amount, q.body?.note) })));
router.get("/area-risk", h(() => areaRisk()));
router.get("/refusers", h(() => repeatRefusers()));
router.get("/anomalies", h(() => anomalies()));
router.get("/fee-leaks", h(() => feeLeaks()));
router.get("/fee-share", h((q) => feeShare({ threshold: Number(q.query.t) || 15 })));
router.get("/weekday", h(() => weekdayPattern()));
router.get("/drafts", h(() => confirmDrafts()));
router.get("/whatif", h((q) => switchWhatIf({ days: Number(q.query.days) || 30 })));
