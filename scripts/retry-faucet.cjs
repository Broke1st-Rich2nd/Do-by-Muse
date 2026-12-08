/**
 * SignalMarkets — one-shot faucet retry (NO loop).
 * The pm-AMM faucet allows 1 claim per wallet per hour. The builder wallet
 * claimed at ~22:38 WIB on Dec 5 and the faucet's SOL reserve was empty
 * (sol: 0, solSkipped: "reserve"). This script makes ONE claim after the
 * hourly window and, only if it returns devnet SOL, runs the quickstart
 * (create a test market + buy YES). If the reserve is still empty it
 * exits 0 with a plain message — it never loops or spams the faucet.
 *
 * Usage: node retry-faucet.cjs   (run once, after the 1h window)
 */
const { spawn } = require("child_process");
const C = require("./common.cjs");

async function main() {
  const kp = C.loadWallet();
  console.log(`builder wallet ${kp.publicKey.toBase58()}`);
  const res = await fetch(C.FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log(`faucet ${res.status}: ${body.error || JSON.stringify(body)} — no retry, wait for the next window.`);
    return;
  }
  console.log(`faucet ok: ${body.amount} mUSDC, sol=${body.sol ?? 0} ${body.solSkipped ? `(solSkipped: ${body.solSkipped})` : ""} sig=${body.signature}`);
  const sol = Number(body.sol || 0);
  if (sol < 0.05) {
    console.log("faucet SOL reserve still empty — market creation still blocked. Next options: browser faucet at https://faucet.solana.com or wait for the reserve to refill.");
    return;
  }
  const conn = C.patchConnection(new C.Connection(C.RPC, "confirmed"));
  await C.confirmTx(conn, body.signature);
  console.log("faucet tx confirmed — running quickstart (test market + YES buy)…");
  const child = spawn("node", ["quickstart.cjs"], { cwd: __dirname, stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((e) => { console.error(e); process.exit(1); });
