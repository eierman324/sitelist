// Login-Anbieter. Jeder liefert am Ende dasselbe Format:
//   { id, name, email, grants }
// "grants" sind Merkmale wie "discord-role:123", gegen die die Regeln aus der
// Konfiguration (roles.*.match und allow) verglichen werden.

import { decodeJson, readCookie, sha256 } from "./session.js";

const HTTP_TIMEOUT_MS = 10000;
const USER_AGENT = "sitelist";

async function getJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Accept: "application/json", "User-Agent": USER_AGENT, ...options.headers },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!res.ok) {
    const error = new Error(`${new URL(url).host} antwortet mit HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

const bearer = (token) => ({ headers: { Authorization: "Bearer " + token } });

function makeUser(provider, { id, name, email, emailTrusted, grants = [] }) {
  const userId = `user:${provider.id}:${id}`;
  const all = [userId, `provider:${provider.id}`, ...grants];
  if (email && emailTrusted) {
    const mail = email.toLowerCase();
    all.push("email:" + mail, "domain:" + mail.split("@").pop());
  }
  return { id: userId, name: name || "", email: email || "", grants: all };
}

// ---------- Discord ----------

const DISCORD_API = "https://discord.com/api/v10";

async function discordUser(provider, tokens) {
  const auth = bearer(tokens.access_token);
  const me = await getJson(DISCORD_API + "/users/@me", auth);
  const grants = [];
  for (const guildId of provider.guildIds) {
    try {
      const member = await getJson(`${DISCORD_API}/users/@me/guilds/${guildId}/member`, auth);
      grants.push("discord-guild:" + guildId, ...member.roles.map((r) => "discord-role:" + r));
    } catch (e) {
      if (e.status !== 404) throw e; // 404 = nicht auf dem Server
    }
  }
  return makeUser(provider, {
    id: me.id, name: me.global_name || me.username, email: me.email, emailTrusted: me.verified === true, grants,
  });
}

// ---------- GitHub ----------

async function githubUser(provider, tokens) {
  const auth = bearer(tokens.access_token);
  const [me, emails] = await Promise.all([
    getJson("https://api.github.com/user", auth),
    getJson("https://api.github.com/user/emails", auth),
  ]);
  const primary = emails.find((e) => e.primary && e.verified);
  return makeUser(provider, { id: me.id, name: me.name || me.login, email: primary?.email, emailTrusted: true });
}

// ---------- OpenID Connect (Google, Microsoft, Authentik, Keycloak ...) ----------

const discoveryCache = new Map();

function issuerOf(provider) {
  if (provider.type === "google") return "https://accounts.google.com";
  if (provider.type === "microsoft") return `https://login.microsoftonline.com/${provider.tenant}/v2.0`;
  return provider.issuer;
}

const trimSlash = (s) => s.replace(/\/+$/, "");

async function discover(provider) {
  const issuer = trimSlash(issuerOf(provider));
  if (!discoveryCache.has(issuer)) {
    const doc = await getJson(issuer + "/.well-known/openid-configuration");
    // Microsoft nennt statt des Tenants eine Vorlage bzw. die Tenant-ID.
    if (provider.type !== "microsoft" && trimSlash(doc.issuer) !== issuer) {
      throw new Error("issuer stimmt nicht mit dem Discovery-Dokument überein");
    }
    discoveryCache.set(issuer, doc);
  }
  return discoveryCache.get(issuer);
}

async function oidcUser(provider, tokens, flow) {
  const doc = await discover(provider);
  // Das ID-Token kommt per TLS direkt vom Token-Endpunkt. Laut OIDC Core 3.1.3.7
  // ersetzt das die Signaturprüfung, die Claims müssen trotzdem geprüft werden.
  const idToken = decodeJson(tokens.id_token.split(".")[1]);
  const audience = [].concat(idToken.aud);
  if (idToken.iss !== doc.issuer.replace("{tenantid}", idToken.tid)) throw new Error("falscher issuer im ID-Token");
  if (!audience.includes(provider.clientId)) throw new Error("ID-Token gilt für eine andere App");
  if (!(idToken.exp > Date.now() / 1000 - 60)) throw new Error("ID-Token ist abgelaufen");
  if (idToken.nonce !== flow.nonce) throw new Error("falsche nonce im ID-Token");

  let claims = idToken;
  if (provider.type === "oidc" && doc.userinfo_endpoint) {
    // Manche Server (z. B. Authelia) liefern Name, E-Mail und Gruppen nur hier.
    const info = await getJson(doc.userinfo_endpoint, bearer(tokens.access_token));
    if (info.sub !== idToken.sub) throw new Error("userinfo gehört zu einem anderen Nutzer");
    claims = { ...info, ...idToken };
  }

  const microsoft = provider.type === "microsoft";
  const groups = [].concat(claims[provider.groupsClaim || "groups"] || [], microsoft ? claims.roles || [] : []);
  return makeUser(provider, {
    id: microsoft ? `${claims.tid}.${claims.oid}` : claims.sub,
    name: claims.name || claims.preferred_username,
    email: claims.email,
    emailTrusted: provider.trustEmail ?? claims.email_verified === true,
    grants: groups.map((g) => `group:${provider.id}:${g}`),
  });
}

// ---------- gemeinsamer Ablauf ----------

async function settings(provider) {
  if (provider.type === "discord") {
    return {
      authorize: "https://discord.com/oauth2/authorize",
      token: DISCORD_API + "/oauth2/token",
      scope: "identify email" + (provider.guildIds.length ? " guilds.members.read" : ""),
      user: discordUser,
    };
  }
  if (provider.type === "github") {
    return {
      authorize: "https://github.com/login/oauth/authorize",
      token: "https://github.com/login/oauth/access_token",
      scope: "read:user user:email",
      pkce: true,
      user: githubUser,
    };
  }
  const doc = await discover(provider);
  const methods = doc.token_endpoint_auth_methods_supported || ["client_secret_basic"];
  return {
    authorize: doc.authorization_endpoint,
    token: doc.token_endpoint,
    scope: provider.scope || "openid profile email",
    pkce: provider.type === "microsoft" || (doc.code_challenge_methods_supported || []).includes("S256"),
    basicAuth: !methods.includes("client_secret_post"),
    oidc: true,
    user: oidcUser,
  };
}

export async function authorizeUrl(provider, redirectUri, flow) {
  const s = await settings(provider);
  const url = new URL(s.authorize);
  const params = {
    response_type: "code", client_id: provider.clientId, redirect_uri: redirectUri, scope: s.scope, state: flow.state,
  };
  if (s.oidc) params.nonce = flow.nonce;
  if (s.pkce) {
    params.code_challenge = await sha256(flow.verifier);
    params.code_challenge_method = "S256";
  }
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

export async function finishLogin(provider, redirectUri, code, flow) {
  const s = await settings(provider);
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  const headers = {};
  if (s.basicAuth) {
    headers.Authorization = "Basic "
      + btoa(encodeURIComponent(provider.clientId) + ":" + encodeURIComponent(provider.clientSecret));
  } else {
    body.set("client_id", provider.clientId);
    body.set("client_secret", provider.clientSecret);
  }
  if (s.pkce) body.set("code_verifier", flow.verifier);

  const tokens = await getJson(s.token, { method: "POST", body, headers });
  if (!tokens.access_token) throw new Error("kein Token erhalten: " + (tokens.error || "unbekannter Fehler"));
  return s.user(provider, tokens, flow);
}

// ---------- Cloudflare Access ----------

// Access prüft das Cookie selbst. Gefragt wird immer unter der konfigurierten
// Adresse, nie unter dem (fälschbaren) Host der Anfrage.
export async function accessUser(provider, origin, request) {
  const token = readCookie(request, "CF_Authorization");
  if (!token) return null;
  try {
    const identity = await getJson(origin + "/cdn-cgi/access/get-identity", {
      headers: { Cookie: "CF_Authorization=" + token },
      redirect: "manual",
    });
    const grants = [];
    for (const guildId of provider.guildIds) {
      const roles = identity.custom?.["roles:" + guildId];
      if (Array.isArray(roles)) grants.push("discord-guild:" + guildId, ...roles.map((r) => "discord-role:" + r));
    }
    for (const group of [].concat(identity.groups || [])) {
      const name = typeof group === "object" ? group?.name || group?.id : group;
      if (name) grants.push(`group:${provider.id}:${name}`);
    }
    return makeUser(provider, {
      id: identity.user_uuid || identity.email,
      name: identity.custom?.global_name || identity.name,
      email: identity.email,
      emailTrusted: true,
      grants,
    });
  } catch (e) {
    console.error("Cloudflare Access:", e.message);
    return null;
  }
}
