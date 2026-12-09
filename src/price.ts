/**
 * SignalMarkets Paper Terminal — public price feeds (no keys).
 *
 * LONG TAIL (Dec 9, 2026): CoinGecko is now the CORE price feed — see
 * src/coingecko.ts. The terminal's live price comes from CoinGecko's
 * /coins/markets (Analyst key when VITE_COINGECKO_API_KEY is set, public
 * demo otherwise); this module's Binance spot feed is the FALLBACK
 * price source, and Binance 30m klines still supply the signal candles
 * (CoinGecko free market_chart is hourly/daily, not 30m).
 *
 * Browser feed is Binance SPOT (data-api.binance.vision): its public
 * endpoints send `Access-Control-Allow-Origin: *`, so a static frontend
 * can call them directly. Verified live Dec 6, 2026.
 *
 * OKX is NOT usable from a browser: its public REST returns no
 * `Access-Control-Allow-Origin` header (verified Dec 6), so a cross-origin
 * fetch is blocked by the browser. The original prediction-market UI used
 * OKX from the browser and would have failed silently for visitors — the
 * terminal switches feeds instead of keeping a broken one. The sim still
 * runs on OKX perp candles server-side (same rules, perp feed); the
 * terminal runs the same rules on Binance spot candles and says so.
 * Funding rates come from OKX best-effort: the fetch is attempted, but it
 * is expected to fail in a browser (same CORS wall), in which case trades
 * close with funding_unknown=true and funding=0 — the sim's own rule.
 */
import type { Candle } from "./signal";

export type Symbol = "BTC" | "SOL";

const BINANCE_SYMBOL: Record<Symbol, string> = { BTC: "BTCUSDT", SOL: "SOLUSDT" };
const CG_ID: Record<Symbol, string> = { BTC: "bitcoin", SOL: "solana" };
const OKX_INST: Record<Symbol, string> = { BTC: "BTC-USDT-SWAP", SOL: "SOL-USDT-SWAP" };

const BINANCE = "https://data-api.binance.vision";

/**
 * 30m klines, oldest first, CONFIRMED candles only: the last (forming)
 * candle is dropped, mirroring the sim's confirmed-candle-only rule.
 */
export async function fetchBinanceCandles(symbol: Symbol, limit = 120): Promise<Candle[]> {
  const url = `${BINANCE}/api/v3/klines?symbol=${BINANCE_SYMBOL[symbol]}&interval=30m&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance ${res.status}`);
  const rows = (await res.json()) as unknown[][];
  if (!Array.isArray(rows) || rows.length < 60) throw new Error("Binance: too few candles");
  // [openTime, open, high, low, close, volume, closeTime, ...]
  const all: Candle[] = rows.map((r) => ({
    ts: Number(r[0]),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
  }));
  return all.slice(0, -1); // drop the forming candle
}

export async function fetchBinancePrice(symbol: Symbol): Promise<number> {
  const url = `${BINANCE}/api/v3/ticker/price?symbol=${BINANCE_SYMBOL[symbol]}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance ${res.status}`);
  const price = Number((await res.json() as { price?: string }).price);
  if (!Number.isFinite(price) || price <= 0) throw new Error("Binance ticker: no price");
  return price;
}

export async function fetchCgPrice(symbol: Symbol): Promise<number> {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${CG_ID[symbol]}&vs_currencies=usd`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const price = Number((await res.json() as Record<string, { usd?: number }>)[CG_ID[symbol]]?.usd);
  if (!Number.isFinite(price) || price <= 0) throw new Error("CoinGecko: no price");
  return price;
}

/** Live price with fallback; returns the price and which source served it. */
export async function fetchPrice(symbol: Symbol): Promise<{ price: number; source: "Binance" | "CoinGecko" }> {
  try {
    return { price: await fetchBinancePrice(symbol), source: "Binance" };
  } catch {
    return { price: await fetchCgPrice(symbol), source: "CoinGecko" };
  }
}

/**
 * Legacy — kept only so the parked on-chain UI (src/AppOnChain.parked.tsx)
 * still type-checks. DO NOT use in the terminal: OKX returns no CORS
 * headers, so this fails in any visitor's browser.
 */
export async function fetchOkxCandles(symbol: Symbol, limit = 120): Promise<Candle[]> {
  const OKX_INST_LEGACY: Record<Symbol, string> = { BTC: "BTC-USDT-SWAP", SOL: "SOL-USDT-SWAP" };
  const url = `https://www.okx.com/api/v5/market/candles?instId=${OKX_INST_LEGACY[symbol]}&bar=30m&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OKX ${res.status}`);
  const body = await res.json();
  if (body.code !== "0" || !Array.isArray(body.data)) throw new Error(`OKX code ${body.code}`);
  const rows = (body.data as string[][]).reverse();
  return rows.map((r) => ({
    ts: Number(r[0]),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
  }));
}

/**
 * Current-period OKX funding rate (best effort). Returns null when the
 * fetch fails — in a browser that is the expected outcome (no CORS
 * headers from OKX). The caller must treat null as funding_unknown, never
 * as a zero rate.
 */
export async function fetchFundingRate(symbol: Symbol): Promise<{ rate: number; nextSettlementMs: number } | null> {
  try {
    const url = `https://www.okx.com/api/v5/public/funding-rate?instId=${OKX_INST[symbol]}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const body = (await res.json()) as { code?: string; data?: { fundingRate?: string; fundingTime?: string }[] };
    if (body.code !== "0" || !body.data?.[0]) return null;
    const rate = Number(body.data[0].fundingRate);
    const nextSettlementMs = Number(body.data[0].fundingTime);
    if (!Number.isFinite(rate) || !Number.isFinite(nextSettlementMs)) return null;
    return { rate, nextSettlementMs };
  } catch {
    return null;
  }
}
