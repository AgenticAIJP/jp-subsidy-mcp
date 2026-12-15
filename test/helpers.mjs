import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const fixture = (p) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url)), "utf8"));
export const fixtureText = (p) => readFileSync(fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url)), "utf8");

/** Frozen clock: 2026-12-13 09:00 JST, the day the jGrants fixture was recorded. */
export const NOW = new Date("2026-12-13T00:00:00Z");

const response = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => (typeof body === "string" ? JSON.parse(body) : body),
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});

/** fetch() stand-in that serves fixtures by URL and records every call. */
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    for (const [match, handler] of routes) {
      if (url.includes(match)) {
        if (handler instanceof Error) throw handler;
        return response(handler.status ?? 200, handler.body);
      }
    }
    return response(404, "not found");
  };
  fn.calls = calls;
  return fn;
}

/** Firecrawl stand-in: search() returns one fixture, scrape() picks by URL. */
export function fakeFirecrawl({ search, scrapes }) {
  const calls = { search: [], scrape: [] };
  return {
    calls,
    async search(query, req) {
      calls.search.push({ query, req });
      return search;
    },
    async scrape(url, options) {
      calls.scrape.push({ url, options });
      const hit = Object.entries(scrapes).find(([k]) => url.includes(k));
      if (!hit) throw new Error(`no fixture for ${url}`);
      return hit[1];
    },
  };
}
