// ═══════════════════════════════════════════════════════════
// 💓 نبض الشركة — لوحة قيادة وحدة بتربط كل الأقسام
//  مبيعات وطلبات حسب الصفحة (اليوم/7/30) · نسبة الإلغاء والمرتجع
//  صافي ربح حقيقي = إيراد − تكلفة بضاعة − توصيل − إعلانات
//  كاش ومحاسبة · تنبيهات مخزون · تحويلات وزباين زعلانين
//  مشاكل توصيل · تنبيهات إعلانات · "شو لازم تشوف هسه"
// 🔴 القاعدة: كل رقم من جدول حقيقي ومكتوب مصدره. إذا البيانات
//    مش موجودة بنقول "ناقص" — ما بنخترع ولا رقم.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "pulse";
export const title = "لوحة نبض الشركة الموسعة";
export const icon = "💓";
export const router = Router();

const DAY = 86400000;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const CANCEL = ["ملغي"], DELIVERED = ["تم التسليم"];
const RETURN_RE = /راجع|مرتجع|مرفوض|رفض|return/i;

export function hasTable(t) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
function cols(t) { try { return db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name); } catch { return []; } }
function safe(fn, fb = null) { try { return fn(); } catch { return fb; } }

// ── المبيعات والطلبات حسب الصفحة ──
export function salesBlock(now = Date.now()) {
  const periods = { today: new Date(new Date(now).setHours(0, 0, 0, 0)).getTime(), d7: now - 7 * DAY, d30: now - 30 * DAY };
  const out = { source: "orders", periods: {} };
  for (const [k, since] of Object.entries(periods)) {
    const rows = db.prepare(`SELECT COALESCE(page_name,page_id,'—') page, COUNT(*) orders,
        SUM(CASE WHEN status NOT IN ('ملغي','ناقص') THEN COALESCE(total,0) ELSE 0 END) revenue,
        SUM(CASE WHEN status='ملغي' THEN 1 ELSE 0 END) cancelled,
        SUM(CASE WHEN status='تم التسليم' THEN 1 ELSE 0 END) delivered
      FROM orders WHERE created_at>=? AND created_at<=? GROUP BY page ORDER BY revenue DESC`).all(since, now);
    const tot = rows.reduce((s, r) => ({ orders: s.orders + r.orders, revenue: s.revenue + (r.revenue || 0), cancelled: s.cancelled + r.cancelled, delivered: s.delivered + r.delivered }), { orders: 0, revenue: 0, cancelled: 0, delivered: 0 });
    tot.revenue = r2(tot.revenue);
    tot.cancel_rate = tot.orders ? r2(tot.cancelled / tot.orders * 100) : null;
    out.periods[k] = { since, totals: tot, by_page: rows.map(r => ({ ...r, revenue: r2(r.revenue) })) };
  }
  return out;
}

// ── المرتجعات (من التوصيل/الشركة/خدمة العملاء) ──
export function returnsBlock(since, now = Date.now()) {
  const res = { sources: [], waybill_returns: null, parcel_returns: null, service_returns: null, rate: null };
  let shipped = 0, returned = 0;
  if (hasTable("delivery_waybills")) {
    const all = db.prepare("SELECT status FROM delivery_waybills WHERE shipped_at>=? AND shipped_at<=?").all(since, now);
    const ret = all.filter(r => RETURN_RE.test(r.status || "")).length;
    res.waybill_returns = { shipped: all.length, returned: ret }; res.sources.push("delivery_waybills");
    shipped += all.length; returned += ret;
  }
  if (hasTable("courier_parcels")) {
    const all = db.prepare("SELECT status,status_raw FROM courier_parcels WHERE first_seen>=? AND first_seen<=?").all(since, now);
    const ret = all.filter(r => RETURN_RE.test((r.status || "") + " " + (r.status_raw || ""))).length;
    res.parcel_returns = { parcels: all.length, returned: ret }; res.sources.push("courier_parcels");
    if (!res.waybill_returns?.shipped) { shipped += all.length; returned += ret; }
  }
  if (hasTable("service_returns")) {
    const r = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(refund),0) refund FROM service_returns WHERE created_at>=? AND created_at<=?").get(since, now);
    res.service_returns = { count: r.n, refund: r2(r.refund) }; res.sources.push("service_returns");
  }
  res.rate = shipped ? r2(returned / shipped * 100) : null;
  return res;
}

// ── تكلفة البضاعة: مطابقة أسماء الأصناف (product_costs / stock_items) مع نص الطلب ──
export function costBook() {
  const book = new Map();
  if (hasTable("product_costs")) for (const r of safe(() => db.prepare("SELECT product,cost FROM product_costs WHERE cost>0").all(), [])) book.set(String(r.product).trim(), { cost: r.cost, src: "product_costs" });
  if (hasTable("stock_items")) for (const r of safe(() => db.prepare("SELECT name,cost FROM stock_items WHERE cost>0").all(), [])) if (!book.has(String(r.name).trim())) book.set(String(r.name).trim(), { cost: r.cost, src: "stock_items" });
  return book;
}
function orderCost(str, book) {
  const s = String(str || ""); let cost = 0, hit = false;
  for (const [name, v] of book) {
    if (!name || name.length < 2) continue;
    const i = s.indexOf(name); if (i < 0) continue;
    hit = true;
    const m = s.slice(i + name.length, i + name.length + 12).match(/[x×*]\s*(\d+)|(\d+)\s*(حبة|حبات|قطعة|قطع)/);
    const q = m ? Number(m[1] || m[2]) : 1;
    cost += v.cost * (q > 0 && q < 100 ? q : 1);
  }
  return hit ? cost : null;
}

// ── صافي الربح ──
export function profitBlock(since, now = Date.now(), adSpendJod = null, adNote = "") {
  const orders = db.prepare("SELECT id,order_string,total FROM orders WHERE created_at>=? AND created_at<=? AND status NOT IN ('ملغي','ناقص')").all(since, now);
  const revenue = r2(orders.reduce((s, o) => s + (Number(o.total) || 0), 0));
  const book = costBook();
  let cogs = null, covered = 0;
  if (book.size) { cogs = 0; for (const o of orders) { const c = orderCost(o.order_string, book); if (c != null) { cogs += c; covered++; } } cogs = r2(cogs); }
  let delivery = null, delivery_src = null;
  if (hasTable("delivery_waybills")) {
    const r = db.prepare("SELECT COUNT(fee) n, COALESCE(SUM(fee),0) s FROM delivery_waybills WHERE shipped_at>=? AND shipped_at<=?").get(since, now);
    if (r.n) { delivery = r2(r.s); delivery_src = "delivery_waybills.fee"; }
  }
  if (delivery == null && hasTable("acc_rows")) {
    const r = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(fee),0) s FROM acc_rows WHERE created_at>=? AND created_at<=?").get(since, now);
    if (r.n) { delivery = r2(r.s); delivery_src = "acc_rows.fee"; }
  }
  const missing = [];
  if (cogs == null) missing.push("تكلفة البضاعة (ما في تكاليف بـ product_costs ولا stock_items)");
  else if (covered < orders.length) missing.push(`تكلفة البضاعة مغطاة لـ ${covered} من ${orders.length} طلب بس`);
  if (delivery == null) missing.push("كلفة التوصيل (ما في رسوم بـ delivery_waybills ولا acc_rows)");
  if (adSpendJod == null) missing.push("صرف الإعلانات" + (adNote ? ` — ${adNote}` : ""));
  const net = r2(revenue - (cogs || 0) - (delivery || 0) - (adSpendJod || 0));
  return { revenue, revenue_src: "orders.total (غير الملغي والناقص)", orders: orders.length,
    cogs, cogs_src: cogs == null ? null : "product_costs/stock_items بمطابقة اسم الصنف بنص الطلب", cogs_coverage: orders.length ? r2(covered / orders.length * 100) : null,
    delivery, delivery_src, ads: adSpendJod, ads_src: adSpendJod == null ? null : "Meta Ads API (campaigns totals.spend ÷ JOD_USD)",
    net, complete: missing.length === 0, missing };
}

// ── الكاش والمحاسبة ──
export function cashBlock(since, now = Date.now()) {
  const out = { accounts: null, period: null, statements: null, debts: null, sources: [] };
  if (hasTable("cash_accounts") && hasTable("cash_moves")) {
    out.accounts = db.prepare(`SELECT a.id,a.name,a.kind,COALESCE(SUM(m.amount),0) balance FROM cash_accounts a LEFT JOIN cash_moves m ON m.account_id=a.id WHERE a.active=1 GROUP BY a.id ORDER BY balance DESC`).all().map(r => ({ ...r, balance: r2(r.balance) }));
    const p = db.prepare("SELECT COALESCE(SUM(CASE WHEN amount>0 THEN amount END),0) inflow, COALESCE(SUM(CASE WHEN amount<0 THEN amount END),0) outflow FROM cash_moves WHERE at>=? AND at<=?").get(since, now);
    out.period = { inflow: r2(p.inflow), outflow: r2(p.outflow) };
    out.total = r2(out.accounts.reduce((s, a) => s + a.balance, 0));
    out.sources.push("cash_accounts", "cash_moves");
  }
  if (hasTable("acc_rows")) {
    const rows = db.prepare("SELECT state, COUNT(*) n, COALESCE(SUM(amount),0) amount, COALESCE(SUM(net),0) net FROM acc_rows WHERE created_at>=? AND created_at<=? GROUP BY state").all(since, now);
    out.statements = rows.map(r => ({ ...r, amount: r2(r.amount), net: r2(r.net) })); out.sources.push("acc_rows");
  }
  if (hasTable("cash_debts")) {
    const c = cols("cash_debts");
    if (c.includes("amount")) {
      const st = c.includes("status") ? " WHERE COALESCE(status,'') NOT IN ('مسدد','مدفوع','مغلق','closed')" : "";
      const r = safe(() => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM cash_debts${st}`).get());
      if (r) { out.debts = { count: r.n, amount: r2(r.s) }; out.sources.push("cash_debts"); }
    }
  }
  return out;
}

// ── المخزون ──
export function stockBlock() {
  if (!hasTable("stock_items") || !hasTable("stock_moves")) return { available: false, source: "stock_items/stock_moves", low: [], out: [] };
  const rows = db.prepare(`SELECT i.id,i.name,i.reorder_point,COALESCE(SUM(m.qty),0) qty FROM stock_items i LEFT JOIN stock_moves m ON m.item_id=i.id WHERE i.active=1 GROUP BY i.id`).all();
  return { available: true, source: "stock_items + stock_moves (الرصيد = مجموع الحركات)", items: rows.length,
    out: rows.filter(r => r.qty <= 0).map(r => ({ id: r.id, name: r.name, qty: r2(r.qty) })),
    low: rows.filter(r => r.qty > 0 && r.reorder_point > 0 && r.qty <= r.reorder_point).map(r => ({ id: r.id, name: r.name, qty: r2(r.qty), reorder_point: r.reorder_point })) };
}

// ── الزباين: تحويلات مفتوحة وتذاكر ──
export function customersBlock(now = Date.now()) {
  const out = { handoffs: [], handoffs_src: "handoffs", tickets: null };
  if (hasTable("handoffs")) out.handoffs = db.prepare("SELECT session_key,page_id,page_name,sender_id,reason,snippet,paused,updated_at FROM handoffs WHERE status='open' ORDER BY updated_at ASC LIMIT 50").all();
  if (hasTable("service_tickets")) {
    const open = db.prepare("SELECT id,customer,reason,priority,status,opened_at,sla_resolve_h FROM service_tickets WHERE resolved_at IS NULL AND closed_at IS NULL AND status NOT IN ('مغلقة','محلولة','مغلق','محلول') ORDER BY opened_at ASC LIMIT 50").all();
    const W = "resolved_at IS NULL AND closed_at IS NULL AND status NOT IN ('مغلقة','محلولة','مغلق','محلول')";
    const cnt = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN sla_resolve_h>0 AND ?-opened_at > sla_resolve_h*3600000 THEN 1 ELSE 0 END) od, SUM(CASE WHEN priority LIKE '%عاجل%' OR priority LIKE '%عالي%' THEN 1 ELSE 0 END) ur FROM service_tickets WHERE ${W}`).get(now);
    out.tickets = { open: cnt.n || 0, overdue: cnt.od || 0, urgent: cnt.ur || 0, list: open.slice(0, 10), source: "service_tickets" };
  }
  return out;
}

// ── التوصيل ──
export function deliveryBlock(now = Date.now()) {
  const out = { claims: null, stuck: null, unshipped: null, sources: [] };
  if (hasTable("delivery_claims")) {
    const r = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM delivery_claims WHERE status='مفتوحة'").get();
    out.claims = { open: r.n, amount: r2(r.s) }; out.sources.push("delivery_claims");
  }
  if (hasTable("delivery_waybills")) {
    const rows = db.prepare("SELECT id,tracking,area,status,shipped_at FROM delivery_waybills WHERE closed_at IS NULL AND shipped_at<? ORDER BY shipped_at ASC LIMIT 100").all(now - 4 * DAY);
    out.stuck = { count: rows.length, list: rows.slice(0, 10) }; out.sources.push("delivery_waybills");
  }
  const r = db.prepare("SELECT COUNT(*) n FROM orders WHERE status IN ('جديد','تم التواصل') AND created_at<?").get(now - 2 * DAY);
  out.unshipped = { count: r.n, source: "orders" };
  return out;
}

// ── الإعلانات ──
export async function adsBlock(range = "7d") {
  let ads;
  try { ads = await import("./ads.js"); } catch { return { available: false, note: "موديول الإعلانات مش محمّل" }; }
  const c = ads.cfg();
  if (!c.token || !c.account) return { available: false, note: "توكن فيسبوك أو رقم الحساب الإعلاني مش مضبوط" };
  try {
    const d = await ads.campaigns(range);
    const usd = Number(d?.totals?.spend) || 0, rate = ads.JOD_USD;
    const alerts = [];
    for (const cp of d.campaigns || []) {
      if (cp.active && cp.spend > 5 && !cp.orders) alerts.push({ kind: "spend_no_orders", text: `حملة "${cp.name}" صرفت ${r2(cp.spend)}$ بدون ولا طلب`, id: cp.id });
      if (/DISAPPROVED|WITH_ISSUES/.test(cp.effective_status || "")) alerts.push({ kind: "issue", text: `حملة "${cp.name}" فيها مشكلة (${cp.effective_status})`, id: cp.id });
    }
    if (d.account_status && !/نشط|ACTIVE|^1$/i.test(String(d.account_status))) alerts.push({ kind: "account", text: `حالة الحساب الإعلاني: ${d.account_status}` });
    return { available: true, source: "Meta Ads API", range, spend_usd: r2(usd), spend_jod: r2(usd / rate), jod_usd: rate, totals: d.totals, delivering: d.counts?.delivering, alerts };
  } catch (e) { return { available: false, note: "ما قدرنا نقرأ الإعلانات: " + String(e?.message || e).slice(0, 120) }; }
}

// ── شو لازم تشوف هسه (مرتّب حسب الأولوية) ──
export function attention(p) {
  const L = [];
  const add = (score, text, link, source) => L.push({ score, text, link, source });
  const hs = p.customers.handoffs || [];
  if (hs.length) add(90 + Math.min(hs.length, 9), `${hs.length} زبون محوّل لموظف وبستنى رد`, "/admin/handoffs", "handoffs");
  const t = p.customers.tickets;
  if (t?.overdue) add(85, `${t.overdue} تذكرة خدمة عملاء متأخرة عن الوقت`, "/admin/f/service", "service_tickets");
  else if (t?.urgent) add(70, `${t.urgent} تذكرة عاجلة مفتوحة`, "/admin/f/service", "service_tickets");
  if (p.stock.out?.length) add(80, `${p.stock.out.length} صنف خلص من المخزون: ${p.stock.out.slice(0, 3).map(x => x.name).join("، ")}`, "/admin/f/stock", "stock_moves");
  if (p.stock.low?.length) add(60, `${p.stock.low.length} صنف تحت حد الطلب`, "/admin/f/procure", "stock_items");
  if (p.delivery.unshipped?.count) add(75, `${p.delivery.unshipped.count} طلب صار إله أكثر من يومين وما انشحن`, "/admin/f/ordersops", "orders");
  if (p.delivery.stuck?.count) add(65, `${p.delivery.stuck.count} بوليصة عالقة أكثر من 4 أيام`, "/admin/f/delivery", "delivery_waybills");
  if (p.delivery.claims?.open) add(55, `${p.delivery.claims.open} مطالبة توصيل مفتوحة بقيمة ${p.delivery.claims.amount} د`, "/admin/f/delivery", "delivery_claims");
  for (const a of p.ads.alerts || []) add(a.kind === "account" ? 88 : 68, a.text, "/admin/f/ads", "Meta Ads API");
  const cr = p.sales.periods.d7.totals.cancel_rate;
  if (cr != null && cr >= 20 && p.sales.periods.d7.totals.orders >= 5) add(72, `نسبة الإلغاء آخر 7 أيام ${cr}%`, "/admin/f/ordersops", "orders");
  if (p.returns.rate != null && p.returns.rate >= 15) add(70, `نسبة المرتجع آخر 30 يوم ${p.returns.rate}%`, "/admin/f/delivery", p.returns.sources.join("+"));
  if (p.profit.complete && p.profit.net < 0) add(82, `صافي الربح آخر 30 يوم بالسالب (${p.profit.net} د)`, "/admin/profit", "orders+costs+ads");
  for (const a of (p.cash.accounts || []).filter(a => a.balance < 0)) add(66, `حساب "${a.name}" رصيده بالسالب (${a.balance} د)`, "/admin/f/cash", "cash_moves");
  if (p.profit.missing.length) add(30, "بيانات ناقصة لحساب الربح الحقيقي: " + p.profit.missing.join(" · "), "/admin/profit", "—");
  return L.sort((a, b) => b.score - a.score);
}

export async function pulse({ now = Date.now(), skipAds = false } = {}) {
  const since30 = now - 30 * DAY;
  const ads = skipAds ? { available: false, note: "تم تخطي الإعلانات" } : await adsBlock("30d");
  const p = {
    generated_at: now,
    sales: salesBlock(now),
    returns: returnsBlock(since30, now),
    profit: profitBlock(since30, now, ads.available ? ads.spend_jod : null, ads.available ? "" : ads.note),
    cash: cashBlock(since30, now),
    stock: stockBlock(),
    customers: customersBlock(now),
    delivery: deliveryBlock(now),
    ads,
  };
  p.attention = attention(p);
  return p;
}

router.get("/data", async (req, res) => {
  try { res.json(await pulse({ skipAds: req.query.ads === "0" })); }
  catch (e) { res.status(500).json({ error: String(e?.message || e) }); }
});
router.get("/attention", async (req, res) => {
  try { const p = await pulse({ skipAds: req.query.ads === "0" }); res.json({ items: p.attention }); }
  catch (e) { res.status(500).json({ error: String(e?.message || e) }); }
});
