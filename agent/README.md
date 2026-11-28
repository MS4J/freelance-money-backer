# Freelance Money Backer — AI Evidence Assistant & Optional Keeper

FastAPI service that prepares fingerprinted records, verifies records on Avalanche Fuji,
produces **advisory-only** dispute summaries via Groq (`llama-3.3-70b-versatile` by default,
or deterministic mock mode), anchors its action log on-chain via
`FreelanceEscrow.anchorRoot(escrowId, index, root)`, and optionally runs a permissionless
background keeper (`KEEPER_ENABLED=true`).

## Setup & Run (local)

```powershell
# PowerShell (Windows)
cd agent
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Fill AGENT_PRIVATE_KEY (and optional GROQ_API_KEY, PINATA_JWT, KEEPER_PRIVATE_KEY) in .env
uvicorn app.main:app --port 8000
```

## Notes
- **Startup guard:** The server refuses to start unless the address derived from `AGENT_PRIVATE_KEY` equals `aiAgent()` on the deployed contract.
- **Model label:** `/health` returns `provider: "Groq"`, `model: "<actual GROQ_MODEL>"`, and `groqMode: "live" | "mock"`. The dashboard displays the exact running model (default `llama-3.3-70b-versatile` → `"AI assistant: Llama 3.3 70B on Groq"`).
- **Mock mode:** When `GROQ_API_KEY` is blank, `/health` reports `groqMode: "mock"` and `/analyze` uses a deterministic local analyzer.
- **Optional Keeper:** Set `KEEPER_ENABLED=true` and `KEEPER_PRIVATE_KEY` (must differ from `AGENT_PRIVATE_KEY`) to scan every 60s and call permissionless `expireContract`, `releaseAfterReviewTimeout`, and `executeFallback`.
- **Storage:** Uses Pinata IPFS when `PINATA_JWT` is set (`storage: "pinata"`), otherwise local content-addressed storage (`storage: "local"`).
- **CORS:** Set `ALLOWED_ORIGINS` in `.env` to include `http://localhost:3000` and your Vercel URL (`https://freelance-money-backer.vercel.app`).
- **Tests:** `.\.venv\Scripts\pytest.exe tests`
