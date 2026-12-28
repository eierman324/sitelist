// HTML-Ausgabe

const TEXTS = {
  de: {
    login: "Anmelden", logout: "Abmelden", loginWith: "Anmelden mit", back: "Zur Übersicht",
    loginHint: "Bitte melde dich an, um fortzufahren.",
    ok: "✓ Alle Systeme operativ", bad: "✗ Ein oder mehrere Systeme sind gestört",
    online: "Online", offline: "Offline", showEmail: "E-Mail anzeigen",
    empty: "Für dich sind keine Services freigegeben.", footer: "Gerade geprüft", services: "Services",
    denied: "Kein Zugriff", deniedHint: "Dein Konto ist für diese Seite nicht freigeschaltet.", yourId: "Deine Kennung:",
    failed: "Anmeldung fehlgeschlagen", failedHint: "Bitte versuche es noch einmal.",
    notFound: "Seite nicht gefunden",
  },
  en: {
    login: "Log in", logout: "Log out", loginWith: "Log in with", back: "Back to overview",
    loginHint: "Please log in to continue.",
    ok: "✓ All systems operational", bad: "✗ One or more systems are down",
    online: "Online", offline: "Offline", showEmail: "Show email",
    empty: "No services are available to you.", footer: "Checked just now", services: "services",
    denied: "Access denied", deniedHint: "Your account is not allowed on this site.", yourId: "Your ID:",
    failed: "Login failed", failedHint: "Please try again.",
    notFound: "Page not found",
  },
};

const CSS = `
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0a0a0a; color: #e0e0e0; min-height: 100vh; display: flex; justify-content: center; padding: 3rem 1rem; }
.container { max-width: 620px; width: 100%; }
.header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; margin-bottom: .75rem; }
h1 { font-size: 1.5rem; font-weight: 600; }
.user-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; margin-bottom: 1.25rem; }
.username, .email { font-size: .85rem; color: #888; margin-right: .35rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.email { filter: blur(5px); cursor: default; user-select: none; transition: filter .2s; outline: none; }
.email:hover, .email:focus { filter: none; user-select: text; }
.role-tag { font-size: .7rem; padding: .15rem .5rem; border-radius: 4px; font-weight: 600; text-transform: uppercase; letter-spacing: .5px; border: 1px solid; }
.button { font: inherit; font-size: .75rem; padding: .25rem .65rem; border-radius: 4px; border: 1px solid #333; background: none; color: #aaa; text-decoration: none; cursor: pointer; transition: background .15s, color .15s, border-color .15s; white-space: nowrap; }
.button.logout:hover { background: #2a0a0a; color: #f87171; border-color: #7f1d1d; }
.button.login:hover { background: #0d2818; color: #34d399; border-color: #166534; }
.overall { padding: .75rem 1rem; border-radius: 8px; margin-bottom: 2rem; font-weight: 500; font-size: .95rem; }
.overall.ok { background: #0d2818; color: #34d399; border: 1px solid #166534; }
.overall.bad { background: #2a0a0a; color: #f87171; border: 1px solid #7f1d1d; }
.service { display: flex; justify-content: space-between; align-items: center; gap: .75rem; padding: .9rem 1rem; background: #111; border: 1px solid #222; border-radius: 8px; margin-bottom: .5rem; color: inherit; text-decoration: none; transition: background .15s, border-color .15s, transform .15s; }
.service:hover { background: #161616; border-color: #333; transform: translateY(-1px); }
.service:hover .service-name { color: #fff; }
.service-info { display: flex; align-items: center; gap: .75rem; min-width: 0; }
.dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; background: #555; }
.dot.green { background: #34d399; box-shadow: 0 0 6px #34d399; }
.dot.red { background: #f87171; box-shadow: 0 0 6px #f87171; }
.service-name { display: block; font-weight: 500; font-size: .95rem; }
.service-url { display: block; font-size: .75rem; color: #666; overflow-wrap: anywhere; }
.service-meta { display: flex; align-items: center; gap: .75rem; }
.latency { font-size: .8rem; color: #888; font-variant-numeric: tabular-nums; }
.badge { font-size: .75rem; padding: .2rem .6rem; border-radius: 4px; font-weight: 500; }
.badge-up { background: #0d2818; color: #34d399; }
.badge-down { background: #2a0a0a; color: #f87171; }
.hint { color: #888; font-size: .95rem; margin-bottom: 1.25rem; overflow-wrap: anywhere; }
.provider { display: block; padding: .9rem 1rem; background: #111; border: 1px solid #222; border-radius: 8px; margin-bottom: .5rem; color: inherit; text-decoration: none; font-weight: 500; font-size: .95rem; }
.provider:hover { background: #161616; border-color: #333; }
.footer { text-align: center; margin-top: 2rem; font-size: .75rem; color: #444; }
`;

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function layout(config, action, content) {
  return `<!DOCTYPE html>
<html lang="${config.language}"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(config.title)}</title>
<style>${CSS}</style></head><body>
<div class="container">
<div class="header"><h1>${esc(config.title)}</h1>${action}</div>
${content}
</div></body></html>`;
}

function serviceRow(r, t) {
  const dot = r.online === null ? "" : r.online ? " green" : " red";
  const meta = r.online === null ? "" : `<div class="service-meta"><span class="latency">${r.latency}ms</span>`
    + `<span class="badge ${r.online ? "badge-up" : "badge-down"}">${r.online ? t.online : t.offline}</span></div>`;
  return `<a class="service" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">`
    + `<div class="service-info"><span class="dot${dot}"></span><div>`
    + `<span class="service-name">${esc(r.name)}</span><span class="service-url">${esc(r.url)}</span>`
    + `</div></div>${meta}</a>`;
}

function roleTag(role) {
  const color = role.color || "#60a5fa";
  const style = `background:${role.bg || "transparent"};color:${color};border-color:${role.border || color}`;
  return `<span class="role-tag" style="${esc(style)}">${esc(role.label)}</span>`;
}

function logoutButton(config, t) {
  if (config.access) {
    const url = config.access.logoutUrl || config.origin + "/cdn-cgi/access/logout";
    return `<a class="button logout" href="${esc(url)}">${t.logout}</a>`;
  }
  return `<form method="post" action="/auth/logout"><button class="button logout">${t.logout}</button></form>`;
}

export function renderList(config, results, user, roles) {
  const t = TEXTS[config.language];
  let action = "";
  let userBar = "";
  if (user) {
    action = logoutButton(config, t);
    userBar = '<div class="user-bar">'
      + (user.name ? `<span class="username">${esc(user.name)}</span>` : "")
      // E-Mail verschwommen, erst beim Drüberfahren oder Antippen lesbar
      + (user.email ? `<span class="email" tabindex="0" title="${t.showEmail}">${esc(user.email)}</span>` : "")
      + (roles.length ? roles : [config.defaultRole]).map(roleTag).join("")
      + "</div>";
  } else if (config.providers.length) {
    action = `<a class="button login" href="/login">${t.login}</a>`;
  }

  const checked = results.filter((r) => r.online !== null);
  const ok = checked.every((r) => r.online);
  const overall = checked.length ? `<div class="overall ${ok ? "ok" : "bad"}">${ok ? t.ok : t.bad}</div>` : "";
  const rows = results.length
    ? results.map((r) => serviceRow(r, t)).join("")
    : `<p class="hint">${t.empty}</p>`;
  return layout(config, action, userBar + overall + rows
    + `<div class="footer">${t.footer} · ${results.length} ${t.services}</div>`);
}

export function renderLogin(config) {
  const t = TEXTS[config.language];
  const back = config.visibility === "public" ? `<a class="button" href="/">${t.back}</a>` : "";
  return layout(config, back, `<p class="hint">${t.loginHint}</p>` + config.providers
    .map((p) => `<a class="provider" href="/auth/login/${p.id}">${t.loginWith} ${esc(p.label)}</a>`).join(""));
}

export function renderMessage(config, kind, userId) {
  const t = TEXTS[config.language];
  const hint = t[kind + "Hint"] ? `<p class="hint">${t[kind + "Hint"]}</p>` : "";
  const id = userId ? `<p class="hint">${t.yourId} <code>${esc(userId)}</code></p>` : "";
  const action = kind === "denied" && config.access
    ? logoutButton(config, t)
    : `<a class="button" href="${kind === "notFound" || !config.providers.length ? "/" : "/login"}">${kind === "notFound" ? t.back : t.login}</a>`;
  return layout(config, action, `<div class="overall bad">${t[kind]}</div>${hint}${id}`);
}
