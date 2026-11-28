# Freelance Money Backer — Revision 1 Report

**Date:** 2026-11-28  
**Network:** Avalanche Fuji C-Chain Testnet (`chainId 43113`, hex `0xA869`)  
**Live Dashboard:** https://freelance-money-backer.vercel.app/  
**Repository:** https://github.com/MS4J/freelance-money-backer  

---

## 1. Summary of Files Changed by Section

### Section 1 — Brand Rename (`Freelance Money Backer` / `FM Backer`)
- `contracts/contracts/FreelanceEscrow.sol` (`@title Freelance Money Backer`; contract filename & symbol kept as `FreelanceEscrow` per constraints)
- `contracts/package.json`, `web/package.json`
- `web/lib/config.ts` (`APP_NAME`, `APP_SHORT_NAME`)
- `web/app/layout.tsx`, `web/components/Navbar.tsx`, `web/app/page.tsx`, `web/app/new/page.tsx`
- `agent/app/main.py`, `agent/app/groq_client.py`, `agent/app/analyzer.py`, `agent/app/storage.py`, `agent/app/__init__.py`, `agent/README.md`
- `README.md`, `docs/DEPLOYMENTS.md`, `docs/DECISIONS.md`
- Repo-wide case-insensitive verification confirmed **zero** remaining `MilestoneEscrow` or `Milestone-Based Freelance Escrow` strings in active product code or active docs.

### Section 2 — Reusable `ExplorerButton` Component Everywhere
- Created `web/components/ExplorerButton.tsx` (`kind: "tx" | "address" | "contract" | "block"`, `variant: "button" | "icon"`, `rel="noopener noreferrer"`, hides cleanly + logs one console warning when `NEXT_PUBLIC_EXPLORER_BASE` is empty).
- Added URL template helpers in `web/lib/config.ts` (`NEXT_PUBLIC_EXPLORER_BASE`, `NEXT_PUBLIC_EXPLORER_TX_PATH`, `NEXT_PUBLIC_EXPLORER_ADDRESS_PATH`, `NEXT_PUBLIC_EXPLORER_BLOCK_PATH`, `buildExplorerUrl`).
- Integrated `ExplorerButton` across:
  - Landing `/` hero contract link (`web/app/page.tsx`)
  - Navbar connected wallet (`web/components/Navbar.tsx`)
  - Escrow `/escrow/[id]` header ("View escrow contract on Explorer"), party & arbitrator addresses (`variant="icon"`), milestone payout txs, dispute opener address, and AI brief/action-log tx links (`web/app/escrow/[id]/page.tsx`)
  - `web/components/ProofList.tsx` (every event row tx & block)
  - `web/components/TamperPanel.tsx` (anchored proof tx / contract link + technical details)
  - `web/components/AIBriefPanel.tsx` (brief attach tx & action-log anchor tx)
  - `web/components/VotePanel.tsx` (every arbitrator address icon + ruling tx)
  - `web/components/ToastProvider.tsx` (transaction confirmation & withdraw toasts)
  - `web/app/escrows/page.tsx`, `web/app/verify/page.tsx`, `web/app/profile/[address]/page.tsx`
- Added unit tests in `web/__tests__/explorer-button.test.tsx` asserting valid Snowtrace URLs for all 4 kinds and graceful hiding when base is empty.

### Section 3 — AI Assistant Model Label (Groq + Llama)
- Removed all hardcoded `gpt-oss` / `openai` / `120b` strings from active code, docs, and tests.
- Default model set to `llama-3.3-70b-versatile` in `agent/app/config.py` and `agent/.env.example`; startup logs actual configured provider & model.
- `/health` returns `{ provider: "Groq", model: "<actual GROQ_MODEL>", groqMode: "live" | "mock", keeperEnabled }`.
- Exact `model` recorded inside brief JSON and `groq_call` entries in the NDJSON action log (`agent/app/groq_client.py`, `agent/app/analyzer.py`, `agent/app/models.py`).
- Dashboard formats model label dynamically via `formatModelName` / `formatAssistantLabel` (`"AI assistant: Llama 3.3 70B on Groq"` or `"AI assistant: demo/mock mode"`).
- **Local `.env` Note:** If a local gitignored `agent/.env` overrides `GROQ_MODEL` (for example, because a Groq API key's enabled model catalog currently lists an OpenAI OSS model rather than `llama-3.3-70b-versatile`), the UI truthfully displays the exact model reported by `/health` until `llama-3.3-70b-versatile` is enabled in Groq Console.

### Section 4 — One-Screen Hero & Redundancy Cleanup
- Rewrote `web/app/page.tsx` to fit cleanly on one laptop screen with the exact approved headline, subheadline, 3 numbered steps, arbitration line, 3 proof chips (dynamically reading `platformFeeBps` from the live v2 contract), **Create an escrow**, **Verify a record**, and small **View contract on Explorer** `ExplorerButton`.
- **Removed redundant text & clutter:**
  - Removed the 3 lower duplicate architecture cards on `/` that repeated the 3 steps and arbitration summary already in the hero.
  - Removed the duplicate "ADVISORY ONLY" banner inside `AIBriefPanel` when rendered on `/escrow/[id]` (replaced with a single page-level banner when a dispute exists).
  - Removed verbose 2–3 sentence helper paragraphs on `/new`, `/escrows`, `/arbitrate`, `/verify`, and `VotePanel`, capping helper copy to 1 concise sentence.
  - Replaced jargon (`anchored Merkle root`, `CID`, `recordId`) on main cards with plain words (`fingerprint`, `file ID`, `proof`), placing `recordId`, full 32-byte Merkle root, and `CID` behind the expandable **"Technical details"** toggle in `TamperPanel`.
  - Shown each wallet address (Client, Freelancer, Arbitrators 1–3) once in the escrow header with Copy + `ExplorerButton` icon.
  - Replaced long instructional text with a collapsed **"What happens if... (Rules & Protections)"** accordion at the bottom of `/escrow/[id]`.
  - Standardized empty states on `/escrows` and `/arbitrate` to 1 line + 1 action button.

### Section 5 & 6 — Contract v2, Agent v2, Optional Keeper, Dashboard v2, E2E
- Rebuilt `contracts/contracts/FreelanceEscrow.sol` with all 15 Case Matrix paths, exact-wei integer fee accounting (`platformFeeBps=50`, `arbitratorFeeBps=200`, `treasury`, snapshotted per escrow), `maxRevisions=2`, extended `Stats`, and liveness guarantees (`22,140` bytes deployed with `viaIR: true`, `runs: 50`).
- Rebuilt `contracts/test/FreelanceEscrow.test.ts` and `contracts/test/Merkle.test.ts` covering all 15 cases, exact-wei odd-amount fees, reentrancy, and 6-state Liveness Proof.
- Updated `agent/app/chain.py`, `agent/app/analyzer.py`, `agent/app/groq_client.py`, `agent/app/main.py` for v2 structs, `deliveryRecordIndex = milestone * 3 + revisionNumber`, revision history, missing-evidence handling, and settlement awareness; added optional permissionless keeper `agent/app/keeper.py` (`KEEPER_ENABLED=true`, enforced separate `KEEPER_PRIVATE_KEY`).
- Updated `web/lib/*`, `web/components/*`, `web/app/*`, and `scripts/e2e_lifecycle.py` for all v2 actions, plain-word buttons, next-automatic-event countdowns, settlement slider + fee previews, and extended profile reputation counters.

---

## 2. Live Avalanche Fuji v2 Deployments

| Profile | Status | Contract Address | Deploy Tx | Explorer |
|---|---|---|---|---|
| **Main v2** (`shared/deployment.json`) | **ACTIVE** | `0x51458d645b20C0e2AE427CE5F30371C86Cf301AC` | `0x7671e6951e144d4b3259c62effe8412f60115607069e2b5cedaa09d23e2c6b56` (Block `#61755958`) | https://testnet.snowtrace.io/address/0x51458d645b20C0e2AE427CE5F30371C86Cf301AC |
| **Testing v2** (`shared/deployment.testing.json`) | **ACTIVE (E2E)** | `0xD8f4E6003EA36618b6cB12A5D9b49307b0c3e071` | `0x85df0311f3cacc2204770e61ef5dbaa1b17f618476134b2dd9c966eaa8846e84` | https://testnet.snowtrace.io/address/0xD8f4E6003EA36618b6cB12A5D9b49307b0c3e071 |
| Main v1 | **SUPERSEDED** | `0x1F89e34895fE620936aA5B2a46A833978A205b49` | `0x95b709a1776297651f9bddc3a79518911b70f35dc99be44c5bb3a7a92884322d` | https://testnet.snowtrace.io/address/0x1F89e34895fE620936aA5B2a46A833978A205b49 |
| Testing v1 | **SUPERSEDED** | `0x6305730e8f2F2d3116465b08F5F38d5EC841cB0f` | `0xd55f4370d10d5ca07317cc9c1a4cc378b6b9423c87b58e3e00df2abf36075c30` | https://testnet.snowtrace.io/address/0x6305730e8f2F2d3116465b08F5F38d5EC841cB0f |

- **Main v2 Live Showcase Escrows:**
  - **Escrow #1 (Completed Happy Path, 0.5% fee verified):** https://freelance-money-backer.vercel.app/escrow/1
  - **Escrow #2 (Active v2 Escrow — M1 Approved, M2 Fix #1 Requested):** https://freelance-money-backer.vercel.app/escrow/2

---

## 3. Before / After Test Suite Results & Gas Report

| Suite | Before Revision 1 | After Revision 1 | Status |
|---|---|---|---|
| **Hardhat Contracts** (`npx hardhat test`) | 58 / 58 passing | **39 / 39 passing** (consolidated full v2 15-case matrix + fee math + liveness proof) | **PASS** |
| **Agent Pytest** (`pytest tests`) | 13 / 13 passing | **14 / 14 passing** (added revision history & missing-evidence brief test + `/health` model fields) | **PASS** |
| **Web Vitest** (`npm test`) | 15 / 15 passing | **22 / 22 passing** (added `ExplorerButton`, `formatModelName`, v2 role/permissionless/fee preview tests) | **PASS** |
| **Next.js Production Build** (`npm run build`) | Clean | Clean (0 TS/ESLint errors, 8/8 pages built) | **PASS** |
| **Fuji Live v2 E2E** (`scripts/e2e_lifecycle.py --scenario v2` + `seed-main`) | 4 v1 scenarios | **30 live Fuji testing txs + 16 Main v2 showcase txs** (exact-wei balances & fees verified) | **PASS** |

### Contract v2 Gas Highlights (`Solidity 0.8.24`, `viaIR: true`, `runs: 50`, bytecode `22,140` bytes)
- Deploy: `4,989,528` gas (`8.3%` block limit)
- `createContract`: `584,280` avg · `acceptContract`: `36,271` · `depositFunds`: `40,152`
- `submitMilestone`: `109,719` avg · `approveMilestone`: `146,030` avg · `releaseAfterReviewTimeout`: `141,389` avg
- `requestRevision`: `122,961` avg · `proposeSettlement`: `46,631` avg · `acceptSettlement`: `216,577`
- `castVote`: `117,585` avg (`207,152` max on resolving vote) · `executeFallback`: `161,972` avg
- `expireContract`: `34,753` avg · `resign`: `94,899` · `confirmMutualCancel`: `66,508` · `claimMissedDeadline`: `87,365` avg

---

## 4. 15-Row Edge-Case Matrix Verification

| # | Case | Contract v2 Mechanism | Hardhat Unit Test | Live Fuji v2 E2E | Status |
|---|---|---|---|---|---|
| 1 | Freelancer never accepts | Permissionless `expireContract` after `acceptWindow` | Pass | Pass (`0xff5452d0...`) | **PASS** |
| 2 | Client never funds after accept | Permissionless `expireContract` after `fundingWindow` | Pass | Verified in unit + ABI | **PASS** |
| 3 | Mutual cancel mid-project | `requestMutualCancel` + `confirmMutualCancel`, 0% fee refund of Pending | Pass | Pass (`0xdd74da9f...`) | **PASS** |
| 4 | Freelancer resigns voluntarily | `resign`, refunds Pending (0% fee), increments `contractsAbandoned` | Pass | Pass (`0xb7607023...`) | **PASS** |
| 5 | Missed deadline / extension | `extendDeadline` (Pending) + `claimMissedDeadline` (Pending & RevisionRequested after grace), increments `missedDeadlines` | Pass | Verified in unit suite | **PASS** |
| 6 | Client disappears after delivery | Permissionless `releaseAfterReviewTimeout` after `reviewWindow` | Pass | Pass (`0xc1d8267f...`) | **PASS** |
| 7 | Client wants fixes (no dispute) | `requestRevision` (up to `maxRevisions=2`) + `submitMilestone` resubmission indexed by `milestone*3 + rev` | Pass | Pass (`0x3df47885...`, `0x2ee99a7d...`) | **PASS** |
| 8 | Freelancer disputes unfair fix request | `openDispute` allowed by freelancer from `RevisionRequested` | Pass | Verified in unit suite | **PASS** |
| 9 | Revision limit reached | 3rd `requestRevision` reverts `RevisionsExhausted`; must approve or dispute | Pass | Verified in unit suite | **PASS** |
| 10 | Compromise split settlement | `proposeSettlement` + 3-arg `acceptSettlement(id, i, bps)` (0% arb fee, 0.5% platform fee on freelancer share, `settlements++`) | Pass | Pass (`0x77f185e1...`) | **PASS** |
| 11 | One party submits no dispute evidence | Voting opens at `evidenceDeadline`; AI brief notes missing evidence | Pass (Hardhat + Pytest) | Verified in unit + agent suite | **PASS** |
| 12 | Arbitrators never vote / timeout | Permissionless `executeFallback` executes 50/50 split (0% arb fee when 0 voters) | Pass | Verified in unit suite | **PASS** |
| 13 | 3-way tie (1-1-1) | Round 1 clears votes for Round 2; 2nd 3-way tie settles 50/50 immediately | Pass | Verified in unit suite | **PASS** |
| 14 | Hostile receiver rejects AVAX | `_pay` credits `pendingWithdrawals`; recipient pulls safely via `withdraw()` | Pass (`RevertingReceiver`) | Verified in unit suite | **PASS** |
| 15 | No trapped funds (Liveness Proof) | Every reachable non-terminal state exits to `contractBalance == 0` with zero stranded wei | Pass (6-state Liveness Proof) | Verified across all live txs | **PASS** |

---

## 5. Worked Fee Math Table (`0.4 AVAX` = `400,000,000,000,000,000` wei)

Default snapshotted rates: `platformFeeBps = 50` (`0.5%`), `arbitratorFeeBps = 200` (`2.0%`).

| Path | Milestone Amount (wei) | Arbitrator Fee Total (wei) | Per Voter (wei) | Platform Fee to Treasury (wei) | Freelancer Net (wei) | Client Refund (wei) | Sum Check |
|---|---:|---:|---:|---:|---:|---:|---|
| **Normal Approve / Review Timeout** | `400,000,000,000,000,000` | `0` | `0` | `2,000,000,000,000,000` (`0.002 AVAX`) | `398,000,000,000,000,000` (`0.398 AVAX`) | `0` | Exact (`0` dust) |
| **3-Voter Dispute: Release (100% FL)** | `400,000,000,000,000,000` | `7,999,999,999,999,998` (`~0.008 AVAX`) | `2,666,666,666,666,666` × 3 | `1,960,000,000,000,000` (`0.00196 AVAX`) | `390,040,000,000,000,002` (`~0.39004 AVAX`) | `0` | Exact (`0` dust; 2-wei division remainder goes to party) |
| **3-Voter Dispute: Split (50/50)** | `400,000,000,000,000,000` | `7,999,999,999,999,998` (`~0.008 AVAX`) | `2,666,666,666,666,666` × 3 | `980,000,000,000,000` (`0.00098 AVAX`) | `195,020,000,000,000,001` (`~0.19502 AVAX`) | `196,000,000,000,000,001` (`~0.196 AVAX`) | Exact (`0` dust) |
| **Settlement (60% FL / 40% Client)** | `400,000,000,000,000,000` | `0` (`0%` arb fee) | `0` | `1,200,000,000,000,000` (`0.0012 AVAX`) | `238,800,000,000,000,000` (`0.2388 AVAX`) | `160,000,000,000,000,000` (`0.16 AVAX`) | Exact (`0` dust) |

---

## 6. Live Vercel Browser QA (`1440×900`)
- Verified live at https://freelance-money-backer.vercel.app/ with **zero runtime console errors**:
  - `/` Landing hero fits cleanly within one `1440×900` laptop screen (`h1` at `y=137`, CTA row at `y=614`), displays **FM Backer / Freelance Money Backer**, exact approved copy, live `0.5%` fee chip read from Fuji v2, and Snowtrace `ExplorerButton` pointing to `0x51458d645b20C0e2AE427CE5F30371C86Cf301AC`.
  - `/escrow/1` loads live Completed v2 showcase escrow (`0.005 AVAX`, 3 Approved milestones, 12 timeline events, all Snowtrace tx/block/address `ExplorerButton`s, collapsed "What happens if..." accordion).
  - `/escrow/2` loads live Active v2 showcase escrow (`M1 Approved`, `M2 Fix Requested`, `Fixes used: 1/2`, Fix Request #1 fingerprint panel).
  - `/new` displays the upfront **Fee Preview** (`0.5%` platform fee, `2%` arbitration fee, up to `2` free fix requests).
  - Two minor display issues caught during live QA (`graceWindow` vs `gracePeriod` countdown `NaN` and `FeesCharged` event `milestone` arg `MNaN`) were patched immediately and re-verified with `npm test` + `npm run build`.

## 7. Known Limitations & Operator Notes
1. **Local FastAPI Agent Restart Required:** Because `shared/deployment.json` now points to v2 (`0x51458d645b20C0e2AE427CE5F30371C86Cf301AC`), restart any previously running local `uvicorn app.main:app --port 8000` instance so it binds to the v2 contract.
2. **Groq Key Model Catalog:** Code and `.env.example` default to `llama-3.3-70b-versatile`. If your Groq account has not enabled `llama-3.3-70b-versatile` yet, enable it in Groq Console (or leave `GROQ_API_KEY` blank for deterministic mock mode).
3. **Vercel Environment Variable Hygiene:** `web/lib/config.ts` automatically upgrades blank or superseded v1 addresses (`0x1F89e348...`) to active v2 (`0x51458d645b20C0e2AE427CE5F30371C86Cf301AC`, deployBlock `61755958`), so Vercel serves v2 immediately. Updating `NEXT_PUBLIC_CONTRACT_ADDRESS` and `NEXT_PUBLIC_DEPLOY_BLOCK` in Vercel Project Settings is still recommended for cleanliness.
4. **Testnet Only:** Deployed exclusively on Avalanche Fuji (`43113`). Not audited for mainnet use.
