import { isAddress } from "viem";

export const ESCROW_STATUS_LABELS: Record<number, string> = {
  0: "None",
  1: "Created",
  2: "Accepted",
  3: "Funded",
  4: "Completed",
  5: "Cancelled",
};

export const MILESTONE_STATUS_LABELS: Record<number, string> = {
  0: "Pending",
  1: "Submitted",
  2: "Approved",
  3: "Disputed",
  4: "Resolved",
  5: "Refunded",
};

export const OUTCOME_LABELS: Record<number, string> = {
  0: "None",
  1: "Release (100% Freelancer)",
  2: "Refund (100% Client)",
  3: "Split (50/50)",
};

export const RECOMMENDATION_LABELS: Record<number, string> = {
  0: "None",
  1: "Approve",
  2: "Partial",
  3: "Refund",
};

export type UserRole = "client" | "freelancer" | "arbitrator" | "viewer";

export interface NewEscrowInput {
  clientAddress: string;
  freelancerAddress: string;
  arbitrators: [string, string, string];
  amountsAvax: [string, string, string];
  deadlinesIso: [string, string, string];
  specText: string;
}

export interface ValidationErrors {
  freelancer?: string;
  arbitrators?: string;
  amounts?: string;
  deadlines?: string;
  spec?: string;
}

export function validateNewEscrowForm(
  input: NewEscrowInput,
  nowMs: number = Date.now()
): ValidationErrors {
  const errors: ValidationErrors = {};

  const fl = input.freelancerAddress.trim();
  const cl = input.clientAddress.trim();
  if (!isAddress(fl)) {
    errors.freelancer = "Enter a valid 0x freelancer wallet address.";
  } else if (cl && fl.toLowerCase() === cl.toLowerCase()) {
    errors.freelancer = "Freelancer cannot be the same wallet as the client.";
  }

  const arbs = input.arbitrators.map((a) => a.trim());
  if (arbs.some((a) => !isAddress(a))) {
    errors.arbitrators = "All 3 arbitrator addresses must be valid 0x addresses.";
  } else {
    const lower = arbs.map((a) => a.toLowerCase());
    const unique = new Set(lower);
    if (unique.size !== 3) {
      errors.arbitrators = "All 3 arbitrators must be distinct addresses.";
    } else if (cl && lower.includes(cl.toLowerCase())) {
      errors.arbitrators = "Conflict of interest: an arbitrator cannot be the client.";
    } else if (isAddress(fl) && lower.includes(fl.toLowerCase())) {
      errors.arbitrators = "Conflict of interest: an arbitrator cannot be the freelancer.";
    }
  }

  for (let i = 0; i < 3; i++) {
    const val = Number(input.amountsAvax[i]);
    if (!Number.isFinite(val) || val <= 0) {
      errors.amounts = `Milestone ${i + 1} amount must be greater than 0 AVAX.`;
      break;
    }
  }

  const times = input.deadlinesIso.map((d) => Date.parse(d));
  if (times.some((t) => Number.isNaN(t))) {
    errors.deadlines = "All 3 milestone deadlines must be valid dates/times.";
  } else if (times[0] <= nowMs) {
    errors.deadlines = "Milestone 1 deadline must be in the future.";
  } else if (!(times[0] < times[1] && times[1] < times[2])) {
    errors.deadlines = "Deadlines must be strictly increasing (M1 < M2 < M3).";
  }

  if (!input.specText.trim()) {
    errors.spec = "Provide a specification document (paste text or upload a UTF-8 file).";
  }

  return errors;
}

export function detectRole(
  account: string | undefined,
  client: string,
  freelancer: string,
  arbitrators: string[]
): UserRole {
  if (!account) return "viewer";
  const a = account.toLowerCase();
  if (a === client.toLowerCase()) return "client";
  if (a === freelancer.toLowerCase()) return "freelancer";
  if (arbitrators.some((x) => x.toLowerCase() === a)) return "arbitrator";
  return "viewer";
}

export interface AvailableActions {
  canAccept: boolean;
  canDeposit: boolean;
  canCancel: boolean;
  canClaimMissedDeadline: boolean;
  canWithdraw: boolean;
  milestoneActions: Array<{
    index: number;
    canSubmit: boolean;
    canApprove: boolean;
    canClaimReviewTimeout: boolean;
    canOpenDispute: boolean;
    canSubmitEvidence: boolean;
    canRequestAIAnalysis: boolean;
    canVote: boolean;
    canExecuteFallback: boolean;
  }>;
}

export function getAvailableActions(params: {
  role: UserRole;
  account?: string;
  escrowStatus: number;
  milestones: Array<{ status: number; deadline: number; submittedAt: number }>;
  disputes: Array<{
    round: number;
    votingOpensAt: number;
    votingDeadline: number;
    evidenceDeadline: number;
    evidenceClientSubmitted: boolean;
    evidenceFreelancerSubmitted: boolean;
    aiBriefAttached: boolean;
    votes: number[];
    outcomeExecuted: boolean;
  }>;
  arbitrators: string[];
  windows: {
    reviewWindow: number;
    gracePeriod: number;
  };
  nowSec: number;
  pendingWithdrawalWei: bigint;
  isWrongNetwork: boolean;
}): AvailableActions {
  const {
    role,
    account,
    escrowStatus,
    milestones,
    disputes,
    arbitrators,
    windows,
    nowSec,
    pendingWithdrawalWei,
    isWrongNetwork,
  } = params;

  const canWrite = Boolean(account) && !isWrongNetwork;
  const isClient = canWrite && role === "client";
  const isFreelancer = canWrite && role === "freelancer";
  const arbIndex =
    canWrite && account
      ? arbitrators.findIndex((a) => a.toLowerCase() === account.toLowerCase())
      : -1;

  const anySubmittedOrDisputed = milestones.some(
    (m) => m.status === 1 || m.status === 3
  );
  const nextPending = milestones.find((m) => m.status === 0);
  const canClaimMissedDeadline =
    isClient &&
    escrowStatus === 3 &&
    !anySubmittedOrDisputed &&
    Boolean(nextPending) &&
    nowSec > (nextPending?.deadline ?? 0) + windows.gracePeriod;

  const milestoneActions = milestones.map((m, i) => {
    const d = disputes[i];
    const earlierFinal = milestones
      .slice(0, i)
      .every((prev) => prev.status === 2 || prev.status === 4);

    const canSubmit =
      isFreelancer && escrowStatus === 3 && m.status === 0 && earlierFinal;
    const canApprove = isClient && escrowStatus === 3 && m.status === 1;
    const canClaimReviewTimeout =
      isFreelancer &&
      escrowStatus === 3 &&
      m.status === 1 &&
      nowSec > m.submittedAt + windows.reviewWindow;
    const canOpenDispute =
      (isClient || isFreelancer) &&
      escrowStatus === 3 &&
      m.status === 1 &&
      nowSec <= m.submittedAt + windows.reviewWindow;

    const clientAlreadyEv = d?.evidenceClientSubmitted ?? false;
    const flAlreadyEv = d?.evidenceFreelancerSubmitted ?? false;
    const canSubmitEvidence =
      m.status === 3 &&
      Boolean(d) &&
      nowSec <= d.evidenceDeadline &&
      ((isClient && !clientAlreadyEv) || (isFreelancer && !flAlreadyEv));

    const canRequestAIAnalysis =
      m.status === 3 &&
      Boolean(d) &&
      !d.aiBriefAttached &&
      (role === "client" || role === "freelancer" || role === "arbitrator");

    const canVote =
      arbIndex >= 0 &&
      m.status === 3 &&
      Boolean(d) &&
      !d.outcomeExecuted &&
      nowSec >= d.votingOpensAt &&
      nowSec <= d.votingDeadline &&
      d.votes[arbIndex] === 0;

    const canExecuteFallback =
      canWrite &&
      m.status === 3 &&
      Boolean(d) &&
      !d.outcomeExecuted &&
      nowSec > d.votingDeadline;

    return {
      index: i,
      canSubmit,
      canApprove,
      canClaimReviewTimeout,
      canOpenDispute,
      canSubmitEvidence,
      canRequestAIAnalysis,
      canVote,
      canExecuteFallback,
    };
  });

  return {
    canAccept: isFreelancer && escrowStatus === 1,
    canDeposit: isClient && escrowStatus === 2,
    canCancel: isClient && (escrowStatus === 1 || escrowStatus === 2),
    canClaimMissedDeadline,
    canWithdraw: canWrite && pendingWithdrawalWei > 0n,
    milestoneActions,
  };
}
