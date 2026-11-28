import { isAddress } from "viem";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const ESCROW_STATUS_LABELS: Record<number, string> = {
  0: "None",
  1: "Created",
  2: "Accepted",
  3: "Funded",
  4: "Completed",
  5: "Cancelled",
};

export const MILESTONE_STATUS = {
  Pending: 0,
  Submitted: 1,
  RevisionRequested: 2,
  Approved: 3,
  Disputed: 4,
  Resolved: 5,
  Refunded: 6,
} as const;

export const MILESTONE_STATUS_LABELS: Record<number, string> = {
  0: "Pending",
  1: "Submitted",
  2: "Fix Requested",
  3: "Approved",
  4: "Disputed",
  5: "Resolved",
  6: "Refunded",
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
      errors.arbitrators =
        "Conflict of interest: an arbitrator cannot be the client.";
    } else if (isAddress(fl) && lower.includes(fl.toLowerCase())) {
      errors.arbitrators =
        "Conflict of interest: an arbitrator cannot be the freelancer.";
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
    errors.spec =
      "Provide a specification document (paste text or upload a UTF-8 file).";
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

export function previewReleaseFees(amountWei: bigint, platformFeeBps: number) {
  const platformFee = (amountWei * BigInt(platformFeeBps)) / 10_000n;
  const freelancerNet = amountWei - platformFee;
  return { platformFee, freelancerNet };
}

export function previewSettlementFees(
  amountWei: bigint,
  freelancerBps: number,
  platformFeeBps: number
) {
  const freelancerGross = (amountWei * BigInt(freelancerBps)) / 10_000n;
  const clientRefund = amountWei - freelancerGross;
  const platformFee = (freelancerGross * BigInt(platformFeeBps)) / 10_000n;
  const freelancerNet = freelancerGross - platformFee;
  return { freelancerGross, freelancerNet, clientRefund, platformFee };
}

export function previewArbitrationFees(
  amountWei: bigint,
  platformFeeBps: number,
  arbitratorFeeBps: number,
  outcome: 1 | 2 | 3,
  voterCount: number
) {
  const arbTotal =
    voterCount > 0 ? (amountWei * BigInt(arbitratorFeeBps)) / 10_000n : 0n;
  const perVoter = voterCount > 0 ? arbTotal / BigInt(voterCount) : 0n;
  const arbDistributed = perVoter * BigInt(voterCount);
  const net = amountWei - arbDistributed;

  let freelancerGross = 0n;
  let clientRefund = 0n;
  if (outcome === 1) {
    freelancerGross = net;
  } else if (outcome === 2) {
    clientRefund = net;
  } else {
    freelancerGross = net / 2n;
    clientRefund = net - freelancerGross;
  }

  const platformFee = (freelancerGross * BigInt(platformFeeBps)) / 10_000n;
  const freelancerNet = freelancerGross - platformFee;
  return {
    arbDistributed,
    perVoter,
    platformFee,
    freelancerNet,
    clientRefund,
  };
}

export interface NextAutoEvent {
  label: string;
  targetTs: number;
  readyNow: boolean;
  permissionlessAction: "expire" | "releaseTimeout" | "fallback" | null;
}

export function getEscrowNextAutoEvent(params: {
  escrowStatus: number;
  createdAt: number;
  acceptedAt: number;
  acceptWindow: number;
  fundingWindow: number;
  nowSec: number;
}): NextAutoEvent | null {
  const {
    escrowStatus,
    createdAt,
    acceptedAt,
    acceptWindow,
    fundingWindow,
    nowSec,
  } = params;
  if (escrowStatus === 1) {
    const targetTs = createdAt + acceptWindow;
    return {
      label: "Contract expires if freelancer does not accept",
      targetTs,
      readyNow: nowSec > targetTs,
      permissionlessAction: "expire",
    };
  }
  if (escrowStatus === 2) {
    const targetTs = acceptedAt + fundingWindow;
    return {
      label: "Contract expires if client does not fund",
      targetTs,
      readyNow: nowSec > targetTs,
      permissionlessAction: "expire",
    };
  }
  return null;
}

export function getMilestoneNextAutoEvent(params: {
  escrowStatus: number;
  milestone: {
    status: number;
    deadline: number;
    submittedAt: number;
    revisionDeadline: number;
  };
  dispute?: {
    votingOpensAt: number;
    votingDeadline: number;
    evidenceDeadline: number;
    outcomeExecuted: boolean;
  };
  windows: {
    reviewWindow: number;
    gracePeriod: number;
  };
  nowSec: number;
}): NextAutoEvent | null {
  const { escrowStatus, milestone: m, dispute: d, windows, nowSec } = params;
  if (escrowStatus !== 3) return null;

  if (m.status === MILESTONE_STATUS.Pending) {
    const targetTs = m.deadline + windows.gracePeriod;
    return {
      label: "Missed-deadline refund eligible",
      targetTs,
      readyNow: nowSec > targetTs,
      permissionlessAction: null,
    };
  }
  if (m.status === MILESTONE_STATUS.Submitted) {
    const targetTs = m.submittedAt + windows.reviewWindow;
    return {
      label: "Auto-release eligible if client does not respond",
      targetTs,
      readyNow: nowSec > targetTs,
      permissionlessAction: "releaseTimeout",
    };
  }
  if (m.status === MILESTONE_STATUS.RevisionRequested) {
    const targetTs = m.revisionDeadline + windows.gracePeriod;
    return {
      label: "Fix deadline + grace expires (client refund eligible)",
      targetTs,
      readyNow: nowSec > targetTs,
      permissionlessAction: null,
    };
  }
  if (m.status === MILESTONE_STATUS.Disputed && d && !d.outcomeExecuted) {
    if (nowSec < d.votingOpensAt) {
      return {
        label: "Evidence window closes & voting opens",
        targetTs: d.votingOpensAt,
        readyNow: false,
        permissionlessAction: null,
      };
    }
    return {
      label: "Voting closes (50/50 fallback eligible after)",
      targetTs: d.votingDeadline,
      readyNow: nowSec > d.votingDeadline,
      permissionlessAction: "fallback",
    };
  }
  return null;
}

export interface AvailableActions {
  canAccept: boolean;
  canDeposit: boolean;
  canCancel: boolean;
  canExpire: boolean;
  canRequestMutualCancel: boolean;
  canConfirmMutualCancel: boolean;
  canResign: boolean;
  canClaimMissedDeadline: boolean;
  canWithdraw: boolean;
  milestoneActions: Array<{
    index: number;
    canSubmit: boolean;
    canResubmit: boolean;
    canApprove: boolean;
    canRequestRevision: boolean;
    canReleaseReviewTimeout: boolean;
    canExtendDeadline: boolean;
    canOpenDispute: boolean;
    canProposeSettlement: boolean;
    canAcceptSettlement: boolean;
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
  createdAt?: number;
  acceptedAt?: number;
  mutualCancelProposer?: string;
  milestones: Array<{
    status: number;
    deadline: number;
    submittedAt: number;
    revisionCount?: number;
    revisionDeadline?: number;
  }>;
  settlements?: Array<{
    proposer: string;
    freelancerBps: number;
    active: boolean;
  }>;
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
    acceptWindow?: number;
    fundingWindow?: number;
    reviewWindow: number;
    revisionWindow?: number;
    gracePeriod: number;
  };
  maxRevisions?: number;
  nowSec: number;
  pendingWithdrawalWei: bigint;
  isWrongNetwork: boolean;
}): AvailableActions {
  const {
    role,
    account,
    escrowStatus,
    createdAt = 0,
    acceptedAt = 0,
    mutualCancelProposer = ZERO_ADDRESS,
    milestones,
    settlements = [],
    disputes,
    arbitrators,
    windows,
    maxRevisions = 2,
    nowSec,
    pendingWithdrawalWei,
    isWrongNetwork,
  } = params;

  const canWrite = Boolean(account) && !isWrongNetwork;
  const isClient = canWrite && role === "client";
  const isFreelancer = canWrite && role === "freelancer";
  const isParty = isClient || isFreelancer;
  const acctLower = (account || "").toLowerCase();
  const arbIndex =
    canWrite && account
      ? arbitrators.findIndex((a) => a.toLowerCase() === acctLower)
      : -1;

  const acceptWindow = windows.acceptWindow ?? 604800;
  const fundingWindow = windows.fundingWindow ?? 604800;

  const canExpire =
    canWrite &&
    ((escrowStatus === 1 && nowSec > createdAt + acceptWindow) ||
      (escrowStatus === 2 && nowSec > acceptedAt + fundingWindow));

  const anySubmittedOrDisputed = milestones.some(
    (m) =>
      m.status === MILESTONE_STATUS.Submitted ||
      m.status === MILESTONE_STATUS.Disputed
  );
  const anyActiveWorkOrDispute = milestones.some(
    (m) =>
      m.status === MILESTONE_STATUS.Submitted ||
      m.status === MILESTONE_STATUS.RevisionRequested ||
      m.status === MILESTONE_STATUS.Disputed
  );
  const hasPendingMilestones = milestones.some(
    (m) => m.status === MILESTONE_STATUS.Pending
  );

  const missedCandidate = milestones.find(
    (m) =>
      m.status === MILESTONE_STATUS.Pending ||
      m.status === MILESTONE_STATUS.RevisionRequested
  );
  const missedCutoff =
    missedCandidate?.status === MILESTONE_STATUS.RevisionRequested
      ? (missedCandidate.revisionDeadline ?? 0) + windows.gracePeriod
      : (missedCandidate?.deadline ?? 0) + windows.gracePeriod;

  const canClaimMissedDeadline =
    isClient &&
    escrowStatus === 3 &&
    !anySubmittedOrDisputed &&
    Boolean(missedCandidate) &&
    nowSec > missedCutoff;

  const proposerIsZero =
    !mutualCancelProposer ||
    mutualCancelProposer.toLowerCase() === ZERO_ADDRESS;

  const canRequestMutualCancel =
    isParty &&
    escrowStatus === 3 &&
    !anyActiveWorkOrDispute &&
    hasPendingMilestones &&
    proposerIsZero;

  const canConfirmMutualCancel =
    isParty &&
    escrowStatus === 3 &&
    !anyActiveWorkOrDispute &&
    hasPendingMilestones &&
    !proposerIsZero &&
    mutualCancelProposer.toLowerCase() !== acctLower;

  const canResign =
    isFreelancer &&
    escrowStatus === 3 &&
    !anyActiveWorkOrDispute &&
    hasPendingMilestones;

  const milestoneActions = milestones.map((m, i) => {
    const d = disputes[i];
    const s = settlements[i];
    const revCount = m.revisionCount ?? 0;
    const revDeadline = m.revisionDeadline ?? 0;

    const earlierFinal = milestones
      .slice(0, i)
      .every(
        (prev) =>
          prev.status === MILESTONE_STATUS.Approved ||
          prev.status === MILESTONE_STATUS.Resolved
      );

    const canSubmit =
      isFreelancer &&
      escrowStatus === 3 &&
      m.status === MILESTONE_STATUS.Pending &&
      earlierFinal;

    const canResubmit =
      isFreelancer &&
      escrowStatus === 3 &&
      m.status === MILESTONE_STATUS.RevisionRequested;

    const canApprove =
      isClient &&
      escrowStatus === 3 &&
      m.status === MILESTONE_STATUS.Submitted;

    const canRequestRevision =
      isClient &&
      escrowStatus === 3 &&
      m.status === MILESTONE_STATUS.Submitted &&
      nowSec <= m.submittedAt + windows.reviewWindow &&
      revCount < maxRevisions;

    // Permissionless in v2: anyone can trigger payment release after reviewWindow!
    const canReleaseReviewTimeout =
      canWrite &&
      escrowStatus === 3 &&
      m.status === MILESTONE_STATUS.Submitted &&
      nowSec > m.submittedAt + windows.reviewWindow;

    const canExtendDeadline =
      isClient && escrowStatus === 3 && m.status === MILESTONE_STATUS.Pending;

    const canOpenDispute =
      escrowStatus === 3 &&
      ((isParty &&
        m.status === MILESTONE_STATUS.Submitted &&
        nowSec <= m.submittedAt + windows.reviewWindow) ||
        (isFreelancer && m.status === MILESTONE_STATUS.RevisionRequested));

    const canSettleStatus =
      m.status === MILESTONE_STATUS.Disputed &&
      Boolean(d) &&
      !d.outcomeExecuted;

    const canProposeSettlement = isParty && escrowStatus === 3 && canSettleStatus;
    const canAcceptSettlement =
      isParty &&
      escrowStatus === 3 &&
      canSettleStatus &&
      Boolean(s?.active) &&
      s.proposer.toLowerCase() !== acctLower;

    const clientAlreadyEv = d?.evidenceClientSubmitted ?? false;
    const flAlreadyEv = d?.evidenceFreelancerSubmitted ?? false;
    const canSubmitEvidence =
      m.status === MILESTONE_STATUS.Disputed &&
      Boolean(d) &&
      !d.outcomeExecuted &&
      nowSec <= d.evidenceDeadline &&
      ((isClient && !clientAlreadyEv) || (isFreelancer && !flAlreadyEv));

    const canRequestAIAnalysis =
      m.status === MILESTONE_STATUS.Disputed &&
      Boolean(d) &&
      !d.outcomeExecuted &&
      !d.aiBriefAttached &&
      (role === "client" || role === "freelancer" || role === "arbitrator");

    const canVote =
      arbIndex >= 0 &&
      m.status === MILESTONE_STATUS.Disputed &&
      Boolean(d) &&
      !d.outcomeExecuted &&
      nowSec >= d.votingOpensAt &&
      nowSec <= d.votingDeadline &&
      d.votes[arbIndex] === 0;

    const canExecuteFallback =
      canWrite &&
      m.status === MILESTONE_STATUS.Disputed &&
      Boolean(d) &&
      !d.outcomeExecuted &&
      nowSec > d.votingDeadline;

    return {
      index: i,
      canSubmit,
      canResubmit,
      canApprove,
      canRequestRevision,
      canReleaseReviewTimeout,
      canExtendDeadline,
      canOpenDispute,
      canProposeSettlement,
      canAcceptSettlement,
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
    canExpire,
    canRequestMutualCancel,
    canConfirmMutualCancel,
    canResign,
    canClaimMissedDeadline,
    canWithdraw: canWrite && pendingWithdrawalWei > 0n,
    milestoneActions,
  };
}
