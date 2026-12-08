# SignalMarkets — Perp Paper Terminal (BTC/SOL)

A perp paper-trading terminal for BTC and SOL, driven by a real
signal system, built for the Solana Foundation **Perps and Prediction
Markets hackathon** (Dec 2026).

**The idea:** the same v2 signal rules behind a live $1,000
paper-trading simulator — 30m candles, EMA50 trend, EMA9/EMA21 momentum,
RSI, 5-candle SL, TP1/TP2/TP3 thirds, trailing stop, fees, funding,
cool-off — with a UI a judge can use in one tap. Virtual $1,000 pot, no
wallet, no backend, no chain. Paper money only — nothing here has real
value.

> **Pivot note (Dec 6, 2026):** SignalMarkets started as prediction
> markets on the PREDICT pm-AMM (Solana devnet), seeded by this same
> signal system. That version is **parked, not deleted** — devnet SOL ran
> out everywhere (see `PIVOT-NOTE.md` for the verified faucet wall), so
> the product pivoted to the terminal, which needs no faucet at all. The
> on-chain code stays in this repo (`src/AppOnChain.parked.tsx`,
> `src/pm-amm-helpers.ts`, `scripts/`).

## Try it (judge path — nothing to install)

1. Open the live demo URL.
2. You start with a virtual **$1,000** pot. Live BTC/SOL prices and
   signals load from public feeds (Binance spot, no keys).
3. When a signal fires, its card shows the plan (entry, SL, TP1/2/3) —
   **Open LONG/SHORT (signal)** in one tap. The terminal sizes it at 1%
   of equity at risk. No signal right now? **Practice LONG/SHORT** uses
   the same exit machinery and is labelled `practice` in the journal.
4. Exits run themselves: thirds at each TP, stop trails to breakeven
   after TP1, 48-candle timeout. Fees (0.05% taker) and funding are
   accounted in the P&L.
5. The journal, equity curve and score (wins, TP1-first hits, loss
   streak) update live. State persists in your browser; **Reset pot**
   starts over at $1,000.

## The signal (the whole point)

Same rules as the paper simulator (v2 + EMA50 filter, 30m confirmed
candles only):

- **LONG** fires when RSI was oversold (≤30) in the last 10 candles,
  EMA9 crossed above EMA21 in the last 3, EMA9 > EMA21, RSI is rising,
  and the close is above EMA50 (mirror for SHORT), plus a 0.15%
  volatility floor.
- **SL** is the 5-candle swing (lowest low / highest high), risk ≥0.05%
  of entry. **TP1/TP2/TP3** are 1R/2R/3R, one third each.
- **Trailing stop** moves to breakeven after the TP1 candle (never
  retroactively — a pre-TP1 dip below entry still hits the original SL).
- **48-candle timeout** (24h on 30m bars), exit at the close.
- **Fill** is the latest confirmed close. If TP1 is worth <0.8R at the
  fill, or the fill crossed the SL, the trade is **blocked**, not fudged.
- **Cool-off:** no new opens for 24h after 3 straight closed losses.
  Open positions keep running. **Daily loss cap:** $30/UTC day counting
  the full committed risk of every entry opened that day.
- **Fees:** OKX regular taker 0.05% on entry notional + each exit fill.
- **Funding:** 8h settlements (00:00/08:00/16:00 UTC) at the live OKX
  rate when fetchable. In a browser the rate is usually unfetchable
  (OKX returns no CORS headers) — those trades close as
  `funding_unknown` with funding 0, the sim's own rule. Nothing is
  invented.

**If the live feed is down, the terminal shows NO_TRADE and says so.**
A signal is never faked.

**Honest backtest note:** the same rules backtested +13.6R over 7 months
(95 trades) on Binance flow — promising, not proven: 0 of 15 variants pass
a 95% Deflated Sharpe gate, and live n=10 is too small to call it an edge.
The terminal shows the rules and the score, not a promise.

## The seed score (displayed per symbol)

The signal panel also shows the seed score from the original product
(`src/signal.ts`, same formula that seeded the pm-AMM markets):

```
trend      +1.0 if close > EMA50, else -1.0
momentum   +0.5 if EMA9 > EMA21, else -0.5
rsiPos     (RSI(14) - 50) / 50 * 0.5          (-0.5 .. +0.5)
rsiDir     +0.25 if RSI rising, else -0.25

score = clamp(trend + momentum + rsiPos + rsiDir, -2, +2)
implied  = 5000 + round(score * 750) bps      // 3500 .. 6500
```

## Architecture

```
app/
  src/
    App.tsx            paper terminal UI (account, signal cards, journal)
    paper.ts           the engine — TS port of sim_30m.py + watch_30m.py
    signal.ts          indicators + seed formula (browser)
    price.ts           Binance spot feed (CORS-open), CoinGecko fallback,
                       OKX funding-rate attempt (best effort)
    index.css          the UI shell (shared with the parked on-chain app)
    AppOnChain.parked.tsx   the parked pm-AMM UI (not bundled)
    pm-amm-helpers.ts / burner.ts / useBurnerWallet.ts / markets.ts
                       parked pm-AMM integration (not bundled)
  scripts/             parked on-chain scripts (Node .cjs)
  PIVOT-NOTE.md        why the pivot happened, what was parked
```

Notable engineering: the engine (`paper.ts`) is pure TypeScript with no
DOM dependency, so its exit math is unit-tested in Node — 34 checks
(TP1-then-trailing-stop, straight SL, full TP3, 48-candle timeout,
cool-off after 3 losses, fresh-price gate, funding settlements, flat
market → NO_TRADE) all pass. The production bundle contains zero Solana
/ Anchor code — verified by grep on `dist/`.

## Run it locally

```bash
cd app
npm install
npm run build        # tsc + vite — must pass
npm run preview      # serves dist/ on http://localhost:4173
```

No backend, no env vars, no wallet. Deploy `dist/` to any static host.

## What this is not

- Not a DEX and not a new AMM. Not audited, not mainnet, not financial
  advice. Not live trading — the terminal never places an order anywhere.
- The pm-AMM program itself is unaudited; the parked on-chain code is
  creator-trusted in v1 and is not part of what a judge runs here.
- No user funds: the pot is virtual, the state is local to the visitor's
  browser. No secret belongs in this repo — `scripts/devnet-wallet.json`
  is gitignored and the key is 0600 on disk.

## Submission

- Hackathon: Solana Foundation Perps and Prediction Markets, submissions
  close Tue Dec 8 2026 16:00 ET (Wed Dec 9 04:00 WIB).
- Main track $50,000 (1st $9,900, 6 places). The pm-AMM bounty no longer
  applies — the terminal uses no pm-AMM markets (see PIVOT-NOTE.md).
- Submit: GitHub repo + live demo URL + video (see `VIDEO-SCRIPT.md`,
  `SUBMISSION-DRAFT.md`).
