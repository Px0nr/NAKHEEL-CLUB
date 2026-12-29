// الصفحة التي يراها المدير عندما يطلب Claude أو ChatGPT الربط بالنظام: يدخل باسمه وكلمة سره
// في نظام نادي النخيل، يرى أي تطبيق يطلب وإلى أي موقع يرجعه، يختار الصلاحية، ويوافق.
// HTML بسيط بلا أي سكربت.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const STYLE = `
:root{--bg:#0a2712;--card:#fffdf7;--ink:#1a1a18;--muted:#6b6a62;--line:#e3dcc8;--brand:#1a5c2e;--gold:#c9a84c;--warn:#a23b1f;--soft:#f4efe0}
@media (prefers-color-scheme:dark){:root{--card:#1e1b16;--ink:#efe9da;--muted:#a59f90;--line:#3a3428;--soft:#2a251c;--brand:#3fa05f}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 30% 0,#1a5c2e,#0a2712 70%);color:var(--ink);font:16px/1.65 Tajawal,system-ui,"Segoe UI",Tahoma,sans-serif}
main{max-width:450px;margin:0 auto;padding:28px 16px 40px}
.brand{color:#f0d080;font-weight:800;font-size:21px;margin-bottom:14px;text-align:center}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px;box-shadow:0 10px 40px rgba(0,0,0,.25)}
h1{font-size:19px;margin:0 0 8px}p{margin:0 0 12px}.muted{color:var(--muted);font-size:14px}
.site{display:inline-block;direction:ltr;font-weight:700;background:var(--soft);border-radius:6px;padding:0 6px}
label{display:block;font-weight:600;margin:12px 0 4px}
input[type=text],input[type=password]{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit}
.check{display:flex;gap:10px;align-items:flex-start;background:var(--soft);border-radius:10px;padding:10px 12px;margin-top:12px;font-weight:400}
.check input{margin-top:6px}
.err{background:#fbe9e4;color:var(--warn);border-radius:10px;padding:9px 12px;margin-bottom:12px;font-weight:600}
.row{display:flex;gap:10px;margin-top:18px}
button{flex:1;font:inherit;font-weight:700;padding:12px;border-radius:10px;border:1px solid var(--line);cursor:pointer;background:transparent;color:inherit}
button.go{background:var(--brand);border-color:var(--brand);color:#fff}
ul{margin:0 0 12px;padding-inline-start:20px}li{margin-bottom:4px}
`;

const shell = (body) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>ربط المساعد — نادي النخيل</title><style>${STYLE}</style></head>
<body><main><div class="brand">🌴 نادي النخيل</div>${body}</main></body></html>`;

/** params: ما أرسله التطبيق (يعاد في النموذج كما هو) */
export function authorizePage({ params, client, site, error, name = "", write = true }) {
  const hidden = Object.entries(params).filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  return shell(`<div class="card">
<h1>${esc(client)} يطلب الربط بنظام النادي</h1>
<p class="muted">بعد الموافقة يرجعك إلى <span class="site">${esc(site)}</span>. وافق فقط إذا كنت أنت من طلب الربط الآن.</p>
<p>يقدر المساعد:</p>
<ul><li>يقرأ المبيعات والحجوزات والزبائن والديون والمخزون والمصاريف والتقارير.</li>
<li>يجهّز فقط ما فتحه المدير في إعدادات النظام (الإضافة، التعديل، الحذف)، ولا يُنفَّذ أي تغيير إلا بعد موافقتك في المحادثة.</li>
<li>لا يبيع من نقطة البيع ولا يحذف فواتير ولا يغيّر كلمات السر أو الإعدادات.</li></ul>
${error ? `<div class="err">${esc(error)}</div>` : ""}
<form method="post" action="/oauth/authorize">${hidden}
<label for="n">اسمك في النظام (حساب مدير)</label>
<input id="n" name="username" type="text" autocomplete="username" required value="${esc(name)}">
<label for="p">كلمة السر</label>
<input id="p" name="password" type="password" autocomplete="current-password" required>
<label class="check"><input type="checkbox" name="allow_write" value="1"${write ? " checked" : ""}>
<span>يقدر يجهّز تغييرات (حسب ما هو مفتوح في الإعدادات ← الأمان ← ربط Claude). لا يُنفَّذ أي تغيير إلا بعد موافقتك عليه في المحادثة.</span></label>
<div class="row"><button class="go" type="submit" name="action" value="allow">موافق، اربط</button>
<button type="submit" name="action" value="deny" formnovalidate>رفض</button></div>
</form></div>`);
}

export function errorPage(message) {
  return shell(`<div class="card"><h1>ما نقدروش نكمّلو الربط</h1><p>${esc(message)}</p>
<p class="muted">ارجع للتطبيق اللي طلب الربط وجرّب من جديد.</p></div>`);
}

export function addressPage(url) {
  return shell(`<div class="card"><h1>هذا عنوان ربط المساعد</h1>
<p>انسخ هذا العنوان والصقه في Claude (الإعدادات ← الموصّلات ← إضافة موصّل مخصّص) أو في ChatGPT:</p>
<p><span class="site">${esc(url)}</span></p>
<p class="muted">بعدها يطلب منك الدخول بحساب مدير في النظام والموافقة.</p></div>`);
}
