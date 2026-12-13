import { test } from "node:test";
import assert from "node:assert/strict";
import { positions, evaluate, DEFAULT_POLICY, SOL } from "../lib/policy.mjs";
import { ungrounded, memoNumbers } from "../lib/agent.mjs";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const LONG = "LongTai1111111111111111111111111111111111pump";
const DUST = "Dust111111111111111111111111111111111111111";
const prices = new Map([
  [USDC, { symbol: "USDC", usd: 1, reserveUsd: 5e8, change24h: 0 }],
  [LONG, { symbol: "TAIL", usd: 0.5, reserveUsd: 200_000, change24h: -22.4, pool: "Pool" }],
]);
const chain = { lamports: 100e9, tokens: [
  { mint: USDC, amount: 60_000 },
  { mint: LONG, amount: 400_000 },
  { mint: DUST, amount: 5 },
  { mint: SOL, amount: 10 },
] };
const sol = { usd: 150, change24h: -3 };

test("values long-tail holdings and caps what is sellable by pool depth", () => {
  const rows = positions(chain, sol, prices);
  const tail = rows.find((r) => r.symbol === "TAIL");
  assert.equal(tail.usd, 200_000);
  assert.equal(tail.exitUsd, 2_000); // 1% of a $200K reserve
  const s = rows.find((r) => r.mint === SOL);
  assert.equal(s.amount, 110); // native + wrapped SOL
  assert.equal(rows.find((r) => r.mint === DUST).priced, false);
});

test("evaluates every policy rule with evidence", () => {
  const { totals, rules } = evaluate(positions(chain, sol, prices), DEFAULT_POLICY);
  assert.equal(totals.totalUsd, 276_500);
  const by = Object.fromEntries(rules.map((r) => [r.id, r]));
  assert.equal(by.runway.actual, 2.4); // 60K / 25K
  assert.ok(by.runway.breached);
  assert.equal(by.concentration.evidence.asset, "TAIL");
  assert.ok(by.concentration.breached);
  assert.ok(by.liquidity.breached);
  assert.equal(by.drawdown.evidence.falling[0].asset, "TAIL");
  assert.equal(by.unpriced.actual, 1);
  assert.equal(by.unpriced.breached, false);
});

test("memo numbers must come from the evidence", () => {
  const evidence = { stableUsd: 60000, monthlyUsd: 25000, runwayMonths: 2.4, threshold: 6 };
  assert.deepEqual(ungrounded("Runway is 2.4 months against a 6-month policy: $60,000 covers $25K a month.", evidence), []);
  assert.deepEqual(ungrounded("Runway is about 2 months.", evidence), []); // coarser rounding of 2.4
  assert.deepEqual(ungrounded("Runway is 3.1 months.", evidence).map((b) => b.text), ["3.1"]);
  assert.deepEqual(ungrounded("TAIL fell 22.4% in 24 hours.", { change24hPercent: -22.4 }), []);
  assert.deepEqual(memoNumbers("AU79 and Token-2022 are names").map((n) => n.text), []);
});
