import { parseJapaneseDate } from "./time.js";

/**
 * Industry groups used by Japanese SME definitions (中小企業基本法 / 中小企業等経営強化法).
 * Employee caps for 小規模事業者 and 中小企業 differ by these groups, so a single number is not enough.
 */
export const INDUSTRIES = ["manufacturing_other", "wholesale", "retail", "service", "lodging_entertainment"] as const;
export type Industry = (typeof INDUSTRIES)[number];

export const INDUSTRY_LABELS: Record<Industry, string> = {
  manufacturing_other: "製造業・建設業・運輸業その他",
  wholesale: "卸売業",
  retail: "小売業",
  service: "サービス業（宿泊業・娯楽業を除く）",
  lodging_entertainment: "宿泊業・娯楽業",
};

/** One employee cap. An empty `industries` list is the default cap for everyone not listed elsewhere. */
export interface EmployeeCap {
  industries: Industry[];
  max: number;
  /** Text the cap was read from, or a note that it was assumed. */
  text: string;
  assumed: boolean;
}

const COMMERCE_SERVICE: Industry[] = ["wholesale", "retail", "service"];

/** Maps a phrase such as "商業又はサービス業" or "製造業その他" to industry groups. */
export function industriesIn(phrase: string): Industry[] {
  const s = phrase.normalize("NFKC");
  const out = new Set<Industry>();
  if (/商業/.test(s)) COMMERCE_SERVICE.forEach((i) => out.add(i));
  if (/卸売/.test(s)) out.add("wholesale");
  if (/小売/.test(s)) out.add("retail");
  if (/サービス/.test(s) && !/宿泊|娯楽/.test(s.replace(/[(（][^)）]*(?:除く|除き)[^)）]*[)）]/g, ""))) out.add("service");
  if (/宿泊|娯楽/.test(s.replace(/[(（][^)）]*(?:除く|除き)[^)）]*[)）]/g, ""))) out.add("lodging_entertainment");
  if (/製造|建設|運輸|その他/.test(s)) out.add("manufacturing_other");
  return [...out];
}

const LABEL =
  /(製造業その他|製造業|建設業|運輸業|商業・サービス業|商業又はサービス業|商業・サービス|卸売業|小売業|サービス業|宿泊業・娯楽業|宿泊業|娯楽業)/;

/**
 * Reads industry-specific employee caps from requirement text, e.g.
 *   "従業員の数が20人（商業又はサービス業に属する事業を主たる事業として営む者については、5人）以下"
 *   "商業・サービス業（宿泊業・娯楽業を除く）：5人以下、製造業その他：20人以下"
 * Returns [] when the text gives no industry-specific caps.
 */
export function parseEmployeeCaps(text: string | null | undefined): EmployeeCap[] {
  if (!text) return [];
  const s = text.normalize("NFKC").replace(/\s+/g, "");
  const caps: EmployeeCap[] = [];

  // Pattern 1: "20人（商業又はサービス業…は、5人）以下"
  const paren = /(\d+)[人名][(（]([^)）]{1,60}?)(\d+)[人名][)）]以下/g;
  for (const m of s.matchAll(paren)) {
    const inds = industriesIn(m[2]);
    if (!inds.length) continue;
    caps.push({ industries: [], max: Number(m[1]), text: m[0], assumed: false });
    caps.push({ industries: inds, max: Number(m[3]), text: m[0], assumed: false });
  }
  if (caps.length) return caps;

  // Pattern 2: "label…：N人以下" pairs, one per clause.
  const plain = /(\d+)[人名]以下/g;
  let last = 0;
  for (const m of s.matchAll(plain)) {
    const window = s.slice(Math.max(last, m.index! - 50), m.index!);
    last = m.index! + m[0].length;
    // The label is the clause right before the number: "…、製造業その他：20人以下".
    const phrase = window.split(/[、。,;；]/).pop() ?? "";
    if (!LABEL.test(phrase)) continue;
    const inds = industriesIn(phrase);
    if (inds.length) caps.push({ industries: inds, max: Number(m[1]), text: phrase + m[0], assumed: false });
  }
  return caps.length >= 2 ? caps : [];
}

/**
 * The legal definition of 小規模事業者: 20 employees, or 5 for commerce and services
 * (宿泊業・娯楽業 stay at 20). Used only when a program names 小規模事業者 with a 20-person cap
 * and gives no breakdown, and always flagged as assumed.
 */
export function smallBusinessCaps(): EmployeeCap[] {
  const text = "小規模事業者の定義（20人、商業・サービス業は5人）を当てはめました。募集要項で確認してください。";
  return [
    { industries: [], max: 20, text, assumed: true },
    { industries: COMMERCE_SERVICE, max: 5, text, assumed: true },
  ];
}

export interface EmployeeVerdict {
  /** false when the business is over every cap that could apply to it. */
  keep: boolean;
  warning: string | null;
}

/** Checks a business size against caps. `generalLimit` is the single jGrants number, used when no caps were found. */
export function checkEmployees(
  caps: EmployeeCap[],
  generalLimit: number | null,
  employees: number | null | undefined,
  industry: Industry | null | undefined,
): EmployeeVerdict {
  if (employees == null) return { keep: true, warning: null };
  if (!caps.length) {
    return { keep: generalLimit == null || employees <= generalLimit, warning: null };
  }
  const defaultCap = caps.find((c) => c.industries.length === 0)?.max ?? generalLimit;
  const capFor = (ind: Industry) => caps.find((c) => c.industries.includes(ind))?.max ?? defaultCap;
  const assumed = caps.some((c) => c.assumed);

  if (industry) {
    const cap = capFor(industry);
    if (cap != null && employees > cap) return { keep: false, warning: null };
    return { keep: true, warning: assumed ? caps[0].text : null };
  }

  const all = INDUSTRIES.map(capFor).filter((n): n is number => n != null);
  if (!all.length) return { keep: true, warning: null };
  const max = Math.max(...all);
  if (employees > max) return { keep: false, warning: null };
  const tight = INDUSTRIES.filter((i) => {
    const c = capFor(i);
    return c != null && employees > c;
  });
  if (!tight.length) return { keep: true, warning: assumed ? caps[0].text : null };
  const tightCap = Math.min(...tight.map((i) => capFor(i)!));
  return {
    keep: true,
    warning:
      `Employee cap depends on industry: ${employees} employees is over the cap of ${tightCap} for ` +
      `${tight.map((i) => INDUSTRY_LABELS[i]).join("・")}. Pass industry to check; ` +
      `業種によっては対象外です（${tight.map((i) => INDUSTRY_LABELS[i]).join("・")}は${tightCap}人以下）。` +
      (assumed ? ` ${caps[0].text}` : ""),
  };
}

export interface Prerequisite {
  text: string;
  /** YYYY-MM-DD when the sentence states a full date; null otherwise. */
  deadline: string | null;
}

const PREREQ =
  /事前(?:に|の)?(?:申請|登録|申込|申し込み|相談|予約|着手届|エントリー)?|あらかじめ|計画(?:の|書の)?認定|認定を受け|認定済|認定された|支援(?:事業|制度)を(?:利用|受け)|診断(?:事業)?を(?:利用|受け)|アドバイザー|専門家派遣|事業支援計画書|確認書の発行|GビズID/;

/** Splits requirement text into sentences and keeps those that describe a step required before applying. */
export function detectPrerequisites(text: string | null | undefined): Prerequisite[] {
  if (!text) return [];
  const plain = text
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .normalize("NFKC");
  const seen = new Set<string>();
  const out: Prerequisite[] = [];
  for (const raw of plain.split(/[。\n]+/)) {
    const sentence = raw.replace(/\s+/g, " ").trim();
    if (sentence.length < 6 || !PREREQ.test(sentence)) continue;
    const short = sentence.length > 160 ? `${sentence.slice(0, 157)}...` : sentence;
    if (seen.has(short)) continue;
    seen.add(short);
    out.push({ text: short, deadline: parseJapaneseDate(sentence) });
  }
  return out.slice(0, 5);
}

/** Warnings to put on a record for its prerequisites, given today's date (YYYY-MM-DD, JST). */
export function prerequisiteWarnings(prereqs: Prerequisite[], todayJst: string): string[] {
  if (!prereqs.length) return [];
  const out = [
    `Needs a step before applying (事前の手続きが必要): ${prereqs.map((p) => p.text).join(" / ")}. ` +
      "If this step is closed or not done, the program may not be usable even before its deadline.",
  ];
  for (const p of prereqs) {
    if (p.deadline && p.deadline < todayJst) out.push(`The prior step's deadline ${p.deadline} has passed: ${p.text}`);
  }
  return out;
}
