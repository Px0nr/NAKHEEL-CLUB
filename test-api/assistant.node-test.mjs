// اختبارات ربط المساعد — تعمل بـ Node وحده بلا تثبيت أي حزمة:  npm run test:api
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { route } from "../api/assistant.js";
import { createStore } from "../api/_lib/store.js";
import { pkceS256 } from "../api/_lib/core.js";

const ENV = { VITE_SUPABASE_URL: "https://x.supabase.co", VITE_SUPABASE_ANON_KEY: "anon", MCP_SECRET: "s".repeat(40) };
const BASE = "https://nakheel-club.vercel.app";
const hash = (salt, pw) => createHash("sha256").update(salt + pw).digest("hex");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli" }).format(new Date());

function memoryStore(initial) {
  const rows = {};
  let tick = 0;
  for (const [k, v] of Object.entries(initial)) rows[k] = { v: structuredClone(v), updated_at: `t${tick++}` };
  const store = {
    rows,
    async read(keys) { const o = {}; keys.forEach(k => { o[k] = rows[k] ? structuredClone(rows[k].v) : undefined; }); return o; },
    async mutate(key, fn) {
      const next = await fn(rows[key] ? structuredClone(rows[key].v) : undefined);
      if (next !== undefined) rows[key] = { v: next, updated_at: `t${tick++}` };
      return next;
    },
  };
  return store;
}

function seed() {
  return {
    users: [
      { id: 1, name: "صالح عبدالعزيز", role: "مدير", active: true, passwordSalt: "ab", passwordHash: hash("ab", "1234") },
      { id: 2, name: "سالم", role: "بائع", active: true, passwordSalt: "cd", passwordHash: hash("cd", "5555") },
    ],
    settings: { clubName: "نادي النخيل", currency: "د.ل" },
    customers: [{ id: 7, name: "أحمد سالم", phone: "0921", debt: 300, total: 900, invoices: 3, last: today }],
    invoices: [
      { id: "INV-1", customer: "أحمد سالم", customerId: 7, date: "2026-12-01", source: "منتج", details: "قهوة", pay: "آجل", total: 120, cost: 30, status: "معلقة", dueDate: "2026-12-05", items: [{ pid: 5, cat: "cafe", name: "قهوة", qty: 4, lineTotal: 120 }] },
      { id: "INV-2", customer: "أحمد سالم", customerId: 7, date: "2026-12-10", source: "منتج", details: "عصير", pay: "آجل", total: 180, cost: 60, status: "معلقة", items: [] },
      { id: "INV-3", customer: "زبون", date: today, source: "حجز", details: "بلياردو", pay: "كاش", total: 15, cost: 0, status: "مدفوعة", resType: "billiard", resName: "طاولة 1", items: [{ cat: "__booking", name: "بلياردو", qty: 1, lineTotal: 15 }] },
      { id: "INV-4", customer: "زبون", date: today, source: "منتج", details: "ريد بل", pay: "بطاقة", total: 16, cost: 9, status: "مدفوعة", items: [{ pid: 6, cat: "cafe", name: "Red Bull", qty: 2, lineTotal: 16 }] },
    ],
    expenses: [{ id: 1, date: today, cat: "كهرباء", desc: "فاتورة", amount: 100, pay: "نقداً" }],
    waste: [], payments: [], suppliers: [{ name: "مستودع الشمال", due: 50 }], products: [{ id: 6, name: "Red Bull", cat: "cafe", stock: 3, min: 10, buy: 4.5, sell: 8 }],
    cats: { cafe: "كافيه", games: "ألعاب" },
    tables: [{ id: "b1", type: "billiard", name: "طاولة 1", rate: 15 }, { id: "f1", type: "football", name: "PS5 — 1", rate: 40 }],
    bookings: { bk_1: { type: "football", tableId: "f1", tableName: "PS5 — 1", customer: "علي", startTime: Date.now() - 20 * 60000, rate: 40, durationMin: null } },
    reservations: [], rentals: [], closings: [],
  };
}

const req = (path, { method = "GET", body, form, headers = {} } = {}) => {
  const u = new URL(path, BASE);
  const init = { method, headers: { host: "nakheel-club.vercel.app", "x-forwarded-proto": "https", ...headers } };
  if (form) { init.body = new URLSearchParams(form).toString(); init.headers["content-type"] = "application/x-www-form-urlencoded"; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers["content-type"] = "application/json"; }
  return new Request(u, init);
};
const call = (store, path, opts) => route(req(path, opts), ENV, { store });

async function connect(store, { write = true, user = "صالح عبدالعزيز", pass = "1234" } = {}) {
  const reg = await (await call(store, "/api/assistant?r=register", { method: "POST", body: { client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] } })).json();
  const verifier = "v".repeat(50);
  const params = { response_type: "code", client_id: reg.client_id, redirect_uri: "https://claude.ai/api/mcp/auth_callback", state: "st", code_challenge: pkceS256(verifier), code_challenge_method: "S256", scope: "read write" };
  const page = await call(store, `/api/assistant?r=authorize&${new URLSearchParams(params)}`);
  assert.equal(page.status, 200);
  const res = await call(store, "/api/assistant?r=authorize", { method: "POST", form: { ...params, username: user, password: pass, action: "allow", ...(write ? { allow_write: "1" } : {}) } });
  if (res.status !== 302) return { res, reg };
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.searchParams.get("state"), "st");
  const tok = await call(store, "/api/assistant?r=token", { method: "POST", form: { grant_type: "authorization_code", code: loc.searchParams.get("code"), code_verifier: verifier, client_id: reg.client_id, redirect_uri: params.redirect_uri } });
  return { tok: await tok.json(), code: loc.searchParams.get("code"), reg, verifier, params };
}

const rpc = async (store, token, method, params, id = 1) => {
  const r = await call(store, "/api/assistant?r=mcp", { method: "POST", body: { jsonrpc: "2.0", id, method, params }, headers: { authorization: `Bearer ${token}` } });
  return { status: r.status, body: r.status === 200 ? await r.json() : null, headers: r.headers };
};
const tool = async (store, token, name, args = {}) => {
  const r = await rpc(store, token, "tools/call", { name, arguments: args });
  const c = r.body.result;
  return { error: c.isError ? c.content[0].text : null, data: c.isError ? null : JSON.parse(c.content[0].text) };
};

test("discovery metadata points to the public address", async () => {
  const s = memoryStore(seed());
  const prm = await (await call(s, "/api/assistant?r=prm")).json();
  assert.equal(prm.resource, `${BASE}/mcp`);
  const asm = await (await call(s, "/api/assistant?r=asm")).json();
  assert.equal(asm.token_endpoint, `${BASE}/oauth/token`);
  assert.deepEqual(asm.code_challenge_methods_supported, ["S256"]);
});

test("no secret configured: closed, with a clear reason", async () => {
  const r = await route(req("/api/assistant?r=mcp", { method: "POST", body: {} }), { ...ENV, MCP_SECRET: "" }, { store: memoryStore(seed()) });
  assert.equal(r.status, 503);
});

test("no token: 401 with where to sign in", async () => {
  const r = await rpc(memoryStore(seed()), "", "initialize", {});
  assert.equal(r.status, 401);
  assert.match(r.headers.get("www-authenticate"), /resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp"/);
});

test("registration refuses other sites", async () => {
  const r = await call(memoryStore(seed()), "/api/assistant?r=register", { method: "POST", body: { redirect_uris: ["https://evil.example/cb"] } });
  assert.equal(r.status, 400);
});

test("full sign-in, overview and reports", async () => {
  const s = memoryStore(seed());
  const { tok } = await connect(s);
  assert.ok(tok.access_token && tok.refresh_token);
  assert.equal(tok.scope, "read write");
  const init = await rpc(s, tok.access_token, "initialize", { protocolVersion: "2025-06-18" });
  assert.equal(init.body.result.protocolVersion, "2025-06-18");
  const list = await rpc(s, tok.access_token, "tools/list", {});
  const names = list.body.result.tools.map(t => t.name);
  assert.ok(names.includes("club_overview") && names.includes("confirm_change"));
  const o = await tool(s, tok.access_token, "club_overview");
  assert.equal(o.error, null);
  assert.equal(o.data.todayFigures.revenue, 31);
  assert.equal(o.data.todayFigures.netProfit, 31 - 9 - 100);
  assert.equal(o.data.tables.busy, 1);
  assert.equal(o.data.customersOwe.total, 300);
  const sales = await tool(s, tok.access_token, "sales_report", {});
  assert.equal(sales.data.bySource["حجز"], 15);
  assert.equal(sales.data.byPaymentMethod["بطاقة"], 16);
  assert.equal(sales.data.bySection["كافيه"], 16);
  const debts = await tool(s, tok.access_token, "debts_report");
  assert.equal(debts.data.list[0].owes, 300);
  assert.ok(debts.data.overdueInvoices.length >= 1);
  const acc = await tool(s, tok.access_token, "customer_account", { name: "احمد سالم" });
  assert.equal(acc.data.unpaidCreditInvoices[0].id, "INV-1");
  const bad = await tool(s, tok.access_token, "sales_report", { from: "2026-12-30", to: "2026-12-01" });
  assert.match(bad.error, /بداية الفترة/);
  assert.ok(s.rows.__mcp.v.calls.length > 0);
});

test("a seller account can't connect, and 5 wrong passwords lock for a while", async () => {
  const s = memoryStore(seed());
  const seller = await connect(s, { user: "سالم", pass: "5555" });
  assert.match(await seller.res.text(), /بس حساب المدير/);
  for (let i = 0; i < 5; i++) await connect(s, { pass: "0000" });
  const locked = await connect(s);
  assert.match(await locked.res.text(), /محاولات كثيرة/);
});

test("code works once; refresh rotates", async () => {
  const s = memoryStore(seed());
  const { tok, code, reg, verifier, params } = await connect(s);
  const again = await call(s, "/api/assistant?r=token", { method: "POST", form: { grant_type: "authorization_code", code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: params.redirect_uri } });
  assert.equal(again.status, 400);
  const r1 = await (await call(s, "/api/assistant?r=token", { method: "POST", form: { grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: reg.client_id } })).json();
  assert.ok(r1.access_token);
  // نفس مفتاح التجديد خلال 30 ثانية يُقبل (طلبان معاً)، ثم المفتاح الجديد يعمل
  const r2 = await call(s, "/api/assistant?r=token", { method: "POST", form: { grant_type: "refresh_token", refresh_token: r1.refresh_token, client_id: reg.client_id } });
  assert.equal(r2.status, 200);
  const old = await call(s, "/api/assistant?r=token", { method: "POST", form: { grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: reg.client_id } });
  assert.equal(old.status, 400);
});

test("payment: preview changes nothing, confirm applies once like the app", async () => {
  const s = memoryStore(seed());
  const { tok } = await connect(s);
  const before = JSON.stringify(s.rows.customers.v);
  const p = await tool(s, tok.access_token, "record_customer_payment", { customerId: 7, amount: 130, via: "كاش" });
  assert.equal(p.data.status, "needs_confirmation");
  assert.equal(JSON.stringify(s.rows.customers.v), before);
  const over = await tool(s, tok.access_token, "record_customer_payment", { customerId: 7, amount: 999 });
  assert.match(over.error, /أكبر من دين/);
  const c = await tool(s, tok.access_token, "confirm_change", { changeId: p.data.changeId });
  assert.equal(c.data.status, "done");
  assert.deepEqual(c.data.invoicesMarkedPaid, ["INV-1"]);
  assert.equal(s.rows.customers.v[0].debt, 170);
  assert.equal(s.rows.invoices.v.find(i => i.id === "INV-1").status, "مدفوعة");
  assert.equal(s.rows.invoices.v.find(i => i.id === "INV-2").status, "معلقة");
  assert.equal(s.rows.payments.v[0].amount, 130);
  const twice = await tool(s, tok.access_token, "confirm_change", { changeId: p.data.changeId });
  assert.match(twice.data.note, /already/);
  assert.equal(s.rows.customers.v[0].debt, 170);
  assert.equal(s.rows.payments.v.length, 1);
});

test("expense and reservation, with the app's checks", async () => {
  const s = memoryStore(seed());
  const { tok } = await connect(s);
  const e = await tool(s, tok.access_token, "add_expense", { category: "صيانة", description: "إصلاح طاولة", amount: 75 });
  await tool(s, tok.access_token, "confirm_change", { changeId: e.data.changeId });
  assert.equal(s.rows.expenses.v[0].id, 2);
  assert.equal(s.rows.expenses.v[0].amount, 75);
  const future = new Date(Date.now() + 2 * 86400000);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli" }).format(future);
  const r = await tool(s, tok.access_token, "create_reservation", { tableId: "b1", day, time: "20:00", minutes: 60, customerName: "محمد" });
  assert.equal(r.data.details[0].price, 15);
  await tool(s, tok.access_token, "confirm_change", { changeId: r.data.changeId });
  assert.equal(s.rows.reservations.v.length, 1);
  assert.equal(s.rows.reservations.v[0].startAt, new Date(`${day}T20:00:00+02:00`).toISOString());
  const clash = await tool(s, tok.access_token, "create_reservation", { tableId: "b1", day, time: "20:30", minutes: 30, customerName: "خالد" });
  assert.match(clash.error, /تعارض/);
  const credit = await tool(s, tok.access_token, "create_reservation", { tableId: "b1", day, time: "22:00", minutes: 30, customerName: "خالد", pay: "آجل" });
  assert.match(credit.error, /زبوناً مسجلاً/);
});

test("read-only connection gets no change tools; a removed connection stops at once", async () => {
  const s = memoryStore(seed());
  const { tok } = await connect(s, { write: false });
  const list = await rpc(s, tok.access_token, "tools/list", {});
  assert.ok(!list.body.result.tools.some(t => t.name === "confirm_change"));
  const w = await tool(s, tok.access_token, "add_expense", { category: "أخرى", description: "x", amount: 1 });
  assert.match(w.error, /للقراءة فقط/);
  s.rows.__mcp.v.grants[0].revokedAt = new Date().toISOString();
  const r = await rpc(s, tok.access_token, "tools/list", {});
  assert.equal(r.status, 401);
});

test("REST store writes only if nobody changed the row meanwhile", async () => {
  let version = "2026-12-29T10:00:00.000Z"; let value = [1];
  let patches = 0;
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    if (init.method === "GET") return new Response(JSON.stringify([{ k: "x", v: value, updated_at: version }]));
    if (init.method === "PATCH") {
      patches++;
      if (patches === 1) { version = "2026-12-29T10:00:01.000Z"; value = [1, 2]; return new Response("[]"); } // جهاز آخر سبقنا
      assert.equal(u.searchParams.get("updated_at"), `eq.${version}`);
      value = JSON.parse(init.body).v; return new Response(JSON.stringify([{ k: "x" }]));
    }
    throw new Error("unexpected");
  };
  const store = createStore({ supabaseUrl: "https://x.supabase.co", supabaseKey: "k", fetchImpl });
  await store.mutate("x", (v) => [...v, 3]);
  assert.deepEqual(value, [1, 2, 3]);
});

test("every read tool answers on real-shaped data, and on an empty club", async () => {
  const args = { find_invoices: { query: "INV" }, invoice_details: { id: "INV-1" }, find_customers: { query: "احمد" }, customer_account: { customerId: 7 }, find_products: { query: "red" } };
  for (const data of [seed(), { users: seed().users }]) {
    const s = memoryStore(data);
    const { tok } = await connect(s);
    const list = (await rpc(s, tok.access_token, "tools/list", {})).body.result.tools.filter(t => t.annotations.idempotentHint && t.name !== "confirm_change");
    assert.ok(list.length >= 17);
    for (const t of list) {
      const r = await tool(s, tok.access_token, t.name, args[t.name] || {});
      if (r.error) assert.ok(!/صار خطأ/.test(r.error), `${t.name}: ${r.error}`);
    }
  }
});

// ── إعدادات الربط من النظام ─────────────────────────────────────────
const names = async (s, token) => (await rpc(s, token, "tools/list", {})).body.result.tools.map(t => t.name);

test("defaults: adding is on, editing and deleting are off until the manager opens them", async () => {
  const s = memoryStore(seed());
  const { tok } = await connect(s);
  const n = await names(s, tok.access_token);
  assert.ok(n.includes("add_expense") && n.includes("add_customer"));
  assert.ok(!n.includes("update_product_price") && !n.includes("cancel_invoice") && !n.includes("delete_customer"));
  const blocked = await tool(s, tok.access_token, "cancel_invoice", { invoiceId: "INV-4" });
  assert.match(blocked.error, /مقفولة/);
  const o = await tool(s, tok.access_token, "club_overview");
  assert.ok(o.data.assistantPermissions.kindsOff.some(k => k.includes("الحذف")));
});

test("delete opened: cancel an invoice puts stock back and takes the debt off, like the sales page", async () => {
  const d = seed();
  d.invoices.push({ id: "INV-5", customer: "أحمد سالم", customerId: 7, date: today, source: "منتج", pay: "آجل", total: 40, cost: 18, status: "معلقة", items: [{ pid: 6, cat: "cafe", name: "Red Bull", qty: 5, pieces: 5, lineTotal: 40 }] });
  d.customers[0].debt = 340;
  d.__mcp_settings = { groups: { delete: true } };
  const s = memoryStore(d);
  const { tok } = await connect(s);
  assert.ok((await names(s, tok.access_token)).includes("cancel_invoice"));
  const p = await tool(s, tok.access_token, "cancel_invoice", { invoiceId: "INV-5" });
  assert.equal(p.data.status, "needs_confirmation");
  assert.equal(s.rows.products.v[0].stock, 3);
  await tool(s, tok.access_token, "confirm_change", { changeId: p.data.changeId });
  assert.equal(s.rows.invoices.v.find(i => i.id === "INV-5").status, "ملغاة");
  assert.equal(s.rows.products.v[0].stock, 8);
  assert.equal(s.rows.customers.v[0].debt, 300);
  assert.equal(s.rows.auditLog.v[0].type, "إلغاء فاتورة");
  const again = await tool(s, tok.access_token, "cancel_invoice", { invoiceId: "INV-5" });
  assert.match(again.error, /ملغاة من قبل/);
  const owes = await tool(s, tok.access_token, "delete_customer", { customerId: 7 });
  assert.match(owes.error, /عليه دين/);
});

test("edit opened: price change is logged; settings closed after the preview stop the confirm", async () => {
  const s = memoryStore({ ...seed(), __mcp_settings: { groups: { edit: true } } });
  const { tok } = await connect(s);
  const p = await tool(s, tok.access_token, "update_product_price", { productId: 6, sell: 9 });
  assert.match(p.data.summary, /8 ← 9/);
  await tool(s, tok.access_token, "confirm_change", { changeId: p.data.changeId });
  assert.equal(s.rows.products.v[0].sell, 9);
  assert.equal(s.rows.auditLog.v.find(a => a.type === "تعديل سعر").detail, "Red Bull: 8 ← 9 د.ل");
  const p2 = await tool(s, tok.access_token, "update_product_price", { productId: 6, sell: 10 });
  s.rows.__mcp_settings.v = { groups: { edit: false } };
  const c2 = await tool(s, tok.access_token, "confirm_change", { changeId: p2.data.changeId });
  assert.match(c2.error, /مقفولة/);
  assert.equal(s.rows.products.v[0].sell, 9);
});

test("areas, amount cap, daily limit and the main switch", async () => {
  const s = memoryStore({ ...seed(), __mcp_settings: { areas: { staff: false, customers: false }, maxAmount: 50, dailyLimit: 6 } });
  const { tok } = await connect(s);
  const n = await names(s, tok.access_token);
  assert.ok(!n.includes("staff_report") && !n.includes("debts_report") && !n.includes("record_customer_payment"));
  const o = await tool(s, tok.access_token, "club_overview");
  assert.equal(o.data.customersOwe, undefined);
  assert.ok(o.data.assistantPermissions.areasOff.includes("الموظفون والمرتبات"));
  const big = await tool(s, tok.access_token, "add_expense", { category: "أخرى", description: "x", amount: 75 });
  assert.match(big.error, /الحد المسموح/);
  const ok = await tool(s, tok.access_token, "add_expense", { category: "أخرى", description: "x", amount: 20 });
  assert.equal(ok.data.status, "needs_confirmation");
  let last;
  for (let i = 0; i < 6; i++) last = await tool(s, tok.access_token, "tables_now");
  assert.match(last.error, /حد اليوم/);
  s.rows.__mcp_settings.v = { enabled: false };
  assert.deepEqual(await names(s, tok.access_token), []);
  const off = await tool(s, tok.access_token, "club_overview");
  assert.match(off.error, /موقوف/);
});

test("every confirmed change shows in the system's activity log", async () => {
  const s = memoryStore(seed());
  const { tok } = await connect(s);
  const p = await tool(s, tok.access_token, "add_customer", { name: "زبون جديد", phone: "0912345678" });
  await tool(s, tok.access_token, "confirm_change", { changeId: p.data.changeId });
  const c = s.rows.customers.v.find(x => x.name === "زبون جديد");
  assert.equal(c.wa, "218912345678");
  assert.equal(s.rows.auditLog.v[0].type, "المساعد: إضافة زبون");
  assert.match(s.rows.auditLog.v[0].by, /صالح عبدالعزيز عبر Claude/);
});

test("other edit and delete tools follow the app's rules", async () => {
  const d = { ...seed(), __mcp_settings: { groups: { edit: true, delete: true } } };
  d.reservations = [{ id: "RS-1", tableId: "b1", tableName: "طاولة 1", type: "billiard", customerName: "محمد", startAt: new Date(Date.now() + 86400000).toISOString(), durationMin: 60, rate: 15, price: 15, pay: "كاش", status: "محجوز" }];
  d.expenses.push({ id: 2, date: today, cat: "سلفة موظف", desc: "سلفة", amount: 50, empId: 1 });
  const s = memoryStore(d);
  const { tok } = await connect(s);
  const run = async (name, args) => { const p = await tool(s, tok.access_token, name, args); if (p.error) return p; return tool(s, tok.access_token, "confirm_change", { changeId: p.data.changeId }); };
  await run("update_customer", { customerId: 7, phone: "0911111111" });
  assert.equal(s.rows.customers.v[0].phone, "0911111111");
  await run("edit_expense", { expenseId: 1, amount: 120 });
  assert.equal(s.rows.expenses.v.find(e => e.id === 1).amount, 120);
  assert.match((await run("edit_expense", { expenseId: 2, amount: 10 })).error, /سلف الموظفين/);
  await run("cancel_reservation", { reservationId: "RS-1" });
  assert.equal(s.rows.reservations.v.length, 0);
  assert.equal(s.rows.cancellations.v[0].reason, "إلغاء بطلب الزبون");
  await run("delete_expense", { expenseId: 1 });
  assert.ok(!s.rows.expenses.v.some(e => e.id === 1));
  assert.equal(s.rows.auditLog.v[0].type, "حذف مصروف");
});

test("the settings screen's tool list matches the real tools", async () => {
  const { TOOL_CATALOG, describeChanges } = await import("../api/_lib/permissions.js");
  const { READ_TOOLS } = await import("../api/_lib/tools.js");
  const { WRITE_TOOLS } = await import("../api/_lib/writes.js");
  const real = [...READ_TOOLS, ...WRITE_TOOLS].map(t => `${t.name}|${t.title}|${t.group}|${t.area || ""}`).sort();
  const shown = TOOL_CATALOG.map(t => `${t.name}|${t.title}|${t.group}|${t.area || ""}`).sort();
  assert.deepEqual(shown, real);
  assert.deepEqual(describeChanges({}, { groups: { delete: true }, maxAmount: 200 }), ["الحذف والإلغاء: مفتوح", "أكبر مبلغ: 200"]);
});
