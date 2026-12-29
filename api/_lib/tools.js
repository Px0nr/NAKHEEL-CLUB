// ما يقدر المساعد يقرأه من نظام نادي النخيل. كل أداة تقرأ مجموعات البيانات نفسها التي تعرضها
// شاشات النظام، وتحسب بنفس تعريفات النظام (الإيراد = الفواتير المدفوعة بتاريخها، صافي الربح =
// الإيراد − تكلفة البضاعة − الإتلاف − المصاريف).
import { S, ToolError } from "./schema.js";
import { addDays, monthStart, timeTripoli, todayTripoli, money } from "./core.js";
import { payBreakdown } from "../../src/utils/payments.js";
import { nextReservationToday } from "../../src/utils/reservations.js";

export const STREAMS = { __booking: "الحجوزات", __rental: "التأجير", __opening: "أرصدة سابقة", __tournament: "الدوريات", __uncat: "غير مصنّف" };
const TYPE_NAME = { billiard: "بلياردو", tennis: "تنس طاولة", football: "ألعاب إلكترونية" };
const PAID = "مدفوعة";
const PENDING = "معلقة";

/** توحيد النص العربي للبحث (الهمزات، التاء المربوطة، الياء، التشكيل) */
export function norm(s) {
  return String(s ?? "").toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/\s+/g, " ").trim();
}
const has = (hay, q) => norm(hay).includes(norm(q));
const arr = (v) => (Array.isArray(v) ? v : []);
const inRange = (d, from, to) => typeof d === "string" && d >= from && d <= to;
const dayOf = (iso) => todayTripoli(new Date(iso));
const sum = (xs, f) => money(xs.reduce((s, x) => s + (Number(f(x)) || 0), 0));

function period(ctx, a, defDays = 0) {
  const to = a.to || ctx.today;
  const from = a.from || (defDays ? addDays(to, -defDays) : to);
  if (from > to) throw new ToolError("بداية الفترة بعد نهايتها.");
  return { from, to };
}

const isDeferredOpen = (i) => i.pay === "آجل" && i.status === PENDING;
function overdueDays(inv, today) {
  if (!isDeferredOpen(inv)) return 0;
  const due = inv.dueDate || inv.date;
  const d = Math.floor((new Date(today) - new Date(due)) / 86400000);
  return d > 0 ? d : 0;
}

function catOf(it, inv, cats) {
  const k = it?.cat || (inv.source === "حجز" ? "__booking" : inv.source === "تأجير" ? "__rental" : inv.source === "رصيد سابق" ? "__opening" : "__uncat");
  return cats?.[k] || STREAMS[k] || k;
}

export function invoiceLine(i) {
  return {
    id: i.id, date: i.date, time: i.time, customer: i.customer, source: i.source, details: i.details,
    total: money(i.total), pay: i.pay, status: i.status, ...(i.dueDate && isDeferredOpen(i) ? { dueDate: i.dueDate } : {}),
    ...(i.paidAt ? { paidAt: i.paidAt } : {}), by: i.by,
  };
}

/** أرقام فترة بتعريف النظام */
function figures(d, from, to) {
  const paid = arr(d.invoices).filter(i => i.status === PAID && inRange(i.date, from, to));
  const revenue = sum(paid, i => i.total);
  const cogs = sum(paid, i => i.cost);
  const expenses = sum(arr(d.expenses).filter(e => inRange(e.date, from, to)), e => e.amount);
  const waste = sum(arr(d.waste).filter(w => inRange(w.date, from, to)), w => w.cost);
  return { revenue, invoices: paid.length, costOfGoods: cogs, waste, expenses, netProfit: money(revenue - cogs - waste - expenses) };
}

function tableNow(t, d, nowMs) {
  const b = Object.values(d.bookings && typeof d.bookings === "object" ? d.bookings : {}).find(x => x.tableId === t.id);
  const base = { tableId: t.id, name: t.name, type: TYPE_NAME[t.type] || t.type, ratePerHour: t.rate };
  const next = nextReservationToday(t.id, arr(d.reservations), new Date(nowMs).toISOString());
  const nextRes = next ? { customer: next.customerName, at: timeTripoli(next.startAt), minutes: next.durationMin } : null;
  if (!b) return { ...base, status: "متاحة", ...(nextRes ? { nextReservation: nextRes } : {}) };
  const mins = Math.max(0, Math.round((nowMs - b.startTime) / 60000));
  const open = b.durationMin == null;
  return {
    ...base, status: "مشغولة", customer: b.customer, since: timeTripoli(b.startTime), minutesSoFar: mins,
    ...(open ? { openTimer: true, amountSoFar: money((b.rate || t.rate || 0) * mins / 60) } : { endsAt: timeTripoli(b.startTime + b.durationMin * 60000), prepaid: money(b.prepaidAmount) }),
    ...(nextRes ? { nextReservation: nextRes } : {}),
  };
}

const findCustomer = (d, a) => {
  const cs = arr(d.customers);
  if (a.customerId !== undefined) {
    const c = cs.find(x => String(x.id) === String(a.customerId));
    if (!c) throw new ToolError("الزبون غير موجود. ابحث عنه بـ find_customers.");
    return c;
  }
  const m = cs.filter(x => has(x.name, a.name || ""));
  if (!m.length) throw new ToolError("ما لقيتش زبون بهذا الاسم.");
  if (m.length > 1 && !m.some(x => norm(x.name) === norm(a.name))) throw new ToolError(`فيه أكثر من زبون بهذا الاسم: ${m.slice(0, 8).map(x => `${x.name} (${x.id})`).join("، ")}. حدّد customerId.`);
  return m.find(x => norm(x.name) === norm(a.name)) || m[0];
};
const invoicesOf = (d, c) => arr(d.invoices).filter(iv => (iv.customerId != null ? String(iv.customerId) === String(c.id) : iv.customer === c.name));

export const READ_TOOLS = [
  {
    name: "club_overview",
    title: "نظرة على النادي",
    description: "Start here. The club's name, today's date and time in Tripoli (use this date for every date you send), today's and this month's sales and net profit, " +
      "the last 7 days, which tables are busy right now and today's upcoming reservations, what customers owe the club and what is overdue, " +
      "what the club owes suppliers, low stock, active device rentals and whether today's till was closed.",
    keys: ["settings", "invoices", "expenses", "waste", "customers", "suppliers", "products", "tables", "bookings", "reservations", "rentals", "closings"],
    input: S.obj({}),
    run(ctx, _a, d) {
      const t = ctx.today;
      const last7 = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6)).map(day => ({ date: day, revenue: figures(d, day, day).revenue }));
      const tables = arr(d.tables).map(x => tableNow(x, d, ctx.now));
      const owing = arr(d.customers).filter(c => (c.debt || 0) > 0);
      const overdue = arr(d.invoices).filter(i => overdueDays(i, t) > 0);
      const low = arr(d.products).filter(p => p.stock !== null && p.stock !== undefined && p.min && p.stock < p.min && p.status !== "inactive");
      const upcoming = arr(d.reservations).filter(r => r.status === "محجوز" && new Date(r.startAt).getTime() >= ctx.now - 20 * 60000)
        .filter(r => r.startAt && new Date(r.startAt).getTime() < ctx.now + 36 * 3600000)
        .sort((a, b) => a.startAt.localeCompare(b.startAt)).slice(0, 15)
        .map(r => ({ id: r.id, table: r.tableName, type: TYPE_NAME[r.type] || r.type, customer: r.customerName, day: dayOf(r.startAt), at: timeTripoli(r.startAt), minutes: r.durationMin, price: money(r.price) }));
      const closing = arr(d.closings).find(c => c.date === t);
      return {
        club: d.settings?.clubName || "نادي النخيل",
        currency: d.settings?.currency || "د.ل",
        today: t, timeNow: timeTripoli(ctx.now),
        todayFigures: figures(d, t, t),
        monthFigures: { from: monthStart(t), to: t, ...figures(d, monthStart(t), t) },
        last7Days: last7,
        tables: { busy: tables.filter(x => x.status === "مشغولة").length, free: tables.filter(x => x.status === "متاحة").length, list: tables },
        upcomingReservations: upcoming,
        customersOwe: { customers: owing.length, total: sum(owing, c => c.debt), overdueInvoices: overdue.length, overdueTotal: sum(overdue, i => i.total) },
        clubOwesSuppliers: sum(arr(d.suppliers), s => s.due),
        lowStockItems: low.length,
        activeRentals: arr(d.rentals).filter(r => r.status !== "مُرجَع").length,
        todayTillClosed: !!closing,
        note: "Dates are in Tripoli time. The club's own screens may file sales made between midnight and 2 AM under the previous day.",
      };
    },
  },
  {
    name: "sales_report",
    title: "تقرير المبيعات",
    description: "Sales for a period (default today): revenue from paid invoices, number of invoices, cost of goods, waste, expenses and net profit; " +
      "split by source (POS sale, table booking, device rental, tournament), by payment method, by section (games, cafe, bookings…), by staff member, " +
      "the best-selling items, new credit (آجل) sales still unpaid, cancelled invoices, and a day-by-day line for ranges up to 62 days.",
    keys: ["invoices", "expenses", "waste", "cats", "settings"],
    input: S.obj({ from: S.day("First day YYYY-MM-DD (default: same as to)"), to: S.day("Last day YYYY-MM-DD (default: today)") }),
    run(ctx, a, d) {
      const { from, to } = period(ctx, a);
      const all = arr(d.invoices).filter(i => inRange(i.date, from, to));
      const paid = all.filter(i => i.status === PAID);
      const group = (xs, keyOf, val = (i) => i.total) => {
        const m = {};
        xs.forEach(x => { const k = keyOf(x) || "—"; m[k] = money((m[k] || 0) + (Number(val(x)) || 0)); });
        return Object.fromEntries(Object.entries(m).sort((p, q) => q[1] - p[1]));
      };
      const byPay = {};
      paid.forEach(i => payBreakdown(i).forEach(p => { const k = p.method || "—"; byPay[k] = money((byPay[k] || 0) + (Number(p.amount) || 0)); }));
      const bySection = {};
      paid.forEach(i => (i.items?.length ? i.items : [{ lineTotal: i.total }]).forEach(it => {
        const k = catOf(it, i, d.cats); bySection[k] = money((bySection[k] || 0) + (Number(it.lineTotal) || 0));
      }));
      const items = {};
      paid.forEach(i => arr(i.items).forEach(it => {
        if (it.pid == null) return;
        const k = String(it.pid);
        items[k] = items[k] || { name: it.name, qty: 0, revenue: 0 };
        items[k].qty += Number(it.qty) || 0; items[k].revenue = money(items[k].revenue + (Number(it.lineTotal) || 0));
      }));
      const days = [];
      if ((new Date(to) - new Date(from)) / 86400000 <= 62) for (let x = from; x <= to; x = addDays(x, 1)) days.push({ date: x, ...figures(d, x, x) });
      const credit = all.filter(isDeferredOpen);
      const cancelled = all.filter(i => i.status === "ملغاة");
      return {
        from, to, ...figures(d, from, to),
        bySource: group(paid, i => i.source),
        byPaymentMethod: byPay,
        bySection,
        byStaff: group(paid, i => i.by),
        topItems: Object.values(items).sort((p, q) => q.revenue - p.revenue).slice(0, 10),
        newCreditSalesUnpaid: { count: credit.length, total: sum(credit, i => i.total) },
        cancelled: { count: cancelled.length, total: sum(cancelled, i => i.total) },
        ...(days.length > 1 ? { byDay: days.map(x => ({ date: x.date, revenue: x.revenue, invoices: x.invoices, netProfit: x.netProfit })) } : {}),
      };
    },
  },
  {
    name: "find_invoices",
    title: "البحث في الفواتير",
    description: "Find invoices, newest first: by text (invoice number, customer name or details), period, status (مدفوعة / معلقة / ملغاة) and source (منتج / حجز / تأجير / دوري / رصيد سابق).",
    keys: ["invoices"],
    input: S.obj({
      query: S.str("Invoice number, customer name or words from the details"),
      from: S.day("From YYYY-MM-DD"), to: S.day("To YYYY-MM-DD"),
      status: S.oneOf(["مدفوعة", "معلقة", "ملغاة"], "Invoice status"),
      source: S.oneOf(["منتج", "حجز", "تأجير", "دوري", "رصيد سابق"], "Where the invoice came from"),
      limit: S.int("How many (default 20, max 50)", { minimum: 1, maximum: 50 }),
    }),
    run(ctx, a, d) {
      const from = a.from || "0000-00-00"; const to = a.to || "9999-99-99";
      const hits = arr(d.invoices).filter(i => inRange(i.date, from, to) && (!a.status || i.status === a.status) && (!a.source || i.source === a.source)
        && (!a.query || has(`${i.id} ${i.customer} ${i.details}`, a.query)))
        .sort((p, q) => `${q.date} ${q.time || ""}`.localeCompare(`${p.date} ${p.time || ""}`));
      return { found: hits.length, invoices: hits.slice(0, a.limit || 20).map(invoiceLine) };
    },
  },
  {
    name: "invoice_details",
    title: "تفاصيل فاتورة",
    description: "One invoice in full: its lines, discount, payment parts, customer, staff member, returns and status.",
    keys: ["invoices", "cats"],
    input: S.obj({ id: S.str("Invoice number, e.g. INV-1052 or INV-BK-12") }, ["id"]),
    run(ctx, a, d) {
      const i = arr(d.invoices).find(x => norm(x.id) === norm(a.id));
      if (!i) throw new ToolError("الفاتورة غير موجودة. ابحث بـ find_invoices.");
      return {
        ...invoiceLine(i), discount: i.discount, costOfGoods: money(i.cost),
        lines: arr(i.items).map(it => ({ name: it.name, section: catOf(it, i, d.cats), qty: it.qty, total: money(it.lineTotal), ...(it.free ? { free: true } : {}) })),
        payParts: payBreakdown(i), ...(i.coupon ? { coupon: i.coupon } : {}), ...(i.returns?.length ? { returns: i.returns } : {}),
        ...(i.resName ? { table: i.resName, tableType: TYPE_NAME[i.resType] || i.resType } : {}),
      };
    },
  },
  {
    name: "tables_now",
    title: "الطاولات الآن",
    description: "Every table and gaming device right now: free or busy, who is on it, since when, when it ends (or the open timer and amount so far), and its next reservation today.",
    keys: ["tables", "bookings", "reservations"],
    input: S.obj({}),
    run(ctx, _a, d) {
      const list = arr(d.tables).map(t => tableNow(t, d, ctx.now));
      return { timeNow: timeTripoli(ctx.now), busy: list.filter(x => x.status === "مشغولة").length, free: list.filter(x => x.status === "متاحة").length, tables: list };
    },
  },
  {
    name: "bookings_report",
    title: "تقرير الحجوزات",
    description: "Table bookings for a period (default today): booking revenue and count by table type and by table, cancellations and no-shows, " +
      "and the reservations coming up from today (with their ids). Also lists the tables with their ids, for create_reservation.",
    keys: ["invoices", "cancellations", "reservations", "tables"],
    input: S.obj({ from: S.day("First day YYYY-MM-DD"), to: S.day("Last day YYYY-MM-DD (default today)") }),
    run(ctx, a, d) {
      const { from, to } = period(ctx, a);
      const bk = arr(d.invoices).filter(i => i.source === "حجز" && i.status !== "ملغاة" && inRange(i.date, from, to));
      const byType = {}; const byTable = {};
      bk.forEach(i => {
        const ty = TYPE_NAME[i.resType] || i.resType || "—";
        const tb = `${ty} — ${i.resName || "—"}`;
        byType[ty] = byType[ty] || { count: 0, revenue: 0 }; byType[ty].count++; byType[ty].revenue = money(byType[ty].revenue + i.total);
        byTable[tb] = byTable[tb] || { count: 0, revenue: 0 }; byTable[tb].count++; byTable[tb].revenue = money(byTable[tb].revenue + i.total);
      });
      const canc = arr(d.cancellations).filter(c => inRange(c.date, from, to));
      const upcoming = arr(d.reservations).filter(r => r.status === "محجوز" && new Date(r.startAt).getTime() >= ctx.now - 20 * 60000)
        .sort((p, q) => p.startAt.localeCompare(q.startAt)).slice(0, 30)
        .map(r => ({ id: r.id, tableId: r.tableId, table: r.tableName, type: TYPE_NAME[r.type] || r.type, customer: r.customerName, day: dayOf(r.startAt), at: timeTripoli(r.startAt), minutes: r.durationMin, price: money(r.price), pay: r.pay }));
      return {
        from, to,
        revenue: sum(bk, i => i.total), bookings: bk.length, unpaidCredit: sum(bk.filter(isDeferredOpen), i => i.total),
        byType, byTable,
        cancellations: { count: canc.length, byReason: canc.reduce((m, c) => ({ ...m, [c.reason || "—"]: (m[c.reason || "—"] || 0) + 1 }), {}) },
        upcomingReservations: upcoming,
        tables: arr(d.tables).map(t => ({ tableId: t.id, name: t.name, type: TYPE_NAME[t.type] || t.type, ratePerHour: t.rate })),
      };
    },
  },
  {
    name: "debts_report",
    title: "ديون الزبائن",
    description: "What customers owe the club: each customer with a balance (largest first) and their phone, and the credit invoices past their due date with how many days late.",
    keys: ["customers", "invoices"],
    input: S.obj({ limit: S.int("How many customers (default 50, max 200)", { minimum: 1, maximum: 200 }) }),
    run(ctx, a, d) {
      const owing = arr(d.customers).filter(c => (c.debt || 0) > 0).sort((p, q) => q.debt - p.debt);
      const overdue = arr(d.invoices).map(i => ({ i, late: overdueDays(i, ctx.today) })).filter(x => x.late > 0).sort((p, q) => q.late - p.late);
      return {
        total: sum(owing, c => c.debt), customers: owing.length,
        list: owing.slice(0, a.limit || 50).map(c => ({ customerId: c.id, name: c.name, owes: money(c.debt), phone: c.phone, lastVisit: c.last })),
        overdueInvoices: overdue.slice(0, 50).map(x => ({ ...invoiceLine(x.i), daysLate: x.late })),
      };
    },
  },
  {
    name: "find_customers",
    title: "البحث عن زبون",
    description: "Find customers by name or phone, with their id, balance owed, total spent, number of invoices, loyalty points and last visit.",
    keys: ["customers"],
    input: S.obj({ query: S.str("Name or part of a phone number"), limit: S.int("Max results (default 20)", { minimum: 1, maximum: 50 }) }, ["query"]),
    run(ctx, a, d) {
      const q = a.query.replace(/[\s-]/g, "");
      const hits = arr(d.customers).filter(c => has(c.name, a.query) || (q.length >= 3 && String(c.phone || "").replace(/[\s-]/g, "").includes(q)));
      return { found: hits.length, customers: hits.slice(0, a.limit || 20).map(c => ({ customerId: c.id, name: c.name, phone: c.phone, owes: money(c.debt), totalSpent: money(c.total), invoices: c.invoices, points: c.points || 0, tier: c.tier, lastVisit: c.last })) };
    },
  },
  {
    name: "customer_account",
    title: "كشف حساب زبون",
    description: "One customer's account: balance owed, unpaid credit invoices (oldest first), recent invoices and the payments received from them.",
    keys: ["customers", "invoices", "payments"],
    input: S.obj({ customerId: S.id("The customer's id from find_customers"), name: S.str("Or the customer's name") }),
    run(ctx, a, d) {
      if (a.customerId === undefined && !a.name) throw new ToolError("حدّد customerId أو name.");
      const c = findCustomer(d, a);
      const inv = invoicesOf(d, c).sort((p, q) => q.date.localeCompare(p.date));
      const open = inv.filter(isDeferredOpen).sort((p, q) => p.date.localeCompare(q.date));
      const pays = arr(d.payments).filter(p => p.kind === "قبض" && p.party === c.name).slice(0, 30);
      return {
        customerId: c.id, name: c.name, phone: c.phone, owes: money(c.debt), totalSpent: money(c.total), points: c.points || 0, lastVisit: c.last,
        unpaidCreditInvoices: open.map(i => ({ ...invoiceLine(i), daysLate: overdueDays(i, ctx.today) })),
        recentInvoices: inv.slice(0, 20).map(invoiceLine),
        paymentsReceived: pays.map(p => ({ date: p.date, amount: money(p.amount), via: p.via, by: p.by })),
      };
    },
  },
  {
    name: "stock_report",
    title: "المخزون",
    description: "Stock: items under their minimum, out of stock, expiring within the given days (default 30), and the stock's value at cost by section.",
    keys: ["products", "cats"],
    input: S.obj({ expiringWithinDays: S.int("Days ahead for expiry (default 30)", { minimum: 1, maximum: 365 }) }),
    run(ctx, a, d) {
      const ps = arr(d.products).filter(p => p.status !== "inactive" && p.stock !== null && p.stock !== undefined);
      const line = (p) => ({ productId: p.id, name: p.name, section: d.cats?.[p.cat] || p.cat, stock: p.stock, min: p.min, unit: p.unit, ...(p.exp ? { expires: p.exp } : {}) });
      const limit = addDays(ctx.today, a.expiringWithinDays || 30);
      const value = {};
      ps.forEach(p => { const k = d.cats?.[p.cat] || p.cat || "—"; value[k] = money((value[k] || 0) + (Number(p.buy) || 0) * Math.max(0, Number(p.stock) || 0)); });
      return {
        outOfStock: ps.filter(p => p.stock <= 0).map(line),
        underMinimum: ps.filter(p => p.stock > 0 && p.min && p.stock < p.min).map(line),
        expiringSoon: ps.filter(p => p.hasExp && p.exp && p.exp <= limit).sort((p, q) => p.exp.localeCompare(q.exp)).map(line),
        stockValueAtCost: { total: money(Object.values(value).reduce((s, v) => s + v, 0)), bySection: value },
      };
    },
  },
  {
    name: "find_products",
    title: "البحث عن صنف",
    description: "Find products by name or barcode: id, section, selling and buying price, pack price, stock and minimum.",
    keys: ["products", "cats"],
    input: S.obj({ query: S.str("Name or barcode"), limit: S.int("Max results (default 20)", { minimum: 1, maximum: 50 }) }, ["query"]),
    run(ctx, a, d) {
      const hits = arr(d.products).filter(p => has(p.name, a.query) || [p.bc, ...arr(p.barcodes)].some(b => b && String(b).includes(a.query)));
      return { found: hits.length, products: hits.slice(0, a.limit || 20).map(p => ({ productId: p.id, name: p.name, section: d.cats?.[p.cat] || p.cat, sell: p.sell, ...(p.sellPack ? { sellPack: p.sellPack, packSize: p.packSize } : {}), buy: p.buy, stock: p.stock, min: p.min, unit: p.unit, status: p.status, barcode: p.bc })) };
    },
  },
  {
    name: "expenses_report",
    title: "المصاريف",
    description: "Expenses for a period (default this month): total, by category, and the list.",
    keys: ["expenses"],
    input: S.obj({ from: S.day("First day (default: first of this month)"), to: S.day("Last day (default today)") }),
    run(ctx, a, d) {
      const to = a.to || ctx.today; const from = a.from || monthStart(to);
      if (from > to) throw new ToolError("بداية الفترة بعد نهايتها.");
      const xs = arr(d.expenses).filter(e => inRange(e.date, from, to)).sort((p, q) => q.date.localeCompare(p.date));
      const byCat = {};
      xs.forEach(e => { byCat[e.cat || "—"] = money((byCat[e.cat || "—"] || 0) + e.amount); });
      return { from, to, total: sum(xs, e => e.amount), byCategory: byCat, list: xs.slice(0, 60).map(e => ({ date: e.date, category: e.cat, description: e.desc, amount: money(e.amount), pay: e.pay, by: e.by, ...(e.empName ? { employee: e.empName } : {}) })) };
    },
  },
  {
    name: "treasury_report",
    title: "الخزينة",
    description: "Cash and till for a period (default the last 7 days): each day's till closing (expected, counted, difference), money received from customers and paid to suppliers by method, and capital put in or taken out.",
    keys: ["closings", "payments", "capitalMoves"],
    input: S.obj({ from: S.day("First day"), to: S.day("Last day (default today)") }),
    run(ctx, a, d) {
      const { from, to } = period(ctx, a, 6);
      const cl = arr(d.closings).filter(c => inRange(c.date, from, to)).sort((p, q) => q.date.localeCompare(p.date));
      const pays = arr(d.payments).filter(p => inRange(p.date, from, to));
      const by = (kind) => pays.filter(p => p.kind === kind).reduce((m, p) => ({ ...m, [p.via || "—"]: money((m[p.via || "—"] || 0) + p.amount) }), {});
      const cm = arr(d.capitalMoves).filter(m => inRange(m.date, from, to));
      return {
        from, to,
        closings: cl.map(c => ({ date: c.date, expected: money(c.expected?.total), counted: money(c.actual?.total), difference: money(c.diff), status: c.status, closedBy: c.closedBy, ...(c.assignedTo ? { shortageOn: c.assignedTo } : {}) })),
        daysNotClosed: (() => { const out = []; for (let x = from; x <= to && out.length < 62; x = addDays(x, 1)) if (!cl.some(c => c.date === x)) out.push(x); return out; })(),
        receivedFromCustomers: by("قبض"), paidToSuppliers: by("صرف"),
        capital: cm.map(m => ({ date: m.date, type: m.type, amount: money(m.amount), method: m.method, note: m.note })),
      };
    },
  },
  {
    name: "suppliers_report",
    title: "الموردون",
    description: "Suppliers: what the club owes each one, and the purchases of the last 30 days.",
    keys: ["suppliers", "purchases"],
    input: S.obj({}),
    run(ctx, _a, d) {
      const from = addDays(ctx.today, -30);
      return {
        totalOwed: sum(arr(d.suppliers), s => s.due),
        suppliers: arr(d.suppliers).sort((p, q) => (q.due || 0) - (p.due || 0)).map(s => ({ name: s.name, owed: money(s.due), totalBought: money(s.total), phone: s.phone, speciality: s.spec, status: s.status })),
        recentPurchases: arr(d.purchases).filter(p => inRange(p.date, from, ctx.today)).slice(0, 40).map(p => ({ id: p.id, date: p.date, supplier: p.supplier, total: money(p.total), pay: p.pay, status: p.status, items: typeof p.items === "string" ? p.items : undefined })),
      };
    },
  },
  {
    name: "staff_report",
    title: "الموظفون والمرتبات",
    description: "Staff: each active employee's role and monthly salary, and in the current salary cycle their advances, deductions and leave days, with the salary left to pay.",
    keys: ["employees", "expenses", "deductions", "leaves"],
    input: S.obj({}),
    run(ctx, _a, d) {
      return {
        employees: arr(d.employees).filter(e => e.status !== "موقوف" && e.status !== "منتهي").map(e => {
          const since = e.salaryStart || "0000-00-00";
          const adv = sum(arr(d.expenses).filter(x => String(x.empId) === String(e.id) && x.cat === "سلفة موظف" && x.date >= since), x => x.amount);
          const ded = sum(arr(d.deductions).filter(x => String(x.empId) === String(e.id) && x.date >= since), x => x.amount);
          const lv = arr(d.leaves).filter(x => String(x.empId) === String(e.id) && x.date >= since);
          const lvDed = sum(lv, x => x.deduction);
          return { name: e.name, role: e.role, salary: money(e.salary), cycleFrom: e.salaryStart, advances: adv, deductions: ded, leaveDays: lv.reduce((s, x) => s + (x.days || 0), 0), leaveDeductions: lvDed, leftToPay: money((e.salary || 0) - adv - ded - lvDed) };
        }),
      };
    },
  },
  {
    name: "rentals_report",
    title: "تأجير الأجهزة",
    description: "Device rentals: the devices and their state, rentals still out with their end time, and those already late.",
    keys: ["rentalDevices", "rentals"],
    input: S.obj({}),
    run(ctx, _a, d) {
      const out = arr(d.rentals).filter(r => r.status !== "مُرجَع");
      return {
        devices: arr(d.rentalDevices).map(x => ({ name: x.name, dailyRate: money(x.dailyRate), status: x.status === "rented" ? "مؤجَّر" : x.status === "available" ? "متاح" : x.status })),
        out: out.map(r => ({ device: r.deviceName, customer: r.customer, phone: r.phone, days: r.days, ends: `${dayOf(r.endAt)} ${timeTripoli(r.endAt)}`, total: money(r.total), late: new Date(r.endAt).getTime() < ctx.now })),
      };
    },
  },
  {
    name: "activity_log",
    title: "سجل النشاط",
    description: "Recent changes recorded in the system (prices, settings, users…) and the latest requests made by assistants through this connection.",
    keys: ["auditLog"],
    input: S.obj({ limit: S.int("How many (default 30, max 100)", { minimum: 1, maximum: 100 }) }),
    run(ctx, a, d) {
      const n = a.limit || 30;
      return {
        system: arr(d.auditLog).slice(0, n).map(x => ({ date: x.date, by: x.by, type: x.type, detail: x.detail })),
        assistant: arr(ctx.state?.calls).slice(0, n).map(c => ({ at: new Date(c.at).toISOString(), tool: c.tool, ok: c.ok, by: c.user, ...(c.note ? { note: c.note } : {}) })),
      };
    },
  },
];

// القسم الذي تتبعه كل أداة (قسم مقفول من الإعدادات يخفي أدواته)
const READ_AREAS = {
  sales_report: "sales", find_invoices: "sales", invoice_details: "sales",
  tables_now: "bookings", bookings_report: "bookings",
  debts_report: "customers", find_customers: "customers", customer_account: "customers",
  stock_report: "stock", find_products: "stock",
  expenses_report: "expenses", treasury_report: "treasury", suppliers_report: "suppliers",
  staff_report: "staff", rentals_report: "rentals",
};
READ_TOOLS.forEach(t => { t.group = "read"; if (READ_AREAS[t.name]) t.area = READ_AREAS[t.name]; });

/** ما يُحذف من «نظرة على النادي» حين يكون قسمه مقفولاً */
export const OVERVIEW_PARTS = {
  sales: ["todayFigures", "monthFigures", "last7Days"],
  bookings: ["tables", "upcomingReservations"],
  customers: ["customersOwe"],
  suppliers: ["clubOwesSuppliers"],
  stock: ["lowStockItems"],
  rentals: ["activeRentals"],
  treasury: ["todayTillClosed"],
};
