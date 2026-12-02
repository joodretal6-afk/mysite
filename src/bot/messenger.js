// ═══════════════════════════════════════════════════════════
// إرسال الرسائل (فيسبوك ماسنجر + تيليجرام + تحميل الصوت)
// ═══════════════════════════════════════════════════════════
import { CONFIG } from "../config.js";
import { bufferToBase64 } from "./utils.js";

export async function graphSend(pageToken, payload) {
  if (!pageToken) return false;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(
        `https://graph.facebook.com/${CONFIG.GRAPH_VERSION}/me/messages?access_token=${pageToken}`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) }
      );
      if (res.ok) return true;
      const err = await res.text();
      console.error(`Graph error (attempt ${attempt}):`, res.status, err);
      if (res.status < 500 || attempt >= 2) return false;
    } catch (e) {
      console.error(`Graph fetch failed (attempt ${attempt}):`, e && e.message);
      if (attempt >= 2) return false;
    }
  }
  return false;
}

// ═══════════════════════════════════════════════════════════
// 🔒 قفل صارم: ممنوع إرسال أي رسالة للزبون إلا داخل "نافذة رد" مفتوحة
// (رد مباشر على رسالة واردة، أو رد يدوي من موظف). أي إرسال استباقي/مجدول
// يُرفض تلقائياً — ضمان قاطع بعدم مراسلة أو تذكير الزبون من تلقاء النظام.
// ═══════════════════════════════════════════════════════════
let _replyDepth = 0;
export function openReplyWindow() { _replyDepth++; }
export function closeReplyWindow() { _replyDepth = Math.max(0, _replyDepth - 1); }
export function replyWindowOpen() { return _replyDepth > 0; }

export async function sendText(pageToken, senderId, text) {
  // 🔴 حارس ترتيب المعاملات: (pageToken, senderId, text).
  // عكسها سابقاً مرّر كائن مكان النص، فرمت .trim() خطأً وانهار المعالج
  // كاملاً — والزبون ما وصله ولا رد. الصمت أسوأ من رسالة خطأ، فمنكشف
  // الغلط بصوت عالي بدل ما ينهار كل شي بهدوء.
  if (typeof text !== "string") {
    console.error(`🔴 sendText: النص لازم يكون سلسلة، وصل ${typeof text}. ` +
                  `الترتيب الصحيح: sendText(pageToken, senderId, text)`);
    return;
  }
  if (typeof pageToken !== "string" || !pageToken) {
    console.error("🔴 sendText: توكن الصفحة ناقص أو مش سلسلة — تأكد من ترتيب المعاملات");
    return;
  }
  if (!text.trim()) return;
  if (_replyDepth <= 0) {
    console.warn("🛑 إرسال استباقي مرفوض (خارج نافذة الرد) — لم تُرسل أي رسالة للزبون.");
    return;   // 🔒 لا إرسال إطلاقاً خارج نافذة الرد
  }
  await graphSend(pageToken, {
    recipient: { id: senderId },
    messaging_type: "RESPONSE",   // رد داخل نافذة 24 ساعة فقط
    message: { text: text.slice(0, 1900) }
  });
}

export async function sendTyping(pageToken, senderId) {
  await graphSend(pageToken, { recipient: { id: senderId }, sender_action: "typing_on" });
}

// إرسال مرفق (فيديو/صورة) للزبون برابط عام. نفس حارس نافذة الرد:
// ممنوع أي إرسال خارج الرد على رسالة واردة. الرابط لازم يكون https
// عام حتى يقدر فيسبوك يجيب الملف.
export async function sendAttachment(pageToken, senderId, url, type = "video") {
  if (typeof pageToken !== "string" || !pageToken) {
    console.error("🔴 sendAttachment: توكن الصفحة ناقص");
    return false;
  }
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    console.error("🔴 sendAttachment: الرابط لازم يكون http(s) مطلق:", url);
    return false;
  }
  if (_replyDepth <= 0) {
    console.warn("🛑 إرسال مرفق استباقي مرفوض (خارج نافذة الرد).");
    return false;
  }
  await graphSend(pageToken, {
    recipient: { id: senderId },
    messaging_type: "RESPONSE",
    message: { attachment: { type, payload: { url, is_reusable: true } } }
  });
  return true;
}

// إرسال إشعار تيليجرام
export async function notifyTelegram(message) {
  if (!CONFIG.TELEGRAM_BOT_TOKEN || CONFIG.TELEGRAM_BOT_TOKEN.includes("YOUR")) return;
  try {
    const url = `https://api.telegram.org/bot${CONFIG.TELEGRAM_BOT_TOKEN}/sendMessage`;
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: CONFIG.TELEGRAM_CHAT_ID, text: message }),
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) {
    console.error("Telegram failed:", e && e.message);
  }
}

// تحميل وتحويل الصوت
export async function fetchAudioAsBase64(audioUrl) {
  try {
    const response = await fetch(audioUrl, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) return null;
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > 15 * 1024 * 1024) return null;
    const mimeType = (response.headers.get("content-type") || "audio/mp4").split(";")[0];
    return { inlineData: { data: bufferToBase64(arrayBuffer), mimeType } };
  } catch (e) {
    console.error("Audio fetch failed:", e && e.message);
    return null;
  }
}
