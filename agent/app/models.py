"""Pydantic v2 models for the FastAPI agent and Groq JSON output validation."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator


class CriterionAssessment(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    text: str = Field(..., min_length=1, max_length=500)
    status: Literal["MET", "PARTIAL", "NOT_MET", "UNVERIFIABLE"]
    evidence_lines: list[str] = Field(default_factory=list)
    note: str = Field(default="", max_length=1000)


class SuspectedManipulation(BaseModel):
    detected: bool
    note: str = Field(default="", max_length=1000)


class TamperFinding(BaseModel):
    recordKind: str
    recordId: str
    cid: str
    firstDifferingLine: int | None = None
    linesAddedOrRemoved: bool = False
    reason: str


class DisputeBrief(BaseModel):
    criteria: list[CriterionAssessment] = Field(default_factory=list)
    client_objections_summary: str = Field(..., max_length=2000)
    freelancer_rebuttal_summary: str = Field(..., max_length=2000)
    missing_features: list[str] = Field(default_factory=list)
    suspected_manipulation: SuspectedManipulation
    recommendation: Literal["APPROVE", "PARTIAL", "REFUND"]
    confidence: float = Field(..., ge=0.0, le=1.0)
    disclaimer: str = Field(default="Advisory only; human arbitrators decide.", max_length=300)
    tamper_findings: list[TamperFinding] = Field(default_factory=list)
    model: str = Field(default="", max_length=120)
    provider: str = Field(default="Groq", max_length=60)
    missing_evidence_note: str = Field(default="", max_length=500)

    @field_validator("disclaimer", mode="before")
    @classmethod
    def ensure_disclaimer(cls, v: Any) -> str:
        s = str(v or "").strip()
        return s if s else "Advisory only; human arbitrators decide."


RECOMMENDATION_TO_ENUM: dict[str, int] = {
    "APPROVE": 1,
    "PARTIAL": 2,
    "REFUND": 3,
}


class HealthResponse(BaseModel):
    ok: bool
    chainId: int
    contract: str
    agentAddress: str
    agentIsAuthorized: bool
    storage: Literal["pinata", "local"]
    provider: str = "Groq"
    model: str
    groqMode: Literal["live", "mock"]
    groqModel: str
    keeperEnabled: bool = False


class PrepareRecordJsonRequest(BaseModel):
    text: str
    label: str = Field(default="record", max_length=120)


class PrepareRecordResponse(BaseModel):
    cid: str
    manifestCid: str
    root: str
    leafCount: int
    storage: Literal["pinata", "local"]


class VerifyRequest(BaseModel):
    escrowId: int = Field(..., ge=1)
    kind: int = Field(..., ge=0, le=7)
    index: int = Field(..., ge=0, le=255)
    cid: str | None = None


class VerifyResponse(BaseModel):
    verified: bool
    recordId: str
    anchoredRoot: str
    computedRoot: str | None = None
    cid: str | None = None
    line: int | None = None
    expected: str | None = None
    actual: str | None = None
    linesAddedOrRemoved: bool = False
    manifestValid: bool = True
    actualLineText: str | None = None
    reason: str | None = None


class PipelineStep(BaseModel):
    step: str
    status: Literal["pending", "running", "done", "warning", "error"]
    detail: str
    timestamp: int


class AnalyzeResponse(BaseModel):
    brief: DisputeBrief
    briefCid: str
    briefRoot: str
    recommendation: Literal["APPROVE", "PARTIAL", "REFUND"]
    attachTxHash: str
    actionLogCid: str
    actionLogRoot: str
    anchorTxHash: str
    steps: list[PipelineStep]
