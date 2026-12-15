# Test fixtures

Tests run offline from these files; no network and no Firecrawl key are needed.

- `jgrants/list-digital.json`: a real response from the jGrants public API
  (`GET /exp/v1/public/subsidies?keyword=デジタル&acceptance=1`), recorded 2026-12-13.
- `jgrants/detail-a0WJ200000CDMSsMAP.json`: the detail record for one of those subsidies. Attachment
  data is removed and the `detail` HTML is shortened; the other fields follow the real record.
- `firecrawl/*.json`: responses in the Firecrawl SDK's shape (`search()` → `{ web: [...] }`,
  `scrape()` → `{ json, metadata }`). The URLs are real public pages; the extracted values match the
  jGrants record for the same subsidy (S-00009403). Regenerate them with a real key when needed.
- `robots/*.txt`: sample robots.txt files.
