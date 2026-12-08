# SignalMarkets — demo video script (target: 60–90 seconds)

Record the screen at 1080p with voiceover. Everything is paper money —
say so on camera in the first 10 seconds.

## 0:00–0:10 — The idea (title cards)
> “Most perp terminals assume you already know what to trade.
> SignalMarkets starts one step earlier: it shows you the signal, the
> plan, and the risk — then lets you take the trade in one tap, with
> paper money.”

Show the landing page: title, “Paper money only · virtual $1,000”,
live BTC/SOL prices.

## 0:10–0:35 — The signal (the core)
> “This is the signal. Same rules as a live paper-trading system:
> 30-minute candles, EMA50 trend, EMA9/EMA21 momentum, RSI, and a
> volatility floor. Right now [BTC/SOL] is [above/below] EMA50 with RSI
> [rising/falling] — so [there's a LONG/SHORT plan on the card / there's
> no trade, and the terminal says why instead of inventing one].”

Point at the RSI / EMA lines and the plan box (entry, SL, TP1/2/3).
If no signal is live, say so on camera — that honesty is the point.

## 0:35–0:60 — One-tap trade (the core demo)
> “One tap. The terminal sizes it at 1% of equity at risk and runs the
> exits itself — thirds at each TP, stop trailing to breakeven after TP1.”

- Click **Open LONG/SHORT (signal)** — or **Practice LONG** if no
  signal is live. Show the position card: entry, stop, TPs, size,
  risk.
- Point at the account bar: equity, P&L, daily risk used, loss streak.
- If a position is already open from an earlier take, show it instead
  and click **Close now at market** to show the journal entry landing
  (net P&L, fees, R multiples).

## 0:60–0:80 — Journal, curve, discipline (the close)
> “Every trade lands in the journal with its R multiple, fees and
> funding. And after three straight losses, the terminal cools off for
> 24 hours — no new trades. The same discipline as the simulator these
> rules come from.”

Show the journal table, the equity curve, and the score line. End card:
repo URL, live demo URL, hackathon name.

> “SignalMarkets: the perps terminal that shows its work. Paper money,
> real rules. Links in the description.”

## If a signal fires mid-recording
Use it: open the signal trade on camera instead of a practice trade,
and say which rule fired (RSI oversold + EMA cross + above EMA50, etc.).

## B-roll / cutaways (if time)
- `src/paper.ts` — the engine (a port of the sim's rules, 34 checks).
- README rules section.
- The parked on-chain code (`src/AppOnChain.parked.tsx`) — one line:
  “the prediction-market version is parked in the repo; the terminal is
  what runs with zero setup.”
