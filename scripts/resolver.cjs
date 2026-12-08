/**
 * SignalMarkets — oracle resolver (one pass; use --watch to loop).
 *
 * pm-AMM markets resolve manually by their creator. This resolver is the
 * oracle adapter the kit lists as a hackathon idea: for every market in
 * the registry that has ended and is not yet resolved, it fetches the
 * settlement price — the close of the OKX 1m candle containing the expiry
 * (same public feed the signals use, no keys) — and resolves on-chain:
 *   settlement price > strike  → YES wins
 *   settlement price <= strike → NO wins
 * The settlement price and source are published to public/oracle-status.json
 * so anyone can verify the resolution.
 *
 * Holds the builder devnet keypair from scripts/devnet-wallet.json
 * (gitignored — never commit it, never log it). Devnet only.
 *
 * Usage: node resolver.cjs [--watch]   (--watch: re-check every 60s)
 */
const fs = require("fs");
const path = require("path");
const C = require("./common.cjs");
const { fetchSettlementPrice } = require("./signal.cjs");

const REGISTRY_PATH = path.join(__dirname, "..", "src", "markets.json");
const STATUS_PATH = path.join(__dirname, "..", "public", "oracle-status.json");

function loadStatus() {
  try {
    return JSON.parse(fs.readFileSync(STATUS_PATH, "utf8"));
  } catch {
    return { updatedAt: null, lastRun: null, nextResolution: null, lastSettlement: null, resolvedCount: 0 };
  }
}

function saveStatus(s) {
  fs.mkdirSync(path.dirname(STATUS_PATH), { recursive: true });
  fs.writeFileSync(STATUS_PATH, JSON.stringify({ ...s, updatedAt: new Date().toISOString() }, null, 2));
}

async function runOnce() {
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8"));
  const status = loadStatus();
  const conn = C.patchConnection(new C.Connection(C.RPC, "confirmed"));
  const kp = C.loadWallet();
  const client = C.makeClient(conn, kp);
  const nowSecs = Math.floor(Date.now() / 1000);

  let resolvedCount = status.resolvedCount || 0;
  for (const meta of registry.markets) {
    if (nowSecs < meta.endTs) continue;
    const marketPk = new C.PublicKey(meta.marketPda);
    let m;
    try {
      m = await client.fetchMarket(marketPk);
    } catch (e) {
      console.log(`[${meta.marketId}] fetch failed: ${e.message.split("\n")[0]} — skipping`);
      continue;
    }
    if (m.resolved) continue;
    // Use the on-chain endTs (creation time + duration), not the registry's
    // estimate, so the settlement candle is exact.
    const endTs = m.endTs.toNumber();
    console.log(`[${meta.marketId}] ${meta.name} — ended ${new Date(endTs * 1000).toISOString()}, resolving…`);
    let settlement;
    try {
      settlement = await fetchSettlementPrice(meta.symbol, endTs);
    } catch (e) {
      console.log(`  settlement price unavailable: ${e.message} — will retry next run (never guess)`);
      continue;
    }
    const side = settlement.price > meta.strike ? "yes" : "no";
    console.log(`  settlement ${meta.symbol} $${settlement.price} vs strike $${meta.strike} (${settlement.source}) → ${side.toUpperCase()} wins`);
    try {
      const sig = await client.send.resolveMarket(marketPk, side);
      console.log(`  resolved on-chain: ${C.solscanTx(sig)}`);
      resolvedCount += 1;
      status.lastSettlement = {
        symbol: meta.symbol,
        marketId: meta.marketId,
        endTs: meta.endTs,
        price: settlement.price,
        strike: meta.strike,
        source: settlement.source,
        side,
        tx: sig,
      };
    } catch (e) {
      console.log(`  resolve failed: ${e.message.split("\n")[0]} — will retry next run`);
    }
  }

  const upcoming = registry.markets
    .map((m) => m.endTs)
    .filter((t) => t > nowSecs)
    .sort((a, b) => a - b);
  status.lastRun = new Date().toISOString();
  status.nextResolution = upcoming.length ? new Date(upcoming[0] * 1000).toISOString() : null;
  status.resolvedCount = resolvedCount;
  saveStatus(status);
  console.log(`resolver pass done — resolved total ${resolvedCount}, next ${status.nextResolution ?? "none"}`);
}

async function main() {
  await runOnce();
  if (process.argv.includes("--watch")) {
    console.log("watching every 60s (Ctrl-C to stop)…");
    setInterval(() => {
      runOnce().catch((e) => console.error("watch pass failed:", e.message.split("\n")[0]));
    }, 60_000);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
