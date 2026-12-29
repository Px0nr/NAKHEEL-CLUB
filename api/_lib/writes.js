// التغييرات التي يقدر المساعد يجهّزها. لا شيء يتغيّر عند التجهيز: تُحفظ المعاينة وتُعرض على المدير،
// وتُنفَّذ فقط عند confirm_change بعد موافقته. كل تغيير يتبع منطق شاشة النظام نفسها حرفياً
// ويُعاد فحصه على أحدث البيانات لحظة التنفيذ.
import { S, ToolError } from "./schema.js";
import { TZ_OFFSET, todayTripoli, timeTripoli, money } from "./core.js";
import { findConflict } from "../../src/utils/reservations.js";
import { computeReversal } from "../../src/utils/invoiceReversal.js";
import { toWa } from "../../src/utils/format.js";

const PAY_IN = ["كاش", "بطاقة", "تحويل"];
const EXPENSE_CATS = ["أجار", "مرتبات", "كهرباء", "صيانة", "شراء موارد", "أخرى"];
const EXPENSE_PAY = ["نقداً", "تحويل", "بطاقة"];
const TYPE_NAME = { billiard: "بلياردو", tennis: "تنس طاولة", football: "ألعاب إلكترونية" };
const arr = (v) => (Array.isArray(v) ? v : []);
const fmt = (n) => money(n).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** نفس منطق شاشة الزبون: الدفعة تسدّد أقدم الفواتير الآجلة التي تغطيها بالكامل */
export function planPayment(customer, invoices, amount) {
  const open = arr(invoices)
    .filter(iv => (iv.customerId != null ? String(iv.customerId) === String(customer.id) : iv.customer === customer.name))
    .filter(iv => iv.pay === "آجل" && iv.status === "معلقة")
    .sort((a, b) => a.date.localeCompare(b.date));
  let remaining = amount;
  const settle = [];
  for (const inv of open) if (remaining >= inv.total) { remaining = money(remaining - inv.total); settle.push(inv); }
  return { settle, leftOnAccount: remaining };
}

const by = (ctx) => `${ctx.caller.userName} عبر ${ctx.caller.client}`;

export const WRITE_TOOLS = [
  {
    name: "record_customer_payment",
    title: "تسجيل قبض من زبون",
    group: "write", area: "customers",
    description: "Prepare recording money a customer paid toward their balance (like «استلام دفعة» on the customer's page): lowers what they owe, marks their oldest credit invoices that the amount fully covers as paid, and adds the payment to the treasury. Returns a preview to show the owner; nothing changes until confirm_change.",
    keys: ["customers", "invoices"],
    input: S.obj({
      customerId: S.id("The customer's id from find_customers or debts_report"),
      amount: S.num("Amount received in LYD", { minimum: 0.01 }),
      via: S.oneOf(PAY_IN, "How it was paid (default كاش)"),
    }, ["customerId", "amount"]),
    prepare(ctx, a, d) {
      const c = arr(d.customers).find(x => String(x.id) === String(a.customerId));
      if (!c) throw new ToolError("الزبون غير موجود. خوذ رقمه من find_customers.");
      const amount = money(a.amount);
      if (amount <= 0) throw new ToolError("أدخل مبلغاً صحيحاً.");
      if (amount > money(c.debt)) throw new ToolError(`المبلغ أكبر من دين الزبون (${fmt(c.debt)} د.ل).`);
      const plan = planPayment(c, d.invoices, amount);
      const via = a.via || "كاش";
      return {
        summary: `قبض ${fmt(amount)} د.ل ${via} من ${c.name}`,
        details: [
          { customer: c.name, owesNow: money(c.debt), owesAfter: money(c.debt - amount), via },
          ...(plan.settle.length ? [{ invoicesMarkedPaid: plan.settle.map(i => `${i.id} (${i.date}) ${fmt(i.total)}`) }] : []),
        ],
        warnings: plan.leftOnAccount > 0 && plan.settle.length === 0 ? ["المبلغ أقل من أقدم فاتورة آجلة، فينقص الدين فقط ولا تتحول أي فاتورة إلى مدفوعة (نفس طريقة النظام)."] : [],
        op: { customerId: c.id, amount, via, debtSeen: money(c.debt) },
      };
    },
    async apply(ctx, op, store) {
      const today = todayTripoli(new Date(ctx.now));
      let name; let settledIds = [];
      // 1) الزبون: أعد الفحص على أحدث رصيد
      await store.mutate("customers", (cs) => {
        const c = arr(cs).find(x => String(x.id) === String(op.customerId));
        if (!c) throw new ToolError("الزبون ما عادش موجود.");
        if (op.amount > money(c.debt)) throw new ToolError(`دين الزبون تغيّر وصار ${fmt(c.debt)} د.ل، أقل من المبلغ. جهّز التغيير من جديد.`);
        name = c.name;
        return cs.map(x => (x === c ? { ...x, debt: Math.max(0, money((x.debt || 0) - op.amount)) } : x));
      });
      // 2) الفواتير التي تغطيها الدفعة
      await store.mutate("invoices", (ivs) => {
        const plan = planPayment({ id: op.customerId, name }, ivs, op.amount);
        settledIds = plan.settle.map(i => i.id);
        if (!settledIds.length) return undefined;
        return ivs.map(x => (settledIds.includes(x.id) ? { ...x, status: "مدفوعة", paidAt: today, paidVia: op.via } : x));
      });
      // 3) سجل المدفوعات (يدخل الخزينة بيوم الاستلام وطريقته)
      await store.mutate("payments", (ps) => [{ id: "PY-" + ctx.now, date: today, kind: "قبض", party: name, via: op.via, amount: op.amount, by: by(ctx) }, ...arr(ps)]);
      return { done: true, customer: name, amount: op.amount, via: op.via, invoicesMarkedPaid: settledIds, note: "No receipt was printed; the owner can print one from the customer's page." };
    },
  },
  {
    name: "add_expense",
    title: "إضافة مصروف",
    group: "write", area: "expenses",
    description: "Prepare adding an expense (rent, salaries, electricity, maintenance, buying supplies, other). Employee advances are not done here: the owner records them in the app. Returns a preview; nothing changes until confirm_change.",
    keys: ["expenses"],
    input: S.obj({
      category: S.oneOf(EXPENSE_CATS, "Expense category"),
      description: S.str("What it was for", 200),
      amount: S.num("Amount in LYD", { minimum: 0.01 }),
      pay: S.oneOf(EXPENSE_PAY, "How it was paid (default نقداً)"),
      date: S.day("Date YYYY-MM-DD (default today)"),
    }, ["category", "description", "amount"]),
    prepare(ctx, a, d) {
      const amount = money(a.amount);
      const date = a.date || ctx.today;
      if (date > ctx.today) throw new ToolError("ما ينفعش مصروف بتاريخ في المستقبل.");
      const same = arr(d.expenses).filter(e => e.date === date && money(e.amount) === amount && e.cat === a.category);
      return {
        summary: `مصروف ${a.category}: ${a.description} — ${fmt(amount)} د.ل (${a.pay || "نقداً"}) بتاريخ ${date}`,
        details: [{ category: a.category, description: a.description, amount, pay: a.pay || "نقداً", date }],
        warnings: same.length ? [`فيه مصروف بنفس المبلغ والفئة في نفس اليوم: «${same[0].desc}». تأكد أنه مش مكرر.`] : [],
        op: { date, cat: a.category, desc: a.description, amount, pay: a.pay || "نقداً" },
      };
    },
    async apply(ctx, op, store) {
      let id;
      await store.mutate("expenses", (ex) => {
        const list = arr(ex);
        id = Math.max(0, ...list.map(x => Number(x.id) || 0)) + 1;
        return [{ id, date: op.date, cat: op.cat, desc: op.desc, amount: op.amount, pay: op.pay, by: by(ctx), empId: null, empName: null, dept: null, supplierId: null, supplierName: null, recurring: false }, ...list];
      });
      return { done: true, expenseId: id, ...op };
    },
  },
  {
    name: "create_reservation",
    title: "حجز طاولة مسبق",
    group: "write", area: "bookings",
    description: "Prepare a future reservation of a table or gaming device (like «حجز مسبق» on the bookings page). Take the table id from bookings_report or tables_now. Duration is 15, 30 or 60 minutes as in the app; the price is the table's hourly rate for that time, and the invoice is made when the customer checks in at the club. Returns a preview; nothing changes until confirm_change.",
    keys: ["tables", "bookings", "reservations", "customers"],
    input: S.obj({
      tableId: S.str("The table's id", 40),
      day: S.day("Day YYYY-MM-DD"),
      time: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", description: "Start time HH:MM, 24-hour, Tripoli time" },
      minutes: S.int("15, 30 or 60", { minimum: 15, maximum: 60 }),
      customerName: S.str("Customer's name", 80),
      customerId: S.id("The customer's id if registered (needed for credit)"),
      pay: S.oneOf(["كاش", "بطاقة", "تحويل", "آجل"], "How they will pay (default كاش; آجل needs a registered customer)"),
    }, ["tableId", "day", "time", "minutes", "customerName"]),
    prepare(ctx, a, d) {
      if (![15, 30, 60].includes(a.minutes)) throw new ToolError("المدة لازم تكون 15 أو 30 أو 60 دقيقة.");
      const t = arr(d.tables).find(x => String(x.id) === String(a.tableId));
      if (!t) throw new ToolError("الطاولة غير موجودة. خوذ رقمها من bookings_report.");
      const start = new Date(`${a.day}T${a.time}:00${TZ_OFFSET}`).getTime();
      if (isNaN(start) || start < ctx.now - 60000) throw new ToolError("اختر موعداً في المستقبل.");
      const cust = a.customerId !== undefined ? arr(d.customers).find(x => String(x.id) === String(a.customerId)) : null;
      if (a.customerId !== undefined && !cust) throw new ToolError("الزبون غير موجود. خوذ رقمه من find_customers.");
      const pay = a.pay || "كاش";
      if (pay === "آجل" && !cust) throw new ToolError("الحجز الآجل يحتاج زبوناً مسجلاً (customerId).");
      const end = start + a.minutes * 60000;
      const conflict = findConflict(t.id, start, end, { bookings: d.bookings || {}, reservations: arr(d.reservations) });
      if (conflict) throw new ToolError(`تعارض: ${t.name} محجوزة لـ${conflict.customer} الساعة ${timeTripoli(conflict.start)}. اختر موعداً آخر.`);
      const price = Math.round(t.rate * (a.minutes / 60) * 10) / 10;
      const name = cust ? cust.name : a.customerName;
      return {
        summary: `حجز ${TYPE_NAME[t.type] || t.type} — ${t.name} لـ${name} يوم ${a.day} الساعة ${a.time} لمدة ${a.minutes} دقيقة بسعر ${fmt(price)} د.ل (${pay})`,
        details: [{ table: t.name, type: TYPE_NAME[t.type] || t.type, customer: name, day: a.day, time: a.time, minutes: a.minutes, price, pay }],
        warnings: [],
        op: { tableId: t.id, tableName: t.name, type: t.type, customerName: name, customerId: cust ? cust.id : null, startAt: new Date(start).toISOString(), durationMin: a.minutes, rate: t.rate, price, pay },
      };
    },
    async apply(ctx, op, store) {
      const id = "RS-" + ctx.now;
      const { bookings } = await store.read(["bookings"]);
      await store.mutate("reservations", (rs) => {
        const list = arr(rs);
        const start = new Date(op.startAt).getTime();
        const c = findConflict(op.tableId, start, start + op.durationMin * 60000, { bookings: bookings || {}, reservations: list });
        if (c) throw new ToolError(`الطاولة انحجزت في الأثناء لـ${c.customer}. اختر موعداً آخر.`);
        return [...list, { id, tableId: op.tableId, tableName: op.tableName, type: op.type, customerName: op.customerName, customerId: op.customerId, startAt: op.startAt, durationMin: op.durationMin, rate: op.rate, price: op.price, pay: op.pay, status: "محجوز", createdAt: todayTripoli(new Date(ctx.now)), by: by(ctx) }];
      });
      return { done: true, reservationId: id, table: op.tableName, customer: op.customerName, at: `${todayTripoli(new Date(op.startAt))} ${timeTripoli(op.startAt)}`, price: op.price };
    },
  },
];

const findById = (list, id, what) => {
  const x = arr(list).find(y => String(y.id) === String(id));
  if (!x) throw new ToolError(`${what} غير موجود. ابحث عنه أولاً بأدوات البحث.`);
  return x;
};
const STATUS_NAME = { active: "نشط", limited: "محدود", inactive: "غير نشط" };

// ── إضافة ────────────────────────────────────────────────────────────
WRITE_TOOLS.push({
  name: "add_customer",
  title: "إضافة زبون",
  group: "write", area: "customers",
  description: "Prepare adding a new customer with a name and phone (like «زبون جديد»). Old debts from before the system are not added here; the manager does that in the app. Returns a preview; nothing changes until confirm_change.",
  keys: ["customers"],
  input: S.obj({ name: S.str("Customer's name", 80), phone: S.str("Phone number", 30) }, ["name"]),
  prepare(ctx, a, d) {
    const same = arr(d.customers).filter(c => String(c.name || "").trim() === a.name || (a.phone && String(c.phone || "").replace(/\D/g, "") === a.phone.replace(/\D/g, "")));
    return {
      summary: `زبون جديد: ${a.name}${a.phone ? ` — ${a.phone}` : ""}`,
      details: [{ name: a.name, phone: a.phone || null }],
      warnings: same.length ? [`فيه زبون بنفس الاسم أو الرقم: ${same.slice(0, 3).map(c => `${c.name} (${c.id})`).join("، ")}.`] : [],
      op: { name: a.name, phone: a.phone || "" },
    };
  },
  async apply(ctx, op, store) {
    let id;
    await store.mutate("customers", (cs) => {
      const list = arr(cs);
      id = Math.max(0, ...list.map(x => Number(x.id) || 0)) + 1;
      return [...list, { id, name: op.name, phone: op.phone, wa: toWa(op.phone), invoices: 0, total: 0, debt: 0, points: 0, last: todayTripoli(new Date(ctx.now)), tier: "جديد" }];
    });
    return { done: true, customerId: id, name: op.name };
  },
});

// ── تعديل ────────────────────────────────────────────────────────────
WRITE_TOOLS.push(
  {
    name: "update_product_price",
    title: "تعديل سعر أو حد صنف",
    group: "edit", area: "stock",
    description: "Prepare changing a product's selling price, pack price, minimum stock level or status (active / limited / inactive), like editing it on the products page. A price change is written to the system's activity log. Buying prices come from purchases and are not changed here. Returns a preview; nothing changes until confirm_change.",
    keys: ["products"],
    input: S.obj({
      productId: S.id("The product's id from find_products"),
      sell: S.num("New selling price per piece", { minimum: 0 }),
      sellPack: S.num("New price per pack", { minimum: 0 }),
      min: S.int("New minimum stock level", { minimum: 0 }),
      status: S.oneOf(["active", "limited", "inactive"], "Product status"),
    }, ["productId"]),
    prepare(ctx, a, d) {
      const p = findById(d.products, a.productId, "الصنف");
      const ch = [];
      if (a.sell !== undefined && money(a.sell) !== money(p.sell)) ch.push({ field: "سعر البيع", from: p.sell, to: money(a.sell) });
      if (a.sellPack !== undefined && money(a.sellPack) !== money(p.sellPack)) ch.push({ field: "سعر العلبة", from: p.sellPack || 0, to: money(a.sellPack) });
      if (a.min !== undefined && a.min !== p.min) ch.push({ field: "الحد الأدنى", from: p.min, to: a.min });
      if (a.status !== undefined && a.status !== p.status) ch.push({ field: "الحالة", from: STATUS_NAME[p.status] || p.status, to: STATUS_NAME[a.status] });
      if (!ch.length) throw new ToolError("ما فيش أي تغيير عن القيم الحالية.");
      const warnings = [];
      if (a.sell !== undefined && p.buy && money(a.sell) < money(p.buy)) warnings.push(`سعر البيع الجديد أقل من سعر الشراء (${fmt(p.buy)}).`);
      return {
        summary: `تعديل «${p.name}»: ${ch.map(c => `${c.field} ${c.from} ← ${c.to}`).join("، ")}`,
        details: ch, warnings,
        op: { productId: p.id, sell: a.sell, sellPack: a.sellPack, min: a.min, status: a.status },
      };
    },
    async apply(ctx, op, store) {
      let audit = null; let name;
      await store.mutate("products", (ps) => {
        const p = findById(ps, op.productId, "الصنف");
        name = p.name;
        if (op.sell !== undefined && money(op.sell) !== money(p.sell)) audit = `${p.name}: ${fmt(p.sell)} ← ${fmt(op.sell)} د.ل`;
        return ps.map(x => (x === p ? {
          ...x,
          ...(op.sell !== undefined ? { sell: money(op.sell) } : {}),
          ...(op.sellPack !== undefined ? { sellPack: money(op.sellPack) } : {}),
          ...(op.min !== undefined ? { min: op.min } : {}),
          ...(op.status !== undefined ? { status: op.status } : {}),
        } : x));
      });
      if (audit) await store.mutate("auditLog", (al) => [{ id: "AU-" + ctx.now + "p", date: todayTripoli(new Date(ctx.now)), by: by(ctx), type: "تعديل سعر", detail: audit }, ...arr(al)]);
      return { done: true, product: name };
    },
  },
  {
    name: "update_customer",
    title: "تعديل بيانات زبون",
    group: "edit", area: "customers",
    description: "Prepare changing a customer's name or phone, like editing them on the customers page. Their balance and invoices stay as they are. Returns a preview; nothing changes until confirm_change.",
    keys: ["customers"],
    input: S.obj({ customerId: S.id("The customer's id"), name: S.str("New name", 80), phone: S.str("New phone", 30) }, ["customerId"]),
    prepare(ctx, a, d) {
      const c = findById(d.customers, a.customerId, "الزبون");
      const ch = [];
      if (a.name && a.name !== c.name) ch.push({ field: "الاسم", from: c.name, to: a.name });
      if (a.phone !== undefined && a.phone !== c.phone) ch.push({ field: "الهاتف", from: c.phone || "—", to: a.phone });
      if (!ch.length) throw new ToolError("ما فيش أي تغيير عن البيانات الحالية.");
      return { summary: `تعديل بيانات ${c.name}: ${ch.map(x => `${x.field} ${x.from} ← ${x.to}`).join("، ")}`, details: ch, warnings: [], op: { customerId: c.id, name: a.name, phone: a.phone } };
    },
    async apply(ctx, op, store) {
      await store.mutate("customers", (cs) => {
        const c = findById(cs, op.customerId, "الزبون");
        return cs.map(x => (x === c ? { ...x, ...(op.name ? { name: op.name } : {}), ...(op.phone !== undefined ? { phone: op.phone, wa: toWa(op.phone) } : {}) } : x));
      });
      return { done: true, customerId: op.customerId };
    },
  },
  {
    name: "edit_expense",
    title: "تعديل مصروف",
    group: "edit", area: "expenses",
    description: "Prepare correcting an expense already recorded (amount, description, category, date or payment method). Take its id from expenses_report. Employee advances are not edited here. Returns a preview; nothing changes until confirm_change.",
    keys: ["expenses"],
    input: S.obj({
      expenseId: S.id("The expense's id from expenses_report"),
      amount: S.num("New amount", { minimum: 0.01 }),
      description: S.str("New description", 200),
      category: S.oneOf(EXPENSE_CATS, "New category"),
      date: S.day("New date"),
      pay: S.oneOf(EXPENSE_PAY, "New payment method"),
    }, ["expenseId"]),
    prepare(ctx, a, d) {
      const e = findById(d.expenses, a.expenseId, "المصروف");
      if (e.cat === "سلفة موظف") throw new ToolError("سلف الموظفين تُعدَّل من النظام نفسه.");
      if (a.date && a.date > ctx.today) throw new ToolError("ما ينفعش تاريخ في المستقبل.");
      const map = { amount: ["المبلغ", e.amount], description: ["الوصف", e.desc], category: ["الفئة", e.cat], date: ["التاريخ", e.date], pay: ["الدفع", e.pay] };
      const ch = Object.entries(map).filter(([k, [, old]]) => a[k] !== undefined && a[k] !== old).map(([k, [f, old]]) => ({ field: f, from: old, to: a[k] }));
      if (!ch.length) throw new ToolError("ما فيش أي تغيير عن المصروف الحالي.");
      return { summary: `تعديل مصروف «${e.desc}»: ${ch.map(x => `${x.field} ${x.from} ← ${x.to}`).join("، ")}`, details: ch, warnings: [], op: { expenseId: e.id, amount: a.amount, desc: a.description, cat: a.category, date: a.date, pay: a.pay } };
    },
    async apply(ctx, op, store) {
      await store.mutate("expenses", (ex) => {
        const e = findById(ex, op.expenseId, "المصروف");
        return ex.map(x => (x === e ? { ...x, ...(op.amount !== undefined ? { amount: money(op.amount) } : {}), ...(op.desc ? { desc: op.desc } : {}), ...(op.cat ? { cat: op.cat } : {}), ...(op.date ? { date: op.date } : {}), ...(op.pay ? { pay: op.pay } : {}) } : x));
      });
      return { done: true, expenseId: op.expenseId };
    },
  },
  {
    name: "cancel_reservation",
    title: "إلغاء حجز مسبق",
    group: "edit", area: "bookings",
    description: "Prepare cancelling a future reservation at the customer's request, like «إلغاء» on the bookings page: it is removed and recorded in the cancellations log. Take its id from bookings_report. Returns a preview; nothing changes until confirm_change.",
    keys: ["reservations"],
    input: S.obj({ reservationId: S.str("The reservation's id from bookings_report", 40), reason: S.oneOf(["إلغاء بطلب الزبون", "عدم حضور"], "Why (default إلغاء بطلب الزبون)") }, ["reservationId"]),
    prepare(ctx, a, d) {
      const r = arr(d.reservations).find(x => x.id === a.reservationId && x.status === "محجوز");
      if (!r) throw new ToolError("الحجز غير موجود أو تم من قبل.");
      const reason = a.reason || "إلغاء بطلب الزبون";
      return {
        summary: `إلغاء حجز ${r.tableName} لـ${r.customerName} يوم ${todayTripoli(new Date(r.startAt))} الساعة ${timeTripoli(r.startAt)} (${reason})`,
        details: [{ table: r.tableName, customer: r.customerName, reason }], warnings: [],
        op: { reservationId: r.id, reason },
      };
    },
    async apply(ctx, op, store) {
      let r;
      await store.mutate("reservations", (rs) => {
        r = arr(rs).find(x => x.id === op.reservationId && x.status === "محجوز");
        if (!r) throw new ToolError("الحجز ما عادش موجود (يمكن بدأ أو انلغى من النظام).");
        return rs.filter(x => x.id !== op.reservationId);
      });
      await store.mutate("cancellations", (cs) => [{ id: "CN-" + ctx.now, by: by(ctx), date: todayTripoli(new Date(ctx.now)), customer: r.customerName, resType: r.type, resName: r.tableName, reason: op.reason, note: "حجز مسبق" }, ...arr(cs)]);
      return { done: true, cancelled: op.reservationId };
    },
  },
);

// ── حذف وإلغاء ───────────────────────────────────────────────────────
WRITE_TOOLS.push(
  {
    name: "delete_expense",
    selfAudit: true,
    title: "حذف مصروف",
    group: "delete", area: "expenses",
    description: "Prepare deleting an expense recorded by mistake (it is removed for good, like 🗑 on the expenses page). Employee advances are not deleted here. Returns a preview; nothing changes until confirm_change.",
    keys: ["expenses"],
    input: S.obj({ expenseId: S.id("The expense's id from expenses_report") }, ["expenseId"]),
    prepare(ctx, a, d) {
      const e = findById(d.expenses, a.expenseId, "المصروف");
      if (e.cat === "سلفة موظف") throw new ToolError("سلف الموظفين تُحذف من النظام نفسه.");
      return { summary: `حذف مصروف «${e.desc}» — ${fmt(e.amount)} د.ل بتاريخ ${e.date} نهائياً`, details: [{ category: e.cat, description: e.desc, amount: e.amount, date: e.date }], warnings: ["الحذف نهائي ولا يمكن التراجع عنه."], op: { expenseId: e.id, desc: e.desc, amount: e.amount } };
    },
    async apply(ctx, op, store) {
      await store.mutate("expenses", (ex) => {
        findById(ex, op.expenseId, "المصروف");
        return ex.filter(x => String(x.id) !== String(op.expenseId));
      });
      await store.mutate("auditLog", (al) => [{ id: "AU-" + ctx.now + "x", date: todayTripoli(new Date(ctx.now)), by: by(ctx), type: "حذف مصروف", detail: `${op.desc} — ${fmt(op.amount)} د.ل` }, ...arr(al)]);
      return { done: true, deleted: op.expenseId };
    },
  },
  {
    name: "cancel_invoice",
    selfAudit: true,
    title: "إلغاء فاتورة",
    group: "delete", area: "sales",
    description: "Prepare cancelling an invoice, exactly like «إلغاء» on the sales page: the stock it took is put back, any credit, total and loyalty points it added to the customer are taken off, and the invoice stays in the records marked ملغاة. Invoices are never deleted from here. Returns a preview; nothing changes until confirm_change.",
    keys: ["invoices"],
    input: S.obj({ invoiceId: S.str("The invoice number", 40) }, ["invoiceId"]),
    prepare(ctx, a, d) {
      const inv = arr(d.invoices).find(x => x.id === a.invoiceId);
      if (!inv) throw new ToolError("الفاتورة غير موجودة. ابحث بـ find_invoices.");
      if (inv.status === "ملغاة") throw new ToolError("الفاتورة ملغاة من قبل.");
      const plan = computeReversal(inv);
      const warnings = ["الفاتورة تبقى في السجل بحالة «ملغاة» وتخرج من الإيراد."];
      if (plan.approximate) warnings.push("فاتورة قديمة بلا تفصيل عدد القطع، فالكمية المُعادة للمخزون قد تكون تقريبية — راجع المخزون بعدها.");
      if (inv.pay === "آجل" && inv.status === "مدفوعة") warnings.push("هذه فاتورة آجلة سدّدها الزبون: الإلغاء لا يرجّع له فلوسه، ترجيعها يدوي.");
      return {
        summary: `إلغاء الفاتورة ${inv.id} — ${inv.customer} — ${fmt(inv.total)} د.ل`,
        details: [{ invoice: inv.id, date: inv.date, customer: inv.customer, total: inv.total, stockBack: Object.keys(plan.stock).length, customerChange: plan.customer ? { debt: plan.customer.debtDelta, points: plan.customer.pointsDelta } : null }],
        warnings,
        op: { invoiceId: inv.id },
      };
    },
    async apply(ctx, op, store) {
      let inv;
      await store.mutate("invoices", (ivs) => {
        inv = arr(ivs).find(x => x.id === op.invoiceId);
        if (!inv) throw new ToolError("الفاتورة ما عادش موجودة.");
        if (inv.status === "ملغاة") throw new ToolError("الفاتورة انلغت من النظام في الأثناء؛ ما تم شي.");
        return ivs.map(x => (x.id === op.invoiceId ? { ...x, status: "ملغاة" } : x));
      });
      // نفس عكس الأثر الذي تديره شاشة المبيعات (utils/invoiceReversal.js)
      const plan = computeReversal(inv);
      if (Object.keys(plan.stock).length) {
        await store.mutate("products", (ps) => arr(ps).map(p => {
          const pieces = plan.stock[p.id];
          return pieces && p.stock !== null && p.stock !== undefined ? { ...p, stock: p.stock + pieces } : p;
        }));
      }
      if (plan.customer) {
        const adj = plan.customer;
        await store.mutate("customers", (cs) => arr(cs).map(c => (String(c.id) === String(adj.id) ? {
          ...c,
          debt: Math.max(0, (c.debt || 0) + adj.debtDelta), total: Math.max(0, (c.total || 0) + adj.totalDelta),
          invoices: Math.max(0, (c.invoices || 0) + adj.invoicesDelta), points: Math.max(0, (c.points || 0) + adj.pointsDelta),
        } : c)));
      }
      await store.mutate("auditLog", (al) => [{ id: "AU-" + ctx.now + "i", date: todayTripoli(new Date(ctx.now)), by: by(ctx), type: "إلغاء فاتورة", detail: `#${inv.id} — ${inv.customer} — ${fmt(inv.total)} د.ل` }, ...arr(al)]);
      return { done: true, cancelled: inv.id, stockReturned: plan.stock, approximate: plan.approximate };
    },
  },
  {
    name: "delete_customer",
    selfAudit: true,
    title: "حذف زبون",
    group: "delete", area: "customers",
    description: "Prepare deleting a customer who owes nothing, like 🗑 on the customers page. Their past invoices stay in the records. A customer with a balance cannot be deleted. Returns a preview; nothing changes until confirm_change.",
    keys: ["customers"],
    input: S.obj({ customerId: S.id("The customer's id") }, ["customerId"]),
    prepare(ctx, a, d) {
      const c = findById(d.customers, a.customerId, "الزبون");
      if ((c.debt || 0) > 0) throw new ToolError(`ما ينفعش يُحذف زبون عليه دين (${fmt(c.debt)} د.ل). حصّل الدين أولاً.`);
      return { summary: `حذف الزبون «${c.name}» نهائياً`, details: [{ customer: c.name, phone: c.phone, invoices: c.invoices || 0 }], warnings: ["الحذف نهائي. فواتيره السابقة تبقى في السجل بلا ربط بزبون."], op: { customerId: c.id, name: c.name } };
    },
    async apply(ctx, op, store) {
      await store.mutate("customers", (cs) => {
        const c = findById(cs, op.customerId, "الزبون");
        if ((c.debt || 0) > 0) throw new ToolError("الزبون صار عليه دين في الأثناء؛ ما انحذفش.");
        return cs.filter(x => x !== c);
      });
      await store.mutate("auditLog", (al) => [{ id: "AU-" + ctx.now + "c", date: todayTripoli(new Date(ctx.now)), by: by(ctx), type: "حذف زبون", detail: op.name }, ...arr(al)]);
      return { done: true, deleted: op.name };
    },
  },
);

/** المبلغ الذي تجهّزه العملية (لحد «أكبر مبلغ» في الإعدادات) */
export function amountOf(op) {
  return typeof op?.amount === "number" ? op.amount : null;
}
