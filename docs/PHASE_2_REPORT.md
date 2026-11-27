# Phase 2 Report — Off-Chain Product (Groq AI Agent + Next.js Dashboard + E2E)

## Deployment Status
| Component | Status | Notes |
|---|---|---|
| Fuji Contract (`shared/deployment.json`) | **Awaiting human deploy** | `shared/deployment.json` holds the `NOT_DEPLOYED` placeholder; run `npm run deploy:fuji` in `contracts/` with a funded deployer key. |
| Local AI Agent (`/agent`) | Ready (`uvicorn app.main:app --port 8000`) | Runs locally on the operator machine; enforces `agentAddress == aiAgent()` at startup. |
| Web Dashboard (`/web`) | Production build verified (`npm run build`) | **Vercel deploy awaiting human login/repo connect.** Only `NEXT_PUBLIC_*` variables are read by `/web`. |

### Required Vercel Environment Variables (Production & Preview)
- `NEXT_PUBLIC_CONTRACT_ADDRESS` — deployed Fuji address from `shared/deployment.json`
- `NEXT_PUBLIC_FUJI_RPC_URL` — `https://api.avax-test.network/ext/bc/C/rpc`
- `NEXT_PUBLIC_EXPLORER_BASE` — `https://testnet.snowtrace.io`
- `NEXT_PUBLIC_AGENT_URL` — `http://localhost:8000` (or tunnel URL if needed from HTTPS)
- `NEXT_PUBLIC_DEPLOY_BLOCK` — `deployBlock` from `shared/deployment.json`
- `NEXT_PUBLIC_IPFS_GATEWAY` — `https://gateway.pinata.cloud/ipfs`
- `NEXT_PUBLIC_AVAX_USD_APPROX` — `25` (display stand-in only, clearly labeled testnet)

---

## Test Results

| Suite | Command | Result |
|---|---|---|
| Contracts (`contracts/`) | `npx hardhat test` | **58 passing, 0 failing** |
| Agent (`agent/`) | `.\.venv\Scripts\pytest.exe tests` | **12 passing, 0 failing** (incl. all 14 Merkle vectors + Python/TS cross-language parity, LocalStorage, tamper gate, prompt injection, repair retry, startup guard, API limits) |
| Web (`web/`) | `npm test` (Vitest) | **13 passing, 0 failing** (all 14 Merkle vectors + `recordId` parity, `TamperPanel` GREEN/RED/GREY/forged-manifest, form validation & role/wrong-network guards) |
| Web production build | `npm run build` | **Compiled & linted cleanly** (8 routes built) |
| E2E Integration (`scripts/e2e_lifecycle.py`) | Local Hardhat node (31337) + live FastAPI agent (mock mode) | **All 4 scenarios PASSED (31 transactions)**: happy path, dispute + AI brief + 2-of-3 Release + 3rd voter lockout, disk tamper detection at line 2, 3-way tie -> Round 2 -> `executeFallback` 50/50 split. |
| Fuji Live E2E | `python scripts/e2e_lifecycle.py` | **Pending human Fuji deployment** and funded `.env.test` wallets. |

---

## Security & Dependency Audit Summary
- **Bundle & git secret scan:** `0` matches for `gsk_`, `PINATA_JWT`, `DEPLOYER_PRIVATE_KEY`, `AGENT_PRIVATE_KEY` in `web/.next/**/*.js`; `.env`, `.env.test`, `web/.env.local`, `agent/.venv/`, `agent/.local_store/` are git-ignored.
- **Agent key isolation:** Startup lifespan asserts `AGENT_PRIVATE_KEY` derives to on-chain `aiAgent()` and refuses startup otherwise. `ChainClient` only signs `attachAIBrief` and 3-arg `anchorRoot(escrowId, index, root)`.
- **Prompt-injection & tamper defense:** Records are verified on-chain BEFORE Groq sees them; tampered records are excluded from the LLM prompt and flagged in `tamper_findings`. System prompt isolates party texts inside `<untrusted_evidence>` tags; output is Pydantic-validated with one repair retry and safe `PARTIAL` fallback.
- **Upload & rate limits:** 1 MB max upload (`413`), UTF-8 text-only check rejecting NUL/binary (`415`), per-IP rate limiting (`429`). Zero demo/tamper-mutation endpoints exist.
- **`contracts/` `npm audit --omit=dev`:** `0` vulnerabilities.
- **`web/` `npm audit --omit=dev`:** `2` advisories (`1 moderate, 1 high` in `next`'s bundled `postcss`, fix requires breaking upgrade to `next@16.4.6`).
- **`agent/` `pip-audit`:** `0` runtime vulnerabilities; `pytest 8.4.2` (dev/test runner only) reports `PYSEC-2026-1845` (fixed in `9.0.3`).

---

## Known Limitations
- Local FastAPI agent cannot run on Vercel; browsers may block `https://<vercel>` -> `http://localhost:8000` mixed content unless run locally (`npm run dev`). `/verify` works directly against Fuji with zero agent dependency.
- Arbitrators are chosen by the client and accepted by the freelancer; no staking, slashing, or appeals.
- Native AVAX only; optional USD labels are approximate testnet stand-ins.
- When `PINATA_JWT` is unset, records are stored in `agent/.local_store/` (`local:<sha256>`) and marked with a "Stored locally, not on IPFS" badge.
- Testnet only (Avalanche Fuji 43113).

---

## Manual QA Checklist (Per Role — After Human Fuji Deploy)

### 1. Client
- [ ] Connect Core Wallet on Fuji (chainId `43113`). Verify wrong-network banner blocks writes if switched away.
- [ ] On `/new`, verify conflict-of-interest & deadline validation catches duplicates and past dates; create a 3-milestone escrow.
- [ ] After freelancer accepts, deposit exact AVAX (`depositFunds`) and verify vault balance increases.
- [ ] Approve M1 (`approveMilestone`) and confirm freelancer payout + `ProofList` tx link.
- [ ] Open a dispute on M2 inside review window (`openDispute`) and verify approve/timeout buttons freeze.

### 2. Freelancer
- [ ] Accept escrow (`acceptContract`) and submit M1 deliverable (`submitMilestone`) with `TamperPanel` showing GREEN.
- [ ] Verify out-of-order milestone submission is disabled/blocked.
- [ ] Submit counter-evidence (`submitEvidence`) inside evidence window on M2 dispute.

### 3. Arbitrator (3 distinct wallets)
- [ ] Visit `/arbitrate` with an arbitrator wallet and confirm the disputed milestone appears.
- [ ] Request AI analysis (`AIBriefPanel`), confirm permanent `"Advisory only. Human arbitrators decide."` banner, and inspect criteria + anchored brief/action-log roots.
- [ ] Cast 2 matching votes (`VotePanel`) and confirm immediate payout; confirm 3rd arbitrator cannot vote afterwards.
- [ ] Test `/verify` independently with agent stopped: paste original text -> GREEN; alter line 2 + supply manifest -> RED `Line 2 tampered`.

---
**Phase 2 gate reached. Stopping here.**
