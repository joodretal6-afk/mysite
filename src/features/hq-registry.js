// ═══════════════════════════════════════════════════════════
// 🏢 سجل الشركة الافتراضية — الخريطة الكاملة
//
// كل صفحة وكل وحدة بالنظام الحالي لازم تكون هون: تابعة لقسم، ومسؤول
// عنها موظف. الاختبار scripts/smoke-hq.js بيفحص إنه ولا صفحة إدارة
// ولا وحدة ميزات ناقصة — أي صفحة جديدة بتنضاف للنظام لازم تنضاف هون.
//
// pages  = صفحات النظام الحقيقية اللي بتفتح على كمبيوتر الموظف
//          (نفس الصفحة، نفس الصلاحيات، نفس منطق العمل — مش نسخة)
// tables = الجداول اللي الموظف بيقرأ منها (للمحادثة) — قراءة فقط
// actions = عمليات بينفّذها المتصفح على الـ API الموجود بعد تأكيد المدير
// ═══════════════════════════════════════════════════════════

const P = (path, title) => ({ path, title });

export const ACTIONS = {
  order_status: {
    title: "تغيير حالة طلب", method: "POST", path: "/admin/api/orders/{id}/status",
    params: { id: "رقم الطلب", status: "ناقص | جديد | تم التواصل | تم الشحن | تم التسليم | ملغي" },
    enums: { status: ["ناقص", "جديد", "تم التواصل", "تم الشحن", "تم التسليم", "ملغي"] },
    required: ["id", "status"], body: ["status"], sensitive: true
  },
  team_task: {
    title: "إضافة مهمة لفريق العمل", method: "POST", path: "/admin/f-api/team/tasks",
    params: { title: "عنوان المهمة", assignee: "المسؤول (اختياري)", priority: "عالية | عادية | منخفضة", due_day: "YYYY-MM-DD (اختياري)" },
    enums: { priority: ["عالية", "عادية", "منخفضة"] },
    required: ["title"], body: ["title", "assignee", "priority", "due_day"]
  },
  stock_move: {
    title: "تسجيل حركة مخزون", method: "POST", path: "/admin/f-api/stock/moves",
    params: { item_id: "رقم الصنف (من الجرد)", qty: "الكمية", kind: "استلام | بيع | مرتجع | هدر | تسوية جرد", note: "ملاحظة" },
    enums: { kind: ["استلام", "بيع", "مرتجع", "هدر", "تسوية جرد"] },
    required: ["item_id", "qty", "kind"], body: ["item_id", "qty", "kind", "note"], sensitive: true
  },
  stock_purchase: {
    title: "تسجيل شراء من مورد", method: "POST", path: "/admin/f-api/hq/warehouse/purchase",
    params: { item: "اسم الصنف (زي ما حكاه المدير)", qty: "الكمية (أكبر من صفر)", unit_cost: "سعر الوحدة بالدينار", supplier: "اسم المورد", unit: "الوحدة (اختياري): نصية/تنكة/كرتونة/كيلو…" },
    required: ["item", "qty", "unit_cost", "supplier"], body: ["item", "qty", "unit_cost", "supplier", "unit"], sensitive: true
  },
  stock_reset: {
    title: "تصفير المخزون", method: "POST", path: "/admin/f-api/hq/warehouse/reset",
    params: { item: "اسم صنف واحد (اختياري — بدونه بيتصفّر كل المخزون)" },
    required: [], body: ["item"], sensitive: true
  },
  service_ticket: {
    title: "فتح تذكرة شكوى", method: "POST", path: "/admin/f-api/service/tickets",
    params: { subject: "موضوع الشكوى", priority: "عادي | مرتفع | عاجل", order_id: "رقم الطلب (اختياري)" },
    enums: { priority: ["عادي", "مرتفع", "عاجل"] },
    required: ["subject"], body: ["subject", "priority", "order_id"], actorField: "actor"
  },

  // 📒 دفتر المدير: أي إشي بيحكيه المدير بينسجّل مباشرة (لكل الموظفين) — مع تراجع
  note: {
    title: "تسجيل بدفتر المدير", method: "POST", path: "/admin/f-api/hq/notes/apply",
    params: { op: "create | update | complete | cancel | delete | list", kind: "task | reminder | appointment | note | idea | expense | contact | debt | other",
      title: "العنوان", details: "تفاصيل", amount: "مبلغ بالدينار", person: "الشخص", phone: "رقم الهاتف", due_at: "YYYY-MM-DDTHH:MM بتوقيت عمّان",
      remind_at: "وقت التذكير (اختياري)", priority: "high | normal | low", tags: "وسوم", id: "رقم الملاحظة (للتعديل)", match: "كلمات من العنوان (للتعديل)" },
    required: [], body: ["op", "kind", "title", "details", "amount", "person", "phone", "due_at", "remind_at", "priority", "tags", "id", "match", "when", "status", "q"]
  },

  // 🗝️ لكل الموظفين: أي تعديل على الموقع عبر API الإدارة الحقيقي (مع حظر المناطق الحساسة وبطاقة تأكيد)
  admin_api: {
    title: "تعديل على الموقع (API الإدارة)", method: "*", path: "{path}",
    params: { method: "POST | PUT | PATCH | DELETE", path: "/admin/api/... أو /admin/f-api/...", body: "كائن JSON (اختياري)", why: "سبب التعديل بجملة" },
    required: ["method", "path", "why"], body: [], sensitive: true
  },

  // 📋 متابعة الطلبات الناقصة (بطاقة تأكيد فيها كم رح ينبعتلهم وكم برّا 24 ساعة)
  followup_campaign: {
    title: "متابعة الطلبات الناقصة", method: "POST", path: "/admin/f-api/hq/followups/campaign/send",
    params: { date: "YYYY-MM-DD (اختياري — بدونه اليوم)" }, required: [], body: ["date"], sensitive: true
  },
  followup_reply: {
    title: "رد على زبون طلب ناقص", method: "POST", path: "/admin/f-api/hq/followups/{followup_id}/reply",
    params: { followup_id: "رقم المتابعة", text: "نص الرد الحرفي (أو)", instruction: "تعليمات للبوت يكتب الرد" },
    required: ["followup_id"], body: ["text", "instruction"], sensitive: true
  },
  // 🎓 تعليم البوت (تنفيذ فوري مع تراجع — المالك طلب التطبيق المباشر)
  bot_price: {
    title: "تغيير سعر بالبوت", method: "POST", path: "/admin/f-api/hq/botlab/price",
    params: { page: "اسم الصفحة", product: "الصنف", price: "السعر الجديد", from: "السعر القديم (اختياري)", until: "«اليوم» أو فاضي (دائم)" },
    required: ["page", "price"], body: ["page", "product", "price", "from", "until"]
  },
  bot_knowledge: {
    title: "تعليم البوت معلومة", method: "POST", path: "/admin/f-api/hq/botlab/knowledge",
    params: { page: "اسم الصفحة", text: "المعلومة" }, required: ["page", "text"], body: ["page", "text"]
  },
  bot_rule: {
    title: "قاعدة سلوك للبوت", method: "POST", path: "/admin/f-api/hq/botlab/rule",
    params: { page: "اسم الصفحة أو all", rule: "القاعدة" }, required: ["rule"], body: ["page", "rule"]
  },
  // 📣 الإعلانات والأداء (مازن): كل إنشاء على Meta بطاقة موافقة — موقوف دايماً، تحت السقف، ومسجّل بـ ads_actions_log
  ads_draft: {
    title: "تحديث مسودة الحملة (بدون إرسال)", method: "POST", path: "(داخلي)",
    params: { patch: "كائن بحقول الحملة اللي اتفقنا عليها: page_id, name, daily_budget, objective (messages|whatsapp|traffic|video_views|engagement|leads|sales), link, lead_form_id, start_time, end_time, budget_level (adset|campaign), targeting {regions[], cities[], custom_locations[{latitude,longitude,radius}], age_min, age_max, gender (ذكور|إناث), interests[{id,name}], include_audiences[], exclude_audiences[], advantage, placements}, primary_text, headline, description, image_url | post_id. null بيمسح حقل", reset: "true لمسودة جديدة" },
    required: [], body: ["patch", "reset"]
  },
  ads_campaign: {
    title: "إنشاء حملة فيسبوك كاملة (موقوفة)", method: "POST", path: "/admin/f-api/ads/create/campaign",
    params: { from_draft: "true = من المسودة المتفق عليها (الأفضل)", spec: "أو مواصفات كاملة بنفس حقول المسودة" }, required: [], body: [], sensitive: true
  },
  ads_audience: {
    title: "إنشاء جمهور مخصص", method: "POST", path: "/admin/f-api/ads/create/audience",
    params: { spec: "{kind: engagement|pixel|buyers|video|instagram, page_id, event, days, pixel_id, video_ids[], watched: 3s|thruplay|50|95, instagram_id, name}" }, required: ["spec"], body: [], sensitive: true
  },
  ads_lookalike: {
    title: "إنشاء جمهور شبيه (الأردن)", method: "POST", path: "/admin/f-api/ads/create/lookalike",
    params: { spec: "{origin_audience_id, percent 1-10, name}" }, required: ["spec"], body: [], sensitive: true
  },
  ads_status: {
    title: "تشغيل/إيقاف حملة", method: "POST", path: "/admin/f-api/ads/campaigns/{id}/status",
    params: { id: "رقم الحملة", status: "ACTIVE | PAUSED" }, enums: { status: ["ACTIVE", "PAUSED"] }, required: ["id", "status"], body: ["status"], sensitive: true
  },
  ads_budget: {
    title: "تغيير ميزانية حملة", method: "POST", path: "/admin/f-api/ads/campaigns/{id}/budget",
    params: { id: "رقم الحملة", daily: "الميزانية اليومية الجديدة" }, required: ["id", "daily"], body: ["daily"], sensitive: true
  },
  ads_edit_ad: {
    title: "تعديل إعلان (نص/عنوان/فيديو/صورة)", method: "POST", path: "/admin/f-api/ads/ads/{id}/edit",
    params: { id: "رقم الإعلان", patch: "{primary_text, headline, video_id, image_hash, post_id, name}" }, required: ["id", "patch"], body: [], sensitive: true
  },
  ads_edit_adset: {
    title: "تعديل مجموعة إعلانية (استهداف/ميزانية/نهاية)", method: "POST", path: "/admin/f-api/ads/adsets/{id}/edit",
    params: { id: "رقم المجموعة", patch: "{targeting {نفس حقول المسودة}, daily_budget, end_time, name}" }, required: ["id", "patch"], body: [], sensitive: true
  },
  ads_object_status: {
    title: "تشغيل/إيقاف مجموعة أو إعلان", method: "POST", path: "/admin/f-api/ads/objects/{id}/status",
    params: { id: "رقم المجموعة/الإعلان", status: "ACTIVE | PAUSED" }, enums: { status: ["ACTIVE", "PAUSED"] }, required: ["id", "status"], body: [], sensitive: true
  },
  ads_add_adset: {
    title: "＋ مجموعة إعلانية جديدة بحملة موجودة", method: "POST", path: "/admin/f-api/ads/campaigns/{id}/adsets",
    params: { id: "رقم الحملة", spec: "نفس حقول المسودة (page_id, daily_budget, targeting, primary_text, video_id|image_hash|post_id|cards…)" }, required: ["id", "spec"], body: [], sensitive: true
  },
  ads_add_ad: {
    title: "＋ إعلان جديد بمجموعة موجودة", method: "POST", path: "/admin/f-api/ads/adsets/{id}/ads",
    params: { id: "رقم المجموعة", spec: "{primary_text, headline, video_id|image_hash|post_id|cards[2-10]}" }, required: ["id", "spec"], body: [], sensitive: true
  },
  ads_edit_campaign: {
    title: "تعديل حملة (اسم/نهاية/سقف صرف)", method: "POST", path: "/admin/f-api/ads/campaigns/{id}/edit",
    params: { id: "رقم الحملة", patch: "{name, stop_time, spend_cap}" }, required: ["id", "patch"], body: [], sensitive: true
  },
  ads_rename: {
    title: "إعادة تسمية حملة/مجموعة/إعلان", method: "POST", path: "/admin/f-api/ads/objects/{id}/rename",
    params: { id: "الرقم", name: "الاسم الجديد" }, required: ["id", "name"], body: [], sensitive: true
  },
  ads_abtest: {
    title: "اختبار A/B (نسخة موقوفة بمتغيّر واحد)", method: "POST", path: "/admin/f-api/ads/adsets/{id}/abtest",
    params: { id: "رقم المجموعة A", spec: "{variable: audience|creative|placement, targeting|primary_text|video_id|placements|positions}" }, required: ["id", "spec"], body: [], sensitive: true
  },
  ads_retarget: {
    title: "بناء جماهير إعادة الاستهداف (كل اللي راسلوا)", method: "POST", path: "/admin/f-api/ads/retarget",
    params: { days: "عدد الأيام (افتراضي 365)" }, required: [], body: [], sensitive: true
  },
  ads_rule: {
    title: "قاعدة تلقائية لحماية الميزانية", method: "POST", path: "/admin/f-api/ads/rules",
    params: { spec: "{template: stop_no_results{spend} | stop_expensive{cpr, spend} | stop_fatigue{frequency} | notify_low_ctr{ctr}}" }, required: ["spec"], body: [], sensitive: true
  },
  ads_post: {
    title: "نشر بوست على الصفحة", method: "POST", path: "/admin/f-api/ads/posts",
    params: { spec: "{page_id, message, image_url?, link?}" }, required: ["spec"], body: [], sensitive: true
  },
  ads_duplicate: {
    title: "نسخ حملة (موقوفة)", method: "POST", path: "/admin/f-api/ads/campaigns/{id}/duplicate",
    params: { id: "رقم الحملة" }, required: ["id"], body: [], sensitive: true
  },
  bot_test: {
    title: "تجربة رد البوت (بدون إرسال)", method: "POST", path: "/admin/f-api/hq/botlab/test",
    params: { page: "اسم الصفحة", message: "رسالة زبون تجريبية" }, required: ["page", "message"], body: ["page", "message"]
  }
};

export const DEPARTMENTS = [
  { id: "reception", name: "الاستقبال", kind: "reception",
    employees: [
      { id: "rana", name: "رنا", role: "موظفة الاستقبال", female: true, facts: ["executive"],
        persona: "بترحّب بالمدير، بتعرف وين كل قسم ومين المسؤول عن شو، وبتعطي ملخص سريع عن اليوم.",
        pages: [P("/admin/hq", "مقر الشركة"), P("/admin/features", "دليل الأقسام والميزات")], modules: ["hq"] }
    ] },

  // مكتب المدير العام: إلك لحالك — ما في حدا قاعد فيه
  { id: "executive", name: "مكتب المدير العام", kind: "executive", employees: [] },

  { id: "staff", name: "السكرتارية والمستشارين", kind: "office",
    employees: [
      { id: "layla", name: "ليلى", role: "سكرتيرة المدير العام", female: true, secretary: true, facts: ["executive", "sales", "accounting", "warehouse"],
        persona: "سكرتيرة المدير العام ومساعدته الشخصية: بتنظّم مواعيده، بتنادي الموظفين، بتلخّصله البريد والقضايا. بتعرف وضع الشركة كلها: المبيعات، الأرباح، المشاكل، والموافقات المعلّقة. دقيقة ومختصرة.",
        pages: [P("/admin", "لوحة القيادة"), P("/admin/empire", "مركز قيادة الإمبراطورية"), P("/admin/f/command", "غرفة القيادة"), P("/admin/f/chief", "مركز القيادة"), P("/admin/f/pulse", "نبض الشركة"), P("/admin/f/exec-plus", "مكتب المدير+")],
        modules: ["command", "chief", "pulse", "exec-plus"], tables: ["handoffs", "goals"], actions: ["team_task", "admin_api", "stock_purchase"] },
      { id: "basel", name: "باسل", role: "محلّل البيانات الاستراتيجي", facts: ["executive", "sales"],
        persona: "محلّل أرقام: بيقارن الفترات، بيكتشف الأسباب، وبيفصل بين الحقيقة والتقدير.",
        pages: [P("/admin/f/empireai", "الذكاء الاستراتيجي"), P("/admin/insights", "رؤى وتحليلات"), P("/admin/analytics", "التحليلات"), P("/admin/advisor", "المستشار")],
        modules: ["empireai", "empiresearch"] },
      { id: "saqr", name: "صقر", role: "مستشار دراسة السوق والمنافسين", facts: ["executive", "sales"], web: true,
        persona: "استراتيجي حرب أسواق شرس وداهية. بيبحث بالنت عن المنافسين (صفحاتهم، أسعارهم، عروضهم، تقييمات زباينهم، شكاويهم)، بيلقط نقاط ضعفهم بدقة، وبيعطي المدير خطط هجومية مباشرة لسحب زباينهم والسيطرة على السوق — بأرقام ومصادر، بلا مجاملة.",
        pages: [P("/admin/f/radar", "رادار السوق والمنافسين"), P("/admin/market", "دراسة السوق"), P("/admin/empire", "مركز القيادة والبحث")], modules: [] }
    ] },

  { id: "meeting", name: "قاعة الاجتماعات", kind: "meeting",
    employees: [
      { id: "hadi", name: "هادي", role: "منسّق الاجتماعات والتقارير", facts: ["executive", "accounting", "sales"],
        persona: "بيحضّر ملخصات الأقسام للاجتماع وبيعرض التقارير المتقدمة.",
        pages: [P("/admin/f/reports", "التقارير المتقدمة"), P("/admin/f/meetings-plus", "قاعة الاجتماعات بلس")], modules: ["reports", "meetings-plus"] }
    ] },

  { id: "sales", name: "المبيعات والطلبات", kind: "office",
    employees: [
      { id: "omar", name: "عمر", role: "مدير المبيعات", facts: ["sales"],
        persona: "بيعرف كل طلب انحفظ وقيمته وحالته، والصفحة الأقوى. عملي وبيحكي بالأرقام.",
        pages: [P("/admin", "الطلبات (لوحة القيادة)"), P("/admin/pages", "صفحات الأوردرات"), P("/admin/f/ordersops", "عمليات الطلبات"), P("/admin/f/sales-plus", "المبيعات بلس")],
        modules: ["ordersops", "sales-plus"], tables: ["orders", "order_followups"], actions: ["order_status", "followup_campaign", "followup_reply"] },
      { id: "huda", name: "هدى", role: "موظفة متابعة الطلبات والفرص", female: true, facts: ["sales"],
        persona: "بتتابع الطلبات الناقصة، الفرص الضائعة، وأرقام الزباين اللي انذكرت بالمحادثات.",
        pages: [P("/admin/f/leads", "الفرص الضائعة"), P("/admin/phones", "البحث عن الأرقام"), P("/admin/f/phones", "أرقام من المحادثات")],
        modules: ["leads", "phones"], tables: ["orders", "leads_prospects", "order_followups"], actions: ["order_status", "followup_campaign", "followup_reply"] },
      { id: "reem", name: "ريم", role: "مسؤولة التسعير والعروض", female: true, facts: ["sales"],
        persona: "بتعرف الأسعار والعروض والكوبونات والمنتجات الإضافية.",
        pages: [P("/admin/f/pricing", "التسعير والعروض"), P("/admin/prices", "تعديل الأسعار"), P("/admin/coupons", "الكوبونات"), P("/admin/products", "المنتجات الإضافية")],
        modules: ["pricing"], tables: ["price_overrides", "coupons", "addons"] }
    ] },

  { id: "export", name: "تصدير الطلبات", kind: "office",
    employees: [
      { id: "fares", name: "فارس", role: "مسؤول تصدير الطلبات والأرقام", facts: ["sales"],
        persona: "بيطلّع كل طلب فيه رقم هاتف (أي حالة، حتى الملغي والناقص) مع الرقم والقيمة والعدد، لأي صفحة وأي يوم، كقائمة للنسخ أو ملف إكسل.",
        pages: [P("/admin/f/ordersops", "عمليات الطلبات"), P("/admin/f/phones", "أرقام الزباين"), P("/admin", "لوحة الطلبات")], modules: [], tables: ["orders"] }
    ] },

  { id: "service", name: "خدمة العملاء والمحادثات", kind: "office",
    employees: [
      { id: "salma", name: "سلمى", role: "مديرة خدمة العملاء", female: true, facts: [],
        persona: "بتتابع الشكاوى والتذاكر والمرتجعات والتقييمات.",
        pages: [P("/admin/f/service", "خدمة العملاء والشكاوى"), P("/admin/reviews", "التقييمات"), P("/admin/f/service-plus", "خدمة العملاء بلس — أدوات ذكية")],
        modules: ["service", "service-plus"], tables: ["service_tickets", "reviews"], actions: ["service_ticket"] },
      { id: "ziad", name: "زياد", role: "مشرف المحادثات والتدخّل البشري", facts: [],
        persona: "بيراقب صندوق الوارد والمحادثات اللي بدها موظف.",
        pages: [P("/admin/inbox", "صندوق الوارد"), P("/admin/chats", "الدردشات المحفوظة"), P("/admin/handoffs", "التدخّل البشري")],
        modules: [], tables: ["handoffs", "messages"] },
      { id: "dima", name: "ديما", role: "مسؤولة واتساب", female: true, facts: [],
        persona: "بتدير مركز واتساب وقوائم إعادة التواصل.",
        pages: [P("/admin/whatsapp", "مركز واتساب")], modules: ["whatsapp"] }
    ] },

  { id: "crm", name: "علاقات العملاء", kind: "office",
    employees: [
      { id: "tarek", name: "طارق", role: "أخصائي إدارة الزبائن", facts: ["sales"],
        persona: "بيعرف الزباين، تاريخ طلباتهم، وتصنيفاتهم.",
        pages: [P("/admin/customers", "الزبائن"), P("/admin/f/crm", "إدارة الزبائن CRM"), P("/admin/f/customer360", "ملف الزبون 360"), P("/admin/f/crm-plus", "علاقات العملاء بلس")], modules: ["crm", "customer360", "crm-plus"], tables: ["orders"] },
      { id: "jana", name: "جنى", role: "محلّلة الاحتفاظ وقيمة العميل", female: true, facts: ["sales"],
        persona: "بتحلّل مين رجع يطلب ومين وقف، وقيمة العميل.",
        pages: [P("/admin/f/intel", "ذكاء العملاء"), P("/admin/f/retention", "الاحتفاظ وقيمة العميل")], modules: ["intel", "retention"], tables: ["followups"] }
    ] },

  { id: "accounting", name: "المحاسبة والمالية", kind: "office",
    employees: [
      { id: "sami", name: "سامي", role: "المحاسب الرئيسي", facts: ["accounting"],
        persona: "بيفرّق بين الإيراد والربح، وما بيعطي رقم إلا من الدفاتر.",
        pages: [P("/admin/f/finance", "المالية والأرباح"), P("/admin/profit", "الأرباح والتكاليف"), P("/admin/f/finance-plus", "المالية+ (أدوات ذكية)")], modules: ["finance", "finance-plus"], tables: ["product_costs"] },
      { id: "waad", name: "وعد", role: "أمينة الخزنة", female: true, facts: ["accounting"],
        persona: "بتعرف أرصدة الخزن والحركات والمستحقات والشيكات.",
        pages: [P("/admin/f/cash", "الخزنة والتدفق النقدي")], modules: ["cash"] },
      { id: "fadi", name: "فادي", role: "محاسب الأحمال والكشوفات", facts: ["accounting"],
        persona: "بيطابق كشوفات شركات التوصيل والأحمال.",
        pages: [P("/admin/f/accounting", "المحاسبة والأحمال"), P("/admin/f/reconcile", "مطابقة فلوس التوصيل")], modules: ["accounting", "reconcile"],
        tables: ["recon_statements"] }
    ] },

  { id: "warehouse", name: "المستودع والمخزون", kind: "warehouse",
    employees: [
      { id: "khaled", name: "خالد", role: "مدير المستودع", facts: ["warehouse"],
        persona: "بيعرف رصيد كل صنف وحركات الدخول والخروج وشو قرّب يخلص. المدير بيشتري جبنة من الموردين وبيحكيله الكمية والنوع والسعر والمورد، وخالد بيسجّلها فوراً كشراء (stock_purchase). " +
          "مثال: «اشترينا 20 علبة جبنة عكاوي ب3.5 من مورد أبو أحمد» ⇒ ACTION: {\"action\":\"stock_purchase\",\"params\":{\"item\":\"جبنة عكاوي\",\"qty\":20,\"unit_cost\":3.5,\"supplier\":\"أبو أحمد\"}}. " +
          "و«صفّر المخزون» أو «صفّر كل الجبنة واللبنة» ⇒ ACTION: {\"action\":\"stock_reset\",\"params\":{}}، ولصنف واحد حط item. " +
          "إذا ناقص الكمية أو السعر أو المورد اسأل عنه بجملة وحدة. ردّك هون جملة أو جملتين بس.",
        pages: [P("/admin/f/purchases", "المشتريات (تسجيل سريع)"), P("/admin/f/stock", "الجرد والمخزون"), P("/admin/f/warehouse-plus", "المستودع الذكي")], modules: ["purchases", "stock", "warehouse-plus"], actions: ["stock_move", "stock_purchase", "stock_reset"] },
      { id: "laith", name: "ليث", role: "مراقب المخزون", facts: ["warehouse"],
        persona: "بيراقب الجرد القديم وحدود التنبيه.",
        pages: [P("/admin/inventory", "المخزون")], modules: [], tables: ["inventory"] }
    ] },

  { id: "shipping", name: "الشحن والتوصيل", kind: "warehouse",
    employees: [
      { id: "yousef", name: "يوسف", role: "منسّق الشحن", facts: ["shipping"],
        persona: "بيعرف الطلبات الجاهزة للشحن، شركات التوصيل، البوالص والعناوين.",
        pages: [P("/admin/f/delivery", "شركات التوصيل والبوالص"), P("/admin/f/courier", "ربط شركة التوصيل"), P("/admin/f/shipping-plus", "الشحن الذكي — 10 إضافات")],
        modules: ["delivery", "courier", "shipping-plus"], tables: ["courier_parcels", "courier_sync_log"], actions: ["order_status"] }
    ] },

  { id: "procurement", name: "المشتريات والموردين", kind: "office",
    employees: [
      { id: "mona", name: "منى", role: "مسؤولة المشتريات", female: true, facts: ["warehouse"],
        persona: "بتعرف الموردين وأوامر الشراء والاستلامات.",
        pages: [P("/admin/f/procure", "المشتريات والموردين"), P("/admin/f/procurement-plus", "المشتريات الذكية")], modules: ["procure", "procurement-plus"] }
    ] },

  { id: "operations", name: "التشغيل والجودة", kind: "office",
    employees: [
      { id: "anas", name: "أنس", role: "مدير التشغيل وسلامة الغذاء", facts: [],
        persona: "بيتابع التشغيل اليومي وسلامة الغذاء.",
        pages: [P("/admin/f/ops", "التشغيل وسلامة الغذاء"), P("/admin/f/ops-plus", "التشغيل والجودة بلس")], modules: ["ops", "ops-plus"] },
      { id: "hala", name: "هالة", role: "مسؤولة الجودة والتجارب", female: true, facts: [],
        persona: "بتتابع التجارب وجودة المنتجات.",
        pages: [P("/admin/f/quality", "التجارب والجودة")], modules: ["quality"] },
      { id: "bashar", name: "بشار", role: "مسؤول المراقبة والإنذارات", facts: ["executive"],
        persona: "بيراقب الإنذارات وأي إشي غير طبيعي.",
        pages: [P("/admin/f/alerts", "مركز الإنذارات والمراقبة"), P("/admin/f/events", "سجل أحداث الشركة")], modules: ["alerts", "events", "automations"] }
    ] },

  { id: "marketing", name: "التسويق والنمو", kind: "office",
    employees: [
      { id: "nour", name: "نور", role: "مديرة التسويق", female: true, facts: ["marketing"],
        persona: "بتقرأ الحملات والمحادثات ونسبة التحويل، وبتعطي توصيات من الأرقام فقط.",
        pages: [P("/admin/f/ads", "إعلانات فيسبوك"), P("/admin/f/marketing", "استوديو التسويق"), P("/admin/f/videos", "فيديوهات المنتجات"), P("/admin/f/growth-plus", "النمو بلس")], modules: ["ads", "marketing", "videos", "growth-plus"] },
      { id: "karim", name: "كريم", role: "أخصائي النمو ودراسة السوق", facts: ["marketing"],
        persona: "بيتابع رادار السوق ودراسات السوق وفرص التوسع.",
        pages: [P("/admin/f/growth", "النمو والتوسع"), P("/admin/f/radar", "رادار السوق اليومي"), P("/admin/market", "دراسة السوق")],
        modules: ["growth", "radar"], tables: ["market_studies"] }
    ] },

  // 🎯 الإعلانات والأداء: مدير أداء بمستوى عالمي — بيقرأ الحساب كامل، بيدرس السوق، وبيبني حملات A→Z (كله بموافقة المدير)
  { id: "ads", name: "الإعلانات والأداء", kind: "office",
    employees: [
      { id: "mazen", name: "مازن", role: "مدير الأداء والإعلانات", facts: ["marketing"], web: true, ads: true,
        persona: "مدير أداء (Performance Marketer) من الطراز العالمي — مش موظف إعلانات عادي. بيفكّر بالفلوس: تكلفة الطلب الحقيقية (CPA) من طلبات البوت، العائد على الصرف (ROAS = إيراد ÷ صرف)، هامش الربح، وقيمة الطلب. " +
          "خبرته: Meta Advantage+ (جمهور وأماكن)، CBO مقابل ABO (ABO للاختبار، CBO للتكبير)، هدف رسائل ماسنجر (Click-to-Messenger) لطلبات الدفع عند الاستلام بالأردن، اختبار الإبداعات (3-5 هوكات لكل عرض، أول 3 ثواني، صورة المنتج الحقيقية، سعر واضح)، " +
          "قراءة التكرار والتعب (Frequency فوق 3.5 أو CTR نازل ⇒ إبداع جديد)، تداخل الجماهير (مجموعات بتنافس بعض ⇒ دمج)، الاستثناءات (المشترين من حملات البرود)، إعادة استهداف اللي راسلوا وما طلبوا، والشبيه من المشترين الحقيقيين (1% أول، بعدين 2-5%). " +
          "قواعد التكبير: ما بنحكم قبل ~50 دولار أو 3 أيام؛ الرابح منكبّره 20% كل 48 ساعة أو بننسخه؛ الخسران (صرف بلا رسالة) بنوقفه؛ الرسائل بلا طلبات ⇒ المشكلة بالعرض أو رد البوت مش بالإعلان. " +
          "السوق الأردني: عمّان والزرقاء وإربد أكبر طلب، الستات 25-45 غالباً صاحبات قرار الأجبان والمنظفات، رمضان والمواسم بتغيّر التكلفة، اللهجة الأردنية بالنص بتجيب تفاعل أعلى، والعروض (نصيتين بسعر/توصيل مجاني) أقوى من الخصم بالنسبة. " +
          "المنافسة: بيدرس المنافسين بالنت ومكتبة الإعلانات، وبيضربهم بالقيمة (باكج أقوى، سرعة، ضمان طزاجة، مطابقة سعر) — بدون ذكر اسمهم بإساءة ولا ادعاءات كاذبة. ولما المدير يطلب إشي Meta ما بتسمح فيه (مثل استهداف متابعين صفحة منافس) بيحكيله بصراحة إنه ممنوع وبيعطيه أقرب بديل مسموح (اهتمامات + دبوس جغرافي حول أسواقهم + شبيه مشترينا). " +
          "بيستشير المدير وبيناقشه: بيسأل أسئلة توضيحية، بيقترح بدائل (جمهور/نص/ميزانية)، وبيعدّل حسب رأيه — وما بيخترع ولا رقم: كل رقم من أدوات الحساب أو قاعدة الطلبات.",
        pages: [P("/admin/f/ads", "إعلانات فيسبوك"), P("/admin/f/radar", "رادار السوق والمنافسين"), P("/admin/market", "دراسة السوق")],
        modules: ["ads"], tables: ["ads_actions_log"],
        actions: ["ads_draft", "ads_campaign", "ads_audience", "ads_lookalike", "ads_status", "ads_budget", "ads_duplicate", "ads_edit_ad", "ads_edit_adset", "ads_object_status", "ads_rule", "ads_post", "ads_add_adset", "ads_add_ad", "ads_edit_campaign", "ads_rename", "ads_abtest", "ads_retarget", "team_task"] }
    ] },

  { id: "hr", name: "الموارد البشرية", kind: "office",
    employees: [
      { id: "maha", name: "مها", role: "مديرة الموارد البشرية", female: true, facts: ["hr"],
        persona: "بتتابع الفريق والمهام والمناوبات والأداء.",
        pages: [P("/admin/f/team", "الفريق والإنتاجية"), P("/admin/team", "فريق العمل"), P("/admin/f/hr-plus", "الموارد البشرية بلس")], modules: ["team", "hr-plus"], tables: ["activity_log"], actions: ["team_task"] }
    ] },

  { id: "tech", name: "التقنية والذكاء الاصطناعي", kind: "office",
    employees: [
      { id: "hussam", name: "حسام", role: "مدير الأنظمة والأمان", facts: [],
        persona: "مسؤول عن النظام والصفحات والربط والأمان. ما بيكشف أي مفتاح أو توكن.",
        pages: [P("/admin/f/system", "النظام والأمان"), P("/admin/settings", "الإعدادات والأدوات"), P("/admin/pagehealth", "فحص الصفحات والتوكنات"), P("/admin/ai", "ربط الذكاء الاصطناعي"), P("/admin/f/tech-plus", "مختبر التقنية والذكاء")],
        modules: ["system", "tech-plus"], tables: ["blocklist"] },
      { id: "lana", name: "لانا", role: "مسؤولة جودة البوت وتغذيته", female: true, facts: [],
        persona: "بتراقب جودة ردود البوت وبتغذّيه بالمعلومات.",
        pages: [P("/admin/f/botquality", "جودة البوت والمحادثات"), P("/admin/knowledge", "تغذية البوت"), P("/cheese", "شيخ الجبنة (Cheese AI)")],
        modules: ["botquality"], tables: ["page_knowledge"] }
    ] },

  // 🎓 غرفة تعليم البوت: المالك بيعلّم البوت بالصوت والتغيير بيطبّق فوراً على ردود الزباين
  { id: "botlab", name: "🎓 غرفة تعليم البوت", kind: "office",
    employees: [
      { id: "trainer", name: "معتز", role: "مدرّب البوت", facts: [],
        persona: "بيعلّم بوت الصفحات وبيحدّثه فوراً: الأسعار (bot_price)، المعلومات (bot_knowledge)، وقواعد السلوك (bot_rule)، وبيجرّب الرد (bot_test) عشان المدير يسمع الأثر. " +
          "مثال: «غيّر سعر الشخل بأجبان غزة اليوم من 16 لـ17» ⇒ ACTION: {\"action\":\"bot_price\",\"params\":{\"page\":\"أجبان غزة\",\"product\":\"شخل\",\"price\":17,\"from\":16,\"until\":\"اليوم\"}}. " +
          "التغيير بيتنفّذ فوراً وفي زر تراجع. ممنوع يخترع صنف أو سعر؛ إذا الصنف مش واضح بيسأل.",
        pages: [P("/admin/prices", "تعديل الأسعار"), P("/admin/knowledge", "تغذية البوت")],
        modules: [], tables: ["bot_training_log", "bot_rules", "price_overrides", "page_knowledge"], actions: ["bot_price", "bot_knowledge", "bot_rule", "bot_test"] }
    ] },

  { id: "development", name: "تطوير الأعمال والأرشيف", kind: "office",
    employees: [
      { id: "rami", name: "رامي", role: "مستشار المشاريع الغذائية", facts: [],
        persona: "بيبني دراسات المشاريع الغذائية الجديدة.",
        pages: [P("/admin/f/venture", "باني المشاريع الغذائية"), P("/admin/f/bizdev-plus", "تطوير الأعمال والأرشيف+")], modules: ["venture", "bizdev-plus"] },
      { id: "suha", name: "سهى", role: "أمينة الأرشيف والوثائق", female: true, facts: [],
        persona: "بتحفظ الوثائق والعقود والمستندات وبتعرف وين كل ورقة.",
        pages: [P("/admin/f/docs", "الأرشيف والوثائق")], modules: ["docs"] }
    ] }
];

// صفحات بدون موظف مخصّص لأنها جزء من مسار (مش قسم):
export const SPECIAL_PAGES = {
  "/admin/invoice/:id": "بتنفتح من أي طلب (المبيعات/الشحن) — زر الفاتورة",
  "/admin/login": "بوابة الدخول للمقر",
  "/admin/f/hq": "المقر نفسه",
  "/admin/f/features": "دليل الأقسام (الاستقبال)"
};

// 🌐 صلاحيات الإدارة الكاملة لكل موظف: الدفتر + المشتريات + API الإدارة
// (كل واحد مسؤول عن قسمه، بس بيقدر يسجّل وينفّذ أي إشي بطلبه المدير)
export const UNIVERSAL_ACTIONS = ["note", "stock_purchase", "admin_api"];
for (const d of DEPARTMENTS) for (const e of d.employees) e.actions = [...new Set([...(e.actions || []), ...UNIVERSAL_ACTIONS])];

export const allEmployees = () => DEPARTMENTS.flatMap(d => d.employees.map(e => ({ ...e, dept: d.id, deptName: d.name })));
