// ═══════════════════════════════════════════════════════════
// ⚡ محمّل وحدات الميزات (160 ميزة / 16 وحدة)
// تحميل دفاعي: أي وحدة فيها خطأ تُتخطّى بدون ما توقف المنصة.
// ═══════════════════════════════════════════════════════════
const SLUGS = [
  // ── الطبقة الأولى: التشغيل اليومي ──
  "ordersops", "crm", "reports", "finance", "marketing", "botquality", "team", "system",
  // ── الطبقة الثانية: القيادة والتوسع (إمبراطورية) ──
  "command", "leads", "pricing", "geo", "intel", "supply", "retention", "quality", "growth",
  // ── الطبقة الثالثة: عقل المبيعات (20 محرك) ──
  "chief",
  // ── الطبقة الرابعة: باني المشاريع الغذائية (30 خدمة) ──
  "venture",
  // ── الطبقة الخامسة: رادار السوق اليومي ──
  "radar",
  // ── الطبقة السادسة: مركز إعادة التواصل عبر واتساب ──
  "whatsapp",
  // ── الطبقة السابعة: المحاسبة والأحمال وكشوفات التوصيل ──
  "accounting",
  // ── الطبقة الثامنة: الجرد والمخزون ──
  "stock",
  // ── الطبقة التاسعة: التشغيل الكامل للتاجر (70 وظيفة) ──
  // كل وحدة مستقلة تماماً: جداولها ببادئتها، وصفحتها لحالها.
  // لو وحدة فيها خطأ بتُتخطّى بصمت وباقي المنصة بتضل شغّالة.
  "delivery", "courier", "purchases", "reconcile", "ads", "cash", "procure", "service", "ops", "alerts", "docs",
  // ── الطبقة العاشرة: فيديوهات المنتجات (يرسلها البوت عند السؤال) ──
  "videos",
  // ── أرقام الهواتف من محادثات الزبائن (لكل صفحة لحال) ──
  "phones",
  // ── EMPIRE INTELLIGENCE — الذكاء الاستراتيجي ──
  "empireai",
  // ── EMPIRE GLOBAL SEARCH — البحث الشامل ──
  "empiresearch",
  // ── مقر الشركة ثلاثي الأبعاد (محاكي الشركة، مربوط بالبيانات الحقيقية) ──
  "hq",
  // ── شبكة الترابط: ناقل الأحداث + ملف الزبون 360 + نبض الشركة + الربط التلقائي ──
  "events", "customer360", "pulse", "automations",
  "exec-plus", "meetings-plus", "sales-plus", "service-plus", "crm-plus", "finance-plus", "warehouse-plus", "shipping-plus", "procurement-plus", "ops-plus", "growth-plus", "hr-plus", "tech-plus", "bizdev-plus"
];

export async function loadFeatures() {
  const loaded = [];
  for (const slug of SLUGS) {
    try {
      const m = await import(`./${slug}.js`);
      if (m.router && m.slug) {
        loaded.push({ slug: m.slug, title: m.title || m.slug, icon: m.icon || "⚡", router: m.router });
        console.log(`⚡ وحدة ميزات مُحمّلة: ${m.icon || ""} ${m.title || m.slug}`);
      }
    } catch (e) {
      console.error(`⚠️ تعذّر تحميل وحدة ${slug} (تُتخطى بدون تعطيل المنصة):`, e && e.message);
    }
  }
  // تشغيل ردود الفعل التلقائية بين الأقسام مرة وحدة (AUTOMATIONS=0 للتعطيل)
  try { (await import("./automations.js")).start(); } catch (e) { console.error("automations:", e && e.message); }
  try { const m = await import("./exec-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("exec-plus:", e && e.message); }
  try { const m = await import("./meetings-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("meetings-plus:", e && e.message); }
  try { const m = await import("./sales-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("sales-plus:", e && e.message); }
  try { const m = await import("./service-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("service-plus:", e && e.message); }
  try { const m = await import("./crm-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("crm-plus:", e && e.message); }
  try { const m = await import("./finance-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("finance-plus:", e && e.message); }
  try { const m = await import("./warehouse-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("warehouse-plus:", e && e.message); }
  try { const m = await import("./shipping-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("shipping-plus:", e && e.message); }
  try { const m = await import("./procurement-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("procurement-plus:", e && e.message); }
  try { const m = await import("./ops-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("ops-plus:", e && e.message); }
  try { const m = await import("./growth-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("growth-plus:", e && e.message); }
  try { const m = await import("./hr-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("hr-plus:", e && e.message); }
  try { const m = await import("./tech-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("tech-plus:", e && e.message); }
  try { const m = await import("./bizdev-plus.js"); if (typeof m.start === "function") m.start(); } catch (e) { console.error("bizdev-plus:", e && e.message); }
  return loaded;
}
