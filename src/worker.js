// Einstieg für Cloudflare Workers
import rawConfig from "../config.js";
import { createApp } from "./app.js";

let app;

export default {
  fetch(request, env) {
    app ??= createApp(rawConfig, env);
    return app.fetch(request);
  },
};
