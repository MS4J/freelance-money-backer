"""Dispute analysis pipeline: integrity gate first, Groq advisory brief, on-chain anchor."""

from __future__ import annotations

import json
import threading
import time
from typing import Any

from app.groq_client import GroqAnalyzerClient
from app.merkle import (
    ZERO32,
    build_manifest,
    compute_root,
    build_leaves,
    locate_tamper,
    normalize_lines,
)
from app.models import (
    RECOMMENDATION_TO_ENUM,
    AnalyzeResponse,
    DisputeBrief,
    PipelineStep,
    TamperFinding,
)
from app.storage import StorageAdapter

RECORD_KIND_NAMES = {
    0: "Spec",
    1: "Delivery",
    2: "EvidenceClient",
    3: "EvidenceFreelancer",
    4: "AIBrief",
    5: "AIActionLog",
}

MILESTONE_DISPUTED = 3


class ConflictError(ValueError):
    """Raised when on-chain dispute state does not allow analysis."""


class ProgressTracker:
    """In-memory per-(escrowId, milestone) step tracker for SSE / polling."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runs: dict[tuple[int, int], list[PipelineStep]] = {}

    def reset(self, escrow_id: int, milestone: int) -> None:
        with self._lock:
            self._runs[(escrow_id, milestone)] = []

    def add(
        self,
        escrow_id: int,
        milestone: int,
        step: str,
        status: str,
        detail: str,
    ) -> PipelineStep:
        item = PipelineStep(
            step=step,
            status=status,  # type: ignore[arg-type]
            detail=detail,
            timestamp=int(time.time()),
        )
        with self._lock:
            self._runs.setdefault((escrow_id, milestone), []).append(item)
        return item

    def get(self, escrow_id: int, milestone: int) -> list[PipelineStep]:
        with self._lock:
            return list(self._runs.get((escrow_id, milestone), []))


def render_brief_markdown(
    escrow_id: int,
    milestone: int,
    brief: DisputeBrief,
) -> str:
    """Render brief as line-oriented markdown + JSON trailer for Merkle anchoring."""
    lines = [
        f"# AI Advisory Brief — Escrow #{escrow_id}, Milestone #{milestone + 1}",
        "Disclaimer: Advisory only; human arbitrators decide.",
        f"Recommendation: {brief.recommendation} (confidence {brief.confidence:.2f})",
        f"Suspected Manipulation: {'YES' if brief.suspected_manipulation.detected else 'NO'} — {brief.suspected_manipulation.note}",
        "",
        "## Tamper Findings",
    ]
    if brief.tamper_findings:
        for tf in brief.tamper_findings:
            lines.append(
                f"- [{tf.recordKind}] cid={tf.cid} line={tf.firstDifferingLine} reason={tf.reason}"
            )
    else:
        lines.append("- None (all checked records verified against on-chain anchors)")

    lines.extend(["", "## Criteria"])
    for c in brief.criteria:
        refs = ", ".join(c.evidence_lines) if c.evidence_lines else "none"
        lines.append(f"- {c.id} [{c.status}] {c.text} (refs: {refs}) — {c.note}")

    lines.extend(
        [
            "",
            "## Summaries",
            f"Client objections: {brief.client_objections_summary}",
            f"Freelancer rebuttal: {brief.freelancer_rebuttal_summary}",
            "Missing features: " + (", ".join(brief.missing_features) or "None"),
            "",
            "## JSON",
            json.dumps(brief.model_dump(), sort_keys=True),
        ]
    )
    return "\n".join(lines) + "\n"


class DisputeAnalyzer:
    """Coordinates on-chain reads, tamper verification, Groq brief, and anchoring."""

    def __init__(
        self,
        chain: Any,
        storage: StorageAdapter,
        groq: GroqAnalyzerClient,
        tracker: ProgressTracker | None = None,
    ) -> None:
        self.chain = chain
        self.storage = storage
        self.groq = groq
        self.tracker = tracker or ProgressTracker()

    def _verify_record(
        self,
        escrow_id: int,
        kind: int,
        index: int,
        cid: str | None,
    ) -> tuple[str | None, TamperFinding | None]:
        """Integrity gate for a single record.

        Returns `(verified_utf8_text, None)` when verified against the on-chain root,
        or `(None, TamperFinding)` when verification fails. Returns `(None, None)` if
        the record was never submitted/anchored.
        """
        if not cid:
            return None, None

        rec_id = self.chain.record_id(escrow_id, kind, index)
        anchor = self.chain.get_anchor(rec_id)
        anchored_root = anchor["root"]
        if anchored_root == ZERO32:
            return None, None

        kind_name = RECORD_KIND_NAMES.get(kind, f"Kind{kind}")
        try:
            raw_bytes = self.storage.get_working(cid)
        except Exception as exc:
            return None, TamperFinding(
                recordKind=kind_name,
                recordId=rec_id,
                cid=cid,
                reason=f"Working copy could not be loaded ({type(exc).__name__}); arbitrators should distrust.",
            )

        computed = compute_root(build_leaves(normalize_lines(raw_bytes)))
        if self.chain.verify_root(rec_id, computed):
            return raw_bytes.decode("utf-8", errors="replace"), None

        # Failed on-chain check: attempt tamper localization via stored manifest.
        manifest: dict[str, Any] | None = None
        meta = self.storage.get_anchor_meta(escrow_id, kind, index)
        manifest_cid = (meta or {}).get("manifestCid") or (
            cid.replace("local:", "local:manifest:", 1) if cid.startswith("local:") else None
        )
        if manifest_cid:
            try:
                manifest = self.storage.get_manifest(manifest_cid)
            except Exception:
                manifest = None

        loc = locate_tamper(raw_bytes, manifest, anchored_root)
        if loc["status"] == "tampered":
            line_no = loc["firstDifferingLine"]
            reason = (
                f"Tampering detected at line {line_no} "
                f"({'lines added/removed' if loc['linesAddedOrRemoved'] else 'content modified'}); "
                "excluded from AI analysis — arbitrators should distrust this record."
            )
            return None, TamperFinding(
                recordKind=kind_name,
                recordId=rec_id,
                cid=cid,
                firstDifferingLine=line_no,
                linesAddedOrRemoved=bool(loc["linesAddedOrRemoved"]),
                reason=reason,
            )

        return None, TamperFinding(
            recordKind=kind_name,
            recordId=rec_id,
            cid=cid,
            reason=(
                f"Root mismatch against on-chain anchor ({loc.get('reason', 'unverified')}); "
                "excluded from AI analysis — arbitrators should distrust this record."
            ),
        )

    def analyze(self, escrow_id: int, milestone: int) -> AnalyzeResponse:
        self.tracker.reset(escrow_id, milestone)
        action_events: list[dict[str, Any]] = []

        def log_event(event: str, **extra: Any) -> None:
            action_events.append({"t": int(time.time()), "escrowId": escrow_id, "milestone": milestone, "event": event, **extra})

        # 1. Read chain state & check eligibility
        self.tracker.add(escrow_id, milestone, "read_chain", "running", "Reading escrow, milestone, and dispute state from Fuji.")
        escrow = self.chain.get_escrow(escrow_id)
        ms = self.chain.get_milestone(escrow_id, milestone)
        dispute = self.chain.get_dispute(escrow_id, milestone)
        if ms["status"] != MILESTONE_DISPUTED:
            self.tracker.add(escrow_id, milestone, "read_chain", "error", "Milestone is not in Disputed state.")
            raise ConflictError(f"Milestone {milestone} is not Disputed (status={ms['status']}).")
        if dispute["aiBriefAttached"]:
            self.tracker.add(escrow_id, milestone, "read_chain", "error", "AI brief already attached for this dispute.")
            raise ConflictError(f"AI brief already attached for escrow {escrow_id}, milestone {milestone}.")

        cids = self.chain.get_evidence_and_brief_cids(escrow_id, milestone)
        log_event("read_chain", specCid=escrow["specCid"], deliverableCid=ms["deliverableCid"])
        self.tracker.add(escrow_id, milestone, "read_chain", "done", "On-chain dispute state and record CIDs loaded.")

        # 2. Integrity gate BEFORE passing any text to Groq
        self.tracker.add(escrow_id, milestone, "integrity_gate", "running", "Verifying spec, deliverable, and party evidence against on-chain roots.")
        tamper_findings: list[TamperFinding] = []
        verified_texts: dict[str, str | None] = {}
        checks = [
            ("spec", 0, 0, escrow["specCid"]),
            ("deliverable", 1, milestone, ms["deliverableCid"]),
            ("client_claim", 2, milestone, cids.get("evidenceClientCid")),
            ("freelancer_claim", 3, milestone, cids.get("evidenceFreelancerCid")),
        ]
        verified_kinds: list[str] = []
        failed_kinds: list[str] = []
        for label, kind, idx, cid in checks:
            txt, finding = self._verify_record(escrow_id, kind, idx, cid)
            verified_texts[label] = txt
            if txt is not None:
                verified_kinds.append(label)
            if finding is not None:
                tamper_findings.append(finding)
                failed_kinds.append(f"{label}:line={finding.firstDifferingLine}")

        log_event("verified", verified=verified_kinds, failed=failed_kinds)
        self.tracker.add(
            escrow_id,
            milestone,
            "integrity_gate",
            "warning" if tamper_findings else "done",
            f"Verified {len(verified_kinds)} record(s); {len(tamper_findings)} tamper finding(s).",
        )

        # 3. Call Groq (or deterministic mock) using verified texts only
        self.tracker.add(escrow_id, milestone, "groq_call", "running", f"Running evidence analysis ({'live' if self.groq.is_live else 'mock'} mode).")
        analysis = self.groq.analyze(
            milestone_index=milestone,
            spec_text=verified_texts["spec"],
            deliverable_text=verified_texts["deliverable"],
            client_text=verified_texts["client_claim"],
            freelancer_text=verified_texts["freelancer_claim"],
        )
        brief = analysis.brief.model_copy(update={"tamper_findings": tamper_findings})
        log_event(
            "groq_call",
            model=analysis.model,
            prompt_sha256=analysis.prompt_sha256,
            truncated=analysis.truncated_docs,
            repairAttempted=analysis.repair_attempted,
            fallbackUsed=analysis.fallback_used,
            recommendation=brief.recommendation,
        )
        self.tracker.add(
            escrow_id,
            milestone,
            "groq_call",
            "done",
            f"Advisory brief generated (recommendation={brief.recommendation}, confidence={brief.confidence:.2f}).",
        )

        # 4. Store brief + manifest and compute Merkle root
        brief_md = render_brief_markdown(escrow_id, milestone, brief)
        brief_bytes = brief_md.encode("utf-8")
        brief_manifest = build_manifest(brief_bytes)
        brief_root = brief_manifest["root"]
        stored_brief = self.storage.put_record(
            brief_bytes,
            label=f"escrow-{escrow_id}-m{milestone}-brief",
            manifest=brief_manifest,
        )
        self.storage.record_anchor_meta(
            escrow_id, 4, milestone, stored_brief.cid, stored_brief.manifest_cid, brief_root
        )
        log_event("brief_stored", briefCid=stored_brief.cid, briefRoot=brief_root)
        self.tracker.add(escrow_id, milestone, "brief_stored", "done", f"Brief stored ({stored_brief.cid}).")

        # 5. Attach AI brief on-chain
        self.tracker.add(escrow_id, milestone, "attach_brief", "running", "Submitting attachAIBrief transaction.")
        rec_enum = RECOMMENDATION_TO_ENUM[brief.recommendation]
        attach_tx = self.chain.attach_ai_brief(
            escrow_id, milestone, brief_root, stored_brief.cid, rec_enum
        )
        log_event("attached", attachTxHash=attach_tx, recommendationEnum=rec_enum)
        self.tracker.add(escrow_id, milestone, "attach_brief", "done", f"Attached on-chain ({attach_tx}).")

        # 6. Write NDJSON action log, compute root, and anchor via 3-arg anchorRoot
        ndjson_text = "\n".join(json.dumps(ev, separators=(",", ":")) for ev in action_events) + "\n"
        log_bytes = ndjson_text.encode("utf-8")
        log_manifest = build_manifest(log_bytes)
        action_log_root = log_manifest["root"]
        stored_log = self.storage.put_record(
            log_bytes,
            label=f"escrow-{escrow_id}-m{milestone}-action-log",
            manifest=log_manifest,
        )
        self.storage.record_anchor_meta(
            escrow_id, 5, milestone, stored_log.cid, stored_log.manifest_cid, action_log_root
        )

        self.tracker.add(escrow_id, milestone, "anchor_log", "running", "Anchoring AI action log root on-chain.")
        anchor_tx = self.chain.anchor_root(escrow_id, milestone, action_log_root)
        self.tracker.add(escrow_id, milestone, "anchor_log", "done", f"Action log anchored ({anchor_tx}).")

        steps = self.tracker.get(escrow_id, milestone)
        return AnalyzeResponse(
            brief=brief,
            briefCid=stored_brief.cid,
            briefRoot=brief_root,
            recommendation=brief.recommendation,
            attachTxHash=attach_tx,
            actionLogCid=stored_log.cid,
            actionLogRoot=action_log_root,
            anchorTxHash=anchor_tx,
            steps=steps,
        )
