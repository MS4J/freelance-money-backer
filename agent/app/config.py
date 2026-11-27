"""Configuration loading and safety validation for the AI dispute agent."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

ALLOWED_CHAIN_IDS_FUJI = {43113}
ALLOWED_CHAIN_IDS_WITH_LOCAL = {43113, 31337}


@dataclass(frozen=True)
class Settings:
    fuji_rpc_url: str
    agent_private_key: str
    groq_api_key: str
    groq_model: str
    pinata_jwt: str
    ipfs_gateway: str
    local_storage_dir: Path
    allowed_origins: list[str]
    deployment_path: Path
    abi_path: Path
    allow_local_chain: bool
    rate_limit_per_min: int
    max_upload_bytes: int
    contract_address: str
    deploy_block: int
    chain_id: int

    @property
    def groq_mode(self) -> str:
        return "live" if self.groq_api_key else "mock"

    @property
    def storage_mode(self) -> str:
        return "pinata" if self.pinata_jwt else "local"


def _resolve_path(raw: str, base_dir: Path) -> Path:
    p = Path(raw)
    if p.is_absolute():
        return p
    return (base_dir / p).resolve()


def load_settings(env_file: Path | None = None) -> Settings:
    """Load settings from environment and deployment.json. Enforces testnet-only chainIds."""
    agent_dir = Path(__file__).resolve().parents[1]
    if env_file is not None:
        load_dotenv(env_file, override=False)
    else:
        default_env = agent_dir / ".env"
        if default_env.exists():
            load_dotenv(default_env, override=False)

    allow_local = os.getenv("ALLOW_LOCAL_CHAIN", "false").strip().lower() in {"1", "true", "yes"}
    deployment_path = _resolve_path(
        os.getenv("DEPLOYMENT_PATH", "../shared/deployment.json"), agent_dir
    )
    abi_path = _resolve_path(
        os.getenv("ABI_PATH", "../shared/FreelanceEscrow.abi.json"), agent_dir
    )

    if not deployment_path.exists():
        raise RuntimeError(f"Deployment file not found: {deployment_path}")
    if not abi_path.exists():
        raise RuntimeError(f"ABI file not found: {abi_path}")

    dep: dict[str, Any] = json.loads(deployment_path.read_text(encoding="utf-8"))
    chain_id = int(dep.get("chainId") or 43113)
    allowed = ALLOWED_CHAIN_IDS_WITH_LOCAL if allow_local else ALLOWED_CHAIN_IDS_FUJI
    if chain_id not in allowed:
        raise RuntimeError(
            f"Refusing chainId {chain_id}: testnet only (allowed: {sorted(allowed)})."
        )

    contract_address = (os.getenv("CONTRACT_ADDRESS") or dep.get("address") or "").strip()
    if not contract_address:
        raise RuntimeError(
            "Contract address is missing in deployment.json. Deploy Phase 1 contract to Fuji first."
        )

    pk = os.getenv("AGENT_PRIVATE_KEY", "").strip()
    if not pk:
        raise RuntimeError("AGENT_PRIVATE_KEY is required in agent/.env.")

    origins_raw = os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    allowed_origins = [o.strip() for o in origins_raw.split(",") if o.strip()]

    local_dir = _resolve_path(os.getenv("LOCAL_STORAGE_DIR", ".local_store"), agent_dir)
    local_dir.mkdir(parents=True, exist_ok=True)

    return Settings(
        fuji_rpc_url=os.getenv(
            "FUJI_RPC_URL", "https://api.avax-test.network/ext/bc/C/rpc"
        ).strip(),
        agent_private_key=pk,
        groq_api_key=os.getenv("GROQ_API_KEY", "").strip(),
        groq_model=os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip(),
        pinata_jwt=os.getenv("PINATA_JWT", "").strip(),
        ipfs_gateway=os.getenv("IPFS_GATEWAY", "https://gateway.pinata.cloud/ipfs").rstrip("/"),
        local_storage_dir=local_dir,
        allowed_origins=allowed_origins,
        deployment_path=deployment_path,
        abi_path=abi_path,
        allow_local_chain=allow_local,
        rate_limit_per_min=int(os.getenv("RATE_LIMIT_PER_MIN", "60")),
        max_upload_bytes=int(os.getenv("MAX_UPLOAD_BYTES", str(1024 * 1024))),
        contract_address=contract_address,
        deploy_block=int(dep.get("deployBlock") or 0),
        chain_id=chain_id,
    )
