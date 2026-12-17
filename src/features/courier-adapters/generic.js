// ═══════════════════════════════════════════════════════════
// 🔌 محوّل عام لشركات التوصيل — مبني على الإعدادات (بدون كود)
//
// واجهة أي محوّل (courier-adapters/<name>.js):
//   login(account)                 → session { token?, cookie?, ... }
//   listParcels(session, {since})  → [{ ref, phone, cod_amount, status_raw, updated_at }]
//   mapStatus(raw, account)        → delivered|returned|cancelled|in_transit|pending|postponed|stuck|null
//
// account.config (JSON محفوظ لكل حساب، قابل للتعديل من الصفحة):
//   login_path, login_format ("json"|"form"), user_field, pass_field,
//   token_field (مسار نقطي مثل data.token), auth_header, auth_prefix,
//   list_path (ممكن فيه {since}), list_method, items_path (مثل data.items),
//   fields: { ref, phone, cod_amount, status_raw, updated_at } (مسارات نقطية),
//   status_map: { "<نص الحالة>": "delivered", ... } — بيكمّل الخريطة الافتراضية
// 🔴 كلمة السر ما بتنطبع ولا بتنرجع بأي رسالة خطأ.
// ═══════════════════════════════════════════════════════════

export const name = "generic";

export const DEFAULT_STATUS_MAP = {
  "تم التوصيل": "delivered", "تم التسليم": "delivered", "delivered": "delivered", "الطرود المغلقة": "delivered",
  "طرود مرجعة": "returned", "مرجع": "returned", "مرتجع": "returned", "returned": "returned",
  "طرود ملغاة": "cancelled", "ملغي": "cancelled", "ملغاة": "cancelled", "cancelled": "cancelled", "canceled": "cancelled",
  "قيد التوصيل": "in_transit", "in_transit": "in_transit", "out_for_delivery": "in_transit",
  "قيد المراجعة": "pending", "قيد التجهيز": "pending", "pending": "pending", "new": "pending",
  "مؤجل": "postponed", "postponed": "postponed",
  "عوالق": "stuck", "عالق": "stuck", "stuck": "stuck"
};

export const DEFAULT_CONFIG = {
  login_path: "", login_format: "json", user_field: "username", pass_field: "password",
  token_field: "", auth_header: "Authorization", auth_prefix: "Bearer ",
  list_path: "/api/parcels", list_method: "GET", items_path: "",
  fields: { ref: "ref", phone: "phone", cod_amount: "cod_amount", status_raw: "status", updated_at: "updated_at" },
  status_map: {}
};

const TIMEOUT_MS = 15000;

export function getPath(obj, path) {
  if (!path) return obj;
  return String(path).split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function cfgOf(account) {
  const own = account.config || {};
  return { ...DEFAULT_CONFIG, ...own, fields: { ...DEFAULT_CONFIG.fields, ...(own.fields || {}) } };
}

const joinUrl = (base, p) => String(base || "").replace(/\/+$/, "") + "/" + String(p || "").replace(/^\/+/, "");

async function tfetch(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try { return await fetch(url, { ...opts, signal: ctl.signal, redirect: "manual" }); }
  catch (e) { throw new Error(e.name === "AbortError" ? "انتهت مهلة الاتصال" : "تعذّر الاتصال: " + (e.cause?.code || e.message)); }
  finally { clearTimeout(t); }
}

function cookiesOf(res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  return list.map(c => String(c).split(";")[0]).filter(Boolean).join("; ");
}

const TOKEN_GUESSES = ["token", "access_token", "data.token", "data.access_token", "jwt", "result.token"];

export async function login(account) {
  if (!account.base_url) throw new Error("رابط الموقع مش محدد");
  const c = cfgOf(account);
  const paths = c.login_path ? [c.login_path] : ["/api/login", "/login", "/api/auth/login"];
  const formats = c.login_path ? [c.login_format] : ["json", "form"];
  let lastErr = "فشل تسجيل الدخول";
  for (const p of paths) for (const f of formats) {
    const creds = { [c.user_field]: account.username, [c.pass_field]: account.password };
    const res = await tfetch(joinUrl(account.base_url, p), {
      method: "POST",
      headers: { Accept: "application/json",
        "Content-Type": f === "json" ? "application/json" : "application/x-www-form-urlencoded" },
      body: f === "json" ? JSON.stringify(creds) : new URLSearchParams(creds).toString()
    });
    if (res.status === 401 || res.status === 403) { lastErr = `بيانات الدخول مرفوضة (HTTP ${res.status})`; continue; }
    if (res.status === 404 || res.status === 405) { lastErr = `مسار الدخول غير موجود (${p})`; continue; }
    if (res.status >= 400) { lastErr = `خطأ من الموقع HTTP ${res.status}`; continue; }
    const cookie = cookiesOf(res);
    let body = null; try { body = await res.json(); } catch {}
    if (body && (body.ok === false || body.success === false)) { lastErr = "بيانات الدخول مرفوضة"; continue; }
    let token = null;
    if (body) for (const tp of c.token_field ? [c.token_field] : TOKEN_GUESSES) {
      const v = getPath(body, tp); if (typeof v === "string" && v) { token = v; break; }
    }
    if (token || cookie) return { token, cookie, cfg: c, base_url: account.base_url };
    lastErr = "الدخول ما رجّع توكن ولا كوكي — اضبط token_field";
  }
  throw new Error(lastErr);
}

export async function listParcels(session, { since } = {}) {
  const c = session.cfg;
  const sinceIso = since ? new Date(Number(since)).toISOString() : "";
  const url = joinUrl(session.base_url, String(c.list_path).replace("{since}", encodeURIComponent(sinceIso)));
  const headers = { Accept: "application/json" };
  if (session.token) headers[c.auth_header || "Authorization"] = (c.auth_prefix ?? "Bearer ") + session.token;
  if (session.cookie) headers.Cookie = session.cookie;
  const res = await tfetch(url, { method: c.list_method || "GET", headers });
  if (res.status >= 400) throw new Error(`جلب الطرود فشل HTTP ${res.status}`);
  let body; try { body = await res.json(); } catch { throw new Error("رد الطرود مش JSON — اضبط list_path"); }
  let items = c.items_path ? getPath(body, c.items_path) : body;
  if (!Array.isArray(items)) items = ["data", "items", "parcels", "results", "data.items"].map(p => getPath(body, p)).find(Array.isArray);
  if (!Array.isArray(items)) throw new Error("ما لقينا قائمة الطرود بالرد — اضبط items_path");
  const F = c.fields;
  return items.map(it => ({
    ref: String(getPath(it, F.ref) ?? "").trim(),
    phone: String(getPath(it, F.phone) ?? ""),
    cod_amount: Number.isFinite(Number(getPath(it, F.cod_amount))) ? Number(getPath(it, F.cod_amount)) : null,
    status_raw: String(getPath(it, F.status_raw) ?? "").trim(),
    updated_at: getPath(it, F.updated_at) ?? null
  })).filter(p => p.ref);
}

export function mapStatus(raw, account) {
  const extra = (account && account.config && account.config.status_map) || {};
  const k = String(raw || "").trim();
  return extra[k] || DEFAULT_STATUS_MAP[k] || DEFAULT_STATUS_MAP[k.toLowerCase()] || null;
}
