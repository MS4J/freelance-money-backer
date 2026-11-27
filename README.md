# Milestone-Based Freelance Escrow (Avalanche Fuji)

A client and a freelancer lock native AVAX in a smart contract across 3 ordered milestones;
line-level Merkle roots for specs, deliverables, evidence, AI briefs, and AI action logs are anchored
on-chain for tamper detection; and disputes are settled by **3 human arbitrators (2-of-3)**. An AI
agent (Groq) may only **advise** — it can never move funds or vote.

**Testnet only (Avalanche Fuji C-Chain, chainId 43113).**

```
/contracts   Hardhat (TypeScript) project — FreelanceEscrow.sol, tests, deploy scripts
/shared      ABI, deployment.json, Merkle spec + reference implementation + test vectors
/agent       Python/FastAPI AI dispute agent (Groq JSON mode + Merkle gate + Pinata/local store)
/web         Next.js (App Router, TypeScript, Tailwind, viem) dashboard for Core Wallet
/scripts     e2e_lifecycle.py integration test covering all 4 workflows
/docs        DECISIONS.md, REMIX_DEPLOY.md, PHASE_1_REPORT.md, PHASE_2_REPORT.md
```

## Architecture

```mermaid
flowchart TD
  Browser["Next.js Dashboard (Vercel / Local, viem + Core Wallet)"] -->|Reads & Party Txs| Fuji["Avalanche Fuji: FreelanceEscrow.sol"]
  Browser -->|Browser-only /verify| Fuji
  Browser -->|Prepare records & request brief| Agent["Local FastAPI Agent (port 8000)"]
  Agent -->|Reads & Integrity Gate| Fuji
  Agent -->|Verified texts only| Groq["Groq LLM API (Advisory JSON)"]
  Agent -->|Pin records & manifests| Storage["Pinata IPFS or LocalStore"]
  Agent -->|attachAIBrief & 3-arg anchorRoot| Fuji
```

## Roles & Workflow
1. **Client:** Creates a 3-milestone escrow (`createContract`) anchoring the spec root, deposits exact AVAX (`depositFunds`), approves milestones (`approveMilestone`), or reclaims missed deadlines (`claimMissedDeadline`).
2. **Freelancer:** Accepts terms and arbitrator panel (`acceptContract`), submits deliverables in order (`submitMilestone`), claims after review timeout (`claimAfterReviewTimeout`).
3. **Human Arbitrators (3 wallets):** When a dispute is opened (`openDispute`) and evidence submitted (`submitEvidence`), arbitrators review verified evidence + the advisory AI brief and vote (`castVote`). Two matching votes settle immediately; a 3-way split triggers one re-vote round, then automatic 50/50 split (`executeFallback` after deadline).
4. **AI Agent (`aiAgent` address):** Runs integrity gate first, sends only verified records to Groq, attaches advisory brief (`attachAIBrief`), and anchors its NDJSON action log (`anchorRoot(escrowId, index, root)`).

## Line-Level Merkle Rules
Raw UTF-8 bytes have `CRLF` normalized to `LF`, at most one trailing `LF` stripped (empty input = 0 lines), and are split on `LF`. Each 0-based line `i` is hashed as `keccak256(0x00 || uint32_be(i) || line_bytes)`, paired into internal nodes `keccak256(0x01 || left || right)` (odd last nodes promoted unchanged), and wrapped as `keccak256(0x02 || uint32_be(leafCount) || treeRoot)`. Full specification: [`shared/MERKLE_SPEC.md`](shared/MERKLE_SPEC.md).

## How to Verify On-Chain Yourself
- Contract address & deploy metadata: [`shared/deployment.json`](shared/deployment.json) (populated by `npm run deploy:fuji` in `contracts/`).
- Call `recordId(escrowId, kind, index)` (`0=Spec, 1=Delivery, 2=EvidenceClient, 3=EvidenceFreelancer, 4=AIBrief, 5=AIActionLog`), then `verifyRoot(recId, root)` or `getAnchor(recId)` on the Fuji block explorer (`<EXPLORER_BASE_URL>/address/<contractAddress>`).
- Or open `/verify` in the web dashboard to compute the Merkle root in-browser and check `verifyRoot` directly against Fuji RPC with **no agent running**.

## Setup & Run

### 1. Contracts (Phase 1)
```powershell
cd shared; npm install
cd ..\contracts; npm install
npm run compile
npm test
# Deploy to Fuji (requires funded throwaway key in contracts/.env):
npm run deploy:fuji
```

### 2. Local FastAPI Agent (Phase 2)
```powershell
cd agent
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Fill AGENT_PRIVATE_KEY (must match on-chain aiAgent()), optional GROQ_API_KEY & PINATA_JWT
uvicorn app.main:app --port 8000
```
*Note on Vercel HTTPS → localhost:* Some browsers block mixed-content requests from an `https://` Vercel page to `http://localhost:8000`. Run the dashboard locally (`cd web && npm run dev`) for full agent flows, or use `/verify` on Vercel which requires no agent.

### 3. Next.js Dashboard (Phase 2)
```powershell
cd web
npm install
npm run sync-shared
npm run dev
```

### 4. Tests & End-to-End Integration
```powershell
# All unit tests (contracts + agent pytest + web vitest)
make test
# Or in PowerShell:
cd contracts; npx hardhat test; cd ..\agent; .\.venv\Scripts\pytest.exe tests; cd ..\web; npm test

# E2E integration against Fuji (fill .env.test first, start agent):
.\agent\.venv\Scripts\python.exe scripts\e2e_lifecycle.py
```

## Known Limitations
- Local agent only: Vercel cannot host the private-key FastAPI agent; it runs on the operator's machine.
- Arbitrators are chosen by the client and accepted by the freelancer; no staking, slashing, or appeals.
- `anchorRoot` is restricted to `aiAgent()` and its `AIActionLog` namespace (`uint8` index, 0..255).
- Native AVAX only; optional USD labels are approximate testnet stand-ins, not oracle prices.
- Testnet only (Avalanche Fuji 43113). Not audited for mainnet.
