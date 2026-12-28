// Der eigentliche Dienst. Nutzt nur Web-Standards (Request/Response/fetch) und
// läuft deshalb unverändert unter Node, in Docker und als Cloudflare Worker.

import { loadConfig } from "./config.js";
import { accessUser, authorizeUrl, finishLogin } from "./providers.js";
import { cookie, randomToken, readCookie, seal, unseal } from "./session.js";
import { createStatusChecker } from "./status.js";
import { renderList, renderLogin, renderMessage } from "./page.js";

const FLOW_SECONDS = 600;

const HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function html(body, status = 200, cookies = []) {
  return respond(body, status, { "Content-Type": "text/html;charset=UTF-8" }, cookies);
}

function redirect(location, cookies = []) {
  return respond(null, 303, { Location: location }, cookies);
}

function respond(body, status, extra, cookies) {
  const headers = new Headers({ ...HEADERS, ...extra });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(body, { status, headers });
}

export function createApp(rawConfig, env = {}) {
  const config = loadConfig(rawConfig, env);
  const checkStatus = createStatusChecker(config);
  const secure = config.origin?.startsWith("https:") ?? false;
  const prefix = secure ? "__Host-" : "";
  const SESSION = prefix + "sitelist_session";
  const FLOW = prefix + "sitelist_login";

  const rolesOf = (user) => config.roles.filter((r) => r.match.some((m) => user.grants.includes(m)));

  // Zugelassen ist, wer eine Rolle hat oder auf der allow-Liste steht.
  // Eine leere allow-Liste lässt jedes Konto der eingerichteten Anbieter zu.
  const isAllowed = (user) =>
    !config.allow.length || rolesOf(user).length > 0 || config.allow.some((m) => user.grants.includes(m));

  async function currentUser(request) {
    if (config.access) return accessUser(config.access, config.origin, request);
    if (!config.providers.length) return null;
    const user = await unseal(config.secret, "session", readCookie(request, SESSION));
    // Nach einer Konfigurationsänderung kann eine alte Sitzung ungültig sein.
    const valid = user && config.providers.some((p) => p.id === user.provider) && isAllowed(user);
    return valid ? user : null;
  }

  async function overview(request, linkHost) {
    const user = await currentUser(request);
    if (user && !isAllowed(user)) return html(renderMessage(config, "denied", user.id), 403);
    if (!user && config.visibility === "login") {
      return config.access ? html(renderMessage(config, "denied"), 403) : html(renderLogin(config));
    }
    const roles = user ? rolesOf(user) : [];
    const names = new Set(["public", ...(user ? ["everyone"] : []), ...roles.map((r) => r.name)]);
    const visible = config.services
      .filter((s) => s.roles.some((r) => names.has(r)))
      .map((s) => ({ ...s, url: s.url.replaceAll("{host}", linkHost) }));
    return html(renderList(config, await checkStatus(visible), user, roles));
  }

  const callbackUrl = (provider) => `${config.origin}/auth/callback/${provider.id}`;

  async function startLogin(provider) {
    const flow = { provider: provider.id, state: randomToken(), nonce: randomToken(), verifier: randomToken() };
    const target = await authorizeUrl(provider, callbackUrl(provider), flow);
    const sealed = await seal(config.secret, "login", flow, FLOW_SECONDS);
    return redirect(target, [cookie(FLOW, sealed, FLOW_SECONDS, secure)]);
  }

  async function completeLogin(provider, request, url) {
    const clearFlow = cookie(FLOW, "", 0, secure);
    const flow = await unseal(config.secret, "login", readCookie(request, FLOW));
    const code = url.searchParams.get("code");
    if (!flow || !code || flow.provider !== provider.id || flow.state !== url.searchParams.get("state")) {
      return html(renderMessage(config, "failed"), 400, [clearFlow]);
    }
    const user = await finishLogin(provider, callbackUrl(provider), code, flow);
    if (!isAllowed(user)) return html(renderMessage(config, "denied", user.id), 403, [clearFlow]);

    // Nur Merkmale speichern, die in der Konfiguration vorkommen. Sonst könnte
    // das Cookie bei vielen Discord-Rollen zu groß werden.
    const session = {
      provider: provider.id, id: user.id, name: user.name, email: user.email,
      grants: user.grants.filter((g) => config.knownRules.has(g)),
    };
    const maxAge = Math.round(config.sessionHours * 3600);
    const sealed = await seal(config.secret, "session", session, maxAge);
    return redirect("/", [clearFlow, cookie(SESSION, sealed, maxAge, secure)]);
  }

  // linkHost: vom Browser genutzter Hostname, nur für {host} in Links
  async function route(request, linkHost) {
    const url = new URL(request.url);
    const path = url.pathname;
    const get = request.method === "GET" || request.method === "HEAD";

    if (get && path === "/") return overview(request, linkHost || url.hostname);
    if (get && path === "/healthz") return respond("ok", 200, { "Content-Type": "text/plain" }, []);

    if (config.providers.length) {
      if (get && path === "/auth/me") {
        const user = await currentUser(request);
        const body = user && { id: user.id, name: user.name, email: user.email, roles: rolesOf(user).map((r) => r.name) };
        return respond(JSON.stringify(body), user ? 200 : 401, { "Content-Type": "application/json" }, []);
      }
      if (!config.access) {
        if (get && path === "/login") return html(renderLogin(config));
        if (request.method === "POST" && path === "/auth/logout") {
          return redirect("/", [cookie(SESSION, "", 0, secure)]);
        }
        const match = path.match(/^\/auth\/(login|callback)\/([a-z0-9-]+)$/);
        const provider = match && config.providers.find((p) => p.id === match[2]);
        if (request.method === "GET" && provider) {
          try {
            return await (match[1] === "login" ? startLogin(provider) : completeLogin(provider, request, url));
          } catch (e) {
            console.error(`Login über ${provider.id}:`, e.message);
            return html(renderMessage(config, "failed"), 502);
          }
        }
      }
    }
    return html(renderMessage(config, "notFound"), 404);
  }

  return { config, fetch: route };
}
