// ═══════════════════════════════════════════════════════════
// 🧾 المشتريات (تسجيل بسيط): الصنف + العدد + سعر الوحدة (أو القيمة) + المورد + التاريخ
// كل شراء بيزيد المخزون، بيسجّل على المورد (فاتورة)، وبيحدّث كلفة الصنف — نفس مسار المقر.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";
import { recordPurchase, undoPurchase, purchaseNames } from "./hq-warehouse.js";

export const slug = "purchases";
export const title = "المشتريات";
export const icon = "🧾";

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const TZ = 3 * 3600000, DAY = 864e5;
const dayStart = (str) => Date.parse(str + "T00:00:00Z") - TZ;               // YYYY-MM-DD بتوقيت الأردن
const todayStr = (t = Date.now()) => new Date(t + TZ).toISOString().slice(0, 10);
const okDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));

export function listPurchases({ from, to, supplier = "", q = "", include_undone = false } = {}) {
  const f = okDay(from) ? dayStart(from) : dayStart(todayStr());
  const t = (okDay(to) ? dayStart(to) : dayStart(todayStr())) + DAY;
  let rows = db.prepare(`SELECT order_id id, item_name item, unit, qty, unit_cost, total, supplier_name supplier, source, created_at at, undone_at
                         FROM hq_purchase_log WHERE created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC`).all(f, t);
  const norm = (x) => String(x || "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  if (supplier) rows = rows.filter(r => norm(r.supplier).includes(norm(supplier)));
  if (q) rows = rows.filter(r => norm(r.item).includes(norm(q)) || norm(r.supplier).includes(norm(q)));
  const live = rows.filter(r => !r.undone_at);
  const group = (k) => { const m = new Map(); for (const r of live) { const g = m.get(r[k]) || { name: r[k], total: 0, qty: 0, count: 0 }; g.total = r2(g.total + Number(r.total)); g.qty = r2(g.qty + Number(r.qty)); g.count++; m.set(r[k], g); } return [...m.values()].sort((a, b) => b.total - a.total); };
  return { ok: true, from: todayStr(f), to: todayStr(t - DAY), rows: include_undone ? rows : rows,
    count: live.length, total: r2(live.reduce((a, r) => a + Number(r.total), 0)), by_supplier: group("supplier"), by_item: group("item") };
}

export const router = Router();
router.use(express.json({ limit: "50kb" }));
router.get("/list", (req, res) => res.json(listPurchases(req.query)));
router.get("/names", (req, res) => res.json(purchaseNames()));
router.post("/", (req, res) => {
  const b = req.body || {};
  const qty = Number(b.qty);
  // لو المدير كتب القيمة الإجمالية بدل سعر الوحدة ⇒ سعر الوحدة = القيمة ÷ العدد
  let unit_cost = b.unit_cost === "" || b.unit_cost == null ? NaN : Number(b.unit_cost);
  if (!Number.isFinite(unit_cost) && Number(b.total) > 0 && qty > 0) unit_cost = r2(Number(b.total) / qty);
  const at = okDay(b.date) && b.date !== todayStr() ? dayStart(b.date) + 12 * 3600000 : Date.now();
  try {
    const r = recordPurchase({ item: b.item, qty, unit_cost, supplier: b.supplier, unit: b.unit, at }, { source: "page", employee: "owner" });
    res.status(r.ok ? 200 : 400).json(r);
  } catch (e) { res.status(400).json({ ok: false, error: (e && e.message) || "تعذّر التسجيل" }); }
});
router.post("/:id/undo", (req, res) => { try { const r = undoPurchase(req.params.id); res.status(r.ok ? 200 : 400).json(r); } catch (e) { res.status(400).json({ ok: false, error: e && e.message }); } });
router.get("/export.csv", (req, res) => {
  const d = listPurchases(req.query);
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["التاريخ", "الصنف", "العدد", "الوحدة", "سعر الوحدة", "القيمة", "المورد", "الحالة"].map(esc).join(",")]
    .concat(d.rows.map(r => [new Date(r.at + TZ).toISOString().slice(0, 16).replace("T", " "), r.item, r.qty, r.unit, r.unit_cost, r.total, r.supplier, r.undone_at ? "ملغي" : ""].map(esc).join(",")));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="purchases.csv"; filename*=UTF-8''${encodeURIComponent("المشتريات " + d.from + " - " + d.to)}.csv`);
  res.end("﻿" + lines.join("\n"));
});
