// سجل الربط نفسه، محفوظ في nk_store تحت المفتاح "__mcp" (المفاتيح التي تبدأ بـ __ لا تدخل
// في النسخ الاحتياطية ولا تظهر في شاشات النظام). فيه:
//   grants  — كل ربط وافق عليه مدير: لأي تطبيق، بأي صلاحية، ومتى أُلغي
//   pending — تغييرات جهّزها المساعد وتنتظر موافقة المدير في المحادثة
//   used    — رموز دخول استُعملت (كل رمز يصلح مرة واحدة)
//   fails   — محاولات كلمة سر خاطئة لكل مستخدم (قفل مؤقت بعد 5)
//   calls   — آخر 300 طلب من المساعد (للمراجعة)
export const STATE_KEY = "__mcp";
const MAX_CALLS = 300;

export function emptyState() {
  return { grants: [], pending: [], used: [], fails: {}, calls: [], daily: null };
}

export function normState(s) {
  const o = s && typeof s === "object" && !Array.isArray(s) ? s : {};
  return {
    grants: Array.isArray(o.grants) ? o.grants : [],
    pending: Array.isArray(o.pending) ? o.pending : [],
    used: Array.isArray(o.used) ? o.used : [],
    fails: o.fails && typeof o.fails === "object" ? o.fails : {},
    calls: Array.isArray(o.calls) ? o.calls : [],
    daily: o.daily && typeof o.daily === "object" ? o.daily : null,
  };
}

/** يحذف ما انتهى: رموز قديمة، تغييرات انتهت مهلتها، سجل أطول من اللازم */
export function prune(s, now = Date.now()) {
  s.used = s.used.filter(u => u.exp > now);
  s.pending = s.pending.filter(p => (p.status === "pending" ? p.exp > now - 86400000 : p.at > now - 7 * 86400000)).slice(0, 100);
  s.calls = s.calls.slice(0, MAX_CALLS);
  for (const [k, f] of Object.entries(s.fails)) if (!f || f.until < now - 3600000) delete s.fails[k];
  return s;
}

/** تعديل السجل بأمان؛ fn تغيّر النسخة وتعيد أي نتيجة */
export async function withState(store, fn) {
  let result;
  await store.mutate(STATE_KEY, (cur) => {
    const s = prune(normState(cur));
    result = fn(s);
    return s;
  });
  return result;
}

export async function readState(store) {
  return normState((await store.read([STATE_KEY]))[STATE_KEY]);
}

export function liveGrant(s, id) {
  return s.grants.find(g => g.id === id && !g.revokedAt) || null;
}

export function pushCall(s, entry) {
  s.calls.unshift({ at: Date.now(), ...entry });
  s.calls.length = Math.min(s.calls.length, MAX_CALLS);
}
