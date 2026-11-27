# Milestone-Based Freelance Escrow (Avalanche Fuji)

A client and a freelancer lock native AVAX in a smart contract across 3 ordered milestones;
line-level Merkle roots for specs, deliverables, evidence, AI briefs, and AI action logs are anchored
on-chain for tamper detection; and disputes are settled by **3 human arbitrators (2-of-3)**. An AI
agent (Groq) may only **advise** — it can never move funds or vote.

**Avalanche Fuji C-Chain testnet ONLY (chainId `43113`, hex `0xA869`). MetaMask primary wallet.**

---

## Live Avalanche Fuji Deployments (`chainId 43113`)

| Deployment | Contract Address | Explorer |
|---|---|---|
| **Main (`shared/deployment.json`, 7d/2d/3d/3d)** | `0x1F89e34895fE620936aA5B2a46A833978A205b49` | https://testnet.snowtrace.io/address/0x1F89e34895fE620936aA5B2a46A833978A205b49 |
| Main Deploy Tx (block `#61736810`) | `0x95b709a1776297651f9bddc3a79518911b70f35dc99be44c5bb3a7a92884322d` | https://testnet.snowtrace.io/tx/0x95b709a1776297651f9bddc3a79518911b70f35dc99be44c5bb3a7a92884322d |
| **Testing Profile (`shared/deployment.testing.json`, 300s/120s/600s/300s)** | `0x6305730e8f2F2d3116465b08F5F38d5EC841cB0f` | https://testnet.snowtrace.io/address/0x6305730e8f2F2d3116465b08F5F38d5EC841cB0f |
| Testing Deploy Tx (block `#61736824`) | `0xd55f4370d10d5ca07317cc9c1a4cc378b6b9423c87b58e3e00df2abf36075c30` | https://testnet.snowtrace.io/tx/0xd55f4370d10d5ca07317cc9c1a4cc378b6b9423c87b58e3e00df2abf36075c30 |
| Authorized `aiAgent()` | `0x3275F9E242cB235759AF9Cd3E3051607546CE7aA` | https://testnet.snowtrace.io/address/0x3275F9E242cB235759AF9Cd3E3051607546CE7aA |

---

## Architecture

```mermaid
flowchart TD
  Browser["Next.js Dashboard (Vercel / Local, viem + MetaMask)"] -->|Reads & Party Txs| Fuji["Avalanche Fuji (43113): FreelanceEscrow.sol"]
  Browser -->|Browser-only /verify| Fuji
  Browser -->|Prepare records & request brief| Agent["Local FastAPI Agent (port 8000)"]
  Agent -->|Reads & Integrity Gate| Fuji
  Agent -->|Verified texts only| Groq["Groq LLM API (Live JSON Mode)"]
  Agent -->|Store records & manifests| Storage["Pinata IPFS or LocalStore"]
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
- Open https://testnet.snowtrace.io/address/0x1F89e34895fE620936aA5B2a46A833978A205b49
- Call `recordId(escrowId, kind, index)` (`0=Spec, 1=Delivery, 2=EvidenceClient, 3=EvidenceFreelancer, 4=AIBrief, 5=AIActionLog`), then `verifyRoot(recId, root)` or `getAnchor(recId)`.
- Or open `/verify` in the web dashboard to compute the Merkle root in-browser and check `verifyRoot` directly against Fuji RPC with **no agent running**.
- **Manual Snowtrace source verification** (when `SNOWTRACE_API_KEY` is not set): run `cd contracts && npm run flatten` to generate `contracts/FreelanceEscrow.flat.sol`, open Snowtrace Testnet → Contract → Verify & Publish → Single File, Solidity `0.8.24`, Optimization `Yes` (`200` runs), EVM version `paris`, ABI-encoded constructor args (`aiAgent`, `604800`, `172800`, `259200`, `259200`).

## Local Run & Deployment

### 1. Local FastAPI Agent (`/agent`)
```powershell
cd agent
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Fill AGENT_PRIVATE_KEY, GROQ_API_KEY, GROQ_MODEL (e.g. openai/gpt-oss-120b), ALLOWED_ORIGINS
uvicorn app.main:app --port 8000
```
Set `ALLOWED_ORIGINS` to include `http://localhost:3000` and your Vercel domain (`https://<your-app>.vercel.app`). If a browser blocks mixed-content calls from an `https://` Vercel site to `http://localhost:8000`, run the dashboard locally (`cd web && npm run dev`) or use `/verify` on Vercel (which needs no agent).

### 2. Next.js Dashboard (`/web`)
```powershell
cd web
npm install
npm run sync-shared
npm run dev
```

### 3. Manual Vercel Deployment (`/web`)
*(Vercel CLI / `VERCEL_TOKEN` was not authenticated in this shell; import via Vercel Dashboard):*
1. Push this repo to GitHub and import it in https://vercel.com/new.
2. Set **Root Directory** to `web`.
3. Add these **Environment Variables** (Production & Preview):
   - `NEXT_PUBLIC_CONTRACT_ADDRESS=0x1F89e34895fE620936aA5B2a46A833978A205b49`
   - `NEXT_PUBLIC_FUJI_RPC_URL=https://api.avax-test.network/ext/bc/C/rpc`
   - `NEXT_PUBLIC_EXPLORER_BASE=https://testnet.snowtrace.io`
   - `NEXT_PUBLIC_AGENT_URL=http://localhost:8000`
   - `NEXT_PUBLIC_DEPLOY_BLOCK=61736810`
   - `NEXT_PUBLIC_IPFS_GATEWAY=https://gateway.pinata.cloud/ipfs`
   - `NEXT_PUBLIC_AVAX_USD_APPROX=25`
4. Click **Deploy**, add the resulting `https://<your-app>.vercel.app` origin to `ALLOWED_ORIGINS` in `agent/.env`, and verify the site loads read-only on `/escrow/1` without connecting a wallet.

### 4. Tests & Top-Level Commands
```bash
make test    # contracts + agent + web
make agent   # start local FastAPI agent on port 8000
make web     # start Next.js dev server on port 3000
make e2e     # run scripts/e2e_lifecycle.py against Fuji
```

## Known Limitations
- Local agent only (Vercel cannot hold `AGENT_PRIVATE_KEY`); `/verify` works browser-only without the agent.
- Records are stored locally (`local:<sha256>`, badged in UI) unless `PINATA_JWT` is set.
- Arbitrators are chosen by the client and accepted by the freelancer; no staking, slashing, or appeals.
- Native AVAX only; optional USD labels are approximate testnet stand-ins, not oracle prices.
- Source verification on Snowtrace is manual unless `SNOWTRACE_API_KEY` is provided.
- Testnet only (Avalanche Fuji `43113`). Not audited for mainnet.
