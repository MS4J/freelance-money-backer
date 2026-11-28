import { AGENT_URL } from "./config";
import type { Hex } from "viem";
import type { Manifest } from "./merkle";

export interface AgentHealth {
  ok: boolean;
  chainId: number;
  contract: string;
  agentAddress: string;
  agentIsAuthorized: boolean;
  storage: "pinata" | "local";
  provider?: string;
  model?: string;
  groqMode: "live" | "mock";
  groqModel?: string;
  keeperEnabled?: boolean;
}

export interface PreparedRecord {
  cid: string;
  manifestCid: string;
  root: Hex;
  leafCount: number;
  storage: "pinata" | "local";
}

export interface AgentVerifyResult {
  verified: boolean;
  recordId: Hex;
  anchoredRoot: Hex;
  computedRoot?: Hex | null;
  cid?: string | null;
  line?: number | null;
  expected?: Hex | null;
  actual?: Hex | null;
  linesAddedOrRemoved: boolean;
  manifestValid: boolean;
  actualLineText?: string | null;
  reason?: string | null;
}

export interface CriterionAssessment {
  id: string;
  text: string;
  status: "MET" | "PARTIAL" | "NOT_MET" | "UNVERIFIABLE";
  evidence_lines: string[];
  note: string;
}

export interface TamperFinding {
  recordKind: string;
  recordId: string;
  cid: string;
  firstDifferingLine?: number | null;
  linesAddedOrRemoved: boolean;
  reason: string;
}

export interface DisputeBrief {
  criteria: CriterionAssessment[];
  client_objections_summary: string;
  freelancer_rebuttal_summary: string;
  missing_features: string[];
  suspected_manipulation: { detected: boolean; note: string };
  recommendation: "APPROVE" | "PARTIAL" | "REFUND";
  confidence: number;
  disclaimer: string;
  tamper_findings?: TamperFinding[];
  model?: string;
  provider?: string;
  missing_evidence_note?: string | null;
}

export interface PipelineStep {
  step: string;
  status: "pending" | "running" | "done" | "warning" | "error";
  detail: string;
  timestamp: number;
}

export interface AnalyzeResult {
  brief: DisputeBrief;
  briefCid: string;
  briefRoot: Hex;
  recommendation: "APPROVE" | "PARTIAL" | "REFUND";
  attachTxHash: string;
  actionLogCid: string;
  actionLogRoot: Hex;
  anchorTxHash: string;
  steps: PipelineStep[];
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(`Agent error (${res.status}): ${detail}`);
  }
  return (await res.json()) as T;
}

export async function fetchAgentHealth(): Promise<AgentHealth> {
  const res = await fetch(`${AGENT_URL}/health`, { cache: "no-store" });
  return parseJsonOrThrow<AgentHealth>(res);
}

export async function prepareRecord(
  text: string,
  label: string
): Promise<PreparedRecord> {
  const res = await fetch(`${AGENT_URL}/records/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, label }),
  });
  return parseJsonOrThrow<PreparedRecord>(res);
}

export async function fetchWorkingRecordText(cid: string): Promise<string> {
  const res = await fetch(
    `${AGENT_URL}/records/${encodeURIComponent(cid)}`,
    { cache: "no-store" }
  );
  if (!res.ok) {
    throw new Error(`Failed to load record ${cid} (${res.status})`);
  }
  return res.text();
}

export async function fetchManifest(manifestCid: string): Promise<Manifest> {
  const res = await fetch(
    `${AGENT_URL}/records/${encodeURIComponent(manifestCid)}/manifest`,
    { cache: "no-store" }
  );
  return parseJsonOrThrow<Manifest>(res);
}

export async function fetchAnchorMeta(
  escrowId: number,
  kind: number,
  index: number
): Promise<{ cid: string; manifestCid: string; root: Hex } | null> {
  const res = await fetch(
    `${AGENT_URL}/records/by-anchor/${escrowId}/${kind}/${index}`,
    { cache: "no-store" }
  );
  if (res.status === 404) return null;
  return parseJsonOrThrow(res);
}

export async function verifyViaAgent(
  escrowId: number,
  kind: number,
  index: number,
  cid?: string
): Promise<AgentVerifyResult> {
  const res = await fetch(`${AGENT_URL}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ escrowId, kind, index, cid }),
  });
  return parseJsonOrThrow<AgentVerifyResult>(res);
}

export async function triggerDisputeAnalysis(
  escrowId: number,
  milestone: number
): Promise<AnalyzeResult> {
  const res = await fetch(
    `${AGENT_URL}/disputes/${escrowId}/${milestone}/analyze`,
    { method: "POST" }
  );
  return parseJsonOrThrow<AnalyzeResult>(res);
}

export async function pollAnalysisProgress(
  escrowId: number,
  milestone: number
): Promise<PipelineStep[]> {
  const res = await fetch(
    `${AGENT_URL}/disputes/${escrowId}/${milestone}/progress?format=json`,
    { cache: "no-store" }
  );
  const data = await parseJsonOrThrow<{ steps: PipelineStep[] }>(res);
  return data.steps;
}
