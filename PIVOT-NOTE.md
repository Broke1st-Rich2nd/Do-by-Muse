# PIVOT-NOTE — from on-chain prediction markets to the paper terminal

Date: Sun Dec 6, 2026. Decision by Harry (tapped "Pivot to the paper
terminal now", 16:32 WIB). This was the fallback agreed on Dec 5: if no
real devnet swap by Sun Dec 6 22:00 WIB, pivot to the paper terminal
reusing the same UI shell. He chose it early, at 16:32 WIB.

## Why the pivot happened (the faucet wall, verified)

The on-chain version needs devnet SOL: ~0.05 SOL per market creation,
~0.2 SOL for the four launch markets, plus SOL for every visitor's burner
wallet to pay fees. The builder wallet
(`BLAD8Ca8hEeaJpc232yE8x7VWJUXisJRjSDYwDh7KFwW`) holds 1,000 mUSDC but
**0 devnet SOL** — verified by direct devnet RPC `getBalance` repeatedly,
latest 0 lamports at slot 530058868 (Dec 6, 16:31 WIB). Every route to SOL
was tried and is dead:

1. **pm-AMM faucet** (`POST /api/faucet`): returned `sol: 0` — its SOL
   reserve is empty. One retry armed for ~23:45 WIB Dec 5; no result was
   ever recorded, and the balance is still 0.
2. **faucet.solana.com, plain path**: Cloudflare Turnstile returns
   "Verification failed" in both cloud browser environments — and when
   Harry tried it himself in the same browser.
3. **faucet.solana.com, GitHub path**: "GitHub account too new" — the
   account (Broke1st-Rich2nd, created Nov 27, 2026) is 8 days old.
4. **SolFaucet**: relays the same closed public RPC faucet (410 Gone),
   points back to faucet.solana.com.
5. **DevnetFaucet.org**: works for others (20 SOL drops visible) but
   requires GitHub sign-in — same too-new wall, and signing in was not
   attempted.
6. **Proof-of-work faucet (devnet-pow)**: installed Rust 1.100.1 +
   1.75.0, Solana CLI 1.18.26, built devnet-pow 0.1.4 from source
   (13m54s) — then found it **cannot start**: it first requests a 1 SOL
   airdrop for claim fees (public RPC airdrop closed, 410), the target
   PoW faucet holds 0 SOL (RPC-verified), and the only funded faucets pay
   less than the claim fee. Dead, not slow. Full log:
   `scripts/pow-mine-20261206.log`.
7. **QuickNode / Alchemy faucets**: need a small mainnet balance the
   fresh builder wallet doesn't have — not usable as-is.

## What was parked (not deleted)

- `src/AppOnChain.parked.tsx` — the prediction-market UI (was `App.tsx`).
- `src/pm-amm-helpers.ts`, `src/burner.ts`, `src/useBurnerWallet.ts`,
  `src/markets.ts`, `src/markets.json` — pm-AMM integration, untouched.
- `scripts/` — `common/quickstart/create-markets/resolver/retry-faucet/
  signal/quotes.cjs`, plus the devnet keypair (`devnet-wallet.json`,
  gitignored, 0600). If devnet SOL ever becomes available, the on-chain
  app is one rename away (`AppOnChain.parked.tsx` → `App.tsx`).

## What changed

- **App**: the paper terminal (`src/App.tsx` + `src/paper.ts`). Same UI
  shell (dark theme, cards, panels), same signal module (`src/signal.ts`
  reused for the display), same v2 rules as the paper simulator.
- **Feed**: Binance spot public API (`data-api.binance.vision`) for 30m
  candles + live price, CoinGecko fallback. The old UI's OKX browser
  fetch is CORS-blocked (OKX returns no `Access-Control-Allow-Origin` —
  verified Dec 6), so it would have failed silently for visitors; the
  terminal uses the feed a static page actually can. Binance futures
  (`fapi.binance.com`) returns 451 geo-blocked from this VM and is not
  used. Funding rates are attempted from OKX best-effort and usually
  unavailable in-browser — those trades close as `funding_unknown`,
  exactly the sim's rule.
- **No wallet, no backend**: the terminal runs from a static deploy.
  State lives in the visitor's `localStorage` (`signalmarkets-paper-v1`).

## Deltas vs the sim (honest list)

- Feed is Binance **spot** candles, not OKX **perp** candles. Same rules,
  different feed; perp/spot 30m closes differ by basis noise only.
- Funding uses the **current-period** OKX rate as a proxy for past
  settlements; the sim uses realised funding history. When the rate is
  unfetchable (the normal browser case), funding is 0 + `fundingUnknown`.
- The sim's Time Machine (Monte Carlo base rate) is **not** ported — it
  was validated as not separating winners from losers (corr −0.24, n=9)
  and is report-only in the sim anyway.
- The sim's CVD term is not in the terminal's seed (the CVD observer log
  lives on the builder machine); the terminal shows the candle-derived
  score, same as the old UI's browser panel did.
- Manual "practice" trades are offered alongside signal trades, clearly
  labelled `practice` in the journal — same exit machinery, no setup
  conditions. A judge with no live signal still has something to click.

## What stays Harry's steps

Register on hackathons.solana.com; create the public GitHub repo; deploy
the static build; record the video; final submit before Wed Dec 9 04:00
WIB. Nothing in this pivot touches those, and nothing here spends money
or signs anything.
