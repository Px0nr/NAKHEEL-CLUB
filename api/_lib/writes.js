// التغييرات التي يقدر المساعد يجهّزها. لا شيء يتغيّر عند التجهيز: تُحفظ المعاينة وتُعرض على المدير،
// وتُنفَّذ فقط عند confirm_change بعد موافقته. كل تغيير يتبع منطق شاشة النظام نفسها حرفياً
// ويُعاد فحصه على أحدث البيانات لحظة التنفيذ.
import { S, ToolError } from "./schema.js";
import { TZ_OFFSET, todayTripoli, timeTripoli, money } from "./core.js";
import { findConflict } from "../../src/utils/reservations.js";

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
