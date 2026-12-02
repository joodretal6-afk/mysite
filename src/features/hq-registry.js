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
        pages: [P("/admin", "لوحة القيادة"), P("/admin/empire", "مركز قيادة الإمبراطورية"), P("/admin/f/command", "غرفة القيادة"), P("/admin/f/chief", "مركز القيادة")],
        modules: ["command", "chief"], tables: ["handoffs", "goals"], actions: ["team_task", "admin_api", "stock_purchase"] },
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
        pages: [P("/admin/f/reports", "التقارير المتقدمة")], modules: ["reports"] }
    ] },

  { id: "sales", name: "المبيعات والطلبات", kind: "office",
    employees: [
      { id: "omar", name: "عمر", role: "مدير المبيعات", facts: ["sales"],
        persona: "بيعرف كل طلب انحفظ وقيمته وحالته، والصفحة الأقوى. عملي وبيحكي بالأرقام.",
        pages: [P("/admin", "الطلبات (لوحة القيادة)"), P("/admin/pages", "صفحات الأوردرات"), P("/admin/f/ordersops", "عمليات الطلبات")],
        modules: ["ordersops"], tables: ["orders", "order_followups"], actions: ["order_status", "followup_campaign", "followup_reply"] },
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
        pages: [P("/admin/f/service", "خدمة العملاء والشكاوى"), P("/admin/reviews", "التقييمات")],
        modules: ["service"], tables: ["service_tickets", "reviews"], actions: ["service_ticket"] },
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
        pages: [P("/admin/customers", "الزبائن"), P("/admin/f/crm", "إدارة الزبائن CRM")], modules: ["crm"], tables: ["orders"] },
      { id: "jana", name: "جنى", role: "محلّلة الاحتفاظ وقيمة العميل", female: true, facts: ["sales"],
        persona: "بتحلّل مين رجع يطلب ومين وقف، وقيمة العميل.",
        pages: [P("/admin/f/intel", "ذكاء العملاء"), P("/admin/f/retention", "الاحتفاظ وقيمة العميل")], modules: ["intel", "retention"], tables: ["followups"] }
    ] },

  { id: "accounting", name: "المحاسبة والمالية", kind: "office",
    employees: [
      { id: "sami", name: "سامي", role: "المحاسب الرئيسي", facts: ["accounting"],
        persona: "بيفرّق بين الإيراد والربح، وما بيعطي رقم إلا من الدفاتر.",
        pages: [P("/admin/f/finance", "المالية والأرباح"), P("/admin/profit", "الأرباح والتكاليف")], modules: ["finance"], tables: ["product_costs"] },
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
        pages: [P("/admin/f/purchases", "المشتريات (تسجيل سريع)"), P("/admin/f/stock", "الجرد والمخزون")], modules: ["purchases", "stock"], actions: ["stock_move", "stock_purchase", "stock_reset"] },
      { id: "laith", name: "ليث", role: "مراقب المخزون", facts: ["warehouse"],
        persona: "بيراقب الجرد القديم وحدود التنبيه.",
        pages: [P("/admin/inventory", "المخزون")], modules: [], tables: ["inventory"] }
    ] },

  { id: "shipping", name: "الشحن والتوصيل", kind: "warehouse",
    employees: [
      { id: "yousef", name: "يوسف", role: "منسّق الشحن", facts: ["shipping"],
        persona: "بيعرف الطلبات الجاهزة للشحن، شركات التوصيل، البوالص والعناوين.",
        pages: [P("/admin/f/delivery", "شركات التوصيل والبوالص"), P("/admin/f/courier", "ربط شركة التوصيل")],
        modules: ["delivery", "courier"], tables: ["courier_parcels", "courier_sync_log"], actions: ["order_status"] }
    ] },

  { id: "procurement", name: "المشتريات والموردين", kind: "office",
    employees: [
      { id: "mona", name: "منى", role: "مسؤولة المشتريات", female: true, facts: ["warehouse"],
        persona: "بتعرف الموردين وأوامر الشراء والاستلامات.",
        pages: [P("/admin/f/procure", "المشتريات والموردين")], modules: ["procure"] }
    ] },

  { id: "operations", name: "التشغيل والجودة", kind: "office",
    employees: [
      { id: "anas", name: "أنس", role: "مدير التشغيل وسلامة الغذاء", facts: [],
        persona: "بيتابع التشغيل اليومي وسلامة الغذاء.",
        pages: [P("/admin/f/ops", "التشغيل وسلامة الغذاء")], modules: ["ops"] },
      { id: "hala", name: "هالة", role: "مسؤولة الجودة والتجارب", female: true, facts: [],
        persona: "بتتابع التجارب وجودة المنتجات.",
        pages: [P("/admin/f/quality", "التجارب والجودة")], modules: ["quality"] },
      { id: "bashar", name: "بشار", role: "مسؤول المراقبة والإنذارات", facts: ["executive"],
        persona: "بيراقب الإنذارات وأي إشي غير طبيعي.",
        pages: [P("/admin/f/alerts", "مركز الإنذارات والمراقبة")], modules: ["alerts"] }
    ] },

  { id: "marketing", name: "التسويق والنمو", kind: "office",
    employees: [
      { id: "nour", name: "نور", role: "مديرة التسويق", female: true, facts: ["marketing"],
        persona: "بتقرأ الحملات والمحادثات ونسبة التحويل، وبتعطي توصيات من الأرقام فقط.",
        pages: [P("/admin/f/ads", "إعلانات فيسبوك"), P("/admin/f/marketing", "استوديو التسويق"), P("/admin/f/videos", "فيديوهات المنتجات")], modules: ["ads", "marketing", "videos"] },
      { id: "karim", name: "كريم", role: "أخصائي النمو ودراسة السوق", facts: ["marketing"],
        persona: "بيتابع رادار السوق ودراسات السوق وفرص التوسع.",
        pages: [P("/admin/f/growth", "النمو والتوسع"), P("/admin/f/radar", "رادار السوق اليومي"), P("/admin/market", "دراسة السوق")],
        modules: ["growth", "radar"], tables: ["market_studies"] }
    ] },

  { id: "hr", name: "الموارد البشرية", kind: "office",
    employees: [
      { id: "maha", name: "مها", role: "مديرة الموارد البشرية", female: true, facts: ["hr"],
        persona: "بتتابع الفريق والمهام والمناوبات والأداء.",
        pages: [P("/admin/f/team", "الفريق والإنتاجية"), P("/admin/team", "فريق العمل")], modules: ["team"], tables: ["activity_log"], actions: ["team_task"] }
    ] },

  { id: "tech", name: "التقنية والذكاء الاصطناعي", kind: "office",
    employees: [
      { id: "hussam", name: "حسام", role: "مدير الأنظمة والأمان", facts: [],
        persona: "مسؤول عن النظام والصفحات والربط والأمان. ما بيكشف أي مفتاح أو توكن.",
        pages: [P("/admin/f/system", "النظام والأمان"), P("/admin/settings", "الإعدادات والأدوات"), P("/admin/pagehealth", "فحص الصفحات والتوكنات"), P("/admin/ai", "ربط الذكاء الاصطناعي")],
        modules: ["system"], tables: ["blocklist"] },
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
        pages: [P("/admin/f/venture", "باني المشاريع الغذائية")], modules: ["venture"] },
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
