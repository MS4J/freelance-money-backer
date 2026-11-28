"""FastAPI endpoint and startup-check tests."""

from __future__ import annotations

from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.analyzer import DisputeAnalyzer, ProgressTracker
from app.config import Settings
from app.groq_client import GroqAnalyzerClient
from app.main import AgentContainer, create_app
from app.merkle import ZERO32, build_manifest
from app.storage import LocalStorage


class FakeApiChain:
    def __init__(self, agent_addr: str = "0xAgent", on_chain_agent: str = "0xAgent") -> None:
        self.agent_address = agent_addr
        self._on_chain_agent = on_chain_agent
        self.contract_address = "0xContract"
        self.anchors: dict[str, str] = {}
        self.milestone_status = 4
        self.ai_brief_attached = False
        self.spec_cid = ""
        self.deliv_cid = ""

    def get_chain_id(self) -> int:
        return 43113

    def get_ai_agent(self) -> str:
        return self._on_chain_agent

    def get_balance_wei(self) -> int:
        return 10**18

    def record_id(self, escrow_id: int, kind: int, index: int) -> str:
        return f"0x{escrow_id:060x}{kind:02x}{index:02x}"

    def get_anchor(self, rec_id: str) -> dict:
        r = self.anchors.get(rec_id, ZERO32)
        return {"root": r, "anchoredBy": "0xClient" if r != ZERO32 else "0x0", "timestamp": 123}

    def verify_root(self, rec_id: str, root: str) -> bool:
        return self.anchors.get(rec_id, "").lower() == root.lower()

    def get_escrow(self, escrow_id: int) -> dict:
        return {
            "client": "0xClient",
            "freelancer": "0xFreelancer",
            "arbitrators": ["0xA1", "0xA2", "0xA3"],
            "status": 3,
            "totalAmount": 100,
            "paidToFreelancer": 0,
            "specCid": self.spec_cid,
            "createdAt": 1,
        }

    def get_milestone(self, escrow_id: int, index: int) -> dict:
        return {
            "amount": 100,
            "deadline": 999999,
            "submittedAt": 1,
            "status": self.milestone_status,
            "deliverableCid": self.deliv_cid,
        }

    def get_dispute(self, escrow_id: int, index: int) -> dict:
        return {
            "opener": "0xClient",
            "round": 1,
            "votingOpensAt": 10,
            "votingDeadline": 100,
            "evidenceDeadline": 10,
            "evidenceClientSubmitted": False,
            "evidenceFreelancerSubmitted": False,
            "aiBriefAttached": self.ai_brief_attached,
            "recommendation": 0,
            "votes": [0, 0, 0],
            "outcomeExecuted": False,
            "finalOutcome": 0,
        }

    def get_evidence_and_brief_cids(self, escrow_id: int, index: int) -> dict:
        return {"evidenceClientCid": None, "evidenceFreelancerCid": None, "briefCid": None}

    def attach_ai_brief(self, *args) -> str:
        return "0x" + "11" * 32

    def anchor_root(self, *args) -> str:
        return "0x" + "22" * 32


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        fuji_rpc_url="http://localhost:8545",
        agent_private_key="0x" + "11" * 32,
        groq_api_key="",
        groq_model="llama-3.3-70b-versatile",
        pinata_jwt="",
        ipfs_gateway="https://gateway.pinata.cloud/ipfs",
        local_storage_dir=tmp_path,
        allowed_origins=["http://localhost:3000"],
        deployment_path=tmp_path / "dep.json",
        abi_path=tmp_path / "abi.json",
        allow_local_chain=True,
        rate_limit_per_min=60,
        max_upload_bytes=1024 * 1024,
        contract_address="0xContract",
        deploy_block=0,
        chain_id=43113,
    )


def _container(tmp_path: Path, chain: FakeApiChain) -> AgentContainer:
    settings = _make_settings(tmp_path)
    storage = LocalStorage(tmp_path)
    groq = GroqAnalyzerClient("", "mock")
    tracker = ProgressTracker()
    analyzer = DisputeAnalyzer(chain=chain, storage=storage, groq=groq, tracker=tracker)
    return AgentContainer(
        settings=settings,
        chain=chain,  # type: ignore[arg-type]
        storage=storage,
        groq=groq,
        tracker=tracker,
        analyzer=analyzer,
    )


def test_startup_refuses_unauthorized_agent(tmp_path: Path) -> None:
    chain = FakeApiChain(agent_addr="0xWrong", on_chain_agent="0xRealAgent")
    app = create_app(_container(tmp_path, chain))
    with pytest.raises(RuntimeError, match="Startup refused"):
        with TestClient(app):
            pass


def test_health_prepare_verify_and_analyze_guards(tmp_path: Path) -> None:
    chain = FakeApiChain()
    cont = _container(tmp_path, chain)
    app = create_app(cont)

    with TestClient(app) as client:
        h = client.get("/health")
        assert h.status_code == 200
        assert h.json() == {
            "ok": True,
            "chainId": 43113,
            "contract": "0xContract",
            "agentAddress": "0xAgent",
            "agentIsAuthorized": True,
            "storage": "local",
            "provider": "Groq",
            "model": "mock",
            "groqMode": "mock",
            "groqModel": "mock",
            "keeperEnabled": False,
        }

        # Prepare via JSON
        prep = client.post("/records/prepare", json={"text": "line1\nline2\nline3", "label": "spec"})
        assert prep.status_code == 200
        pdata = prep.json()
        cid = pdata["cid"]
        assert pdata["leafCount"] == 3

        # Reject binary upload & >1MB upload
        bin_resp = client.post(
            "/records/prepare",
            files={"file": ("bad.bin", b"\x00\x01\x02", "application/octet-stream")},
        )
        assert bin_resp.status_code == 415

        big_resp = client.post("/records/prepare", json={"text": "a" * (1024 * 1024 + 5)})
        assert big_resp.status_code == 413

        # Seed anchor and verify green
        rec_id = chain.record_id(1, 0, 0)
        chain.anchors[rec_id] = pdata["root"]
        chain.spec_cid = cid
        v_ok = client.post("/verify", json={"escrowId": 1, "kind": 0, "index": 0})
        assert v_ok.status_code == 200
        assert v_ok.json()["verified"] is True

        # Mutate working copy on disk -> /verify reports line 2
        digest = cid.split(":")[1]
        (tmp_path / "working" / digest).write_bytes(b"line1\nTAMPERED\nline3")
        v_bad = client.post("/verify", json={"escrowId": 1, "kind": 0, "index": 0})
        assert v_bad.status_code == 200
        vb = v_bad.json()
        assert vb["verified"] is False
        assert vb["line"] == 2
        assert vb["actualLineText"] == "TAMPERED"
        assert vb["manifestValid"] is True

        # Original stays immutable
        assert client.get(f"/records/{cid}/original").text == "line1\nline2\nline3"

        # /analyze rejects non-disputed (409) and already-attached (409)
        chain.milestone_status = 1
        r1 = client.post("/disputes/1/0/analyze")
        assert r1.status_code == 409

        chain.milestone_status = 4
        chain.ai_brief_attached = True
        r2 = client.post("/disputes/1/0/analyze")
        assert r2.status_code == 409

        # Progress JSON endpoint works
        p = client.get("/disputes/1/0/progress?format=json")
        assert p.status_code == 200
        assert len(p.json()["steps"]) >= 1
