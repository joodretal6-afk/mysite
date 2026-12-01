// ═══════════════════════════════════════════════════════════
// 🗺️ خريطة API الإدارة (لكل موظفين المقر — admin_api ببطاقة تأكيد)
//
// بتنبني بالإقلاع من راوترات Express نفسها (adminRouter + كل وحدة ميزات
// مركّبة على /admin/f-api/<slug>) — فأي مسار جديد بينضاف تلقائياً.
// فيها كمان: قائمة المناطق المحظورة، ومطابقة المسارات (:params)،
// ومساعد قراءة داخلي (GET) بسرّ عشوائي لكل عملية ومن 127.0.0.1 فقط.
// ═══════════════════════════════════════════════════════════
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let SOURCES = null;   // { adminRouter, features: [{slug, router, title}] }
let CATALOG = null;

export function setRouteSources(adminRouter, features) { SOURCES = { adminRouter, features: features || [] }; CATALOG = null; }

// ── المناطق المحظورة: دخول/جلسات، مستخدمين/كلمات سر، مفاتيح/توكنات، نسخ/استيراد/مسح، والمقر نفسه ──
export const BLOCKED = [
  { re: /\/(login|logout)\b/i, why: "تسجيل الدخول والخروج" },
  { re: /session/i, why: "الجلسات" },
  { re: /password|passwd|credential/i, why: "كلمات السر وبيانات الدخول" },
  { re: /^\/admin\/api\/(team|users?)(\/|$)/i, why: "حسابات المستخدمين وصلاحياتهم" },
  { re: /\/users?(\/|$)/i, why: "حسابات المستخدمين" },
  { re: /token|secret|api[-_]?key|ai_key|openai/i, why: "المفاتيح والتوكنات" },
  { re: /^\/admin\/api\/ai(\/|$)/i, why: "إعدادات ربط الذكاء (مفاتيح)" },
  { re: /^\/admin\/api\/capture(\/|$)/i, why: "إعدادات الالتقاط الحساسة" },
  { re: /^\/admin\/f-api\/whatsapp\/accounts/i, why: "حسابات واتساب (توكنات)" },
  { re: /^\/admin\/f-api\/whatsapp\/campaign\/[^/]+\/start/i, why: "إطلاق حملة رسائل جماعية" },
  { re: /backup|restore|import|wipe|purge|reset|drop/i, why: "النسخ الاحتياطي/الاستيراد/مسح القاعدة" },
  { re: /^\/admin\/f-api\/system\/(import|backup|sessions)/i, why: "عمليات النظام الحساسة" },
  { re: /^\/admin\/f-api\/hq(\/|$)/i, why: "المقر نفسه (بما فيه realtime)" }
];
export function blockedReason(p) {
  const s = String(p || "").split("?")[0];
  const b = BLOCKED.find(x => x.re.test(s));
  return b ? b.why : null;
}

// ── وصف عربي مختصر: من تعليق فوق المسار بالكود، وإلا من المسار نفسه ──
const srcCache = new Map();
function srcLines(file) {
  if (!srcCache.has(file)) { let t = ""; try { t = fs.readFileSync(path.join(SRC_DIR, file), "utf8"); } catch {} srcCache.set(file, t.split("\n")); }
  return srcCache.get(file);
}
const VERB = { GET: "عرض", POST: "إضافة/تعديل", PUT: "تعديل", PATCH: "تعديل", DELETE: "حذف" };
function describe(file, objName, method, sub, full) {
  const lines = srcLines(file);
  const needle = `${objName}.${method.toLowerCase()}("${sub}"`;
  const i = lines.findIndex(l => l.includes(needle));
  if (i >= 0) {
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const l = lines[k].trim();
      if (!l.startsWith("//")) { if (l && !l.startsWith("}") && !l.startsWith(")")) break; continue; }
      const c = l.replace(/^\/\/+\s*/, "").replace(/[═─]+/g, "").replace(/^API:\s*/i, "").trim();
      if (c && /[\u0600-\u06FF]/.test(c)) return c.slice(0, 70);
    }
  }
  const segs = full.replace(/^\/admin\/(f-)?api\//, "").split("/").filter(s => s && !s.startsWith(":"));
  return `${VERB[method] || method} ${segs.join(" ")}`.trim();
}

function routesOf(router, prefix, file, objName) {
  const out = [];
  for (const layer of router?.stack || []) {
    const r = layer.route;
    if (!r || typeof r.path !== "string") continue;
    for (const m of Object.keys(r.methods || {})) {
      if (m === "_all") continue;
      const method = m.toUpperCase();
      const full = (prefix + (r.path === "/" ? "" : r.path));
      out.push({ method, path: full, desc: describe(file, objName, method, r.path, full) });
    }
  }
  return out;
}

export function buildCatalog() {
  if (!SOURCES) return [];
  const list = routesOf(SOURCES.adminRouter, "/admin", "admin/routes.js", "adminRouter")
    .filter(r => r.path.startsWith("/admin/api/"));
  for (const f of SOURCES.features) {
    for (const r of routesOf(f.router, "/admin/f-api/" + f.slug, `features/${f.slug}.js`, "router"))
      list.push({ ...r, module: f.slug, desc: r.desc });
  }
  const seen = new Set();
  return list.filter(r => { const k = r.method + " " + r.path; if (seen.has(k)) return false; seen.add(k); return true; })
    .map(r => ({ ...r, blocked: blockedReason(r.path) }));
}
export function getCatalog() { if (!CATALOG && SOURCES) CATALOG = buildCatalog(); return CATALOG || []; }
export function _setCatalogForTest(c) { CATALOG = c; }

// مطابقة مسار فعلي مع مسار الكتالوج (يدعم :params)
const rx = (p) => new RegExp("^" + p.split("/").map(s => s.startsWith(":") ? "[^/]+" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/") + "/?$");
// مسار آمن: بلا .. أو // أو ترميز % أو \ أو فراغات، ولازم يضل نفسه بعد التطبيع
export function safePath(p) {
  const clean = String(p || "").split("?")[0];
  if (/\.\.|\/\/|%|[\s#\\]/.test(clean)) return null;
  try { if (new URL(clean, "http://x").pathname !== clean) return null; } catch { return null; }
  return clean;
}
export function matchRoute(method, p) {
  const clean = safePath(p); if (!clean) return null;
  const M = String(method || "").toUpperCase();
  return getCatalog().find(r => r.method === M && rx(r.path).test(clean)) || null;
}

// كتالوج مضغوط للبرومبت: مسارات الكتابة المسموحة، مجمّعة، بحد أقصى للحجم
export function writableCatalogText(maxChars = 5000) {
  const groups = new Map();
  for (const r of getCatalog()) {
    if (r.method === "GET" || r.blocked) continue;
    const g = r.module || r.path.split("/")[3] || "api";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(`${r.method} ${r.path} — ${r.desc}`);
  }
  let out = "";
  for (const [g, items] of groups) {
    const block = `[${g}]\n${items.join("\n")}\n`;
    if (out.length + block.length > maxChars) { out += "…(باقي المسارات محذوفة للاختصار)\n"; break; }
    out += block;
  }
  return out.trim();
}

// ═══ مساعد القراءة الداخلي ═══
export const INTERNAL_HEADER = "x-hq-internal";
const INTERNAL_SECRET = crypto.randomBytes(32).toString("hex");
const isLoopback = (a) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(String(a || ""));
// requireAuth بيستعملها: السرّ لازم يطابق + الطلب من الجهاز نفسه + GET فقط
export function internalAuthOk(req) {
  const h = req?.headers?.[INTERNAL_HEADER];
  if (!h || typeof h !== "string" || h.length !== INTERNAL_SECRET.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(INTERNAL_SECRET))) return false;
  if (!isLoopback(req.socket?.remoteAddress || req.connection?.remoteAddress)) return false;
  return String(req.method || "").toUpperCase() === "GET";
}

export async function internalGet(p, { port = Number(process.env.PORT || 3000) } = {}) {
  const raw = String(p || ""), clean = raw; if (!safePath(raw)) return { ok: false, error: "مسار غير آمن" };
  if (!/^\/admin\/(api|f-api)\//.test(clean)) return { ok: false, error: "المسار لازم يبدأ بـ /admin/api/ أو /admin/f-api/" };
  const why = blockedReason(clean); if (why) return { ok: false, error: `ممنوع: ${why}` };
  if (!matchRoute("GET", clean)) return { ok: false, error: "مسار قراءة غير معروف" };
  try {
    const r = await fetch(`http://127.0.0.1:${port}${clean}`, { headers: { [INTERNAL_HEADER]: INTERNAL_SECRET, accept: "application/json" }, signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text: text.slice(0, 6000) };
  } catch (e) { return { ok: false, error: e && e.message }; }
}
