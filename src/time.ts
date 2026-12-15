const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** ISO instant → "2026-12-28T17:15:00+09:00" (Japan Standard Time, no DST). */
export function toJstIso(input: string | null | undefined): string | null {
  if (!input) return null;
  const t = Date.parse(input);
  if (Number.isNaN(t)) return null;
  const d = new Date(t + JST_OFFSET_MS);
  return d.toISOString().replace(/\.\d{3}Z$/, "+09:00");
}

/** ISO instant → JST calendar date "2026-12-28". */
export function toJstDate(input: string | null | undefined): string | null {
  return toJstIso(input)?.slice(0, 10) ?? null;
}

/** Whole calendar days (JST) from `now` until the deadline; 0 on the last day, negative once closed. */
export function daysUntil(deadline: string | null, now: Date): number | null {
  if (!deadline) return null;
  const end = toJstDate(deadline);
  const today = toJstDate(now.toISOString());
  if (!end || !today) return null;
  return Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000);
}

const ERA_BASE: Record<string, number> = { 令和: 2018, 平成: 1988 };

/**
 * Parses Japanese date text that pages actually use:
 * "2027-01-29", "2027/1/29", "2027年1月29日", "令和9年1月29日", "R9.1.29".
 * Returns "YYYY-MM-DD" or null. A time of day, when given, is ignored.
 */
export function parseJapaneseDate(text: string | null | undefined): string | null {
  if (!text) return null;
  const s = text.normalize("NFKC").replace(/\s+/g, "");
  let y: number | undefined, mo: number | undefined, d: number | undefined;
  let m = s.match(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!m) {
    m = s.match(/(令和|平成)(\d{1,2}|元)年(\d{1,2})月(\d{1,2})日/);
    if (m) {
      const n = m[2] === "元" ? 1 : Number(m[2]);
      [y, mo, d] = [ERA_BASE[m[1]] + n, Number(m[3]), Number(m[4])];
    }
  }
  if (!m) {
    m = s.match(/\bR(\d{1,2})\.(\d{1,2})\.(\d{1,2})/i);
    if (m) [y, mo, d] = [2018 + Number(m[1]), Number(m[2]), Number(m[3])];
  }
  if (!y || !mo || !d || mo > 12 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Picks the deadline that matters from a page that lists several rounds (1次締切, 2次締切, ...):
 * the nearest one on or after today, or the latest one when every round has passed.
 * A date written without a year ("1月7日") is placed in the year that makes it nearest to today
 * (from 6 months back to 6 months ahead), and the result says so.
 */
export function pickDeadline(texts: string[], todayJst: string): { date: string | null; yearInferred: boolean } {
  const ty = Number(todayJst.slice(0, 4));
  const found: Array<{ date: string; inferred: boolean }> = [];
  for (const t of texts) {
    const full = parseJapaneseDate(t);
    if (full) {
      found.push({ date: full, inferred: false });
      continue;
    }
    const m = (t ?? "").normalize("NFKC").replace(/\s+/g, "").match(/(\d{1,2})月(\d{1,2})日/);
    if (!m) continue;
    const md = `${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    const candidates = [ty - 1, ty, ty + 1].map((y) => `${y}-${md}`);
    const dist = (d: string) => Math.abs(Date.parse(d) - Date.parse(todayJst));
    const best = candidates.filter((d) => dist(d) <= 183 * 86_400_000).sort((a, b) => dist(a) - dist(b))[0];
    if (best) found.push({ date: best, inferred: true });
  }
  if (!found.length) return { date: null, yearInferred: false };
  const upcoming = found.filter((f) => f.date >= todayJst).sort((a, b) => a.date.localeCompare(b.date));
  const pick = upcoming[0] ?? found.sort((a, b) => b.date.localeCompare(a.date))[0];
  return { date: pick.date, yearInferred: pick.inferred };
}
