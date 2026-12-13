// Pure policy evaluation: positions in, rules with evidence out.
export const STABLES = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
]);
export const SOL = "So11111111111111111111111111111111111111112";

// A constant-product pool moves the price about 2% when a sale is ~1% of its total reserve.
export const EXIT_SHARE_OF_RESERVE = 0.01;

export function positions({ lamports, tokens }, solQuote, prices) {
  const rows = [];
  if (lamports > 0) {
    const amount = lamports / 1e9;
    rows.push({ mint: SOL, symbol: "SOL", amount, usd: amount * solQuote.usd, exitUsd: amount * solQuote.usd, change24h: solQuote.change24h, priced: true, stable: false });
  }
  for (const t of tokens) {
    const p = prices.get(t.mint);
    if (t.mint === SOL) continue; // wrapped SOL is counted with SOL below
    if (!p) { rows.push({ mint: t.mint, symbol: null, amount: t.amount, usd: 0, exitUsd: 0, change24h: null, priced: false, stable: false }); continue; }
    const usd = t.amount * p.usd;
    const stable = STABLES.has(t.mint);
    rows.push({
      mint: t.mint, symbol: p.symbol, amount: t.amount, usd,
      exitUsd: stable ? usd : Math.min(usd, p.reserveUsd * EXIT_SHARE_OF_RESERVE),
      reserveUsd: p.reserveUsd, change24h: p.change24h, priced: true, stable, pool: p.pool,
    });
  }
  const wsol = tokens.find((t) => t.mint === SOL);
  if (wsol) {
    const sol = rows.find((r) => r.mint === SOL) || rows[rows.push({ mint: SOL, symbol: "SOL", amount: 0, usd: 0, exitUsd: 0, change24h: solQuote.change24h, priced: true, stable: false }) - 1];
    sol.amount += wsol.amount;
    sol.usd = sol.exitUsd = sol.amount * solQuote.usd;
  }
  return rows.sort((a, b) => b.usd - a.usd);
}

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function evaluate(rows, policy) {
  const total = rows.reduce((s, r) => s + r.usd, 0);
  const exit = rows.reduce((s, r) => s + r.exitUsd, 0);
  const stables = rows.filter((r) => r.stable).reduce((s, r) => s + r.usd, 0);
  const largest = rows.filter((r) => r.priced)[0];
  const label = (r) => r.symbol || `${r.mint.slice(0, 4)}…`;
  const totals = { totalUsd: round(total), exitUsd: round(exit), stableUsd: round(stables) };
  const rules = [];

  const runway = stables / policy.monthlyUsd;
  rules.push({ id: "runway", title: "Stablecoin runway", breached: runway < policy.minRunwayMonths,
    actual: round(runway), threshold: policy.minRunwayMonths, unit: "months",
    evidence: { stableUsd: round(stables), monthlyUsd: policy.monthlyUsd, runwayMonths: round(runway) } });

  const share = total > 0 && largest ? (100 * largest.usd) / total : 0;
  rules.push({ id: "concentration", title: "Largest single asset", breached: share > policy.maxAssetPercent,
    actual: round(share, 1), threshold: policy.maxAssetPercent, unit: "% of priced value",
    evidence: { asset: largest ? label(largest) : null, assetUsd: round(largest?.usd || 0), totalUsd: round(total), sharePercent: round(share, 1) } });

  const illiquid = total > 0 ? (100 * (total - exit)) / total : 0;
  const worst = rows.filter((r) => r.usd - r.exitUsd > 0).sort((a, b) => (b.usd - b.exitUsd) - (a.usd - a.exitUsd)).slice(0, 3);
  rules.push({ id: "liquidity", title: "Value that can't be sold near the market price", breached: illiquid > policy.maxIlliquidPercent,
    actual: round(illiquid, 1), threshold: policy.maxIlliquidPercent, unit: "% of priced value",
    evidence: { totalUsd: round(total), exitUsd: round(exit), illiquidPercent: round(illiquid, 1),
      largestGaps: worst.map((r) => ({ asset: label(r), valueUsd: round(r.usd), sellableUsd: round(r.exitUsd), poolReserveUsd: round(r.reserveUsd || 0) })) } });

  const material = rows.filter((r) => r.priced && r.change24h != null && total > 0 && r.usd / total >= policy.materialPercent / 100);
  const falling = material.filter((r) => r.change24h <= -policy.maxDrop24hPercent).sort((a, b) => a.change24h - b.change24h);
  rules.push({ id: "drawdown", title: "Material holding down sharply in 24 hours", breached: falling.length > 0,
    actual: falling.length ? round(falling[0].change24h, 1) : (material.length ? round(Math.min(...material.map((r) => r.change24h)), 1) : null),
    threshold: -policy.maxDrop24hPercent, unit: "% 24h change",
    evidence: { falling: falling.map((r) => ({ asset: label(r), change24hPercent: round(r.change24h, 1), valueUsd: round(r.usd) })) } });

  const unpriced = rows.filter((r) => !r.priced);
  rules.push({ id: "unpriced", title: "Holdings without a market price", breached: unpriced.length > policy.maxUnpricedTokens,
    actual: unpriced.length, threshold: policy.maxUnpricedTokens, unit: "tokens",
    evidence: { unpricedCount: unpriced.length, mints: unpriced.slice(0, 5).map((r) => r.mint) } });

  return { totals, rules };
}

export const DEFAULT_POLICY = {
  monthlyUsd: 25000,
  minRunwayMonths: 6,
  maxAssetPercent: 50,
  maxIlliquidPercent: 20,
  maxDrop24hPercent: 15,
  materialPercent: 5,
  maxUnpricedTokens: 10,
};
