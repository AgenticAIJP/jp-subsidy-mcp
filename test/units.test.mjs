import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePrefecture, isGovernmentHost, prefectureFromHost, municipalityFromTitle } from "../dist/regions.js";
import { toJstIso, daysUntil, parseJapaneseDate } from "../dist/time.js";
import { parseYen, parseEmployeeLimit } from "../dist/amount.js";
import { NOW } from "./helpers.mjs";

test("normalizePrefecture accepts kanji, short and romaji forms", () => {
  assert.equal(normalizePrefecture("福岡"), "福岡県");
  assert.equal(normalizePrefecture("福岡県"), "福岡県");
  assert.equal(normalizePrefecture("Fukuoka-ken"), "福岡県");
  assert.equal(normalizePrefecture("東京"), "東京都");
  assert.equal(normalizePrefecture("大阪"), "大阪府");
  assert.equal(normalizePrefecture("北海道"), "北海道");
  assert.equal(normalizePrefecture("久留米市"), null);
  assert.equal(normalizePrefecture(""), null);
});

test("isGovernmentHost recognizes Japanese government domain shapes", () => {
  for (const h of [
    "www.city.kurume.fukuoka.jp",
    "www.pref.fukuoka.lg.jp",
    "www.city.yokohama.lg.jp",
    "www.city.sapporo.jp",
    "www.metro.tokyo.lg.jp",
    "www.pref.nagano.jp",
    "www.town.kamiyama.tokushima.jp",
    "www.kyushu.meti.go.jp",
  ]) assert.equal(isGovernmentHost(h), true, h);
  for (const h of [
    "hojyokin-portal.jp",
    "atsoho.com",
    "city.example.jp",
    "www.city.kurume.example.jp",
    "lg.jp.evil.com",
  ]) assert.equal(isGovernmentHost(h), false, h);
});

test("prefectureFromHost and municipalityFromTitle", () => {
  assert.equal(prefectureFromHost("www.city.kurume.fukuoka.jp"), "福岡県");
  assert.equal(prefectureFromHost("www.pref.nagano.lg.jp"), "長野県");
  assert.equal(prefectureFromHost("www.city.kurume.lg.jp"), null);
  assert.equal(municipalityFromTitle("【久留米市】久留米市小規模事業者デジタル化支援補助金"), "久留米市");
  assert.equal(municipalityFromTitle("【長野県茅野市】中小企業人材育成等支援補助金"), "茅野市");
  assert.equal(municipalityFromTitle("【令和８年度】医療機関等における…"), null);
  assert.equal(municipalityFromTitle("令和６年度補正予算　商用車等の電動化促進事業"), null);
});

test("JST conversion and days left", () => {
  assert.equal(toJstIso("2026-12-28T08:15:00.000Z"), "2026-12-28T17:15:00+09:00");
  assert.equal(toJstIso("2027-01-29T14:59:00.000Z"), "2027-01-29T23:59:00+09:00");
  assert.equal(daysUntil("2026-12-28T08:15:00.000Z", NOW), 15);
  assert.equal(daysUntil("2026-12-13T14:00:00.000Z", NOW), 0);
  assert.equal(daysUntil(null, NOW), null);
});

test("parseJapaneseDate handles era, kanji and slash dates", () => {
  assert.equal(parseJapaneseDate("令和8年12月28日（月）17時15分"), "2026-12-28");
  assert.equal(parseJapaneseDate("令和元年5月1日"), "2019-05-01");
  assert.equal(parseJapaneseDate("２０２７年１月２９日"), "2027-01-29");
  assert.equal(parseJapaneseDate("2027/1/29まで"), "2027-01-29");
  assert.equal(parseJapaneseDate("R9.1.29"), "2027-01-29");
  assert.equal(parseJapaneseDate("随時"), null);
});

test("parseYen and parseEmployeeLimit", () => {
  assert.equal(parseYen("20万円"), 200000);
  assert.equal(parseYen("上限 7,500,000円"), 7500000);
  assert.equal(parseYen("1億5,000万円"), 150000000);
  assert.equal(parseYen("１，５００千円"), 1500000);
  assert.equal(parseYen("補助率1/2"), null);
  assert.equal(parseEmployeeLimit("300名以下"), 300);
  assert.equal(parseEmployeeLimit("従業員数の制約なし"), null);
});
