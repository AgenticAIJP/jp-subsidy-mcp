# jp-subsidy-mcp

**English** | [日本語](README.ja.md)

An MCP server that finds Japanese subsidies (補助金・助成金) and local-government notices for a
place and a topic, and returns them as structured JSON: deadline in JST, days left, who can apply,
amount, and the official source URL.

> "A 10-person company in Kurume, Fukuoka wants to digitize. What can it apply for, and by when?"

```
search_subsidies { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10 }
```

→ the city's own program first (deadline 2026-12-28 17:15 JST, 15 days left, up to ¥200,000), with
two warnings that decide whether this company can really use it:

- **Employee cap depends on industry:** 20 in principle, but 5 for commerce and services. A 10-person
  shop or service business is not eligible. Pass `industry` to filter it out.
- **A prior step is required:** only projects proposed by an adviser through the city's DX diagnosis
  program qualify, so a company that hasn't used that program can't start now.

The national programs that also apply follow. Full output:
[examples/example-output.json](examples/example-output.json).

## Why

- Subsidy information in Japan is split across about 1,800 local governments. Each publishes on its own
  site, often as a PDF, on several domain shapes (`city.kurume.fukuoka.jp`, `pref.fukuoka.lg.jp`,
  `city.sapporo.jp`, ...).
- The national portal **jGrants** has a public API, but many municipal programs are only on the
  municipality's own page.
- Firecrawl's Government Index covers US sources. This server does the same job for Japan, using two layers:

| Layer | What it covers | Key needed |
|---|---|---|
| [jGrants public API](https://developers.digital.go.jp/documents/jgrants/api/) (Digital Agency) | National programs and the municipal ones listed on jGrants | No |
| [Firecrawl](https://www.firecrawl.dev) Search + Scrape with JSON extraction | Municipal and prefectural pages (HTML and PDF), restricted to government domains | `FIRECRAWL_API_KEY` |

When a program appears on both, the records are merged: jGrants keeps the stable id and exact
deadline, and the official page fills in eligibility, purpose and contact.

## Tools

| Tool | What it does |
|---|---|
| `search_subsidies` | Main entry. Region-aware search across jGrants and municipal sites; filters by prefecture, municipality, employee count and industry; flags steps required before applying; ranks open programs by nearest deadline. |
| `get_subsidy_detail` | Full jGrants record: rate, purpose, industries, detail text, names of the guideline documents. |
| `search_local_notices` | Firecrawl search limited to government sites. `kind`: `subsidy` (補助金), `public_offering` (公募), `tender` (入札公告). |
| `extract_subsidy_page` | Turns one official page or PDF into a structured record with Firecrawl JSON extraction. |

All tools are read-only. Every record carries `source_url` and `attribution`.

## Quick start (about 2 minutes)

Requires Node.js 22 or later.

```bash
git clone https://github.com/AgenticAIJP/jp-subsidy-mcp.git
cd jp-subsidy-mcp
npm install
npm run build
```

It works without a key (jGrants only). For municipal websites, get a free API key at
[firecrawl.dev](https://www.firecrawl.dev).

### Claude Code

```bash
claude mcp add jp-subsidy -e FIRECRAWL_API_KEY=fc-YOUR_KEY -- node "$(pwd)/dist/index.js"
```

### Claude Desktop

Add this to `claude_desktop_config.json` (Settings → Developer → Edit Config), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "jp-subsidy": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/jp-subsidy-mcp/dist/index.js"],
      "env": { "FIRECRAWL_API_KEY": "fc-YOUR_KEY" }
    }
  }
}
```

Self-hosted Firecrawl: set `FIRECRAWL_API_URL` instead of, or as well as, `FIRECRAWL_API_KEY`.

### Try asking

- 久留米市で従業員10人の製造業の会社が使えるデジタル化の補助金は？締切が近い順に。事前に必要な手続きも教えて。
- 長野県の省エネ補助金で、今募集しているものを一覧にして。
- What tenders (入札公告) for cleaning services did Fukuoka Prefecture post recently?

## Output shape

```jsonc
{
  "id": "a0WJ200000CDbpCMAT",
  "source": "jgrants",                       // or "web"
  "title": "【久留米市】久留米市小規模事業者デジタル化支援補助金（令和８年度）",
  "area": { "prefecture": "福岡県", "municipality": "久留米市", "scope": "municipality" },
  "status": "open",                          // open | upcoming | closed | unknown
  "deadline": "2026-12-28T17:15:00+09:00",   // JST
  "days_left": 15,
  "eligible_applicants": ["従業員20名以下", "久留米市内に事業所を有する事業者", "..."],
  "employee_limit": 20,
  "employee_limits": [                       // when the cap differs by industry
    { "industries": [], "max": 20, "assumed": false, "text": "20人(商業又はサービス業…については、5人)以下" },
    { "industries": ["wholesale", "retail", "service"], "max": 5, "assumed": false, "text": "..." }
  ],
  "prerequisites": [                         // steps required before applying
    { "text": "事前に久留米市中小企業DX促進診断事業によりアドバイザーの提案を受けたものであって、...", "deadline": null }
  ],
  "amount": { "max_yen": 200000, "min_yen": null, "rate": "1/2", "text": "200,000円" },
  "purpose": "小規模事業者のデジタル化の取組に要する経費の一部を補助",
  "source_url": "https://www.jgrants-portal.go.jp/subsidy/a0WJ200000CDbpCMAT",
  "related_urls": ["https://www.city.kurume.fukuoka.jp/.../DXtebiki0514.pdf"],
  "attribution": "出典: Jグランツ（デジタル庁） / Source: jGrants, Digital Agency of Japan",
  "warnings": ["Needs a step before applying (事前の手続きが必要): ...", "Employee cap depends on industry: ..."]
}
```

**Eligibility is a filter, not a verdict.** Employee caps are read from the requirement text. When a
cap differs by industry and you don't pass `industry` (`manufacturing_other`, `wholesale`, `retail`,
`service`, `lodging_entertainment`), the program stays in the results with a warning. When a program
names 小規模事業者 with a cap of 20 and gives no breakdown, the legal definition (5 for commerce and
services) is applied and marked `assumed: true`. Steps such as 事前申請, 事前登録, plan approval (計画認定)
or use of a designated support program are listed in `prerequisites`, because they often close before
the application deadline. Always read the official guidelines before applying.

Japanese dates are normalized, including the Reiwa calendar (`令和8年12月28日` → `2026-12-28`),
and money text is parsed into yen (`20万円` → `200000`, `1億5,000万円` → `150000000`). A range such as
`5万円以上450万円以下` gives `max_yen: 4500000` and `min_yen: 50000`. When a page lists several rounds
(1次締切, 2次締切, ...), `deadline` is the next round still open, and a warning says so.

## How it behaves on other people's sites

- **robots.txt first.** Before any page is scraped, its robots.txt is checked under RFC 9309: a 404
  means no restrictions, and a 5xx or an unreachable file means the page is not fetched.
- **Government domains only.** Web search results are kept only from `.lg.jp`, `.go.jp`,
  `city|town|vill.<name>.<prefecture>.jp`, `pref.<prefecture>.jp` and designated-city domains.
  Aggregator sites are dropped.
- **Light on servers and credits.** Scrapes reuse Firecrawl's cached copy for up to one day
  (`maxAge`), and a search extracts at most 5 pages. Set `web_extract: false` to list pages only.
- **Attribution.** jGrants data comes from the public API published by the Digital Agency, which
  needs no key. Results carry the source line. The developer page did not list separate terms of use
  when checked on 2026-12-13.
- **Not advice.** Records are extracted automatically. Always check the official page before applying.

## Development

```bash
npm test          # builds, then runs 33 tests offline from recorded fixtures (no key, no network)
npm run demo      # runs the real server on the fixtures and prints what Claude receives
```

- `src/jgrants.ts`: jGrants client and normalizer
- `src/web.ts`: Firecrawl search, government-domain filter, JSON extraction
- `src/robots.ts`: RFC 9309 robots.txt checker
- `src/regions.ts`: the 47 prefectures and government domain patterns
- `src/server.ts`: the MCP tools (`@modelcontextprotocol/server` v2; works with v1 clients too)
- `fixtures/`: a real jGrants API response recorded on 2026-12-13, plus Firecrawl responses (see `fixtures/README.md`)

## Limitations

- jGrants requires a keyword of at least 2 characters.
- `city.<name>.lg.jp` hosts don't encode the prefecture, so those web results are not filtered by prefecture.
- `search_subsidies` reads the jGrants detail of the top 5 hits only (set `details: false` to skip it);
  other records have only the list data. Dates of prior steps are often published elsewhere (for example
  on the support program's own page), so `prerequisites[].deadline` is frequently null.
- Web extraction quality depends on the page. Records from the web carry `warnings` when a date
  can't be parsed or the host isn't a recognized government domain.

## License

MIT
