// دالة Vercel واحدة لكل ربط المساعد (Claude و ChatGPT). العناوين العامة توجَّه لها من vercel.json:
//   /mcp                                  ← خادم MCP
//   /oauth/register|authorize|token|revoke ← إذن المدير
//   /.well-known/oauth-*                  ← كيف يكتشف التطبيق عناوين الدخول
import { config, configProblem, json, html } from "./_lib/core.js";
import { createStore, StoreError } from "./_lib/store.js";
import { protectedResource, serverMetadata, register, authorizeGet, authorizePost, token, revoke } from "./_lib/oauth.js";
import { mcpPost, mcpGet } from "./_lib/mcp.js";
import { errorPage } from "./_lib/page.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id",
  "access-control-expose-headers": "www-authenticate, mcp-session-id",
};
const withCors = (res, route) => {
  // صفحة الدخول للمتصفح فقط: لا تُفتح لمواقع أخرى
  if (route === "authorize") return res;
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
  return res;
};

export async function route(request, env = process.env, deps = {}) {
  const r = new URL(request.url).searchParams.get("r") || "";
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return withCors(new Response(null, { status: 204 }), r);
  const cfg = config(env);
  // اكتشاف العناوين لا يحتاج قاعدة البيانات
  if (r === "prm" && method === "GET") return withCors(protectedResource(request), r);
  if (r === "asm" && method === "GET") return withCors(serverMetadata(request), r);
  if (r === "mcp" && method === "GET") return withCors(mcpGet(request), r);
  const problem = configProblem(cfg);
  if (problem) {
    if (r === "authorize") return html(errorPage(problem), 503);
    return withCors(json({ error: "temporarily_unavailable", error_description: problem }, 503), r);
  }
  const store = deps.store || createStore(cfg);
  try {
    let res;
    if (r === "mcp" && method === "POST") res = await mcpPost(request, cfg, store);
    else if (r === "mcp" && method === "DELETE") res = new Response(JSON.stringify({ error: "Use POST" }), { status: 405, headers: { allow: "POST" } });
    else if (r === "register" && method === "POST") res = await register(request, cfg);
    else if (r === "authorize" && method === "GET") res = await authorizeGet(request, cfg);
    else if (r === "authorize" && method === "POST") res = await authorizePost(request, cfg, store);
    else if (r === "token" && method === "POST") res = await token(request, cfg, store);
    else if (r === "revoke" && method === "POST") res = await revoke(request, cfg, store);
    else res = json({ error: "not_found" }, 404);
    return withCors(res, r);
  } catch (e) {
    const msg = e instanceof StoreError ? e.message : "صار خطأ في الخادم.";
    if (!(e instanceof StoreError)) console.error("assistant", r, e);
    if (r === "authorize") return html(errorPage(msg), 500);
    return withCors(json({ error: "server_error", error_description: msg }, 500), r);
  }
}

export const GET = (request) => route(request);
export const POST = (request) => route(request);
export const DELETE = (request) => route(request);
export const OPTIONS = (request) => route(request);
