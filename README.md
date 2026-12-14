# Treasury Policy Watch

A read-only agent that watches a Solana treasury. It values every token the treasury holds with CoinGecko, including long-tail tokens that only trade on DEX pools. It checks the treasury against a written policy and keeps one incident per breached rule. For each incident, Claude picks the next human review step and writes a short memo. Every number in the memo must match the evidence, or the agent rejects the memo and asks again.

It answers the question a treasury owner actually has. "What is this wallet worth?" is not enough when half of it sits in tokens whose pools would collapse on a sale. The real question is how much could actually be sold, and what breaks policy because of it.

## Run

Requires Node.js 22 or newer. There are no package dependencies.

```sh
cp .env.example .env                       # optional keys, see below
npm test
npm start -- --wallet <ADDRESS> --report report.html
npm start -- --wallet <ADDRESS> --report report.html   # again: incidents update instead of duplicating
open report.html
```

- `--policy policy.example.json` sets thresholds (monthly spend, minimum runway, max single-asset share, max illiquid share, 24-hour drop alert, unpriced-token limit).
- `--every-seconds 300` keeps watching. Incidents re-review only when they open or when the reading moves by 10% or more.
- `--rules-only` runs without a model. Each memo then states the rule's numbers, and no review step is model-chosen.
- `--state-file` chooses where incidents live (default `incidents.json`).

**Model access.** With `ANTHROPIC_API_KEY` set, reviews call the Claude API (`ANTHROPIC_MODEL`, default `claude-sonnet-5-5`). Without it, they use an authenticated Claude Code CLI (`claude -p`). If neither is available, the agent says so in the report and falls back to rules.

## How Coingecko API is used

- `GET /onchain/networks/solana/tokens/multi/{mints}?include=top_pools` prices up to 30 mints per call, including long-tail tokens with no CoinGecko coin page. It also returns each token's total DEX reserve and its top pool's 24-hour price change.
- `GET /simple/price?ids=solana` prices SOL with its `last_updated_at`. A quote older than 15 minutes makes the run incomplete.
- **Sellable value.** For each token, the agent estimates what could be sold at about 2% price impact as 1% of its total DEX reserve. The liquidity rule compares that with the token's value at the CoinGecko price. Stablecoins and SOL count as fully sellable.

With `COINGECKO_API_KEY` set, calls use `pro-api.coingecko.com` (or `api.coingecko.com` with `COINGECKO_API_PLAN=demo`). Without a key, they use CoinGecko's public endpoints and its public onchain API at `api.geckoterminal.com`.

## How Solana is used

The agent reads the wallet's SOL balance and every SPL Token and Token-2022 account (`getBalance`, `getTokenAccountsByOwner`) at finalized commitment, and records the slot. Wrapped SOL is merged with SOL. The agent has no signer and no transaction tools: it can only read and report.

## The agent loop

1. **Observe.** Read balances on Solana and prices and pool depth from CoinGecko.
2. **Evaluate.** Five rules: stablecoin runway, largest single asset, value that can't be sold near the market price, a material holding down sharply in 24 hours, and holdings without a market price. Each rule carries its evidence.
3. **Decide.** For a breached rule, Claude chooses one step from a fixed list (for example `plan-staged-exit` or `verify-pool-depth`) and writes the memo.
4. **Verify.** `lib/agent.mjs` extracts every number in the memo and checks it against the evidence at the memo's precision. A memo with an invented number is rejected and retried once with the reason, then falls back to rules.
5. **Remember.** `incidents.json` keeps one incident per rule. Later checks update it, and it resolves when the rule passes.

## Built during Long Tail

Built for the Long Tail AI Agents track, Dec 2026. Version 2 adds long-tail token valuation with CoinGecko onchain data, sellable value from pool depth, three new rules, the number-grounding check, Claude API support and the new report. The first version watched only SOL and USDC.

## Screenshots

![Live treasury report with portfolio totals and policy findings](docs/v2-overview.png)

![Recurring review and on-chain holdings table](docs/v2-holdings.png)
