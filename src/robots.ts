import type { FetchLike } from "./jgrants.js";

/**
 * Minimal robots.txt check following RFC 9309, run before any page is scraped.
 * - 2xx: parse and apply the group for our agent, falling back to "*".
 * - 4xx (e.g. 404): no restrictions.
 * - 5xx or unreachable: treat the site as fully disallowed.
 * Longest matching rule wins; on a tie, allow wins. Supports * and $.
 */
export const ROBOTS_AGENTS = ["firecrawlagent", "jp-subsidy-mcp"];

export interface RobotsVerdict {
  allowed: boolean;
  reason: string;
}

type Rule = { allow: boolean; pattern: string };

export function parseRobots(txt: string, agents: string[] = ROBOTS_AGENTS): Rule[] {
  const groups: Array<{ agents: string[]; rules: Rule[] }> = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      if (value) current.rules.push({ allow: key === "allow", pattern: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  const specific = groups.filter((g) => g.agents.some((a) => agents.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

function toRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

export function isPathAllowed(rules: Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const rule of rules) {
    if (!toRegex(rule.pattern).test(path)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

export class RobotsChecker {
  private cache = new Map<string, Promise<{ rules: Rule[] | "all" | "none"; note: string }>>();

  constructor(
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    private readonly timeoutMs = 8_000,
  ) {}

  async check(url: string): Promise<RobotsVerdict> {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return { allowed: false, reason: "invalid URL" };
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return { allowed: false, reason: "only http(s) URLs" };
    let entry = this.cache.get(u.origin);
    if (!entry) {
      entry = this.load(u.origin);
      this.cache.set(u.origin, entry);
    }
    const { rules, note } = await entry;
    if (rules === "all") return { allowed: true, reason: note };
    if (rules === "none") return { allowed: false, reason: note };
    const allowed = isPathAllowed(rules, u.pathname + u.search);
    return { allowed, reason: allowed ? "allowed by robots.txt" : "disallowed by robots.txt" };
  }

  private async load(origin: string): Promise<{ rules: Rule[] | "all" | "none"; note: string }> {
    try {
      const res = await this.fetchImpl(`${origin}/robots.txt`, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (res.status >= 200 && res.status < 300) return { rules: parseRobots(await res.text()), note: "" };
      if (res.status >= 400 && res.status < 500) return { rules: "all", note: `no robots.txt (HTTP ${res.status})` };
      return { rules: "none", note: `robots.txt unavailable (HTTP ${res.status}); treated as disallowed per RFC 9309` };
    } catch {
      return { rules: "none", note: "robots.txt unreachable; treated as disallowed per RFC 9309" };
    }
  }
}
