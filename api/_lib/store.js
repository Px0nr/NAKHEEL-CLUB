// قراءة وكتابة جدول nk_store (كل مجموعة بيانات مستند JSON تحت مفتاحها) عبر واجهة Supabase REST.
// الكتابة بحذر: تُقرأ النسخة الحالية وتُكتب فقط إذا لم يغيّرها جهاز آخر في الأثناء،
// وإلا تُعاد القراءة ويُعاد الحساب (حتى 4 مرات). لا تغيير على هيكل القاعدة.

export class StoreError extends Error {}

export function createStore({ supabaseUrl, supabaseKey, fetchImpl = fetch }) {
  const base = `${supabaseUrl}/rest/v1/nk_store`;
  const headers = { apikey: supabaseKey, authorization: `Bearer ${supabaseKey}`, "content-type": "application/json" };
  const quote = (k) => `"${String(k).replace(/["\\]/g, "")}"`;

  async function call(url, init) {
    let res;
    try { res = await fetchImpl(url, { ...init, headers: { ...headers, ...(init?.headers || {}) } }); } catch (e) {
      throw new StoreError(`تعذّر الوصول لقاعدة البيانات: ${e.message}`);
    }
    const text = await res.text();
    if (!res.ok) throw new StoreError(`قاعدة البيانات رفضت الطلب (${res.status})`);
    return text ? JSON.parse(text) : null;
  }

  /** قراءة عدة مفاتيح مرة واحدة → { key: { v, updated_at } } */
  async function readMany(keys) {
    const rows = await call(`${base}?select=k,v,updated_at&k=in.(${keys.map(quote).join(",")})`, { method: "GET" });
    const out = {};
    for (const r of rows || []) out[r.k] = { v: r.v, updated_at: r.updated_at };
    return out;
  }

  async function read(keys) {
    const m = await readMany(keys);
    const out = {};
    for (const k of keys) out[k] = m[k]?.v;
    return out;
  }

  /**
   * تعديل مفتاح واحد: fn(القيمة الحالية) تعيد القيمة الجديدة، أو undefined لعدم الكتابة.
   * لا تُكتب القيمة إلا إذا بقي المستند كما قُرئ.
   */
  async function mutate(key, fn, { tries = 4 } = {}) {
    for (let i = 0; i < tries; i++) {
      const cur = (await readMany([key]))[key];
      const next = await fn(cur ? structuredClone(cur.v) : undefined);
      if (next === undefined) return cur?.v;
      const now = new Date().toISOString();
      if (cur) {
        const same = cur.updated_at ? `eq.${encodeURIComponent(cur.updated_at)}` : "is.null";
        const rows = await call(`${base}?k=eq.${encodeURIComponent(key)}&updated_at=${same}`, {
          method: "PATCH", headers: { prefer: "return=representation" }, body: JSON.stringify({ v: next, updated_at: now }),
        });
        if (rows?.length) return next;
      } else {
        const rows = await call(`${base}?on_conflict=k`, {
          method: "POST", headers: { prefer: "return=representation,resolution=ignore-duplicates" }, body: JSON.stringify({ k: key, v: next, updated_at: now }),
        });
        if (rows?.length) return next;
      }
    }
    throw new StoreError("البيانات تتغيّر الآن من جهاز آخر. جرّب بعد لحظات.");
  }

  return { read, readMany, mutate };
}
