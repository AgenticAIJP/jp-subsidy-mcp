import { test } from "node:test";
import assert from "node:assert/strict";
import { JGrantsClient, normalizeJGrants, matchesRegion } from "../dist/jgrants.js";
import { SubsidyRecordSchema } from "../dist/schema.js";
import { fixture, fakeFetch, NOW } from "./helpers.mjs";

const list = fixture("jgrants/list-digital.json").result;
const byId = (id) => normalizeJGrants(list.find((i) => i.id === id), NOW);

test("client sends the parameters the public API requires", async () => {
  const fetch = fakeFetch([["/subsidies?", { body: fixture("jgrants/list-digital.json") }]]);
  const items = await new JGrantsClient(fetch).list("デジタル", true);
  assert.equal(items.length, 13);
  const url = new URL(fetch.calls[0]);
  assert.equal(url.origin + url.pathname, "https://api.jgrants-portal.go.jp/exp/v1/public/subsidies");
  assert.equal(url.searchParams.get("keyword"), "デジタル");
  assert.equal(url.searchParams.get("acceptance"), "1");
  assert.equal(url.searchParams.get("sort"), "acceptance_end_datetime");
  assert.equal(url.searchParams.get("order"), "ASC");
});

test("client rejects malformed ids before calling the API", async () => {
  const fetch = fakeFetch([]);
  await assert.rejects(new JGrantsClient(fetch).detail("../../etc"), /Invalid jGrants id/);
  assert.equal(fetch.calls.length, 0);
});

test("client surfaces HTTP errors", async () => {
  const fetch = fakeFetch([["/subsidies", { status: 500, body: "{}" }]]);
  await assert.rejects(new JGrantsClient(fetch).list("デジタル", true), /HTTP 500/);
});

test("municipal record: Kurume digital subsidy", () => {
  const r = byId("a0WJ200000CDbpCMAT");
  assert.equal(r.area.scope, "municipality");
  assert.equal(r.area.prefecture, "福岡県");
  assert.equal(r.area.municipality, "久留米市");
  assert.equal(r.deadline, "2026-12-28T17:15:00+09:00");
  assert.equal(r.days_left, 15);
  assert.equal(r.status, "open");
  assert.equal(r.employee_limit, 20);
  assert.equal(r.amount.max_yen, 200000);
  assert.equal(r.source_url, "https://www.jgrants-portal.go.jp/subsidy/a0WJ200000CDbpCMAT");
  assert.match(r.attribution, /Jグランツ/);
  SubsidyRecordSchema.parse(r);
});

test("national record and zero max limit", () => {
  const ev = byId("a0WJ200000CDWZ9MAP");
  assert.equal(ev.area.scope, "national");
  assert.equal(ev.area.prefecture, null);
  const chino = byId("a0WJ200000CDY1VMAX");
  assert.equal(chino.amount.max_yen, null, "0 means no fixed cap, not 0 yen");
  assert.equal(chino.area.municipality, "茅野市");
});

test("every recorded item normalizes to a valid record", () => {
  for (const item of list) SubsidyRecordSchema.parse(normalizeJGrants(item, NOW));
});

test("region filter: a 10-person business in Kurume", () => {
  const kept = list
    .map((i) => normalizeJGrants(i, NOW))
    .filter((r) => matchesRegion(r, { prefecture: "福岡県", municipality: "久留米市", employees: 10 }))
    .map((r) => r.id)
    .sort();
  assert.deepEqual(kept, ["a0WJ200000CDL8JMAX", "a0WJ200000CDWZ9MAP", "a0WJ200000CDbpCMAT"]);
});

test("region filter: employee cap drops programs for larger firms", () => {
  const kurume = byId("a0WJ200000CDbpCMAT");
  assert.equal(matchesRegion(kurume, { prefecture: "福岡県", employees: 21 }), false);
  assert.equal(matchesRegion(kurume, { prefecture: "福岡県", employees: 20 }), true);
});

test("region filter: national programs can be excluded", () => {
  assert.equal(matchesRegion(byId("a0WJ200000CDL8JMAX"), { prefecture: "福岡県", includeNational: false }), false);
});
