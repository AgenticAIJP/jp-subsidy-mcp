import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../dist/server.js";
import { JGrantsClient } from "../dist/jgrants.js";
import { RobotsChecker } from "../dist/robots.js";
import { fixture, fixtureText, fakeFetch, fakeFirecrawl, NOW } from "./helpers.mjs";

async function connect({ withFirecrawl = true, robotsTxt = "robots/allow.txt" } = {}) {
  const fetch = fakeFetch([
    ["/subsidies/id/a0WJ200000CDMSsMAP", { body: fixture("jgrants/detail-a0WJ200000CDMSsMAP.json") }],
    ["/subsidies/id/a0WJ200000CDbpCMAT", { body: fixture("jgrants/detail-a0WJ200000CDbpCMAT.json") }],
    ["/subsidies?", { body: fixture("jgrants/list-digital.json") }],
    ["robots.txt", { body: fixtureText(robotsTxt) }],
  ]);
  const firecrawl = withFirecrawl
    ? fakeFirecrawl({
        search: fixture("firecrawl/search-kurume-digital.json"),
        scrapes: {
          "DXtebiki0514.pdf": fixture("firecrawl/scrape-kurume-tebiki.json"),
          "R8senntann-chirashi.pdf": fixture("firecrawl/scrape-not-subsidy.json"),
          "40-54.pdf": fixture("firecrawl/scrape-not-subsidy.json"),
        },
      })
    : null;
  const server = createServer({
    jgrants: new JGrantsClient(fetch),
    robots: new RobotsChecker(fetch),
    firecrawl,
    now: () => NOW,
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, firecrawl };
}

test("lists the four tools, all read-only", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "extract_subsidy_page",
    "get_subsidy_detail",
    "search_local_notices",
    "search_subsidies",
  ]);
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
});

test("search_subsidies merges jGrants and municipal web results for Kurume", async () => {
  const { client, firecrawl } = await connect();
  const res = await client.callTool({
    name: "search_subsidies",
    arguments: { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10 },
  });
  const out = res.structuredContent;
  assert.equal(out.sources.jgrants.count, 3);
  assert.equal(out.sources.jgrants.error, null);
  assert.equal(out.sources.web.used, true);
  assert.equal(out.results[0].id, "a0WJ200000CDbpCMAT", "the Kurume program ranks first");
  assert.equal(out.results[0].days_left, 15);
  assert.ok(!out.results.some((r) => r.area.prefecture === "東京都"));
  // The Kurume PDF duplicates the jGrants record, so it is merged away; non-subsidy pages are dropped.
  assert.equal(out.results.filter((r) => r.title.includes("久留米市小規模事業者")).length, 1);
  assert.equal(firecrawl.calls.scrape.length, 3);
});

test("without a Firecrawl key, jGrants still answers and the note says how to add one", async () => {
  const { client } = await connect({ withFirecrawl: false });
  const res = await client.callTool({ name: "search_subsidies", arguments: { keyword: "デジタル", prefecture: "東京都" } });
  const out = res.structuredContent;
  assert.equal(out.sources.web.used, false);
  assert.ok(out.results.length > 0);
  assert.ok(out.results.every((r) => r.area.prefecture === "東京都" || r.area.scope === "national"));
  assert.match(out.notes.join(" "), /FIRECRAWL_API_KEY/);
  // Ranked by nearest deadline among open programs.
  const days = out.results.map((r) => r.days_left);
  assert.deepEqual(days, [...days].sort((a, b) => a - b));
});

test("get_subsidy_detail returns rate, purpose and document names, not file data", async () => {
  const { client } = await connect();
  const res = await client.callTool({ name: "get_subsidy_detail", arguments: { id: "a0WJ200000CDMSsMAP" } });
  const out = res.structuredContent;
  assert.equal(out.record.amount.rate, "1/2");
  assert.equal(out.record.amount.max_yen, 7500000);
  assert.deepEqual(out.documents.application_guidelines, ["募集要領.pdf"]);
  assert.ok(!JSON.stringify(out).includes("base64"));
  assert.match(out.detail_text, /国際金融都市推進課/);
});

test("search_local_notices returns government leads only", async () => {
  const { client } = await connect();
  const res = await client.callTool({ name: "search_local_notices", arguments: { keyword: "デジタル", prefecture: "福岡県" } });
  for (const r of res.structuredContent.results) assert.match(r.issuer_host, /(fukuoka\.jp|go\.jp)$/);
});

test("extract_subsidy_page reports a robots.txt refusal as a tool error", async () => {
  const { client } = await connect({ robotsTxt: "robots/disallow-all.txt" });
  const res = await client.callTool({
    name: "extract_subsidy_page",
    arguments: { url: "https://www.city.kurume.fukuoka.jp/1090sangyou/x.pdf" },
  });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /robots\.txt/);
});

test("a program found on both jGrants and the city's page is merged, keeping the page's details", async () => {
  const { client } = await connect();
  const res = await client.callTool({
    name: "search_subsidies",
    arguments: { keyword: "デジタル", prefecture: "福岡県", municipality: "久留米市" },
  });
  const kurume = res.structuredContent.results[0];
  assert.equal(kurume.source, "jgrants");
  assert.equal(kurume.related_urls.length, 1);
  assert.match(kurume.related_urls[0], /city\.kurume\.fukuoka\.jp/);
  assert.ok(kurume.eligible_applicants.includes("久留米市内に事業所を有する事業者"));
  assert.match(kurume.purpose, /デジタル化/);
  assert.ok(!kurume.warnings.some((w) => w.startsWith("The official page gives deadline")), "deadlines agree");
});

test("a 10-person business with no industry still sees Kurume, flagged as industry-dependent and needing a prior step", async () => {
  const { client } = await connect();
  const res = await client.callTool({
    name: "search_subsidies",
    arguments: { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10 },
  });
  const out = res.structuredContent;
  const kurume = out.results.find((r) => r.id === "a0WJ200000CDbpCMAT");
  assert.ok(kurume);
  assert.equal(kurume.employee_limits.find((c) => c.industries.includes("service")).max, 5);
  assert.ok(kurume.warnings.some((w) => /depends on industry/.test(w)));
  assert.ok(kurume.prerequisites.some((p) => p.text.includes("DX促進診断事業")));
  assert.ok(out.notes.some((n) => n.includes("prerequisites")));
});

test("a 10-person service business does not get the Kurume program", async () => {
  const { client } = await connect();
  const res = await client.callTool({
    name: "search_subsidies",
    arguments: { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10, industry: "service" },
  });
  assert.ok(!res.structuredContent.results.some((r) => r.title.includes("久留米市小規模事業者")));
});

test("a 10-person manufacturer gets the Kurume program without the industry warning", async () => {
  const { client } = await connect();
  const res = await client.callTool({
    name: "search_subsidies",
    arguments: { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10, industry: "manufacturing_other" },
  });
  const kurume = res.structuredContent.results[0];
  assert.equal(kurume.id, "a0WJ200000CDbpCMAT");
  assert.ok(!kurume.warnings.some((w) => /depends on industry/.test(w)));
});
