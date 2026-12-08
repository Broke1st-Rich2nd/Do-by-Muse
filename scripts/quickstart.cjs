/**
 * SignalMarkets — checkpoint-1 script (own code, follows the pm-AMM kit pattern).
 *
 * 1. loads (or creates) the builder devnet keypair: ./devnet-wallet.json
 * 2. claims 1,000 mUSDC from the faucet API if the wallet has < 50 mUSDC
 *    (1 claim per wallet per hour — a 429 exits with a message, never loops)
 * 3. requests a public devnet SOL airdrop once if the wallet has < 0.05 SOL
 * 4. creates a binary market (default 600s demo, 50 mUSDC liquidity)
 * 5. buys YES with 5 mUSDC, with a real slippage bound
 * 6. prints market PDA, numeric marketId and Solscan links
 *
 * Usage: node quickstart.cjs [name] [durationSecs] [initialPriceBps] [depositUsdc]
 * Defaults: "SignalMarkets test <ISO>" 600 5000 50
 * Devnet only. Test money only.
 */
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { quoteSwap, minOutput } = require("./quotes.cjs");
const C = require("./common.cjs");

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(C.USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0; // no token account yet
  }
}

async function ensureUsdc(conn, owner) {
  if ((await usdcBalance(conn, owner)) >= 50) return;
  console.log("claiming 1,000 mUSDC from the faucet…");
  const res = await fetch(C.FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: owner.toBase58() }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`faucet ${res.status}: ${body.error || JSON.stringify(body)}`);
    if (res.status === 429) console.error("faucet rate limit: 1 claim per wallet per hour — wait, do not loop.");
    process.exit(1);
  }
  await conn.confirmTransaction(body.signature, "confirmed");
  if (body.sol) console.log(`faucet also sent ${body.sol} devnet SOL`);
}

async function ensureSol(conn, pubkey) {
  const bal = await conn.getBalance(pubkey);
  if (bal >= 0.05 * C.LAMPORTS_PER_SOL) return bal;
  console.log("requesting a devnet SOL airdrop (single attempt)…");
  try {
    const sig = await conn.requestAirdrop(pubkey, 1 * C.LAMPORTS_PER_SOL);
    await C.confirmTx(conn, sig);
  } catch (e) {
    console.error(`airdrop refused (${String(e.message || e).split("\n")[0]}). Get devnet SOL via https://faucet.solana.com, then re-run.`);
    process.exit(1);
  }
  return conn.getBalance(pubkey);
}

async function main() {
  const name = process.argv[2] || `SignalMarkets test ${new Date().toISOString().slice(0, 16)}`;
  const durationSecs = Number(process.argv[3] || 600);
  const initialPriceBps = Number(process.argv[4] || 5000);
  const depositUsdc = Number(process.argv[5] || 50);
  if (durationSecs < 300) throw new Error("markets need duration >= 300s (on-chain rule)");
  if (initialPriceBps < 100 || initialPriceBps > 9900) throw new Error("initialPriceBps must be 100..9900");

  const conn = C.patchConnection(new C.Connection(C.RPC, "confirmed"));
  const kp = C.loadWallet();
  console.log(`wallet ${kp.publicKey.toBase58()}`);
  console.log(`wallet: ${C.solscan(kp.publicKey.toBase58())}`);

  await ensureUsdc(conn, kp.publicKey);
  const sol = await ensureSol(conn, kp.publicKey);
  console.log(`balance ${(sol / C.LAMPORTS_PER_SOL).toFixed(3)} SOL · ${await usdcBalance(conn, kp.publicKey)} mUSDC`);

  const client = C.makeClient(conn, kp);
  const { marketId, marketPda } = await client.send.createMarket({
    name, durationSecs, initialPriceBps, depositUsdc,
  });
  const market = new C.PublicKey(marketPda);
  console.log(`market PDA ${marketPda}`);
  console.log(`market id ${marketId} — open: ${C.APP_URL}/market/${marketId}`);
  console.log(`market: ${C.solscan(marketPda)}`);

  let m = await client.fetchMarket(market);
  const before = C.marketState(m);
  console.log(`YES ${(before.price * 100).toFixed(2)}% at creation`);

  // Buy YES with 5 mUSDC. swap() takes RAW 6-dp units. quoteSwap reproduces
  // the program's swap math with the 2% fee included (see quotes.cjs);
  // minOutput accepts 1% slippage on top.
  const amountIn = 5_000_000;
  const q = quoteSwap(m, "usdcToYes", amountIn);
  const minOut = minOutput(q);
  console.log(`quote: 5 mUSDC -> ${(q.out / 1_000_000).toFixed(4)} YES (fee ${(q.fee / 1_000_000).toFixed(4)}, minOut ${(minOut / 1_000_000).toFixed(4)})`);
  const swapSig = await client.send.swap(market, "usdcToYes", amountIn, minOut);
  console.log(`swap tx: ${C.solscanTx(swapSig)}`);
  await C.sleep(1000);

  m = await client.fetchMarket(market);
  const yesBal = await conn.getTokenAccountBalance(
    getAssociatedTokenAddressSync(client.yesMint(market), kp.publicKey),
  );
  console.log(`bought ${yesBal.value.uiAmountString} YES for 5 mUSDC → YES now ${(C.marketState(m).price * 100).toFixed(2)}%`);
  console.log(`you are this market's authority: resolve it after it ends with client.send.resolveMarket(market, "yes" | "no")`);
  console.log(JSON.stringify({ marketPda, marketId, name, durationSecs, initialPriceBps, depositUsdc, swapSig }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
