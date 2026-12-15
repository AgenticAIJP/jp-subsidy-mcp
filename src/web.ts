import { parseEmployeeLimit, parseYenRange } from "./amount.js";
import { detectPrerequisites, parseEmployeeCaps, prerequisiteWarnings, smallBusinessCaps } from "./eligibility.js";
import { isGovernmentHost, normalizePrefecture, prefectureFromHost } from "./regions.js";
import type { RobotsChecker } from "./robots.js";
import { EXTRACTION_PROMPT, EXTRACTION_SCHEMA, type Extracted, type Notice, type SubsidyRecord } from "./schema.js";
import { daysUntil, parseJapaneseDate, pickDeadline, toJstDate } from "./time.js";

/** The slice of the Firecrawl JS SDK (`firecrawl` on npm) this server uses. */
export interface FirecrawlLike {
  search(
    query: string,
    req?: { limit?: number; country?: string; includeDomains?: string[]; tbs?: string },
  ): Promise<{ web?: Array<{ url?: string; title?: string; description?: string; metadata?: { title?: string; url?: string } }> }>;
  scrape(
    url: string,
    options?: Record<string, unknown>,
  ): Promise<{ json?: unknown; metadata?: { title?: string; url?: string; sourceURL?: string } }>;
}

export const NOTICE_TERMS = {
  subsidy: "補助金 OR 助成金 募集",
  public_offering: "公募 募集要項",
  tender: "入札公告",
} as const;
export type NoticeKind = keyof typeof NOTICE_TERMS;

export interface WebSearchInput {
  keyword: string;
  prefecture?: string | null;
  municipality?: string | null;
  kind?: NoticeKind;
  limit?: number;
  domains?: string[];
  recentMonths?: number;
}

export function buildQuery(input: WebSearchInput): string {
  const kind = input.kind ?? "subsidy";
  return [input.prefecture, input.municipality, input.keyword, NOTICE_TERMS[kind]]
    .filter((x) => x && String(x).trim())
    .join(" ");
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Searches the web with Firecrawl and keeps only Japanese government pages
 * (.lg.jp, .go.jp, city.X.<pref>.jp, pref.X.jp ...). Returns leads, not facts.
 */
export async function searchGovernmentPages(fc: FirecrawlLike, input: WebSearchInput): Promise<Notice[]> {
  const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
  const prefecture = normalizePrefecture(input.prefecture ?? undefined) ?? input.prefecture ?? null;
  const query = buildQuery({ ...input, prefecture });
  const months = input.recentMonths;
  const data = await fc.search(query, {
    // Ask for more than needed: non-government results are dropped below.
    limit: Math.min(limit * 3, 30),
    country: "JP",
    ...(input.domains?.length ? { includeDomains: input.domains } : {}),
    ...(months ? { tbs: months <= 1 ? "qdr:m" : "qdr:y" } : {}),
  });
  const seen = new Set<string>();
  const out: Notice[] = [];
  for (const r of data.web ?? []) {
    const url = r.url ?? r.metadata?.url;
    const host = url ? hostOf(url) : null;
    if (!url || !host || !isGovernmentHost(host) || seen.has(url)) continue;
    seen.add(url);
    const hostPref = prefectureFromHost(host);
    if (prefecture && hostPref && hostPref !== prefecture) continue;
    out.push({
      title: r.title ?? r.metadata?.title ?? url,
      url,
      snippet: r.description ?? null,
      issuer_host: host,
      prefecture: hostPref,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export const WEB_ATTRIBUTION = "Extracted with Firecrawl from the official page; check the page before applying.";

export function normalizeExtracted(json: Extracted, url: string, now: Date): SubsidyRecord {
  const host = hostOf(url) ?? "";
  const warnings: string[] = [];
  if (!isGovernmentHost(host)) warnings.push(`${host} is not a recognized Japanese government domain`);
  if (json.is_subsidy_page === false) warnings.push("The page may not describe a single subsidy");
  const today = toJstDate(now.toISOString())!;
  // A page with several rounds (N次締切) lists them all; take the next one still open.
  const deadlineTexts = [...(json.deadlines ?? []), json.deadline ?? ""].map((t) => t.trim()).filter(Boolean);
  const picked = pickDeadline(deadlineTexts, today);
  const deadlineDate = picked.date;
  if (deadlineTexts.length && !deadlineDate) warnings.push(`Could not parse deadline: ${deadlineTexts.join(" / ")}`);
  if (picked.yearInferred) warnings.push(`The page gives the deadline without a year; ${deadlineDate} is assumed`);
  if ((json.deadlines?.length ?? 0) > 1) {
    warnings.push(`The page lists ${json.deadlines!.length} deadlines (rounds); the next one is used. Check which round you can make.`);
  }
  const startDate = parseJapaneseDate(json.application_start);
  let status: SubsidyRecord["status"] = "unknown";
  if (deadlineDate && deadlineDate < today) status = "closed";
  else if (startDate && startDate > today) status = "upcoming";
  else if (deadlineDate) status = "open";
  const issuer = json.issuer?.trim() || null;
  const municipality = issuer?.match(/^(?:.{2,3}[都道府県])?(.+?[市町村区])/)?.[1] ?? null;
  const prefecture = prefectureFromHost(host);
  const range = parseYenRange(json.max_amount);
  const eligible = (json.eligible_applicants ?? []).map((s) => s.trim()).filter(Boolean);
  const eligibleText = eligible.join("\n");
  let caps = parseEmployeeCaps(eligibleText);
  const employeeLimit = parseEmployeeLimit(eligibleText) ?? caps.find((c) => c.industries.length === 0)?.max ?? null;
  if (!caps.length && employeeLimit === 20 && /小規模事業者/.test(`${json.title ?? ""}\n${eligibleText}`)) caps = smallBusinessCaps();
  const prerequisites = [
    ...(json.prerequisites ?? [])
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => ({ text: t.length > 160 ? `${t.slice(0, 157)}...` : t, deadline: parseJapaneseDate(t) })),
    ...detectPrerequisites(eligibleText),
  ].filter((p, i, all) => all.findIndex((q) => q.text === p.text) === i);
  warnings.push(...prerequisiteWarnings(prerequisites, today));

  return {
    id: url,
    source: "web",
    title: json.title?.trim() || url,
    issuer,
    area: {
      prefecture,
      municipality,
      scope: municipality ? "municipality" : prefecture ? "prefecture" : host.endsWith(".go.jp") ? "national" : "unknown",
    },
    status,
    application_start: startDate,
    deadline: deadlineDate,
    days_left: deadlineDate ? daysUntil(deadlineDate, now) : null,
    eligible_applicants: eligible,
    employee_limit: employeeLimit,
    employee_limits: caps,
    prerequisites,
    amount: { max_yen: range.max, min_yen: range.min, rate: json.subsidy_rate?.trim() || null, text: json.max_amount?.trim() || null },
    purpose: json.purpose?.trim() || null,
    contact: json.contact?.trim() || null,
    source_url: url,
    related_urls: [],
    attribution: WEB_ATTRIBUTION,
    warnings,
  };
}

/** Scrapes one page with Firecrawl JSON extraction, after a robots.txt check. */
export async function extractSubsidyPage(
  fc: FirecrawlLike,
  robots: RobotsChecker,
  url: string,
  now: Date,
): Promise<SubsidyRecord> {
  const verdict = await robots.check(url);
  if (!verdict.allowed) throw new Error(`Not fetched: ${verdict.reason} (${url})`);
  const doc = await fc.scrape(url, {
    formats: [{ type: "json", schema: EXTRACTION_SCHEMA, prompt: EXTRACTION_PROMPT }],
    onlyMainContent: true,
    location: { country: "JP", languages: ["ja"] },
    // Reuse a copy up to 1 day old: subsidy pages change rarely, and this saves the site and your credits.
    maxAge: 86_400_000,
  });
  const json = (doc.json ?? {}) as Extracted;
  return normalizeExtracted(json, url, now);
}
