// ربط Claude و ChatGPT بنظام نادي النخيل — الأساسيات المشتركة:
// الإعدادات من متغيرات البيئة، التوقيت، العناوين العامة، والتوقيع والتجزئة.
// لا يحتاج أي مكتبة خارجية: Node 18+ فيه fetch و crypto.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TZ = "Africa/Tripoli";
// ليبيا على UTC+2 طول السنة (بلا توقيت صيفي)
export const TZ_OFFSET = "+02:00";

/** إعدادات الربط من متغيرات بيئة Vercel. بلا MCP_SECRET يبقى الربط مقفولاً. */
export function config(env = process.env) {
  return {
    supabaseUrl: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || "").replace(/\/+$/, ""),
    // مفتاح service_role أفضل (يبقى في الخادم فقط)؛ وإلا مفتاح anon الذي يستخدمه النظام نفسه
    supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || "",
    secret: env.MCP_SECRET || "",
    // مفتاح إيقاف كامل للربط من Vercel دون حذف شيء
    enabled: env.MCP_ENABLED !== "0",
    redirectHosts: (env.MCP_REDIRECT_HOSTS || "claude.ai,claude.com,chatgpt.com,openai.com,localhost,127.0.0.1")
      .split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
  };
}

/** ما الناقص في الإعدادات، بكلام يفهمه من يضبط Vercel. null لو كل شيء جاهز. */
export function configProblem(cfg) {
  if (!cfg.enabled) return "ربط المساعد متوقف (MCP_ENABLED=0).";
  if (!cfg.supabaseUrl || !cfg.supabaseKey) return "إعدادات قاعدة البيانات ناقصة على الخادم (VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY).";
  if (!cfg.secret || cfg.secret.length < 32) return "مفتاح الربط MCP_SECRET غير مضبوط على الخادم (32 حرفاً على الأقل).";
  return null;
}

/** تاريخ اليوم بتوقيت طرابلس YYYY-MM-DD */
export function todayTripoli(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
/** الساعة بتوقيت طرابلس HH:MM */
export function timeTripoli(d) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(d));
}
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const monthStart = (iso) => `${iso.slice(0, 7)}-01`;

/** العنوان العام كما وصله الطلب (Vercel يمرر المضيف الأصلي) */
export function originOf(request) {
  const u = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || u.host;
  const proto = request.headers.get("x-forwarded-proto") || u.protocol.replace(":", "");
  return `${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`;
}
export const mcpUrl = (req) => `${originOf(req)}/mcp`;
export const resourceMetadataUrl = (req) => `${originOf(req)}/.well-known/oauth-protected-resource/mcp`;

// ── التوقيع والتجزئة ───────────────────────────────────────────────
export const sha256hex = (s) => createHash("sha256").update(s).digest("hex");
export const pkceS256 = (verifier) => createHash("sha256").update(verifier).digest("base64url");
export const randomId = (bytes = 12) => randomBytes(bytes).toString("base64url");
export function sameString(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** نفس طريقة النظام في حفظ كلمات السر: SHA-256(salt + password) بصيغة hex */
export function verifyClubPassword(password, salt, hash) {
  if (!salt || !hash || typeof password !== "string") return false;
  return sameString(sha256hex(String(salt) + password), String(hash));
}

const keyFor = (secret, purpose) => createHmac("sha256", secret).update(`nakheel-mcp:${purpose}`).digest();

/** رمز موقَّع لغرض واحد (code / access / refresh / client …) — لا يصلح لغرض آخر. */
export function sign(secret, purpose, payload, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, ...(ttlSeconds ? { exp: Date.now() + ttlSeconds * 1000 } : {}) })).toString("base64url");
  const sig = createHmac("sha256", keyFor(secret, purpose)).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function verify(secret, purpose, token) {
  if (typeof token !== "string" || token.length > 4000) return null;
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const body = token.slice(0, i); const sig = token.slice(i + 1);
  const want = createHmac("sha256", keyFor(secret, purpose)).update(body).digest("base64url");
  if (!sameString(want, sig)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.exp && p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}

/** هل يجوز إرجاع المدير لهذا العنوان بعد الموافقة؟ (مواقع Claude و ChatGPT، أو جهازه هو) */
export function redirectAllowed(uri, hosts) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return false;
  return hosts.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`));
}

// ── ردود HTTP ──────────────────────────────────────────────────────
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}
export function html(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
      ...headers,
    },
  });
}
export const redirect = (location) => new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });

/** جسم الطلب: JSON أو نموذج، أياً كان ما أرسله التطبيق */
export async function readBody(request) {
  const type = request.headers.get("content-type") || "";
  const text = await request.text();
  if (text.length > 256 * 1024) throw new Error("body too large");
  if (!text) return {};
  if (type.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  try { return JSON.parse(text); } catch {
    if (type.includes("json")) throw new Error("bad json");
    return Object.fromEntries(new URLSearchParams(text));
  }
}

export const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
