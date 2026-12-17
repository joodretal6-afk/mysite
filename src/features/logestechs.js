// ═══════════════════════════════════════════════════════════
// 🔗 ربط شركة التوصيل LogesTechs — مفاتيح WooCommerce (psk_woocommerce_…)
//
//  • Base: https://apisv5.logestechs.com/api  — مصادقة: X-API-Key لكل حساب
//  • مسار WooCommerce: secure/ecommerce/woocommerce/
//      - company            : معلومات الحساب + companyId (للتحقق والتتبّع)
//      - ship/request        : إنشاء شحنة (بنمرّر معها رابط Webhook خاص فيها)
//      - guests/{id}/packages/tracking : تتبّع طرد بالباركود
//  • الإشعارات (Webhook): LogesTechs بتبعت تحديث الحالة على الرابط اللي
//    بنمرّره مع كل شحنة (?key=سرّنا)، مش تسجيل عام. عشان هيك الجرد عندنا
//    بيتعبّى من الشحنات اللي بنعملها من الموقع (مع تحديث حالتها تلقائياً).
//
//  المفاتيح من البيئة: LOGESTECHS_KEYS[1..N] = "اسم_أو_رقم_صفحة:المفتاح,..."
//  سرّ الـ Webhook: LOGESTECHS_WEBHOOK_PASSWORD
//
//  🔴 ما منخترع رقم ولا حالة. المفتاح ما بينكتب بالكود — بس من البيئة.
// ═══════════════════════════════════════════════════════════
import { db } from "../db/database.js";

export const BASE = (process.env.LOGESTECHS_BASE || "https://apisv5.logestechs.com/api").replace(/\/+$/, "");
const WROUTE = "/secure/ecommerce/woocommerce/";
let _fetch = globalThis.fetch;
export const _setFetch = (f) => { _fetch = f; _company = {}; };

const PUBLIC_BASE = () => (process.env.PUBLIC_BASE_URL || "https://ajban-bot.onrender.com").replace(/\/+$/, "");
const webhookPassword = () => String(process.env.LOGESTECHS_WEBHOOK_PASSWORD || "").trim();
export const webhookUrl = () => PUBLIC_BASE() + "/logestechs/webhook" + (webhookPassword() ? "?key=" + encodeURIComponent(webhookPassword()) : "");

// ── المفاتيح لكل حساب (label ⇄ key) من البيئة، مع تنظيف رموز الاتجاه ──
export function keyMap() {
  const m = {};
  const clean = (s) => String(s || "").replace(/[‎‏‪-‮⁦-⁩]/g, "").trim();
  const vars = Object.keys(process.env).filter(k => /^LOGESTECHS_KEYS\d*$/.test(k)).sort();
  for (const v of vars) {
    for (const part of clean(process.env[v]).split(/[,\n;]+/)) {
      const i = part.indexOf(":"); if (i < 1) continue;
      let label = clean(part.slice(0, i)), key = clean(part.slice(i + 1));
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

// ── استدعاء API موحّد (X-API-Key) ──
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

// ── معلومات الحساب + companyId (مع كاش) ──
let _company = {};
export async function companyInfo(label) {
  if (_company[label]) return _company[label];
  const j = await call(label, WROUTE + "company");
  const d = j?.data || j;
  const rec = d?.company || d;
  const companyId = rec?.companyId || rec?.id || d?.companyId || j?.companyId || null;
  return (_company[label] = { companyId: companyId != null ? String(companyId) : null, name: rec?.name || rec?.companyName || "", raw: rec });
}

// ═══ خريطة حالات LogesTechs ⇒ مفاتيح وحدة courier ═══
const COURIER_STATUS = {
  DELIVERED: "delivered", COMPLETED: "delivered",
  RETURNED: "returned", RETURNED_TO_SENDER: "returned", RETURN: "returned",
  CANCELLED: "cancelled", REJECTED: "cancelled", REFUSED: "cancelled",
  LOST: "stuck", DAMAGED: "stuck",
  CREATED: "pending", DRAFT: "pending", PENDING: "pending",
  SHIPPED: "in_transit", OUT_FOR_DELIVERY: "in_transit", IN_TRANSIT: "in_transit",
  RECEIVED: "in_transit", PICKED_UP: "in_transit", POSTPONED: "postponed"
};
export function courierStatus(raw) {
  const k = String(raw || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  return COURIER_STATUS[k] || null;
}

// ═══ (1) تتبّع طرد بالباركود ═══
export async function status(label, { barcode } = {}) {
  if (!barcode) throw new Error("لازم barcode");
  const ci = await companyInfo(label);
  if (!ci.companyId) throw new Error("ما قدرت أجيب companyId للحساب");
  return call(label, `/guests/${encodeURIComponent(ci.companyId)}/packages/tracking`, { query: { barcode: String(barcode) } });
}

// ═══ (2) إنشاء شحنة فعلية (ship/request) ═══
// data: { receiverName, receiverPhone, city|cityId, addressLine1?, cod, items?, description?,
//         shipmentType?, invoiceNumber?, senderName?, senderPhone?, page_id?, page_name? }
export async function createShipment(label, data = {}) {
  const d = data || {};
  if (!d.receiverName || !d.receiverPhone) throw new Error("لازم اسم ورقم المستلم");
  if (!(d.city || d.cityId)) throw new Error("لازم مدينة المستلم (city أو cityId)");
  const dest = { addressLine1: String(d.addressLine1 || d.city || ""), cityId: d.cityId != null ? Number(d.cityId) : null, regionId: d.regionId != null ? Number(d.regionId) : null, villageId: d.villageId != null ? Number(d.villageId) : null };
  if (!d.cityId && d.city) dest.village = String(d.city);
  const pkg = {
    receiverName: String(d.receiverName),
    receiverPhone: String(d.receiverPhone),
    receiverPhone2: String(d.receiverPhone2 || ""),
    cod: Number(d.cod || 0),
    notes: String(d.notes || ""),
    items: Array.isArray(d.items) ? d.items : [],
    serviceType: String(d.serviceType || "STANDARD"),
    shipmentType: String(d.shipmentType || "COD"),
    quantity: Number(d.quantity || 1),
    description: String(d.description || "").slice(0, 2048),
    supplierInvoice: String(d.invoiceNumber || d.supplierInvoice || ""),
    webhookUrl: webhookUrl(),
    senderName: String(d.senderName || ""),
    senderPhone: String(d.senderPhone || ""),
    businessSenderName: String(d.businessSenderName || d.senderName || "")
  };
  const body = { pkg, pkgUnitType: "METRIC", destinationAddress: dest };
  if (d.originAddress) body.originAddress = d.originAddress;
  const r = await call(label, WROUTE + "ship/request", { method: "POST", body });
  // نضيفه للجرد فوراً (pending)
  try {
    const ref = String(r.barcode || r.pkgBarcode || r.id || r.packageId || pkg.supplierInvoice || "").trim();
    if (ref) {
      const courier = await import("./courier.js");
      const acct = courier.ensureApiAccount(d.page_id, d.page_name);
      courier.ingestParcel(acct, { ref, phone: d.receiverPhone, cod_amount: pkg.cod, status_raw: "CREATED", status: "pending", updated_at: "" });
    }
  } catch (e) { console.error("logestechs ingest on create:", e && e.message); }
  return r;
}

// ═══ (3) استقبال تحديثات الحالة (Webhook لكل شحنة) ═══
// LogesTechs بتنادي الرابط ?key=سرّنا وبتبعت pkgBarcode/barcode + newStatus/status + notes
export function verifyWebhook(req = {}) {
  const want = webhookPassword();
  if (!want) return true;
  const q = (req.query && (req.query.key || req.query.apiKey)) || "";
  if (String(q) === want) return true;
  const headers = req.headers || req || {};
  const h = (n) => String(headers[n] || headers[n.toLowerCase?.()] || "").replace(/^Bearer\s+/i, "").trim();
  for (const n of ["authorization", "api_key", "apikey", "api-key", "x-api-key"]) if (h(n) === want) return true;
  return false;
}
export async function handleWebhook(body = {}, deps = {}) {
  const ref = String(body.pkgBarcode || body.barcode || body.trackingNumber || body.invoiceNumber || "").trim();
  const raw = body.newStatus || body.status;
  if (!ref) return { ok: false, matched: false, reason: "ما في باركود بالإشعار", raw };
  const st = courierStatus(raw);
  const courier = deps.courier || await import("./courier.js").catch(() => null);
  if (!courier?.ingestParcel) return { ok: false, reason: "وحدة الجرد غير متاحة", raw };
  const phone = body.receiverPhone || body.phone || "";
  const np = courier.normPhone ? courier.normPhone(phone) : String(phone).replace(/\D/g, "");
  let ord = null;
  if (np && np.length >= 9) ord = db.prepare("SELECT id, page_id, page_name FROM orders WHERE phone LIKE ? ORDER BY created_at DESC LIMIT 1").get("%" + np.slice(-9));
  const acct = courier.ensureApiAccount(ord?.page_id, ord?.page_name);
  const r = courier.ingestParcel(acct, { ref, phone, cod_amount: body.cod != null ? Number(body.cod) : null, status_raw: String(raw || ""), status: st, updated_at: body.time || "" });
  return { ok: true, matched: true, via: "courier", ...r, raw };
}

// ── التحقق من المفاتيح (بدل تسجيل Webhook عام — مفاتيح WooCommerce ما بتدعمه) ──
export async function validateAll() {
  const out = [];
  for (const label of Object.keys(keyMap())) {
    try { const ci = await companyInfo(label); out.push({ account: label, ok: true, companyId: ci.companyId, name: ci.name }); }
    catch (e) { out.push({ account: label, ok: false, error: e.message }); }
  }
  return { webhook: PUBLIC_BASE() + "/logestechs/webhook", webhook_password_set: !!webhookPassword(), note: "مفاتيح WooCommerce: الـ Webhook بينربط مع كل شحنة بننشئها (مش تسجيل عام). الجرد بيتعبّى من شحنات الموقع + تحديث حالتها.", accounts: out };
}

// ── حالة الربط (للواجهة) ──
export function linkStatus() {
  const labels = Object.keys(keyMap());
  return { linked: labels.length, accounts: labels, base: BASE, webhook: PUBLIC_BASE() + "/logestechs/webhook",
    webhook_password_set: !!webhookPassword() };   // ما بنرجّع السرّ (?key=) للمتصفح
}
