/**
 * Parses Japanese money text into yen: "20万円" → 200000, "1億5,000万円" → 150000000,
 * "7,500,000円" → 7500000, "上限 1,500千円" → 1500000. Returns null when no amount is found.
 */
export function parseYen(text: string | null | undefined): number | null {
  if (!text) return null;
  const s = text.normalize("NFKC").replace(/,/g, "").replace(/\s+/g, "");
  const m = s.match(/(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(?:(\d+(?:\.\d+)?)千)?(\d+)?円/);
  if (!m || m[0] === "円") return null;
  const [, oku, man, sen, yen] = m;
  const total =
    (oku ? Number(oku) * 1e8 : 0) +
    (man ? Number(man) * 1e4 : 0) +
    (sen ? Number(sen) * 1e3 : 0) +
    (yen ? Number(yen) : 0);
  return total > 0 ? Math.round(total) : null;
}

/** "300名以下" → 300, "従業員数の制約なし" → null. */
export function parseEmployeeLimit(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = text.normalize("NFKC").match(/(\d+)\s*(?:名|人)以下/);
  return m ? Number(m[1]) : null;
}

const AMOUNT = /((?:\d+(?:\.\d+)?億)?(?:\d+(?:\.\d+)?万)?(?:\d+(?:\.\d+)?千)?\d*(?:\.\d+)?)(円)?/g;

function toYen(token: string): number {
  const m = token.match(/^(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(?:(\d+(?:\.\d+)?)千)?(\d+(?:\.\d+)?)?$/);
  if (!m) return 0;
  const [, oku, man, sen, yen] = m;
  return Math.round((oku ? +oku * 1e8 : 0) + (man ? +man * 1e4 : 0) + (sen ? +sen * 1e3 : 0) + (yen ? +yen : 0));
}

/** Every amount in the text. A bare number counts only with 円 or a 億/万/千 unit, so "1/2" and "4つ" are skipped. */
export function yenAmounts(text: string | null | undefined): number[] {
  if (!text) return [];
  const s = text.normalize("NFKC").replace(/,/g, "").replace(/\s+/g, "");
  const out: number[] = [];
  for (const m of s.matchAll(AMOUNT)) {
    const token = m[1];
    if (!token || !/\d/.test(token)) continue;
    if (!m[2] && !/[億万千]/.test(token)) continue;
    const n = toYen(token);
    if (n > 0) out.push(n);
  }
  return out;
}

/**
 * Reads an amount that may be a range: "5万円以上150万円未満、150万円以上450万円以下" → { min: 50000, max: 4500000 }.
 * An amount after 上限 wins; otherwise a range gives its largest number as max and smallest as min;
 * a single amount gives max only.
 */
export function parseYenRange(text: string | null | undefined): { min: number | null; max: number | null } {
  if (!text) return { min: null, max: null };
  const s = text.normalize("NFKC").replace(/,/g, "").replace(/\s+/g, "");
  const upper = s.match(/(?:上限|最大|限度額)(?:額)?(?:は|:|：)?([^、。]*)/);
  if (upper) {
    const [first] = yenAmounts(upper[1]);
    if (first) return { min: null, max: first };
  }
  const all = yenAmounts(s);
  if (!all.length) return { min: null, max: null };
  const isRange = all.length >= 2 && /以上|〜|~|～|から|-|–|未満|以下/.test(s);
  if (!isRange) return { min: null, max: all[0] };
  return { min: Math.min(...all), max: Math.max(...all) };
}
