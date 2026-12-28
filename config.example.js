// Kopiere diese Datei nach config.js und passe sie an.
// Zugangsdaten gehören nicht hierher, sondern in die Umgebungsvariablen (.env).

export default {
  title: "Meine Dienste",
  language: "de", // "de" oder "en"

  // Adresse, unter der diese Seite erreichbar ist (alternativ BASE_URL)
  baseUrl: "https://list.example.com",

  // "login":  Liste nur nach Anmeldung sichtbar
  // "public": Liste auch ohne Anmeldung sichtbar, mit Anmelden-Knopf für den Rest
  visibility: "public",

  // Einen oder mehrere Anbieter eintragen, Details stehen in der README
  providers: [
    { type: "discord", guildIds: ["111111111111111111"] },
    { type: "google" },
    { type: "microsoft", tenant: "common" },
    // { type: "github" },
    // { type: "oidc", id: "authentik", label: "Authentik", issuer: "https://auth.example.com/application/o/sitelist/" },
  ],

  // Wer sich anmelden darf. Nutzer mit einer Rolle dürfen immer.
  // Leer = JEDES Konto der Anbieter oben, also z. B. jedes Google-Konto.
  allow: ["discord-guild:111111111111111111"],

  // Reihenfolge = Reihenfolge der Rollen-Tags. Eine Rolle hat, wer mindestens eine Regel erfüllt.
  roles: {
    owner: {
      label: "Owner", color: "#FF0000", bg: "#500000", border: "#FF0000",
      match: ["discord-role:222222222222222222", "email:me@example.com"],
    },
    media: {
      label: "Media", color: "#2ECC71", bg: "#0E4023", border: "#2ECC71",
      match: ["discord-role:333333333333333333", "domain:example.com"],
    },
  },

  // roles: eine der Rollen oben, "everyone" (alle Angemeldeten) oder "public" (alle).
  // Ohne Angabe gilt "everyone". Sichtbar, sobald EINE der Rollen passt.
  services: [
    { name: "Website", url: "https://example.com", roles: ["public"] },
    { name: "Wiki", url: "https://wiki.example.com", roles: ["everyone"] },
    // checkUrl: andere Adresse für die Statusprüfung, z. B. im internen Netz
    { name: "Jellyfin", url: "https://jellyfin.example.com", checkUrl: "http://jellyfin:8096", roles: ["owner", "media"] },
    // {host} = Adresse, über die die Seite gerade aufgerufen wird. Braucht checkUrl oder check: false
    { name: "NAS", url: "http://{host}:9999", checkUrl: "http://192.168.0.2:9999", roles: ["owner"] },
    // check: false = nur Link, keine Statusprüfung
    { name: "Router", url: "http://192.168.0.1", check: false, roles: ["owner"] },
  ],
};
