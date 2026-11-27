# Milestone-Based Freelance Escrow (Avalanche Fuji)

A client and a freelancer lock native AVAX in a smart contract; funds are released per milestone,
evidence roots are anchored on-chain for tamper detection, and disputes are settled by 3 human
arbitrators (2-of-3). An AI agent (Phase 2) may only **advise** — it can never move funds.

**Testnet only (Fuji C-Chain, chainId 43113).**

```
/contracts   Hardhat (TypeScript) project — FreelanceEscrow.sol, tests, deploy scripts
/shared      ABI, deployment.json, Merkle spec + reference implementation + test vectors
/agent       Phase 2 (empty)
/web         Phase 2 (empty)
/docs        DECISIONS.md, REMIX_DEPLOY.md, PHASE_1_REPORT.md
```

## Phase 1 — run it

Requires Node.js 18+ (tested on Node 24).

```bash
cd shared && npm install          # ethers, used by merkle.ts
cd ../contracts && npm install

npm run compile                   # solc 0.8.24, optimizer 200, evm paris
npm test                          # all tests (escrow + Merkle vectors)
# gas table (PowerShell):  $env:REPORT_GAS="true"; npx hardhat test
# gas table (bash):        REPORT_GAS=true npx hardhat test
```

### Deploy to Fuji
1. `cp .env.example .env` in `/contracts` and fill `DEPLOYER_PRIVATE_KEY` (a throwaway testnet key),
   `AI_AGENT_ADDRESS`, `EXPLORER_BASE_URL`, and the window values. Never commit `.env`.
2. Fund the deployer from the official Avalanche Fuji faucet via Core Wallet.
3. `npm run deploy:fuji` — deploys, waits for 2 confirmations, writes `shared/deployment.json` and
   `shared/FreelanceEscrow.abi.json`, and prints explorer links.
4. Optional source verification:
   `npm run verify:fuji -- <address> <aiAgent> <review> <evidence> <voting> <grace>`

Remix fallback: see [docs/REMIX_DEPLOY.md](docs/REMIX_DEPLOY.md) (`npm run flatten` makes the single file).

### Other scripts
| Script | What it does |
|---|---|
| `npm run export-abi` | Writes `shared/FreelanceEscrow.abi.json` (ABI array only) |
| `npm run flatten` | Writes `contracts/FreelanceEscrow.flat.sol` for Remix |
| `npm run vectors` | Regenerates `shared/merkle.vectors.json` (only if the spec version changes) |
| `npm run deploy:local` | Deploys to the in-process Hardhat network (smoke test) |

See [docs/PHASE_1_REPORT.md](docs/PHASE_1_REPORT.md) for the function/event summary, gas table,
known limitations and the **manual review checklist**.
