// يولّد وثيقة خريطة التحويل: الصفحة القديمة ← القسم ← الموظف ← التجربة الجديدة
// التشغيل: node scripts/hq-feature-map.js  (بيكتب docs/HQ-FEATURE-MAP.md)
import fs from "node:fs";
import { DEPARTMENTS, ACTIONS, SPECIAL_PAGES } from "../src/features/hq-registry.js";

const rows = [];
for (const d of DEPARTMENTS) for (const e of d.employees) for (const p of e.pages)
  rows.push(`| \`${p.path}\` — ${p.title} | ${d.name} | ${e.name} (${e.role}) | كمبيوتر ${e.name} يفتح الصفحة الحقيقية + محادثة${(e.actions || []).length ? " + عمليات: " + e.actions.map(a => ACTIONS[a].title).join("، ") : ""} |`);

const mods = [];
for (const d of DEPARTMENTS) for (const e of d.employees) for (const m of e.modules || [])
  mods.push(`| \`${m}\` | ${d.name} | ${e.name} | \`/admin/f/${m}\` + جداول \`${m}_*\` بمحادثة ${e.name} |`);

const md = `# خريطة تحويل النظام إلى مقر الشركة 3D

> مولّدة تلقائياً من \`src/features/hq-registry.js\` — لا تعدّلها يدوياً. شغّل \`node scripts/hq-feature-map.js\`.
> اختبار \`scripts/smoke-hq.js\` بيفشل لو أي صفحة إدارة أو وحدة ميزات ما إلها مكان هون.

الدخول: \`/admin/hq\` (أو \`/admin/f/hq\`). النظام التقليدي يبقى متاحاً بالكامل كبديل (\`/admin\`).

## الأقسام (${DEPARTMENTS.length}) والموظفين (${DEPARTMENTS.reduce((a, d) => a + d.employees.length, 0)})

${DEPARTMENTS.map(d => `- **${d.name}**: ${d.employees.map(e => `${e.name} — ${e.role}`).join("؛ ")}`).join("\n")}

## الصفحة / الوظيفة القديمة ← القسم ← الموظف ← التجربة الجديدة

| الصفحة القديمة | القسم الجديد | الموظف | التجربة الجديدة |
|---|---|---|---|
${rows.join("\n")}

## وحدات الميزات ← الموظف المسؤول

| الوحدة | القسم | الموظف | الربط |
|---|---|---|---|
${mods.join("\n")}

## صفحات خاصة

${Object.entries(SPECIAL_PAGES).map(([p, t]) => `- \`${p}\`: ${t}`).join("\n")}

## العمليات المنفّذة من داخل المقر

كل عملية: الموظف (أو نموذج العملية) يجهّز بطاقة ← تحقّق بالسيرفر (الصلاحية، السجل موجود، القيم مسموحة) ←
المدير يضغط «تأكيد» ← المتصفح ينادي **نفس الـ API الأصلي** بجلسة المدير (نفس منطق العمل والصلاحيات) ←
تظهر النتيجة الفعلية من النظام فقط.

${Object.entries(ACTIONS).map(([k, a]) => `- \`${k}\` — ${a.title}: \`${a.method} ${a.path}\`${a.sensitive ? " (تأكيد مزدوج)" : ""}`).join("\n")}

باقي العمليات (≈600 عملية بالوحدات) تتم من كمبيوتر الموظف المختص، اللي بيفتح صفحة النظام الحقيقية نفسها.
`;
fs.mkdirSync("docs", { recursive: true });
fs.writeFileSync("docs/HQ-FEATURE-MAP.md", md);
console.log(`✅ docs/HQ-FEATURE-MAP.md — ${rows.length} صفحة، ${mods.length} وحدة`);
