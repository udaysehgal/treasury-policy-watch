const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (v) => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(2)}`;
const explorer = (a) => `https://explorer.solana.com/address/${a}`;

export function renderReport({ at, wallet, slot, source, sol, policy, totals, positions, rules, incidents }) {
  const cards = rules.map((rule) => {
    const incident = incidents[`${wallet}:${rule.id}`];
    const open = incident?.status === "open";
    const r = incident?.review;
    return `<article class="rule ${rule.breached ? "breach" : "ok"}">
      <header><h2>${esc(rule.title)}</h2><span class="state">${rule.breached ? (incident.checks > 1 ? `Open, check ${incident.checks}` : "Opened") : incident?.status === "resolved" ? "Resolved" : "Within policy"}</span></header>
      <p class="reading"><b>${esc(rule.actual ?? "n/a")}</b> ${esc(rule.unit)} <span>policy ${rule.id === "drawdown" ? "≥" : rule.id === "runway" ? "≥" : "≤"} ${esc(rule.threshold)}</span></p>
      ${open && r ? `<p class="memo">${esc(r.memo)}</p>
        <p class="meta"><span class="step">${esc(r.step.replaceAll("-", " "))}</span> chosen by ${esc(r.engine)}${r.grounded ? ". Every number in this memo was matched against the evidence." : ""}${r.reason ? ` Fallback reason: ${esc(r.reason)}` : ""}</p>` : ""}
      <details><summary>Evidence</summary><pre>${esc(JSON.stringify(rule.evidence, null, 2))}</pre></details>
    </article>`;
  }).join("");

  const max = Math.max(...positions.map((p) => p.usd), 1);
  const rows = positions.slice(0, 40).map((p) => `<tr>
      <td><a href="${explorer(p.mint)}">${esc(p.symbol || `${p.mint.slice(0, 6)}…`)}</a>${p.stable ? " <small>stable</small>" : ""}</td>
      <td class="n">${p.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
      <td class="n">${p.priced ? usd(p.usd) : "unpriced"}</td>
      <td class="n">${p.priced ? usd(p.exitUsd) : ""}</td>
      <td class="bar"><span class="v" style="width:${(100 * p.usd) / max}%"></span><span class="x" style="width:${(100 * p.exitUsd) / max}%"></span></td>
      <td class="n">${p.change24h == null ? "" : `${p.change24h > 0 ? "+" : ""}${p.change24h.toFixed(1)}%`}</td>
      <td>${p.pool ? `<a href="https://www.geckoterminal.com/solana/pools/${esc(p.pool)}">pool</a>` : ""}</td></tr>`).join("");

  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Treasury Policy Watch · ${esc(wallet.slice(0, 6))}</title>
<style>
:root{--ink:#1d2433;--soft:#5b6577;--line:#d9dee8;--bad:#b4442b;--ok:#2f7a54;--sell:#2f5bd3;background:#f4f5f8;color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:70rem;margin:2.5rem auto;padding:0 1.25rem}
h1{font-size:clamp(2rem,5vw,3.2rem);letter-spacing:-.04em;margin:0;line-height:1.05}
.sub{color:var(--soft);overflow-wrap:anywhere;margin:.4rem 0 1.4rem}
.totals{display:flex;flex-wrap:wrap;gap:1rem 2.5rem;margin:0 0 1.8rem}
.totals div span{display:block;color:var(--soft);font-size:.85rem}.totals b{font-size:1.6rem}
.rules{display:grid;grid-template-columns:repeat(auto-fit,minmax(20rem,1fr));gap:1rem}
.rule{background:#fff;border:1px solid var(--line);border-radius:.9rem;padding:1.2rem 1.3rem;border-left:5px solid var(--ok)}
.rule.breach{border-left-color:var(--bad)}
.rule header{display:flex;justify-content:space-between;gap:1rem;align-items:baseline}
.rule h2{font-size:1.05rem;margin:0}.state{font-size:.82rem;font-weight:700;color:var(--ok);white-space:nowrap}.breach .state{color:var(--bad)}
.reading{margin:.5rem 0}.reading b{font-size:1.7rem}.reading span{color:var(--soft);margin-left:.4rem}
.memo{margin:.6rem 0;font-size:1.02rem}.meta{color:var(--soft);font-size:.85rem;margin:0}
.step{display:inline-block;background:#fdf0ec;color:var(--bad);font-weight:700;border-radius:.3rem;padding:0 .4rem;text-transform:capitalize}
details{margin-top:.6rem;font-size:.85rem}pre{background:#f6f7fa;padding:.7rem;border-radius:.5rem;overflow:auto;font-size:.78rem}
h3{margin:2.2rem 0 .3rem}.legend{color:var(--soft);font-size:.88rem;margin:0 0 .8rem}
.legend i{display:inline-block;width:.8rem;height:.6rem;border-radius:2px;margin:0 .3rem 0 .8rem}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:.9rem;overflow:hidden;font-size:.92rem}
th,td{padding:.55rem .8rem;border-bottom:1px solid #eceff4;text-align:left}th{color:var(--soft);font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}
td.bar{width:22%;position:relative}td.bar span{display:block;height:.55rem;border-radius:2px}.v{background:#d7dbe4}.x{background:var(--sell);margin-top:-.55rem}
small{color:var(--soft)}a{color:#2f4fa8}footer{color:var(--soft);font-size:.85rem;margin-top:1.6rem}
</style>
<main>
<h1>Treasury Policy Watch</h1>
<p class="sub">Solana mainnet wallet <a href="${explorer(wallet)}">${esc(wallet)}</a>, finalized slot ${esc(slot)}, checked ${esc(at.slice(0, 16).replace("T", " "))} UTC</p>
<div class="totals">
  <div><span>Priced value</span><b>${usd(totals.totalUsd)}</b></div>
  <div><span>Sellable near market price</span><b>${usd(totals.exitUsd)}</b></div>
  <div><span>Stablecoins</span><b>${usd(totals.stableUsd)}</b></div>
  <div><span>Holdings</span><b>${positions.length}</b></div>
</div>
<div class="rules">${cards}</div>
<h3>Holdings</h3>
<p class="legend">Grey: value at the CoinGecko price<i style="background:var(--sell)"></i>Blue: what could be sold for about 2% price impact, estimated as 1% of the token's total DEX reserves</p>
<table><thead><tr><th>Asset</th><th class="n">Amount</th><th class="n">Value</th><th class="n">Sellable</th><th></th><th class="n">24h</th><th></th></tr></thead><tbody>${rows}</tbody></table>
<footer>Prices: ${esc(source)}. SOL ${usd(sol.usd)} observed ${esc(sol.observedAt.slice(11, 16))} UTC. Policy: ${esc(JSON.stringify(policy))}. Read-only: the agent has no signer and cannot move funds.</footer>
</main></html>`;
}
