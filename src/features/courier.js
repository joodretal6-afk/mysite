// ═══════════════════════════════════════════════════════════
// 🔗 ربط شركة التوصيل (حساب تاجر لكل صفحة)
//
// كل صفحة (براند) إلها حساب تاجر خاص عند شركة التوصيل. هالوحدة:
//  1) بتحفظ حسابات الشركة لكل صفحة — كلمة السر مشفّرة AES-256-GCM
//     وما بترجع للمتصفح أبداً (بس «••• محفوظة»).
//  2) بتستخدم «محوّل» (courier-adapters/<name>.js) لتسجيل الدخول وجلب الطرود.
//     المحوّل العام مبني على إعدادات JSON قابلة للتعديل من الصفحة.
//  3) مزامنة كل 15 دقيقة + عند الطلب: بتربط الطرد بطلبنا برقم الهاتف
//     وأقرب تاريخ/مبلغ، بتحدّث حالة الطلب للأمام فقط، وبتخصم المخزون
//     عند «تم التوصيل» وبترجعه عند «مرجع» — مرة وحدة بس لكل طرد.
//  4) كل مزامنة بتنسجّل بعداداتها وأخطائها.
//
// منفصلة تماماً عن وحدة delivery (سجل البوالص اليدوي).
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import crypto from "node:crypto";
import { db, getSetting, setSetting, busEmit } from "../db/database.js";
import { addMove } from "./stock.js";
import * as generic from "./courier-adapters/generic.js";

export const slug = "courier";
export const title = "ربط شركة التوصيل";
export const icon = "🔗";

try {
  db.exec(`
  CREATE TABLE IF NOT EXISTS courier_accounts (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    page_id           TEXT NOT NULL,
    page_name         TEXT DEFAULT '',
    adapter           TEXT NOT NULL DEFAULT 'generic',
    base_url          TEXT DEFAULT '',
    username          TEXT DEFAULT '',
    password_enc      TEXT DEFAULT '',
    config            TEXT DEFAULT '{}',
    stock_item_id     INTEGER,
    pieces_per_parcel REAL NOT NULL DEFAULT 1,
    active            INTEGER NOT NULL DEFAULT 1,
    last_sync_at      INTEGER,
    last_status       TEXT DEFAULT '',
    last_error        TEXT DEFAULT '',
    created_at        INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS courier_acc_page ON courier_accounts(page_id);

  CREATE TABLE IF NOT EXISTS courier_parcels (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id  INTEGER NOT NULL,
    ref         TEXT NOT NULL UNIQUE,
    phone       TEXT DEFAULT '',
    cod_amount  REAL,
    status_raw  TEXT DEFAULT '',
    status      TEXT DEFAULT '',
    order_id    INTEGER,
    remote_updated TEXT DEFAULT '',
    first_seen  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS courier_parcels_order ON courier_parcels(order_id);

  CREATE TABLE IF NOT EXISTS courier_stock_applied (
    ref      TEXT NOT NULL,
    kind     TEXT NOT NULL,           -- deduct | restock
    item_id  INTEGER NOT NULL,
    qty      REAL NOT NULL,
    move_id  INTEGER,
    at       INTEGER NOT NULL,
    PRIMARY KEY (ref, kind)
  );

  -- سطر لكل صنف انخصم/رجع فعلاً لكل طرد (الطلب ممكن فيه أكثر من صنف)
  CREATE TABLE IF NOT EXISTS courier_stock_lines (
    ref      TEXT NOT NULL,
    kind     TEXT NOT NULL,           -- deduct | restock
    item_id  INTEGER NOT NULL,
    qty      REAL NOT NULL,
    label    TEXT DEFAULT '',
    move_id  INTEGER,
    at       INTEGER NOT NULL,
    PRIMARY KEY (ref, kind, item_id)
  );

  -- أصناف بالطلب ما قدرنا نربطها بصنف مخزون — ما بنخصم بدالها إشي، بنسجّلها للمراجعة
  CREATE TABLE IF NOT EXISTS courier_stock_unmatched (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ref       TEXT NOT NULL,
    order_id  INTEGER,
    label     TEXT NOT NULL,
    qty       REAL,
    reason    TEXT DEFAULT '',
    resolved  INTEGER NOT NULL DEFAULT 0,
    at        INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS courier_unm_uq ON courier_stock_unmatched(ref, label);

  CREATE TABLE IF NOT EXISTS courier_sync_log (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id     INTEGER NOT NULL,
    started_at     INTEGER NOT NULL,
    finished_at    INTEGER,
    ok             INTEGER NOT NULL DEFAULT 0,
    fetched        INTEGER NOT NULL DEFAULT 0,
    new_parcels    INTEGER NOT NULL DEFAULT 0,
    matched        INTEGER NOT NULL DEFAULT 0,
    status_updates INTEGER NOT NULL DEFAULT 0,
    deducted       INTEGER NOT NULL DEFAULT 0,
    restocked      INTEGER NOT NULL DEFAULT 0,
    error          TEXT DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS courier_log_acc ON courier_sync_log(account_id, started_at);`);
} catch (e) { console.error("courier tables:", e && e.message); }
try { db.exec(`ALTER TABLE courier_accounts ADD COLUMN fail_streak INTEGER NOT NULL DEFAULT 0`); } catch {}

// ══════════ التشفير ══════════
let KEY = null;
function encKey() {
  if (KEY) return KEY;
  const secret = process.env.SESSION_SECRET;
  if (secret) KEY = crypto.scryptSync(String(secret), "courier-accounts-v1", 32);
  else {
    let hex = getSetting("courier_enc_key", "");
    if (!/^[0-9a-f]{64}$/.test(hex || "")) { hex = crypto.randomBytes(32).toString("hex"); setSetting("courier_enc_key", hex); }
    KEY = Buffer.from(hex, "hex");
  }
  return KEY;
}
export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", encKey(), iv);
  const ct = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}
export function decrypt(blob) {
  if (!blob) return "";
  const [v, iv, tag, ct] = String(blob).split(":");
  if (v !== "v1") throw new Error("صيغة تشفير غير معروفة");
  const d = crypto.createDecipheriv("aes-256-gcm", encKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

// ══════════ أدوات ══════════
/** 07XXXXXXXX — بيشيل +962 / 00962 / 962 والمسافات، وبيحوّل الأرقام العربية */
export function normPhone(p) {
  let s = String(p || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/\D/g, "");
  if (s.startsWith("00962")) s = s.slice(5);
  else if (s.startsWith("962")) s = s.slice(3);
  if (s.length === 9 && s.startsWith("7")) s = "0" + s;
  return s;
}

const PARCEL_RANK = { pending: 0, postponed: 1, stuck: 1, in_transit: 2, delivered: 3, returned: 4, cancelled: 4 };
const ORDER_RANK = { "ناقص": 0, "بحاجة متابعة": 0, "جديد": 1, "تم التواصل": 2, "تم الشحن": 3, "تم التسليم": 4, "ملغي": 5 };
const ORDER_STATUS_FOR = { in_transit: "تم الشحن", postponed: "تم الشحن", stuck: "تم الشحن", delivered: "تم التسليم", returned: "ملغي", cancelled: "ملغي" };
export const STATUS_LABELS = { pending: "قيد المراجعة/التجهيز", in_transit: "قيد التوصيل", delivered: "تم التوصيل", returned: "مرجع", cancelled: "ملغي", postponed: "مؤجل", stuck: "عوالق" };

const ADAPTERS = { generic };
async function adapterFor(name) {
  const n = String(name || "generic");
  if (ADAPTERS[n]) return ADAPTERS[n];
  if (!/^[a-z0-9_-]+$/.test(n)) throw new Error("اسم محوّل غير صالح");
  const m = await import(`./courier-adapters/${n}.js`);
  ADAPTERS[n] = m; return m;
}

const parseCfg = (s) => { try { const o = JSON.parse(s || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };

/** الحساب كما يُرسل للمتصفح — بدون كلمة السر */
function publicAccount(a) {
  return {
    id: a.id, page_id: a.page_id, page_name: a.page_name, adapter: a.adapter, base_url: a.base_url,
    username: a.username, password: a.password_enc ? "••• محفوظة" : "", password_set: !!a.password_enc,
    config: parseCfg(a.config), stock_item_id: a.stock_item_id, pieces_per_parcel: a.pieces_per_parcel,
    active: !!a.active, last_sync_at: a.last_sync_at, last_status: a.last_status, last_error: a.last_error
  };
}
function accountWithSecret(id) {
  const a = db.prepare("SELECT * FROM courier_accounts WHERE id=?").get(Number(id));
  if (!a) return null;
  let password = "";
  try { password = decrypt(a.password_enc); } catch { password = ""; }
  return { ...a, password, config: parseCfg(a.config) };
}

export function saveAccount(b) {
  const page_id = String(b.page_id || "").trim();
  if (!page_id) throw new Error("اختر الصفحة");
  const cfg = typeof b.config === "string" ? (b.config.trim() ? JSON.parse(b.config) : {}) : (b.config || {});
  const now = Date.now();
  const existing = b.id ? db.prepare("SELECT * FROM courier_accounts WHERE id=?").get(Number(b.id))
                        : db.prepare("SELECT * FROM courier_accounts WHERE page_id=?").get(page_id);
  const pwd = b.password && !/^•+/.test(String(b.password)) ? encrypt(String(b.password)) : (existing ? existing.password_enc : "");
  const vals = [page_id, String(b.page_name || "").slice(0, 120), String(b.adapter || "generic").slice(0, 40),
    String(b.base_url || "").trim().slice(0, 300), String(b.username || "").trim().slice(0, 120), pwd,
    JSON.stringify(cfg), b.stock_item_id ? Number(b.stock_item_id) : null,
    Number(b.pieces_per_parcel) > 0 ? Number(b.pieces_per_parcel) : 1, b.active === false || b.active === 0 ? 0 : 1];
  if (existing) {
    db.prepare(`UPDATE courier_accounts SET page_id=?,page_name=?,adapter=?,base_url=?,username=?,password_enc=?,
      config=?,stock_item_id=?,pieces_per_parcel=?,active=? WHERE id=?`).run(...vals, existing.id);
    return existing.id;
  }
  return Number(db.prepare(`INSERT INTO courier_accounts (page_id,page_name,adapter,base_url,username,password_enc,
    config,stock_item_id,pieces_per_parcel,active,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(...vals, now).lastInsertRowid);
}

// ══════════ المطابقة ══════════
function matchOrder(account, p) {
  const ph = normPhone(p.phone);
  if (ph.length < 9) return null;
  const tail = ph.slice(-9);
  const rows = db.prepare(`SELECT id, page_id, phone, total, created_at FROM orders
      WHERE phone LIKE ? AND id NOT IN (SELECT order_id FROM courier_parcels WHERE order_id IS NOT NULL AND ref<>?)`)
    .all("%" + tail, p.ref).filter(o => normPhone(o.phone) === ph);
  if (!rows.length) return null;
  const ts = Date.parse(p.updated_at) || Date.now();
  const score = (o) => (String(o.page_id) === String(account.page_id) ? 0 : 1e6)
    + Math.abs((Number(o.total) || 0) - (Number(p.cod_amount) || 0)) * 1000
    + Math.abs(ts - Number(o.created_at || 0)) / 3600000;
  rows.sort((a, b) => score(a) - score(b));
  return rows[0].id;
}

// ══════════ المخزون (مرة وحدة لكل طرد) ══════════
// الخصم بيصير حسب أصناف الطلب الحقيقية (orders.order_string مثل «شخل (2) + سوبر (1)»)
// مش صنف ثابت. الصنف اللي ما بنعرف نربطه بالمخزون بينسجّل «غير مطابق» وما بنخصم بداله.
const toLatin = s => String(s || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
/** تطبيع عربي للمقارنة: بلا تشكيل/تطويل، أ/إ/آ→ا، ة→ه، ى→ي */
export function normName(s) {
  return toLatin(s).toLowerCase().replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
/** «شخل (2) + سوبر (1)» → [{label:"شخل", qty:2}, {label:"سوبر", qty:1}] — بلا رقم = 1 */
export function parseOrderItems(str) {
  const out = [];
  for (const part of toLatin(str).split(/\s*(?:\+|،|,|\n|;| و(?=\s))\s*/)) {
    const p = part.trim(); if (!p) continue;
    const m = /\((\d+(?:\.\d+)?)[^)]*\)/.exec(p) || /(?:^|\s)[x×]\s*(\d+(?:\.\d+)?)\s*$/i.exec(p);
    const qty = m ? Number(m[1]) : 1;
    const label = p.replace(/\([^)]*\)/g, " ").replace(/(?:^|\s)[x×]\s*\d+(?:\.\d+)?\s*$/i, " ").replace(/\s+/g, " ").trim();
    if (label && qty > 0) out.push({ label, qty });
  }
  return out;
}
const STOP = new Set(["جبنه", "جبن", "حبه", "حبات", "كيلو", "كغ", "علبه", "عبوه", "قطعه", "نصيه", "تنكه", "كرتونه"]);
const words = s => normName(s).split(" ").filter(w => w.length > 1 && !STOP.has(w));
/** بيربط اسم منتج من الطلب بصنف مخزون واحد بس — لو في غموض (أكثر من صنف بنفس الدرجة) بيرجع null */
export function matchStockItem(label, items) {
  const n = normName(label); if (!n) return null;
  const exact = items.filter(i => normName(i.name) === n);
  if (exact.length === 1) return exact[0];
  const lw = words(label); if (!lw.length) return null;
  let best = [], bestScore = 0;
  for (const it of items) {
    const iw = words(it.name); if (!iw.length) continue;
    const hit = lw.filter(w => iw.includes(w)).length;
    if (!hit) continue;
    const score = hit / Math.max(lw.length, iw.length) + (lw.every(w => iw.includes(w)) ? 1 : 0);
    if (score > bestScore) { bestScore = score; best = [it]; } else if (score === bestScore) best.push(it);
  }
  return best.length === 1 ? best[0] : null;
}

function noteUnmatched(ref, order_id, label, qty, reason) {
  db.prepare(`INSERT INTO courier_stock_unmatched (ref,order_id,label,qty,reason,at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(ref,label) DO UPDATE SET order_id=excluded.order_id, qty=excluded.qty, reason=excluded.reason`)
    .run(ref, order_id ?? null, label, qty ?? null, reason, Date.now());
}

function applyStock(account, ref, kind) {
  if (db.prepare("SELECT 1 FROM courier_stock_applied WHERE ref=? AND kind=?").get(ref, kind)) return false;
  let lines;
  if (kind === "restock") {
    // بنرجع بس اللي انخصم فعلاً (طرد انخصم عند التوصيل ثم رجع/انلغى)
    const d = db.prepare("SELECT item_id, qty FROM courier_stock_applied WHERE ref=? AND kind='deduct'").get(ref);
    if (!d) return false;
    lines = db.prepare("SELECT item_id, qty, label FROM courier_stock_lines WHERE ref=? AND kind='deduct'").all(ref);
    if (!lines.length && d.item_id) lines = [{ item_id: d.item_id, qty: d.qty, label: "" }]; // خصم قديم قبل التعديل
  } else {
    const parcel = db.prepare("SELECT order_id FROM courier_parcels WHERE ref=?").get(ref);
    const order = parcel?.order_id ? db.prepare("SELECT id, order_string FROM orders WHERE id=?").get(parcel.order_id) : null;
    if (!order) { noteUnmatched(ref, null, "—", null, "الطرد مش مربوط بطلب — ما انخصم إشي"); return false; } // بنعيد المحاولة لما ينربط
    const parsed = parseOrderItems(order.order_string);
    if (!parsed.length) { noteUnmatched(ref, order.id, String(order.order_string || "—").slice(0, 120), null, "نص الطلب فاضي/مش مفهوم"); }
    const items = db.prepare("SELECT id, name FROM stock_items WHERE active=1").all();
    const agg = new Map();
    for (const p of parsed) {
      const it = matchStockItem(p.label, items);
      if (!it) { noteUnmatched(ref, order.id, p.label, p.qty, "ما في صنف مخزون مطابق (أو أكثر من صنف محتمل)"); continue; }
      const cur = agg.get(it.id) || { item_id: it.id, qty: 0, label: [] };
      cur.qty += p.qty; cur.label.push(p.label); agg.set(it.id, cur);
    }
    lines = [...agg.values()].map(l => ({ ...l, label: l.label.join(" + ") }));
    db.prepare("DELETE FROM courier_stock_unmatched WHERE ref=? AND label='—'").run(ref);
  }
  const now = Date.now();
  let total = 0;
  for (const l of lines) {
    let move_id = null;
    try {
      move_id = addMove({
        item_id: l.item_id, qty: kind === "deduct" ? -l.qty : l.qty, kind: kind === "deduct" ? "بيع" : "مرتجع",
        ref_type: kind === "deduct" ? "courier_dlv" : "courier_ret", ref_id: ref,
        note: (kind === "deduct" ? "تم التوصيل — طرد " : "طرد مرجع — ") + ref + (l.label ? " — " + l.label : "")
      });
    } catch (e) { if (!/UNIQUE|constraint/i.test(e.message)) throw e; }
    db.prepare("INSERT OR IGNORE INTO courier_stock_lines (ref,kind,item_id,qty,label,move_id,at) VALUES (?,?,?,?,?,?,?)")
      .run(ref, kind, l.item_id, l.qty, l.label || "", move_id, now);
    total += l.qty;
  }
  db.prepare("INSERT INTO courier_stock_applied (ref,kind,item_id,qty,move_id,at) VALUES (?,?,?,?,?,?)")
    .run(ref, kind, lines.length === 1 ? lines[0].item_id : 0, total, null, now);
  return lines.length > 0;
}

// ══════════ معالجة طرد واحد (مشتركة بين المزامنة والـ API) ══════════
// p = { ref, phone, cod_amount, status, status_raw, updated_at }  (status = حالتنا الموحّدة)
export function ingestParcel(account, p, c = {}) {
  const now = Date.now();
  const cur = db.prepare("SELECT * FROM courier_parcels WHERE ref=?").get(p.ref);
  let orderId = cur?.order_id || null;
  if (!orderId) { orderId = matchOrder(account, p); if (orderId) c.matched = (c.matched || 0) + 1; }
  let status = cur?.status || "";
  const st = p.status || null;
  if (st && (!status || PARCEL_RANK[st] > (PARCEL_RANK[status] ?? -1))) status = st;   // للأمام فقط
  if (!cur) {
    db.prepare(`INSERT INTO courier_parcels (account_id,ref,phone,cod_amount,status_raw,status,order_id,remote_updated,first_seen,last_seen)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(account.id, p.ref, normPhone(p.phone), p.cod_amount ?? null, p.status_raw || "", status, orderId, String(p.updated_at ?? ""), now, now);
    c.new_parcels = (c.new_parcels || 0) + 1;
  } else {
    db.prepare("UPDATE courier_parcels SET status_raw=?, status=?, order_id=?, cod_amount=COALESCE(?,cod_amount), remote_updated=?, last_seen=? WHERE id=?")
      .run(p.status_raw || cur.status_raw, status, orderId, p.cod_amount ?? null, String(p.updated_at ?? cur.remote_updated), now, cur.id);
  }
  if (orderId && ORDER_STATUS_FOR[status]) {
    const o = db.prepare("SELECT status FROM orders WHERE id=?").get(orderId);
    const want = ORDER_STATUS_FOR[status];
    if (o && o.status !== want && (ORDER_RANK[want] ?? 0) > (ORDER_RANK[o.status] ?? 0)) {
      db.prepare("UPDATE orders SET status=?, updated_at=? WHERE id=?").run(want, now, orderId);
      busEmit("order.status", { entity_id: String(orderId), data: { to: want, from: o.status }, source: "courier", key: "order.status|" + orderId + "|" + want });
      c.status_updates = (c.status_updates || 0) + 1;
    }
  }
  if (status === "delivered" && applyStock(account, p.ref, "deduct")) c.deducted = (c.deducted || 0) + 1;
  if ((status === "returned" || status === "cancelled") && applyStock(account, p.ref, "restock")) c.restocked = (c.restocked || 0) + 1;
  return { ref: p.ref, status, order_id: orderId };
}

// حساب تلقائي للربط عبر API الرسمي (بدون كلمة سر) — لكل صفحة حساب، وواحد عام للطرود المش مربوطة بصفحة
export function ensureApiAccount(pageId, pageName) {
  const pid = String(pageId || "logestechs-api");
  const ex = db.prepare("SELECT * FROM courier_accounts WHERE page_id=?").get(pid);
  if (ex) return ex;
  db.prepare(`INSERT INTO courier_accounts (page_id,page_name,adapter,base_url,username,password_enc,config,pieces_per_parcel,active,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(pid, String(pageName || "LogesTechs API"), "logestechs-api", "", "", "", "{}", 1, 1, Date.now());
  return db.prepare("SELECT * FROM courier_accounts WHERE page_id=?").get(pid);
}

// ══════════ المزامنة ══════════
const running = new Set();
export async function syncAccount(id) {
  const account = accountWithSecret(id);
  if (!account) throw new Error("الحساب غير موجود");
  if (running.has(account.id)) return { ok: false, error: "مزامنة شغّالة لهالحساب" };
  running.add(account.id);
  const started = Date.now();
  const logId = Number(db.prepare("INSERT INTO courier_sync_log (account_id, started_at) VALUES (?,?)").run(account.id, started).lastInsertRowid);
  const c = { fetched: 0, new_parcels: 0, matched: 0, status_updates: 0, deducted: 0, restocked: 0 };
  let error = "";
  try {
    const ad = await adapterFor(account.adapter);
    const session = await ad.login(account);
    const since = account.last_sync_at ? account.last_sync_at - 86400000 : null;
    const parcels = await ad.listParcels(session, { since });
    c.fetched = parcels.length;
    const unknown = new Set();
    db.transaction(() => {
      for (const p of parcels) {
        const st = ad.mapStatus(p.status_raw, account);
        if (!st) unknown.add(p.status_raw);
        ingestParcel(account, { ...p, status: st }, c);
      }
    })();
    if (unknown.size) error = "حالات غير معروفة (أضفها لـ status_map): " + [...unknown].slice(0, 10).join("، ");
  } catch (e) {
    error = String(e && e.message || e).slice(0, 500);
    c.failed = true;
  } finally { running.delete(account.id); }
  const ok = !c.failed;
  const fin = Date.now();
  db.prepare(`UPDATE courier_sync_log SET finished_at=?, ok=?, fetched=?, new_parcels=?, matched=?, status_updates=?, deducted=?, restocked=?, error=? WHERE id=?`)
    .run(fin, ok ? 1 : 0, c.fetched, c.new_parcels, c.matched, c.status_updates, c.deducted, c.restocked, error, logId);
  // 🛑 تسجيل الدخول للبوابة بيفشل دايماً (reCAPTCHA) — بعد 3 محاولات فاشلة متتالية
  //    منوقف المزامنة التلقائية لهالحساب عشان ما يعبّي السجل فشل. الربط الصح
  //    صار بالمفتاح (API) + زر الشحن، مش بتسجيل الدخول.
  const streak = ok ? 0 : (Number(account.fail_streak) || 0) + 1;
  const autoOff = !ok && streak >= 3;
  db.prepare("UPDATE courier_accounts SET last_sync_at=?, last_status=?, last_error=?, fail_streak=?, active=? WHERE id=?")
    .run(ok ? fin : account.last_sync_at, ok ? "ناجحة" : (autoOff ? "موقوفة تلقائياً (استعمل المفتاح + زر الشحن)" : "فشلت"),
      autoOff ? "تسجيل الدخول للبوابة ما بيزبط (حماية reCAPTCHA). الربط الصح بالمفتاح + زر 🚚 على الطلب." : error,
      streak, autoOff ? 0 : account.active, account.id);
  delete c.failed;
  return { ok, ...c, error, log_id: logId };
}

export async function syncAll() {
  const out = [];
  for (const a of db.prepare("SELECT id FROM courier_accounts WHERE active=1 AND base_url<>''").all())
    out.push({ id: a.id, ...(await syncAccount(a.id).catch(e => ({ ok: false, error: e.message }))) });
  return out;
}

if (!process.env.COURIER_SYNC_DISABLE) {
  const t = setInterval(() => { syncAll().catch(e => console.error("courier sync:", e && e.message)); }, 15 * 60 * 1000);
  if (t.unref) t.unref();
}

// ══════════ المسارات ══════════
export const router = Router();
router.use(express.json({ limit: "1mb" }));
const ok = (res, data) => res.json({ ok: true, ...data });
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const guard = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { bad(res, e && e.message ? e.message : "خطأ غير متوقّع"); }
};

router.get("/meta", guard((req, res) => {
  let pages = [], items = [];
  try { pages = db.prepare("SELECT page_id, MAX(page_name) page_name FROM orders WHERE page_id<>'' GROUP BY page_id").all(); } catch {}
  try { items = db.prepare("SELECT id, name FROM stock_items WHERE active=1 ORDER BY name").all(); } catch {}
  ok(res, { pages, items, default_config: generic.DEFAULT_CONFIG, status_map: generic.DEFAULT_STATUS_MAP, labels: STATUS_LABELS });
}));

router.get("/accounts", guard((req, res) =>
  ok(res, { accounts: db.prepare("SELECT * FROM courier_accounts ORDER BY id").all().map(publicAccount) })));

router.post("/accounts", guard((req, res) => {
  const id = saveAccount(req.body || {});
  ok(res, { account: publicAccount(db.prepare("SELECT * FROM courier_accounts WHERE id=?").get(id)) });
}));

router.delete("/accounts/:id", guard((req, res) => {
  db.prepare("DELETE FROM courier_accounts WHERE id=?").run(Number(req.params.id));
  ok(res, {});
}));

router.post("/test/:id", guard(async (req, res) => {
  const a = accountWithSecret(req.params.id);
  if (!a) return bad(res, "الحساب غير موجود", 404);
  try {
    const ad = await adapterFor(a.adapter);
    const s = await ad.login(a);
    let count = null;
    try { count = (await ad.listParcels(s, {})).length; } catch (e) { return ok(res, { login: true, list: false, error: e.message }); }
    ok(res, { login: true, list: true, parcels: count });
  } catch (e) { bad(res, e.message); }
}));

router.post("/sync/:id", guard(async (req, res) => {
  const r = await syncAccount(req.params.id);
  r.ok ? ok(res, r) : res.status(502).json(r);
}));

router.post("/sync-all", guard(async (req, res) => ok(res, { results: await syncAll() })));

router.get("/parcels", guard((req, res) => {
  const aid = Number(req.query.account_id) || null;
  const rows = db.prepare(`SELECT p.*, o.status AS order_status, o.total AS order_total FROM courier_parcels p
     LEFT JOIN orders o ON o.id=p.order_id ${aid ? "WHERE p.account_id=?" : ""} ORDER BY p.last_seen DESC LIMIT 500`)
    .all(...(aid ? [aid] : []));
  ok(res, { parcels: rows });
}));

router.get("/unmatched", guard((req, res) =>
  ok(res, { rows: db.prepare(`SELECT u.*, o.order_string FROM courier_stock_unmatched u LEFT JOIN orders o ON o.id=u.order_id
     WHERE u.resolved=0 ORDER BY u.id DESC LIMIT 300`).all() })));
router.post("/unmatched/:id/resolve", guard((req, res) => {
  db.prepare("UPDATE courier_stock_unmatched SET resolved=1 WHERE id=?").run(Number(req.params.id)); ok(res, {});
}));

router.get("/logs", guard((req, res) =>
  ok(res, { logs: db.prepare("SELECT * FROM courier_sync_log ORDER BY id DESC LIMIT 100").all() })));
