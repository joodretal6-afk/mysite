// ═══════════════════════════════════════════════════════════
// موزّع الذكاء: يختار بين Gemini و OpenAI (ChatGPT)
// - AI_PROVIDER="gemini" أو "openai"، أو فاضي (يختار تلقائياً حسب المفتاح)
// - OpenAI يدعم الصوت عبر تحويله لنص بـ Whisper
// ═══════════════════════════════════════════════════════════
import { CONFIG } from "../config.js";
import { COMMON_KNOWLEDGE, SALES_PERSONA, SALES_BEHAVIOR } from "./brain.js";
import { ADDRESS_EXPERT } from "./addressExpert.js";
import { buildNextTask, askGemini } from "./gemini.js";

// 🔴 كان هون ثابت مثبّت على بوابة وحدة، فلمّا تغيّر المزوّد من
//    صفحة /admin/ai كان **البوت يضل ينادي البوابة القديمة**
//    والمفتاح الجديد بيروح على عنوان غلط. صار بينقرأ لحظياً
//    من نفس مصدر الطبقة الموحّدة.
const DEFAULT_BASE = "https://api.openai.com/v1";
function oaiBase() {
  const b = process.env.OPENAI_BASE_URL || siteSetting("ai_base") || DEFAULT_BASE;
  return String(b).replace(/\/+$/, "");
}

// 🔑 المفتاح والنموذج: متغيّر بيئة أولاً، وإلا المحفوظ بصفحة /admin/ai.
//    (نقرأه لحظياً عشان يشتغل فوراً بعد ما تحفظه بالموقع بلا إعادة تشغيل)
function siteSetting(key) {
  try {
    // استيراد متزامن كسول عبر ذاكرة الوحدة (database.js محمّلة أصلاً)
    return (globalThis.__aiSettings && globalThis.__aiSettings(key)) || "";
  } catch { return ""; }
}
export function oaiKey()   { return process.env.OPENAI_API_KEY || siteSetting("ai_key") || ""; }
export function oaiModel() { return process.env.OPENAI_MODEL || siteSetting("ai_model") || "gpt-4o-mini"; }

// نماذج التفكير (gpt-5 وأخواتها) بترفض max_tokens و temperature،
// وبتاكل الرصيد بالتفكير فبترجع فاضي لو الحد ضيّق. الطبقة
// الموحّدة عندها المنطق — منستوردها بدل ما نكرّره هون.
async function oaiBody(args) {
  const { buildBody } = await import("./aiCore.js");
  return buildBody(args);
}

// 🔴 Gemini انشال بالكامل — البوت دايماً على GPT، مهما كان
//    بالبيئة أو الإعدادات. فما في طريقة يرجع يقع على Gemini.
function chosenProvider() {
  return "openai";
}

// نقطة الدخول الموحّدة (نفس توقيع askGemini)
export async function askAI(history, userMsg, audioPart, pageConfig, memory, crmData, extraKnowledge = "") {
  if (chosenProvider() === "openai") {
    return askOpenAI(history, userMsg, audioPart, pageConfig, memory, crmData, extraKnowledge);
  }
  return askGemini(history, userMsg, audioPart, pageConfig, memory, crmData, extraKnowledge);
}

// ═══════════════════════════════════════════════════════════
// 🧠 استخراج الطلب بالذكاء الاصطناعي (يفهم أي صياغة طبيعية)
// يرجّع: { is_order, items:[{product, qty}], area, phone }
// ═══════════════════════════════════════════════════════════
const PHONE_STRICT = /^(?:07[789]\d{7})$/;

function normalizePhone(raw) {
  if (!raw) return "";
  let p = String(raw).replace(/[\s\-\.]/g, "");
  if (p.startsWith("00962")) p = "0" + p.slice(5);
  else if (p.startsWith("+962")) p = "0" + p.slice(4);
  else if (p.startsWith("962")) p = "0" + p.slice(3);
  return PHONE_STRICT.test(p) ? p : "";
}

export function buildQuantityRules(pageConfig = {}) {
  const unit = String(pageConfig.DEFAULT_UNIT || "قطعة");
  const isKiloSale = pageConfig.QTY_MODE === "kilo" || /^كيلو(?:غرام)?$/i.test(unit.trim());
  const packWeightMatch = !isKiloSale && unit.match(/(\d+(?:\.\d+)?)\s*كيلو/);
  const packWeight = packWeightMatch ? Number(packWeightMatch[1]) : null;
  if (isKiloSale) {
    return "- هذه الصفحة تبيع بالكيلو مباشرة. الكمية المطلوبة هي عدد الكيلوهات نفسه: 2 كيلو = qty 2، 3 كيلو = qty 3، 4 كيلو = qty 4. ممنوع قسمة الكيلوهات على 4 أو تحويل 4 كيلو إلى وحدة واحدة. إذا قال 2 كيلو فلا تخرج 1 أبداً.";
  }
  if (packWeight) {
    return `- وحدة البيع: ${unit}. وزن الوحدة الواحدة ${packWeight} كيلو. إذا ذكر الزبون وزناً بالكيلو، حوّله إلى عدد وحدات بقسمة الوزن على ${packWeight} فقط عندما يكون الوزن مضاعفاً واضحاً. لا تطبق هذه القاعدة على صفحات تبيع بالكيلو.`;
  }
  return `- وحدة البيع: ${unit}. الكمية هي عدد الوحدات/العبوات المذكورة، ولا تحوّل الوزن إلى كمية إلا إذا كانت وحدة البيع تحدد وزن العبوة صراحةً.`;
}

export async function extractOrderWithAI(conversationText, pageConfig) {
  const allowed = Object.keys(pageConfig.PRICES || {});
  if (!conversationText || !conversationText.trim() || !allowed.length) {
    return { ok: false, is_order: false, items: [], area: "", phone: "" };
  }

  const bundles = Array.isArray(pageConfig.BUNDLE_OFFERS) ? pageConfig.BUNDLE_OFFERS : [];
  const bundleText = bundles.length
    ? `\nالعروض المتاحة: ${bundles.map(b => `${b.name} = ${b.price} دينار${b.deliveryIncluded ? " شامل التوصيل" : ""}; مكونات العرض: ${(b.products || []).map(p => p.name).join(" + ")}`).join("\n")}. إذا قال الزبون «العرض» أو «البكج» أو طلب هذه المكونات كحزمة، أخرج مكونات العرض بالأسماء الحرفية من القائمة.`
    : "";

  // قواعد الكمية مرتبطة بوحدة بيع الصفحة نفسها، وليس قاعدة موحدة لكل المتاجر.
  const quantityRules = buildQuantityRules(pageConfig);

  const prompt =
`أنت محلّل طلبات دقيق لمتجر أردني (${pageConfig.name}). استخرج الطلب من محادثة الزبون التالية.
الأصناف المتاحة في هذه الصفحة فقط (لا تخترع غيرها): ${allowed.join(" ، ")}.${bundleText}

${ADDRESS_EXPERT}

أعد JSON فقط بهذا الشكل بالضبط:
{"is_order": true أو false, "items": [{"product": "<اسم صنف من القائمة أعلاه حرفياً>", "qty": <عدد صحيح>}], "area": "<العنوان كما كتبه الزبون حرفياً بكلماته، أو فراغ>", "phone": "<رقم أردني بصيغة 07xxxxxxxx كتبه الزبون، أو فراغ>"}

🔴🔴 القاعدة الأهم فوق كل شي — ممنوع الاختراع أو الافتراض أو التخمين:
- لا تكتب في "area" إلا كلمات ذكرها الزبون **حرفياً** في رسائله. ممنوع تستنتج محافظة، ممنوع تكمّل عنوان ناقص، ممنوع تضيف منطقة أو شارع أو معلم ما كتبه الزبون. لو الزبون قال "المفرق" بس، اكتب "المفرق" بس — لا تحوّلها لعنوان كامل من عندك.
- لا تكتب رقم هاتف إلا إذا كان مكتوباً فعلاً في رسائل الزبون. ممنوع تكمّل رقم ناقص، ممنوع تخترع أرقام.
- إذا المعلومة غير موجودة بوضوح في كلام الزبون: اترك الحقل فراغاً "". فراغ أفضل ألف مرة من قيمة مخترعة.
- ممنوع تاخد عنوان أو رقم من أي مصدر غير رسائل هذا الزبون في هذه المحادثة.

قواعد الكمية (دقيقة جداً — التزم بها حرفياً):
${quantityRules}
- التطابق: نصية/حبة/وحدة/عبوة/واحدة = 1 ، نصيتين/حبتين/عبوتين = 2 ، ثلاث = 3 ، أربع = 4.
- لا تحسب أرقام الهاتف أو العنوان أو السعر أو الغرامات كأنها كمية.
- إذا الزبون قال "حبة/وحدة/واحدة/نصية" فالكمية = 1 مهما ذُكر من كيلوهات أو غرامات معها.
- إذا الكمية غير واضحة أو مبهمة، اجعل الكمية 1 (لا تضاعفها من عندك أبداً).
- لو ما في نية طلب واضحة (مجرد سؤال/سلام) اجعل is_order=false و items فارغة.
- طابق اسم الصنف مع القائمة المتاحة (مثلاً "بلدية"→"غنم" إن لم يوجد "بلدية").

المحادثة:
${conversationText.slice(0, 6000)}`;

  let raw = "";
  try {
    if (chosenProvider() === "openai") {
      const resp = await fetch(`${oaiBase()}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${oaiKey()}` },
        body: JSON.stringify(await oaiBody({
          model: oaiModel(), prompt, json: true, temperature: 0, maxTokens: 700
        })),
        signal: AbortSignal.timeout(CONFIG.GEMINI_TIMEOUT_MS)
      });
      if (!resp.ok) { console.error("AI extract (openai) error:", resp.status, await resp.text()); return { ok: false, is_order: false, items: [], area: "", phone: "" }; }
      const d = await resp.json();
      raw = d?.choices?.[0]?.message?.content || "";
    } else {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${CONFIG.MODEL_NAME}:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 500 }
          }),
          signal: AbortSignal.timeout(CONFIG.GEMINI_TIMEOUT_MS)
        }
      );
      if (!resp.ok) { console.error("AI extract (gemini) error:", resp.status, await resp.text()); return { ok: false, is_order: false, items: [], area: "", phone: "" }; }
      const d = await resp.json();
      raw = (d?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
    }

    // تنظيف وتحليل JSON
    const m = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(m ? m[0] : raw);

    // تحقّق وتصفية الأصناف ضمن المتاح فقط
    const items = (Array.isArray(parsed.items) ? parsed.items : [])
      .map(it => ({ product: String(it.product || "").trim(), qty: parseInt(it.qty, 10) || 1 }))
      .filter(it => allowed.includes(it.product) && it.qty > 0);

    return {
      ok: true,
      is_order: !!parsed.is_order && items.length > 0,
      items,
      area: String(parsed.area || "").slice(0, 200).trim(),
      phone: normalizePhone(parsed.phone)
    };
  } catch (e) {
    console.error("AI extract failed:", e && e.message);
    return { ok: false, is_order: false, items: [], area: "", phone: "" };
  }
}

// ── تحويل رسالة صوتية لنص عبر Whisper ──
async function transcribeOpenAI(audioPart) {
  try {
    const bytes = Buffer.from(audioPart.inlineData.data, "base64");
    const blob = new Blob([bytes], { type: audioPart.inlineData.mimeType || "audio/mp4" });
    const form = new FormData();
    form.append("file", blob, "audio.m4a");
    form.append("model", CONFIG.OPENAI_TRANSCRIBE_MODEL);
    const r = await fetch(`${oaiBase()}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${oaiKey()}` },
      body: form,
      signal: AbortSignal.timeout(CONFIG.GEMINI_TIMEOUT_MS)
    });
    if (!r.ok) { console.error("Whisper error:", r.status, await r.text()); return ""; }
    const d = await r.json();
    return d.text || "";
  } catch (e) {
    console.error("Whisper failed:", e && e.message);
    return "";
  }
}

async function askOpenAI(history, userMsg, audioPart, pageConfig, memory, crmData, extraKnowledge) {
  let crmContext = "";
  if (crmData && crmData.lastOrder) {
    // 🔴 ممنوع نحقن العنوان السابق. ترحيب وعرض تكرار فقط — العنوان
    //    والرقم لازم يبعثهم الزبون من جديد بهالمحادثة، ما منفترضهم.
    crmContext = `\nملاحظة هامة: هذا زبون قديم (رحّب به كزبون دائم واعرض عليه تكرار طلبه إن رغب). 🔴 لا تفترض عنوانه أو رقمه من طلب سابق — اطلبهما منه في هذه المحادثة.`;
  }
  const adminKnowledge = extraKnowledge && extraKnowledge.trim()
    ? `\n\n[معلومات إضافية موثوقة من إدارة الصفحة — اعتمدها بأولوية عالية]\n${extraKnowledge.trim()}`
    : "";

  const nextTask = buildNextTask(memory);
  const catalog = Object.keys(pageConfig.PRICES || {}).map(k => `${k} = ${pageConfig.PRICES[k]} د`).join("، ");
  const bundleCatalog = (Array.isArray(pageConfig.BUNDLE_OFFERS) ? pageConfig.BUNDLE_OFFERS : [])
    .map(b => `${b.name || (b.products || []).map(p => p.name).join(" + ")} = ${b.price} د${b.deliveryIncluded ? " شامل التوصيل" : ""}`)
    .join(" | ");
  const hardCatalog = `\n\n[كتالوج منتجات وأسعار إلزامي — هذه معلومات مؤكدة يجب الاعتماد عليها قبل أي شيء]
المنتجات: ${catalog || "لا يوجد"}
${bundleCatalog ? `العروض: ${bundleCatalog}\n` : ""}
إذا سأل الزبون عن أي منتج موجود أعلاه، فهو متوفر. ممنوع قول «ما عندي معلومات عنه» أو «غير موجود» لمنتج موجود في هذه القائمة. لا تغيّر الأسعار. إذا قال «كلور» أو «فلاش» بدون حجم وكان للصنف أحجام متعددة، اعتبر الحجم 20 لتر. إذا ذكر 5 لتر أو 10 لتر التزم بالحجم والسعر المذكورين في الكتالوج.`;
  // سلوك المبيعات طبقة مستقلة عن المنتج: تنطبق على كل الصفحات حتى اللي عندها برومبت خاص.
  const baseKnowledge = SALES_PERSONA + "\n\n" + (pageConfig.SYSTEM || COMMON_KNOWLEDGE) + "\n\n" + SALES_BEHAVIOR;
  const systemInst = `${baseKnowledge}\n\n${hardCatalog}\n\n${ADDRESS_EXPERT}\n\nصفحة: ${pageConfig.name}\n${pageConfig.INFO}${adminKnowledge}${crmContext}\n${nextTask}`;

  const messages = [{ role: "system", content: systemInst }];
  (history || []).forEach(h => {
    messages.push({ role: h.role === "assistant" ? "assistant" : "user", content: h.content || "" });
  });

  // نص المستخدم (+ تحويل الصوت لو موجود)
  let finalUser = (userMsg && userMsg !== "[رسالة صوتية]") ? userMsg : "";
  if (audioPart) {
    const transcript = await transcribeOpenAI(audioPart);
    if (transcript) finalUser = (finalUser ? finalUser + "\n" : "") + transcript;
    else if (!finalUser) finalUser = "الزبون بعت رسالة صوتية غير واضحة، اطلب منه يعيدها كتابةً بلطف.";
  }
  messages.push({ role: "user", content: finalUser || "..." });

  try {
    // مسار الرد على الزبون: نفس معالجة نماذج التفكير، بس هون
    // المحادثة متعددة الرسائل فمنبني الجسم ومنستبدل الرسائل.
    const model = oaiModel();
    const body = await oaiBody({ model, prompt: "", json: false, temperature: 0.2, maxTokens: 400 });
    body.messages = messages;

    const resp = await fetch(`${oaiBase()}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${oaiKey()}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CONFIG.GEMINI_TIMEOUT_MS)
    });

    if (!resp.ok) {
      console.error("OpenAI error:", resp.status, await resp.text());
      // 🔴 ما منبعت رسالة تعبئة لمّا الذكاء يفشل.
      //    "أبشر كمّل طلبك" بتوهم الزبون إنّ في حدا فاهمه، فبيكمّل
      //    كلام ما حدا بيقراه، وبيروح الطلب. السكوت أصدق: الزبون
      //    بيعيد أو بيتصل، وإنت بتشوف المحادثة بالوارد.
      return null;
    }
    const data = await resp.json();
    let text = (data?.choices?.[0]?.message?.content || "").replace(/\*\*/g, "").trim();

    // حماية أخيرة: لو النموذج تجاهل الكتالوج وقال إن الكلور/الفلاش غير معروف،
    // نصحح الرد مباشرة من بيانات الصفحة بدل إرسال معلومة خاطئة للزبون.
    if (text && /(?:ما\s*عندي|لا\s*يوجد|غير\s*متوفر|غير\s*معروف).{0,40}(?:كلور|فلاش)/iu.test(text)) {
      const hasChlorine = Object.keys(pageConfig.PRICES || {}).some(k => /كلور/.test(k));
      const hasFlash = Object.keys(pageConfig.PRICES || {}).some(k => /فلاش/.test(k));
      if (/كلور/iu.test(text) && hasChlorine && !/فلاش/iu.test(text)) {
        text = `نعم، الكلور متوفر 5 لتر بـ2.5 د، 10 لتر بـ5 د، و20 لتر بـ7 د. التوصيل 2 دينار على الطلب الفردي.`;
      } else if (/فلاش/iu.test(text) && hasFlash && !/كلور/iu.test(text)) {
        text = `نعم، الفلاش متوفر 5 لتر بـ2.5 د، 10 لتر بـ5 د، و20 لتر بـ7 د. التوصيل 2 دينار على الطلب الفردي.`;
      } else if (hasChlorine || hasFlash) {
        text = `نعم، المنتجات متوفرة. الكلور: 5 لتر 2.5 د، 10 لتر 5 د، 20 لتر 7 د. الفلاش: 5 لتر 2.5 د، 10 لتر 5 د، 20 لتر 7 د. التوصيل 2 دينار على الطلب الفردي.`;
      }
    }
    return text || null;   // رد فاضي = سكوت كمان
  } catch (e) {
    console.error("OpenAI failed:", e && e.message);
    return null;   // 🔴 فشل الذكاء = سكوت، مش رسالة تعبئة
  }
}
