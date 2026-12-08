/**
 * SignalMarkets — Node mirror of src/signal.ts, with live inputs.
 *
 * Seed formula (identical to the frontend, documented in README):
 *   trend +1/-1 (close vs EMA50) · momentum +0.5/-0.5 (EMA9 vs EMA21)
 *   rsiPos (RSI-50)/50*0.5 · rsiDir +0.25/-0.25 (RSI rising/falling)
 *   openSignal +1/-1/0 (watcher state file) · cvd +0.5/-0.5/0 (CVD log)
 *   score = clamp(sum, -2, +2); initialPriceBps = 5000 + round(score*750)
 * If live candles are unavailable the result is { live: false, seedBps: 5000 }
 * and the caller must say so — a signal is never faked.
 */
const fs = require("fs");

const OKX_INST = { BTC: "BTC-USDT-SWAP", SOL: "SOL-USDT-SWAP" };
const WATCHER_STATE =
  "/home/hatch/workspace/goals/btcusdt-perpetual-trading-signals/hidden_files/watch_30m_state.json";
const CVD_LOG =
  "/home/hatch/workspace/goals/btcusdt-perpetual-trading-signals/hidden_files/cvd_log.jsonl";

async function fetchOkxCandles(symbol, limit = 120) {
  const url = `https://www.okx.com/api/v5/market/candles?instId=${OKX_INST[symbol]}&bar=30m&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OKX ${res.status}`);
  const body = await res.json();
  if (body.code !== "0" || !Array.isArray(body.data)) throw new Error(`OKX code ${body.code}`);
  return body.data
    .reverse()
    .map((r) => ({ ts: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]) }));
}

async function fetchOkxPrice(symbol) {
  const url = `https://www.okx.com/api/v5/market/ticker?instId=${OKX_INST[symbol]}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OKX ${res.status}`);
  const body = await res.json();
  const last = Number(body?.data?.[0]?.last);
  if (!Number.isFinite(last) || last <= 0) throw new Error("OKX ticker: no last price");
  return last;
}

/** Settlement price: close of the 1m candle that contains `endTs`. */
async function fetchSettlementPrice(symbol, endTs) {
  const url = `https://www.okx.com/api/v5/market/candles?instId=${OKX_INST[symbol]}&bar=1m&before=${(endTs + 60) * 1000}&limit=5`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OKX ${res.status}`);
  const body = await res.json();
  if (body.code !== "0" || !Array.isArray(body.data)) throw new Error(`OKX code ${body.code}`);
  const rows = body.data.map((r) => ({ ts: Number(r[0]), close: Number(r[4]) })).sort((a, b) => a.ts - b.ts);
  const candle = [...rows].reverse().find((c) => c.ts / 1000 <= endTs);
  if (!candle) throw new Error(`no 1m candle at/before endTs ${endTs}`);
  return { price: candle.close, candleTs: candle.ts / 1000, source: "OKX 1m close" };
}

function ema(values, period) {
  const k = 2 / (period + 1);
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeSignal(symbol, candles, openSignal, cvd) {
  const closes = candles.map((c) => c.close);
  const n = closes.length - 1;
  if (n < 50) return null;
  const r = rsi(closes);
  const e9 = ema(closes, 9);
  const e21 = ema(closes, 21);
  const e50 = ema(closes, 50);
  const rsiNow = r[n];
  const rsiPrev = r[n - 1];
  if (rsiNow === null || rsiPrev === null || e9[n] === null || e21[n] === null || e50[n] === null) return null;
  const last10 = r.slice(Math.max(0, n - 9), n + 1);
  const wasOversold = last10.some((v) => v !== null && v <= 30);
  const wasOverbought = last10.some((v) => v !== null && v >= 70);
  let crossUp = false;
  let crossDown = false;
  for (let k = Math.max(1, n - 2); k <= n; k++) {
    if (e9[k - 1] <= e21[k - 1] && e9[k] > e21[k]) crossUp = true;
    if (e9[k - 1] >= e21[k - 1] && e9[k] < e21[k]) crossDown = true;
  }
  const rsiRising = rsiNow > rsiPrev;
  const aboveEma50 = closes[n] > e50[n];
  const ema9Above21 = e9[n] > e21[n];
  const isLong = wasOversold && crossUp && ema9Above21 && rsiRising && aboveEma50;
  const isShort = wasOverbought && crossDown && !ema9Above21 && !rsiRising && !aboveEma50;
  const trend = aboveEma50 ? 1 : -1;
  const momentum = ema9Above21 ? 0.5 : -0.5;
  const rsiPos = ((rsiNow - 50) / 50) * 0.5;
  const rsiDir = rsiRising ? 0.25 : -0.25;
  const score = Math.max(-2, Math.min(2, trend + momentum + rsiPos + rsiDir + openSignal + cvd));
  const seedBps = 5000 + Math.round(score * 750);
  const note = [
    aboveEma50 ? "above EMA50" : "below EMA50",
    ema9Above21 ? "EMA9>EMA21" : "EMA9<EMA21",
    `RSI ${rsiNow.toFixed(0)} ${rsiRising ? "rising" : "falling"}`,
    openSignal > 0 ? "open LONG" : openSignal < 0 ? "open SHORT" : "no open signal",
    cvd > 0 ? "CVD flow up" : cvd < 0 ? "CVD flow down" : "no CVD read",
  ].join(", ");
  return {
    symbol,
    price: closes[n],
    rsi: Math.round(rsiNow * 10) / 10,
    rsiRising,
    aboveEma50,
    ema9Above21,
    wasOversold,
    wasOverbought,
    crossUp,
    crossDown,
    signal: isLong ? "LONG" : isShort ? "SHORT" : null,
    openSignal,
    cvd,
    score: Math.round(score * 100) / 100,
    seedBps,
    note,
  };
}

function readWatcherOpenSignal(symbol) {
  try {
    const state = JSON.parse(fs.readFileSync(WATCHER_STATE, "utf8"));
    const op = state[`${symbol}-USDT-SWAP`]?.open_signal;
    if (!op) return 0;
    return op.side === "LONG" ? 1 : op.side === "SHORT" ? -1 : 0;
  } catch {
    return 0;
  }
}

function readCvd(symbol) {
  try {
    const lines = fs.readFileSync(CVD_LOG, "utf8").trim().split("\n").slice(-300);
    for (let i = lines.length - 1; i >= 0; i--) {
      const e = JSON.parse(lines[i]);
      if (e.type !== "CVD_SNAPSHOT" || e.symbol !== symbol) continue;
      const ageMin = (Date.now() - new Date(e.time.replace(" UTC", "Z")).getTime()) / 60000;
      if (ageMin > 180) return { cvd: 0, ageMin: Math.round(ageMin), stale: true };
      const v = Number(e.perp_cvd_3x30m_usdt);
      if (!Number.isFinite(v) || v === 0) return { cvd: 0, ageMin: Math.round(ageMin), stale: false };
      return { cvd: v > 0 ? 0.5 : -0.5, ageMin: Math.round(ageMin), stale: false };
    }
    return { cvd: 0, ageMin: null, stale: false };
  } catch {
    return { cvd: 0, ageMin: null, stale: false };
  }
}

async function getSignal(symbol) {
  let candles;
  try {
    candles = await fetchOkxCandles(symbol);
  } catch (e) {
    return { symbol, live: false, seedBps: 5000, score: 0, note: `no live candles (${e.message}) — seeded 50%` };
  }
  const openSignal = readWatcherOpenSignal(symbol);
  const cvdInfo = readCvd(symbol);
  const detail = computeSignal(symbol, candles, openSignal, cvdInfo.cvd);
  if (!detail) return { symbol, live: false, seedBps: 5000, score: 0, note: "not enough candles — seeded 50%" };
  return { ...detail, live: true, cvdAgeMin: cvdInfo.ageMin };
}

if (require.main === module) {
  (async () => {
    for (const sym of process.argv[2] ? [process.argv[2]] : ["BTC", "SOL"]) {
      console.log(JSON.stringify(await getSignal(sym), null, 2));
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { getSignal, computeSignal, fetchOkxCandles, fetchOkxPrice, fetchSettlementPrice };
