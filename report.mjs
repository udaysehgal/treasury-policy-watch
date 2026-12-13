const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const labels = { runway: "USDC runway", concentration: "SOL concentration" };

export function renderReport({ settings, sample, policy, events }) {
  const cards = policy.map((rule) => {
    const incident = events.find(({ key }) => key.endsWith(`:${rule.id}`));
    const result = rule.actual === null ? "No exposure" : `${rule.actual.toFixed(2)} ${rule.unit}`;
    const reviewer = incident?.nextStep;
    const sources = rule.evidence.map((id) => `<a href="${escape(sample.evidence[id])}">${escape({
      wallet: "Solana Explorer", solPrice: "SOL price by CoinGecko", usdcPrice: "USDC price by CoinGecko", pool: "Orca pool on GeckoTerminal",
    }[id])}</a>`).join("");
    return `<section><p class="status">${escape(incident?.event || (rule.breached ? "breached" : "within policy"))}</p>
      <h2>${escape(labels[rule.id])}</h2><p class="actual">${escape(result)}</p>
      <p>Policy threshold ${escape(rule.threshold)} ${escape(rule.unit)}</p>
      ${reviewer ? `<p><strong>${escape(reviewer.step.replaceAll("-", " "))}</strong><br>Review step by ${escape(reviewer.engine)}</p>` : ""}
      <div class="sources">${sources}</div></section>`;
  }).join("");
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Treasury Policy Watch</title>
<style>
:root{background:#f1f2f7;color:#202434;font:16px/1.55 system-ui,sans-serif}
main{max-width:66rem;margin:3rem auto;padding:0 1.25rem}
h1{font-size:clamp(2.4rem,7vw,4rem);letter-spacing:-.06em;margin:0;line-height:1}h2{margin:.6rem 0 .2rem}
a{color:#364e8b;text-underline-offset:3px}.metadata{overflow-wrap:anywhere;color:#526078}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(18rem,1fr));gap:1rem;margin-top:1.5rem}
section{background:#fff;border:1px solid #d5dae7;border-radius:1rem;padding:1.5rem}
.status{margin:0;text-transform:capitalize;color:#685216;font-weight:700}
.actual{font-size:1.9rem;line-height:1.14;margin:.4rem 0;color:#1d325d}
.sources{display:grid;gap:.2rem;margin-top:1rem;font-size:.86rem}
</style>
<main><h1>Treasury Policy Watch</h1>
<p class="metadata">${escape(sample.at)} · Solana mainnet wallet ${escape(sample.wallet)}</p>
<p>${usd.format(sample.balances.solUsd)} SOL value · ${usd.format(sample.balances.usdcUsd)} USDC value · ${usd.format(settings.monthly)} monthly expenses</p>
<div class="cards">${cards}</div>
<p class="metadata">Scope: native SOL and canonical USDC. Pricing observations and account slots are recorded in the incident JSON.</p></main>
</html>`;
}
