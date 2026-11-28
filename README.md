# Freelance Money Backer

**Pay for work done. Get paid for work delivered.**

Freelance Money Backer holds the client's AVAX in a non-custodial smart contract on **Avalanche Fuji** (`chainId 43113`) and releases it milestone by milestone. Every specification, delivery, fix request, evidence file, AI summary, and AI action log is fingerprinted on-chain using line-level Merkle roots. Disagreements are decided by **three human arbitrators (2-of-3)** — an AI assistant summarizes verified evidence via Groq but never votes or moves funds.

**Avalanche Fuji C-Chain testnet ONLY (chainId `43113`, hex `0xA869`). MetaMask primary wallet.**

---

## Live Avalanche Fuji Deployments (v2 — Active)

Full deployment history (including superseded v1 addresses) is in [`docs/DEPLOYMENTS.md`](docs/DEPLOYMENTS.md).

| Deployment | Contract Address | Explorer |
|---|---|---|
| **Main v2 (`shared/deployment.json`)** — 7d/7d/7d/5d/2d/3d/3d | `0x51458d645b20C0e2AE427CE5F30371C86Cf301AC` | https://testnet.snowtrace.io/address/0x51458d645b20C0e2AE427CE5F30371C86Cf301AC |
| Main v2 Deploy Tx (block `#61755958`) | `0x7671e6951e144d4b3259c62effe8412f60115607069e2b5cedaa09d23e2c6b56` | https://testnet.snowtrace.io/tx/0x7671e6951e144d4b3259c62effe8412f60115607069e2b5cedaa09d23e2c6b56 |
| **Testing Profile v2 (`shared/deployment.testing.json`)** — 120s/120s/120s/120s/90s/180s/120s | `0xD8f4E6003EA36618b6cB12A5D9b49307b0c3e071` | https://testnet.snowtrace.io/address/0xD8f4E6003EA36618b6cB12A5D9b49307b0c3e071 |
| Testing v2 Deploy Tx | `0x85df0311f3cacc2204770e61ef5dbaa1b17f618476134b2dd9c966eaa8846e84` | https://testnet.snowtrace.io/tx/0x85df0311f3cacc2204770e61ef5dbaa1b17f618476134b2dd9c966eaa8846e84 |
| Authorized `aiAgent()` | `0x3275F9E242cB235759AF9Cd3E3051607546CE7aA` | https://testnet.snowtrace.io/address/0x3275F9E242cB235759AF9Cd3E3051607546CE7aA |
| Protocol `treasury()` | `0xa7670bB61737cdFe5B2Fb924F8311179F842Cc44` | https://testnet.snowtrace.io/address/0xa7670bB61737cdFe5B2Fb924F8311179F842Cc44 |

---

## How It Works

1. **Lock** — Client creates a 3-milestone escrow with a fingerprinted spec; freelancer accepts terms and arbitrators; client deposits exact AVAX.
2. **Deliver** — Freelancer submits work milestone by milestone; files are fingerprinted on-chain. Client can approve, request up to **2 free fixes** (`requestRevision`), or propose a **split settlement** (`proposeSettlement` / `acceptSettlement`).
3. **Get paid** — Client clicks approve (`0.5%` platform fee), or anyone can trigger automatic release (`releaseAfterReviewTimeout`) after the 7-day review window.
4. **Disputes** — Either side can open a dispute. The AI assistant verifies on-chain fingerprints and writes an advisory summary via Groq. Three human arbitrators vote (`2-of-3`); a 3-way tie triggers one re-vote, then a 50/50 fallback split callable by anyone.

## Fee Model (Snapshotted per Escrow)
- **Platform fee:** `0.5%` (`50 bps`, capped at `200 bps`) charged only on funds paid to the freelancer (normal approval, review timeout, compromise settlement, or arbitration ruling). `0%` on refunds or cancellations.
- **Arbitration fee:** `2.0%` (`200 bps`, capped at `500 bps`) charged only when arbitrators actually vote on a ruling, split equally among the arbitrators who voted in the final round. `0%` on normal approvals, settlements, or 0-voter fallbacks.

## Architecture

```mermaid
flowchart TD
  Browser["Next.js Dashboard (Vercel / Local, viem + MetaMask)"] -->|Reads & Party Txs| Fuji["Avalanche Fuji (43113): FreelanceEscrow.sol (v2)"]
  Browser -->|Browser-only /verify| Fuji
  Browser -->|Prepare records & request brief| Agent["Local FastAPI Agent (port 8000)"]
  Agent -->|Reads & Integrity Gate| Fuji
  Agent -->|Verified texts only| Groq["Groq LLM API (Llama 3.3 70B default)"]
  Agent -->|Store records & manifests| Storage["Pinata IPFS or LocalStore"]
  Agent -->|attachAIBrief & 3-arg anchorRoot| Fuji
```

## AI Model Configuration (Groq + Llama)
- The default model in `agent/.env.example` and `agent/app/config.py` is **`llama-3.3-70b-versatile`** on **Groq**.
- `/health` reports the actual configured `provider` (`"Groq"`), `model`, and `groqMode` (`"live"` or `"mock"`), and the dashboard renders `"AI assistant: Llama 3.3 70B on Groq"` (or `"AI assistant: demo/mock mode"` when `GROQ_API_KEY` is blank).
- **Note on local overrides:** If your local gitignored `agent/.env` overrides `GROQ_MODEL` to a different model ID (for example because your Groq API key's enabled model list differs), the UI intentionally displays the exact model returned by `/health` so the label is always truthful. Enable `llama-3.3-70b-versatile` in Groq Console and set `GROQ_MODEL=llama-3.3-70b-versatile` to run Llama 3.3 70B live.

## How to Verify On-Chain Yourself
- Open https://testnet.snowtrace.io/address/0x51458d645b20C0e2AE427CE5F30371C86Cf301AC
- Call `recordId(escrowId, kind, index)` (`0=Spec, 1=Delivery, 2=EvidenceClient, 3=EvidenceFreelancer, 4=AIBrief, 5=AIActionLog, 6=RevisionRequest, 7=Settlement`), where Delivery & RevisionRequest use `index = milestoneIndex * 3 + revisionNumber`. Then call `verifyRoot(recId, root)` or `getAnchor(recId)`.
- Or open `/verify` in the dashboard to compute the fingerprint in-browser and check `verifyRoot` directly against Fuji RPC with **no backend running**.
- **Manual Snowtrace source verification:** `contracts/FreelanceEscrow.flat.sol` is generated via `cd contracts && npm run flatten` (Solidity `0.8.24`, Optimizer `Yes` (`50` runs), `viaIR: true`, EVM `paris`).

## Local Run & Deployment

### 1. Local FastAPI Agent (`/agent`)
```powershell
cd agent
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Fill AGENT_PRIVATE_KEY, GROQ_API_KEY (GROQ_MODEL=llama-3.3-70b-versatile), ALLOWED_ORIGINS
uvicorn app.main:app --port 8000
```

### 2. Next.js Dashboard (`/web`)
```powershell
cd web
npm install
npm run sync-shared
npm run dev
```

### 3. Live Cloud Deployments (Vercel — Frontend + AI Agent + Pinata IPFS)
- **Live Dashboard:** https://freelance-money-backer.vercel.app/
- **Live AI Agent API:** https://freelance-money-backer-agent.vercel.app/health
- **Frontend Root Directory:** `web`
  - `NEXT_PUBLIC_CONTRACT_ADDRESS=0x51458d645b20C0e2AE427CE5F30371C86Cf301AC`
  - `NEXT_PUBLIC_FUJI_RPC_URL=https://avalanche-fuji-c-chain-rpc.publicnode.com`
  - `NEXT_PUBLIC_EXPLORER_BASE=https://testnet.snowtrace.io`
  - `NEXT_PUBLIC_EXPLORER_TX_PATH=/tx/{hash}`
  - `NEXT_PUBLIC_EXPLORER_ADDRESS_PATH=/address/{address}`
  - `NEXT_PUBLIC_AGENT_URL=https://freelance-money-backer-agent.vercel.app`
  - `NEXT_PUBLIC_DEPLOY_BLOCK=61755958`
  - `NEXT_PUBLIC_IPFS_GATEWAY=https://gateway.pinata.cloud/ipfs`
  - `NEXT_PUBLIC_AVAX_USD_APPROX=25`
- **AI Agent Root Directory:** `agent` (Vercel Python Fluid Compute, Pinata IPFS permanent storage, live Groq analysis)

### 4. Tests & Commands
```bash
make test    # contracts + agent + web
make agent   # start local FastAPI agent on port 8000
make web     # start Next.js dev server on port 3000
make e2e     # run scripts/e2e_lifecycle.py against Fuji testing v2
```

## Known Limitations
- Local agent only (Vercel does not hold `AGENT_PRIVATE_KEY`); `/verify` and all escrow reads/writes work browser-only without the agent.
- Records use local content-addressed storage (`local:<sha256>`) unless `PINATA_JWT` is set.
- Arbitrators are chosen by the client and accepted by the freelancer; no staking, slashing, or appeals.
- Native AVAX only; optional USD hints are approximate testnet values, not live oracle prices.
- Testnet only (Avalanche Fuji `43113`). Not audited for mainnet.
