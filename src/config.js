// Prüft die Konfiguration und ergänzt Standardwerte.
// Fehler sollen beim Start auffallen und nicht erst beim ersten Login.

const PROVIDER_TYPES = ["discord", "google", "microsoft", "github", "oidc", "cloudflare-access"];
const RULE = /^(discord-role|discord-guild|email|domain|user|group|provider):.+$/;
const DEFAULT_LABELS = {
  discord: "Discord",
  google: "Google",
  microsoft: "Microsoft",
  github: "GitHub",
  oidc: "SSO",
  "cloudflare-access": "Cloudflare Access",
};

function fail(message) {
  throw new Error("Konfiguration: " + message);
}

function httpUrl(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${name} ist keine gültige URL: ${value}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") fail(`${name} muss mit http(s):// beginnen`);
  return url;
}

function rules(list, name) {
  if (!Array.isArray(list)) fail(`${name} muss eine Liste sein`);
  return list.map((rule) => {
    if (typeof rule !== "string" || !RULE.test(rule)) fail(`${name} enthält eine ungültige Regel: ${rule}`);
    return /^(email|domain):/.test(rule) ? rule.toLowerCase() : rule;
  });
}

function provider(raw, env) {
  if (!PROVIDER_TYPES.includes(raw.type)) fail(`unbekannter Anbieter-Typ: ${raw.type}`);
  const p = { ...raw, id: raw.id || raw.type, label: raw.label || DEFAULT_LABELS[raw.type] };
  if (!/^[a-z0-9-]+$/.test(p.id)) fail(`Anbieter-ID "${p.id}" darf nur a-z, 0-9 und - enthalten`);
  p.guildIds = p.guildIds || [];
  if (p.type === "cloudflare-access") return p;

  const prefix = p.id.toUpperCase().replace(/-/g, "_");
  p.clientId = env[prefix + "_CLIENT_ID"];
  p.clientSecret = env[prefix + "_CLIENT_SECRET"];
  if (!p.clientId || !p.clientSecret) {
    fail(`${prefix}_CLIENT_ID und ${prefix}_CLIENT_SECRET müssen für "${p.id}" als Umgebungsvariablen gesetzt sein`);
  }
  if (p.type === "oidc") {
    if (!p.issuer) fail(`Anbieter "${p.id}" braucht "issuer"`);
    httpUrl(p.issuer, `issuer von "${p.id}"`);
  }
  if (p.type === "microsoft") {
    p.tenant = p.tenant || "common";
    // Bei offenen Tenants ist die E-Mail von fremden Admins frei setzbar.
    p.trustEmail = p.trustEmail ?? !["common", "organizations", "consumers"].includes(p.tenant);
  }
  return p;
}

export function loadConfig(raw, env = {}) {
  const config = {
    title: raw.title || "Sitelist",
    language: raw.language || "de",
    visibility: raw.visibility || "login",
    sessionHours: raw.sessionHours ?? 24,
    timeoutMs: raw.timeoutMs ?? 5000,
    statusCacheSeconds: raw.statusCacheSeconds ?? 30,
    allow: rules(raw.allow || [], "allow"),
    defaultRole: raw.defaultRole || { label: "User", color: "#60a5fa", bg: "#1E344E", border: "#60a5fa" },
  };
  if (!["de", "en"].includes(config.language)) fail('language muss "de" oder "en" sein');
  if (!["login", "public"].includes(config.visibility)) fail('visibility muss "login" oder "public" sein');
  if (!(config.sessionHours > 0)) fail("sessionHours muss größer als 0 sein");

  config.providers = (raw.providers || []).map((p) => provider(p, env));
  const ids = config.providers.map((p) => p.id);
  if (new Set(ids).size !== ids.length) fail("Anbieter-IDs müssen eindeutig sein");
  config.access = config.providers.find((p) => p.type === "cloudflare-access") || null;

  if (config.access) {
    if (config.providers.length > 1) fail("cloudflare-access lässt sich nicht mit anderen Anbietern kombinieren");
    if (config.visibility === "public") fail('cloudflare-access geht nur mit visibility "login"');
  }
  if (config.visibility === "login" && !config.providers.length) fail('visibility "login" braucht mindestens einen Anbieter');

  if (config.providers.length) {
    const base = env.BASE_URL || raw.baseUrl;
    if (!base) fail("baseUrl (oder BASE_URL) fehlt");
    config.origin = httpUrl(base, "baseUrl").origin;
    if (!config.access) {
      config.secret = env.SESSION_SECRET || "";
      if (config.secret.length < 32) fail("SESSION_SECRET muss mindestens 32 Zeichen lang sein");
    }
  }

  config.roles = Object.entries(raw.roles || {}).map(([name, role]) => {
    if (name === "everyone" || name === "public") fail(`der Rollenname "${name}" ist reserviert`);
    return { ...role, name, label: role.label || name, match: rules(role.match || [], `roles.${name}.match`) };
  });

  const roleNames = new Set(["public", "everyone", ...config.roles.map((r) => r.name)]);
  config.services = (raw.services || []).map((s) => {
    if (!s.name || !s.url) fail("jeder Service braucht name und url");
    // {host} wird beim Anzeigen durch die Adresse ersetzt, über die die Seite aufgerufen wird.
    httpUrl(s.url.replaceAll("{host}", "host"), `url von "${s.name}"`);
    if (s.url.includes("{host}") && !s.checkUrl && s.check !== false) {
      fail(`Service "${s.name}" nutzt {host} und braucht deshalb checkUrl oder check: false`);
    }
    if (s.checkUrl) httpUrl(s.checkUrl, `checkUrl von "${s.name}"`);
    const roles = s.roles || ["everyone"];
    for (const role of roles) {
      if (!roleNames.has(role)) fail(`Service "${s.name}" nutzt die unbekannte Rolle "${role}"`);
    }
    return { name: s.name, url: s.url, checkUrl: s.checkUrl || s.url, check: s.check !== false, roles };
  });

  config.knownRules = new Set([...config.allow, ...config.roles.flatMap((r) => r.match)]);
  return config;
}
