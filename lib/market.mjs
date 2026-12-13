// CoinGecko prices for SOL and for every token mint the treasury holds, including long-tail tokens.
const key = process.env.COINGECKO_API_KEY;
const demo = process.env.COINGECKO_API_PLAN === "demo";
const coins = key ? (demo ? "https://api.coingecko.com/api/v3" : "https://pro-api.coingecko.com/api/v3") : "https://api.coingecko.com/api/v3";
const onchain = key ? `${coins}/onchain` : "https://api.geckoterminal.com/api/v2";
const headers = key ? { [demo ? "x-cg-demo-api-key" : "x-cg-pro-api-key"]: key } : {};
export const source = key ? "CoinGecko API" : "CoinGecko public API (coins) and public onchain API (GeckoTerminal)";

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(10000) });
    if (response.ok) return response.json();
    if (attempt >= 4 || response.status !== 429) throw new Error(`CoinGecko HTTP ${response.status} for ${new URL(url).pathname}`);
    await new Promise((resolve) => setTimeout(resolve, 15000 * attempt));
  }
}

export async function solPrice() {
  const data = await get(`${coins}/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`);
  const q = data.solana;
  const age = Date.now() / 1000 - q?.last_updated_at;
  if (!(q?.usd > 0) || !(age < 900)) throw new Error("Missing or stale CoinGecko SOL price");
  return { usd: q.usd, change24h: q.usd_24h_change ?? null, observedAt: new Date(q.last_updated_at * 1000).toISOString() };
}

// mint -> { symbol, name, usd, reserveUsd, volume24h, change24h, pool } (absent when CoinGecko has no price)
export async function tokenPrices(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30);
    const body = await get(`${onchain}/networks/solana/tokens/multi/${batch.join(",")}?include=top_pools`);
    const pools = new Map((body.included || []).map((p) => [p.id, { ...p.attributes, base: p.relationships?.base_token?.data?.id }]));
    for (const t of body.data || []) {
      const a = t.attributes;
      const usd = Number(a.price_usd);
      if (!(usd > 0)) continue;
      const topId = t.relationships?.top_pools?.data?.[0]?.id;
      const pool = topId ? pools.get(topId) : null;
      // Pool price change describes the pool's base token, so use it only when that is this token.
      const top = pool && pool.base === `solana_${a.address}` ? pool : null;
      out.set(a.address, {
        symbol: a.symbol,
        name: a.name,
        usd,
        reserveUsd: Number(a.total_reserve_in_usd) || 0,
        volume24h: Number(a.volume_usd?.h24) || 0,
        change24h: top ? Number(top.price_change_percentage?.h24) : null,
        pool: pool ? pool.address : null,
      });
    }
  }
  return out;
}
