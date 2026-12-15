import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRobots, isPathAllowed, RobotsChecker } from "../dist/robots.js";
import { fakeFetch, fixtureText } from "./helpers.mjs";

test("longest match wins, allow wins ties, wildcards and $ work", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a/b\nDisallow: /*.pdf$\nAllow: /x\nDisallow: /x\n");
  assert.equal(isPathAllowed(rules, "/a/c"), false);
  assert.equal(isPathAllowed(rules, "/a/b/c"), true);
  assert.equal(isPathAllowed(rules, "/files/doc.pdf"), false);
  assert.equal(isPathAllowed(rules, "/files/doc.pdf?x=1"), true);
  assert.equal(isPathAllowed(rules, "/x"), true);
  assert.equal(isPathAllowed(rules, "/other"), true);
});

test("a group for FirecrawlAgent overrides the * group", () => {
  const rules = parseRobots("User-agent: *\nAllow: /\n\nUser-agent: FirecrawlAgent\nDisallow: /private/\n");
  assert.equal(isPathAllowed(rules, "/private/page"), false);
  assert.equal(isPathAllowed(rules, "/public"), true);
});

const host = "https://www.city.kurume.fukuoka.jp";

test("checker follows RFC 9309 status handling and caches per origin", async () => {
  const fetch = fakeFetch([[`${host}/robots.txt`, { body: fixtureText("robots/allow.txt") }]]);
  const c = new RobotsChecker(fetch);
  assert.equal((await c.check(`${host}/1090sangyou/a.pdf`)).allowed, true);
  assert.equal((await c.check(`${host}/admin/x`)).allowed, false);
  assert.equal(fetch.calls.length, 1, "robots.txt fetched once per origin");
});

test("404 means no restrictions; 5xx and network errors mean disallowed", async () => {
  assert.equal((await new RobotsChecker(fakeFetch([])).check(`${host}/x`)).allowed, true);
  const five = await new RobotsChecker(fakeFetch([["robots.txt", { status: 503, body: "" }]])).check(`${host}/x`);
  assert.equal(five.allowed, false);
  assert.match(five.reason, /RFC 9309/);
  const down = await new RobotsChecker(fakeFetch([["robots.txt", new Error("ECONNRESET")]])).check(`${host}/x`);
  assert.equal(down.allowed, false);
  const all = await new RobotsChecker(fakeFetch([["robots.txt", { body: fixtureText("robots/disallow-all.txt") }]])).check(`${host}/x`);
  assert.equal(all.allowed, false);
});

test("non-http URLs are refused", async () => {
  assert.equal((await new RobotsChecker(fakeFetch([])).check("file:///etc/passwd")).allowed, false);
});
