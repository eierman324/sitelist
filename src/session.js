// Signierte Cookies (HMAC-SHA256). Dadurch braucht es keine Datenbank.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function decodeJson(text) {
  return JSON.parse(decoder.decode(fromBase64Url(text)));
}

export function randomToken() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256(text) {
  return toBase64Url(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

function hmacKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// "purpose" verhindert, dass ein Login-Cookie als Sitzungs-Cookie durchgeht.
export async function seal(secret, purpose, data, maxAgeSeconds) {
  const exp = Math.floor(Date.now() / 1000) + maxAgeSeconds;
  const body = toBase64Url(encoder.encode(JSON.stringify({ ...data, exp })));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(purpose + "." + body));
  return body + "." + toBase64Url(signature);
}

export async function unseal(secret, purpose, token) {
  try {
    const [body, signature] = token.split(".");
    const valid = await crypto.subtle.verify(
      "HMAC", await hmacKey(secret), fromBase64Url(signature), encoder.encode(purpose + "." + body)
    );
    if (!valid) return null;
    const data = decodeJson(body);
    return data.exp > Date.now() / 1000 ? data : null;
  } catch {
    return null;
  }
}

export function readCookie(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

export function cookie(name, value, maxAgeSeconds, secure) {
  return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}
