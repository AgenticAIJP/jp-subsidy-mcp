#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import Firecrawl from "firecrawl";
import { createServer } from "./server.js";
import type { FirecrawlLike } from "./web.js";

const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
const apiUrl = process.env.FIRECRAWL_API_URL?.trim();
// Self-hosted Firecrawl needs no key; Firecrawl Cloud does.
const firecrawl: FirecrawlLike | null =
  apiKey || apiUrl ? (new Firecrawl({ apiKey: apiKey ?? null, apiUrl: apiUrl ?? null }) as unknown as FirecrawlLike) : null;

serveStdio(() => createServer({ firecrawl }));
console.error(`jp-subsidy-mcp running on stdio (web search: ${firecrawl ? "on" : "off, set FIRECRAWL_API_KEY"})`);
