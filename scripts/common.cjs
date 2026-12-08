/**
 * SignalMarkets — shared devnet constants + signing-client factory.
 * Devnet only, test money only. Never reuse these keys on mainnet.
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { marketState } = require("./quotes.cjs"); // exact quotes live in quotes.cjs

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mock USDC (mUSDC), 6 dp
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const APP_URL = "https://pm-amm-devnet.vercel.app";
const WALLET_FILE = process.env.WALLET || path.join(__dirname, "devnet-wallet.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * HTTP-only transaction confirmation.
 * Why: on this VM the @solana/web3.js websocket path fails (the egress
 * proxy breaks wss), so the stock confirmTransaction falls back to a
 * 30s poll and times out on slow devnet blocks. Polling
 * getSignatureStatuses over HTTPS works (verified live), so confirm
 * that way with a generous timeout. Throws on tx error or timeout.
 */
async function confirmTx(conn, sigOrObj, timeoutMs = 180000) {
  const sig = typeof sigOrObj === "string" ? sigOrObj : sigOrObj.signature;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const st = res && res.value && res.value[0];
    if (st) {
      if (st.err) throw new Error(`tx ${sig} failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
        return { context: { slot: st.slot }, value: st };
      }
    }
    if (Date.now() > deadline) {
      throw new Error(`tx ${sig} not confirmed after ${timeoutMs / 1000}s (check Solscan; outcome unknown)`);
    }
    await sleep(2000);
  }
}

/** Replace the websocket-based confirmTransaction on one Connection. */
function patchConnection(conn) {
  conn.confirmTransaction = async (sig, _commitment) => confirmTx(conn, sig);
  return conn;
}

function loadWallet() {
  if (fs.existsSync(WALLET_FILE)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)));
  fs.chmodSync(WALLET_FILE, 0o600);
  console.log(`created ${WALLET_FILE} (devnet only — never reuse on mainnet)`);
  return kp;
}

function makeClient(conn, kp) {
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

// marketState is imported from ./quotes.cjs above and re-exported below.
const solscan = (addr) => `https://solscan.io/account/${addr}?cluster=devnet`;
const solscanTx = (sig) => `https://solscan.io/tx/${sig}?cluster=devnet`;

module.exports = {
  RPC, PROGRAM_ID, USDC_MINT, FAUCET_URL, APP_URL, WALLET_FILE,
  LAMPORTS_PER_SOL, sleep, loadWallet, makeClient, marketState, solscan, solscanTx,
  confirmTx, patchConnection,
  Connection, Keypair, PublicKey,
};
