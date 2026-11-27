# Security & Specification Audit (`D:\projects\freelance-escrow`)

## 1. Repository Map (Baseline)
- `/contracts` — Hardhat 2.30 (`solc 0.8.24`, optimizer 200 runs, `evmVersion: "paris"`), OpenZeppelin v5.6.1, `FreelanceEscrow.sol`, 58 passing Mocha/Chai tests.
- `/shared` — `MERKLE_SPEC.md`, `merkle.ts` (ethers v6), `merkle.vectors.json` (14 cases), `FreelanceEscrow.abi.json`, `deployment.json` (placeholder prior to Fuji deploy).
- `/agent` — Python 3.14 FastAPI service (`web3 7.16`, `groq`, `eth-hash[pycryptodome]`, `pydantic v2`), 12 passing pytest tests.
- `/web` — Next.js 15 App Router + TypeScript + Tailwind v4 + `viem`, 13 passing Vitest tests.
- `/scripts` — `e2e_lifecycle.py` (4 scenarios).

## 2. Spec & Security Audit Table

| Area / Spec Item | Status (Before Fix) | File & Line | Severity | Disposition |
|---|---|---|---|---|
| ReentrancyGuard & CEI on payouts / `withdraw()` | Present & OK | `contracts/contracts/FreelanceEscrow.sol:14,307,341,349,362,487,521,535` | — | OK |
| Hostile payee fallback to `pendingWithdrawals` | Present & OK | `FreelanceEscrow.sol:767-774` | — | OK |
| Balance invariant (`balance == locked + pendingWithdrawals`) | Present & Tested | `FreelanceEscrow.test.ts:75-89` | — | OK |
| Disputed milestone freezes approve/claim/missedDeadline | Present & OK | `FreelanceEscrow.sol:372,418,708` | — | OK |
| Split odd-wei dust handling (`amount/2` & `amount - amount/2`) | Present & OK | `FreelanceEscrow.sol:741-747` | — | OK |
| Write-once anchors (`AlreadyAnchored`) & `onlyAIAgent` | Present & OK | `FreelanceEscrow.sol:221,246,459,628-636` | — | OK |
| `anchorRoot` signature (3-arg `escrowId, index, root`) | Hardened deviation | `FreelanceEscrow.sol:246` | Security (hardening) | Kept intentionally — prevents compromised AI key from pre-anchoring party records (`Delivery`/`Evidence`) and bricking payouts (DECISIONS #1, #26) |
| AI recommendation never read by payout logic | Present & Tested | `FreelanceEscrow.sol:729-763` | — | OK |
| Arbitrator conflict-of-interest & distinctness; increasing future deadlines; in-order milestones | Present & OK | `FreelanceEscrow.sol:638-660,327-331` | — | OK |
| Re-vote round 1 -> 2 & `executeFallback` after `votingDeadline` once | Present & OK | `FreelanceEscrow.sol:495-528` | — | OK |
| Hardhat config (`0.8.24`, optimizer 200, `paris`, `hardhat`+`fuji` only) | Missing `SNOWTRACE_API_KEY` alias | `contracts/hardhat.config.ts:34` | Minor | FIXED — reads `SNOWTRACE_API_KEY` |
| Hard `eth_chainId == 43113` guard in deploy & agent & web | **Wrong / Incomplete** (`31337` allowed in web & agent; deploy didn't call raw `eth_chainId`) | `web/lib/config.ts`, `agent/app/config.py`, `agent/app/chain.py`, `contracts/scripts/deploy.ts` | **Security** | **FIXED** — Fuji `43113` (`0xA869`) strictly enforced everywhere |
| MetaMask primary EIP-6963 wallet selection | **Wrong** (preferred Core Wallet & `window.avalanche`) | `web/components/WalletProvider.tsx`, `Navbar.tsx`, pages | **Broken feature** | **FIXED** — EIP-6963 prefers MetaMask (`io.metamask`), falls back to other EIP-6963 / `window.ethereum`, tested in Vitest |
| Live Groq model startup availability check & `/health.groqModel` | **Missing** (and `llama-3.3-70b-versatile` not in live Groq key's catalog) | `agent/app/groq_client.py`, `agent/app/main.py`, `agent/app/models.py` | **Broken feature** | **FIXED** — checks `models.list()` at startup, exposes `groqModel` in `/health`, uses verified live model `openai/gpt-oss-120b` |
| Missing `gen-wallets.ts`, `fund-test-wallets.ts`, `smoke.ts`, `flatten.sh` | **Missing** | `contracts/scripts/` | **Missing feature** | **FIXED** — added all 4 scripts with `eth_chainId == 43113` guard |
| Testing-profile second deployment (`shared/deployment.testing.json`) | **Missing** | `contracts/scripts/deploy.ts`, `scripts/e2e_lifecycle.py` | **Missing feature** | **FIXED** — `DEPLOY_PROFILE=testing` writes `shared/deployment.testing.json` |
| Evidence rendered as plain text (no HTML injection) & LLM untrusted tags | Present & OK | `web/components/TamperPanel.tsx`, `agent/app/groq_client.py` | — | OK |
| CORS, 1 MB text-only upload limit, rate limiting, no fake/tamper endpoints | Present & OK | `agent/app/main.py` | — | OK |
| Secrets hygiene (no keys in `/web`, git, logs, bundle) | Present & OK | `.gitignore`, `web/.env.example` | — | OK (re-verified post-build) |
