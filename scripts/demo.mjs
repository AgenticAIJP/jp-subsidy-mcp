// Offline demo: runs the real MCP server against recorded fixtures and prints
// what a client (Claude) receives. No network, no Firecrawl key.
//   npm run demo                 → prints JSON
//   npm run demo -- --write      → also saves examples/example-output.json
import { writeFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../dist/server.js";
import { JGrantsClient } from "../dist/jgrants.js";
import { RobotsChecker } from "../dist/robots.js";
import { fixture, fixtureText, fakeFetch, fakeFirecrawl, NOW } from "../test/helpers.mjs";

const fetch = fakeFetch([
  ["/subsidies/id/a0WJ200000CDbpCMAT", { body: fixture("jgrants/detail-a0WJ200000CDbpCMAT.json") }],
  ["/subsidies?", { body: fixture("jgrants/list-digital.json") }],
  ["robots.txt", { body: fixtureText("robots/allow.txt") }],
]);
const firecrawl = fakeFirecrawl({
  search: fixture("firecrawl/search-kurume-digital.json"),
  scrapes: {
    "DXtebiki0514.pdf": fixture("firecrawl/scrape-kurume-tebiki.json"),
    "R8senntann-chirashi.pdf": fixture("firecrawl/scrape-not-subsidy.json"),
    "40-54.pdf": fixture("firecrawl/scrape-not-subsidy.json"),
  },
});
const server = createServer({ jgrants: new JGrantsClient(fetch), robots: new RobotsChecker(fetch), firecrawl, now: () => NOW });
const [a, b] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "demo", version: "0" });
await Promise.all([server.connect(a), client.connect(b)]);

const args = { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10, limit: 5 };
const res = await client.callTool({ name: "search_subsidies", arguments: args });
const out = { request: { tool: "search_subsidies", arguments: args, clock: NOW.toISOString() }, response: res.structuredContent };
console.log(JSON.stringify(out, null, 2));
if (process.argv.includes("--write")) writeFileSync(new URL("../examples/example-output.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
await client.close();
