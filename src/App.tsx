/**
 * SignalMarkets — Paper Terminal (the pivot, Dec 6 2026).
 *
 * A perp paper-trading terminal for BTC/SOL driven by the same v2 signal
 * system as the paper simulator: 30m candles, EMA50 trend, EMA9/EMA21
 * momentum, RSI, 5-candle SL, TP1/TP2/TP3 thirds, trailing stop to
 * breakeven after TP1, 48-candle timeout, 1% risk per trade, 0.05% taker
 * fees, funding at 8h settlements, 24h cool-off after 3 straight losses,
 * $30/day loss cap. Virtual $1,000 pot.
 *
 * Paper money only — no wallet, no backend, no chain, nothing here has
 * real value. State lives in the visitor's own browser (localStorage).
 * The on-chain prediction-market version is parked, not deleted:
 * src/AppOnChain.parked.tsx + scripts/ (see PIVOT-NOTE.md).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { computeSignal, type Candle } from "./signal";
import { fetchBinanceCandles, fetchFundingRate, fetchPrice } from "./price";
import * as Paper from "./paper";
import type { PaperState, Symbol } from "./paper";

const SYMBOLS: Symbol[] = ["BTC", "SOL"];

const fmtUsd = (n: number, dp = 0) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: dp });
const fmtSigned = (n: number, dp = 2) => `${n >= 0 ? "+" : ""}${fmtUsd(n, dp)}`;
const fmtPct = (p: number) => `${(p * 100).toFixed(1)}%`;

interface FeedSnap {
  candles: Candle[];
  price: number;
  source: string;
}
type FeedMap = Record<Symbol, FeedSnap | null>;
type FundingMap = Record<Symbol, number | null>;

function EquityCurve({ points }: { points: Paper.EquityPoint[] }) {
  const W = 640;
  const H = 120;
  const PAD = 8;
  if (points.length < 2) {
    return <p className="muted">Equity curve appears after the first closed trade — the pot starts at $1,000.</p>;
  }
  const values = points.map((p) => p.equity);
  let min = Math.min(...values, Paper.START_EQUITY);
  let max = Math.max(...values, Paper.START_EQUITY);
  if (max - min < 1) {
    max += 1;
    min -= 1;
  }
  const x = (i: number) => PAD + (i * (W - 2 * PAD)) / (points.length - 1);
  const y = (v: number) => H - PAD - ((v - min) / (max - min)) * (H - 2 * PAD);
  const line = points.map((p, i) => `${x(i)},${y(p.equity)}`).join(" ");
  const last = points[points.length - 1].equity;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="curve" role="img" aria-label={`Equity curve, now ${fmtUsd(last)}`}>
      <line x1={0} x2={W} y1={y(Paper.START_EQUITY)} y2={y(Paper.START_EQUITY)} className="baseline" />
      <polyline points={line} fill="none" className={last >= Paper.START_EQUITY ? "up" : "down"} strokeWidth={2} />
      <circle cx={x(points.length - 1)} cy={y(last)} r={3.5} className={last >= Paper.START_EQUITY ? "up" : "down"} />
    </svg>
  );
}

function PositionCard({
  pos,
  price,
  onClose,
  busy,
}: {
  pos: Paper.PaperPosition;
  price: number;
  onClose: () => void;
  busy: boolean;
}) {
  const tps: [string, number, boolean][] = [
    ["TP1", pos.tp1, pos.hitTp1],
    ["TP2", pos.tp2, pos.hitTp2],
    ["TP3", pos.tp3, pos.hitTp3],
  ];
  return (
    <div className="pos">
      <div className="pos-head">
        <span className={pos.side === "LONG" ? "yes" : "no"}>
          {pos.side} {pos.manual ? "(practice)" : "(signal)"}
        </span>
        <span className="muted">opened {pos.openedAt}</span>
      </div>
      <div className="pos-grid">
        <span>
          Entry <strong>{fmtUsd(pos.entry, pos.symbol === "BTC" ? 0 : 2)}</strong>
          {pos.planEntry !== pos.entry && <em> (plan {fmtUsd(pos.planEntry, pos.symbol === "BTC" ? 0 : 2)})</em>}
        </span>
        <span>
          Stop <strong>{fmtUsd(pos.effectiveSl, pos.symbol === "BTC" ? 0 : 2)}</strong>
          {pos.trailingActive ? " (trailing — breakeven)" : ""}
        </span>
        <span>
          Size <strong>{pos.sizeUnits} {pos.symbol}</strong> · {fmtUsd(pos.notionalUsd)} notional
        </span>
        <span>
          Risk <strong>{fmtUsd(pos.riskUsd)}</strong> ({pos.riskPct}%)
        </span>
      </div>
      <div className="tps">
        {tps.map(([label, tp, hit]) => (
          <span key={label} className={hit ? "hit" : ""}>
            {label} {fmtUsd(tp, pos.symbol === "BTC" ? 0 : 2)} {hit ? "✓" : ""}
          </span>
        ))}
      </div>
      <div className="pos-grid">
        <span>
          Realised <strong>{fmtSigned(pos.realizedUsd)}</strong>
        </span>
        <span>
          Unrealised <strong className={pos.unrealizedUsd >= 0 ? "yes" : "no"}>{fmtSigned(pos.unrealizedUsd)}</strong>
        </span>
        <span>
          Fees so far <strong>{fmtUsd(pos.feeEntryUsd + pos.feeExitUsd, 4)}</strong>
        </span>
        <span>
          Funding{" "}
          <strong>{pos.fundingUnknown ? "n/a" : fmtSigned(pos.fundingUsd, 4)}</strong>
        </span>
        <span>
          Hold <strong>{pos.holdCandles} candles</strong> · last {price ? fmtUsd(price, pos.symbol === "BTC" ? 0 : 2) : "—"}
        </span>
      </div>
      <button className="close-now" disabled={busy} onClick={onClose}>
        {busy ? "…" : "Close now at market"}
      </button>
    </div>
  );
}

function SymbolCard({
  symbol,
  snap,
  position,
  fundingRate,
  msg,
  busy,
  onOpenSignal,
  onOpenManual,
  onClose,
}: {
  symbol: Symbol;
  snap: FeedSnap | null;
  position: Paper.PaperPosition | undefined;
  fundingRate: number | null;
  msg: string | null;
  busy: boolean;
  onOpenSignal: () => void;
  onOpenManual: (side: Paper.Side) => void;
  onClose: () => void;
}) {
  const sig = snap ? computeSignal(symbol, snap.candles, 0) : null;
  const planRes = snap ? Paper.buildSignalPlan(symbol, snap.candles) : null;
  const plan = planRes && "plan" in planRes ? planRes.plan : null;
  const noTradeReason = planRes && "reason" in planRes ? planRes.reason : null;
  const dp = symbol === "BTC" ? 0 : 2;
  return (
    <article className="card">
      <header>
        <span className={`sym ${symbol}`}>{symbol}</span>
        <span className="strike">
          {snap ? fmtUsd(snap.price, dp) : "—"} <em>({snap?.source ?? "loading…"})</em>
        </span>
      </header>
      <h2>
        {symbol}/USDT perp — paper
        {plan && <span className={`sig-badge ${plan.side === "LONG" ? "long" : "short"}`}>SIGNAL {plan.side}</span>}
        {!plan && snap && <span className="sig-badge none">NO_TRADE</span>}
      </h2>
      {sig ? (
        <ul className="sig-lines">
          <li>
            RSI(14) {sig.rsi} {sig.rsiRising ? "rising" : "falling"} · {sig.aboveEma50 ? "above" : "below"} EMA50 (
            {fmtUsd(sig.ema50!, dp)})
          </li>
          <li>
            EMA9 {fmtUsd(sig.ema9!, dp)} {sig.ema9Above21 ? ">" : "<"} EMA21 {fmtUsd(sig.ema21!, dp)} · score{" "}
            {sig.score} → signal-implied {fmtPct(sig.seedBps / 10000)}
          </li>
          <li className="muted">{sig.note}</li>
        </ul>
      ) : (
        <p className="muted">{snap ? "Need 50+ candles for the signal — loading…" : "Loading 30m candles…"}</p>
      )}
      {plan ? (
        <div className="plan">
          <span>
            Plan: {plan.side} @ <strong>{fmtUsd(plan.entry, dp)}</strong>
          </span>
          <span>
            SL <strong>{fmtUsd(plan.sl, dp)}</strong>
          </span>
          <span>
            TP1 <strong>{fmtUsd(plan.tp1, dp)}</strong> · TP2 <strong>{fmtUsd(plan.tp2, dp)}</strong> · TP3{" "}
            <strong>{fmtUsd(plan.tp3, dp)}</strong>
          </span>
          <span className="muted">risk {plan.riskPct}% · vol {plan.volPct}% · signal {plan.signalTime}</span>
        </div>
      ) : (
        snap && <p className="muted">No signal right now — {noTradeReason ?? "waiting for candles"}.</p>
      )}
      <div className="actions">
        <button className="buy-yes" disabled={!plan || !!position || busy} onClick={onOpenSignal}>
          {plan ? `Open ${plan.side} (signal)` : "Open signal trade"}
        </button>
      </div>
      <p className="muted practice-label">No signal? Practice with the same exit machinery (labelled manual in the journal):</p>
      <div className="actions">
        <button className="practice" disabled={!snap || !!position || busy} onClick={() => onOpenManual("LONG")}>
          Practice LONG
        </button>
        <button className="practice" disabled={!snap || !!position || busy} onClick={() => onOpenManual("SHORT")}>
          Practice SHORT
        </button>
      </div>
      {position && <PositionCard pos={position} price={snap?.price ?? 0} onClose={onClose} busy={busy} />}
      {msg && <p className="msg">{msg}</p>}
      <p className="muted">
        Funding rate (OKX, current period):{" "}
        {fundingRate === null ? "unavailable in this browser — trades close as funding_unknown" : `${(fundingRate * 100).toFixed(4)}% / 8h (proxy)`}
      </p>
    </article>
  );
}

export function App() {
  const [feed, setFeed] = useState<FeedMap>({ BTC: null, SOL: null });
  const [funding, setFunding] = useState<FundingMap>({ BTC: null, SOL: null });
  const [feedErr, setFeedErr] = useState<string | null>(null);
  const [paper, setPaper] = useState<PaperState>(() => Paper.loadState());
  const [msgs, setMsgs] = useState<Partial<Record<Symbol, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const paperRef = useRef(paper);
  useEffect(() => {
    paperRef.current = paper;
  }, [paper]);

  const load = useCallback(async () => {
    try {
      const [btcCandles, solCandles, btcPrice, solPrice, btcFund, solFund] = await Promise.all([
        fetchBinanceCandles("BTC"),
        fetchBinanceCandles("SOL"),
        fetchPrice("BTC"),
        fetchPrice("SOL"),
        fetchFundingRate("BTC"),
        fetchFundingRate("SOL"),
      ]);
      setFeed({
        BTC: { candles: btcCandles, price: btcPrice.price, source: btcPrice.source },
        SOL: { candles: solCandles, price: solPrice.price, source: solPrice.source },
      });
      setFunding({ BTC: btcFund?.rate ?? null, SOL: solFund?.rate ?? null });
      setFeedErr(null);
    } catch (e) {
      setFeedErr(e instanceof Error ? e.message : String(e));
    }
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [load]);

  // Engine tick: scan open positions against fresh candles.
  useEffect(() => {
    const candlesBySymbol: Partial<Record<Symbol, Candle[]>> = {};
    for (const sym of SYMBOLS) {
      if (feed[sym]) candlesBySymbol[sym] = feed[sym]!.candles;
    }
    if (Object.keys(candlesBySymbol).length === 0) return;
    setPaper((prev) => Paper.tick(prev, candlesBySymbol, funding));
  }, [feed, funding]);

  useEffect(() => {
    Paper.saveState(paper);
  }, [paper]);

  const setMsg = (sym: Symbol, text: string) => {
    setMsgs((m) => ({ ...m, [sym]: text }));
  };

  function openTrade(sym: Symbol, manual: boolean, side?: Paper.Side) {
    const snap = feed[sym];
    if (!snap) {
      setMsg(sym, "Feed not loaded yet — wait a few seconds.");
      return;
    }
    const planRes = manual
      ? Paper.buildManualPlan(sym, side ?? "LONG", snap.candles)
      : Paper.buildSignalPlan(sym, snap.candles);
    if ("reason" in planRes) {
      setMsg(sym, manual ? `Practice plan unavailable: ${planRes.reason}` : `No signal to trade: ${planRes.reason}`);
      return;
    }
    const fill = snap.candles[snap.candles.length - 1].close;
    setBusy(`open-${sym}`);
    const prev = paperRef.current;
    const next: PaperState = {
      ...prev,
      openPositions: { ...prev.openPositions },
      dailyRisk: { ...prev.dailyRisk },
    };
    const res = Paper.openPosition(next, planRes.plan, fill, Date.now());
    if ("error" in res) {
      setMsg(sym, res.error);
    } else {
      setPaper(next);
      setMsg(
        sym,
        `Opened ${res.position.side} ${sym} @ ${fmtUsd(res.position.entry, sym === "BTC" ? 0 : 2)} — risk ${fmtUsd(res.position.riskUsd)}, notional ${fmtUsd(res.position.notionalUsd)}${res.position.manual ? " (practice)" : ""}.`,
      );
    }
    setBusy(null);
  }

  function closeNow(sym: Symbol) {
    const prev = paperRef.current;
    const pos = prev.openPositions[sym];
    const snap = feed[sym];
    if (!pos || !snap) return;
    setBusy(`close-${sym}`);
    const scan = Paper.closeAtMarket(pos, snap.price, Date.now(), snap.candles, funding[sym] ?? null);
    const next: PaperState = {
      ...prev,
      openPositions: { ...prev.openPositions },
      closedTrades: [...prev.closedTrades],
      equityCurve: [...prev.equityCurve],
    };
    Paper.applyClose(next, sym, scan);
    setPaper(next);
    const t = next.closedTrades[next.closedTrades.length - 1];
    setMsg(sym, `Closed ${sym} ${scan.outcome} @ ${fmtUsd(scan.exitPrice, sym === "BTC" ? 0 : 2)} — net ${fmtSigned(t.pnlUsd)} (${scan.rThirds}R thirds).`);
    setBusy(null);
  }

  function resetPot() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    const fresh = Paper.freshState();
    setPaper(fresh);
    setMsgs({});
    setConfirmReset(false);
  }

  const score = Paper.scoreOf(paper.closedTrades);
  const pnl = paper.equity - Paper.START_EQUITY;
  const dd = paper.peakEquity > 0 ? (1 - paper.equity / paper.peakEquity) * 100 : 0;
  const cooloffMs = Paper.parseUtc(paper.cooloffUntil);
  const coolingOff = cooloffMs !== null && nowMs < cooloffMs;
  const dailyUsed = Paper.dailyRiskUsed(paper, nowMs);
  const openCount = Object.keys(paper.openPositions).length;

  return (
    <main>
      <header className="hero">
        <h1>SignalMarkets — Paper Terminal</h1>
        <p className="tagline">
          Perp paper trading on BTC/SOL, driven by the same signal system as the paper simulator — virtual $1,000,
          no wallet, no backend, no chain.
        </p>
        <p className="devnet-badge">
          Paper money only · nothing here has real value · prices: Binance spot public feed (no keys) · built for
          the Solana Foundation Perps and Prediction Markets hackathon (Dec 2026)
        </p>
        {coolingOff && (
          <p className="cooloff">
            Cool-off active until {paper.cooloffUntil} — {paper.lossStreak} straight losses. No new opens; open
            positions keep running to their own exits.
          </p>
        )}
      </header>

      <section className="account">
        <div className="stat">
          <span>Equity</span>
          <strong className={pnl >= 0 ? "yes" : "no"}>{fmtUsd(paper.equity)}</strong>
        </div>
        <div className="stat">
          <span>P&amp;L</span>
          <strong className={pnl >= 0 ? "yes" : "no"}>
            {fmtSigned(pnl)} ({((pnl / Paper.START_EQUITY) * 100).toFixed(2)}%)
          </strong>
        </div>
        <div className="stat">
          <span>Peak / max drawdown</span>
          <strong>
            {fmtUsd(paper.peakEquity)} / {dd.toFixed(2)}%
          </strong>
        </div>
        <div className="stat">
          <span>Open positions</span>
          <strong>{openCount}</strong>
        </div>
        <div className="stat">
          <span>Closed trades</span>
          <strong>
            {score.closed} ({score.winsPnl} wins)
          </strong>
        </div>
        <div className="stat">
          <span>Daily risk used</span>
          <strong>
            ${dailyUsed.toFixed(2)} / ${Paper.DAILY_CAP_USD}
          </strong>
        </div>
        <div className="stat">
          <span>Loss streak</span>
          <strong>{paper.lossStreak}</strong>
        </div>
        <div className="stat">
          <span>Pot</span>
          <button className="linklike" onClick={resetPot}>
            {confirmReset ? "Click again to confirm reset" : "Reset pot to $1,000"}
          </button>
        </div>
      </section>

      {feedErr && <p className="msg">Live feed unavailable ({feedErr}) — the terminal shows the last good read, and no signal is faked.</p>}

      <section className="grid">
        {SYMBOLS.map((sym) => (
          <SymbolCard
            key={sym}
            symbol={sym}
            snap={feed[sym]}
            position={paper.openPositions[sym]}
            fundingRate={funding[sym]}
            msg={msgs[sym] ?? null}
            busy={busy !== null}
            onOpenSignal={() => openTrade(sym, false)}
            onOpenManual={(side) => openTrade(sym, true, side)}
            onClose={() => closeNow(sym)}
          />
        ))}
      </section>

      <section className="panel">
        <h2>Equity curve</h2>
        <EquityCurve points={paper.equityCurve} />
        <p className="muted">
          Score: {score.closed} closed · {score.winsPnl} wins by net P&amp;L (
          {score.hitRatePnlPct === null ? "—" : `${score.hitRatePnlPct}%`}) · {score.tp1First} hit TP1 first (
          {score.hitRateTp1Pct === null ? "—" : `${score.hitRateTp1Pct}%`}) · avg{" "}
          {score.avgRThirds === null ? "—" : `${score.avgRThirds}R`} thirds · total {score.totalRThirds}R · total P&amp;L{" "}
          {fmtSigned(score.totalPnlUsd)} · fees {fmtUsd(score.totalFeesUsd, 4)} · funding{" "}
          {fmtSigned(score.totalFundingUsd, 4)}
          {score.fundingUnknownTrades > 0 ? ` · ${score.fundingUnknownTrades} trade(s) closed with funding unknown` : ""}.
        </p>
      </section>

      <section className="panel">
        <h2>Trade journal</h2>
        {paper.closedTrades.length === 0 ? (
          <p className="muted">
            No closed trades yet — open a signal trade when one fires, or a practice trade, and the journal fills
            in here with R multiples, fees and funding.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="journal">
              <thead>
                <tr>
                  <th>Closed</th>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Entry → Exit</th>
                  <th>Outcome</th>
                  <th>R (thirds)</th>
                  <th>Net P&amp;L</th>
                  <th>Fees</th>
                  <th>Funding</th>
                  <th>Kind</th>
                </tr>
              </thead>
              <tbody>
                {[...paper.closedTrades].reverse().slice(0, 50).map((t, i) => (
                  <tr key={`${t.signalTs}-${i}`}>
                    <td>{t.exitTime.replace(" UTC", "")}</td>
                    <td>{t.symbol}</td>
                    <td className={t.side === "LONG" ? "yes" : "no"}>{t.side}</td>
                    <td>
                      {fmtUsd(t.entry, t.symbol === "BTC" ? 0 : 2)} → {fmtUsd(t.exitPrice, t.symbol === "BTC" ? 0 : 2)}
                    </td>
                    <td>{t.outcome}</td>
                    <td>{t.rThirds}R</td>
                    <td className={t.pnlUsd >= 0 ? "yes" : "no"}>{fmtSigned(t.pnlUsd)}</td>
                    <td>{fmtUsd(t.feesUsd, 4)}</td>
                    <td>{t.fundingUnknown ? "n/a" : fmtSigned(t.fundingUsd, 4)}</td>
                    <td>{t.manual ? "practice" : "signal"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>How it works</h2>
        <ol>
          <li>
            The signal engine reads confirmed 30m candles (Binance spot public feed). A LONG fires when RSI was
            oversold (≤30) in the last 10 candles, EMA9 crossed above EMA21 in the last 3, EMA9 &gt; EMA21, RSI is
            rising and the close is above EMA50 (mirror for SHORT), with a 0.15% volatility floor.
          </li>
          <li>
            Open the signal in one tap: the terminal sizes it at 1% of equity at risk, SL is the 5-candle swing,
            TP1/TP2/TP3 are 1R/2R/3R in thirds. The fill is the latest confirmed close — if TP1 is worth less
            than 0.8R at the fill, or the fill crossed the SL, the trade is blocked, not fudged.
          </li>
          <li>
            Exits run themselves: thirds at each TP, stop trails to breakeven after TP1, 48-candle timeout. Fees
            are 0.05% taker per fill; funding accrues at 00:00/08:00/16:00 UTC when the rate is fetchable.
          </li>
          <li>
            After 3 straight closed losses the terminal cools off for 24h — no new opens. The $30/day loss cap
            counts the full committed risk of every entry opened that UTC day.
          </li>
        </ol>
        <p className="muted">
          Same rules as the paper simulator the builder runs (v2 + EMA50 + trailing). Honest backtest note: those
          rules backtested +13.6R over 7 months (95 trades) on Binance flow — promising, not proven: 0 of 15
          variants pass a 95% Deflated Sharpe gate. The feed here is Binance spot, not OKX perps: OKX public
          REST returns no CORS headers, so a browser cannot call it — the terminal uses the feed a static page
          actually can. Funding rates are attempted from OKX and usually unavailable in-browser; those trades are
          flagged funding_unknown instead of inventing a rate.
        </p>
      </section>

      <section className="panel">
        <h2>The on-chain version is parked — not deleted</h2>
        <p>
          SignalMarkets started as prediction markets on the PREDICT pm-AMM (Solana devnet), seeded by this same
          signal system. That version is parked because devnet SOL ran out everywhere: the pm-AMM faucet&apos;s SOL
          reserve was empty, the public RPC airdrop is closed, the official faucet&apos;s human check is rejected in
          cloud browsers, the GitHub account is too new, and the proof-of-work faucet is empty and needs a closed
          airdrop to start. The code stays in this repo — <code>src/AppOnChain.parked.tsx</code>,{" "}
          <code>src/pm-amm-helpers.ts</code>, <code>scripts/</code> — and the terminal reuses its UI shell, signal
          module and rules. If devnet SOL becomes available, the on-chain app is one rename away. Full story:{" "}
          <code>PIVOT-NOTE.md</code>.
        </p>
      </section>
    </main>
  );
}

export function mount() {
  const root = document.getElementById("root");
  if (!root) throw new Error("no #root");
  createRoot(root).render(<App />);
}
