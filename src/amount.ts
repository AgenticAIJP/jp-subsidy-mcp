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
