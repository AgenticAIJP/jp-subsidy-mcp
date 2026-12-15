import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { INDUSTRIES, INDUSTRY_LABELS } from "./eligibility.js";
import { JGrantsClient, filterByEmployees, matchesRegion, normalizeJGrants, type FetchLike } from "./jgrants.js";
import { normalizePrefecture } from "./regions.js";
import { RobotsChecker } from "./robots.js";
import { NoticeSchema, SourceStatusSchema, SubsidyRecordSchema, type SubsidyRecord } from "./schema.js";
import { extractSubsidyPage, searchGovernmentPages, type FirecrawlLike, NOTICE_TERMS } from "./web.js";

export const VERSION = "0.2.1";

export interface ServerDeps {
  jgrants?: JGrantsClient;
  /** Firecrawl client; when absent, the web tools explain how to add a key and jGrants still works. */
  firecrawl?: FirecrawlLike | null;
  robots?: RobotsChecker;
  fetch?: FetchLike;
  now?: () => Date;
}

const NO_KEY =
  "FIRECRAWL_API_KEY is not set, so municipal websites were not searched. " +
  "jGrants results still work. Get a free key at https://www.firecrawl.dev and add it to the MCP config.";

function titleKey(title: string): string {
  return title
    .normalize("NFKC")
    .replace(/【[^】]*】|\([^)]*\)|（[^）]*）/g, "")
    .replace(/令和\d+年度|R\d+年度|\s+/g, "")
    .toLowerCase();
}

/**
 * A program often appears both on jGrants and on the municipality's own page. Keep the jGrants
 * record (stable id, exact deadline) and fill its gaps from the page, which usually states
 * eligibility, purpose and contact in more detail.
 */
export function mergeRecords(jg: SubsidyRecord[], web: SubsidyRecord[]): SubsidyRecord[] {
  const byKey = new Map(jg.map((r) => [titleKey(r.title), { ...r, related_urls: [...r.related_urls] }]));
  const extra: SubsidyRecord[] = [];
  for (const w of web) {
    const j = byKey.get(titleKey(w.title));
    if (!j) {
      extra.push(w);
      continue;
    }
    j.related_urls.push(w.source_url);
    j.purpose = w.purpose ?? j.purpose; // jGrants use_purpose is a broad category; the page says what it pays for
    j.contact ??= w.contact;
    j.amount = {
      ...j.amount,
      max_yen: j.amount.max_yen ?? w.amount.max_yen,
      min_yen: j.amount.min_yen ?? w.amount.min_yen,
      rate: j.amount.rate ?? w.amount.rate,
    };
    for (const e of w.eligible_applicants) if (!j.eligible_applicants.includes(e)) j.eligible_applicants.push(e);
    j.employee_limit ??= w.employee_limit;
    // Caps read from the program's own text beat the assumed 小規模事業者 definition.
    if (!j.employee_limits.length || (j.employee_limits.some((c) => c.assumed) && w.employee_limits.some((c) => !c.assumed))) {
      if (w.employee_limits.length) j.employee_limits = w.employee_limits;
    }
    const known = new Set(j.prerequisites.map((p) => p.text));
    const added = w.prerequisites.filter((p) => !known.has(p.text));
    if (added.length) {
      j.prerequisites = [...j.prerequisites, ...added];
      for (const wa of w.warnings) if (/^Needs a step|^The prior step/.test(wa) && !j.warnings.includes(wa)) j.warnings.push(wa);
    }
    if (w.deadline && j.deadline && !j.deadline.startsWith(w.deadline)) {
      j.warnings.push(`The official page gives deadline ${w.deadline}; jGrants says ${j.deadline.slice(0, 10)}. Check the page.`);
    }
  }
  return [...byKey.values(), ...extra];
}

/** Open first, then nearest deadline; unknown deadlines last. */
export function rank(records: SubsidyRecord[], municipality?: string | null): SubsidyRecord[] {
  const order = { open: 0, upcoming: 1, unknown: 2, closed: 3 } as const;
  return [...records].sort((a, b) => {
    const mA = municipality && a.area.municipality?.includes(municipality) ? 0 : 1;
    const mB = municipality && b.area.municipality?.includes(municipality) ? 0 : 1;
    if (mA !== mB) return mA - mB;
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    const dA = a.days_left ?? Number.POSITIVE_INFINITY;
    const dB = b.days_left ?? Number.POSITIVE_INFINITY;
    return dA - dB;
  });
}

function asResult<T extends Record<string, unknown>>(structured: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
  };
}

export function createServer(deps: ServerDeps = {}): McpServer {
  const fetchImpl = deps.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const jgrants = deps.jgrants ?? new JGrantsClient(fetchImpl);
  const robots = deps.robots ?? new RobotsChecker(fetchImpl);
  const firecrawl = deps.firecrawl ?? null;
  const now = deps.now ?? (() => new Date());

  const server = new McpServer(
    { name: "jp-subsidy-mcp", version: VERSION },
    {
      instructions:
        "Finds Japanese subsidies (補助金・助成金) and public notices for a place and topic. " +
        "Start with search_subsidies. Every record carries source_url and attribution: cite them, " +
        "and remind the user to confirm details on the official page before applying.",
    },
  );

  const PrefectureArg = z
    .string()
    .optional()
    .describe('Prefecture, e.g. "福岡県", "福岡" or "fukuoka"');
  const MunicipalityArg = z.string().optional().describe('City, town or village, e.g. "久留米市"');

  server.registerTool(
    "search_subsidies",
    {
      title: "Search Japanese subsidies (補助金検索)",
      description:
        "Search subsidies a business in a given Japanese prefecture/municipality can apply for. " +
        "Combines the official jGrants public API (national + many local programs, no key needed) with " +
        "Firecrawl web search over local-government sites (needs FIRECRAWL_API_KEY) for municipal programs not on jGrants. " +
        "Returns structured records: deadline (JST), days_left, eligible applicants, amount, source URL.",
      inputSchema: z.object({
        keyword: z.string().min(2).max(255).describe('Topic, e.g. "デジタル", "省エネ", "創業", "IT導入"'),
        prefecture: PrefectureArg,
        municipality: MunicipalityArg,
        employees: z.number().int().positive().optional().describe("Number of employees, to drop programs with a lower cap"),
        industry: z
          .enum(INDUSTRIES)
          .optional()
          .describe(
            "Main industry, for programs whose employee cap differs by industry (e.g. 小規模事業者: 20, but 5 for commerce/services). " +
              INDUSTRIES.map((i) => `${i}=${INDUSTRY_LABELS[i]}`).join(", "),
          ),
        accepting_only: z.boolean().default(true).describe("Only programs open for applications now"),
        include_national: z.boolean().default(true).describe("Include nationwide (全国) programs"),
        include_web: z.boolean().default(true).describe("Also search municipal websites with Firecrawl when a key is set"),
        web_extract: z.boolean().default(true).describe("Scrape each web hit into structured fields (uses more Firecrawl credits)"),
        details: z
          .boolean()
          .default(true)
          .describe("Read the jGrants detail of the top hits for industry-specific caps and prior steps (up to 5 extra requests)"),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      outputSchema: z.object({
        query: z.record(z.string(), z.unknown()),
        results: z.array(SubsidyRecordSchema),
        sources: z.object({ jgrants: SourceStatusSchema, web: SourceStatusSchema }),
        notes: z.array(z.string()),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    },
    async (args) => {
      const t = now();
      const prefecture = normalizePrefecture(args.prefecture) ?? args.prefecture ?? null;
      const notes: string[] = [];
      if (args.prefecture && !normalizePrefecture(args.prefecture)) {
        notes.push(`"${args.prefecture}" is not a recognized prefecture; it was used as text only.`);
      }
      const sources = {
        jgrants: { used: true, count: 0, error: null as string | null },
        web: { used: false, count: 0, error: null as string | null },
      };

      const jgPromise = jgrants
        .list(args.keyword, args.accepting_only)
        .then(async (items) => {
          const inRegion = items
            .map((i) => normalizeJGrants(i, t))
            .filter((r) =>
              matchesRegion(r, { prefecture, municipality: args.municipality, includeNational: args.include_national }),
            );
          if (!args.details) return inRegion;
          // The list API has no eligibility text, so read the detail of the likeliest hits.
          const top = new Set(rank(inRegion, args.municipality).slice(0, 5).map((r) => r.id));
          return Promise.all(
            inRegion.map(async (r) => {
              if (!top.has(r.id)) return r;
              try {
                const d = await jgrants.detail(r.id);
                return d ? normalizeJGrants(d, t) : r;
              } catch {
                return r;
              }
            }),
          );
        })
        .catch((e: unknown) => {
          sources.jgrants.error = e instanceof Error ? e.message : String(e);
          return [] as SubsidyRecord[];
        });

      let webPromise: Promise<SubsidyRecord[]> = Promise.resolve([]);
      if (args.include_web && !firecrawl) notes.push(NO_KEY);
      if (args.include_web && firecrawl) {
        sources.web.used = true;
        webPromise = (async () => {
          const hits = await searchGovernmentPages(firecrawl, {
            keyword: args.keyword,
            prefecture,
            municipality: args.municipality,
            kind: "subsidy",
            limit: Math.min(args.limit, 5),
          });
          if (!args.web_extract) {
            notes.push(`${hits.length} municipal pages found; call extract_subsidy_page on a URL for details.`);
            return [];
          }
          const settled = await Promise.allSettled(hits.map((h) => extractSubsidyPage(firecrawl, robots, h.url, t)));
          const out: SubsidyRecord[] = [];
          settled.forEach((s, i) => {
            if (s.status === "fulfilled") {
              if (!s.value.warnings.some((w) => w.startsWith("The page may not describe"))) out.push(s.value);
            } else notes.push(`Skipped ${hits[i].url}: ${s.reason instanceof Error ? s.reason.message : s.reason}`);
          });
          return out.filter((r) => !args.accepting_only || r.status !== "closed");
        })().catch((e: unknown) => {
          sources.web.error = e instanceof Error ? e.message : String(e);
          return [] as SubsidyRecord[];
        });
      }

      const [jg, web] = await Promise.all([jgPromise, webPromise]);
      sources.jgrants.count = jg.length;
      sources.web.count = web.length;
      const merged = filterByEmployees(mergeRecords(jg, web), args.employees, args.industry);
      const results = rank(merged, args.municipality).slice(0, args.limit);
      if (results.some((r) => r.prerequisites.length)) {
        notes.push("Some programs need a step before applying (see prerequisites). Check those first: they can close earlier than the deadline.");
      }

      return asResult({
        query: { ...args, prefecture },
        results,
        sources,
        notes,
      });
    },
  );

  server.registerTool(
    "get_subsidy_detail",
    {
      title: "Get a jGrants subsidy in detail",
      description:
        "Full record for one jGrants subsidy id (from search_subsidies): rate, purpose, eligible industries, " +
        "the detail text and the names of attached guideline documents. Attachments themselves are not returned.",
      inputSchema: z.object({ id: z.string().min(1).max(18).describe("jGrants id, e.g. a0WJ200000CDbpCMAT") }),
      annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    },
    async ({ id }) => {
      const d = await jgrants.detail(id);
      if (!d) return { isError: true, content: [{ type: "text" as const, text: `No jGrants subsidy with id ${id}` }] };
      const record = normalizeJGrants(d, now());
      const plain = (d.detail ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
      return asResult({
        record,
        detail_text: plain.slice(0, 6000),
        target_area_detail: d.target_area_detail ?? null,
        project_end_deadline: d.project_end_deadline ?? null,
        documents: {
          application_guidelines: (d.application_guidelines ?? []).map((a) => a.name),
          outline_of_grant: (d.outline_of_grant ?? []).map((a) => a.name),
          application_form: (d.application_form ?? []).map((a) => a.name),
        },
      });
    },
  );

  server.registerTool(
    "search_local_notices",
    {
      title: "Search local-government notices (自治体の公募・公告検索)",
      description:
        "Firecrawl web search restricted to Japanese government sites (.lg.jp, .go.jp, city.X.<pref>.jp, pref.X.jp). " +
        'kind: "subsidy" (補助金・助成金), "public_offering" (公募), "tender" (入札公告). ' +
        "Returns titles and URLs only; use extract_subsidy_page to read one. Needs FIRECRAWL_API_KEY.",
      inputSchema: z.object({
        keyword: z.string().min(1).describe('e.g. "空き家", "DX", "清掃業務"'),
        prefecture: PrefectureArg,
        municipality: MunicipalityArg,
        kind: z.enum(Object.keys(NOTICE_TERMS) as [keyof typeof NOTICE_TERMS, ...Array<keyof typeof NOTICE_TERMS>]).default("subsidy"),
        recent_months: z.number().int().min(1).max(12).optional().describe("Prefer pages from the last month (1) or year (2-12)"),
        limit: z.number().int().min(1).max(20).default(10),
      }),
      outputSchema: z.object({ results: z.array(NoticeSchema), notes: z.array(z.string()) }),
      annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    },
    async (args) => {
      if (!firecrawl) return asResult({ results: [], notes: [NO_KEY] });
      const results = await searchGovernmentPages(firecrawl, {
        keyword: args.keyword,
        prefecture: args.prefecture,
        municipality: args.municipality,
        kind: args.kind,
        limit: args.limit,
        recentMonths: args.recent_months,
      });
      return asResult({ results, notes: results.length ? [] : ["No government pages matched. Try a broader keyword."] });
    },
  );

  server.registerTool(
    "extract_subsidy_page",
    {
      title: "Extract a subsidy page into structured data",
      description:
        "Reads one official page (HTML or PDF) with Firecrawl JSON extraction and returns a structured record: " +
        "deadline, eligible applicants, amount, rate, contact. Checks robots.txt first and refuses disallowed pages. " +
        "Needs FIRECRAWL_API_KEY.",
      inputSchema: z.object({ url: z.url().describe("Official page URL, e.g. from search_local_notices") }),
      outputSchema: z.object({ record: SubsidyRecordSchema }),
      annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    },
    async ({ url }) => {
      if (!firecrawl) return { isError: true, content: [{ type: "text" as const, text: NO_KEY }] };
      try {
        const record = await extractSubsidyPage(firecrawl, robots, url, now());
        return asResult({ record });
      } catch (e) {
        return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
      }
    },
  );

  return server;
}
