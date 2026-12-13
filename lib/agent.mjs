// The review agent: for a breached rule it picks a next step from an allowed list and writes a
// short memo. Every number in the memo must come from the evidence, or the memo is rejected.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export const STEPS = {
  runway: ["review-stablecoin-funding", "check-upcoming-liabilities"],
  concentration: ["review-diversification", "verify-exposure-limit"],
  liquidity: ["plan-staged-exit", "verify-pool-depth", "accept-as-strategic-holding"],
  drawdown: ["investigate-price-move", "review-hedge-or-exit"],
  unpriced: ["review-unpriced-tokens", "ignore-dust"],
};

function numbers(value, out = []) {
  if (typeof value === "number" && Number.isFinite(value)) out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => numbers(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => numbers(v, out));
  return out;
}

// Numbers written in the memo, e.g. "$1.2M", "38.5%", "4,210", "-17.1".
export function memoNumbers(text) {
  const found = [];
  for (const m of text.matchAll(/(?<![A-Za-z0-9.]|[A-Za-z0-9]-)(-?\$?-?\d[\d,]*(?:\.\d+)?)(?:\s?([kKmMbB])(?![A-Za-z]))?(?![A-Za-z0-9])/g)) {
    const raw = m[1].replace(/[$,]/g, "");
    const decimals = raw.includes(".") ? raw.split(".")[1].length : 0;
    const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2]?.toLowerCase()] || 1;
    found.push({ text: m[0].trim(), value: Number(raw) * mult, step: 10 ** -decimals * mult });
  }
  return found;
}

// A memo number is grounded if some evidence number rounds to it at the memo's precision.
export function ungrounded(text, evidence) {
  const known = numbers(evidence).flatMap((n) => [n, Math.abs(n)]);
  return memoNumbers(text).filter(({ value, step }) =>
    !known.some((k) => Math.abs(Math.abs(k) - Math.abs(value)) <= step / 2 + 1e-9 || (step >= 1e3 && Math.abs(k - value) / Math.max(1, Math.abs(k)) < 0.05))
    && !(Number.isInteger(value) && value === 24)); // "24 hours"
}

function prompt(rule, context, feedback) {
  return [
    "You review a Solana treasury for its human owners. You cannot move funds.",
    "A policy rule is breached. Choose the next human review step from `steps` and write `memo`: at most three plain sentences explaining why, for a non-specialist.",
    "Use only numbers that appear in `evidence`, `threshold` or `actual`, written at the same or coarser precision. Do not compute new numbers. Name assets by their symbol.",
    "Reply with one JSON object and nothing else: {\"step\": \"...\", \"memo\": \"...\"}",
    feedback ? `Your previous memo was rejected: ${feedback}` : "",
    JSON.stringify({ rule: { id: rule.id, title: rule.title, actual: rule.actual, threshold: rule.threshold, unit: rule.unit }, evidence: rule.evidence, context, steps: STEPS[rule.id] }),
  ].filter(Boolean).join("\n");
}

async function ask(text) {
  if (process.env.ANTHROPIC_API_KEY) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 400, messages: [{ role: "user", content: text }] }),
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) throw new Error(`Anthropic API HTTP ${response.status}`);
    const body = await response.json();
    return { engine: `Claude API (${body.model})`, text: body.content.map((c) => c.text || "").join("") };
  }
  const { stdout } = await run("claude", ["-p", text, "--tools", "", "--max-turns", "1", "--output-format", "text"], { timeout: 60000, maxBuffer: 65536 });
  return { engine: "Claude (Claude Code CLI)", text: stdout };
}

function rulesMemo(rule) {
  const step = STEPS[rule.id][0];
  const memo = `${rule.title} is ${rule.actual} ${rule.unit} against a policy of ${rule.threshold} ${rule.unit}.`;
  return { engine: "rules", step, memo, grounded: true };
}

export async function review(rule, context, { rulesOnly = false } = {}) {
  if (rulesOnly) return rulesMemo(rule);
  let feedback = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { engine, text } = await ask(prompt(rule, context, feedback));
      const json = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
      if (!STEPS[rule.id].includes(json.step)) { feedback = `step must be one of ${STEPS[rule.id].join(", ")}`; continue; }
      if (typeof json.memo !== "string" || json.memo.length > 600) { feedback = "memo must be a string under 600 characters"; continue; }
      const bad = ungrounded(json.memo, { ...rule.evidence, actual: rule.actual, threshold: rule.threshold, context });
      if (bad.length) { feedback = `these numbers are not in the evidence: ${bad.map((b) => b.text).join(", ")}`; continue; }
      return { engine, step: json.step, memo: json.memo, grounded: true, attempts: attempt + 1 };
    } catch (error) {
      feedback = error.message;
      if (/ENOENT|HTTP 401|HTTP 403/.test(error.message)) break; // no model available: fall back now
    }
  }
  return { ...rulesMemo(rule), engine: "rules-fallback", reason: feedback };
}
