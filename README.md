# Treasury Policy Watch

A read-only agent that watches a public Solana treasury address, opens an incident when a policy breaches, and records the evidence and review step. The first check opens an incident and subsequent checks update it until the policy recovers.

## Run

Requires Node.js 22 or newer and an authenticated Claude Code CLI for model-based review. The built-in public demo wallet and thresholds illustrate incident behavior. These inputs are a demo policy.

```sh
npm start -- --min-runway 2 --max-sol-percent 10
npm start -- --min-runway 2 --max-sol-percent 10 --report report.html
```

Both runs use the same `incidents.json`. The first should report `opened`, then the second should report `updated` for a continuing breach. Open `report.html` to review the result in a browser. Choose inputs with `--wallet`, `--monthly-usd`, `--min-runway`, `--max-sol-percent`, and `--state-file`. Set `--every-seconds 60` to poll continuously, or `--rules-only` to verify the policy and audit cycle without model access. The report discloses whether its review step came from Claude or the rules fallback. Use one watcher process per state file.

## How CoinGecko API is used

The watcher values SOL and canonical USDC using timestamped CoinGecko prices. Prices older than 15 minutes make the run incomplete. A concentration breach also checks the reserve of an Orca SOL/USDC pool through GeckoTerminal and records the source and time when available. Concentration is measured across the two monitored assets. Runway divides marked USDC value by the entered monthly USD expense.

The public price endpoint works without a key. Copy `.env.example` to `.env` for an optional CoinGecko Pro/Analyst key or private Solana RPC URL.

## How Solana is used

The watcher reads SOL balance and USDC token accounts at finalized commitment. Evidence includes both RPC slots and an explorer link. The agent can choose a review step from the policy’s allowed options. It has no wallet signer or transaction execution tools.

## Build window

The watcher, policy rules, incident state, market-data integration and constrained model review were built for Long Tail. The workflow adapts the audit-and-escalation pattern from the existing Terminal3 payroll project.

- [First live run with model-backed incident decisions](docs/first-run.png)
- [Second live run updating the same incidents](docs/second-run.png)
