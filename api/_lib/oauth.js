// كيف يأخذ Claude أو ChatGPT إذن مدير النادي (OAuth 2.1 كما يطلب MCP):
// يكتشف عناوين الدخول، يسجّل نفسه، يرسل المدير لصفحتنا ليدخل ويوافق، ثم يبدّل الرمز بمفاتيح.
// كل الرموز موقَّعة بـ MCP_SECRET، وسجل الموافقات في "__mcp" فيُلغى أي ربط فوراً.
import { createHmac } from "node:crypto";
import {
  json, html, redirect, readBody, originOf, mcpUrl, sign, verify, sha256hex, pkceS256, randomId,
  sameString, redirectAllowed, verifyClubPassword,
} from "./core.js";
import { withState, liveGrant } from "./state.js";
import { authorizePage, errorPage } from "./page.js";

export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 60 * 86400;
const CODE_TTL = 300;
const SCOPES = ["read", "write"];
const MANAGER = "مدير";

const clientSecretOf = (secret, clientId) => createHmac("sha256", secret).update(`nakheel-mcp:client-secret:${clientId}`).digest("base64url");
const clientOf = (secret, id) => (typeof id === "string" && id.startsWith("nkc_") ? verify(secret, "client", id.slice(4)) : null);
const cidHash = (id) => sha256hex(id).slice(0, 32);

function withParams(uri, p) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  return u.toString();
}
function sameResource(a, b) {
  try { const n = (s) => new URL(s).href.replace(/\/+$/, ""); return n(a) === n(b); } catch { return false; }
}

/** المستخدم المدير بالاسم كما في النظام */
export function findManager(users, name) {
  const n = String(name || "").trim().replace(/\s+/g, " ");
  if (!n) return null;
  return (users || []).find(u => String(u.name || "").trim().replace(/\s+/g, " ") === n) || null;
}
export const isActiveManager = (u) => !!u && u.role === MANAGER && u.active !== false;

export function protectedResource(req) {
  return json({ resource: mcpUrl(req), authorization_servers: [originOf(req)], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "نادي النخيل" });
}
export function serverMetadata(req) {
  const o = originOf(req);
  return json({
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`,
    revocation_endpoint: `${o}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: SCOPES,
  });
}

/** تسجيل تطبيق (Dynamic Client Registration) — بلا حفظ: هوية التطبيق نفسها موقَّعة */
export async function register(req, cfg) {
  let b;
  try { b = await readBody(req); } catch { return json({ error: "invalid_client_metadata" }, 400); }
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter(u => typeof u === "string" && u.length <= 500).slice(0, 10) : [];
  if (!uris.length) return json({ error: "invalid_redirect_uri", error_description: "redirect_uris is required" }, 400);
  const bad = uris.find(u => !redirectAllowed(u, cfg.redirectHosts));
  if (bad) return json({ error: "invalid_redirect_uri", error_description: `This redirect address is not allowed: ${bad}` }, 400);
  const method = ["none", "client_secret_post", "client_secret_basic"].includes(b.token_endpoint_auth_method) ? b.token_endpoint_auth_method : "none";
  // eslint-disable-next-line no-control-regex
  const name = String(b.client_name || "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 60) || new URL(uris[0]).hostname;
  const clientId = `nkc_${sign(cfg.secret, "client", { n: name, r: uris, m: method, t: Date.now() })}`;
  return json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    ...(method !== "none" ? { client_secret: clientSecretOf(cfg.secret, clientId), client_secret_expires_at: 0 } : {}),
    client_name: name, redirect_uris: uris, token_endpoint_auth_method: method,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: SCOPES.join(" "),
  }, 201);
}

function checkAuthorize(req, cfg, raw) {
  const s = (k) => (typeof raw[k] === "string" ? raw[k] : undefined);
  const cid = s("client_id") || "";
  const client = clientOf(cfg.secret, cid);
  if (!client) return { fail: "التطبيق اللي طلب الربط مش معروف. ارجع له وابدأ الربط من جديد." };
  const ruri = s("redirect_uri") || "";
  if (!client.r.includes(ruri)) return { fail: "عنوان الرجوع مش مطابق للتطبيق اللي طلب الربط." };
  if (!redirectAllowed(ruri, cfg.redirectHosts)) return { fail: "الموقع اللي طلب الربط مش من المواقع المسموحة." };
  const state = s("state")?.slice(0, 1000);
  const back = (error, desc) => ({ back: withParams(ruri, { error, error_description: desc, state }) });
  if (s("response_type") !== "code") return back("unsupported_response_type");
  const challenge = s("code_challenge");
  if (!challenge || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge) || s("code_challenge_method") !== "S256") return back("invalid_request", "PKCE with S256 is required");
  const resource = s("resource");
  if (resource && !sameResource(resource, mcpUrl(req))) return back("invalid_target", "Unknown resource");
  return {
    ok: {
      params: { response_type: "code", client_id: cid, redirect_uri: ruri, state, code_challenge: challenge, code_challenge_method: "S256", scope: s("scope")?.slice(0, 300), resource },
      client: client.n, site: new URL(ruri).host,
    },
  };
}

export async function authorizeGet(req, cfg) {
  const raw = Object.fromEntries(new URL(req.url).searchParams);
  const c = checkAuthorize(req, cfg, raw);
  if (c.fail) return html(errorPage(c.fail), 400);
  if (c.back) return redirect(c.back);
  const asked = (c.ok.params.scope || "").split(/\s+/);
  return html(authorizePage({ ...c.ok, write: !c.ok.params.scope || asked.includes("write") }));
}

export async function authorizePost(req, cfg, store) {
  let raw;
  try { raw = await readBody(req); } catch { return html(errorPage("طلب غير صالح."), 400); }
  const c = checkAuthorize(req, cfg, raw);
  if (c.fail) return html(errorPage(c.fail), 400);
  if (c.back) return redirect(c.back);
  const { params, client, site } = c.ok;
  if (raw.action === "deny") return redirect(withParams(params.redirect_uri, { error: "access_denied", state: params.state }));
  const write = raw.allow_write === "1";
  const name = typeof raw.username === "string" ? raw.username.slice(0, 100) : "";
  const pass = typeof raw.password === "string" ? raw.password.slice(0, 200) : "";
  const page = (error) => html(authorizePage({ params, client, site, write, name, error }));

  const { users } = await store.read(["users"]);
  const u = findManager(users, name);
  const now = Date.now();
  // محاولات خاطئة: 5 مرات ثم قفل 15 دقيقة لهذا المستخدم
  const key = u ? String(u.id) : `?${sha256hex(name).slice(0, 12)}`;
  const locked = await withState(store, (s) => (s.fails[key]?.until > now ? s.fails[key].until : 0));
  if (locked) return page(`محاولات كثيرة خاطئة. جرّب بعد ${Math.ceil((locked - now) / 60000)} دقيقة.`);
  const good = u && verifyClubPassword(pass, u.passwordSalt, u.passwordHash);
  if (!good) {
    await withState(store, (s) => {
      const f = s.fails[key] && s.fails[key].until > now - 900000 ? s.fails[key] : { n: 0, until: 0 };
      f.n += 1;
      f.until = f.n >= 5 ? now + 900000 : now;
      if (f.n >= 5) f.n = 0;
      s.fails[key] = f;
    });
    if (u && !u.passwordHash) return page("هذا الحساب ما عندهوش كلمة سر محفوظة. ادخل للنظام مرة وحدد كلمة سر، وبعدها جرّب.");
    return page("الاسم أو كلمة السر غير صحيحة.");
  }
  if (!isActiveManager(u)) return page("بس حساب المدير يقدر يربط المساعد. ادخل بحساب مدير.");

  const grantId = randomId(9);
  await withState(store, (s) => {
    delete s.fails[key];
    s.grants.unshift({ id: grantId, userId: u.id, userName: u.name, client, site, write, createdAt: new Date(now).toISOString(), ver: 1 });
    s.grants = s.grants.slice(0, 50);
  });
  const code = sign(cfg.secret, "code", { g: grantId, c: cidHash(params.client_id), r: params.redirect_uri, ch: params.code_challenge, j: randomId(9) }, CODE_TTL);
  return redirect(withParams(params.redirect_uri, { code, state: params.state }));
}

function clientCredentials(req, b) {
  let cid = typeof b.client_id === "string" ? b.client_id : undefined;
  let secret = typeof b.client_secret === "string" ? b.client_secret : undefined;
  const basic = /^Basic\s+(.+)$/i.exec(req.headers.get("authorization") || "");
  if (basic) {
    const [u, p] = Buffer.from(basic[1], "base64").toString().split(":");
    try { cid = decodeURIComponent(u || ""); secret = decodeURIComponent(p || ""); } catch { return null; }
  }
  return { cid, secret };
}

export async function token(req, cfg, store) {
  const fail = (error, desc, status = 400) => json({ error, ...(desc ? { error_description: desc } : {}) }, status, { pragma: "no-cache" });
  let b;
  try { b = await readBody(req); } catch { return fail("invalid_request"); }
  const cc = clientCredentials(req, b);
  if (!cc) return fail("invalid_client", "Bad client credentials", 401);
  const client = clientOf(cfg.secret, cc.cid);
  if (!client) return fail("invalid_client", "Unknown client", 401);
  if (client.m !== "none" && !(cc.secret && sameString(cc.secret, clientSecretOf(cfg.secret, cc.cid)))) return fail("invalid_client", "Bad client secret", 401);
  if (typeof b.resource === "string" && b.resource && !sameResource(b.resource, mcpUrl(req))) return fail("invalid_target", "Unknown resource");

  const { users } = await store.read(["users"]);
  const now = Date.now();
  let outcome;
  if (b.grant_type === "authorization_code") {
    const code = verify(cfg.secret, "code", b.code);
    if (!code || typeof b.code_verifier !== "string") return fail("invalid_grant", "The code is wrong, used or expired");
    if (code.c !== cidHash(cc.cid)) return fail("invalid_grant", "The code belongs to another app");
    if (typeof b.redirect_uri === "string" && b.redirect_uri && b.redirect_uri !== code.r) return fail("invalid_grant", "redirect_uri does not match");
    if (!sameString(pkceS256(b.code_verifier), code.ch)) return fail("invalid_grant", "PKCE check failed");
    outcome = await withState(store, (s) => {
      if (s.used.some(x => x.j === code.j)) return { err: "The code was already used" };
      s.used.push({ j: code.j, exp: code.exp });
      const g = liveGrant(s, code.g);
      if (!g) return { err: "This connection was removed" };
      return { g: { ...g } };
    });
  } else if (b.grant_type === "refresh_token") {
    const rt = verify(cfg.secret, "refresh", b.refresh_token);
    if (!rt || rt.c !== cidHash(cc.cid)) return fail("invalid_grant", "The refresh token is wrong or expired");
    outcome = await withState(store, (s) => {
      const g = liveGrant(s, rt.g);
      if (!g) return { err: "This connection was removed" };
      // كل مفتاح تجديد يصلح مرة؛ إعادة المحاولة خلال 30 ثانية (طلبان معاً) تُقبل
      const fresh = rt.v === g.ver;
      const retry = rt.v === g.prevVer && now - (g.rotatedAt || 0) < 30000;
      if (!fresh && !retry) return { err: "The refresh token was already used" };
      if (fresh) { g.prevVer = g.ver; g.ver += 1; g.rotatedAt = now; }
      return { g: { ...g } };
    });
  } else {
    return fail("unsupported_grant_type");
  }
  if (outcome.err) return fail("invalid_grant", outcome.err);
  const g = outcome.g;
  const u = (users || []).find(x => String(x.id) === String(g.userId));
  if (!isActiveManager(u)) return fail("invalid_grant", "The manager account is no longer active");
  const access = sign(cfg.secret, "access", { g: g.id, j: randomId(6) }, ACCESS_TTL);
  const refresh = sign(cfg.secret, "refresh", { g: g.id, v: g.ver, c: cidHash(cc.cid), j: randomId(6) }, REFRESH_TTL);
  return json({ access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token: refresh, scope: g.write ? "read write" : "read" }, 200, { pragma: "no-cache" });
}

/** التطبيق يتخلى عن مفتاح؛ التخلي عن مفتاح التجديد ينهي الربط كله */
export async function revoke(req, cfg, store) {
  let b = {};
  try { b = await readBody(req); } catch { /* ignore */ }
  const rt = verify(cfg.secret, "refresh", b.token);
  if (rt) {
    await withState(store, (s) => {
      const g = liveGrant(s, rt.g);
      if (g) g.revokedAt = new Date().toISOString();
    });
  }
  return json({}, 200);
}
