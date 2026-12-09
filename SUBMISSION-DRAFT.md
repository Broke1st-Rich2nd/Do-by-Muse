# SignalMarkets — submission draft (Solana Perps & Prediction Markets)

> Fill in [BRACKETS] at submit time. Do not submit with placeholders.

## Project name
SignalMarkets — Perp Paper Terminal

## Tagline
Perp paper trading on BTC/SOL, driven by a real signal system — virtual
$1,000, one tap, no wallet, no setup.

## Description (for the submit form)
Most perp terminals are built for traders who already know what they're
doing. SignalMarkets is built for the moment before the trade: it shows
you the signal, the plan, and the risk — then lets you take it in one tap
with paper money.

The signal is a real system, not a demo toy: 30m candles, EMA50 trend,
EMA9/EMA21 momentum, RSI, a 0.15% volatility floor. When it fires, the
terminal shows the full plan — entry, 5-candle stop, TP1/TP2/TP3 in
thirds — sizes it at 1% of equity at risk, and runs the exits itself:
thirds at each TP, stop trailing to breakeven after TP1, 48-candle
timeout. Fees (0.05% taker) and 8h funding are accounted in the P&L, the
journal records every trade with R multiples, and after 3 straight losses
the terminal cools off for 24h — the same discipline as the paper
simulator these rules come from.

Everything runs in the browser: live prices from the Binance public feed,
state in localStorage, no wallet, no backend, no sign-up. Open the link
and trade.

Why this track: perps are the product here — not a prediction market
wrapped around them. The terminal is the perps experience itself:
signals, sizing, exits, fees, funding, and the cool-off that keeps a
losing streak from becoming a blow-up.

Pivot note (honest): SignalMarkets started as prediction markets on the
PREDICT pm-AMM on Solana devnet. That version is parked in the repo
(`src/AppOnChain.parked.tsx`, `PIVOT-NOTE.md`) — devnet SOL ran out
everywhere (empty faucet reserve, closed public airdrop, rejected human
checks, empty PoW faucet), so the product pivoted to the terminal, which
needs no faucet at all. The signal system, the UI shell and the rules are
the same; only the venue changed.

## Links
- Live demo: https://do-by-muse.vercel.app (deployed 2026-12-08 10:34 WIB, Vercel project do-by-muse, branch master, commit 6591634; verified live: renders SignalMarkets Paper Terminal with live BTC/SOL prices)
- GitHub repo: https://github.com/Broke1st-Rich2nd/Do-by-Muse
- Demo video: [VIDEO URL, under 3 min — see VIDEO-SCRIPT.md]

## What was built during the hackathon
Everything in this repo (Dec 5–8, 2026): first the pm-AMM prediction
markets (SDK integration, signal-seeded pricing, oracle resolver —
parked, see PIVOT-NOTE.md), then the paper terminal (signal engine port,
Binance public feed, journal + equity curve + score, static deploy).
The signal rules themselves predate the hackathon (a paper-trading
system the builder runs); the hackathon work is the terminal, the engine
port and the pivot.

## Tracks
Main track. (The PREDICT pm-AMM bounty no longer applies — the terminal
uses no pm-AMM markets.)

## Team
Ditya Harry Alitprakoso ([GitHub Broke1st-Rich2nd]) + GARONG (AI agent
build support). One submission, solo builder.

## Checklist before submitting
- [x] Live demo URL deployed and loads with no wallet installed (https://do-by-muse.vercel.app, verified 2026-12-08 10:34 WIB)
- [ ] Demo: open a signal trade (or a practice trade) and show the
      journal + equity curve updating
- [ ] Demo video recorded (< 3 min) and linked
- [ ] Repo public, README complete, no secrets committed
  (verify: `git log --all -p | grep -i -E "secret|devnet-wallet"`)
- [ ] Submission form completed before Wed Dec 9 04:00 WIB
