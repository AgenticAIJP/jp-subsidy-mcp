import { parseEmployeeLimit } from "./amount.js";
import {
  checkEmployees,
  detectPrerequisites,
  parseEmployeeCaps,
  prerequisiteWarnings,
  smallBusinessCaps,
  type Industry,
} from "./eligibility.js";
import { municipalityFromTitle, normalizePrefecture } from "./regions.js";
import type { SubsidyRecord } from "./schema.js";
import { daysUntil, toJstDate, toJstIso } from "./time.js";

/** Public, key-less API published by the Digital Agency: https://developers.digital.go.jp/documents/jgrants/api/ */
export const JGRANTS_API = "https://api.jgrants-portal.go.jp/exp/v1/public";
export const JGRANTS_PORTAL = "https://www.jgrants-portal.go.jp/subsidy/";
export const JGRANTS_ATTRIBUTION = "出典: Jグランツ（デジタル庁） / Source: jGrants, Digital Agency of Japan";

export type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface JGrantsListItem {
  id: string;
  name?: string;
  title: string;
  target_area_search?: string | null;
  subsidy_max_limit?: number | null;
  acceptance_start_datetime?: string | null;
  acceptance_end_datetime?: string | null;
  target_number_of_employees?: string | null;
  institution_name?: string | null;
}

export interface JGrantsDetail extends JGrantsListItem {
  subsidy_catch_phrase?: string | null;
  detail?: string | null;
  use_purpose?: string | null;
  industry?: string | null;
  target_area_detail?: string | null;
  subsidy_rate?: string | null;
  project_end_deadline?: string | null;
  front_subsidy_detail_page_url?: string | null;
  application_guidelines?: Array<{ name: string; data?: string }>;
  outline_of_grant?: Array<{ name: string; data?: string }>;
  application_form?: Array<{ name: string; data?: string }>;
}

export class JGrantsClient {
  constructor(
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    private readonly baseUrl = JGRANTS_API,
    private readonly timeoutMs = 20_000,
  ) {}

  /** keyword is required by the API and must be 2–255 characters. */
  async list(keyword: string, acceptingOnly: boolean): Promise<JGrantsListItem[]> {
    const qs = new URLSearchParams({
      keyword,
      sort: "acceptance_end_datetime",
      order: "ASC",
      acceptance: acceptingOnly ? "1" : "0",
    });
    const body = (await this.get(`${this.baseUrl}/subsidies?${qs}`)) as { result?: JGrantsListItem[] };
    return Array.isArray(body.result) ? body.result : [];
  }

  async detail(id: string): Promise<JGrantsDetail | null> {
    if (!/^[A-Za-z0-9]{1,18}$/.test(id)) throw new Error(`Invalid jGrants id: ${id}`);
    const body = (await this.get(`${this.baseUrl}/subsidies/id/${id}`)) as { result?: JGrantsDetail[] };
    return body.result?.[0] ?? null;
  }

  private async get(url: string): Promise<unknown> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(url, { signal, headers: { accept: "application/json" } });
    } catch (e) {
      throw new Error(`Could not reach the jGrants API (${e instanceof Error ? e.message : String(e)})`);
    }
    if (!res.ok) throw new Error(`jGrants API returned HTTP ${res.status}`);
    return res.json();
  }
}

function statusOf(start: string | null | undefined, end: string | null | undefined, now: Date): SubsidyRecord["status"] {
  const s = start ? Date.parse(start) : NaN;
  const e = end ? Date.parse(end) : NaN;
  if (!Number.isNaN(e) && e < now.getTime()) return "closed";
  if (!Number.isNaN(s) && s > now.getTime()) return "upcoming";
  if (!Number.isNaN(e) || !Number.isNaN(s)) return "open";
  return "unknown";
}

/** Splits "東京都 / 神奈川県" style area strings. */
export function areasOf(item: Pick<JGrantsListItem, "target_area_search">): string[] {
  return (item.target_area_search ?? "")
    .split(/[\/／,、\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);
}

export function normalizeJGrants(item: JGrantsListItem | JGrantsDetail, now: Date): SubsidyRecord {
  const areas = areasOf(item);
  const national = areas.includes("全国");
  const prefecture = national ? null : (areas.map(normalizePrefecture).find(Boolean) ?? null);
  const municipality = municipalityFromTitle(item.title);
  const detail = item as JGrantsDetail;
  const max = item.subsidy_max_limit && item.subsidy_max_limit > 0 ? item.subsidy_max_limit : null;
  const warnings: string[] = [];
  if (areas.length > 1 && !national) warnings.push(`Multiple target areas: ${areas.join(", ")}`);
  const employeeLimit = parseEmployeeLimit(item.target_number_of_employees);
  const detailText = [detail.detail, detail.target_area_detail].filter(Boolean).join("\n");
  let caps = parseEmployeeCaps(detailText);
  if (!caps.length && employeeLimit === 20 && /小規模事業者/.test(`${item.title}\n${detailText}`)) caps = smallBusinessCaps();
  const prerequisites = detectPrerequisites(detail.detail);
  warnings.push(...prerequisiteWarnings(prerequisites, toJstDate(now.toISOString())!));

  return {
    id: item.id,
    source: "jgrants",
    title: item.title,
    issuer: item.institution_name ?? municipality ?? null,
    area: {
      prefecture,
      municipality,
      scope: national ? "national" : municipality ? "municipality" : prefecture ? "prefecture" : "unknown",
    },
    status: statusOf(item.acceptance_start_datetime, item.acceptance_end_datetime, now),
    application_start: toJstIso(item.acceptance_start_datetime),
    deadline: toJstIso(item.acceptance_end_datetime),
    days_left: daysUntil(item.acceptance_end_datetime ?? null, now),
    eligible_applicants: [detail.industry, item.target_number_of_employees]
      .filter((x): x is string => typeof x === "string" && x.length > 0)
      .map((x) => (/^\d+名以下$/.test(x) ? `従業員${x}` : x)),
    employee_limit: employeeLimit,
    employee_limits: caps,
    prerequisites,
    amount: {
      max_yen: max,
      min_yen: null,
      rate: detail.subsidy_rate ?? null,
      text: max ? `${max.toLocaleString("ja-JP")}円` : null,
    },
    purpose: detail.use_purpose ?? detail.subsidy_catch_phrase ?? null,
    contact: null,
    source_url: detail.front_subsidy_detail_page_url || `${JGRANTS_PORTAL}${item.id}`,
    related_urls: [],
    attribution: JGRANTS_ATTRIBUTION,
    warnings,
  };
}

export interface RegionFilter {
  prefecture?: string | null;
  municipality?: string | null;
  includeNational?: boolean;
  employees?: number | null;
  industry?: Industry | null;
}

/**
 * Keeps records that a business in the given place can use: national ones (unless excluded),
 * the prefecture's own, and municipal ones only for the named municipality.
 */
export function matchesRegion(r: SubsidyRecord, f: RegionFilter): boolean {
  if (!checkEmployees(r.employee_limits, r.employee_limit, f.employees, f.industry).keep) return false;
  if (r.area.scope === "national") return f.includeNational !== false;
  if (f.prefecture && r.area.prefecture && r.area.prefecture !== f.prefecture) return false;
  if (r.area.scope === "municipality" && f.municipality && r.area.municipality) {
    return r.area.municipality.includes(f.municipality) || f.municipality.includes(r.area.municipality);
  }
  return true;
}

/**
 * Applies the employee check to records and returns copies, each with a warning when the cap depends
 * on an industry the caller did not give. Records over every possible cap are dropped.
 */
export function filterByEmployees(
  records: SubsidyRecord[],
  employees: number | null | undefined,
  industry: Industry | null | undefined,
): SubsidyRecord[] {
  const out: SubsidyRecord[] = [];
  for (const r of records) {
    const v = checkEmployees(r.employee_limits, r.employee_limit, employees, industry);
    if (!v.keep) continue;
    out.push(v.warning && !r.warnings.includes(v.warning) ? { ...r, warnings: [...r.warnings, v.warning] } : r);
  }
  return out;
}
