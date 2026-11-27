.PHONY: agent web e2e test

agent:
	cd agent && .venv/Scripts/uvicorn.exe app.main:app --port 8000 || (cd agent && .venv/bin/uvicorn app.main:app --port 8000)

web:
	cd web && npm run dev

e2e:
	agent/.venv/Scripts/python.exe scripts/e2e_lifecycle.py || agent/.venv/bin/python scripts/e2e_lifecycle.py

test:
	cd contracts && npx hardhat test
	cd agent && .venv/Scripts/pytest.exe tests || .venv/bin/pytest tests
	cd web && npm test
