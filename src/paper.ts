/**
 * SignalMarkets Paper Terminal — paper-trading engine.
 *
 * A TypeScript port of the BTC paper simulator (~/workspace/btc-signal/
 * sim_30m.py + watch_30m.py, v2 rules + EMA50 filter). Same system with a
 * UI, not a new strategy. Virtual money only — no orders, no keys, no chain.
 *
 * Rules (mirrored from the sim, see PIVOT-NOTE.md for deltas):
 * - Signal (30m confirmed candles): LONG when RSI was oversold (<=30) in
 *   the last 10 candles, EMA9 crossed above EMA21 in the last 3, EMA9 >
 *   EMA21, RSI rising, close above EMA50 (mirror for SHORT), plus a 0.15%
 *   volatility floor. SL = 5-candle swing, risk >= 0.05% of entry.
 * - Exits: TP1/TP2/TP3 at 1R/2R/3R, one third each; trailing stop to
 *   breakeven after the TP1 candle; 48-candle timeout.
 * - Size: risk 1% of current equity per trade. Fees: OKX regular taker
 *   0.05% on entry notional + each exit fill. Funding: 8h settlements
 *   (00:00/08:00/16:00 UTC) at the live OKX rate when fetchable — if the
 *   rate is unavailable in the browser, funding_unknown=true, funding=0
 *   (the sim's own fail-open rule; never block a close).
 * - Cool-off: no new opens for 24h after 3 straight closed losses (open
 *   positions keep running; a further loss refreshes the window).
 * - Daily loss cap: $30/UTC day counting the full committed risk of every
 *   entry opened that day. Fresh-price gate: the fill is the latest
 *   confirmed 30m close; block if TP1 is now worth < 0.8R, invalidate if
 *   the fresh price crossed the SL.
 * - TP legs are credited price-based: (TP - fill entry) x size/3, because
 *   TP levels are plan-anchored while the fill can move (sim fix Dec 5).
 */
import { ema, rsi, type Candle } from "./signal";

export const START_EQUITY = 1000;
export const RISK_PCT = 0.01;
export const MAX_HOLD_CANDLES = 48;
export const TAKER_FEE = 0.0005; // OKX regular-tier taker, perpetuals
export const DAILY_CAP_USD = 30;
export const COOLOFF_LOSSES = 3;
export const COOLOFF_HOURS = 24;
export const STORAGE_KEY = "signalmarkets-paper-v1";

export type Side = "LONG" | "SHORT";
export type Symbol = "BTC" | "SOL";
export type Outcome = "SL" | "TP3" | "TIMEOUT" | "MANUAL";

export interface TradePlan {
  symbol: Symbol;
  side: Side;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  risk: number;
  riskPct: number;
  signalTs: number; // ms, the signal candle's open time
  signalTime: string;
  rsi: number;
  ema9: number;
  ema21: number;
  ema50: number;
  volPct: number;
  manual: boolean;
}

export interface FundingEvent {
  fundingTime: string;
  rate: number;
  positionValueUsd: number;
  fundingUsd: number;
}

export interface PaperPosition {
  symbol: Symbol;
  side: Side;
  signalTs: number;
  signalTime: string;
  entry: number; // fill entry (fresh close)
  planEntry: number; // signalled entry
  freshMovePct: number | null;
  rrTp1AtEntry: number | null;
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskPct: number;
  riskUsd: number;
  notionalUsd: number;
  sizeUnits: number;
  hitTp1: boolean;
  hitTp2: boolean;
  hitTp3: boolean;
  tp1Ts: number | null;
  tp2Ts: number | null;
  tp3Ts: number | null;
  feeEntryUsd: number;
  feeExitUsd: number;
  fundingUsd: number;
  fundingEvents: FundingEvent[];
  fundingUnknown: boolean;
  realizedUsd: number;
  trailingActive: boolean;
  effectiveSl: number;
  openedAt: string;
  manual: boolean;
  unrealizedUsd: number;
  lastClose: number | null;
  holdCandles: number;
}

export interface ClosedTrade extends PaperPosition {
  outcome: Outcome;
  exitPrice: number;
  exitTime: string;
  rAll: number;
  rThirds: number;
  pnlUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  equityAfter: number;
}

export interface EquityPoint {
  t: string;
  equity: number;
}

export interface PaperState {
  equity: number;
  peakEquity: number;
  openPositions: Record<string, PaperPosition>;
  closedTrades: ClosedTrade[];
  lossStreak: number;
  cooloffUntil: string | null; // "YYYY-MM-DD HH:MM UTC"
  dailyRisk: Record<string, number>;
  equityCurve: EquityPoint[];
}

/** Price-aware rounding, same as the sim's px(). */
export function px(x: number): number {
  if (x >= 1000) return Math.round(x * 10) / 10;
  if (x >= 100) return Math.round(x * 100) / 100;
  if (x >= 10) return Math.round(x * 100) / 100;
  if (x >= 1) return Math.round(x * 1000) / 1000;
  return Math.round(x * 10000) / 10000;
}

export function fmtUtc(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

export function parseUtc(s: string | null): number | null {
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) UTC$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

export function utcDateStr(ms: number): string {
  return fmtUtc(ms).slice(0, 10);
}

export function freshState(): PaperState {
  return {
    equity: START_EQUITY,
    peakEquity: START_EQUITY,
    openPositions: {},
    closedTrades: [],
    lossStreak: 0,
    cooloffUntil: null,
    dailyRisk: {},
    equityCurve: [{ t: fmtUtc(Date.now()), equity: START_EQUITY }],
  };
}

export function loadState(): PaperState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshState();
    const parsed = JSON.parse(raw) as PaperState;
    if (typeof parsed.equity !== "number" || !parsed.openPositions || !Array.isArray(parsed.closedTrades)) {
      return freshState();
    }
    // Corrupted/outdated localStorage must not crash the engine: drop any
    // open position that is not a well-formed record.
    if (Array.isArray(parsed.openPositions)) return freshState();
    for (const [sym, pos] of Object.entries(parsed.openPositions)) {
      const p = pos as PaperPosition;
      if (
        !p ||
        typeof p.entry !== "number" ||
        typeof p.sl !== "number" ||
        typeof p.sizeUnits !== "number" ||
        typeof p.signalTs !== "number" ||
        (p.side !== "LONG" && p.side !== "SHORT")
      ) {
        delete parsed.openPositions[sym];
      }
    }
    return { ...freshState(), ...parsed };
  } catch {
    return freshState();
  }
}

export function saveState(state: PaperState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode / full storage: the session still works in memory.
  }
}

function feeForFill(sizeUnits: number, thirds: number, price: number): number {
  return Math.round(sizeUnits * (thirds / 3) * price * TAKER_FEE * 10000) / 10000;
}

/** SL/TP construction shared by signal and manual plans (watch_30m.py). */
function buildLevels(side: Side, entry: number, candles: Candle[]): { sl: number; tp1: number; tp2: number; tp3: number; risk: number } | null {
  const n = candles.length - 1;
  if (n < 4) return null;
  let sl: number;
  let risk: number;
  if (side === "LONG") {
    sl = Math.min(...candles.slice(n - 4, n + 1).map((c) => c.low));
    risk = entry - sl;
  } else {
    sl = Math.max(...candles.slice(n - 4, n + 1).map((c) => c.high));
    risk = sl - entry;
  }
  if (!(risk > 0) || (risk / entry) * 100 < 0.05) return null;
  const tp1 = side === "LONG" ? entry + risk : entry - risk;
  const tp2 = side === "LONG" ? entry + 2 * risk : entry - 2 * risk;
  const tp3 = side === "LONG" ? entry + 3 * risk : entry - 3 * risk;
  return { sl: px(sl), tp1: px(tp1), tp2: px(tp2), tp3: px(tp3), risk: px(risk) };
}

export type PlanResult = { plan: TradePlan } | { reason: string };

/** Full v2 signal plan from confirmed 30m candles, or the reason for NO_TRADE. */
export function buildSignalPlan(symbol: Symbol, candles: Candle[]): PlanResult {
  const closes = candles.map((c) => c.close);
  const n = closes.length - 1;
  if (n < 50) return { reason: "need 50+ candles for EMA50" };
  if (!(closes[n] > 0)) return { reason: "bad candle data (non-positive close)" };
  const r = rsi(closes);
  const e9 = ema(closes, 9);
  const e21 = ema(closes, 21);
  const e50 = ema(closes, 50);
  const rsiNow = r[n];
  const rsiPrev = r[n - 1];
  if (rsiNow === null || rsiPrev === null || e9[n] === null || e21[n] === null || e50[n] === null) {
    return { reason: "indicators not ready on this window" };
  }
  // Volatility floor: mean 10-candle range / close >= 0.15%.
  const ranges = candles.slice(n - 9, n + 1).map((c) => c.high - c.low);
  const volPct = (ranges.reduce((a, b) => a + b, 0) / ranges.length / closes[n]) * 100;

  let crossUp = false;
  let crossDown = false;
  for (let k = Math.max(1, n - 2); k <= n; k++) {
    if (e9[k - 1] !== null && e21[k - 1] !== null && e9[k] !== null && e21[k] !== null) {
      if (e9[k - 1]! <= e21[k - 1]! && e9[k]! > e21[k]!) crossUp = true;
      if (e9[k - 1]! >= e21[k - 1]! && e9[k]! < e21[k]!) crossDown = true;
    }
  }
  const last10 = r.slice(Math.max(0, n - 9), n + 1);
  const wasOversold = last10.some((v) => v !== null && v <= 30);
  const wasOverbought = last10.some((v) => v !== null && v >= 70);
  const rsiRising = rsiNow > rsiPrev;

  const isLong = wasOversold && crossUp && e9[n]! > e21[n]! && rsiRising && closes[n] > e50[n]!;
  const isShort = wasOverbought && crossDown && e9[n]! < e21[n]! && !rsiRising && closes[n] < e50[n]!;
  if (volPct < 0.15) return { reason: `low volatility filter (${volPct.toFixed(2)}% < 0.15%)` };
  if (!isLong && !isShort) {
    const blocked =
      (wasOversold && crossUp && e9[n]! > e21[n]! && rsiRising && closes[n] <= e50[n]!) ||
      (wasOverbought && crossDown && e9[n]! < e21[n]! && !rsiRising && closes[n] >= e50[n]!);
    return { reason: blocked ? "setup fired but EMA50 filter blocks it" : "v2 conditions not all met" };
  }
  const side: Side = isLong ? "LONG" : "SHORT";
  const entry = closes[n];
  const levels = buildLevels(side, entry, candles);
  if (!levels) return { reason: "SL too tight (<0.05% risk)" };
  return {
    plan: {
      symbol,
      side,
      entry: px(entry),
      ...levels,
      riskPct: Math.round(((levels.risk / entry) * 100) * 1000) / 1000,
      signalTs: candles[n].ts,
      signalTime: fmtUtc(candles[n].ts),
      rsi: Math.round(rsiNow * 10) / 10,
      ema9: px(e9[n]!),
      ema21: px(e21[n]!),
      ema50: px(e50[n]!),
      volPct: Math.round(volPct * 1000) / 1000,
      manual: false,
    },
  };
}

/** Practice plan: same SL/TP construction, no setup conditions. Labelled manual. */
export function buildManualPlan(symbol: Symbol, side: Side, candles: Candle[]): PlanResult {
  const n = candles.length - 1;
  if (n < 4) return { reason: "need 5+ candles" };
  const entry = candles[n].close;
  const levels = buildLevels(side, entry, candles);
  if (!levels) return { reason: "SL too tight (<0.05% risk)" };
  return {
    plan: {
      symbol,
      side,
      entry: px(entry),
      ...levels,
      riskPct: Math.round(((levels.risk / entry) * 100) * 1000) / 1000,
      signalTs: candles[n].ts,
      signalTime: fmtUtc(candles[n].ts),
      rsi: 0,
      ema9: 0,
      ema21: 0,
      ema50: 0,
      volPct: 0,
      manual: true,
    },
  };
}

export type OpenResult = { position: PaperPosition } | { error: string };

/**
 * Open a paper position at the fresh fill price (latest confirmed close).
 * Applies the cool-off, daily-cap and fresh-price gates, then sizes at 1%
 * of equity at risk. Mutates `state` (dailyRisk ledger) on success.
 */
export function openPosition(state: PaperState, plan: TradePlan, fillPrice: number, nowMs: number): OpenResult {
  const cooloffMs = parseUtc(state.cooloffUntil);
  if (cooloffMs !== null && nowMs < cooloffMs) {
    return { error: `Cool-off until ${state.cooloffUntil} (loss streak ${state.lossStreak}) — no new opens` };
  }
  if (state.openPositions[plan.symbol]) {
    return { error: `A ${plan.symbol} position is already open` };
  }
  // Fresh-price gate (risk_gate.py): fill is the fresh close; TP1 must
  // still be worth >= 0.8R at the fill, and the fill must not cross the SL.
  const riskAtFill = plan.side === "LONG" ? fillPrice - plan.sl : plan.sl - fillPrice;
  if (riskAtFill <= 0) return { error: "Fresh price crossed the SL — setup invalidated" };
  const tp1Dist = plan.side === "LONG" ? plan.tp1 - fillPrice : fillPrice - plan.tp1;
  const rrTp1 = tp1Dist / riskAtFill;
  if (rrTp1 < 0.8) return { error: `TP1 now worth ${rrTp1.toFixed(2)}R at the fresh price (< 0.8R) — blocked` };
  const riskUsd = Math.round(state.equity * RISK_PCT * 100) / 100;
  const today = utcDateStr(nowMs);
  const usedToday = state.dailyRisk[today] ?? 0;
  if (usedToday + riskUsd > DAILY_CAP_USD) {
    return { error: `Daily loss cap: $${usedToday.toFixed(2)} of $${DAILY_CAP_USD} already committed today` };
  }
  const riskFrac = riskAtFill / fillPrice;
  const notional = riskUsd / riskFrac;
  const sizeUnits = notional / fillPrice;
  const position: PaperPosition = {
    symbol: plan.symbol,
    side: plan.side,
    signalTs: plan.signalTs,
    signalTime: plan.signalTime,
    entry: px(fillPrice),
    planEntry: plan.entry,
    freshMovePct: Math.round(((fillPrice - plan.entry) / plan.entry) * 10000) / 100,
    rrTp1AtEntry: Math.round(rrTp1 * 100) / 100,
    sl: plan.sl,
    tp1: plan.tp1,
    tp2: plan.tp2,
    tp3: plan.tp3,
    riskPct: Math.round(riskFrac * 100 * 1000) / 1000,
    riskUsd,
    notionalUsd: Math.round(notional * 100) / 100,
    sizeUnits: Math.round(sizeUnits * 1e6) / 1e6,
    hitTp1: false,
    hitTp2: false,
    hitTp3: false,
    tp1Ts: null,
    tp2Ts: null,
    tp3Ts: null,
    feeEntryUsd: Math.round(notional * TAKER_FEE * 10000) / 10000,
    feeExitUsd: 0,
    fundingUsd: 0,
    fundingEvents: [],
    fundingUnknown: false,
    realizedUsd: 0,
    trailingActive: false,
    effectiveSl: plan.sl,
    openedAt: fmtUtc(nowMs),
    manual: plan.manual,
    unrealizedUsd: 0,
    lastClose: null,
    holdCandles: 0,
  };
  state.dailyRisk[today] = Math.round((usedToday + riskUsd) * 100) / 100;
  state.openPositions[plan.symbol] = position;
  return { position };
}

/** Funding settlements (00:00/08:00/16:00 UTC) inside (fromTs, toTs]. */
function settlementTimes(fromTs: number, toTs: number): number[] {
  const out: number[] = [];
  const dayStart = Date.UTC(
    new Date(fromTs).getUTCFullYear(),
    new Date(fromTs).getUTCMonth(),
    new Date(fromTs).getUTCDate(),
  );
  for (let t = dayStart; t <= toTs + 24 * 3600 * 1000; t += 8 * 3600 * 1000) {
    if (t > fromTs && t <= toTs) out.push(t);
  }
  return out;
}

/**
 * Signed funding P&L for settlements in (signalTs, endTs]. Mark price is
 * the last candle close at/before each settlement; remaining size shrinks
 * as TP thirds exit. `rate` is the current-period OKX rate (a proxy for
 * past settlements — the sim uses realised history; the browser cannot
 * fetch it). Returns funding=0 + unknown=true when rate is null.
 */
export function fundingForWindow(
  pos: PaperPosition,
  rate: number | null,
  endTs: number,
  candles: Candle[],
): { fundingUsd: number; events: FundingEvent[]; unknown: boolean } {
  if (rate === null) return { fundingUsd: 0, events: [], unknown: true };
  const closes = candles.map((c) => c.close);
  const times = candles.map((c) => c.ts);
  let total = 0;
  const events: FundingEvent[] = [];
  for (const ft of settlementTimes(pos.signalTs, endTs)) {
    let price: number | null = null;
    for (let i = 0; i < times.length; i++) {
      if (times[i] <= ft) price = closes[i];
      else break;
    }
    if (price === null) continue;
    const tpTs = [pos.tp1Ts, pos.tp2Ts, pos.tp3Ts];
    const nHit = tpTs.filter((v) => v !== null && v <= ft).length;
    const remaining = (pos.sizeUnits * (3 - nHit)) / 3;
    const value = remaining * price;
    const pay = pos.side === "LONG" ? -rate * value : rate * value;
    const rounded = Math.round(pay * 10000) / 10000;
    total += rounded;
    events.push({
      fundingTime: fmtUtc(ft),
      rate,
      positionValueUsd: Math.round(value * 100) / 100,
      fundingUsd: rounded,
    });
  }
  return { fundingUsd: Math.round(total * 10000) / 10000, events, unknown: false };
}

export interface ScanDetail {
  hitTp1: boolean;
  hitTp2: boolean;
  hitTp3: boolean;
  tp1Ts: number | null;
  tp2Ts: number | null;
  tp3Ts: number | null;
  trailingActive: boolean;
  effectiveSl: number;
  realizedUsd: number;
  feeExitUsd: number;
  fundingUsd: number;
  fundingEvents: FundingEvent[];
  fundingUnknown: boolean;
  holdCandles: number;
  lastClose: number;
  unrealizedUsd: number;
}

export interface OpenScan {
  status: "OPEN";
  detail: ScanDetail;
}

export interface ClosedScan {
  status: "CLOSED";
  outcome: Outcome;
  exitPrice: number;
  exitTime: string;
  rAll: number;
  rThirds: number;
  detail: ScanDetail;
}

export type ScanResult = OpenScan | ClosedScan;

/**
 * Walk candles after the signal candle and apply the exit rules
 * (sim_30m.py scan_exits, including the trailing-only-after-TP1-candle
 * fix). Pure: reads the position, returns the new scan state.
 */
export function scanPosition(pos: PaperPosition, candles: Candle[], fundingRate: number | null): ScanResult {
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const closes = candles.map((c) => c.close);
  const times = candles.map((c) => c.ts);
  let sigIdx = -1;
  for (let i = 0; i < times.length; i++) {
    if (times[i] === pos.signalTs) {
      sigIdx = i;
      break;
    }
  }
  const lastTs = times[times.length - 1];
  const baseDetail = (over: Partial<ScanDetail>): ScanDetail => ({
    hitTp1: pos.hitTp1,
    hitTp2: pos.hitTp2,
    hitTp3: pos.hitTp3,
    tp1Ts: pos.tp1Ts,
    tp2Ts: pos.tp2Ts,
    tp3Ts: pos.tp3Ts,
    trailingActive: pos.trailingActive,
    effectiveSl: pos.effectiveSl,
    realizedUsd: pos.realizedUsd,
    feeExitUsd: pos.feeExitUsd,
    fundingUsd: pos.fundingUsd,
    fundingEvents: pos.fundingEvents,
    fundingUnknown: pos.fundingUnknown,
    holdCandles: times.length - 1 - Math.max(sigIdx, 0),
    lastClose: closes[closes.length - 1],
    unrealizedUsd: 0,
    ...over,
  });
  if (sigIdx === -1) {
    // Signal candle aged out of the fetched window: keep the position
    // open, do not invent an exit.
    const funding = fundingForWindow(pos, fundingRate, lastTs, candles);
    return {
      status: "OPEN",
      detail: baseDetail({ fundingUsd: funding.fundingUsd, fundingEvents: funding.events, fundingUnknown: funding.unknown }),
    };
  }
  let hit1 = pos.hitTp1;
  let hit2 = pos.hitTp2;
  let hit3 = pos.hitTp3;
  const tpTs: (number | null)[] = [pos.tp1Ts, pos.tp2Ts, pos.tp3Ts];
  let trailed = false;
  let curSl = pos.sl;
  if (pos.trailingActive && hit1 && tpTs[0] === null) {
    trailed = true;
    curSl = pos.entry;
  }
  let realized = pos.realizedUsd;
  let feeExit = pos.feeExitUsd;
  const size = pos.sizeUnits;

  const finishFunding = (endTs: number): { fundingUsd: number; events: FundingEvent[]; unknown: boolean } => {
    const fwd: PaperPosition = {
      ...pos,
      hitTp1: hit1,
      hitTp2: hit2,
      hitTp3: hit3,
      tp1Ts: tpTs[0],
      tp2Ts: tpTs[1],
      tp3Ts: tpTs[2],
    };
    return fundingForWindow(fwd, fundingRate, endTs, candles);
  };

  for (let j = sigIdx + 1; j < candles.length; j++) {
    const h = highs[j];
    const l = lows[j];
    // Trailing activates only for candles AFTER the TP1 candle.
    if (hit1 && tpTs[0] !== null && times[j] > tpTs[0] && !trailed) {
      trailed = true;
      curSl = pos.entry;
    }
    const tpHit = (lvl: 1 | 2 | 3, price: number) => {
      if (lvl === 1) {
        hit1 = true;
        tpTs[0] = times[j];
      }
      if (lvl === 2) {
        hit2 = true;
        tpTs[1] = times[j];
      }
      if (lvl === 3) {
        hit3 = true;
        tpTs[2] = times[j];
      }
      // Price-based TP credit: (TP - fill entry) x size/3, signed by side.
      const leg = pos.side === "LONG" ? price - pos.entry : pos.entry - price;
      realized = Math.round((realized + (leg * size) / 3) * 100) / 100;
      feeExit = Math.round((feeExit + feeForFill(size, 1, price)) * 10000) / 10000;
    };
    const slExit = (): ClosedScan => {
      const nh = [hit1, hit2, hit3].filter(Boolean).length;
      let rAll: number;
      let rThirds: number;
      if (trailed && nh > 0) {
        rThirds = Math.round(([1, 2, 3].slice(0, nh).reduce((a, b) => a + b, 0) / 3) * 100) / 100;
        rAll = 0;
      } else {
        rThirds =
          Math.round((([1, 2, 3].slice(0, nh).reduce((a, b) => a + b, 0) + (3 - nh) * -1) / 3) * 100) / 100;
        rAll = -1;
        realized = Math.round((realized + (pos.riskUsd / 3) * (3 - nh) * -1) * 100) / 100;
      }
      // Remaining thirds exit at the stop: their exit fee applies (3-nh > 0
      // here — nh=3 would already have returned TP3).
      feeExit = Math.round((feeExit + feeForFill(size, 3 - nh, curSl)) * 10000) / 10000;
      const funding = finishFunding(times[j]);
      return {
        status: "CLOSED",
        outcome: "SL",
        exitPrice: curSl,
        exitTime: fmtUtc(times[j]),
        rAll,
        rThirds,
        detail: baseDetail({
          hitTp1: hit1,
          hitTp2: hit2,
          hitTp3: hit3,
          tp1Ts: tpTs[0],
          tp2Ts: tpTs[1],
          tp3Ts: tpTs[2],
          trailingActive: trailed,
          effectiveSl: curSl,
          realizedUsd: realized,
          feeExitUsd: feeExit,
          fundingUsd: funding.fundingUsd,
          fundingEvents: funding.events,
          fundingUnknown: funding.unknown,
          holdCandles: j - sigIdx,
        }),
      };
    };
    if (pos.side === "LONG") {
      if (l <= curSl) return slExit();
      const tps: [1 | 2 | 3, number][] = [
        [1, pos.tp1],
        [2, pos.tp2],
        [3, pos.tp3],
      ];
      for (const [lvl, tp] of tps) {
        const hit = [hit1, hit2, hit3][lvl - 1];
        if (!hit && h >= tp) tpHit(lvl, tp);
      }
      if (hit1 && !trailed) {
        curSl = pos.entry;
        trailed = true;
      }
      if (hit3) {
        const funding = finishFunding(times[j]);
        return {
          status: "CLOSED",
          outcome: "TP3",
          exitPrice: pos.tp3,
          exitTime: fmtUtc(times[j]),
          rAll: 3,
          rThirds: 2,
          detail: baseDetail({
            hitTp1: hit1,
            hitTp2: hit2,
            hitTp3: hit3,
            tp1Ts: tpTs[0],
            tp2Ts: tpTs[1],
            tp3Ts: tpTs[2],
            trailingActive: trailed,
            effectiveSl: curSl,
            realizedUsd: realized,
            feeExitUsd: feeExit,
            fundingUsd: funding.fundingUsd,
            fundingEvents: funding.events,
            fundingUnknown: funding.unknown,
            holdCandles: j - sigIdx,
          }),
        };
      }
    } else {
      if (h >= curSl) return slExit();
      const tps: [1 | 2 | 3, number][] = [
        [1, pos.tp1],
        [2, pos.tp2],
        [3, pos.tp3],
      ];
      for (const [lvl, tp] of tps) {
        const hit = [hit1, hit2, hit3][lvl - 1];
        if (!hit && l <= tp) tpHit(lvl, tp);
      }
      if (hit1 && !trailed) {
        curSl = pos.entry;
        trailed = true;
      }
      if (hit3) {
        const funding = finishFunding(times[j]);
        return {
          status: "CLOSED",
          outcome: "TP3",
          exitPrice: pos.tp3,
          exitTime: fmtUtc(times[j]),
          rAll: 3,
          rThirds: 2,
          detail: baseDetail({
            hitTp1: hit1,
            hitTp2: hit2,
            hitTp3: hit3,
            tp1Ts: tpTs[0],
            tp2Ts: tpTs[1],
            tp3Ts: tpTs[2],
            trailingActive: trailed,
            effectiveSl: curSl,
            realizedUsd: realized,
            feeExitUsd: feeExit,
            fundingUsd: funding.fundingUsd,
            fundingEvents: funding.events,
            fundingUnknown: funding.unknown,
            holdCandles: j - sigIdx,
          }),
        };
      }
    }
    if (j - sigIdx >= MAX_HOLD_CANDLES) {
      const exitPrice = closes[j];
      const risk = Math.abs(pos.entry - pos.sl);
      const rAllRaw = pos.side === "LONG" ? (exitPrice - pos.entry) / risk : (pos.entry - exitPrice) / risk;
      const nh = [hit1, hit2, hit3].filter(Boolean).length;
      const rThirds =
        Math.round((([1, 2, 3].slice(0, nh).reduce((a, b) => a + b, 0) + (3 - nh) * rAllRaw) / 3) * 100) / 100;
      realized = Math.round((realized + (pos.riskUsd / 3) * (3 - nh) * rAllRaw) * 100) / 100;
      feeExit = Math.round((feeExit + feeForFill(size, 3 - nh, exitPrice)) * 10000) / 10000;
      const funding = finishFunding(times[j]);
      return {
        status: "CLOSED",
        outcome: "TIMEOUT",
        exitPrice,
        exitTime: fmtUtc(times[j]),
        rAll: Math.round(rAllRaw * 100) / 100,
        rThirds,
        detail: baseDetail({
          hitTp1: hit1,
          hitTp2: hit2,
          hitTp3: hit3,
          tp1Ts: tpTs[0],
          tp2Ts: tpTs[1],
          tp3Ts: tpTs[2],
          trailingActive: trailed,
          effectiveSl: curSl,
          realizedUsd: realized,
          feeExitUsd: feeExit,
          fundingUsd: funding.fundingUsd,
          fundingEvents: funding.events,
          fundingUnknown: funding.unknown,
          holdCandles: j - sigIdx,
        }),
      };
    }
  }
  // Still open: accrue funding to the last candle and mark unrealised P&L.
  const funding = finishFunding(lastTs);
  const lastClose = closes[closes.length - 1];
  const risk = Math.abs(pos.entry - pos.sl);
  const rNow = pos.side === "LONG" ? (lastClose - pos.entry) / risk : (pos.entry - lastClose) / risk;
  const nh = [hit1, hit2, hit3].filter(Boolean).length;
  const unrealized = Math.round((pos.riskUsd / 3) * (3 - nh) * rNow * 100) / 100;
  return {
    status: "OPEN",
    detail: baseDetail({
      hitTp1: hit1,
      hitTp2: hit2,
      hitTp3: hit3,
      tp1Ts: tpTs[0],
      tp2Ts: tpTs[1],
      tp3Ts: tpTs[2],
      trailingActive: trailed,
      effectiveSl: curSl,
      realizedUsd: realized,
      feeExitUsd: feeExit,
      fundingUsd: funding.fundingUsd,
      fundingEvents: funding.events,
      fundingUnknown: funding.unknown,
      unrealizedUsd: unrealized,
    }),
  };
}

/** Manual close: remaining thirds exit at the given price right now. */
export function closeAtMarket(
  pos: PaperPosition,
  price: number,
  tsMs: number,
  candles: Candle[],
  fundingRate: number | null,
): ClosedScan {
  const nh = [pos.hitTp1, pos.hitTp2, pos.hitTp3].filter(Boolean).length;
  const risk = Math.abs(pos.entry - pos.sl);
  const rAllRaw = pos.side === "LONG" ? (price - pos.entry) / risk : (pos.entry - price) / risk;
  const rThirds =
    Math.round((([1, 2, 3].slice(0, nh).reduce((a, b) => a + b, 0) + (3 - nh) * rAllRaw) / 3) * 100) / 100;
  const realized = Math.round((pos.realizedUsd + (pos.riskUsd / 3) * (3 - nh) * rAllRaw) * 100) / 100;
  let feeExit = pos.feeExitUsd;
  if (3 - nh > 0) feeExit = Math.round((feeExit + feeForFill(pos.sizeUnits, 3 - nh, price)) * 10000) / 10000;
  const funding = fundingForWindow(pos, fundingRate, tsMs, candles);
  return {
    status: "CLOSED",
    outcome: "MANUAL",
    exitPrice: price,
    exitTime: fmtUtc(tsMs),
    rAll: Math.round(rAllRaw * 100) / 100,
    rThirds,
    detail: {
      hitTp1: pos.hitTp1,
      hitTp2: pos.hitTp2,
      hitTp3: pos.hitTp3,
      tp1Ts: pos.tp1Ts,
      tp2Ts: pos.tp2Ts,
      tp3Ts: pos.tp3Ts,
      trailingActive: pos.trailingActive,
      effectiveSl: pos.effectiveSl,
      realizedUsd: realized,
      feeExitUsd: feeExit,
      fundingUsd: funding.fundingUsd,
      fundingEvents: funding.events,
      fundingUnknown: funding.unknown,
      holdCandles: pos.holdCandles,
      lastClose: price,
      unrealizedUsd: 0,
    },
  };
}

/** Move a closed scan into the journal, update equity/streak/cool-off/curve. */
export function applyClose(state: PaperState, symbol: Symbol, closed: ClosedScan): void {
  const pos = state.openPositions[symbol];
  if (!pos) return;
  const d = closed.detail;
  const feesUsd = Math.round((pos.feeEntryUsd + d.feeExitUsd) * 10000) / 10000;
  const pnl = Math.round((d.realizedUsd - feesUsd + d.fundingUsd) * 100) / 100;
  const equity = Math.round((state.equity + pnl) * 100) / 100;
  const trade: ClosedTrade = {
    ...pos,
    hitTp1: d.hitTp1,
    hitTp2: d.hitTp2,
    hitTp3: d.hitTp3,
    tp1Ts: d.tp1Ts,
    tp2Ts: d.tp2Ts,
    tp3Ts: d.tp3Ts,
    trailingActive: d.trailingActive,
    effectiveSl: d.effectiveSl,
    realizedUsd: d.realizedUsd,
    feeExitUsd: d.feeExitUsd,
    fundingUsd: d.fundingUsd,
    fundingEvents: d.fundingEvents,
    fundingUnknown: d.fundingUnknown,
    outcome: closed.outcome,
    exitPrice: closed.exitPrice,
    exitTime: closed.exitTime,
    rAll: closed.rAll,
    rThirds: closed.rThirds,
    pnlUsd: pnl,
    grossPnlUsd: d.realizedUsd,
    feesUsd,
    equityAfter: equity,
    holdCandles: d.holdCandles,
    unrealizedUsd: 0,
    lastClose: d.lastClose,
  };
  state.closedTrades.push(trade);
  delete state.openPositions[symbol];
  state.equity = equity;
  state.peakEquity = Math.max(state.peakEquity, equity);
  if (pnl < 0) {
    state.lossStreak += 1;
    if (state.lossStreak >= COOLOFF_LOSSES) {
      const exitMs = parseUtc(closed.exitTime) ?? Date.now();
      state.cooloffUntil = fmtUtc(exitMs + COOLOFF_HOURS * 3600 * 1000);
    }
  } else {
    state.lossStreak = 0;
  }
  state.equityCurve.push({ t: closed.exitTime, equity });
}

/**
 * One engine tick: scan every open position against fresh candles.
 * Returns a NEW state object only if something changed, else the same one.
 */
export function tick(
  state: PaperState,
  candlesBySymbol: Partial<Record<Symbol, Candle[]>>,
  fundingRates: Partial<Record<Symbol, number | null>>,
): PaperState {
  let changed = false;
  const next: PaperState = {
    ...state,
    openPositions: { ...state.openPositions },
    closedTrades: [...state.closedTrades],
    dailyRisk: { ...state.dailyRisk },
    equityCurve: [...state.equityCurve],
  };
  for (const symbol of Object.keys(next.openPositions) as Symbol[]) {
    const candles = candlesBySymbol[symbol];
    if (!candles || candles.length === 0) continue;
    const pos = next.openPositions[symbol];
    const scan = scanPosition(pos, candles, fundingRates[symbol] ?? null);
    if (scan.status === "CLOSED") {
      applyClose(next, symbol, scan);
      changed = true;
    } else {
      const d = scan.detail;
      const updated: PaperPosition = {
        ...pos,
        hitTp1: d.hitTp1,
        hitTp2: d.hitTp2,
        hitTp3: d.hitTp3,
        tp1Ts: d.tp1Ts,
        tp2Ts: d.tp2Ts,
        tp3Ts: d.tp3Ts,
        trailingActive: d.trailingActive,
        effectiveSl: d.effectiveSl,
        realizedUsd: d.realizedUsd,
        feeExitUsd: d.feeExitUsd,
        fundingUsd: d.fundingUsd,
        fundingEvents: d.fundingEvents,
        fundingUnknown: d.fundingUnknown,
        unrealizedUsd: d.unrealizedUsd,
        lastClose: d.lastClose,
        holdCandles: d.holdCandles,
      };
      if (JSON.stringify(updated) !== JSON.stringify(pos)) {
        next.openPositions[symbol] = updated;
        changed = true;
      }
    }
  }
  return changed ? next : state;
}

export interface Score {
  closed: number;
  winsPnl: number;
  tp1First: number;
  hitRatePnlPct: number | null;
  hitRateTp1Pct: number | null;
  avgRThirds: number | null;
  totalRThirds: number;
  totalPnlUsd: number;
  totalFeesUsd: number;
  totalFundingUsd: number;
  fundingUnknownTrades: number;
}

export function scoreOf(closed: ClosedTrade[]): Score {
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const tp1 = closed.filter((t) => t.hitTp1);
  return {
    closed: closed.length,
    winsPnl: wins.length,
    tp1First: tp1.length,
    hitRatePnlPct: closed.length ? Math.round((wins.length / closed.length) * 1000) / 10 : null,
    hitRateTp1Pct: closed.length ? Math.round((tp1.length / closed.length) * 1000) / 10 : null,
    avgRThirds: closed.length
      ? Math.round((closed.reduce((a, t) => a + t.rThirds, 0) / closed.length) * 100) / 100
      : null,
    totalRThirds: Math.round(closed.reduce((a, t) => a + t.rThirds, 0) * 100) / 100,
    totalPnlUsd: Math.round(closed.reduce((a, t) => a + t.pnlUsd, 0) * 100) / 100,
    totalFeesUsd: Math.round(closed.reduce((a, t) => a + t.feesUsd, 0) * 10000) / 10000,
    totalFundingUsd: Math.round(closed.reduce((a, t) => a + t.fundingUsd, 0) * 10000) / 10000,
    fundingUnknownTrades: closed.filter((t) => t.fundingUnknown).length,
  };
}

export function dailyRiskUsed(state: PaperState, nowMs: number): number {
  return state.dailyRisk[utcDateStr(nowMs)] ?? 0;
}
