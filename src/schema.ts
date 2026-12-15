import { z } from "zod";
import { INDUSTRIES } from "./eligibility.js";

export const AmountSchema = z.object({
  max_yen: z.number().nullable().describe("Upper limit in yen; null when the source gives no fixed cap"),
  min_yen: z.number().nullable().describe("Lower limit in yen when the source gives a range, e.g. 50000 for 5万円〜450万円"),
  rate: z.string().nullable().describe("Subsidy rate as written, e.g. 1/2, 2/3"),
  text: z.string().nullable().describe("Amount as written on the source"),
});

export const SubsidyRecordSchema = z.object({
  id: z.string().describe("jGrants id, or the page URL for web results"),
  source: z.enum(["jgrants", "web"]),
  title: z.string(),
  issuer: z.string().nullable().describe("Ministry, prefecture or municipality that runs it"),
  area: z.object({
    prefecture: z.string().nullable(),
    municipality: z.string().nullable(),
    scope: z.enum(["national", "prefecture", "municipality", "unknown"]),
  }),
  status: z.enum(["open", "upcoming", "closed", "unknown"]),
  application_start: z.string().nullable().describe("ISO 8601 in JST"),
  deadline: z.string().nullable().describe("ISO 8601 in JST, or YYYY-MM-DD when no time is given"),
  days_left: z.number().nullable(),
  eligible_applicants: z.array(z.string()),
  employee_limit: z.number().nullable().describe("Max employees, e.g. 300 for 300名以下; null for no limit or unknown"),
  employee_limits: z
    .array(
      z.object({
        industries: z.array(z.enum(INDUSTRIES)).describe("Industry groups this cap applies to; empty = everyone else"),
        max: z.number(),
        text: z.string().describe("Requirement text the cap was read from"),
        assumed: z.boolean().describe("true when taken from the legal 小規模事業者 definition, not from the program's own text"),
      }),
    )
    .describe("Industry-specific employee caps, when the program has them"),
  prerequisites: z
    .array(z.object({ text: z.string(), deadline: z.string().nullable() }))
    .describe("Steps required before applying (事前申請・事前登録・計画認定・指定事業の利用など), as written"),
  amount: AmountSchema,
  purpose: z.string().nullable(),
  contact: z.string().nullable(),
  source_url: z.string(),
  related_urls: z.array(z.string()).describe("Other official pages about the same program, e.g. the municipality's own guide"),
  attribution: z.string(),
  warnings: z.array(z.string()),
});

export type SubsidyRecord = z.infer<typeof SubsidyRecordSchema>;

export const NoticeSchema = z.object({
  title: z.string(),
  url: z.string(),
  snippet: z.string().nullable(),
  issuer_host: z.string(),
  prefecture: z.string().nullable(),
});
export type Notice = z.infer<typeof NoticeSchema>;

export const SourceStatusSchema = z.object({
  used: z.boolean(),
  count: z.number(),
  error: z.string().nullable(),
});

/**
 * JSON Schema handed to Firecrawl's JSON extraction (formats: [{ type: "json", schema }]).
 * Kept flat and string-typed so the extractor copies text rather than inventing numbers;
 * numbers are parsed locally afterwards.
 */
export const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    is_subsidy_page: {
      type: "boolean",
      description: "true only if this page describes one specific subsidy, grant or 助成金 that businesses or residents can apply for",
    },
    title: { type: "string", description: "Official name of the subsidy (補助金・助成金の名称)" },
    issuer: { type: "string", description: "Government body that runs it (実施主体), e.g. 久留米市 商工政策課" },
    application_start: { type: "string", description: "Start of the application period exactly as written (受付開始)" },
    deadline: { type: "string", description: "End of the application period exactly as written (申請期限・締切)" },
    deadlines: {
      type: "array",
      items: { type: "string" },
      description:
        "Every application deadline on the page, one per item, with its date as written, including each round " +
        "(締切・締切日・受付期間・N次締切), e.g. \"8次締切 2027年1月7日（木）17:00\"",
    },
    eligible_applicants: {
      type: "array",
      items: { type: "string" },
      description: "Who may apply (対象者・補助対象者), one condition per item, as written",
    },
    max_amount: {
      type: "string",
      description: "Amount as written (補助上限額・補助額), e.g. 20万円, or the whole range such as 5万円以上450万円以下",
    },
    subsidy_rate: { type: "string", description: "Subsidy rate as written (補助率), e.g. 1/2" },
    purpose: { type: "string", description: "What it pays for, one sentence (対象経費・目的)" },
    contact: { type: "string", description: "Contact department and phone as written (問い合わせ先)" },
    prerequisites: {
      type: "array",
      items: { type: "string" },
      description:
        "Steps that must be done before applying (事前申請・事前登録・計画の認定・指定の支援事業やアドバイザーの利用など), " +
        "one per item, as written, including any deadline for that step",
    },
  },
  required: ["is_subsidy_page", "title"],
} as const;

export const EXTRACTION_PROMPT =
  "This is a Japanese government page. Extract the subsidy facts exactly as written on the page. " +
  "Do not guess or translate. Leave a field empty when the page does not state it. " +
  "When the page lists several application rounds or deadlines (1次締切, 2次締切, ...), put every one in deadlines. " +
  "For an amount given as a range or by tier, copy the whole range into max_amount.";

export type Extracted = {
  is_subsidy_page?: boolean;
  title?: string;
  issuer?: string;
  application_start?: string;
  deadline?: string;
  deadlines?: string[];
  eligible_applicants?: string[];
  max_amount?: string;
  subsidy_rate?: string;
  purpose?: string;
  contact?: string;
  prerequisites?: string[];
};
