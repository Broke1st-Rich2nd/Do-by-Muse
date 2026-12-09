/**
 * Long Tail (Dec 9, 2026) — CoinGecko is the CORE price feed.
 *
 * The terminal's live prices and market stats come from CoinGecko's
 * /coins/markets endpoint (one batched call for BTC + SOL), polled every
 * 30s — about 2 calls/min, far under the public demo limit
 * (30 calls/min). Binance spot remains only as a fallback price source
 * (see price.ts); 30m candles still come from Binance, because
 * CoinGecko's free market_chart is hourly/daily, not 30m.
 *
 * API key: read from `import.meta.env.VITE_COINGECKO_API_KEY`, set in
 * `.env` (see `.env.example`). Vite inlines VITE_* vars at BUILD time,
 * so the key is baked into the static bundle when present — that is the
 * normal CoinGecko client-side pattern (the Analyst key is a
 * rate-limit key, not a server secret), but it means a deploy must be
 * rebuilt after the key is added. The key is NEVER committed: `.env`
 * is gitignored. No key is hardcoded anywhere in this repo.
 *
 * Two modes, labelled honestly in the UI:
 *   - "analyst": key present, `x-cg-api-key` header sent, higher limits.
 *   - "demo":    no key, same public endpoint, no header, lower limits.
 * The free Analyst key for this hackathon is claimed by Harry on the
 * Superteam Earn listing; until he forwards it, the app runs in demo
 * mode and is fully verifiable today.
 */
import type { Symbol } from "./paper";

export type CgMode = "analyst" | "demo";

export interface CgMarket {
  symbol: Symbol;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  marketCapUsd: number;
  volume24hUsd: number;
  lastUpdated: string;
}

const CG_IDS: Record<Symbol, string> = { BTC: "bitcoin", SOL: "solana" };
const CG_BASE = "https://api.coingecko.com/api/v3";

/** The key, if one was baked in at build time. Empty string when absent. */
export function cgApiKey(): string {
  const key = (import.meta.env.VITE_COINGECKO_API_KEY as string | undefined) ?? "";
  return key.trim();
}

export function cgMode(): CgMode {
  return cgApiKey() ? "analyst" : "demo";
}

function cgHeaders(): HeadersInit {
  const key = cgApiKey();
  return key ? { "x-cg-api-key": key } : {};
}

/**
 * Batched market data for BTC + SOL. Throws on HTTP error or malformed
 * data — the caller falls back to Binance and says so.
 */
export async function fetchCgMarkets(): Promise<Record<Symbol, CgMarket>> {
  const ids = Object.values(CG_IDS).join(",");
  const url = `${CG_BASE}/coins/markets?vs_currency=usd&ids=${ids}&price_change_percentage=24h`;
  const res = await fetch(url, { headers: cgHeaders() });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const rows = (await res.json()) as unknown[];
  if (!Array.isArray(rows)) throw new Error("CoinGecko: unexpected response");
  const out = {} as Record<Symbol, CgMarket>;
  for (const row of rows) {
    const r = row as Record<string, unknown>;
    const id = String(r.id ?? "");
    const sym = (Object.keys(CG_IDS) as Symbol[]).find((s) => CG_IDS[s] === id);
    if (!sym) continue;
    const price = Number(r.current_price);
    if (!Number.isFinite(price) || price <= 0) throw new Error(`CoinGecko: no price for ${id}`);
    out[sym] = {
      symbol: sym,
      price,
      change24hPct: Number(r.price_change_percentage_24h ?? NaN),
      high24h: Number(r.high_24h ?? NaN),
      low24h: Number(r.low_24h ?? NaN),
      marketCapUsd: Number(r.market_cap ?? NaN),
      volume24hUsd: Number(r.total_volume ?? NaN),
      lastUpdated: String(r.last_updated ?? ""),
    };
  }
  if (!out.BTC && !out.SOL) throw new Error("CoinGecko: no market rows");
  return out;
}
