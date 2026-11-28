"""FastAPI entry point for the Freelance Money Backer AI advisory agent."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse

from app.analyzer import ConflictError, DisputeAnalyzer, ProgressTracker
from app.chain import ChainClient
from app.config import Settings, load_settings
from app.groq_client import GroqAnalyzerClient
from app.keeper import PermissionlessKeeper
from app.merkle import (
    ZERO32,
    build_leaves,
    build_manifest,
    compute_root,
    locate_tamper,
    normalize_lines,
)
from app.models import (
    AnalyzeResponse,
    HealthResponse,
    PrepareRecordJsonRequest,
    PrepareRecordResponse,
    VerifyRequest,
    VerifyResponse,
)
from app.storage import InvalidCidError, StorageAdapter, StorageNotFoundError, build_storage

logger = logging.getLogger(__name__)
LOW_BALANCE_WEI = 5 * 10**16  # 0.05 AVAX


@dataclass
class AgentContainer:
    settings: Settings
    chain: ChainClient
    storage: StorageAdapter
    groq: GroqAnalyzerClient
    tracker: ProgressTracker
    analyzer: DisputeAnalyzer
    keeper: PermissionlessKeeper | None = None
    agent_authorized: bool = False


class _RateLimiter:
    def __init__(self, max_per_minute: int) -> None:
        self.max_per_minute = max(1, max_per_minute)
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, client_ip: str) -> bool:
        now = time.monotonic()
        q = self._hits[client_ip]
        while q and now - q[0] > 60.0:
            q.popleft()
        if len(q) >= self.max_per_minute:
            return False
        q.append(now)
        return True


def _assert_text_bytes(raw: bytes, max_bytes: int) -> bytes:
    if len(raw) > max_bytes:
        raise HTTPException(status_code=413, detail=f"Upload exceeds {max_bytes} byte limit.")
    if b"\x00" in raw:
        raise HTTPException(status_code=415, detail="Binary files are not allowed; text/UTF-8 only.")
    try:
        raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=415, detail="File must be valid UTF-8 text.") from exc
    return raw


def create_app(container_override: AgentContainer | None = None) -> FastAPI:
    is_vercel = bool(os.getenv("VERCEL"))

    def _build_and_validate() -> AgentContainer:
        if container_override is not None:
            container = container_override
        else:
            settings = load_settings()
            chain = ChainClient(
                rpc_url=settings.fuji_rpc_url,
                contract_address=settings.contract_address,
                abi_path=settings.abi_path,
                agent_private_key=settings.agent_private_key,
                chain_id=settings.chain_id,
                deploy_block=settings.deploy_block,
            )
            storage = build_storage(
                settings.pinata_jwt, settings.ipfs_gateway, settings.local_storage_dir
            )
            groq = GroqAnalyzerClient(settings.groq_api_key, settings.groq_model)
            tracker = ProgressTracker()
            analyzer = DisputeAnalyzer(chain=chain, storage=storage, groq=groq, tracker=tracker)
            keeper = (
                PermissionlessKeeper(
                    rpc_url=settings.fuji_rpc_url,
                    contract_address=settings.contract_address,
                    abi_path=settings.abi_path,
                    keeper_private_key=settings.keeper_private_key,
                    chain_id=settings.chain_id,
                    interval_seconds=settings.keeper_interval_seconds,
                )
                if settings.keeper_enabled and not is_vercel
                else None
            )
            container = AgentContainer(
                settings=settings,
                chain=chain,
                storage=storage,
                groq=groq,
                tracker=tracker,
                analyzer=analyzer,
                keeper=keeper,
            )

        rpc_chain_id = container.chain.get_chain_id()
        if rpc_chain_id != 43113:
            raise RuntimeError(
                f"Startup refused: RPC eth_chainId returned {rpc_chain_id}; expected 43113 (Avalanche Fuji)."
            )

        on_chain_agent = container.chain.get_ai_agent()
        if on_chain_agent.lower() != container.chain.agent_address.lower():
            raise RuntimeError(
                f"Startup refused: AGENT_PRIVATE_KEY resolves to {container.chain.agent_address}, "
                f"but contract aiAgent() is {on_chain_agent}."
            )
        container.agent_authorized = True

        if container.groq.is_live:
            container.groq.verify_model_available(allow_fallback=is_vercel)

        active_model = container.groq.model if container.groq.is_live else "mock"
        logger.info(
            "Freelance Money Backer AI agent starting | provider=Groq model=%s mode=%s contract=%s keeper=%s",
            active_model,
            container.settings.groq_mode,
            container.chain.contract_address,
            bool(container.keeper),
        )

        bal = container.chain.get_balance_wei()
        if bal < LOW_BALANCE_WEI:
            logger.warning(
                "Agent wallet %s has low Fuji AVAX balance (%s wei). Fund via Fuji faucet.",
                container.chain.agent_address,
                bal,
            )
        return container

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.startup_error = None
        app.state.container = None
        try:
            container = _build_and_validate()
            if container.keeper is not None:
                container.keeper.start()
            app.state.container = container
        except Exception as exc:
            if is_vercel and container_override is None:
                logger.exception("Vercel agent startup error: %s", exc)
                app.state.startup_error = str(exc)
            else:
                raise
        try:
            yield
        finally:
            c = getattr(app.state, "container", None)
            if c is not None and c.keeper is not None:
                await c.keeper.stop()

    app = FastAPI(
        title="Freelance Money Backer — AI Advisory Agent",
        version="2.0.0",
        lifespan=lifespan,
    )

    origins = (
        container_override.settings.allowed_origins
        if container_override is not None
        else [
            "https://freelance-money-backer.vercel.app",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ]
    )
    if container_override is None:
        try:
            origins = load_settings().allowed_origins
        except Exception:
            pass

    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
    )

    rate_limiter = _RateLimiter(
        container_override.settings.rate_limit_per_min if container_override else 60
    )

    @app.middleware("http")
    async def rate_limit_middleware(request: Request, call_next):
        ip = request.client.host if request.client else "unknown"
        if not rate_limiter.check(ip):
            return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded."})
        return await call_next(request)

    def get_c(request: Request) -> AgentContainer:
        c = getattr(request.app.state, "container", None)
        if c is not None:
            return c
        err = getattr(request.app.state, "startup_error", None)
        if err:
            raise HTTPException(status_code=503, detail=f"Agent startup error: {err}")
        try:
            c = _build_and_validate()
            request.app.state.container = c
            return c
        except Exception as exc:
            request.app.state.startup_error = str(exc)
            raise HTTPException(status_code=503, detail=f"Agent startup error: {exc}") from exc

    @app.get("/")
    def root() -> dict[str, str]:
        return {
            "service": "Freelance Money Backer — AI Advisory Agent",
            "version": "2.0.0",
            "health": "/health",
        }

    @app.get("/health", response_model=HealthResponse)
    def health(request: Request) -> HealthResponse:
        c = get_c(request)
        actual_model = c.groq.model if c.groq.is_live else "mock"
        return HealthResponse(
            ok=True,
            chainId=c.settings.chain_id,
            contract=c.chain.contract_address,
            agentAddress=c.chain.agent_address,
            agentIsAuthorized=c.agent_authorized,
            storage=c.storage.storage_mode,  # type: ignore[arg-type]
            provider="Groq",
            model=actual_model,
            groqMode=c.settings.groq_mode,  # type: ignore[arg-type]
            groqModel=actual_model,
            keeperEnabled=bool(c.keeper),
        )

    @app.post("/records/prepare", response_model=PrepareRecordResponse)
    async def prepare_record(request: Request) -> PrepareRecordResponse:
        c = get_c(request)
        max_bytes = c.settings.max_upload_bytes
        ctype = (request.headers.get("content-type") or "").lower()

        if "multipart/form-data" in ctype:
            form = await request.form()
            file_obj = form.get("file")
            label = str(form.get("label") or "upload")[:120]
            if file_obj is None or not hasattr(file_obj, "read"):
                raise HTTPException(status_code=400, detail="Missing 'file' field in multipart upload.")
            file_ctype = (getattr(file_obj, "content_type", "") or "").lower()
            if file_ctype and not (
                file_ctype.startswith("text/")
                or file_ctype in {"application/json", "application/x-ndjson", "application/octet-stream"}
            ):
                raise HTTPException(status_code=415, detail=f"Unsupported file type: {file_ctype}")
            raw = await file_obj.read(max_bytes + 1)
            text_bytes = _assert_text_bytes(raw, max_bytes)
        elif "application/json" in ctype or not ctype:
            body = await request.body()
            if len(body) > max_bytes * 2:
                raise HTTPException(status_code=413, detail="Request payload too large.")
            try:
                payload = PrepareRecordJsonRequest.model_validate_json(body)
            except Exception as exc:
                raise HTTPException(status_code=422, detail=f"Invalid JSON payload: {exc}") from exc
            text_bytes = _assert_text_bytes(payload.text.encode("utf-8"), max_bytes)
            label = payload.label
        else:
            raise HTTPException(status_code=415, detail=f"Unsupported Content-Type: {ctype}")

        manifest = build_manifest(text_bytes)
        stored = c.storage.put_record(text_bytes, label=label, manifest=manifest)
        return PrepareRecordResponse(
            cid=stored.cid,
            manifestCid=stored.manifest_cid,
            root=manifest["root"],
            leafCount=manifest["leafCount"],
            storage=stored.storage,  # type: ignore[arg-type]
        )

    @app.get("/records/by-anchor/{escrow_id}/{kind}/{index}")
    def get_anchor_meta(request: Request, escrow_id: int, kind: int, index: int) -> dict[str, Any]:
        c = get_c(request)
        meta = c.storage.get_anchor_meta(escrow_id, kind, index)
        if not meta:
            raise HTTPException(status_code=404, detail="No stored record metadata for this anchor.")
        return meta

    @app.get("/records/{cid}")
    def get_working_record(request: Request, cid: str) -> PlainTextResponse:
        c = get_c(request)
        try:
            data = c.storage.get_working(cid)
        except InvalidCidError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except StorageNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return PlainTextResponse(data.decode("utf-8", errors="replace"), media_type="text/plain; charset=utf-8")

    @app.get("/records/{cid}/original")
    def get_original_record(request: Request, cid: str) -> PlainTextResponse:
        c = get_c(request)
        try:
            data = c.storage.get_original(cid)
        except InvalidCidError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except StorageNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return PlainTextResponse(data.decode("utf-8", errors="replace"), media_type="text/plain; charset=utf-8")

    @app.get("/records/{cid}/manifest")
    def get_record_manifest(request: Request, cid: str) -> dict[str, Any]:
        c = get_c(request)
        try:
            return c.storage.get_manifest(cid)
        except InvalidCidError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except StorageNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/verify", response_model=VerifyResponse)
    def verify_record(request: Request, body: VerifyRequest) -> VerifyResponse:
        c = get_c(request)
        rec_id = c.chain.record_id(body.escrowId, body.kind, body.index)
        anchor = c.chain.get_anchor(rec_id)
        anchored_root = anchor["root"]
        if anchored_root == ZERO32:
            raise HTTPException(status_code=404, detail="Record is not anchored on-chain.")

        cid = body.cid
        meta = c.storage.get_anchor_meta(body.escrowId, body.kind, body.index)
        if not cid and meta:
            cid = meta.get("cid")
        if not cid:
            if body.kind == 0:
                cid = c.chain.get_escrow(body.escrowId)["specCid"]
            elif body.kind == 1:
                m_idx = body.index // 3
                rev = body.index % 3
                cids = c.chain.get_evidence_and_brief_cids(body.escrowId, m_idx)
                cid = (cids.get("deliveriesByRev") or {}).get(rev) or c.chain.get_milestone(body.escrowId, m_idx)["deliverableCid"]
            elif body.kind in (2, 3, 4):
                cids = c.chain.get_evidence_and_brief_cids(body.escrowId, body.index)
                key = {2: "evidenceClientCid", 3: "evidenceFreelancerCid", 4: "briefCid"}[body.kind]
                cid = cids.get(key)
            elif body.kind == 6:
                m_idx = body.index // 3
                rev = body.index % 3
                cids = c.chain.get_evidence_and_brief_cids(body.escrowId, m_idx)
                cid = (cids.get("revisionsByNum") or {}).get(rev)
        if not cid:
            raise HTTPException(status_code=404, detail="Could not resolve file ID for this record.")

        try:
            raw = c.storage.get_working(cid)
        except (InvalidCidError, StorageNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        cur_lines = normalize_lines(raw)
        computed_root = compute_root(build_leaves(cur_lines))
        if c.chain.verify_root(rec_id, computed_root):
            return VerifyResponse(
                verified=True,
                recordId=rec_id,
                anchoredRoot=anchored_root,
                computedRoot=computed_root,
                cid=cid,
            )

        manifest: dict[str, Any] | None = None
        manifest_cid = (meta or {}).get("manifestCid") or (
            cid.replace("local:", "local:manifest:", 1) if cid.startswith("local:") else None
        )
        if manifest_cid:
            try:
                manifest = c.storage.get_manifest(manifest_cid)
            except StorageNotFoundError:
                manifest = None

        loc = locate_tamper(raw, manifest, anchored_root)
        if loc["status"] == "manifest_invalid":
            return VerifyResponse(
                verified=False,
                recordId=rec_id,
                anchoredRoot=anchored_root,
                computedRoot=computed_root,
                cid=cid,
                manifestValid=False,
                reason=loc["reason"],
            )

        line_no = int(loc["firstDifferingLine"])
        actual_line_text = (
            cur_lines[line_no - 1].decode("utf-8", errors="replace")
            if 0 <= line_no - 1 < len(cur_lines)
            else None
        )
        return VerifyResponse(
            verified=False,
            recordId=rec_id,
            anchoredRoot=anchored_root,
            computedRoot=computed_root,
            cid=cid,
            line=line_no,
            expected=loc.get("expected"),
            actual=loc.get("actual"),
            linesAddedOrRemoved=bool(loc["linesAddedOrRemoved"]),
            manifestValid=True,
            actualLineText=actual_line_text,
        )

    @app.post("/disputes/{escrow_id}/{milestone}/analyze", response_model=AnalyzeResponse)
    def analyze_dispute(request: Request, escrow_id: int, milestone: int) -> AnalyzeResponse:
        c = get_c(request)
        if milestone < 0 or milestone > 2:
            raise HTTPException(status_code=400, detail="Milestone index must be 0, 1, or 2.")
        try:
            return c.analyzer.analyze(escrow_id, milestone)
        except ConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Analyze pipeline failed")
            raise HTTPException(status_code=500, detail=f"Analysis pipeline failed: {exc}") from exc

    @app.get("/disputes/{escrow_id}/{milestone}/progress")
    async def get_progress(request: Request, escrow_id: int, milestone: int, format: str = "sse"):
        c = get_c(request)
        steps = c.tracker.get(escrow_id, milestone)
        if format == "json" or "text/event-stream" not in (request.headers.get("accept") or ""):
            return {"escrowId": escrow_id, "milestone": milestone, "steps": [s.model_dump() for s in steps]}

        async def event_stream():
            sent = 0
            for _ in range(30):
                cur = c.tracker.get(escrow_id, milestone)
                while sent < len(cur):
                    payload = json.dumps(cur[sent].model_dump())
                    yield f"data: {payload}\n\n"
                    sent += 1
                if cur and cur[-1].step in {"anchor_log"} and cur[-1].status in {"done", "error"}:
                    break
                if cur and cur[-1].status == "error":
                    break
                await asyncio.sleep(0.25)

        return StreamingResponse(event_stream(), media_type="text/event-stream")

    return app


app = create_app()
