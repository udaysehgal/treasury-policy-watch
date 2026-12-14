// Solana reads: SOL balance and every SPL / Token-2022 balance, at finalized commitment.
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function rpc(method, params, attempts = 4) {
  const url = process.env.SOLANA_RPC_URL || "https://api.mainnet.solana.com";
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 429 || response.status >= 500) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (body.error) throw new Error(body.error.message);
      return body.result;
    } catch (error) {
      if (attempt >= attempts) throw new Error(`Solana RPC ${method}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
}

export async function holdings(wallet) {
  const [sol, ...programs] = await Promise.all([
    rpc("getBalance", [wallet, { commitment: "finalized" }]),
    ...[TOKEN, TOKEN_2022].map((programId) =>
      rpc("getTokenAccountsByOwner", [wallet, { programId }, { encoding: "jsonParsed", commitment: "finalized" }])),
  ]);
  const byMint = new Map();
  for (const result of programs) {
    for (const { account } of result.value) {
      const info = account.data.parsed.info;
      const raw = BigInt(info.tokenAmount.amount);
      if (raw === 0n) continue;
      const row = byMint.get(info.mint) || { mint: info.mint, raw: 0n, decimals: info.tokenAmount.decimals, accounts: 0 };
      row.raw += raw;
      row.accounts += 1;
      byMint.set(info.mint, row);
    }
  }
  return {
    slot: Math.max(sol.context.slot, ...programs.map((p) => p.context.slot)),
    lamports: sol.value,
    tokens: [...byMint.values()].map((t) => ({ ...t, amount: Number(t.raw) / 10 ** t.decimals, raw: t.raw.toString() })),
  };
}
