/**
 * SignalMarkets — the seed formula.
 *
 * The same formula seeds markets on-chain (scripts/signal.cjs) and is shown
 * live in the UI, so anyone can check that a market's opening price came
 * from the signal system and not from a guess.
 *
 * It reuses Harry's perp-signal rules (30m watcher, v2 + EMA50 filter):
 * a LONG fires when RSI was oversold (<=30) in the last 10 candles, EMA9
 * crossed above EMA21 in the last 3, EMA9 > EMA21, RSI is rising, and the
 * close is above EMA50 (mirror for SHORT). The seed score is a softer,
 * always-defined version of the same read:
 *
 *   trend      +1.0 if close > EMA50, else -1.0
 *   momentum   +0.5 if EMA9 > EMA21, else -0.5
 *   rsiPos     (RSI - 50) / 50 * 0.5            (-0.5 .. +0.5)
 *   rsiDir     +0.25 if RSI rising, else -0.25
 *   openSignal +1.0 open LONG / -1.0 open SHORT / 0 none (Node only:
 *              read from the watcher's state file at market creation;
 *              the browser panel shows 0 and says so)
 *   cvd        +0.5 perp CVD > 0 / -0.5 perp CVD < 0 / 0 unavailable
 *              (Node only: read from the CVD observer log at creation;
 *              the browser panel shows 0 and says so)
 *
 *   score = clamp(trend + momentum + rsiPos + rsiDir + openSignal + cvd, -2, +2)
 *   initialPriceBps = 5000 + round(score * 750)        (3500 .. 6500)
 *
 * If live candles are unavailable the market is seeded at 5000 (50%) and
 * the UI says so — a signal is never faked.
 */

export interface Candle {
  ts: number; // unix ms
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface SignalDetail {
  symbol: string;
  price: number;
  rsi: number | null;
  rsiRising: boolean;
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  aboveEma50: boolean;
  ema9Above21: boolean;
  wasOversold: boolean;
  wasOverbought: boolean;
  crossUp: boolean;
  crossDown: boolean;
  /** The watcher's own verdict, when its inputs all fire. */
  signal: "LONG" | "SHORT" | null;
  /** Open-signal term used at seeding (Node) or 0 in the browser. */
  openSignal: number;
  /** CVD flow term used at seeding (Node) or 0 in the browser. */
  cvd: number;
  score: number;
  seedBps: number;
  note: string;
}

export function ema(values: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI(14). */
export function rsi(values: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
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

export function computeSignal(symbol: string, candles: Candle[], openSignal: number, cvd = 0): SignalDetail | null {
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
    if (e9[k - 1] !== null && e21[k - 1] !== null && e9[k] !== null && e21[k] !== null) {
      if (e9[k - 1]! <= e21[k - 1]! && e9[k]! > e21[k]!) crossUp = true;
      if (e9[k - 1]! >= e21[k - 1]! && e9[k]! < e21[k]!) crossDown = true;
    }
  }

  const rsiRising = rsiNow > rsiPrev;
  const aboveEma50 = closes[n] > e50[n]!;
  const ema9Above21 = e9[n]! > e21[n]!;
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
    ema9: e9[n],
    ema21: e21[n],
    ema50: e50[n],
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
