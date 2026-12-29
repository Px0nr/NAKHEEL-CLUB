import { useEffect, useState } from "react";
import { C } from "../constants/theme.js";
import { Card, CardHead, Btn, Badge } from "./ui.jsx";
import { DB } from "../db/db.js";

/* ربط Claude و ChatGPT — العنوان الذي يُلصق في المساعد، والروابط القائمة مع إمكانية إلغائها.
   سجل الربط يحفظه الخادم في nk_store تحت "__mcp" (لا يدخل في النسخ الاحتياطية). */
const STATE_KEY = "__mcp";
const when = (iso) => (iso ? new Date(iso).toLocaleString("ar-LY", { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function AssistantConnections({ ctx }) {
  const { showToast, confirm, user } = ctx;
  const address = `${window.location.origin}/mcp`;
  const [state, setState] = useState(() => DB.get(STATE_KEY, null));
  const [busy, setBusy] = useState(false);
  useEffect(() => DB.onRemoteChange(STATE_KEY, setState), []);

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
        المساعد لا يبيع ولا يلغي فواتير ولا يحذف شيئاً؛ قبض الدفعات والمصاريف والحجوزات المسبقة يعرضها عليك أولاً ولا تُنفَّذ إلا بعد موافقتك في المحادثة.
      </div>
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
