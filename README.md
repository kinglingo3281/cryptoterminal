# AutoTrade Trading Terminal

[![CI](https://github.com/kinglingo3281/cryptoterminal/actions/workflows/ci.yml/badge.svg)](https://github.com/kinglingo3281/cryptoterminal/actions/workflows/ci.yml)

AutoTrade started with a trade signal delivered through Zapier. As the system grew, I built a browser terminal where a trader could inspect the signal alongside live prices, see existing exposure and manage orders from the same workspace.

![Workspace overview](docs/images/workspace-overview.png)

I designed and built the terminal. Three other developers contributed to the wider platform. This public snapshot contains selected work from 2023 through 2026. The original development history, production credentials, customer data, private model services and parts of the execution system are excluded.

## Run the checks

Use Node.js 22 and npm. These checks run without wallet credentials or a live trading account.

```bash
npm ci
npm run lint -- --max-warnings=0
npm run typecheck
npm test
npm run build
```

For local development, copy `env.example` to `.env.local` and run `npm run dev`. Authenticated features require configured services. Keep account secrets out of browser configuration. The build bundles Geist fonts locally.

## From signal to order

```mermaid
flowchart TD
    A[Analysis services] --> B[Event stream]
    B --> C[Signal cache and workspace]
    D[Exchange feeds] --> C
    D --> E[Positions and open orders]
    C --> F[Automation filters]
    E --> F
    F --> G[Price and size checks]
    G --> H[Order submission]
    H --> I[Exchange acknowledgement]
```

| Question | Implementation |
| --- | --- |
| What happens when the private node stops responding? | [Request routing](src/services/DualInfoClient.ts) retries reads on the public API. Two consecutive failures switch [position polling](src/hooks/usePositionsPolling.ts) from 2 to 15 seconds. A successful health probe restores the faster interval. [Recovery test](src/services/DualInfoClient.test.ts) |
| How are live updates handled? | The [event stream](src/services/sse-service.ts) handles reconnects. The [chart feed](src/services/HyperliquidDatafeed.ts) tracks subscriptions by instrument and interval. |
| Which signals can proceed? | [Automation filters](src/services/autoTrade/filters.ts) check exposure and user rules. [Passive entry validation](src/utils/validatePassiveCandidate.ts) rejects breakout candidates, crossed prices and inconsistent stops. |
| How are exchange responses interpreted? | [Order construction](src/services/orderBuilders.ts) checks size and rounding. [Response parsing](src/utils/orderStatus.ts) distinguishes resting orders, fills and errors while preserving large string identifiers. |

The [Python pipeline](https://github.com/kinglingo3281/signalpipeline2) models liquidation clusters, market depth and potential reversals. The wider platform also used local and cloud models for analysis. The public repositories show the calculations and checks in code. See [architecture notes](docs/ARCHITECTURE.md) for the service boundaries.

## Stack

Next.js 16, React 19, TypeScript, Zustand, Privy, Supabase, Hyperliquid, Viem, KLineCharts, Tailwind CSS and Cloudflare via OpenNext.

## Screenshots

These captures use sanitized account data.

### Orders and positions

Market/limit order entry, leverage and risk fields, order book depth, and the positions/balances/orders workspace.

![Orders and positions](docs/images/orders-and-positions.png)

### Automation and risk

Automation center for the signal, cancel, stop-loss/take-profit, trailing-stop, and market-making workflows, with activity logging.

![Automation and risk](docs/images/automation-and-risk.png)

### Authentication

Wallet and email authentication via Privy.

![Authentication](docs/images/login.png)

## Shared analytical stream configuration

For a deliberately public, rate-limited shared cache set `NEXT_PUBLIC_SSE_ACCESS_MODE=public` on the terminal and `SSE_ACCESS_MODE=public` on the SSE service. For the legacy compatibility gate, configure `NEXT_PUBLIC_SSE_GATE_KEY` to match the server's `SSE_MASTER_KEY`. This is public build configuration, not a secret. Never reuse a private credential for the gate. Wallet/user authentication is handled separately. Rebuild the terminal and coordinate server settings before switching modes; the public repository contains no embedded gate key.
