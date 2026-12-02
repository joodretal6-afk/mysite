// ═══════════════════════════════════════════════════════════
// أدوات مساعدة
// ═══════════════════════════════════════════════════════════

export function normalizeDigits(str) {
  return String(str)
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// 🔴 تحويل آمن للـ Base64 (النسخة القديمة كانت بتنهار مع الصوت الطويل)
export function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return Buffer.from(binary, "binary").toString("base64");
}

// 🕐 توقيت الأردن (UTC+3 ثابت) — مستقل عن منطقة توقيت الخادم.
// الخادم غالباً على UTC، فـ new Date().getHours() بيعطي ساعة غلط بـ3 ساعات.
export const JORDAN_OFFSET_MS = 3 * 3600 * 1000;
export function jordanNow(ts = Date.now()) {
  const d = new Date(Number(ts) + JORDAN_OFFSET_MS);
  return { hour: d.getUTCHours(), day: d.toISOString().slice(0, 10) };
}
/** بداية يوم "YYYY-MM-DD" بتوقيت الأردن كـ ms */
export function jordanDayStart(dayStr) {
  return Date.parse(dayStr + "T00:00:00+03:00");
}
