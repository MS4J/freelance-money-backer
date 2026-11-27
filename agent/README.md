# Freelance Escrow AI Dispute Agent

FastAPI service that prepares Merkle-manifested records, verifies records on Avalanche Fuji,
produces **advisory-only** dispute briefs via Groq (or deterministic mock mode), and anchors
its action log on-chain via `FreelanceEscrow.anchorRoot(escrowId, index, root)`.

## Setup & Run (local)

```powershell
# PowerShell (Windows)
cd agent
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Fill AGENT_PRIVATE_KEY (and optional GROQ_API_KEY, PINATA_JWT) in .env
uvicorn app.main:app --port 8000
```

```bash
# bash
cd agent
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --port 8000
```

## Notes
- **Startup guard:** The server refuses to start unless the address derived from `AGENT_PRIVATE_KEY` equals `aiAgent()` on the deployed contract.
- **Mock mode:** When `GROQ_API_KEY` is blank, `/health` reports `groqMode: "mock"` and `/analyze` uses a deterministic local analyzer.
- **Storage:** Uses Pinata IPFS when `PINATA_JWT` is set (`storage: "pinata"`), otherwise local content-addressed storage (`storage: "local"`).
- **CORS:** Set `ALLOWED_ORIGINS` in `.env` to include `http://localhost:3000` and your Vercel URL (`https://your-app.vercel.app`).
- **Tests:** `.\.venv\Scripts\pytest.exe tests`
