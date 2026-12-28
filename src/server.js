// Einstieg für Node.js und Docker
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "./app.js";

function hostnameOf(header) {
  try {
    return new URL("http://" + header).hostname;
  } catch {
    return "";
  }
}

export function listen(app, port, host) {
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      if (req.headers.cookie) headers.set("Cookie", req.headers.cookie);
      // Der Host-Header ist fälschbar. Er dient nur für {host} in Links, nie für Login-Adressen.
      const request = new Request((app.config.origin || "http://localhost") + req.url, { method: req.method, headers });
      const response = await app.fetch(request, hostnameOf(req.headers.host));
      res.statusCode = response.status;
      for (const [name, value] of response.headers) {
        if (name !== "set-cookie") res.setHeader(name, value);
      }
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader("Set-Cookie", cookies);
      res.end(req.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  });
  return new Promise((done, failed) => {
    server.once("error", failed);
    server.listen(port, host, () => done(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const file = resolve(process.env.CONFIG_FILE || "config.js");
    const { default: rawConfig } = await import(pathToFileURL(file).href);
    const port = Number(process.env.PORT || 3000);
    await listen(createApp(rawConfig, process.env), port, process.env.HOST);
    console.log(`Sitelist läuft auf Port ${port}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
