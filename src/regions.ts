/**
 * Japanese prefectures and government-domain helpers.
 *
 * Local governments publish on several domain shapes:
 *   - city.kurume.fukuoka.jp   (geographic domain: <type>.<name>.<prefecture>.jp)
 *   - pref.fukuoka.lg.jp       (LGWAN-ASP .lg.jp)
 *   - city.sapporo.jp          (ordinance-designated cities)
 *   - metro.tokyo.lg.jp / www.metro.tokyo.jp
 * National ministries use .go.jp.
 */

export const PREFECTURES: ReadonlyArray<readonly [kanji: string, romaji: string]> = [
  ["北海道", "hokkaido"], ["青森県", "aomori"], ["岩手県", "iwate"], ["宮城県", "miyagi"],
  ["秋田県", "akita"], ["山形県", "yamagata"], ["福島県", "fukushima"], ["茨城県", "ibaraki"],
  ["栃木県", "tochigi"], ["群馬県", "gunma"], ["埼玉県", "saitama"], ["千葉県", "chiba"],
  ["東京都", "tokyo"], ["神奈川県", "kanagawa"], ["新潟県", "niigata"], ["富山県", "toyama"],
  ["石川県", "ishikawa"], ["福井県", "fukui"], ["山梨県", "yamanashi"], ["長野県", "nagano"],
  ["岐阜県", "gifu"], ["静岡県", "shizuoka"], ["愛知県", "aichi"], ["三重県", "mie"],
  ["滋賀県", "shiga"], ["京都府", "kyoto"], ["大阪府", "osaka"], ["兵庫県", "hyogo"],
  ["奈良県", "nara"], ["和歌山県", "wakayama"], ["鳥取県", "tottori"], ["島根県", "shimane"],
  ["岡山県", "okayama"], ["広島県", "hiroshima"], ["山口県", "yamaguchi"], ["徳島県", "tokushima"],
  ["香川県", "kagawa"], ["愛媛県", "ehime"], ["高知県", "kochi"], ["福岡県", "fukuoka"],
  ["佐賀県", "saga"], ["長崎県", "nagasaki"], ["熊本県", "kumamoto"], ["大分県", "oita"],
  ["宮崎県", "miyazaki"], ["鹿児島県", "kagoshima"], ["沖縄県", "okinawa"],
];

const ROMAJI_TO_KANJI = new Map(PREFECTURES.map(([k, r]) => [r, k]));

/** Ordinance-designated cities (政令指定都市) that use city.<name>.jp. */
const DESIGNATED_CITIES = new Set([
  "sapporo", "sendai", "saitama", "chiba", "kawasaki", "yokohama", "sagamihara", "niigata",
  "shizuoka", "hamamatsu", "nagoya", "kyoto", "osaka", "sakai", "kobe", "okayama",
  "hiroshima", "kitakyushu", "fukuoka", "kumamoto",
]);

/**
 * Normalizes a prefecture given as "福岡", "福岡県", "fukuoka" or "Fukuoka-ken".
 * Returns the official kanji name, or null when it is not a prefecture.
 */
export function normalizePrefecture(input: string | undefined | null): string | null {
  if (!input) return null;
  const s = input.trim();
  if (!s) return null;
  for (const [kanji] of PREFECTURES) {
    if (s === kanji) return kanji;
    if (s === kanji.replace(/[都府県]$/, "")) return kanji;
  }
  const r = s.toLowerCase().replace(/[-\s]?(ken|fu|to|prefecture)$/, "").replace(/[^a-z]/g, "");
  return ROMAJI_TO_KANJI.get(r) ?? null;
}

export function prefectureRomaji(kanji: string): string | null {
  return PREFECTURES.find(([k]) => k === kanji)?.[1] ?? null;
}

const GOV_TYPE = "(pref|city|town|vill|metro)";
const GEO_RE = new RegExp(`(?:^|\\.)${GOV_TYPE}\\.([a-z0-9-]+)(?:\\.([a-z0-9-]+))?\\.jp$`);

/** True for hosts that belong to Japanese national or local government. */
export function isGovernmentHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (h.endsWith(".lg.jp") || h.endsWith(".go.jp")) return true;
  const m = h.match(GEO_RE);
  if (!m) return false;
  const [, type, name, pref] = m;
  if (pref) return ROMAJI_TO_KANJI.has(pref); // city.kurume.fukuoka.jp
  if (type === "pref" || type === "metro") return ROMAJI_TO_KANJI.has(name); // pref.fukuoka.jp
  if (type === "city") return DESIGNATED_CITIES.has(name); // city.sapporo.jp
  return false;
}

/** Best-effort prefecture for a government host, e.g. city.kurume.fukuoka.jp → 福岡県. */
export function prefectureFromHost(host: string): string | null {
  const h = host.toLowerCase();
  const lg = h.match(/(?:^|\.)(?:pref|metro)\.([a-z]+)\.(?:lg\.)?jp$/);
  if (lg && ROMAJI_TO_KANJI.has(lg[1])) return ROMAJI_TO_KANJI.get(lg[1])!;
  const geo = h.match(GEO_RE);
  if (geo?.[3] && ROMAJI_TO_KANJI.has(geo[3])) return ROMAJI_TO_KANJI.get(geo[3])!;
  return null;
}

/** Pulls 【久留米市】 / 【長野県茅野市】 style municipality tags out of a jGrants title. */
export function municipalityFromTitle(title: string): string | null {
  const m = title.match(/^【([^】]+)】/);
  if (!m) return null;
  const inner = m[1].replace(/^(北海道|東京都|(?:京都|大阪)府|.{2,3}県)/, "");
  const muni = inner.match(/^(.+?[市町村区])$/);
  return muni ? muni[1] : null;
}
