/**
 * PARKED — Dec 6, 2026 (pivot to the paper terminal, see PIVOT-NOTE.md).
 * The on-chain prediction-market UI: kept in the repo, not bundled, not
 * deleted. It needs devnet SOL for the builder wallet and for visitors'
 * burner wallets, and every faucet route is dead (pm-AMM reserve empty,
 * public RPC airdrop closed 410, faucet.solana.com Turnstile rejected in
 * cloud browsers, GitHub too new, PoW faucet empty + needs a closed
 * airdrop to start). If devnet SOL ever becomes available, this file is
 * the on-chain app again — rename back to App.tsx and rebuild.
 *
 * SignalMarkets — one-page prediction-market app on the PREDICT pm-AMM.
 *
 * A judge with no wallet installed lands here, gets a funded devnet burner
 * wallet in one tap (no popups), and can buy YES/NO on BTC/SOL direction
 * markets whose opening prices were seeded by a perp-signal system.
 *
 * Devnet only. Test money only — nothing here has real value.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import type { MarketAccount } from "@pm-amm/sdk";
import { fetchMarkets, marketState, minOutput, quoteSwap } from "./pm-amm-helpers";
import { useBurnerWallet } from "./useBurnerWallet";

type Burner = ReturnType<typeof useBurnerWallet>;
import { DEVNET } from "./burner";
import { REGISTRY } from "./markets";
import type { MarketMeta } from "./markets";
import { computeSignal } from "./signal";
import type { SignalDetail } from "./signal";
import { fetchOkxCandles, fetchPrice } from "./price";

const SOLSCAN = (addr: string) => `https://solscan.io/account/${addr}?cluster=devnet`;
const SHORT = (addr: string) => `${addr.slice(0, 4)}…${addr.slice(-4)}`;
const fmtUsd = (n: number, dp = 0) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: dp });
const fmtPct = (p: number) => `${(p * 100).toFixed(1)}%`;

function countdown(secondsLeft: number): string {
  if (secondsLeft <= 0) return "ended";
  const h = Math.floor(secondsLeft / 3600);
  const m = Math.floor((secondsLeft % 3600) / 60);
  const s = secondsLeft % 60;
  if (h > 0) return `${h}h ${m}m left`;
  if (m > 0) return `${m}m ${s}s left`;
  return `${s}s left`;
}

interface OracleStatus {
  updatedAt: string;
  lastRun: string | null;
  nextResolution: string | null;
  lastSettlement: { symbol: string; endTs: number; price: number; source: string } | null;
  resolvedCount: number;
}

type PositionMap = Record<string, number>; // `${pda}:${"yes"|"no"}` -> raw 6-dp amount

function MarketCard({
  meta,
  account,
  positions,
  burner,
  onTraded,
}: {
  meta: MarketMeta;
  account: MarketAccount | null;
  positions: PositionMap;
  burner: Burner;
  onTraded: () => void;
}) {
  const { client, status, balances, refresh, publicKey } = burner;
  const [amount, setAmount] = useState(5);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const marketPk = useMemo(() => new PublicKey(meta.marketPda), [meta.marketPda]);

  const st = account ? marketState(account) : null;
  const yesBal = positions[`${meta.marketPda}:yes`] ?? 0;
  const noBal = positions[`${meta.marketPda}:no`] ?? 0;
  const live = st !== null && !st.resolved && !st.expired;

  const quoteFor = useCallback(
    (dir: "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc", rawIn: number) => {
      if (!account || rawIn <= 0) return null;
      try {
        return quoteSwap(account, dir, rawIn);
      } catch {
        return null;
      }
    },
    [account],
  );

  const buyQuote = live ? quoteFor("usdcToYes", amount * 1_000_000) : null;
  const buyNoQuote = live ? quoteFor("usdcToNo", amount * 1_000_000) : null;

  async function doSwap(
    label: string,
    dir: "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc",
    rawIn: number,
  ) {
    if (!client || !account) return;
    const q = quoteFor(dir, rawIn);
    if (!q) {
      setMsg("No quote — market may have just expired.");
      return;
    }
    setBusy(label);
    setMsg(null);
    try {
      const sig = await client.send.swap(marketPk, dir, rawIn, minOutput(q));
      setMsg(`Done — tx ${sig.slice(0, 12)}… (Solscan link in the footer of this card)`);
      onTraded();
      void refresh();
    } catch (e) {
      // Show the full message: Anchor error codes (e.g. SlippageExceeded)
      // are what you need when a devnet trade fails.
      const detail = e instanceof Error ? e.message : String(e);
      setMsg(`Trade failed: ${detail.slice(0, 300)}`);
    } finally {
      setBusy(null);
    }
  }

  async function doClaim() {
    if (!client) return;
    setBusy("claim");
    setMsg(null);
    try {
      const sig = await client.send.claimWinnings(marketPk);
      setMsg(`Claimed — tx ${sig.slice(0, 12)}…`);
      onTraded();
      void refresh();
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      setMsg(`Claim failed: ${detail.slice(0, 300)}`);
    } finally {
      setBusy(null);
    }
  }

  // Tradeability is about actual balances, not the funding flow's status
  // flag: the faucet tx can confirm slowly while the funds already landed.
  const canTrade = !!client && !!publicKey && (balances?.usdc ?? 0) >= 1;
  const winningBal = st?.winner === "yes" ? yesBal : st?.winner === "no" ? noBal : 0;

  return (
    <article className="card">
      <header>
        <span className={`sym ${meta.symbol}`}>{meta.symbol}</span>
        <span className="strike">strike {fmtUsd(meta.strike, meta.symbol === "BTC" ? 0 : 2)}</span>
      </header>
      <h2>{meta.name}</h2>
      <p className="seed">
        Seeded {fmtPct(meta.seedBps / 10000)} YES by the signal system ({meta.seedNote})
      </p>
      {st ? (
        <div className="prices">
          <div>
            <span className="yes">YES</span>
            <strong>{fmtPct(st.price)}</strong>
          </div>
          <div>
            <span className="no">NO</span>
            <strong>{fmtPct(1 - st.price)}</strong>
          </div>
          <div className="count">{st.resolved ? `resolved: ${st.winner?.toUpperCase()} won` : countdown(st.secondsLeft)}</div>
        </div>
      ) : (
        <p className="muted">Reading this market from devnet…</p>
      )}

      {live && (
        <div className="trade">
          <div className="amounts">
            {[1, 5, 10].map((a) => (
              <button key={a} className={amount === a ? "on" : ""} onClick={() => setAmount(a)}>
                {a} mUSDC
              </button>
            ))}
          </div>
          <div className="quotes">
            <span>
              {amount} mUSDC → ~{buyQuote ? (buyQuote.out / 1_000_000).toFixed(2) : "—"} YES
            </span>
            <span>
              {amount} mUSDC → ~{buyNoQuote ? (buyNoQuote.out / 1_000_000).toFixed(2) : "—"} NO
            </span>
          </div>
          <div className="actions">
            <button
              className="buy-yes"
              disabled={!canTrade || busy !== null}
              onClick={() => void doSwap("buyYes", "usdcToYes", amount * 1_000_000)}
            >
              {busy === "buyYes" ? "…" : "Buy YES"}
            </button>
            <button
              className="buy-no"
              disabled={!canTrade || busy !== null}
              onClick={() => void doSwap("buyNo", "usdcToNo", amount * 1_000_000)}
            >
              {busy === "buyNo" ? "…" : "Buy NO"}
            </button>
          </div>
          {status !== "ready" && (
            <p className="muted">
              Wallet status: {status}
              {balances ? ` — ${balances.usdc.toFixed(0)} mUSDC · ${balances.sol.toFixed(3)} SOL` : ""}. Trading
              unlocks once your balance shows.
            </p>
          )}
        </div>
      )}

      {(yesBal > 0 || noBal > 0) && (
        <div className="positions">
          <span>
            Your position: {yesBal > 0 ? `${(yesBal / 1_000_000).toFixed(2)} YES` : ""}{" "}
            {noBal > 0 ? `${(noBal / 1_000_000).toFixed(2)} NO` : ""}
          </span>
          {live && (
            <>
              {yesBal > 0 && (
                <button disabled={busy !== null} onClick={() => void doSwap("sellYes", "yesToUsdc", yesBal)}>
                  Sell YES
                </button>
              )}
              {noBal > 0 && (
                <button disabled={busy !== null} onClick={() => void doSwap("sellNo", "noToUsdc", noBal)}>
                  Sell NO
                </button>
              )}
            </>
          )}
          {st?.resolved && winningBal > 0 && (
            <button className="claim" disabled={busy !== null} onClick={() => void doClaim()}>
              {busy === "claim" ? "…" : `Claim ${(winningBal / 1_000_000).toFixed(2)} mUSDC`}
            </button>
          )}
        </div>
      )}

      {msg && <p className="msg">{msg}</p>}
      <footer>
        <a href={SOLSCAN(meta.marketPda)} target="_blank" rel="noreferrer">
          Market on Solscan
        </a>
        <span className="muted"> · liquidity {meta.liquidityUsdc} mUSDC · ends {new Date(meta.endTs * 1000).toUTCString()}</span>
      </footer>
      {balances && (
        <p className="muted wallet-line">
          Your burner: {SHORT(publicKey?.toBase58() ?? "")} · {balances.usdc.toFixed(0)} mUSDC ·{" "}
          {balances.sol.toFixed(3)} SOL
        </p>
      )}
    </article>
  );
}

function SignalPanel() {
  const [signals, setSignals] = useState<Record<string, SignalDetail | null>>({});
  const [prices, setPrices] = useState<Record<string, { price: number; source: string }>>({});
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [btcCandles, solCandles, btcPrice, solPrice] = await Promise.all([
        fetchOkxCandles("BTC"),
        fetchOkxCandles("SOL"),
        fetchPrice("BTC"),
        fetchPrice("SOL"),
      ]);
      // The browser panel shows the candle-derived components only; the
      // open-signal term is 0 here (the watcher state lives on the builder
      // machine and was included when each market was seeded — see README).
      setSignals({
        BTC: computeSignal("BTC", btcCandles, 0),
        SOL: computeSignal("SOL", solCandles, 0),
      });
      setPrices({ BTC: btcPrice, SOL: solPrice });
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 60_000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <section className="panel">
      <h2>Why these prices? The signal behind the seed</h2>
      <p>
        Every market opens at the probability the perp-signal system implies — not a flat 50%. The score is
        transparent: <code>5000 + score × 750</code> basis points, score clamped to ±2 from EMA50 trend,
        EMA9/EMA21 momentum, RSI position and direction, plus an open-signal term when a LONG/SHORT is live.
      </p>
      {err && <p className="msg">Live signal feed unavailable ({err}) — markets were seeded from the last good read.</p>}
      <div className="sig-grid">
        {(["BTC", "SOL"] as const).map((sym) => {
          const s = signals[sym];
          const p = prices[sym];
          return (
            <div key={sym} className="sig">
              <strong>{sym}</strong>{" "}
              {p && <span>{fmtUsd(p.price, sym === "BTC" ? 0 : 2)} <em>({p.source})</em></span>}
              {s ? (
                <ul>
                  <li>RSI(14) {s.rsi} {s.rsiRising ? "rising" : "falling"}</li>
                  <li>{s.aboveEma50 ? "above" : "below"} EMA50 · EMA9 {s.ema9Above21 ? ">" : "<"} EMA21</li>
                  <li>Watcher signal: {s.signal ?? "none"} · score {s.score} → seed {fmtPct(s.seedBps / 10000)}</li>
                  <li className="muted">{s.note}</li>
                </ul>
              ) : (
                <p className="muted">Loading 30m candles…</p>
              )}
            </div>
          );
        })}
      </div>
      <p className="muted">
        Rules: 30m candles, RSI oversold ≤30 / overbought ≥70 in the last 10, EMA9×EMA21 cross in the last 3,
        EMA50 filter, TP1/2/3 thirds exits, trailing stop, 24h cool-off after 3 straight losses. Backtest note:
        +13.6R over 7 months on the same rules — promising, not proven (see README).
      </p>
    </section>
  );
}

function OraclePanel() {
  const [status, setStatus] = useState<OracleStatus | null>(null);
  useEffect(() => {
    fetch("/oracle-status.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setStatus(j as OracleStatus | null))
      .catch(() => setStatus(null));
  }, []);
  return (
    <section className="panel">
      <h2>Oracle resolver — no trust-me resolution</h2>
      <p>
        pm-AMM markets resolve manually by their creator. SignalMarkets resolves by price: when a market ends,
        an off-chain resolver fetches the settlement price from the OKX public feed (same source as the signals —
        the 1m candle closing at expiry) and calls <code>resolveMarket</code> on-chain. The settlement price is
        published with every resolution, so anyone can check it.
      </p>
      {status ? (
        <ul>
          <li>Last resolver run: {status.lastRun ?? "never"}</li>
          <li>Next resolution: {status.nextResolution ?? "no market ended yet"}</li>
          <li>Markets resolved: {status.resolvedCount}</li>
          {status.lastSettlement && (
            <li>
              Last settlement: {status.lastSettlement.symbol} @{" "}
              {fmtUsd(status.lastSettlement.price, status.lastSettlement.symbol === "BTC" ? 0 : 2)} (
              {status.lastSettlement.source})
            </li>
          )}
        </ul>
      ) : (
        <p className="muted">Resolver status not published yet — it appears here after the first run.</p>
      )}
      <p className="muted">Status updated {status?.updatedAt ?? "—"}. Resolver code: scripts/resolver.cjs in the repo.</p>
    </section>
  );
}

export function App() {
  const burner = useBurnerWallet();
  const { status: burnerStatus, error: burnerError, publicKey, balances, reset } = burner;
  const readOnly = useMemo(() => {
    const conn = new Connection(DEVNET.rpc, "confirmed");
    const provider = new AnchorProvider(conn, new Wallet(Keypair.generate()), { commitment: "confirmed" });
    return { conn, client: PmAmmClient.fromProvider(provider, DEVNET.programId, DEVNET.usdcMint) };
  }, []);
  const [accounts, setAccounts] = useState<(MarketAccount | null)[]>([]);
  const [positions, setPositions] = useState<PositionMap>({});
  const [tick, setTick] = useState(0);
  const pdas = useMemo(() => REGISTRY.markets.map((m) => new PublicKey(m.marketPda)), []);
  const timer = useRef<number | null>(null);

  const refreshMarkets = useCallback(async () => {
    if (pdas.length === 0) return;
    try {
      setAccounts(await fetchMarkets(readOnly.client, pdas));
    } catch {
      // devnet RPC is rate-limited; the next 15s poll retries.
    }
  }, [pdas, readOnly.client]);

  const refreshPositions = useCallback(async () => {
    if (!publicKey) return;
    const next: PositionMap = {};
    for (const meta of REGISTRY.markets) {
      const marketPk = new PublicKey(meta.marketPda);
      for (const side of ["yes", "no"] as const) {
        try {
          const mint = side === "yes" ? readOnly.client.yesMint(marketPk) : readOnly.client.noMint(marketPk);
          const ata = getAssociatedTokenAddressSync(mint, publicKey);
          const bal = await readOnly.conn.getTokenAccountBalance(ata);
          next[`${meta.marketPda}:${side}`] = Number(bal.value.amount);
        } catch {
          next[`${meta.marketPda}:${side}`] = 0;
        }
      }
    }
    setPositions(next);
  }, [publicKey, readOnly]);

  useEffect(() => {
    void refreshMarkets();
    timer.current = window.setInterval(() => {
      if (!document.hidden) {
        void refreshMarkets();
        setTick((t) => t + 1);
      }
    }, 15_000);
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current);
    };
  }, [refreshMarkets]);

  useEffect(() => {
    void refreshPositions();
  }, [refreshPositions, tick]);

  return (
    <main>
      <header className="hero">
        <h1>SignalMarkets</h1>
        <p className="tagline">
          BTC / SOL direction markets, priced by the PREDICT pm-AMM on Solana devnet — and seeded by a
          perp-signal system, not a coin flip.
        </p>
        <p className="devnet-badge">
          Solana devnet · test money only (mUSDC) · nothing here has real value ·{" "}
          <a href="https://predict-pm-amm.dev" target="_blank" rel="noreferrer">
            pm-AMM docs
          </a>{" "}
          ·{" "}
          <a href={SOLSCAN(REGISTRY.builderWallet)} target="_blank" rel="noreferrer">
            builder wallet
          </a>
        </p>
        <p className="wallet-line">
          {burnerStatus === "ready" && publicKey
            ? `Your one-tap wallet: ${SHORT(publicKey.toBase58())} · ${balances?.usdc.toFixed(0) ?? "…"} mUSDC · ${balances?.sol.toFixed(3) ?? "…"} SOL`
            : burnerStatus === "error"
              ? `Wallet setup failed: ${burnerError ?? "unknown"} — the devnet faucet may be out of SOL; retry in a bit.`
              : `Setting up your one-tap wallet… (${burnerStatus})`}
          {" "}
          <button className="linklike" onClick={() => reset()}>
            new wallet
          </button>
        </p>
      </header>

      {REGISTRY.markets.length === 0 ? (
        <section className="panel">
          <h2>Markets are being created on devnet</h2>
          <p>
            The builder wallet is funded and the markets are created by scripts/create-markets.cjs. This page
            will list them as soon as they exist — check back shortly.
          </p>
        </section>
      ) : (
        <section className="grid">
          {REGISTRY.markets.map((meta, i) => (
            <MarketCard
              key={meta.marketPda}
              meta={meta}
              account={accounts[i] ?? null}
              positions={positions}
              burner={burner}
              onTraded={() => {
                void refreshMarkets();
                void refreshPositions();
              }}
            />
          ))}
        </section>
      )}

      <SignalPanel />
      <OraclePanel />

      <section className="panel">
        <h2>How it works</h2>
        <ol>
          <li>You arrive → a burner wallet is created in your browser and funded with 1,000 test mUSDC.</li>
          <li>Each market asks one question (e.g. “Will BTC close above $X at 00:00 UTC?”) and opens at the YES probability the signal system implies.</li>
          <li>You buy YES or NO; the pm-AMM reprices instantly. Sell back any time before expiry.</li>
          <li>At expiry the oracle resolver settles from the OKX public price and the winners claim 1 mUSDC per winning token, on-chain.</li>
        </ol>
        <p className="muted">
          Built for the Solana Foundation Perps and Prediction Markets hackathon (Dec 2026). Engine: PREDICT
          pm-AMM (program GV1F…TwN16y, devnet). Signal system: 30m RSI/EMA rules with EMA50 filter, TP thirds,
          trailing stops and a 24h cool-off — the same rules behind a $1,000 paper-trading simulator. Code and
          seed formula: public repo linked in the hackathon submission.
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
