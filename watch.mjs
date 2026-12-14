// Treasury Policy Watch: a read-only agent that watches a Solana treasury, values every holding with
// CoinGecko (long-tail tokens included), checks policy, and keeps one incident per breached rule.
import { readFile, rename, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { holdings, BASE58 } from "./lib/chain.mjs";
import { solPrice, tokenPrices, source } from "./lib/market.mjs";
import { positions, evaluate, DEFAULT_POLICY } from "./lib/policy.mjs";
import { review } from "./lib/agent.mjs";
import { renderReport } from "./report.mjs";

const SAMPLE_WALLET = "9xqDhDPqMJXQwKDuKfPo1UYiMRE2pFYnMS7LFU7KSQ1Z";
const { values } = parseArgs({ options: {
  wallet: { type: "string", default: SAMPLE_WALLET },
  policy: { type: "string" },
  "every-seconds": { type: "string", default: "0" },
  "state-file": { type: "string", default: "incidents.json" },
  report: { type: "string" },
  "rules-only": { type: "boolean", default: false },
} });
const seconds = Number(values["every-seconds"]);
if (!BASE58.test(values.wallet) || !Number.isFinite(seconds) || (seconds !== 0 && seconds < 30)) {
  throw new Error("Check the wallet address and polling interval. Polling starts at 30 seconds.");
}
const policy = { ...DEFAULT_POLICY, ...(values.policy ? JSON.parse(await readFile(values.policy, "utf8")) : {}) };

async function loadState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function check() {
  const at = new Date().toISOString();
  const chain = await holdings(values.wallet);
  const [sol, prices] = await Promise.all([solPrice(), tokenPrices(chain.tokens.map((t) => t.mint))]);
  const rows = positions(chain, sol, prices);
  const { totals, rules } = evaluate(rows, policy);
  const context = { wallet: values.wallet, ...totals, holdings: rows.filter((r) => r.priced).length, unpricedHoldings: rows.filter((r) => !r.priced).length };

  const incidents = await loadState(values["state-file"]);
  const events = [];
  for (const rule of rules) {
    const key = `${values.wallet}:${rule.id}`;
    const previous = incidents[key];
    const wasOpen = previous?.status === "open";
    if (!rule.breached && !wasOpen) continue;
    // Re-review when an incident opens, when the reading moves by 10% or more, or after a fallback.
    const moved = wasOpen && Math.abs((rule.actual ?? 0) - (previous.rule.actual ?? 0)) >= Math.max(0.1 * Math.abs(previous.rule.actual ?? 0), 0.01);
    const reviewNeeded = rule.breached && (!wasOpen || moved || previous.review?.engine.startsWith("rules"));
    const reviewResult = rule.breached ? (reviewNeeded ? await review(rule, context, { rulesOnly: values["rules-only"] }) : previous.review) : null;
    const event = rule.breached ? (wasOpen ? "updated" : "opened") : "resolved";
    incidents[key] = {
      status: rule.breached ? "open" : "resolved",
      openedAt: wasOpen ? previous.openedAt : at,
      checkedAt: at,
      checks: (wasOpen ? previous.checks : 0) + 1,
      rule,
      review: reviewResult,
      history: [...(wasOpen ? previous.history : []), { at, actual: rule.actual }].slice(-50),
    };
    events.push({ key, rule: rule.id, event, reviewed: reviewNeeded });
  }
  const path = values["state-file"];
  await writeFile(`${path}.tmp`, JSON.stringify(incidents, null, 2) + "\n", { mode: 0o600 });
  await rename(`${path}.tmp`, path);

  const outcome = { status: "complete", at, wallet: values.wallet, slot: chain.slot, source, sol, policy, totals, positions: rows, rules, events, incidents };
  if (values.report) await writeFile(values.report, renderReport(outcome));
  console.log(JSON.stringify({ at, wallet: values.wallet, totals, events, reviews: events.map((e) => ({ rule: e.rule, ...incidents[e.key].review })) }, null, 2));
}

do {
  try {
    await check();
    process.exitCode = 0;
  } catch (error) {
    console.error(JSON.stringify({ status: "incomplete", at: new Date().toISOString(), reason: error.message }));
    process.exitCode = 1;
  }
  if (seconds > 0) await delay(seconds * 1000);
} while (seconds > 0);
