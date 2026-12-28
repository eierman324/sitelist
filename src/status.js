// Erreichbarkeit der Services. Ergebnisse werden kurz gemerkt, damit nicht jeder
// Seitenaufruf alle Services anfragt.

export function createStatusChecker({ timeoutMs, statusCacheSeconds }) {
  const cache = new Map();

  async function ping(url) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < statusCacheSeconds * 1000) return hit;
    const start = Date.now();
    let online = false;
    try {
      const res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
      online = res.status < 500;
    } catch {
      // Zeitüberschreitung oder nicht erreichbar
    }
    const result = { online, latency: Date.now() - start, at: Date.now() };
    cache.set(url, result);
    return result;
  }

  return (services) =>
    Promise.all(services.map(async (s) => ({
      name: s.name,
      url: s.url,
      ...(s.check ? await ping(s.checkUrl) : { online: null }),
    })));
}
