# Sitelist

Linkliste und Statusseite für eigene Dienste. Jeder sieht nur, was seine Rollen erlauben.

- Login über Discord, Google, Microsoft, GitHub, jeden OpenID-Connect-Server (Authentik, Keycloak, Authelia ...) oder Cloudflare Access
- Liste wahlweise nur nach Anmeldung oder auch öffentlich, dann mit Anmelden-Knopf
- Läuft mit Docker, Node.js oder als Cloudflare Worker
- Keine Datenbank, keine npm-Abhängigkeiten

## Einrichten

1. `config.example.js` nach `config.js` kopieren und anpassen.
2. `.env.example` nach `.env` kopieren und ausfüllen.
3. Starten:

**Docker**

```sh
docker compose up -d --build
```

**Node.js** (ab 22.9)

```sh
npm start
```

**Cloudflare Worker**

```sh
npx wrangler secret put SESSION_SECRET
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler deploy
```

Unter Docker und Node läuft die Seite auf Port 3000 (`PORT` ändert das). Für den Betrieb im Internet gehört ein
Reverse Proxy mit HTTPS davor. `baseUrl` muss die Adresse sein, die Nutzer im Browser sehen.

`config.js` und `.env` stehen in `.gitignore` und landen nicht im Repo.

## Sichtbarkeit

| `visibility` | ohne Anmeldung |
| --- | --- |
| `"login"` | nur die Anmeldeseite |
| `"public"` | Services mit der Rolle `public`, dazu ein Anmelden-Knopf |

Ein Service ist sichtbar, sobald eine seiner Rollen passt. Zwei Namen sind fest vergeben:

- `public`: alle, auch ohne Anmeldung
- `everyone`: alle Angemeldeten (Standard, wenn `roles` fehlt)

**Wichtig:** Ist `allow` leer, darf sich jedes Konto der eingerichteten Anbieter anmelden, bei Google also jeder mit
einem Google-Konto. Mit `allow` lässt sich das begrenzen. Wer eine Rolle hat, darf sich immer anmelden.

## Regeln

Für `allow` und `roles.*.match`:

| Regel | trifft zu auf |
| --- | --- |
| `discord-role:ROLLEN_ID` | Nutzer mit dieser Discord-Rolle |
| `discord-guild:SERVER_ID` | Mitglieder dieses Discord-Servers |
| `email:name@example.com` | diese E-Mail-Adresse |
| `domain:example.com` | alle Adressen dieser Domain |
| `group:ANBIETER:NAME` | Gruppe aus OpenID Connect, z. B. `group:authentik:admins` |
| `user:ANBIETER:ID` | ein einzelnes Konto |
| `provider:ANBIETER` | alle Konten dieses Anbieters |

Für die Discord-Regeln muss der Server in `guildIds` des Anbieters stehen. Die eigene `user:`-Kennung zeigt `/auth/me`
nach der Anmeldung. E-Mail-Regeln gelten nur für Adressen, die der Anbieter bestätigt hat.

Rollen werden bei der Anmeldung gelesen und gelten, bis die Sitzung abläuft (`sessionHours`, Standard 24). Wer eine
Discord-Rolle verliert, behält den Zugriff also höchstens so lange. Ein neues `SESSION_SECRET` meldet alle sofort ab.

## Anbieter

Bei jedem Anbieter eine OAuth-App anlegen und diese Weiterleitungs-URL eintragen:

```
https://DEINE-ADRESSE/auth/callback/ANBIETER
```

Die Zugangsdaten stehen in `ANBIETER_CLIENT_ID` und `ANBIETER_CLIENT_SECRET`. `ANBIETER` ist die `id`, ohne eigene `id`
der `type`. In Variablennamen wird sie großgeschrieben und `-` zu `_`.

| `type` | App anlegen | Optionen |
| --- | --- | --- |
| `discord` | [Discord Developer Portal](https://discord.com/developers/applications) | `guildIds` |
| `google` | [Google Cloud Console](https://console.cloud.google.com/apis/credentials) | |
| `microsoft` | [Microsoft Entra](https://entra.microsoft.com) | `tenant`, `trustEmail` |
| `github` | [GitHub Developer Settings](https://github.com/settings/developers) | |
| `oidc` | eigener Server | `issuer`, `scope`, `groupsClaim`, `trustEmail` |
| `cloudflare-access` | Cloudflare Zero Trust | `guildIds`, `logoutUrl` |

**Microsoft:** Mit `tenant: "common"` darf sich jedes Microsoft-Konto anmelden. E-Mail-Regeln greifen dann nicht, weil
fremde Administratoren dort beliebige Adressen eintragen können. Entweder die eigene Tenant-ID angeben oder
`user:`-Regeln verwenden.

**Cloudflare Access:** Hier übernimmt Access die Anmeldung, die Seite muss also als Access-Anwendung geschützt sein.
`SESSION_SECRET` ist nicht nötig. Das geht nur als einziger Anbieter und nur mit `visibility: "login"`. Discord-Rollen
werden aus dem Claim `roles:SERVER_ID` gelesen, den der Discord-Login in Access liefern muss.

## Services

| Feld | Bedeutung |
| --- | --- |
| `name`, `url` | Anzeige und Link. `{host}` in `url` wird durch die Adresse ersetzt, über die die Seite aufgerufen wird |
| `roles` | wer den Eintrag sieht |
| `checkUrl` | andere Adresse für die Statusprüfung, z. B. `http://jellyfin:8096` im internen Netz |
| `check: false` | nur Link, keine Statusprüfung |

Ein Service gilt als online, wenn er innerhalb von `timeoutMs` (5000) mit einem Status unter 500 antwortet. Das Ergebnis
wird `statusCacheSeconds` (30) lang gemerkt.

## Tests

```sh
npm test
```
