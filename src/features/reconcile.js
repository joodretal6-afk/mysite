// ═══════════════════════════════════════════════════════════
// ⚖️ مطابقة فلوس شركات التوصيل — شاشة وحدة بتجمع 3 أماكن
//
//  1) المستحق علينا لها/لنا منها: البوالص المسلّمة (delivery_waybills)
//     مجموع التحصيل COD ناقص أجرة التوصيل — حسب تاريخ الإغلاق.
//  2) كشف الشركة: كشوفات المحاسبة (acc_statements.net) + أي مبلغ كشف
//     بيدخله المحاسب يدوياً هون (recon_statements).
//  3) الواصل فعلاً: دفعات الخزنة (cash_settlements.amount).
//  والفروقات بين الثلاثة. ما منخترع أرقام: اللي ما إلو مصدر بيرجع null.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "reconcile";
export const title = "مطابقة فلوس التوصيل";
export const icon = "⚖️";

try {
  db.exec(`CREATE TABLE IF NOT EXISTS recon_statements (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    courier     TEXT NOT NULL,
    period_from TEXT NOT NULL,
    period_to   TEXT NOT NULL,
    amount      REAL NOT NULL,
    note        TEXT DEFAULT '',
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS recon_st_courier ON recon_statements(courier, period_from);`);
} catch (e) { console.error("recon tables:", e && e.message); }

const TZ_MS = 10800 * 1000;
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dayStart = s => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d) - TZ_MS; };
const dayStr = ts => new Date(Number(ts) + TZ_MS).toISOString().slice(0, 10);
const key = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
const has = t => { try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; } };

export function defaultPeriod(now = Date.now()) {
  const d = dayStr(now);
  return { from: d.slice(0, 8) + "01", to: d };
}

/** المطابقة لكل شركة بالفترة [from, to] (أيام شاملة بتوقيت الأردن) */
export function reconcile({ from, to, courier } = {}) {
  const def = defaultPeriod();
  from = isDay(from) ? from : def.from; to = isDay(to) ? to : def.to;
  if (from > to) throw new Error("بداية الفترة بعد نهايتها");
  const t0 = dayStart(from), t1 = dayStart(to) + 86400000;
  const map = new Map();
  const row = name => {
    const k = key(name); if (!k) return null;
    if (!map.has(k)) map.set(k, { courier: String(name).trim(), delivered_count: 0, cod_total: 0, fees_total: 0, missing_fee: 0,
      owed: null, statement_acc: null, statement_manual: null, statement: null, statement_sources: [],
      received: null, settlement_fees: 0, settlements_count: 0 });
    return map.get(k);
  };

  if (has("delivery_waybills") && has("delivery_couriers")) {
    for (const w of db.prepare(`SELECT c.name, w.cod_amount, w.fee FROM delivery_waybills w JOIN delivery_couriers c ON c.id=w.courier_id
        WHERE w.status='تم التسليم' AND COALESCE(w.closed_at, w.shipped_at) >= ? AND COALESCE(w.closed_at, w.shipped_at) < ?`).all(t0, t1)) {
      const r = row(w.name); if (!r) continue;
      r.delivered_count++; r.cod_total += Number(w.cod_amount) || 0;
      if (w.fee == null) r.missing_fee++; else r.fees_total += Number(w.fee) || 0;
    }
  }
  if (has("acc_statements")) {
    for (const s of db.prepare("SELECT id, courier, period_from, period_to, net, created_at FROM acc_statements").all()) {
      const a = isDay(s.period_from) ? s.period_from : dayStr(s.created_at);
      const b = isDay(s.period_to) ? s.period_to : a;
      if (a < from || b > to) continue; // الكشف لازم يقع كامل جوّا الفترة
      const r = row(s.courier || "غير محدد"); if (!r) continue;
      r.statement_acc = r2((r.statement_acc || 0) + (Number(s.net) || 0));
      r.statement_sources.push({ src: "كشف محاسبة", id: s.id, from: a, to: b, amount: r2(s.net) });
    }
  }
  for (const s of db.prepare("SELECT * FROM recon_statements WHERE period_from >= ? AND period_to <= ?").all(from, to)) {
    const r = row(s.courier); if (!r) continue;
    r.statement_manual = r2((r.statement_manual || 0) + Number(s.amount));
    r.statement_sources.push({ src: "مدخل يدوي", id: s.id, from: s.period_from, to: s.period_to, amount: r2(s.amount), note: s.note });
  }
  if (has("cash_settlements")) {
    for (const s of db.prepare("SELECT courier, amount, fee FROM cash_settlements WHERE day >= ? AND day <= ?").all(from, to)) {
      const r = row(s.courier); if (!r) continue;
      r.received = r2((r.received || 0) + (Number(s.amount) || 0));
      r.settlement_fees += Number(s.fee) || 0; r.settlements_count++;
    }
  }

  const rows = [...map.values()].filter(r => !courier || key(r.courier) === key(courier)).map(r => {
    r.cod_total = r2(r.cod_total); r.fees_total = r2(r.fees_total); r.settlement_fees = r2(r.settlement_fees);
    r.owed = r.delivered_count ? r2(r.cod_total - r.fees_total) : null;
    r.statement = r.statement_acc == null && r.statement_manual == null ? null : r2((r.statement_acc || 0) + (r.statement_manual || 0));
    const rec = r.received ?? 0;
    r.diff_owed_received = r.owed == null ? null : r2(r.owed - rec);            // موجب = لسا إلنا عندهم
    r.diff_statement_received = r.statement == null ? null : r2(r.statement - rec);
    r.diff_owed_statement = r.owed == null || r.statement == null ? null : r2(r.owed - r.statement);
    const d = [r.diff_owed_received, r.diff_statement_received, r.diff_owed_statement].filter(x => x != null);
    r.status = !d.length ? "بيانات ناقصة" : d.every(x => Math.abs(x) < 0.01) ? "مطابق" : "في فرق";
    if (r.missing_fee) r.warning = `${r.missing_fee} بوليصة مسلّمة بلا أجرة مسجّلة — المستحق ممكن يكون أعلى من الحقيقي`;
    return r;
  }).sort((a, b) => a.courier.localeCompare(b.courier, "ar"));

  const sum = f => { const v = rows.map(r => r[f]).filter(x => x != null); return v.length ? r2(v.reduce((a, b) => a + b, 0)) : null; };
  return { from, to, rows, totals: { owed: sum("owed"), statement: sum("statement"), received: sum("received"),
    diff_owed_received: sum("diff_owed_received"), diff_statement_received: sum("diff_statement_received") } };
}

export function addStatement(b = {}) {
  const courier = String(b.courier || "").trim().slice(0, 80);
  if (!courier) throw new Error("اسم شركة التوصيل مطلوب");
  if (!isDay(b.period_from) || !isDay(b.period_to)) throw new Error("الفترة لازم بصيغة YYYY-MM-DD");
  if (b.period_from > b.period_to) throw new Error("بداية الفترة بعد نهايتها");
  const amount = Number(b.amount);
  if (b.amount === "" || b.amount == null || !Number.isFinite(amount)) throw new Error("مبلغ الكشف لازم رقم");
  return Number(db.prepare("INSERT INTO recon_statements (courier,period_from,period_to,amount,note,created_at) VALUES (?,?,?,?,?,?)")
    .run(courier, b.period_from, b.period_to, r2(amount), String(b.note || "").slice(0, 300), Date.now()).lastInsertRowid);
}

export const router = Router();
router.use(express.json({ limit: "200kb" }));
const ok = (res, data) => res.json({ ok: true, ...data });
const guard = fn => (req, res) => { try { fn(req, res); } catch (e) { res.status(400).json({ ok: false, error: e.message || "خطأ" }); } };

router.get("/summary", guard((req, res) => ok(res, reconcile(req.query))));
router.get("/couriers", guard((req, res) => {
  const names = new Set();
  const add = sql => { try { db.prepare(sql).all().forEach(r => r.n && names.add(String(r.n).trim())); } catch {} };
  add("SELECT name n FROM delivery_couriers"); add("SELECT DISTINCT courier n FROM acc_statements");
  add("SELECT DISTINCT courier n FROM cash_settlements"); add("SELECT DISTINCT courier n FROM recon_statements");
  ok(res, { couriers: [...names].sort((a, b) => a.localeCompare(b, "ar")) });
}));
router.get("/statements", guard((req, res) => ok(res, { rows: db.prepare("SELECT * FROM recon_statements ORDER BY id DESC LIMIT 300").all() })));
router.post("/statements", guard((req, res) => ok(res, { id: addStatement(req.body) })));
router.delete("/statements/:id", guard((req, res) => {
  db.prepare("DELETE FROM recon_statements WHERE id=?").run(Number(req.params.id)); ok(res, {});
}));
