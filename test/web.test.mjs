import { test } from "node:test";
import assert from "node:assert/strict";
import { searchGovernmentPages, normalizeExtracted, extractSubsidyPage, buildQuery } from "../dist/web.js";
import { RobotsChecker } from "../dist/robots.js";
import { SubsidyRecordSchema } from "../dist/schema.js";
import { fixture, fixtureText, fakeFetch, fakeFirecrawl, NOW } from "./helpers.mjs";

const fc = () =>
  fakeFirecrawl({
    search: fixture("firecrawl/search-kurume-digital.json"),
    scrapes: { "DXtebiki0514.pdf": fixture("firecrawl/scrape-kurume-tebiki.json") },
  });

test("query names the place, topic and notice kind", () => {
  assert.equal(buildQuery({ keyword: "DX", prefecture: "福岡県", municipality: "久留米市" }), "福岡県 久留米市 DX 補助金 OR 助成金 募集");
  assert.equal(buildQuery({ keyword: "清掃", kind: "tender" }), "清掃 入札公告");
});

test("web search keeps only government pages in the requested prefecture", async () => {
  const f = fc();
  const hits = await searchGovernmentPages(f, { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", limit: 5 });
  assert.deepEqual(
    hits.map((h) => h.issuer_host),
    ["www.city.kurume.fukuoka.jp", "www.city.kurume.fukuoka.jp", "www.kyushu.meti.go.jp"],
  );
  assert.equal(f.calls.search[0].req.country, "JP");
  assert.match(f.calls.search[0].query, /^福岡県 久留米市 デジタル/);
});

test("extraction becomes a structured record with parsed date and yen", () => {
  const url = "https://www.city.kurume.fukuoka.jp/1090sangyou/2020shoukougyou/3020joseiseido/files/DXtebiki0514.pdf";
  const r = normalizeExtracted(fixture("firecrawl/scrape-kurume-tebiki.json").json, url, NOW);
  SubsidyRecordSchema.parse(r);
  assert.equal(r.deadline, "2026-12-28");
  assert.equal(r.days_left, 15);
  assert.equal(r.status, "open");
  assert.equal(r.amount.max_yen, 200000);
  assert.equal(r.amount.rate, null);
  assert.equal(r.area.prefecture, "福岡県");
  assert.equal(r.area.municipality, "久留米市");
  assert.deepEqual(r.warnings, []);
});

test("pages off government domains are flagged", () => {
  const r = normalizeExtracted({ is_subsidy_page: true, title: "x" }, "https://hojyokin-portal.jp/subsidies/80467", NOW);
  assert.match(r.warnings[0], /not a recognized Japanese government domain/);
});

test("extract asks Firecrawl for JSON with our schema, after robots allows it", async () => {
  const f = fc();
  const robots = new RobotsChecker(fakeFetch([["robots.txt", { body: fixtureText("robots/allow.txt") }]]));
  const url = "https://www.city.kurume.fukuoka.jp/1090sangyou/2020shoukougyou/3020joseiseido/files/DXtebiki0514.pdf";
  const r = await extractSubsidyPage(f, robots, url, NOW);
  assert.equal(r.title, "久留米市小規模事業者デジタル化支援補助金（令和8年度）");
  const opts = f.calls.scrape[0].options;
  assert.equal(opts.formats[0].type, "json");
  assert.ok(opts.formats[0].schema.properties.deadline);
});

test("extract refuses pages robots.txt disallows and never calls Firecrawl", async () => {
  const f = fc();
  const robots = new RobotsChecker(fakeFetch([["robots.txt", { body: fixtureText("robots/disallow-all.txt") }]]));
  await assert.rejects(extractSubsidyPage(f, robots, "https://www.city.kurume.fukuoka.jp/x.pdf", NOW), /disallowed/);
  assert.equal(f.calls.scrape.length, 0);
});
