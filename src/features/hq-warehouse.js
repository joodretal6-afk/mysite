// ═══════════════════════════════════════════════════════════
// 📦 عمليات خالد (المستودع) من المقر: شراء من مورد + تصفير المخزون
//
// المتصفح بينفّذ طلب HTTP واحد بعد تأكيد المدير، فكل عملية هون
// بتصير بمعاملة واحدة (transaction): يا بتنسجّل كاملة يا ولا إشي.
//
// 🛒 الشراء (purchase):
//   1) الصنف: مطابقة تقريبية بالاسم العربي المطبّع، وإذا مش موجود بينضاف.
//   2) المورد: مطابقة بالاسم المطبّع من procure_suppliers، وإذا مش موجود بينضاف.
//   3) أمر شراء بحالة «مستلم» + سطره مستلم بالكامل (نفس جداول المشتريات)
//      + نقطة سعر بتاريخ التكلفة + تحديث قائمة أسعار المورد.
//   4) فاتورة مورد مربوطة بالأمر بقيمة الشراء ⇒ بتظهر بمستحقات المورد
//      (لو انقبضت كاش بتنسجّل دفعة من شاشة المشتريات).
//   5) حركة «استلام» بالمخزون بسعر الوحدة (unit_cost) ومرجعها أمر الشراء.
//   6) تكلفة الصنف = متوسط مرجّح: (الرصيد الموجب × التكلفة القديمة +
//      الكمية × سعر الشراء) ÷ (الرصيد + الكمية). إذا الرصيد صفر أو
//      سالب ⇒ التكلفة = سعر الشراء الجديد.
//
// 🧹 التصفير (reset): لكل صنف فعّال رصيده مش صفر بتنسجّل حركة
//   «تسوية جرد» بعكس رصيده — التاريخ ما بينمسح أبداً.
// ═══════════════════════════════════════════════════════════
import { db } from "../db/database.js";
import { addMove, onHandMap } from "./stock.js";
import "./procure.js"; // جداول المشتريات

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const clean = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
const dayStr = (ts) => new Date(Number(ts) + 10800 * 1000).toISOString().slice(0, 10);

/** تطبيع عربي: أإآ→ا، ة→ه، ى→ي، بلا تشكيل ولا تطويل */
export function normAr(s) {
  return clean(s).toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/\s+/g, " ").trim();
}

function bestMatch(rows, name) {
  const n = normAr(name); if (!n) return null;
  const withN = rows.map(r => ({ r, n: normAr(r.name) }));
  const exact = withN.find(x => x.n === n); if (exact) return exact.r;
  const cand = withN.filter(x => x.n.includes(n) || n.includes(x.n));
  if (!cand.length) return null;
  cand.sort((a, b) => Math.abs(a.n.length - n.length) - Math.abs(b.n.length - n.length));
  return cand[0].r;
}
export const findItem = (name) => bestMatch(db.prepare("SELECT id, name, unit, cost FROM stock_items").all(), name);
export const findSupplier = (name) => bestMatch(db.prepare("SELECT id, name FROM procure_suppliers").all(), name);

/** تحقّق مشترك (للبطاقة وللتنفيذ) */
export function checkPurchase(p = {}) {
  const item = clean(p.item), supplier = clean(p.supplier);
  if (!item) return { ok: false, error: "ناقص: اسم الصنف" };
  if (!supplier) return { ok: false, error: "ناقص: اسم المورد" };
  const qty = Number(p.qty), cost = Number(p.unit_cost);
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: "الكمية لازم تكون رقم أكبر من صفر" };
  if (p.unit_cost == null || p.unit_cost === "" || !Number.isFinite(cost) || cost < 0) return { ok: false, error: "سعر الوحدة لازم رقم صفر أو أكثر" };
  const it = findItem(item), sup = findSupplier(supplier);
  return { ok: true, item, supplier, qty: r3(qty), unit_cost: r2(cost), total: r2(qty * cost), it, sup };
}

export function purchaseSummary(c) {
  return `شراء ${c.qty} من «${c.it ? c.it.name : c.item}»${c.it ? "" : " (صنف جديد)"} × ${c.unit_cost}د = ${c.total}د — المورد «${c.sup ? c.sup.name : c.supplier}»${c.sup ? "" : " (مورد جديد)"}`;
}

export function recordPurchase(p = {}) {
  const c = checkPurchase(p);
  if (!c.ok) return c;
  const now = Date.now();
  const out = db.transaction(() => {
    let it = findItem(c.item);
    if (!it) {
      db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES (?,?,?,0,0,1,?)")
        .run(c.item.slice(0, 120), "حبة", c.unit_cost, now);
      it = db.prepare("SELECT id, name, unit, cost FROM stock_items WHERE name=?").get(c.item.slice(0, 120));
      it.created = true;
    }
    let sup = findSupplier(c.supplier);
    if (!sup) {
      db.prepare("INSERT INTO procure_suppliers (name, active, created_at) VALUES (?,1,?)").run(c.supplier.slice(0, 120), now);
      sup = db.prepare("SELECT id, name FROM procure_suppliers WHERE name=?").get(c.supplier.slice(0, 120));
      sup.created = true;
    }
    // متوسط مرجّح للتكلفة (قبل إضافة الحركة)
    const before = Math.max(0, Number(onHandMap().get(Number(it.id)) || 0));
    const newCost = before > 0 ? r2((before * Number(it.cost || 0) + c.qty * c.unit_cost) / (before + c.qty)) : c.unit_cost;

    const o = db.prepare(`INSERT INTO procure_orders (supplier_id,status,expected_at,note,created_at,sent_at,received_at)
                          VALUES (?,'مستلم','',?,?,?,?)`).run(sup.id, "شراء مسجّل عن طريق المستودع (المقر)", now, now, now);
    const oid = Number(o.lastInsertRowid);
    db.prepare(`INSERT INTO procure_order_lines (order_id,item_name,unit,qty,unit_price,received_qty,note) VALUES (?,?,?,?,?,?,'')`)
      .run(oid, it.name, it.unit || "حبة", c.qty, c.unit_cost, c.qty);
    db.prepare("INSERT INTO procure_cost_hist (item_name,supplier_id,price,source,at) VALUES (?,?,?,?,?)")
      .run(it.name, sup.id, c.unit_cost, `استلام أمر #${oid}`, now);
    db.prepare(`INSERT INTO procure_prices (supplier_id,item_name,unit,price,note,updated_at) VALUES (?,?,?,?,'',?)
                ON CONFLICT(supplier_id,item_name) DO UPDATE SET price=excluded.price, updated_at=excluded.updated_at`)
      .run(sup.id, it.name, it.unit || "حبة", c.unit_cost, now);
    let billId = null;
    if (c.total > 0) {
      billId = Number(db.prepare(`INSERT INTO procure_bills (supplier_id,order_id,ref,amount,bill_date,note,created_at) VALUES (?,?,?,?,?,?,?)`)
        .run(sup.id, oid, `PO-${oid}`, c.total, dayStr(now), "شراء مسجّل عن طريق المستودع", now).lastInsertRowid);
    }
    const moveId = addMove({ item_id: it.id, qty: c.qty, kind: "استلام", ref_type: "procure", ref_id: String(oid),
      unit_cost: c.unit_cost, note: `شراء من ${sup.name}`, at: now });
    db.prepare("UPDATE stock_items SET cost=? WHERE id=?").run(newCost, it.id);
    return { item: { id: it.id, name: it.name, created: !!it.created }, supplier: { id: sup.id, name: sup.name, created: !!sup.created },
      order_id: oid, bill_id: billId, move_id: moveId, qty: c.qty, unit_cost: c.unit_cost, total: c.total, cost: newCost,
      stock: r3(before + c.qty) };
  })();
  return { ok: true, ...out };
}

/** الأصناف اللي رح تتصفّر (فعّالة ورصيدها مش صفر) */
export function resetPlan(itemName) {
  const oh = onHandMap();
  let items = db.prepare("SELECT id, name FROM stock_items WHERE active=1 ORDER BY name").all();
  if (clean(itemName)) {
    const it = bestMatch(items, itemName);
    if (!it) return { ok: false, error: `الصنف «${clean(itemName)}» مش موجود بالجرد` };
    items = [it];
  }
  const rows = items.map(i => ({ id: i.id, name: i.name, qty: r3(oh.get(Number(i.id)) || 0) })).filter(r => Math.abs(r.qty) > 0.0001);
  return { ok: true, rows, count: rows.length, units: r3(rows.reduce((a, r) => a + r.qty, 0)) };
}

export function resetStock(itemName) {
  const plan = resetPlan(itemName);
  if (!plan.ok) return plan;
  const now = Date.now();
  const moves = db.transaction(() => plan.rows.map(r =>
    addMove({ item_id: r.id, qty: -r.qty, kind: "تسوية جرد", note: "تصفير المخزون بطلب المدير", at: now })))();
  return { ok: true, count: plan.count, units: plan.units, moves, items: plan.rows };
}
