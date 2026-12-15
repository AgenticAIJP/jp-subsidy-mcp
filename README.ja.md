# jp-subsidy-mcp

[English](README.md) | **日本語**

地域とテーマを指定すると、国と自治体の補助金・助成金や公募・入札公告を探して、構造化された JSON で返す
MCP サーバーです。締切（日本時間）、残り日数、対象者、金額、公式ページの URL をまとめて返します。

> 「福岡県久留米市の従業員10人の会社がデジタル化したい。何に、いつまでに申請できる？」

```
search_subsidies { keyword: "デジタル", prefecture: "福岡", municipality: "久留米市", employees: 10 }
```

→ まず久留米市独自の制度（締切 2026-12-28 17:15、残り15日、上限20万円）が出ます。この会社が本当に使えるかを
左右する警告が2つ付きます。

- **従業員数の上限は業種で変わる：** 原則20人ですが、商業・サービス業は5人です。10人の小売業やサービス業は
  対象外です。`industry` を指定すると結果から外れます。
- **事前の手続きが必要：** 市の DX 促進診断事業でアドバイザーの提案を受けた取組みだけが対象です。この事業を
  使っていない会社は、今から始めても間に合いません。

続いて対象になる国の制度が並びます。出力の全体は [examples/example-output.json](examples/example-output.json) にあります。

## なぜ作ったか

- 補助金の情報は全国約1,800の自治体に分かれています。サイトの作りも、PDF が多いことも、ドメインの形
  （`city.kurume.fukuoka.jp`、`pref.fukuoka.lg.jp`、`city.sapporo.jp` など）もそれぞれ違います。
- 国のポータル **Jグランツ** には公開 API がありますが、市町村の制度の多くは自治体のサイトにしか載っていません。
- Firecrawl の Government Index は米国の情報が対象です。このサーバーは同じことを日本向けに、2つの層で行います。

| 層 | 対象 | キー |
|---|---|---|
| [Jグランツ公開API](https://developers.digital.go.jp/documents/jgrants/api/)（デジタル庁） | 国の制度と、Jグランツに載っている自治体の制度 | 不要 |
| [Firecrawl](https://www.firecrawl.dev) の Search と Scrape（JSON 抽出） | 市町村・都道府県のページ（HTML と PDF）。政府ドメインに限定 | `FIRECRAWL_API_KEY` |

同じ制度が両方に見つかったときは1件にまとめます。ID と正確な締切は Jグランツのものを使い、
対象者・目的・問い合わせ先は自治体のページの記載で補います。

## ツール

| ツール | 内容 |
|---|---|
| `search_subsidies` | メインの入口。Jグランツと自治体サイトを地域を考慮して検索し、都道府県・市町村・従業員数・業種で絞り込み、事前に必要な手続きを警告し、募集中のものを締切の近い順に並べます。 |
| `get_subsidy_detail` | Jグランツの1件の詳細：補助率、目的、業種、本文、募集要領などの資料名。 |
| `search_local_notices` | 政府サイトに限った Firecrawl 検索。`kind`：`subsidy`（補助金）、`public_offering`（公募）、`tender`（入札公告）。 |
| `extract_subsidy_page` | 公式ページや PDF 1件を Firecrawl の JSON 抽出で構造化します。 |

すべて読み取り専用です。どの結果にも `source_url` と `attribution`（出典）が付きます。

## はじめかた（2分ほど）

Node.js 22 以上が必要です。

```bash
git clone https://github.com/AgenticAIJP/jp-subsidy-mcp.git
cd jp-subsidy-mcp
npm install
npm run build
```

キーがなくても動きます（Jグランツのみ）。自治体サイトも探すには、[firecrawl.dev](https://www.firecrawl.dev) で
無料の API キーを取得してください。

### Claude Code

```bash
claude mcp add jp-subsidy -e FIRECRAWL_API_KEY=fc-YOUR_KEY -- node "$(pwd)/dist/index.js"
```

### Claude Desktop

`claude_desktop_config.json`（設定 → 開発者 → 構成を編集）に次を追加し、Claude Desktop を再起動します。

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

セルフホストの Firecrawl を使う場合は `FIRECRAWL_API_URL` を設定してください。

### 聞いてみる例

- 久留米市で従業員10人の製造業の会社が使えるデジタル化の補助金は？締切が近い順に。事前に必要な手続きも教えて。
- 長野県の省エネ補助金で、今募集しているものを一覧にして。
- 福岡県が最近出した清掃業務の入札公告は？

## 出力の形

```jsonc
{
  "id": "a0WJ200000CDbpCMAT",
  "source": "jgrants",                       // または "web"
  "title": "【久留米市】久留米市小規模事業者デジタル化支援補助金（令和８年度）",
  "area": { "prefecture": "福岡県", "municipality": "久留米市", "scope": "municipality" },
  "status": "open",                          // open | upcoming | closed | unknown
  "deadline": "2026-12-28T17:15:00+09:00",   // 日本時間
  "days_left": 15,
  "eligible_applicants": ["従業員20名以下", "久留米市内に事業所を有する事業者", "..."],
  "employee_limit": 20,
  "employee_limits": [                       // 業種で上限が違う場合
    { "industries": [], "max": 20, "assumed": false, "text": "20人(商業又はサービス業…については、5人)以下" },
    { "industries": ["wholesale", "retail", "service"], "max": 5, "assumed": false, "text": "..." }
  ],
  "prerequisites": [                         // 申請前に必要な手続き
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

**対象かどうかは絞り込みの目安で、判定ではありません。** 従業員数の上限は要件の文章から読み取ります。
業種で上限が違うのに `industry`（`manufacturing_other`＝製造業その他、`wholesale`＝卸売業、`retail`＝小売業、
`service`＝サービス業、`lodging_entertainment`＝宿泊業・娯楽業）を指定しない場合は、結果に残したまま警告を付けます。
「小規模事業者」で上限20人とだけ書かれ内訳がない制度には、法律上の定義（商業・サービス業は5人）を当てはめ、
`assumed: true` を付けます。事前申請・事前登録・計画認定・指定の支援事業の利用などは、申請の締切より早く
締め切られることが多いため `prerequisites` に出します。申請前には必ず公式の募集要項を確認してください。

和暦を含む日付（`令和8年12月28日` → `2026-12-28`）や金額の表記（`20万円` → `200000`、
`1億5,000万円` → `150000000`）は自動で変換します。`5万円以上450万円以下` のような範囲は
`max_yen: 4500000`、`min_yen: 50000` になります。1次締切・2次締切のように複数回の締切があるページでは、
まだ間に合う直近の回を `deadline` にし、警告で知らせます。

## 他のサイトへの配慮

- **まず robots.txt を確認。** ページを取得する前に RFC 9309 に沿って robots.txt を確認します。404 なら制限なし、
  5xx や取得できない場合は、そのページは取得しません。
- **政府ドメインのみ。** Web 検索の結果は `.lg.jp`、`.go.jp`、`city|town|vill.<名前>.<都道府県>.jp`、
  `pref.<都道府県>.jp`、政令指定都市のドメインだけを残し、まとめサイトは除きます。
- **サーバーとクレジットにやさしく。** 取得は Firecrawl のキャッシュを最大1日再利用し（`maxAge`）、1回の検索で
  構造化するのは最大5ページです。ページ一覧だけでよい場合は `web_extract: false` にしてください。
- **出典の表示。** Jグランツのデータは、デジタル庁が公開しているキー不要の API から取得し、結果に出典を付けています。
  2026-12-13 時点で、開発者ページに個別の利用規約は掲載されていませんでした。
- **助言ではありません。** 内容は自動で抽出したものです。申請前に必ず公式ページを確認してください。

## 開発

```bash
npm test          # ビルドして、記録済みのデータで33件のテストをオフラインで実行（キー・通信なし）
npm run demo      # 記録済みデータで本物のサーバーを動かし、Claude が受け取る内容を表示
```

- `src/jgrants.ts`：Jグランツのクライアントと正規化
- `src/web.ts`：Firecrawl 検索、政府ドメインの判定、JSON 抽出
- `src/robots.ts`：RFC 9309 準拠の robots.txt チェック
- `src/regions.ts`：47都道府県と政府ドメインのパターン
- `src/server.ts`：MCP ツール（`@modelcontextprotocol/server` v2。v1 のクライアントからも使えます）
- `fixtures/`：2026-12-13 に記録した Jグランツ API の実際のレスポンスと、Firecrawl のレスポンス（`fixtures/README.md` 参照）

## 制限

- Jグランツの検索キーワードは2文字以上が必要です。
- `city.<名前>.lg.jp` のドメインは都道府県を含まないため、その Web 結果は都道府県で絞り込めません。
- `search_subsidies` が Jグランツの詳細を読むのは上位5件だけです（`details: false` で省略できます）。
  それ以外は一覧の情報だけです。事前手続きの期限は支援事業のページなど別の場所に載ることが多く、
  `prerequisites[].deadline` は null になることがよくあります。
- Web からの抽出の精度はページによります。日付が読めない場合や、政府ドメインと判定できない場合は `warnings` に記載します。

## ライセンス

MIT
