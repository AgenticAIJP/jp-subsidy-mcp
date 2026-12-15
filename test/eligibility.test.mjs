import { test } from "node:test";
import assert from "node:assert/strict";
import { checkEmployees, detectPrerequisites, parseEmployeeCaps, prerequisiteWarnings } from "../dist/eligibility.js";
import { normalizeJGrants, filterByEmployees } from "../dist/jgrants.js";
import { normalizeExtracted } from "../dist/web.js";
import { SubsidyRecordSchema } from "../dist/schema.js";
import { fixture, NOW } from "./helpers.mjs";

const caps = (text) => parseEmployeeCaps(text).map((c) => [c.industries, c.max]);
const KURUME_TEXT =
  "おおむね常時使用する従業員の数が２０人（商業又はサービス業に属する事業を主たる事業として営む者については、５人）以下の事業者";

test("caps: 20 in principle, 5 for commerce and services (Kurume wording)", () => {
  assert.deepEqual(caps(KURUME_TEXT), [
    [[], 20],
    [["wholesale", "retail", "service"], 5],
  ]);
});

test("caps: one clause per industry, exclusions in brackets respected", () => {
  assert.deepEqual(
    caps("商業・サービス業（宿泊業・娯楽業を除く）：常時使用する従業員の数5人以下、サービス業のうち宿泊業・娯楽業：20人以下、製造業その他：20人以下"),
    [
      [["wholesale", "retail", "service"], 5],
      [["lodging_entertainment"], 20],
      [["manufacturing_other"], 20],
    ],
  );
  assert.deepEqual(caps("製造業その他：300人以下、卸売業：100人以下、小売業：50人以下、サービス業：100人以下"), [
    [["manufacturing_other"], 300],
    [["wholesale"], 100],
    [["retail"], 50],
    [["service"], 100],
  ]);
});

test("caps: a single number is not an industry breakdown", () => {
  assert.deepEqual(parseEmployeeCaps("従業員20名以下"), []);
  assert.deepEqual(parseEmployeeCaps(null), []);
});

test("check: a 10-person service business is out, a 10-person manufacturer is in", () => {
  const c = parseEmployeeCaps(KURUME_TEXT);
  assert.equal(checkEmployees(c, 20, 10, "service").keep, false);
  assert.equal(checkEmployees(c, 20, 10, "retail").keep, false);
  assert.equal(checkEmployees(c, 20, 10, "manufacturing_other").keep, true);
  assert.equal(checkEmployees(c, 20, 5, "service").keep, true);
  assert.equal(checkEmployees(c, 20, 21, "manufacturing_other").keep, false);
});

test("check: with no industry, a size that only some industries allow is kept with a warning", () => {
  const c = parseEmployeeCaps(KURUME_TEXT);
  const v = checkEmployees(c, 20, 10, null);
  assert.equal(v.keep, true);
  assert.match(v.warning, /industry/);
  assert.match(v.warning, /5人以下/);
  assert.deepEqual(checkEmployees(c, 20, 4, null), { keep: true, warning: null });
  assert.equal(checkEmployees(c, 20, 21, null).keep, false);
});

test("prerequisites: prior program use, plan approval and pre-registration are found", () => {
  const p = detectPrerequisites(
    "<p>事前に久留米市中小企業DX促進診断事業によりアドバイザーの提案を受けたものであって、事業を対象とします。</p>" +
      "<p>（１）久留米市内に事業所を有すること</p>" +
      "<p>先端設備等導入計画の認定を受けていること。</p>" +
      "<p>事前登録は令和8年11月30日まで。</p>",
  );
  assert.equal(p.length, 3);
  assert.match(p[0].text, /アドバイザー/);
  assert.match(p[1].text, /認定/);
  assert.equal(p[2].deadline, "2026-11-30");
  const w = prerequisiteWarnings(p, "2026-12-13");
  assert.match(w[0], /事前の手続きが必要/);
  assert.ok(w.some((x) => x.includes("2026-11-30 has passed")));
});

test("prerequisites: ordinary eligibility sentences are not flagged", () => {
  assert.deepEqual(detectPrerequisites("<p>市内に事業所を有すること。</p><p>市税を滞納していないこと。</p>"), []);
});

test("jGrants detail: Kurume gets industry caps and the prior-diagnosis requirement", () => {
  const r = normalizeJGrants(fixture("jgrants/detail-a0WJ200000CDbpCMAT.json").result[0], NOW);
  SubsidyRecordSchema.parse(r);
  assert.equal(r.employee_limit, 20);
  assert.deepEqual(
    r.employee_limits.map((c) => [c.industries, c.max, c.assumed]),
    [
      [[], 20, false],
      [["wholesale", "retail", "service"], 5, false],
    ],
  );
  assert.ok(r.prerequisites.some((p) => p.text.includes("DX促進診断事業")));
  assert.ok(r.warnings.some((w) => w.startsWith("Needs a step before applying")));
});

test("jGrants list item: 小規模事業者 with a 20 cap gets the legal definition, marked assumed", () => {
  const item = fixture("jgrants/list-digital.json").result.find((i) => i.id === "a0WJ200000CDbpCMAT");
  const r = normalizeJGrants(item, NOW);
  assert.deepEqual(r.employee_limits.map((c) => [c.max, c.assumed]), [
    [20, true],
    [5, true],
  ]);
  const [kept] = filterByEmployees([r], 10, null);
  assert.ok(kept.warnings.some((w) => /assumed|当てはめました/.test(w)));
  assert.deepEqual(filterByEmployees([r], 10, "service"), []);
});

test("web page: caps and prerequisites come from the extracted text", () => {
  const r = normalizeExtracted(
    {
      is_subsidy_page: true,
      title: "久留米市小規模事業者デジタル化支援補助金",
      issuer: "久留米市",
      deadline: "令和8年12月28日",
      eligible_applicants: ["久留米市内に事業所を有する事業者", KURUME_TEXT],
      prerequisites: ["久留米市中小企業DX促進診断事業の利用（申込は令和8年11月30日まで）"],
    },
    "https://www.city.kurume.fukuoka.jp/x.pdf",
    NOW,
  );
  SubsidyRecordSchema.parse(r);
  assert.equal(r.employee_limit, 20);
  assert.equal(r.employee_limits.length, 2);
  assert.equal(r.prerequisites[0].deadline, "2026-11-30");
  assert.ok(r.warnings.some((w) => w.includes("has passed")));
});
