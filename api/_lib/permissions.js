// إعدادات ربط المساعد التي يختارها المدير من شاشة الإعدادات في النظام (المفتاح "__mcp_settings").
// القراءة مفتوحة افتراضياً، الإضافة مفتوحة، أما التعديل والحذف فمقفولان حتى يفتحهما المدير.
// كل تغيير — مهما كان نوعه — يبقى معاينة لا تُنفَّذ إلا بعد موافقة المدير في المحادثة.
export const SETTINGS_KEY = "__mcp_settings";

/** مجموعات الأدوات بحسب أثرها */
export const GROUPS = {
  read: "القراءة",
  write: "الإضافة (قبض، مصروف، حجز، زبون جديد)",
  edit: "التعديل (أسعار، بيانات زبون، مصروف، إلغاء حجز)",
  delete: "الحذف والإلغاء (حذف مصروف أو زبون، إلغاء فاتورة)",
};

/** أقسام البيانات — قسم مقفول يخفي أدواته ومعلوماته من المساعد */
export const AREAS = {
  sales: "المبيعات والفواتير",
  bookings: "الطاولات والحجوزات",
  customers: "الزبائن والديون",
  stock: "الأصناف والمخزون",
  expenses: "المصاريف",
  treasury: "الخزينة",
  suppliers: "الموردون",
  staff: "الموظفون والمرتبات",
  rentals: "تأجير الأجهزة",
};

export const DEFAULTS = {
  enabled: true,
  groups: { read: true, write: true, edit: false, delete: false },
  areas: Object.fromEntries(Object.keys(AREAS).map(k => [k, true])),
  tools: {},           // أداة بعينها مقفولة: { tool_name: false }
  maxAmount: null,     // أكبر مبلغ يقدر المساعد يجهّزه في عملية واحدة (null = بلا حد)
  dailyLimit: 500,     // أقصى عدد طلبات في اليوم
};

const bool = (v, d) => (typeof v === "boolean" ? v : d);
const num = (v, d, min, max) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : d);

/** يقرأ الإعدادات المحفوظة فوق الافتراضية، ويتجاهل أي قيمة بشكل غير صحيح */
export function readSettings(v) {
  const o = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  const g = o.groups && typeof o.groups === "object" ? o.groups : {};
  const a = o.areas && typeof o.areas === "object" ? o.areas : {};
  const t = o.tools && typeof o.tools === "object" ? o.tools : {};
  return {
    enabled: bool(o.enabled, DEFAULTS.enabled),
    groups: Object.fromEntries(Object.keys(GROUPS).map(k => [k, bool(g[k], DEFAULTS.groups[k])])),
    areas: Object.fromEntries(Object.keys(AREAS).map(k => [k, bool(a[k], true)])),
    tools: Object.fromEntries(Object.entries(t).filter(([, x]) => x === false)),
    maxAmount: o.maxAmount === null || o.maxAmount === undefined ? null : num(o.maxAmount, null, 0, 1e9),
    dailyLimit: num(o.dailyLimit, DEFAULTS.dailyLimit, 1, 100000),
  };
}

/**
 * هل يُسمح بالأداة لهذا الربط؟ الشروط كلها معاً: الربط شغّال، مجموعتها مفتوحة، قسمها مفتوح،
 * الأداة نفسها غير مقفولة، والمدير وافق على التغييرات عند الربط (للأدوات غير القراءة).
 */
export function allowed(tool, settings, caller) {
  if (!settings.enabled) return false;
  const group = tool.group || "read";
  if (!settings.groups[group]) return false;
  if (group !== "read" && !caller.canWrite) return false;
  if (tool.area && !settings.areas[tool.area]) return false;
  if (settings.tools[tool.name] === false) return false;
  return true;
}

/** لماذا الأداة غير متاحة، بكلام يفهمه المدير */
export function whyNot(tool, settings, caller) {
  const where = "من الإعدادات ← الأمان ← «ربط Claude و ChatGPT» في نظام النادي";
  if (!settings.enabled) return `ربط المساعد موقوف ${where}.`;
  const group = tool.group || "read";
  if (group !== "read" && !caller.canWrite) return "هذا الربط للقراءة فقط. لو تبي المساعد يجهّز تغييرات، احذف الربط وأعده واختر «يقدر يجهّز تغييرات».";
  if (!settings.groups[group]) return `«${GROUPS[group]}» مقفولة. المدير يقدر يفتحها ${where}.`;
  if (tool.area && !settings.areas[tool.area]) return `قسم «${AREAS[tool.area]}» مقفول على المساعد. المدير يقدر يفتحه ${where}.`;
  return `أداة «${tool.title}» مقفولة. المدير يقدر يفتحها ${where}.`;
}

/** قائمة الأدوات كما تظهر في شاشة الإعدادات (يتحقق الاختبار أنها مطابقة للأدوات الفعلية) */
export const TOOL_CATALOG = [
  { name: "club_overview", title: "نظرة على النادي", group: "read" },
  { name: "sales_report", title: "تقرير المبيعات", group: "read", area: "sales" },
  { name: "find_invoices", title: "البحث في الفواتير", group: "read", area: "sales" },
  { name: "invoice_details", title: "تفاصيل فاتورة", group: "read", area: "sales" },
  { name: "tables_now", title: "الطاولات الآن", group: "read", area: "bookings" },
  { name: "bookings_report", title: "تقرير الحجوزات", group: "read", area: "bookings" },
  { name: "debts_report", title: "ديون الزبائن", group: "read", area: "customers" },
  { name: "find_customers", title: "البحث عن زبون", group: "read", area: "customers" },
  { name: "customer_account", title: "كشف حساب زبون", group: "read", area: "customers" },
  { name: "stock_report", title: "المخزون", group: "read", area: "stock" },
  { name: "find_products", title: "البحث عن صنف", group: "read", area: "stock" },
  { name: "expenses_report", title: "المصاريف", group: "read", area: "expenses" },
  { name: "treasury_report", title: "الخزينة", group: "read", area: "treasury" },
  { name: "suppliers_report", title: "الموردون", group: "read", area: "suppliers" },
  { name: "staff_report", title: "الموظفون والمرتبات", group: "read", area: "staff" },
  { name: "rentals_report", title: "تأجير الأجهزة", group: "read", area: "rentals" },
  { name: "activity_log", title: "سجل النشاط", group: "read" },
  { name: "record_customer_payment", title: "تسجيل قبض من زبون", group: "write", area: "customers" },
  { name: "add_expense", title: "إضافة مصروف", group: "write", area: "expenses" },
  { name: "create_reservation", title: "حجز طاولة مسبق", group: "write", area: "bookings" },
  { name: "add_customer", title: "إضافة زبون", group: "write", area: "customers" },
  { name: "update_product_price", title: "تعديل سعر أو حد صنف", group: "edit", area: "stock" },
  { name: "update_customer", title: "تعديل بيانات زبون", group: "edit", area: "customers" },
  { name: "edit_expense", title: "تعديل مصروف", group: "edit", area: "expenses" },
  { name: "cancel_reservation", title: "إلغاء حجز مسبق", group: "edit", area: "bookings" },
  { name: "delete_expense", title: "حذف مصروف", group: "delete", area: "expenses" },
  { name: "cancel_invoice", title: "إلغاء فاتورة", group: "delete", area: "sales" },
  { name: "delete_customer", title: "حذف زبون", group: "delete", area: "customers" },
];

/** وصف التغييرات بين إعدادين، لسجل التعديلات في النظام */
export function describeChanges(before, after) {
  const a = readSettings(before); const b = readSettings(after);
  const onOff = (v) => (v ? "مفتوح" : "مقفول");
  const out = [];
  if (a.enabled !== b.enabled) out.push(`الربط: ${onOff(b.enabled)}`);
  for (const k of Object.keys(GROUPS)) if (a.groups[k] !== b.groups[k]) out.push(`${GROUPS[k].split(" (")[0]}: ${onOff(b.groups[k])}`);
  for (const k of Object.keys(AREAS)) if (a.areas[k] !== b.areas[k]) out.push(`${AREAS[k]}: ${onOff(b.areas[k])}`);
  for (const t of TOOL_CATALOG) if ((a.tools[t.name] !== false) !== (b.tools[t.name] !== false)) out.push(`${t.title}: ${onOff(b.tools[t.name] !== false)}`);
  if (a.maxAmount !== b.maxAmount) out.push(`أكبر مبلغ: ${b.maxAmount ?? "بلا حد"}`);
  if (a.dailyLimit !== b.dailyLimit) out.push(`حد الطلبات اليومي: ${b.dailyLimit}`);
  return out;
}
