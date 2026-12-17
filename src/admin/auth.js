// ═══════════════════════════════════════════════════════════
// مصادقة لوحة التحكم (كوكيز موقّعة HMAC)
// ═══════════════════════════════════════════════════════════
import crypto from "node:crypto";
import { WEB } from "../config.js";
import { getUser } from "../db/database.js";
import { internalAuthOk } from "../features/hq-routes.js";

const COOKIE_NAME = "ajban_sid";

function sign(data) {
  return crypto.createHmac("sha256", WEB.SESSION_SECRET).update(data).digest("base64url");
}

// إنشاء توكن الجلسة
export function issueToken(username) {
  const payload = Buffer.from(JSON.stringify({
    u: username,
    exp: Date.now() + WEB.ADMIN_SESSION_TTL_MS
  })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

// التحقق من التوكن
export function verifyToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  const expected = sign(payload);
  // مقارنة آمنة ضد هجمات التوقيت
  if (sig.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

// إعداد الكوكي
export function setAuthCookie(res, username) {
  const token = issueToken(username);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: WEB.ADMIN_SESSION_TTL_MS,
    secure: process.env.COOKIE_INSECURE !== "true"   // آمن على HTTPS افتراضياً؛ للتطوير المحلي COOKIE_INSECURE=true
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME);
}

// ميدلوير الحماية
export function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  const session = verifyToken(token);
  // 🔐 قراءة داخلية للسكرتيرة: GET فقط، من 127.0.0.1 فقط، وبسرّ عشوائي لكل عملية
  if (!session && internalAuthOk(req)) { req.user = "hq-internal"; return next(); }
  if (!session) {
    // طلبات الـ API ترجع 401 (وليس تحويلاً) حتى تتعامل معها الواجهة بشكل صحيح.
    // ملاحظة: وحدات الميزات مركّبة على /admin/f-api/<slug> فيكون req.path هو المسار الداخلي فقط،
    // لذلك نفحص العنوان الكامل أيضاً — وإلا رجع 302 وحاولت الصفحة قراءة HTML كأنه JSON.
    const url = String(req.originalUrl || "");
    const wantsJson = String(req.headers.accept || "").includes("application/json");
    if (req.path.startsWith("/api/") || req.path.includes("export") || url.includes("/f-api/") || wantsJson) {
      return res.status(401).json({ error: "غير مصرّح" });
    }
    return res.redirect("/admin/login");
  }
  req.user = session.u;
  next();
}

// ═══════════════════════════════════════════════════════════
// 👑 حارس الأدوار
//
// جدول users فيه عمود role من زمان، بس ما كان في شي بيفحصه —
// فأي موظف بيقدر يوصل لإدارة الفريق والتوكنات والأسعار والنسخ
// الاحتياطية. الدور موجود بالبيانات ومهمل بالتنفيذ.
//
// الحسابات القائمة محمية: role افتراضياً 'admin'، فما بينقفل
// عليها شي بهاد التغيير — بس الحسابات الجديدة (staff) بتنحصر.
// ═══════════════════════════════════════════════════════════
export function requireAdmin(req, res, next) {
  try {
    // مالك الحساب (ADMIN_USER من البيئة) دايماً مالك، حتى لو انعدّل دوره بالغلط
    if (process.env.ADMIN_USER && req.user === process.env.ADMIN_USER) return next();
    const u = getUser(req.user);
    // ما لقينا المستخدم = جلسة لحساب انحذف ⇒ نرفض
    if (!u) return res.status(401).json({ error: "الحساب مش موجود — سجّل دخول من جديد" });
    if ((u.role || "admin") !== "admin") {
      return res.status(403).json({ error: "هاي العملية لمالك الحساب فقط — ما عندك صلاحية" });
    }
    next();
  } catch (e) {
    console.error("requireAdmin:", e && e.message);
    // عند فشل الفحص منمنع — الصلاحية ما بتنعطى بالشك
    res.status(500).json({ error: "تعذّر التحقق من الصلاحية" });
  }
}

// ═══════════════════════════════════════════════════════════
// 💰 العمليات المالية/الهدّامة بوحدات الميزات — للمالك فقط
// وحدات الميزات مركّبة على /admin/f-api/<slug>؛ هاي القائمة بتحدد
// (طريقة + مسار داخلي) اللي لازم تمر على requireAdmin.
// ═══════════════════════════════════════════════════════════
const OWNER_ONLY_FEATURE_RULES = {
  automations:[["POST", /^\/digest/]],
  cash:       [["DELETE", /^\//]],                       // حسابات، حركات، تحويلات، ذمم، تسويات، ديون، شيكات، متكرر
  procure:    [["DELETE", /^\//]],                       // موردين، أسعار، طلبيات شراء، فواتير، دفعات
  finance:    [["DELETE", /^\/(expenses|goals)\//]],     // مصاريف وأهداف مالية
  accounting: [["DELETE", /^\//]],                       // تسعير، شحنات، كشوفات
  courier:    [["DELETE", /^\/accounts\//]],             // حسابات شركات التوصيل
  delivery:   [["DELETE", /^\/(waybills|couriers|rates)\//]],
  stock:      [["DELETE", /^\/(moves|items)\//]],        // سجلات المشتريات/حركات المخزون
  whatsapp:   [["DELETE", /^\/accounts\//]],
  system:     [["POST", /^\/(import|sessions\/clean)\/?$/]]
};
export function isOwnerOnlyFeatureOp(slug, method, subPath) {
  const rules = OWNER_ONLY_FEATURE_RULES[slug];
  if (!rules) return false;
  const m = String(method || "").toUpperCase();
  return rules.some(([rm, re]) => rm === m && re.test(String(subPath || "/")));
}
export function featureOwnerGuard(slug) {
  return (req, res, next) => isOwnerOnlyFeatureOp(slug, req.method, req.path) ? requireAdmin(req, res, next) : next();
}

export { COOKIE_NAME };
