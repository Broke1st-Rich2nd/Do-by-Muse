/**
 * SignalMarkets — create the launch markets from the builder wallet.
 *
 * Markets (all binary, 50 mUSDC starting liquidity each):
 *   1. BTC 24h — "Will BTC close above $<strike> at 00:00 UTC?"
 *   2. SOL 24h — same shape
 *   3. BTC 1h sprint — "Will BTC be above $<strike> in 1 hour?"
 *   4. BTC 10-min demo — "Demo: will BTC be above $<strike> in 10 min?"
 *      (so a judge can watch create → trade → resolve → claim end to end)
 *
 * Strikes = live OKX price at creation (BTC nearest $500, SOL nearest $1).
 * Opening YES probability = the live signal seed (scripts/signal.cjs);
 * if the signal feed is down the market seeds at 5000 and says so.
 *
 * Writes app/src/markets.json (the frontend registry) and a dated log.
 * Needs devnet SOL (~0.05 per market) + 200 mUSDC in the builder wallet.
 * Fails loudly if funds are short — it never mints, borrows or fakes.
 *
 * Usage: node create-markets.cjs [--demo-only]
 * Devnet only. Test money only.
 */
const fs = require("fs");
const path = require("path");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const C = require("./common.cjs");
const { getSignal, fetchOkxPrice } = require("./signal.cjs");

const REGISTRY_PATH = path.join(__dirname, "..", "src", "markets.json");
const ORACLE_STATUS_PATH = path.join(__dirname, "..", "public", "oracle-status.json");

const roundStrike = (price, step) => Math.round(price / step) * step;

function nextMidnightUtcSecs() {
  const nowMs = Date.now();
  const d = new Date();
  let next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
  let secs = Math.floor((next - nowMs) / 1000);
  if (secs < 3600) {
    next += 86400_000;
    secs += 86400; // too close to midnight: use the following one
  }
  return { endTs: Math.floor(next / 1000), durationSecs: secs };
}

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(C.USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
  }
}

async function main() {
  const demoOnly = process.argv.includes("--demo-only");
  const conn = C.patchConnection(new C.Connection(C.RPC, "confirmed"));
  const kp = C.loadWallet();
  const client = C.makeClient(conn, kp);

  const sol = (await conn.getBalance(kp.publicKey)) / C.LAMPORTS_PER_SOL;
  const usdc = await usdcBalance(conn, kp.publicKey);
  console.log(`builder ${kp.publicKey.toBase58()} — ${sol.toFixed(3)} SOL · ${usdc} mUSDC`);
  const plan = demoOnly ? 1 : 4;
  if (sol < 0.05 * plan) throw new Error(`need ~${0.05 * plan} SOL to create ${plan} market(s), have ${sol.toFixed(3)} — get devnet SOL first`);
  if (usdc < 50 * plan) throw new Error(`need ${50 * plan} mUSDC liquidity, have ${usdc} — claim the faucet first`);

  const [btcPrice, solPrice] = await Promise.all([fetchOkxPrice("BTC"), fetchOkxPrice("SOL")]);
  const [btcSig, solSig] = await Promise.all([getSignal("BTC"), getSignal("SOL")]);
  console.log(`live: BTC $${btcPrice} (seed ${btcSig.seedBps} — ${btcSig.note})`);
  console.log(`live: SOL $${solPrice} (seed ${solSig.seedBps} — ${solSig.note})`);

  const btcStrike = roundStrike(btcPrice, 500);
  const solStrike = roundStrike(solPrice, 1);
  const midnight = nextMidnightUtcSecs();
  const nowSecs = Math.floor(Date.now() / 1000);

  const defs = demoOnly
    ? [
        {
          symbol: "BTC", name: `Demo: will BTC be above $${btcStrike.toLocaleString()} in 10 min?`,
          strike: btcStrike, durationSecs: 600, endTs: nowSecs + 600, seed: btcSig,
        },
      ]
    : [
        {
          symbol: "BTC", name: `Will BTC close above $${btcStrike.toLocaleString()} at 00:00 UTC?`,
          strike: btcStrike, durationSecs: midnight.durationSecs, endTs: midnight.endTs, seed: btcSig,
        },
        {
          symbol: "SOL", name: `Will SOL close above $${solStrike} at 00:00 UTC?`,
          strike: solStrike, durationSecs: midnight.durationSecs, endTs: midnight.endTs, seed: solSig,
        },
        {
          symbol: "BTC", name: `Will BTC be above $${btcStrike.toLocaleString()} in 1 hour?`,
          strike: btcStrike, durationSecs: 3600, endTs: nowSecs + 3600, seed: btcSig,
        },
        {
          symbol: "BTC", name: `Demo: will BTC be above $${btcStrike.toLocaleString()} in 10 min?`,
          strike: btcStrike, durationSecs: 600, endTs: nowSecs + 600, seed: btcSig,
        },
      ];

  const created = [];
  for (const d of defs) {
    if (d.name.length > 64) throw new Error(`market name too long (${d.name.length} bytes): ${d.name}`);
    console.log(`creating: ${d.name} (seed ${d.seed.seedBps}, ${d.durationSecs}s, 50 mUSDC)…`);
    const { marketId, marketPda } = await client.send.createMarket({
      name: d.name,
      durationSecs: d.durationSecs,
      initialPriceBps: d.seed.seedBps,
      depositUsdc: 50,
    });
    const m = await client.fetchMarket(new C.PublicKey(marketPda));
    const state = C.marketState(m);
    console.log(`  -> marketId ${marketId} PDA ${marketPda} — YES ${(state.price * 100).toFixed(1)}%`);
    console.log(`     ${C.solscan(marketPda)}`);
    console.log(`     open: ${C.APP_URL}/market/${marketId}`);
    created.push({
      marketId,
      marketPda,
      symbol: d.symbol,
      name: d.name,
      strike: d.strike,
      endTs: d.endTs,
      seedBps: d.seed.seedBps,
      seedScore: d.seed.score ?? 0,
      seedNote: d.seed.note,
      liquidityUsdc: 50,
    });
  }

  const registry = {
    generated: new Date().toISOString(),
    builderWallet: kp.publicKey.toBase58(),
    markets: created,
  };
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2));
  console.log(`wrote ${REGISTRY_PATH}`);

  const statusPath = ORACLE_STATUS_PATH;
  fs.mkdirSync(path.dirname(statusPath), { recursive: true });
  const earliestEnd = Math.min(...created.map((m) => m.endTs));
  fs.writeFileSync(
    statusPath,
    JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        lastRun: null,
        nextResolution: new Date(earliestEnd * 1000).toISOString(),
        lastSettlement: null,
        resolvedCount: 0,
      },
      null,
      2,
    ),
  );
  console.log(`wrote ${statusPath}`);
  console.log(JSON.stringify(registry, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
