import { useEffect, useState } from "react";
import { C } from "../constants/theme.js";
import { Card, CardHead, Btn, Badge } from "./ui.jsx";
import { DB } from "../db/db.js";
import { SETTINGS_KEY, GROUPS, AREAS, TOOL_CATALOG, readSettings, describeChanges } from "../../api/_lib/permissions.js";

/* ربط Claude و ChatGPT — العنوان الذي يُلصق في المساعد، والروابط القائمة مع إمكانية إلغائها.
   سجل الربط يحفظه الخادم في nk_store تحت "__mcp" (لا يدخل في النسخ الاحتياطية). */
const STATE_KEY = "__mcp";
const Switch = ({ on, onClick, disabled }) => (
  <div role="switch" aria-checked={on} onClick={disabled ? undefined : onClick} style={{ width: 34, height: 18, borderRadius: 9, position: "relative", flexShrink: 0, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1, background: on ? C.grl : "#ccc", transition: ".2s" }}>
    <div style={{ position: "absolute", width: 14, height: 14, borderRadius: "50%", background: "#fff", top: 2, right: on ? 2 : 18, transition: ".2s" }} />
  </div>
);
const Row = ({ label, sub, children }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, background: C.crm, borderRadius: 8, padding: ".5rem .7rem", marginBottom: 6, fontSize: 12.5 }}>
    <div><div style={{ fontWeight: 600 }}>{label}</div>{sub && <div style={{ fontSize: 11.5, color: C.mt }}>{sub}</div>}</div>
    {children}
  </div>
);
const GROUP_SUB = {
  read: "دائماً مفتوحة: التقارير والبحث",
  write: "يجهّز العملية ويعرضها عليك، ولا تُنفَّذ إلا بموافقتك",
  edit: "مقفول افتراضياً — كل تعديل يُعرض عليك أولاً",
  delete: "مقفول افتراضياً — نهائي، ويُعرض عليك أولاً ويُسجَّل في سجل التعديلات",
};
const when = (iso) => (iso ? new Date(iso).toLocaleString("ar-LY", { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function AssistantConnections({ ctx }) {
  const { showToast, confirm, user } = ctx;
  const address = `${window.location.origin}/mcp`;
  const [state, setState] = useState(() => DB.get(STATE_KEY, null));
  const [busy, setBusy] = useState(false);
  useEffect(() => DB.onRemoteChange(STATE_KEY, setState), []);
  const [saved, setSaved] = useState(() => readSettings(DB.get(SETTINGS_KEY, null)));
  const [draft, setDraft] = useState(saved);
  const [showTools, setShowTools] = useState(false);
  useEffect(() => DB.onRemoteChange(SETTINGS_KEY, (v) => { const r = readSettings(v); setSaved(r); setDraft(r); }), []);
  const changes = describeChanges(saved, draft);
  const setGroup = async (k) => {
    const on = !draft.groups[k];
    if (on && k === "delete" && !(await confirm("فتح الحذف والإلغاء للمساعد؟ يقدر يجهّز حذف مصروف أو زبون وإلغاء فاتورة، ولا يُنفَّذ شيء إلا بعد موافقتك في المحادثة.", { danger: true }))) return;
    setDraft(d => ({ ...d, groups: { ...d.groups, [k]: on } }));
  };
  const setArea = (k) => setDraft(d => ({ ...d, areas: { ...d.areas, [k]: !d.areas[k] } }));
  const setTool = (n) => setDraft(d => {
    const tools = { ...d.tools };
    if (tools[n] === false) delete tools[n]; else tools[n] = false;
    return { ...d, tools };
  });
  const saveSettings = async () => {
    if (!changes.length) return;
    setBusy(true);
    try {
      await DB.setNow(SETTINGS_KEY, draft);
      ctx.setAuditLog?.(al => [{ id: "AU-" + Date.now(), date: new Date().toISOString().slice(0, 10), by: user?.name || "—", type: "إعدادات ربط المساعد", detail: changes.join("، ") }, ...al]);
      DB.flush("auditLog");
      setSaved(draft);
      showToast("تم حفظ إعدادات الربط");
    } catch { showToast("تعذّر الحفظ — تأكد من الاتصال وحاول مجدداً"); }
    setBusy(false);
  };

  const grants = (state?.grants || []).filter(g => !g.revokedAt);
  const calls = (state?.calls || []).slice(0, 8);

  const copy = async () => {
    try { await navigator.clipboard.writeText(address); showToast("تم نسخ العنوان"); }
    catch { showToast("انسخ العنوان يدوياً"); }
  };

  // يُقرأ السجل من القاعدة نفسها قبل التعديل — الخادم قد يكون غيّره للتو
  const revoke = async (g) => {
    if (!(await confirm(`إلغاء ربط ${g.client} (${g.userName})؟ يتوقف فوراً ويحتاج موافقة جديدة للرجوع.`, { danger: true }))) return;
    setBusy(true);
    try {
      let cur = DB.get(STATE_KEY, null);
      if (DB.mode === "supabase" && DB.client) {
        const { data, error } = await DB.client.from("nk_store").select("v").eq("k", STATE_KEY).maybeSingle();
        if (error) throw error;
        cur = data?.v || cur;
      }
      const next = { ...(cur || {}), grants: (cur?.grants || []).map(x => (x.id === g.id ? { ...x, revokedAt: new Date().toISOString(), revokedBy: user?.name || "—" } : x)) };
      await DB.setNow(STATE_KEY, next);
      setState(next);
      showToast("تم إلغاء الربط");
    } catch { showToast("تعذّر إلغاء الربط — تأكد من الاتصال وحاول مجدداً"); }
    setBusy(false);
  };

  return (
    <Card className="nk-card-hover" style={{ marginTop: 12 }}>
      <CardHead title="🤖 ربط Claude و ChatGPT" sub="خلّي المساعد يقرأ المبيعات والحجوزات والديون والمخزون، ويجهّز تغييرات بسيطة لا تُنفَّذ إلا بموافقتك" />
      {DB.mode !== "supabase" && (
        <div style={{ fontSize: 12, color: C.red, background: C.redbg, borderRadius: 8, padding: ".6rem .8rem", marginBottom: 10 }}>
          الربط يحتاج الحفظ السحابي (Supabase) — النظام الآن يحفظ على هذا الجهاز فقط، فالمساعد لن يرى بياناته.
        </div>
      )}
      <div style={{ fontSize: 12.5, marginBottom: 6, fontWeight: 600 }}>عنوان الربط</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <code dir="ltr" style={{ flex: 1, background: C.crm, borderRadius: 8, padding: ".5rem .7rem", fontSize: 12.5, overflowX: "auto", whiteSpace: "nowrap" }}>{address}</code>
        <Btn sm onClick={copy}>نسخ</Btn>
      </div>
      <div style={{ fontSize: 11.5, color: C.mt, background: C.crm, borderRadius: 8, padding: ".6rem .8rem", lineHeight: 1.9, marginBottom: 12 }}>
        في Claude: الإعدادات ← الموصّلات (Connectors) ← إضافة موصّل مخصّص، الصق العنوان واضغط اتصال، ثم ادخل باسمك وكلمة سرك (حساب مدير) ووافق.
        المساعد لا يبيع من نقطة البيع ولا يحذف فواتير ولا يغيّر كلمات السر أو الإعدادات. أي إضافة أو تعديل أو حذف تسمح به هنا يعرضه عليك أولاً ولا يُنفَّذ إلا بعد موافقتك في المحادثة.
      </div>
      <div style={{ fontSize: 12.5, margin: "4px 0 6px", fontWeight: 600 }}>صلاحيات المساعد</div>
      <Row label="تشغيل الربط" sub="إيقافه يوقف كل المساعدين فوراً دون حذف الروابط"><Switch on={draft.enabled} onClick={() => setDraft(d => ({ ...d, enabled: !d.enabled }))} /></Row>
      {Object.entries(GROUPS).map(([k, label]) => (
        <Row key={k} label={label} sub={GROUP_SUB[k]}><Switch on={draft.groups[k]} disabled={k === "read" || !draft.enabled} onClick={() => setGroup(k)} /></Row>
      ))}
      <div style={{ fontSize: 12.5, margin: "10px 0 6px", fontWeight: 600 }}>الأقسام التي يراها المساعد</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: 6, marginBottom: 6 }}>
        {Object.entries(AREAS).map(([k, label]) => (
          <div key={k} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: C.crm, borderRadius: 8, padding: ".45rem .7rem", fontSize: 12.5 }}>
            <span>{label}</span><Switch on={draft.areas[k]} disabled={!draft.enabled} onClick={() => setArea(k)} />
          </div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: 8, margin: "10px 0" }}>
        <label style={{ fontSize: 12 }}>أكبر مبلغ في عملية واحدة (فارغ = بلا حد)
          <input type="number" min="0" value={draft.maxAmount ?? ""} onChange={e => setDraft(d => ({ ...d, maxAmount: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) }))} style={{ width: "100%", marginTop: 4, padding: ".45rem .6rem", borderRadius: 8, border: `1px solid ${C.bc}`, background: "transparent", color: "inherit", font: "inherit" }} />
        </label>
        <label style={{ fontSize: 12 }}>أقصى عدد طلبات في اليوم
          <input type="number" min="1" value={draft.dailyLimit} onChange={e => setDraft(d => ({ ...d, dailyLimit: Math.max(1, parseInt(e.target.value) || 1) }))} style={{ width: "100%", marginTop: 4, padding: ".45rem .6rem", borderRadius: 8, border: `1px solid ${C.bc}`, background: "transparent", color: "inherit", font: "inherit" }} />
        </label>
      </div>
      <div onClick={() => setShowTools(v => !v)} style={{ fontSize: 12.5, fontWeight: 600, cursor: "pointer", margin: "6px 0", color: C.gold }}>{showTools ? "▾" : "◂"} تخصيص كل أداة على حدة</div>
      {showTools && Object.entries(GROUPS).map(([g, gl]) => (
        <div key={g} style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11.5, color: C.mt, margin: "4px 0" }}>{gl}{!draft.groups[g] ? " — مقفولة كلها" : ""}</div>
          {TOOL_CATALOG.filter(t => t.group === g).map(t => (
            <Row key={t.name} label={t.title} sub={t.area && !draft.areas[t.area] ? `قسم «${AREAS[t.area]}» مقفول` : null}>
              <Switch on={draft.tools[t.name] !== false} disabled={!draft.enabled || !draft.groups[g] || (t.area && !draft.areas[t.area])} onClick={() => setTool(t.name)} />
            </Row>
          ))}
        </div>
      ))}
      {changes.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: C.gold + "14", border: `1px solid ${C.gold}`, borderRadius: 8, padding: ".5rem .7rem", margin: "8px 0 12px", fontSize: 12 }}>
          <span>تغييرات غير محفوظة: {changes.join("، ")}</span>
          <div style={{ display: "flex", gap: 6 }}><Btn sm onClick={() => setDraft(saved)}>تراجع</Btn><Btn sm gold disabled={busy} onClick={saveSettings}>حفظ</Btn></div>
        </div>
      )}
      <div style={{ fontSize: 11.5, color: C.mt, marginBottom: 12 }}>كل تغيير ينفّذه المساعد يظهر في سجل التعديلات، وكل تغيير في هذه الصلاحيات أيضاً.</div>
      <div style={{ fontSize: 12.5, marginBottom: 6, fontWeight: 600 }}>الروابط القائمة</div>
      {grants.length === 0 && <div style={{ fontSize: 12, color: C.mt, marginBottom: 8 }}>لا يوجد أي ربط حالياً.</div>}
      {grants.map(g => (
        <div key={g.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: C.crm, borderRadius: 8, padding: ".5rem .7rem", marginBottom: 6, fontSize: 12.5 }}>
          <div>
            <div style={{ fontWeight: 700 }}>{g.client} <Badge tone={g.write ? "gold" : "g"}>{g.write ? "قراءة + تغييرات بموافقة" : "قراءة فقط"}</Badge></div>
            <div style={{ fontSize: 11.5, color: C.mt }}>وافق عليه {g.userName} · {when(g.createdAt)} · آخر استخدام {when(g.lastUsedAt)}</div>
          </div>
          <Btn sm danger disabled={busy} onClick={() => revoke(g)}>إلغاء الربط</Btn>
        </div>
      ))}
      {calls.length > 0 && (
        <>
          <div style={{ fontSize: 12.5, margin: "10px 0 6px", fontWeight: 600 }}>آخر طلبات المساعد</div>
          {calls.map((c, i) => (
            <div key={i} style={{ fontSize: 11.5, color: C.mt, display: "flex", gap: 8 }}>
              <span dir="ltr">{when(new Date(c.at).toISOString())}</span><span>{c.tool}</span>{!c.ok && <Badge tone="r">لم يتم</Badge>}
            </div>
          ))}
        </>
      )}
    </Card>
  );
}
