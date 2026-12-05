// ═══════════════════════════════════════════════════════════
// 🔗 ربط شركة التوصيل LogesTechs الرسمي (API v5)
//
//  • المصدر: https://docs.logestechs.com  — Base: https://apisv5.logestechs.com/api
//  • المصادقة: مفتاح لكل حساب (X-API-Key) بيتولّد من لوحة LogesTechs:
//      Partners ▸ API Integrations. المفتاح بيبيّن مرة وحدة بس.
//  • بنخزّن المفاتيح بمتغيّر بيئة LOGESTECHS_KEYS = "label:key,label:key"
//    (ما بنكتب مفتاح بالكود أبداً — المستودع عام). label = اسم الشركة
//    بجدول شركات التوصيل بالضبط (عشان نعرف أي بوليصة لأي حساب).
//
//  شو بيعمل:
//   1) status(): يسأل LogesTechs عن حالة طرد (id/barcode/invoice)
//   2) createShipment(): ينشئ بوليصة فعلية بحساب LogesTechs
//   3) handleWebhook(): يستقبل تحديثات الحالة ويحدّث بوليصتنا تلقائياً
//   4) setWebhook(): يسجّل رابط الـ webhook تبعنا عند LogesTechs
//
//  🔴 ما منخترع رقم ولا حالة. أي شي ما إله مقابل عنا بينتسجّل بالسجل
//     بدون ما يكسر حالة البوليصة.
// ═══════════════════════════════════════════════════════════
import { db } from "../db/database.js";

export const BASE = process.env.LOGESTECHS_BASE || "https://apisv5.logestechs.com/api";
let _fetch = globalThis.fetch;                          // قابل للحقن بالاختبار
export const _setFetch = (f) => { _fetch = f; };

// ── المفاتيح لكل حساب (label ⇄ key) من البيئة ──
export function keyMap() {
  const m = {};
  // بنجمع من LOGESTECHS_KEYS و LOGESTECHS_KEYS1..N (أي متغيّر بهالاسم)،
  // وكل واحد ممكن يحمل زوج واحد أو أكثر «الاسم:المفتاح» مفصولين بفاصلة.
  // بننضّف رموز اتجاه النص المخفية (RTL/LTR) اللي بتندس مع العربي بخانات Render
  const clean = (s) => String(s || "").replace(/[‎‏‪-‮⁦-⁩]/g, "").trim();
  const vars = Object.keys(process.env).filter(k => /^LOGESTECHS_KEYS\d*$/.test(k)).sort();
  for (const v of vars) {
    for (const part of clean(process.env[v]).split(/[,\n;]+/)) {
      const i = part.indexOf(":"); if (i < 1) continue;
      let label = clean(part.slice(0, i)), key = clean(part.slice(i + 1));
      // لو انكتب مقلوب (المفتاح أول)، منصلّحه: المفتاح دايماً اللي فيه psk_
      if (/^psk_/i.test(label) && !/^psk_/i.test(key)) { const t = label; label = key; key = t; }
      if (label && key) m[label] = key;
    }
  }
  return m;
}
export const isLinked = (label) => !!keyMap()[String(label || "").trim()];
export function keyFor(label) {
  const k = keyMap()[String(label || "").trim()];
  if (!k) throw new Error(`ما في مفتاح LogesTechs للحساب «${label}» — زبطه بمتغيّر LOGESTECHS_KEYS`);
  return k;
}

// ── استدعاء API موحّد ──
async function call(label, path, { method = "GET", query, body } = {}) {
  const key = keyFor(label);
  let url = `${BASE}${path}`;
  if (query) { const q = new URLSearchParams(query).toString(); if (q) url += `?${q}`; }
  let res;
  try {
    res = await _fetch(url, {
      method,
      headers: { "X-API-Key": key, "Content-Type": "application/json", "Accept": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000)
    });
  } catch (e) { throw new Error("ما قدرت أوصل LogesTechs: " + (e && e.message)); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`LogesTechs ${res.status}: ${j?.message || j?.error || "خطأ غير معروف"}`);
  return j;
}

// ═══ خريطة حالات LogesTechs ⇒ حالاتنا العربية (delivery.STATUSES) ═══
// ما منغيّر إلا لحالة منعرفها؛ الباقي بينتسجّل بالملاحظات بدون كسر.
const STATUS_AR = {
  DELIVERED: "تم التسليم", COMPLETED: "تم التسليم",
  RETURNED: "مرتجع", RETURNED_TO_SENDER: "مرتجع", RETURN: "مرتجع",
  CANCELLED: "رفض عند الاستلام", REJECTED: "رفض عند الاستلام", REFUSED: "رفض عند الاستلام",
  LOST: "ضايع", DAMAGED: "ضايع",
  CREATED: "قيد التجهيز", DRAFT: "قيد التجهيز", PENDING: "قيد التجهيز",
  SHIPPED: "بالطريق", OUT_FOR_DELIVERY: "بالطريق", IN_TRANSIT: "بالطريق",
  POSTPONED: "بالطريق", RECEIVED: "بالطريق", PICKED_UP: "بالطريق"
};
export function arStatus(raw) {
  const k = String(raw || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  return STATUS_AR[k] || null;
}

// ═══ (1) حالة طرد ═══
export async function status(label, { id, barcode, invoice } = {}) {
  const query = {};
  if (id) query.id = String(id);
  else if (barcode) query.barcode = String(barcode);
  else if (invoice) query.invoice = String(invoice);
  else throw new Error("لازم id أو barcode أو invoice");
  return call(label, "/secure/integration/packages/status", { query });
}

// ═══ (2) إنشاء بوليصة فعلية ═══
// data: { receiverName, receiverPhone, addressLine1, city|cityId|village|villageId,
//         cod, shipmentType?, senderName?, senderPhone?, weight?, invoiceNumber? }
export async function createShipment(label, data = {}) {
  const d = data || {};
  if (!d.receiverName || !d.receiverPhone) throw new Error("لازم اسم ورقم المستلم");
  if (!d.addressLine1 || !(d.city || d.cityId || d.village || d.villageId)) throw new Error("لازم عنوان ومدينة/قرية");
  const destinationAddress = { addressLine1: String(d.addressLine1) };
  for (const k of ["city", "cityId", "village", "villageId"]) if (d[k] != null && d[k] !== "") destinationAddress[k] = d[k];
  const body = {
    destinationAddress,
    receiverName: String(d.receiverName),
    receiverPhone: String(d.receiverPhone),
    shipmentType: String(d.shipmentType || "COD"),
    cod: Number(d.cod || 0)
  };
  for (const k of ["senderName", "senderPhone", "weight", "invoiceNumber", "parcelTypeId", "paymentType", "webhookUrl"])
    if (d[k] != null && d[k] !== "") body[k] = d[k];
  return call(label, "/secure/integration/packages", { method: "POST", body });
}

// ═══ (3) استقبال تحديثات الحالة (Webhook) ═══
// LogesTechs بتبعت كلمة سر الـ webhook بأحد هالترويسات. منتحقّق منها.
export function verifyWebhook(headers = {}) {
  const want = String(process.env.LOGESTECHS_WEBHOOK_PASSWORD || "").trim();
  if (!want) return true;   // ما حُدِّدت كلمة سر ⇒ ما منتحقّق (الأفضل تحطها)
  const h = (n) => String(headers[n] || headers[n.toLowerCase()] || "").replace(/^Bearer\s+/i, "").trim();
  for (const n of ["authorization", "api_key", "apikey", "api-key", "x-api-key"])
    if (h(n) && h(n) === want) return true;
  return false;
}
export function handleWebhook(body = {}, { setStatus } = {}) {
  const barcode = String(body.barcode || body.trackingNumber || body.packageBarcode || "").trim();
  const invoice = String(body.invoiceNumber || "").trim();
  const raw = body.newStatus || body.status;
  const ar = arStatus(raw);
  // نلاقي بوليصتنا بالباركود (= tracking عنا) أو برقم الفاتورة
  let wb = barcode ? db.prepare("SELECT * FROM delivery_waybills WHERE tracking=?").get(barcode) : null;
  if (!wb && invoice) wb = db.prepare("SELECT * FROM delivery_waybills WHERE tracking=?").get(invoice);
  if (!wb) return { ok: false, matched: false, reason: "ما في بوليصة عنا بهالباركود", barcode, raw, ar };
  if (!ar) return { ok: false, matched: true, waybill_id: wb.id, reason: "حالة LogesTechs مش مربوطة عنا", raw };
  if (wb.status === ar) return { ok: true, matched: true, waybill_id: wb.id, changed: false, status: ar };
  if (typeof setStatus === "function") {
    try {
      setStatus(wb.id, ar, "LogesTechs", `تحديث تلقائي (${raw})${body.driverName ? " · " + body.driverName : ""}`, body.time ? Date.parse(body.time) || Date.now() : Date.now());
    } catch (e) { return { ok: false, matched: true, waybill_id: wb.id, reason: e.message, raw }; }
  }
  return { ok: true, matched: true, waybill_id: wb.id, changed: true, from: wb.status, status: ar };
}

// ═══ (4) تسجيل رابط الـ webhook تبعنا عند LogesTechs ═══
export async function setWebhook(label, webhookUrl, webhookPassword) {
  if (!/^https?:\/\//.test(String(webhookUrl || ""))) throw new Error("رابط الـ webhook لازم يبدأ بـ http(s)://");
  const body = { webhookUrl: String(webhookUrl) };
  if (webhookPassword != null) body.webhookPassword = String(webhookPassword);
  return call(label, "/secure/integration/webhook", { method: "PUT", body });
}

// ── حالة الربط لكل حساب (للواجهة) ──
export function linkStatus() {
  const m = keyMap(), labels = Object.keys(m);
  return { linked: labels.length, accounts: labels, base: BASE,
    webhook: (process.env.PUBLIC_BASE_URL || "https://ajban-bot.onrender.com") + "/logestechs/webhook",
    webhook_password_set: !!String(process.env.LOGESTECHS_WEBHOOK_PASSWORD || "").trim() };
}
