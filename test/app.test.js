import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { listen } from "../src/server.js";
import example from "../config.example.js";

const ENV = { SESSION_SECRET: "x".repeat(32) };
for (const id of ["DISCORD", "GOOGLE", "MICROSOFT", "GITHUB", "SSO"]) {
  ENV[id + "_CLIENT_ID"] = id + "-client";
  ENV[id + "_CLIENT_SECRET"] = id + "-secret";
}

const BASE = {
  baseUrl: "https://list.test",
  roles: { admin: { label: "Admin", match: ["discord-role:42", "email:boss@corp.test", "group:sso:admins"] } },
  services: [
    { name: "Offen", url: "https://open.test", roles: ["public"] },
    { name: "Mitglieder", url: "https://members.test" },
    { name: "Geheim", url: "https://secret.test", roles: ["admin"] },
  ],
};

// ---------- nachgestellte Gegenstellen ----------

const realFetch = globalThis.fetch;
let mocks;
let calls;

beforeEach(() => {
  mocks = {};
  calls = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, options });
    if (url.includes("nohead")) return new Response(null, { status: options.method === "HEAD" ? 501 : 200 });
    if (options.method === "HEAD") return new Response(null, { status: url.includes("down") ? 503 : 200 });
    if (!(url in mocks)) return new Response("{}", { status: 404 });
    const mock = mocks[url];
    return mock instanceof Response ? mock : Response.json(mock);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const jwt = (claims) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const in1h = () => Math.floor(Date.now() / 1000) + 3600;
const cookiesOf = (res) => res.headers.getSetCookie().filter((c) => !c.includes("Max-Age=0")).map((c) => c.split(";")[0]).join("; ");
const get = (app, path, cookie = "") => app.fetch(new Request("https://list.test" + path, { headers: { Cookie: cookie } }));

async function login(app, id, prepare = () => {}, change = {}) {
  const start = await get(app, "/auth/login/" + id);
  assert.equal(start.status, 303);
  const target = new URL(start.headers.get("Location"));
  prepare(target.searchParams);
  const state = change.state || target.searchParams.get("state");
  const end = await get(app, `/auth/callback/${change.callback || id}?code=abc&state=${state}`, change.cookie ?? cookiesOf(start));
  return { end, target, session: cookiesOf(end) };
}

function mockDiscord({ roles = [], member = true, email = "a@b.test", verified = true } = {}) {
  mocks["https://discord.com/api/v10/oauth2/token"] = { access_token: "t" };
  mocks["https://discord.com/api/v10/users/@me"] = { id: "7", global_name: "Änne <b>", email, verified };
  if (member) mocks["https://discord.com/api/v10/users/@me/guilds/1/member"] = { roles };
}

function mockOidc(discoveryUrl, issuer, claims, extra = {}) {
  mocks[discoveryUrl + "/.well-known/openid-configuration"] = {
    issuer, authorization_endpoint: "https://idp.test/auth", token_endpoint: "https://idp.test/token",
    code_challenge_methods_supported: ["S256"], ...extra,
  };
  return (params) => {
    mocks["https://idp.test/token"] = {
      access_token: "t", id_token: jwt({ exp: in1h(), nonce: params.get("nonce"), ...claims }),
    };
  };
}

const discord = { ...BASE, providers: [{ type: "discord", guildIds: ["1"] }] };

// ---------- Sichtbarkeit ----------

test("login: ohne Anmeldung kommt nur die Anmeldeseite, ohne Servicenamen", async () => {
  const body = await (await get(createApp(discord, ENV), "/")).text();
  assert.match(body, /Anmelden mit Discord/);
  assert.doesNotMatch(body, /Offen|Mitglieder|Geheim/);
  assert.equal(calls.length, 0);
});

test("public: ohne Anmeldung nur öffentliche Services und ein Anmelden-Knopf", async () => {
  const body = await (await get(createApp({ ...discord, visibility: "public" }, ENV), "/")).text();
  assert.match(body, /Offen/);
  assert.match(body, /href="\/login"/);
  assert.doesNotMatch(body, /Mitglieder|Geheim/);
});

test("public ganz ohne Anbieter braucht weder Secret noch baseUrl", async () => {
  const app = createApp({ visibility: "public", services: [BASE.services[0]] }, {});
  const body = await (await get(app, "/")).text();
  assert.match(body, /Offen/);
  assert.doesNotMatch(body, /Anmelden/);
  assert.equal((await get(app, "/login")).status, 404);
});

// ---------- Discord ----------

test("discord: Rolle schaltet Services frei, Abmelden löscht die Sitzung", async () => {
  mockDiscord({ roles: ["42", "99"] });
  const app = createApp(discord, ENV);
  const { end, target, session } = await login(app, "discord");
  assert.equal(end.headers.get("Location"), "/");
  assert.equal(target.searchParams.get("redirect_uri"), "https://list.test/auth/callback/discord");
  assert.match(end.headers.getSetCookie().at(-1), /^__Host-.*HttpOnly; SameSite=Lax; Secure$/);

  const body = await (await get(app, "/", session)).text();
  assert.match(body, /Geheim/);
  assert.match(body, /Mitglieder/);
  assert.match(body, /Änne &lt;b&gt;/);
  assert.deepEqual((await (await get(app, "/auth/me", session)).json()).roles, ["admin"]);

  const out = await app.fetch(new Request("https://list.test/auth/logout", { method: "POST" }));
  assert.match(out.headers.getSetCookie()[0], /session=; .*Max-Age=0/);
});

test("discord: ohne Rolle bleiben geschützte Services verborgen", async () => {
  mockDiscord({ member: false });
  const app = createApp(discord, ENV);
  const body = await (await get(app, "/", (await login(app, "discord")).session)).text();
  assert.match(body, /Mitglieder/);
  assert.doesNotMatch(body, /Geheim/);
});

test("discord: unbestätigte E-Mail zählt nicht", async () => {
  mockDiscord({ email: "boss@corp.test", verified: false });
  const app = createApp(discord, ENV);
  const { session } = await login(app, "discord");
  assert.deepEqual((await (await get(app, "/auth/me", session)).json()).roles, []);
});

test("allow: fremde Konten werden abgewiesen und bekommen keine Sitzung", async () => {
  const app = createApp({ ...discord, allow: ["discord-guild:1"] }, ENV);
  mockDiscord({ member: false });
  const denied = await login(app, "discord");
  assert.equal(denied.end.status, 403);
  assert.equal(denied.session, "");
  assert.match(await denied.end.text(), /user:discord:7/);
  mockDiscord();
  assert.equal((await login(app, "discord")).end.status, 303);
});

// ---------- Absicherung des Ablaufs ----------

test("Login scheitert bei falschem state, fehlendem Cookie oder falschem Anbieter", async () => {
  mockDiscord();
  const app = createApp({ ...BASE, providers: [...discord.providers, { type: "github" }] }, ENV);
  for (const change of [{ state: "falsch" }, { cookie: "" }, { callback: "github" }]) {
    const { end, session } = await login(app, "discord", undefined, change);
    assert.equal(end.status, 400);
    assert.equal(session, "");
  }
});

test("veränderte, abgelaufene und zweckfremde Cookies gelten nicht", async () => {
  mockDiscord({ roles: ["42"] });
  const app = createApp(discord, ENV);
  const { session } = await login(app, "discord");
  const [name, value] = session.split("=");
  const [body, signature] = value.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), name: "x" })).toString("base64url");
  const flow = cookiesOf(await get(app, "/auth/login/discord")).split("=")[1];
  for (const bad of [forged + "." + signature, flow, "quatsch", ""]) {
    assert.equal((await get(app, "/auth/me", name + "=" + bad)).status, 401);
  }
  const other = createApp(discord, { ...ENV, SESSION_SECRET: "y".repeat(32) });
  assert.equal((await get(other, "/auth/me", session)).status, 401);
  const short = createApp({ ...discord, sessionHours: 0.0001 }, ENV);
  const expired = (await login(short, "discord")).end.headers.getSetCookie().at(-1).split(";")[0];
  assert.equal((await get(short, "/auth/me", expired)).status, 401);
});

// ---------- Google, Microsoft, OIDC, GitHub ----------

test("google: bestätigte E-Mail ergibt Rolle, PKCE und nonce sind gesetzt", async () => {
  const prepare = mockOidc("https://accounts.google.com", "https://accounts.google.com", {
    iss: "https://accounts.google.com", aud: "GOOGLE-client", sub: "5", email: "Boss@corp.test", email_verified: true,
  }, { token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"] });
  const app = createApp({ ...BASE, providers: [{ type: "google" }] }, ENV);
  const { session, target } = await login(app, "google", prepare);
  assert.equal(target.searchParams.get("code_challenge_method"), "S256");
  assert.ok(target.searchParams.get("nonce"));
  assert.ok(calls.find((c) => c.url === "https://idp.test/token").options.body.get("code_verifier"));
  assert.deepEqual((await (await get(app, "/auth/me", session)).json()).roles, ["admin"]);

  for (const bad of [{ aud: "andere" }, { iss: "https://evil.test" }, { exp: 1 }, { nonce: "alt" }]) {
    const { end } = await login(app, "google", mockOidc("https://accounts.google.com", "https://accounts.google.com", {
      iss: "https://accounts.google.com", aud: "GOOGLE-client", sub: "5", ...bad,
    }));
    assert.equal(end.status, 502, JSON.stringify(bad));
  }
});

test("microsoft: E-Mail zählt nur bei festem Tenant", async () => {
  for (const [tenant, roles] of [["common", []], ["tenant-1", ["admin"]]]) {
    const prepare = mockOidc(`https://login.microsoftonline.com/${tenant}/v2.0`,
      `https://login.microsoftonline.com/${tenant === "common" ? "{tenantid}" : tenant}/v2.0`, {
        iss: "https://login.microsoftonline.com/tenant-1/v2.0", tid: "tenant-1", oid: "o", aud: "MICROSOFT-client",
        sub: "5", email: "boss@corp.test",
      });
    const app = createApp({ ...BASE, providers: [{ type: "microsoft", tenant }] }, ENV);
    const { session } = await login(app, "microsoft", prepare);
    const me = await (await get(app, "/auth/me", session)).json();
    assert.equal(me.id, "user:microsoft:tenant-1.o");
    assert.deepEqual(me.roles, roles);
  }
});

test("oidc: Gruppen aus userinfo, Basic-Auth, issuer mit Schrägstrich", async () => {
  const issuer = "https://auth.test/app/";
  const prepare = mockOidc("https://auth.test/app", issuer, { iss: issuer, aud: ["SSO-client"], sub: "5" },
    { userinfo_endpoint: "https://idp.test/userinfo" });
  mocks["https://idp.test/userinfo"] = { sub: "5", name: "Eva", groups: ["admins"] };
  const app = createApp({ ...BASE, providers: [{ type: "oidc", id: "sso", issuer }] }, ENV);
  const { session } = await login(app, "sso", prepare);
  const me = await (await get(app, "/auth/me", session)).json();
  assert.deepEqual([me.name, me.roles], ["Eva", ["admin"]]);
  assert.match(calls.find((c) => c.url === "https://idp.test/token").options.headers.Authorization, /^Basic /);

  mocks["https://idp.test/userinfo"] = { sub: "6", groups: ["admins"] };
  assert.equal((await login(app, "sso", prepare)).end.status, 502);
});

test("github: nur die bestätigte Hauptadresse zählt", async () => {
  mocks["https://github.com/login/oauth/access_token"] = { access_token: "t" };
  mocks["https://api.github.com/user"] = { id: 9, login: "eva" };
  mocks["https://api.github.com/user/emails"] = [{ email: "boss@corp.test", primary: true, verified: true }];
  const app = createApp({ ...BASE, providers: [{ type: "github" }] }, ENV);
  const { session } = await login(app, "github");
  assert.deepEqual((await (await get(app, "/auth/me", session)).json()).roles, ["admin"]);
});

// ---------- Cloudflare Access ----------

test("cloudflare-access: Rollen aus custom, sonst kein Zugriff", async () => {
  const app = createApp({ ...BASE, providers: [{ type: "cloudflare-access", guildIds: ["1"], logoutUrl: "https://team.test/logout" }] }, {});
  mocks["https://list.test/cdn-cgi/access/get-identity"] = {
    email: "a@b.test", user_uuid: "u", custom: { global_name: "Eva", "roles:1": ["42"] },
  };
  const body = await (await get(app, "/", "a=1; CF_Authorization=tok")).text();
  assert.match(body, /Geheim/);
  assert.match(body, /href="https:\/\/team.test\/logout"/);
  assert.equal(calls[0].options.headers.Cookie, "CF_Authorization=tok");

  assert.equal((await get(app, "/")).status, 403);
  delete mocks["https://list.test/cdn-cgi/access/get-identity"];
  assert.equal((await get(app, "/", "CF_Authorization=tok")).status, 403);
});

// ---------- Status, Konfiguration, Server ----------

test("Status: Ausfall wird angezeigt, Ergebnis gemerkt, check: false übersprungen", async () => {
  const app = createApp({
    visibility: "public",
    services: [
      { name: "A", url: "https://a.test", checkUrl: "http://down:80", roles: ["public"] },
      { name: "B", url: "https://b.test", check: false, roles: ["public"] },
    ],
  });
  const body = await (await get(app, "/")).text();
  await get(app, "/");
  assert.match(body, /gestört/);
  assert.doesNotMatch(body, /down:80/);
  assert.deepEqual(calls.map((c) => c.url), ["http://down:80"]);
});

test("Status: Server ohne HEAD wird mit GET geprüft", async () => {
  const app = createApp({ visibility: "public", services: [{ name: "A", url: "https://nohead.test", roles: ["public"] }] });
  assert.match(await (await get(app, "/")).text(), /Alle Systeme operativ/);
  assert.deepEqual(calls.map((c) => c.options.method), ["HEAD", "GET"]);
});

test("{host} folgt der aufgerufenen Adresse, die Prüfung bleibt fest", async () => {
  const config = {
    visibility: "public",
    services: [{ name: "NAS", url: "http://{host}:9999", checkUrl: "http://nas:9999", roles: ["public"] }],
  };
  assert.match(await (await get(createApp(config), "/")).text(), /href="http:\/\/list\.test:9999"/);
  assert.deepEqual(calls.map((c) => c.url), ["http://nas:9999"]);

  const server = await listen(createApp(config), 0, "127.0.0.1");
  try {
    const { port } = server.address();
    assert.match(await (await realFetch(`http://localhost:${port}/`)).text(), /href="http:\/\/localhost:9999"/);
    assert.match(await (await realFetch(`http://127.0.0.1:${port}/`)).text(), /href="http:\/\/127\.0\.0\.1:9999"/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("Konfiguration: Beispiel ist gültig, typische Fehler fallen auf", () => {
  createApp(example, ENV);
  const broken = [
    [{ ...discord }, { ...ENV, SESSION_SECRET: "kurz" }, /SESSION_SECRET/],
    [{ ...discord }, { SESSION_SECRET: ENV.SESSION_SECRET }, /DISCORD_CLIENT_ID/],
    [{ ...discord, baseUrl: "" }, ENV, /baseUrl/],
    [{ ...discord, allow: ["mail:x"] }, ENV, /ungültige Regel/],
    [{ ...discord, services: [{ name: "x", url: "https://x.test", roles: ["admn"] }] }, ENV, /unbekannte Rolle/],
    [{ ...discord, services: [{ name: "x", url: "javascript:alert(1)" }] }, ENV, /http/],
    [{ ...discord, services: [{ name: "x", url: "http://{host}:1" }] }, ENV, /checkUrl/],
    [{ ...BASE, visibility: "login" }, ENV, /Anbieter/],
    [{ ...BASE, visibility: "public", providers: [{ type: "cloudflare-access" }] }, ENV, /visibility/],
  ];
  for (const [config, env, message] of broken) assert.throws(() => createApp(config, env), message);
});

test("Node-Server liefert Seite, Cookies und Fehlerseiten aus", async () => {
  mockDiscord();
  const server = await listen(createApp(discord, ENV), 0, "127.0.0.1");
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    assert.equal(await (await realFetch(base + "/healthz")).text(), "ok");
    const res = await realFetch(base + "/auth/login/discord", { redirect: "manual", headers: { Host: "evil.test" } });
    assert.equal(res.status, 303);
    assert.match(decodeURIComponent(res.headers.get("Location")), /redirect_uri=https:\/\/list\.test\//);
    assert.equal(res.headers.getSetCookie().length, 1);
    assert.equal((await realFetch(base + "/nix")).status, 404);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
