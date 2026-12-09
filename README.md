# SignalMarkets — Perp Paper Terminal (BTC/SOL)

A perp paper-trading terminal for BTC and SOL, driven by a real
signal system. The base terminal was built for the Solana Foundation
**Perps and Prediction Markets hackathon** (Dec 2026); this repo is
entered in the CoinGecko × Superteam **Long Tail** hackathon (Trading
& Financial Markets track, Dec 1–15, 2026) — see the Long Tail section
below for the new feature this entry is judged on.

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

## Long Tail — new feature (Dec 9–15, 2026)

**This is the new feature built for the CoinGecko × Superteam Long Tail
hackathon** (Trading & Financial Markets track, Dec 1–15; submit by
Dec 15 23:59 UTC). The base terminal is the Dec 5–8 Perps build;
everything below was added Dec 9–15 and is the feature this entry is
judged on:

1. **CoinGecko is the core price feed** (`src/coingecko.ts`). Live
   prices and market stats (24h change, volume, market cap, 24h range)
   come from CoinGecko's `/coins/markets` endpoint, one batched call
   for BTC + SOL every 30s. Binance spot is only the fallback price
   source; 30m signal candles still come from Binance (CoinGecko's free
   `market_chart` is hourly/daily, not 30m — documented in the code).
2. **Solana on-chain pool data** (`src/solanaPools.ts`). The panel
   shows the Raydium SOL/USDC AMM v4 pool's live price, liquidity,
   24h volume and 24h trades. The data comes from Dexscreener's public
   API (no key, CORS-open), which indexes Solana DEX pool state from
   the chain — and the numbers were cross-checked during development
   against direct RPC reads of the pool's vaults (79,677 SOL +
   4,772,782 USDC in reserve, implied price $59.90, liquidity $9.54M;
   Dexscreener agreed within 1%). A direct browser→RPC route was
   tested first and is **blocked**: `api.mainnet-beta.solana.com`
   returns 403 "Access forbidden" to any request carrying an `Origin`
   header, and the other no-key RPCs tried were unreachable or
   key-gated — so a raw-RPC panel would show "unavailable" to every
   judge. The code still cross-checks the pool price against the
   CoinGecko SOL price and refuses to show it if more than 5% apart.
   Nothing is estimated or invented.
3. **The API key stays in `.env`, never published.** The free CoinGecko
   Analyst key is claimed on the Superteam Earn listing and set as
   `VITE_COINGECKO_API_KEY` in `.env` (see `.env.example`). With the
   key, the app sends it as the `x-cg-api-key` header; without it, the
   app runs on CoinGecko's public demo endpoints and labels itself
   "CoinGecko (demo)" in the UI. The key is baked into the static
   bundle at build time, so a deploy must be rebuilt after the key is
   added — no code change is needed, only `npm run build`. `.env` is
   gitignored and no key value appears anywhere in this repo.

## How CoinGecko API is used

CoinGecko is the core price feed of this terminal — not a badge on the
side. Market data by CoinGecko.

- **Live prices and market stats** (`src/coingecko.ts`): one batched
  call to `/coins/markets` for BTC + SOL every 30 seconds returns the
  price, 24h change, 24h volume, market cap and 24h high/low. Every
  symbol card shows the price with a `(CoinGecko)` source label and a
  `CoinGecko 24h:` line with those stats. If the call fails, the card
  falls back to Binance spot and says so — the price is never faked.
- **Analyst key**: with `VITE_COINGECKO_API_KEY` set, the app sends it
  as the `x-cg-api-key` header (Analyst plan, higher limits); without
  it, the same public endpoints run in demo mode and the UI labels
  itself "CoinGecko (demo)".
- **Cross-check**: the Solana pool price is refused if it is more than
  5% away from the CoinGecko SOL price, so a bad pool read can never
  show a wrong price next to the CoinGecko one.

## How Solana is used

- **Live on-chain pool data** (`src/solanaPools.ts`): the panel shows
  the Raydium SOL/USDC AMM v4 pool on Solana mainnet — live price,
  liquidity, 24h volume and 24h trades, refreshed on demand (at most
  every 120s, public API rate limits) with a manual Refresh button.
- **Data path**: the panel reads Dexscreener's public API, which
  indexes Solana mainnet DEX pool state from the chain. During
  development the numbers were cross-checked against direct RPC reads
  of the pool's vaults (79,677 SOL + 4,772,782 USDC in reserve, implied
  price $59.90, liquidity $9.54M; Dexscreener agreed within 1%). A
  direct browser→RPC route was tested first and is blocked:
  `api.mainnet-beta.solana.com` returns 403 "Access forbidden" to any
  request carrying an `Origin` header — so a raw-RPC panel would show
  "unavailable" to every judge. The code documents this in the file
  header.
- **Paper trading is off-chain**: the $1,000 pot is virtual, state is
  local to the visitor's browser, no wallet is connected and no
  transaction is ever sent. The parked pm-AMM program from the Perps
  track (`src/AppOnChain.parked.tsx`, `scripts/`) is not part of what a
  judge runs here.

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

## Screenshots

From the live demo, Dec 9, 2026:

![BTC and SOL cards with CoinGecko 24h stats and signal lines](docs/screenshots/01-cards-coingecko.png)

![Solana on-chain pools — Raydium SOL/USDC panel](docs/screenshots/02-solana-pool.png)

![Equity curve and trade journal after a closed practice trade](docs/screenshots/03-journal-equity.png)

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
    coingecko.ts       LONG TAIL: CoinGecko core price feed — /coins/markets,
                       Analyst key via VITE_COINGECKO_API_KEY or public demo
    solanaPools.ts     LONG TAIL: Raydium SOL/USDC pool via Dexscreener's
                       public API (indexes on-chain pools — direct RPC is
                       403-blocked for browsers, see the file header)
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
market → NO_TRADE) all pass. The Long Tail build bundles
`@solana/web3.js` for the on-chain pool reads; the Dec 6 Perps build's
shipped bundle contained zero Solana / Anchor code, verified by grep on
`dist/` (the parked pm-AMM code lives in the repo but was never bundled).

## Run it locally

```bash
cd app
npm install
npm run build        # tsc + vite — must pass
npm run preview      # serves dist/ on http://localhost:4173
```

No backend, no wallet. Optional: copy `.env.example` to `.env` and set
`VITE_COINGECKO_API_KEY` to run on the Analyst key instead of the public
demo tier (see the Long Tail section above). Deploy `dist/` to any static
host.

## What this is not

- Not a DEX and not a new AMM. Not audited, not mainnet, not financial
  advice. Not live trading — the terminal never places an order anywhere.
- The pm-AMM program itself is unaudited; the parked on-chain code is
  creator-trusted in v1 and is not part of what a judge runs here.
- No user funds: the pot is virtual, the state is local to the visitor's
  browser. No secret belongs in this repo — `scripts/devnet-wallet.json`
  is gitignored and the key is 0600 on disk.

## Submission — Long Tail (CoinGecko × Superteam)

- Track: Trading & Financial Markets. Submit by Dec 15, 2026 23:59 UTC.
- Live demo: https://do-by-muse-git-long-tail-mr-will2k.vercel.app/
- Repo: https://github.com/Broke1st-Rich2nd/Do-by-Muse (branch `long-tail`)
- Demo video (80 seconds): https://youtu.be/UfcrSnW6p9Y
- Market data by CoinGecko.
