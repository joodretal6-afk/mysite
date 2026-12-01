// ═══════════════════════════════════════════════════════════
// 🧪 اختبار ربط المشتريات بالجرد والخزنة + ربط المصاريف بالخزنة
//
//  • استلام أمر شراء بيضيف للجرد (جزئي = الدلتا، تكرار = ما بيضاعف)
//  • شراء المقر (recordPurchase) ما بينحسب مرتين
//  • دفعة المورد = صرف من الخزنة، وحذفها بيعكسه
//  • المصروف المربوط بخزنة بينحسب مرة وحدة بس
// ═══════════════════════════════════════════════════════════
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-procure-links.db";
if (/platform\.db/.test(process.env.DB_PATH)) {
  console.error("🔴 رفض: الاختبار ما بيشتغل على قاعدة الإنتاج"); process.exit(1);
}
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { console.log("❌ " + m); fail++; } };

const stock = await import("../src/features/stock.js");
const cash = await import("../src/features/cash.js");
const pc = await import("../src/features/procure.js");
const fin = await import("../src/features/finance.js");
const hqw = await import("../src/features/hq-warehouse.js");
await new Promise(r => setTimeout(r, 500));
const { db } = await import("../src/db/database.js");

const express = (await import("express")).default;
const app = express();
app.use(express.json());
app.use("/p", pc.router); app.use("/c", cash.router); app.use("/f", fin.router);
const srv = app.listen(0);
const port = srv.address().port;
const call = async (m, p, body) => {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, {
    method: m, headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  return r.json();
};
const onHand = (name) => {
  const it = db.prepare("SELECT id FROM stock_items WHERE name=?").get(name);
  return it ? Number(stock.onHandMap().get(Number(it.id)) || 0) : 0;
};
const bal = (id) => cash.balanceMap().get(Number(id)) ?? 0;

// ═══════════ Bug 6: استلام أمر الشراء → الجرد ═══════════
const sup = await call("POST", "/p/suppliers", { name: "مصنع الوادي" });
const o = await call("POST", "/p/orders", { supplier_id: sup.id,
  lines: [{ item_name: "جبنة عكاوي", qty: 10, unit_price: 3 }, { item_name: "لبنة", qty: 4, unit_price: 2 }] });
ok(o.ok && o.id, "انعمل أمر شراء");
const lines = db.prepare("SELECT id,item_name FROM procure_order_lines WHERE order_id=? ORDER BY id").all(o.id);
const L1 = lines[0].id, L2 = lines[1].id;
ok(onHand("جبنة عكاوي") === 0, "قبل الاستلام ما في مخزون");

const rc1 = await call("POST", `/p/orders/${o.id}/receive`, { lines: [{ line_id: L1, qty: 6 }] });
ok(rc1.ok && rc1.stock_linked, "استلام جزئي نجح ومربوط بالجرد");
ok(onHand("جبنة عكاوي") === 6, "🔴 الاستلام الجزئي (6) انضاف للجرد");

const rc2 = await call("POST", `/p/orders/${o.id}/receive`, { lines: [{ line_id: L1, qty: 4 }, { line_id: L2, qty: 4 }] });
ok(rc2.ok && rc2.status === "مستلم", "باقي الأمر انستلم");
ok(onHand("جبنة عكاوي") === 10, "🔴 انضافت الدلتا بس (4) → 10 مش 16");
ok(onHand("لبنة") === 4, "الصنف التاني انضاف للجرد");

const rc3 = await call("POST", `/p/orders/${o.id}/receive`, { lines: [{ line_id: L1, qty: 10 }] });
ok(rc3.ok === false, "استلام نفس الأمر مرة ثانية بينرفض (أكبر من المطلوب)");
ok(onHand("جبنة عكاوي") === 10, "🔴 الاستلام المكرّر ما ضاعف الجرد");
const again = pc.syncOrderStock(o.id);
ok(again.moves.length === 0 && onHand("جبنة عكاوي") === 10, "🔴 إعادة المزامنة idempotent");
const zero = await call("POST", `/p/orders/${o.id}/receive`, { lines: [{ line_id: L2, qty: 0 }] });
ok(zero.ok && onHand("لبنة") === 4, "استلام صفر ما بيغيّر الجرد");

// شراء المقر: بيضيف مرة وحدة، والمزامنة بعده ما بتضاعف
const hp = hqw.recordPurchase({ item: "جبنة حلوم", supplier: "مصنع الوادي", qty: 5, unit_cost: 4 });
ok(hp.ok && onHand("جبنة حلوم") === 5, "شراء المقر ضاف 5");
pc.syncOrderStock(hp.order_id);
ok(onHand("جبنة حلوم") === 5, "🔴 مزامنة أمر المقر ما بتعدّه مرتين");

// ═══════════ Bug 9: دفعة المورد → الخزنة ═══════════
const box = await call("POST", "/c/accounts", { name: "الصندوق", kind: "صندوق نقدي" });
ok(box.ok && box.id, "انعملت خزنة");
await call("POST", "/c/moves", { account_id: box.id, amount: 100, kind: "قبض", category: "رصيد افتتاحي" });
ok(bal(box.id) === 100, "رصيد افتتاحي 100");

const pay = await call("POST", "/p/payments", { supplier_id: sup.id, amount: 30, method: "نقدي" });
ok(pay.ok && pay.cash_linked && pay.cash_move_id, "الدفعة انربطت بحركة خزنة");
ok(bal(box.id) === 70, "🔴 دفعة المورد طلعت من الصندوق (100 − 30)");
const mv = db.prepare("SELECT * FROM cash_moves WHERE id=?").get(pay.cash_move_id);
ok(mv.kind === "صرف" && mv.ref_type === "procure_payment" && mv.category === "بضاعة", "الحركة صرف مربوطة بالدفعة");
const delMv = await call("DELETE", `/c/moves/${pay.cash_move_id}`);
ok(delMv.ok === false && bal(box.id) === 70, "حركة الدفعة ما بتنمسح لحالها من الخزنة");

const cheque = await call("POST", "/p/payments", { supplier_id: sup.id, amount: 10, method: "شيك" });
ok(cheque.ok && !cheque.cash_linked && bal(box.id) === 70, "الدفع بشيك ما بيطلع من الصندوق فوراً");
ok((await call("POST", "/p/payments", { supplier_id: sup.id, amount: 5, account_id: 9999 })).ok === false,
   "خزنة مش موجودة بترفض الدفعة");

await call("DELETE", `/p/payments/${pay.id}`);
ok(bal(box.id) === 100, "🔴 حذف الدفعة رجّع المبلغ للصندوق");
ok(!db.prepare("SELECT 1 FROM cash_moves WHERE ref_type='procure_payment' AND ref_id=?").get(String(pay.id)),
   "ما ضلّت حركة يتيمة");

// ═══════════ المصاريف: مرة وحدة بالخزنة ═══════════
const ex = await call("POST", "/f/expenses", { category: "تغليف", amount: 12, account_id: box.id });
ok(ex.ok && ex.cash_move_id, "مصروف مربوط بالخزنة");
ok(bal(box.id) === 88, "المصروف طلع من الصندوق مرة وحدة");
const cnt = () => Number(db.prepare("SELECT COUNT(*) c FROM cash_moves WHERE ref_type='finance_expense' AND ref_id=?").get(String(ex.id)).c);
await call("PUT", `/f/expenses/${ex.id}`, { category: "تغليف", amount: 15, spent_at: new Date(Date.now() + 10800e3).toISOString().slice(0, 10) });
ok(cnt() === 1 && bal(box.id) === 85, "🔴 تعديل المصروف حدّث نفس الحركة (ما تكرّرت)");
ok((await call("DELETE", `/c/moves/${ex.cash_move_id}`)).ok === false, "حركة المصروف ما بتنمسح من الخزنة لحالها");
await call("DELETE", `/f/expenses/${ex.id}`);
ok(cnt() === 0 && bal(box.id) === 100, "حذف المصروف شال حركته من الخزنة");
const ex2 = await call("POST", "/f/expenses", { category: "أخرى", amount: 7 });
ok(ex2.ok && !ex2.cash_move_id && bal(box.id) === 100, "مصروف بلا خزنة ما بيلمس الخزنة (زي قبل)");

srv.close();
wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
