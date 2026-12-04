// ═══════════════════════════════════════════════════════════
// 💎 المالية+ (finance-plus) — 10 أدوات إضافية لسامي ووعد وفادي
// كل رقم من جداول حقيقية (orders, acc_rows, courier_parcels, cash_*,
// finance_expenses, product_costs, delivery_waybills ...).
// البيانات الناقصة بتنعرض "ناقصة" — ما منخترع ولا رقم.
// ما في إرسال لأي حدا: الرسائل مسودات والمالك هو اللي ببعت.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "finance-plus";
export const title = "المالية+ (أدوات ذكية)";
export const icon = "💎";
export const router = Router();

const H = 3600000, D = 86400000, TZ = 3 * H;
const DONE = "تم التسليم", CANCEL = "ملغي";
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const localDay = (ts) => new Date(ts + TZ).toISOString().slice(0, 10);
const localHour = (ts) => new Date(ts + TZ).getUTCHours();
const dayTs = (s) => { const t = Date.parse(String(s) + "T00:00:00Z"); return Number.isFinite(t) ? t - TZ : null; };
const daysSince = (s, now) => { const t = dayTs(s); return t == null ? null : Math.floor((now - t) / D); };

function hasTable(t) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
function all(sql, ...a) { try { return db.prepare(sql).all(...a); } catch { return []; } }
function one(sql, ...a) { try { return db.prepare(sql).get(...a) || {}; } catch { return {}; } }
const count = (t) => (hasTable(t) ? Number(one(`SELECT COUNT(*) c FROM ${t}`).c) || 0 : 0);

let _init = false;
export function init() {
  if (_init) return; _init = true;
  db.exec(`CREATE TABLE IF NOT EXISTS finplus_flags (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL,
    note TEXT DEFAULT '', created_at INTEGER NOT NULL, UNIQUE(kind, ref))`);
}
init();

// تفكيك order_string: "غنم (2 نصية) + لبنة (1 كيلو)"
function parseItems(s) {
  const out = [];
  for (const part of String(s || "").split("+")) {
    const m = part.match(/(.+?)\s*\((\d+(?:\.\d+)?)/);
    if (m) out.push({ name: m[1].trim(), qty: parseFloat(m[2]) || 0 });
  }
  return out;
}
const flagged = (kind) => new Set(all("SELECT ref FROM finplus_flags WHERE kind=?", kind).map((r) => String(r.ref)));
export function markReviewed(kind, ref, note = "", now = Date.now()) {
  db.prepare("INSERT OR IGNORE INTO finplus_flags (kind,ref,note,created_at) VALUES (?,?,?,?)").run(String(kind), String(ref), String(note).slice(0, 300), now);
  return { ok: true };
}

// 1) 🕳️ مصيدة تسريب الكاش: طلبات "تم التسليم" ما ظهرت بأي كشف تحصيل
export function codLeaks(now = Date.now(), minAgeDays = 7, lookbackDays = 90) {
  const missing = [];
  if (!count("acc_rows")) missing.push("ما في كشوفات تحصيل مرفوعة (acc_rows فاضي) — ارفع كشوفات شركة التوصيل من صفحة المحاسبة عشان نقدر نطابق.");
  const seenOrders = new Set(all("SELECT order_id FROM acc_rows WHERE order_id IS NOT NULL").map((r) => r.order_id));
  const trackOrder = new Map();
  for (const p of all("SELECT ref, order_id FROM courier_parcels WHERE order_id IS NOT NULL")) trackOrder.set(String(p.ref), p.order_id);
  for (const w of all("SELECT tracking ref, order_id FROM delivery_waybills WHERE order_id IS NOT NULL")) trackOrder.set(String(w.ref), w.order_id);
  for (const r of all("SELECT tracking FROM acc_rows")) { const o = trackOrder.get(String(r.tracking)); if (o) seenOrders.add(o); }
  const rev = flagged("cod_leak");
  const rows = all(`SELECT id, page_name, total, area, created_at, updated_at FROM orders WHERE status=? AND created_at<? AND created_at>?`,
    DONE, now - minAgeDays * D, now - lookbackDays * D);
  const items = rows.filter((o) => !seenOrders.has(o.id) && !rev.has(String(o.id)))
    .map((o) => ({ order_id: o.id, page: o.page_name, area: o.area, amount: r2(o.total), age_days: Math.floor((now - o.created_at) / D) }))
    .sort((a, b) => b.amount * b.age_days - a.amount * a.age_days);
  return { stats: { "طلبات مسلّمة بلا تحصيل": items.length, "المبلغ المعرّض": r2(items.reduce((a, x) => a + x.amount, 0)), "مجموع المسلّم بالفترة": rows.length },
    missing, items: items.slice(0, 200) };
}

// 2) ⏳ فلوسك عند شركة التوصيل: طرود "delivered" ما انقبضت + أعمارها
export function courierFloat(now = Date.now()) {
  const missing = [];
  if (!count("courier_parcels")) missing.push("ما في طرود مزامنة من شركات التوصيل (courier_parcels فاضي) — فعّل الربط من صفحة شركات التوصيل.");
  const paid = new Set(all("SELECT tracking FROM acc_rows").map((r) => String(r.tracking)));
  const rows = all(`SELECT p.ref, p.cod_amount, p.last_seen, p.first_seen, p.remote_updated, a.page_name
    FROM courier_parcels p LEFT JOIN courier_accounts a ON a.id=p.account_id WHERE p.status='delivered'`);
  const buckets = { "0-3 أيام": 0, "4-7 أيام": 0, "8-14 يوم": 0, "+15 يوم": 0 };
  const items = [];
  let noAmount = 0;
  for (const p of rows) {
    if (paid.has(String(p.ref))) continue;
    if (p.cod_amount == null) { noAmount++; continue; }
    const age = Math.floor((now - (p.last_seen || p.first_seen)) / D);
    const b = age <= 3 ? "0-3 أيام" : age <= 7 ? "4-7 أيام" : age <= 14 ? "8-14 يوم" : "+15 يوم";
    buckets[b] = r2(buckets[b] + p.cod_amount);
    items.push({ ref: p.ref, page: p.page_name || "", amount: r2(p.cod_amount), age_days: age, bucket: b });
  }
  if (noAmount) missing.push(`${noAmount} طرد مسلّم بدون مبلغ تحصيل مسجّل — ما دخلوا بالحساب.`);
  items.sort((a, b) => b.age_days - a.age_days);
  const total = r2(items.reduce((a, x) => a + x.amount, 0));
  return { stats: { "إجمالي عند الشركة": total, ...buckets }, missing, items: items.slice(0, 200) };
}

// 3) 🔍 تدقيق الكشوفات: فرق مبلغ عن الطلب + أجرة توصيل أعلى من المتفق
export function statementAudit() {
  const missing = [];
  if (!count("acc_rows")) missing.push("ما في كشوفات مرفوعة بعد.");
  const rate = Number(one("SELECT v FROM acc_settings WHERE k='fee_rate'").v || 1.75);
  const amountDiff = all(`SELECT r.id, r.tracking, r.amount, o.total, o.id order_id, s.courier FROM acc_rows r
    JOIN orders o ON o.id=r.order_id LEFT JOIN acc_statements s ON s.id=r.statement_id
    WHERE r.state='مُحصّل' AND ABS(r.amount - o.total) > 0.5`)
    .map((r) => ({ type: "فرق مبلغ", tracking: r.tracking, order_id: r.order_id, courier: r.courier || "", expected: r2(r.total), actual: r2(r.amount), diff: r2(r.amount - r.total) }));
  const feeOver = all(`SELECT r.tracking, r.fee, s.courier FROM acc_rows r LEFT JOIN acc_statements s ON s.id=r.statement_id WHERE r.fee > ?`, rate + 0.01)
    .map((r) => ({ type: "أجرة زايدة", tracking: r.tracking, courier: r.courier || "", expected: rate, actual: r2(r.fee), diff: r2(rate - r.fee) }));
  const items = [...amountDiff, ...feeOver].sort((a, b) => a.diff - b.diff);
  const lost = r2(items.filter((x) => x.diff < 0).reduce((a, x) => a + x.diff, 0));
  return { stats: { "أجرة متفق عليها": rate, "فروقات مبلغ": amountDiff.length, "أجور زايدة": feeOver.length, "خسارة محتملة": lost }, missing, items: items.slice(0, 300) };
}

// 4) 👯 كاشف الدفع المكرر: نفس المبلغ لنفس الجهة/البند خلال 3 أيام
export function duplicates(now = Date.now(), days = 90) {
  const missing = [];
  const moves = all(`SELECT id, amount, category, party, note, at FROM cash_moves WHERE kind='صرف' AND category<>'تحويل' AND at>?`, now - days * D)
    .map((m) => ({ src: "خزنة", id: m.id, amount: Math.abs(m.amount), key: (m.party || m.category || "").trim(), at: m.at, note: m.note }));
  const exps = all("SELECT id, amount, category, note, spent_at FROM finance_expenses WHERE spent_at>?", now - days * D)
    .map((e) => ({ src: "مصاريف", id: e.id, amount: Math.abs(e.amount), key: (e.category || "").trim(), at: e.spent_at, note: e.note }));
  if (!moves.length && !exps.length) missing.push("ما في حركات صرف ولا مصاريف مسجّلة آخر 90 يوم.");
  const list = [...moves, ...exps].sort((a, b) => a.at - b.at);
  const rev = flagged("dup");
  const items = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (b.at - a.at > 3 * D) break;
    if (Math.abs(a.amount - b.amount) < 0.01 && a.key && a.key === b.key) {
      const ref = `${a.src}${a.id}-${b.src}${b.id}`;
      if (rev.has(ref)) continue;
      items.push({ ref, amount: r2(a.amount), party_or_category: a.key, first: `${a.src} #${a.id} ${localDay(a.at)}`, second: `${b.src} #${b.id} ${localDay(b.at)}`, gap_h: Math.round((b.at - a.at) / H) });
    }
  }
  return { stats: { "أزواج مشبوهة": items.length, "مبلغ ممكن يكون مكرر": r2(items.reduce((a, x) => a + x.amount, 0)), "حركات مفحوصة": list.length }, missing, items };
}

// 5) 🔁 فاتورة المرتجعات: كم كلّفتك المرتجعات فعلياً (أجور + بيع ضايع) حسب المنطقة
export function returnsCost(now = Date.now(), days = 60) {
  const missing = [];
  const wb = all(`SELECT area, status, fee, cod_amount FROM delivery_waybills WHERE shipped_at>?`, now - days * D);
  const parcels = all(`SELECT p.status, p.cod_amount, a.page_name FROM courier_parcels p LEFT JOIN courier_accounts a ON a.id=p.account_id WHERE p.first_seen>?`, now - days * D);
  if (!wb.length && !parcels.length) missing.push("ما في بوالص (delivery_waybills) ولا طرود مزامنة آخر 60 يوم — ما بنقدر نحسب المرتجعات.");
  const isRet = (s) => /مرتجع|راجع|returned|cancel|ملغي/i.test(String(s || ""));
  const by = new Map();
  let feeUnknown = 0;
  for (const w of wb) {
    const k = w.area || "غير محدد"; const g = by.get(k) || { key: k, shipped: 0, returned: 0, fees_burned: 0, lost_sales: 0 };
    g.shipped++;
    if (isRet(w.status)) { g.returned++; if (w.fee == null) feeUnknown++; else g.fees_burned = r2(g.fees_burned + w.fee); g.lost_sales = r2(g.lost_sales + (w.cod_amount || 0)); }
    by.set(k, g);
  }
  const pages = new Map();
  for (const p of parcels) {
    const k = p.page_name || "غير محدد"; const g = pages.get(k) || { key: k, shipped: 0, returned: 0, lost_sales: 0 };
    g.shipped++; if (p.status === "returned" || p.status === "cancelled") { g.returned++; g.lost_sales = r2(g.lost_sales + (p.cod_amount || 0)); }
    pages.set(k, g);
  }
  if (feeUnknown) missing.push(`${feeUnknown} مرتجع بدون أجرة مسجّلة — الأجور المحروقة أقل من الحقيقة.`);
  const items = [...by.values()].map((g) => ({ ...g, return_rate: pct(g.returned, g.shipped) })).sort((a, b) => (b.fees_burned + b.lost_sales) - (a.fees_burned + a.lost_sales));
  const pageItems = [...pages.values()].map((g) => ({ ...g, return_rate: pct(g.returned, g.shipped) })).sort((a, b) => b.returned - a.returned);
  const tot = items.reduce((a, g) => ({ s: a.s + g.shipped, r: a.r + g.returned, f: a.f + g.fees_burned }), { s: 0, r: 0, f: 0 });
  return { stats: { "بوالص": tot.s, "مرتجعات": tot.r, "نسبة الإرجاع %": pct(tot.r, tot.s), "أجور محروقة": r2(tot.f) }, missing, items, pages: pageItems };
}

// 6) 🛡️ حارس الهامش: سعر البيع الفعلي للحبة مقابل التكلفة لكل صنف
export function marginGuard(now = Date.now(), days = 60, minMarginPct = 20) {
  const missing = [];
  const costs = new Map(all("SELECT product, cost FROM product_costs").map((r) => [String(r.product).trim(), Number(r.cost) || 0]));
  if (!costs.size) missing.push("ما في تكاليف أصناف (product_costs فاضي) — سجّل تكلفة كل صنف من صفحة الأرباح والتكاليف.");
  const stats = new Map();
  for (const o of all("SELECT order_string, total FROM orders WHERE status=? AND created_at>?", DONE, now - days * D)) {
    const it = parseItems(o.order_string);
    if (it.length !== 1 || !it[0].qty || !o.total) continue; // بس الطلبات أحادية الصنف بتعطي سعر حبة أكيد
    const s = stats.get(it[0].name) || { n: 0, units: 0, revenue: 0 };
    s.n++; s.units += it[0].qty; s.revenue += o.total; stats.set(it[0].name, s);
  }
  if (!stats.size) missing.push("ما في طلبات مسلّمة أحادية الصنف بالفترة نحسب منها سعر الحبة.");
  const items = [...stats.entries()].map(([name, s]) => {
    const unit = r2(s.revenue / s.units); const cost = costs.has(name) ? costs.get(name) : null;
    const m = cost == null ? null : pct(unit - cost, unit);
    return { product: name, orders: s.n, avg_unit_price: unit, unit_cost: cost ?? "ناقصة", margin_pct: m ?? "ناقصة",
      verdict: cost == null ? "تكلفة ناقصة" : m < 0 ? "خسارة!" : m < minMarginPct ? "هامش ضعيف" : "سليم" };
  }).sort((a, b) => (typeof a.margin_pct === "number" ? a.margin_pct : 999) - (typeof b.margin_pct === "number" ? b.margin_pct : 999));
  return { stats: { "أصناف مفحوصة": items.length, "خسارة": items.filter((x) => x.verdict === "خسارة!").length, "هامش ضعيف": items.filter((x) => x.verdict === "هامش ضعيف").length, "تكلفة ناقصة": items.filter((x) => x.verdict === "تكلفة ناقصة").length }, missing, items };
}

// 7) 🚨 رادار المصاريف الشاذة: أرقام برّا المألوف، صرف بالليل، أرقام مدوّرة كثير
export function expenseAnomalies(now = Date.now(), days = 90) {
  const missing = [];
  const rows = [
    ...all("SELECT id, ABS(amount) amount, category, party, at FROM cash_moves WHERE kind='صرف' AND category<>'تحويل' AND at>?", now - days * D).map((r) => ({ ...r, src: "خزنة" })),
    ...all("SELECT id, ABS(amount) amount, category, '' party, spent_at at FROM finance_expenses WHERE spent_at>?", now - days * D).map((r) => ({ ...r, src: "مصاريف" }))
  ];
  if (rows.length < 5) missing.push("حركات الصرف أقل من 5 — بدنا بيانات أكثر عشان نحكم على الشذوذ.");
  const byCat = new Map();
  for (const r of rows) { const a = byCat.get(r.category) || []; a.push(r.amount); byCat.set(r.category, a); }
  const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return { m, s: Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) }; };
  const items = [];
  for (const r of rows) {
    const arr = byCat.get(r.category) || [];
    const reasons = [];
    if (arr.length >= 4) {
      const others = arr.filter((x, i) => !(x === r.amount && i === arr.indexOf(r.amount)));
      const med = [...others].sort((a, b) => a - b)[Math.floor(others.length / 2)];
      if (med > 0 && r.amount >= med * 3) reasons.push(`أكبر من 3× المعتاد لبند «${r.category}» (الوسيط ${r2(med)})`);
    }
    const h = localHour(r.at); if (r.src === "خزنة" && h >= 0 && h < 6) reasons.push(`انصرف الساعة ${h} بالليل`);
    if (reasons.length) items.push({ src: r.src, id: r.id, day: localDay(r.at), category: r.category, party: r.party || "", amount: r2(r.amount), why: reasons.join(" + ") });
  }
  const round = rows.filter((r) => r.amount >= 50 && r.amount % 50 === 0).length;
  return { stats: { "حركات مفحوصة": rows.length, "حركات شاذة": items.length, "أرقام مدوّرة (مضاعفات 50) %": pct(round, rows.length) },
    missing, items, note: pct(round, rows.length) > 60 ? "أغلب المصاريف أرقام مدوّرة — غالباً تقديرات مش فواتير حقيقية. اطلب فاتورة لكل صرف." : "" };
}

// 8) 🛟 أيام النجاة: لو وقف الدخل اليوم، كم يوم بتصمد الخزنة؟ (مع ماذا لو)
export function runway(now = Date.now(), opts = {}) {
  const missing = [];
  const accounts = count("cash_accounts");
  if (!accounts) missing.push("ما في خزن مسجّلة (cash_accounts فاضي) — ما بنعرف الرصيد الحالي.");
  const balance = r2(one("SELECT COALESCE(SUM(m.amount),0) s FROM cash_moves m JOIN cash_accounts a ON a.id=m.account_id WHERE a.active=1").s);
  const out30 = r2(one("SELECT COALESCE(SUM(ABS(amount)),0) s FROM cash_moves WHERE kind='صرف' AND category<>'تحويل' AND at>?", now - 30 * D).s)
    + r2(one("SELECT COALESCE(SUM(amount),0) s FROM finance_expenses WHERE spent_at>?", now - 30 * D).s);
  if (!out30) missing.push("ما في مصاريف مسجّلة آخر 30 يوم — معدل الحرق غير معروف.");
  const today = localDay(now), in30 = localDay(now + 30 * D);
  const chequesOut = r2(one("SELECT COALESCE(SUM(amount),0) s FROM cash_cheques WHERE direction<>'مستلم' AND status='قيد التحصيل' AND due_day<=?", in30).s);
  const recurring = r2(one("SELECT COALESCE(SUM(amount),0) s FROM cash_recurring WHERE active=1").s);
  const courierHeld = courierFloat(now).stats["إجمالي عند الشركة"] || 0;
  const burnPct = Number(opts.burn_change_pct || 0), courierDelay = !!opts.courier_stops;
  const dailyBurn = r2((out30 / 30) * (1 + burnPct / 100));
  const available = r2(balance - chequesOut + (courierDelay ? 0 : courierHeld));
  const days = dailyBurn > 0 ? Math.floor(available / dailyBurn) : null;
  return { stats: { "الرصيد الحالي": balance, "حرق يومي": dailyBurn, "شيكات صادرة خلال 30 يوم": chequesOut, "مصاريف ثابتة شهرية": recurring,
    "فلوس عند التوصيل": courierDelay ? "مستثناة (سيناريو)" : courierHeld, "أيام النجاة": days ?? "غير معروف" },
    missing, items: [], level: days == null ? "unknown" : days < 7 ? "خطر" : days < 21 ? "انتبه" : "آمن", today };
}

// 9) ✅ قائمة إغلاق الشهر الذكية: فحوصات تلقائية قبل ما تسكّر الشهر
export function monthClose(now = Date.now()) {
  const month = localDay(now).slice(0, 7);
  const mFrom = dayTs(month + "-01");
  const checks = [];
  const add = (name, ok, detail) => checks.push({ check: name, status: ok === null ? "ناقص" : ok ? "تمام" : "ناقص الشغل", detail });
  const stm = Number(one("SELECT COUNT(*) c FROM acc_statements WHERE created_at>=?", mFrom).c) || 0;
  add("رفع كشف تحصيل واحد على الأقل هالشهر", stm > 0, `${stm} كشف`);
  const leaks = codLeaks(now).items.length; add("ما في طلبات مسلّمة بلا تحصيل (+7 أيام)", leaks === 0, `${leaks} طلب`);
  const missCost = marginGuard(now).items.filter((x) => x.verdict === "تكلفة ناقصة").length;
  add("كل الأصناف المباعة إلها تكلفة", missCost === 0, `${missCost} صنف بلا تكلفة`);
  const chq = Number(one("SELECT COUNT(*) c FROM cash_cheques WHERE status='قيد التحصيل' AND due_day<?", localDay(now)).c) || 0;
  add("ما في شيكات مستحقة ومعلّقة", chq === 0, `${chq} شيك`);
  const recur = all("SELECT id, name FROM cash_recurring WHERE active=1");
  const posted = new Set(all("SELECT ref_id FROM cash_moves WHERE ref_type='recurring' AND at>=?", mFrom).map((r) => String(r.ref_id)));
  const notPosted = recur.filter((r) => !posted.has(String(r.id)));
  add("ترحيل المصاريف الثابتة للشهر", recur.length ? notPosted.length === 0 : null, recur.length ? `باقي: ${notPosted.map((r) => r.name).join("، ") || "—"}` : "ما في مصاريف ثابتة معرّفة");
  const dups = duplicates(now, 31).items.length; add("مراجعة الدفعات المكررة", dups === 0, `${dups} زوج مشبوه`);
  const stale = Number(one("SELECT COUNT(*) c FROM orders WHERE status IN ('جديد','تم الشحن') AND created_at<?", now - 14 * D).c) || 0;
  add("ما في طلبات عالقة (جديد/شحن) أقدم من 14 يوم", stale === 0, `${stale} طلب — حالتها لازم تتحدّث قبل حساب الأرباح`);
  const goal = one("SELECT target FROM finance_goals WHERE month=?", month).target;
  add("هدف مبيعات الشهر محدد", goal ? true : null, goal ? `الهدف ${goal}` : "ما في هدف");
  const done = checks.filter((c) => c.status === "تمام").length;
  return { stats: { "الشهر": month, "منجز": `${done}/${checks.length}`, "جاهزية %": pct(done, checks.length) }, missing: [], items: checks };
}

// 10) 📞 قائمة التحصيل المرتبة + مسودات رسائل (المالك هو اللي ببعت)
export function collectWorklist(now = Date.now()) {
  const missing = [];
  const today = localDay(now);
  const items = [];
  const paidMap = new Map(all("SELECT ref_id, SUM(ABS(amount)) s FROM cash_moves WHERE ref_type='debt' GROUP BY ref_id").map((r) => [String(r.ref_id), r.s]));
  for (const d of all("SELECT * FROM cash_debts WHERE direction='لنا'")) {
    const rem = r2(d.amount - (paidMap.get(String(d.id)) || 0)); if (rem <= 0) continue;
    const age = Math.max(0, daysSince(d.due_day || d.day, now) ?? 0);
    items.push({ type: "ذمّة", party: d.party, amount: rem, overdue_days: age, score: Math.round(rem * (1 + age / 7)),
      draft: `مرحبا ${d.party}، بتمنى تكون بخير 🌷 حابين نذكّرك بمبلغ ${rem} دينار المستحق من تاريخ ${d.due_day || d.day}. إذا بيناسبك نرتب موعد التحصيل؟ شكراً إلك.` });
  }
  for (const c of all("SELECT * FROM cash_cheques WHERE direction='مستلم' AND status='قيد التحصيل' AND due_day<=?", localDay(now + 3 * D))) {
    const age = daysSince(c.due_day, now) ?? 0;
    items.push({ type: age >= 0 ? "شيك مستحق — أودعه" : "شيك قريب", party: `${c.party} (${c.bank} #${c.number})`, amount: r2(c.amount), overdue_days: age,
      score: Math.round(c.amount * (age >= 0 ? 2 : 1)), draft: `تذكير داخلي: إيداع شيك ${c.number} بقيمة ${r2(c.amount)} استحقاقه ${c.due_day}.` });
  }
  const settled = new Map(all("SELECT courier, SUM(amount+fee) s FROM cash_settlements GROUP BY courier").map((r) => [r.courier, r.s]));
  const dues = new Map();
  for (const d of all("SELECT courier, amount, expect_day, day FROM cash_dues")) {
    const g = dues.get(d.courier) || { total: 0, oldest: d.expect_day || d.day }; g.total += d.amount;
    if ((d.expect_day || d.day) < g.oldest) g.oldest = d.expect_day || d.day; dues.set(d.courier, g);
  }
  for (const [courier, g] of dues) {
    const rem = r2(g.total - (settled.get(courier) || 0)); if (rem <= 0) continue;
    const age = daysSince(g.oldest, now) ?? 0;
    items.push({ type: "شركة توصيل", party: courier, amount: rem, overdue_days: age, score: Math.round(rem * (1 + Math.max(0, age) / 5)),
      draft: `مرحبا فريق ${courier}، لو سمحتوا بدنا كشف وتحويل المبالغ المستحقة علينا عندكم (${rem} دينار) من تاريخ ${g.oldest}. شكراً.` });
  }
  if (!items.length) missing.push("ما في ذمم لنا ولا شيكات مستحقة ولا مستحقات توصيل مفتوحة — يا إما كل إشي محصّل يا إما مش مسجّل بصفحة الخزنة.");
  items.sort((a, b) => b.score - a.score);
  return { stats: { "بنود للتحصيل": items.length, "المجموع": r2(items.reduce((a, x) => a + x.amount, 0)), "اليوم": today }, missing, items };
}

export const FEATURES = [
  { key: "leaks", name: "🕳️ مصيدة تسريب الكاش", owner: "fadi", desc: "طلبات انسلّمت للزبون بس فلوسها ما ظهرت بأي كشف تحصيل — كل واحد فيهم مصاري ممكن تكون ضايعة.", fn: (q) => codLeaks(Date.now(), Number(q.min_age) || 7) },
  { key: "float", name: "⏳ فلوسك عند التوصيل", owner: "waad", desc: "طرود مسلّمة والمبلغ لسا عند شركة التوصيل — مرتبة حسب العمر.", fn: () => courierFloat() },
  { key: "audit", name: "🔍 تدقيق الكشوفات", owner: "fadi", desc: "مبلغ بالكشف مختلف عن الطلب، أو أجرة توصيل أعلى من المتفق عليها.", fn: () => statementAudit() },
  { key: "dups", name: "👯 كاشف الدفع المكرر", owner: "waad", desc: "نفس المبلغ لنفس الجهة/البند خلال 3 أيام — غالباً دفعة انسجلت أو انصرفت مرتين.", fn: () => duplicates() },
  { key: "returns", name: "🔁 فاتورة المرتجعات", owner: "fadi", desc: "كم كلفتك المرتجعات فعلياً (أجور محروقة + بيع ضايع) حسب المنطقة والصفحة.", fn: () => returnsCost() },
  { key: "margin", name: "🛡️ حارس الهامش", owner: "sami", desc: "سعر الحبة الفعلي من الطلبات مقابل التكلفة — يكشف الأصناف اللي بتبيعها بخسارة بدون ما تدري.", fn: (q) => marginGuard(Date.now(), 60, Number(q.min_margin) || 20) },
  { key: "anomaly", name: "🚨 رادار المصاريف الشاذة", owner: "sami", desc: "مصاريف أكبر بكثير من المعتاد، صرف بنص الليل، وأرقام مدوّرة بشكل مريب.", fn: () => expenseAnomalies() },
  { key: "runway", name: "🛟 أيام النجاة", owner: "waad", desc: "لو وقف الدخل اليوم، كم يوم بتصمد؟ جرّب سيناريو زيادة المصاريف أو تأخر شركة التوصيل.", fn: (q) => runway(Date.now(), { burn_change_pct: Number(q.burn) || 0, courier_stops: q.courier_stops === "1" }) },
  { key: "close", name: "✅ قائمة إغلاق الشهر", owner: "sami", desc: "فحوصات تلقائية لازم تكون خضرا قبل ما تحسب ربح الشهر وتسكّره.", fn: () => monthClose() },
  { key: "collect", name: "📞 قائمة التحصيل المرتبة", owner: "waad", desc: "مين لازم تتصل فيه اليوم أول — ذمم، شيكات، شركات توصيل — مع رسالة جاهزة تنسخها وتبعتها بنفسك.", fn: () => collectWorklist() }
];

router.get("/features", (req, res) => res.json({ ok: true, features: FEATURES.map(({ fn, ...f }) => f) }));
for (const f of FEATURES) {
  router.get("/" + f.key, (req, res) => {
    try { res.json({ ok: true, key: f.key, ...f.fn(req.query || {}) }); }
    catch (e) { res.status(500).json({ ok: false, error: "تعذّر الحساب: " + e.message }); }
  });
}
router.post("/review", (req, res) => {
  const { kind, ref, note } = req.body || {};
  if (!["cod_leak", "dup"].includes(kind) || !ref) return res.status(400).json({ ok: false, error: "kind/ref ناقصين" });
  res.json(markReviewed(kind, ref, note));
});

// اشتراك اختياري بحافلة الأحداث: أي دفعة/حالة توصيل جديدة بتبطّل كاش
// الملخص (عدّاد بسيط يظهر بالواجهة). ما في أي إرسال.
export const live = { payments: 0, delivery_updates: 0, last_at: null };
let _started = false;
export async function start() {
  if (_started) return; _started = true;
  try {
    const bus = await import("./bus.js");
    bus.on("payment.received", () => { live.payments++; live.last_at = Date.now(); });
    bus.on("delivery.status", () => { live.delivery_updates++; live.last_at = Date.now(); });
  } catch { /* الحافلة اختيارية */ }
}
router.get("/live", (req, res) => res.json({ ok: true, ...live }));
