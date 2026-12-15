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

test("a national page with several rounds and an amount range (test values, not recorded data)", async () => {
  const { normalizeExtracted } = await import("../dist/web.js");
  const { SubsidyRecordSchema } = await import("../dist/schema.js");
  const r = normalizeExtracted(
    {
      is_subsidy_page: true,
      title: "デジタル化・AI導入補助金 通常枠",
      issuer: "独立行政法人中小企業基盤整備機構",
      deadline: "",
      deadlines: ["7次締切 2026年12月2日（火）17:00", "8次締切 2027年1月7日（木）17:00"],
      max_amount: "1プロセス以上：5万円以上150万円未満／4プロセス以上：150万円以上450万円以下",
      subsidy_rate: "1/2以内",
    },
    "https://it-shien.smrj.go.jp/applicant/subsidy/normal/",
    new Date("2026-12-15T00:00:00Z"),
  );
  SubsidyRecordSchema.parse(r);
  assert.equal(r.deadline, "2027-01-07");
  assert.equal(r.days_left, 23);
  assert.equal(r.status, "open");
  assert.equal(r.area.scope, "national");
  assert.equal(r.amount.max_yen, 4500000);
  assert.equal(r.amount.min_yen, 50000);
  assert.ok(r.warnings.some((w) => w.includes("2 deadlines")));
  assert.ok(!r.warnings.some((w) => w.includes("not a recognized")), "smrj.go.jp is a government domain");
});

test("extraction schema asks for every round's deadline", async () => {
  const { EXTRACTION_SCHEMA } = await import("../dist/schema.js");
  assert.equal(EXTRACTION_SCHEMA.properties.deadlines.type, "array");
  assert.match(EXTRACTION_SCHEMA.properties.deadlines.description, /次締切/);
});
