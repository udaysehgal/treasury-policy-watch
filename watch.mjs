import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { parseArgs, promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { renderReport } from "./report.mjs";

const run = promisify(execFile);
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const SAMPLE_WALLET = "9xqDhDPqMJXQwKDuKfPo1UYiMRE2pFYnMS7LFU7KSQ1Z";
const { values } = parseArgs({ options: {
  wallet: { type: "string", default: SAMPLE_WALLET },
  "monthly-usd": { type: "string", default: "1000" },
  "min-runway": { type: "string", default: "2" },
  "max-sol-percent": { type: "string", default: "60" },
  "every-seconds": { type: "string", default: "0" },
  "state-file": { type: "string", default: "incidents.json" },
  "report": { type: "string" },
  "rules-only": { type: "boolean", default: false },
} });
const settings = {
  monthly: Number(values["monthly-usd"]),
  runway: Number(values["min-runway"]),
  concentration: Number(values["max-sol-percent"]),
  seconds: Number(values["every-seconds"]),
};

if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(values.wallet)
    || !Object.values(settings).every(Number.isFinite)
    || settings.monthly <= 0 || settings.runway < 0
    || settings.concentration < 0 || settings.concentration > 100
    || (settings.seconds !== 0 && settings.seconds < 30)) {
  throw new Error("Check wallet, monthly USD, thresholds, and polling interval. Polling starts at 30 seconds.");
}

async function fetchJson(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
  const result = await response.json();
  if (result.error) throw new Error("Upstream returned an error");
  return result;
}

async function rpc(method, params) {
  const result = await fetchJson(process.env.SOLANA_RPC_URL || "https://api.mainnet.solana.com", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return result.result;
}

async function priceSnapshot() {
  const key = process.env.COINGECKO_API_KEY;
  const url = new URL("/api/v3/simple/price", key ? "https://pro-api.coingecko.com" : "https://api.coingecko.com");
  url.search = new URLSearchParams({
    ids: "solana,usd-coin", vs_currencies: "usd", include_last_updated_at: "true",
  });
  const data = await fetchJson(url, key ? { headers: { "x-cg-pro-api-key": key } } : undefined);
  for (const id of ["solana", "usd-coin"]) {
    const quote = data[id];
    const age = Date.now() / 1000 - quote?.last_updated_at;
    if (!Number.isFinite(quote?.usd) || quote.usd <= 0 || !Number.isFinite(age) || age > 900 || age < -120) {
      throw new Error(`Missing or stale CoinGecko price for ${id}`);
    }
  }
  return data;
}

async function snapshot() {
  const [sol, usdc, prices] = await Promise.all([
    rpc("getBalance", [values.wallet, { commitment: "finalized" }]),
    rpc("getTokenAccountsByOwner", [values.wallet, { mint: USDC_MINT }, { encoding: "jsonParsed", commitment: "finalized" }]),
    priceSnapshot(),
  ]);
  if (!Number.isSafeInteger(sol?.value) || sol.value < 0 || !Array.isArray(usdc?.value)) throw new Error("Missing wallet balances");
  const units = usdc.value.reduce((total, row) => {
    const amount = row.account.data.parsed.info.tokenAmount;
    if (amount.decimals !== 6 || !/^\d+$/.test(amount.amount)) throw new Error("Invalid USDC balance");
    return total + BigInt(amount.amount);
  }, 0n);
  const solAmount = sol.value / 1e9;
  const usdcAmount = Number(units) / 1e6;
  const solUsd = solAmount * prices.solana.usd;
  const usdcUsd = usdcAmount * prices["usd-coin"].usd;
  return {
    at: new Date().toISOString(), wallet: values.wallet,
    balances: { solAmount, usdcAmount, solUsd, usdcUsd, slots: [sol.context.slot, usdc.context.slot] },
    prices,
    evidence: {
      wallet: `https://explorer.solana.com/address/${values.wallet}`,
      solPrice: "https://www.coingecko.com/en/coins/solana",
      usdcPrice: "https://www.coingecko.com/en/coins/usd-coin",
    },
  };
}

async function investigateConcentration(sample) {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${SOL_POOL}`;
  sample.evidence.pool = `https://www.geckoterminal.com/solana/pools/${SOL_POOL}`;
  try {
    const result = await fetchJson(url);
    const reserveUsd = Number(result.data.attributes.reserve_in_usd);
    if (!Number.isFinite(reserveUsd) || reserveUsd <= 0) throw new Error("Missing pool reserve");
    sample.pool = { address: SOL_POOL, reserveUsd, source: "GeckoTerminal", observedAt: new Date().toISOString() };
  } catch {
    sample.pool = { address: SOL_POOL, status: "unavailable" };
  }
}

function decisions(sample) {
  const { solUsd, usdcUsd } = sample.balances;
  const totalUsd = solUsd + usdcUsd;
  const runway = usdcUsd / settings.monthly;
  const concentration = totalUsd > 0 ? 100 * solUsd / totalUsd : null;
  return [
    { id: "runway", breached: runway < settings.runway, actual: runway, threshold: settings.runway, unit: "months", evidence: ["wallet", "usdcPrice"] },
    { id: "concentration", breached: concentration !== null && concentration > settings.concentration, actual: concentration, threshold: settings.concentration, unit: "% of monitored value", evidence: ["wallet", "solPrice", "usdcPrice"] },
  ];
}

const allowedSteps = {
  runway: ["check-upcoming-liabilities", "review-stablecoin-funding"],
  concentration: ["verify-exposure-limit", "review-diversification"],
};

async function review(sample, policy) {
  const candidates = allowedSteps[policy.id];
  if (values["rules-only"]) return { engine: "rules", step: candidates[0] };
  const prompt = [
    "You are a read-only Solana treasury policy reviewer. Pick the most appropriate next human review step.",
    "Return only a JSON object with exactly one field, step. Choose one from the supplied array.",
    "If runway is below one month, prioritize reviewing funding. Otherwise prioritize checking liabilities.",
    "If SOL concentration exceeds the policy by 20 percentage points or more, prioritize reviewing diversification.",
    JSON.stringify({ policy, balances: sample.balances, pool: policy.id === "concentration" ? sample.pool : undefined, candidates }),
  ].join("\n");
  try {
    const { stdout } = await run("claude", ["-p", prompt, "--tools", "", "--max-turns", "1", "--output-format", "text"], { timeout: 45000, maxBuffer: 65536 });
    const result = JSON.parse(stdout.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ""));
    if (!result || Object.keys(result).length !== 1 || !candidates.includes(result.step)) throw new Error("Invalid next step");
    return { engine: "Claude", step: result.step };
  } catch {
    return { engine: "rules-fallback", step: candidates[0] };
  }
}

async function state() {
  try {
    const stored = JSON.parse(await readFile(values["state-file"], "utf8"));
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) throw new Error("Invalid incident state");
    return stored;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function check() {
  const sample = await snapshot();
  const policy = decisions(sample);
  const concentration = policy.find((rule) => rule.id === "concentration");
  if (concentration.breached) {
    await investigateConcentration(sample);
    concentration.evidence.push("pool");
  }
  const incidents = await state();
  const events = [];
  for (const rule of policy) {
    const key = `${sample.wallet}:${rule.id}`;
    const previous = incidents[key];
    if (!rule.breached && previous?.status !== "open") continue;
    const wasOpen = previous?.status === "open";
    const status = rule.breached ? "open" : "closed";
    const event = rule.breached ? (wasOpen ? "updated" : "opened") : "resolved";
    const nextStep = rule.breached
      ? (wasOpen && previous.nextStep?.engine !== "rules-fallback" ? previous.nextStep : await review(sample, rule))
      : null;
    incidents[key] = { status, openedAt: wasOpen ? previous.openedAt : sample.at, checkedAt: sample.at, nextStep, rule, sample };
    events.push({ key, event, nextStep });
  }
  const path = values["state-file"];
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(incidents, null, 2) + "\n", { mode: 0o600 });
  await rename(temp, path);
  const outcome = { status: "complete", scope: ["SOL", "USDC"], settings, sample, policy, events };
  if (values.report) await writeFile(values.report, renderReport(outcome));
  console.log(JSON.stringify(outcome, null, 2));
}

do {
  try {
    await check();
    process.exitCode = 0;
  } catch (error) {
    console.error(JSON.stringify({ status: "incomplete", at: new Date().toISOString(), reason: error.message }));
    process.exitCode = 1;
  }
  if (settings.seconds > 0) await delay(settings.seconds * 1000);
} while (settings.seconds > 0);
