import { describe, expect, it } from "vitest";
import {
  getAvailableActions,
  getMilestoneNextAutoEvent,
  MILESTONE_STATUS,
  previewArbitrationFees,
  previewReleaseFees,
  previewSettlementFees,
  validateNewEscrowForm,
} from "../lib/validation";
import {
  pickPreferredProvider,
  type Eip1193Provider,
  type Eip6963ProviderDetail,
} from "../components/WalletProvider";

const CLIENT = "0x1111111111111111111111111111111111111111";
const FREELANCER = "0x2222222222222222222222222222222222222222";
const ARB1 = "0x3333333333333333333333333333333333333333";
const ARB2 = "0x4444444444444444444444444444444444444444";
const ARB3 = "0x5555555555555555555555555555555555555555";
const OUTSIDER = "0x9999999999999999999999999999999999999999";

describe("validateNewEscrowForm", () => {
  const now = Date.UTC(2026, 0, 1);
  const baseInput = {
    clientAddress: CLIENT,
    freelancerAddress: FREELANCER,
    arbitrators: [ARB1, ARB2, ARB3] as [string, string, string],
    amountsAvax: ["0.2", "0.4", "0.4"] as [string, string, string],
    deadlinesIso: [
      "2026-01-10T00:00",
      "2026-01-20T00:00",
      "2026-01-30T00:00",
    ] as [string, string, string],
    specText: "Deliver app",
  };

  it("passes on valid distinct inputs", () => {
    expect(validateNewEscrowForm(baseInput, now)).toEqual({});
  });

  it("catches conflict-of-interest when arbitrator equals client or freelancer or duplicates", () => {
    const errClient = validateNewEscrowForm(
      { ...baseInput, arbitrators: [CLIENT, ARB2, ARB3] },
      now
    );
    expect(errClient.arbitrators).toMatch(/Conflict of interest/i);

    const errFl = validateNewEscrowForm(
      { ...baseInput, arbitrators: [ARB1, FREELANCER, ARB3] },
      now
    );
    expect(errFl.arbitrators).toMatch(/Conflict of interest/i);

    const errDup = validateNewEscrowForm(
      { ...baseInput, arbitrators: [ARB1, ARB1, ARB3] },
      now
    );
    expect(errDup.arbitrators).toMatch(/distinct/i);
  });

  it("catches non-increasing or past deadlines", () => {
    const errPast = validateNewEscrowForm(
      {
        ...baseInput,
        deadlinesIso: [
          "2025-12-31T00:00",
          "2026-01-20T00:00",
          "2026-01-30T00:00",
        ],
      },
      now
    );
    expect(errPast.deadlines).toMatch(/future/i);

    const errOrder = validateNewEscrowForm(
      {
        ...baseInput,
        deadlinesIso: [
          "2026-01-20T00:00",
          "2026-01-10T00:00",
          "2026-01-30T00:00",
        ],
      },
      now
    );
    expect(errOrder.deadlines).toMatch(/strictly increasing/i);
  });
});

describe("getAvailableActions v2 role, permissionless & wrong-network guards", () => {
  const baseParams = {
    escrowStatus: 3,
    createdAt: 100,
    acceptedAt: 200,
    milestones: [
      {
        status: MILESTONE_STATUS.Submitted,
        deadline: 1000,
        submittedAt: 500,
        revisionCount: 0,
        revisionDeadline: 0,
      },
      {
        status: MILESTONE_STATUS.Pending,
        deadline: 2000,
        submittedAt: 0,
        revisionCount: 0,
        revisionDeadline: 0,
      },
      {
        status: MILESTONE_STATUS.Pending,
        deadline: 3000,
        submittedAt: 0,
        revisionCount: 0,
        revisionDeadline: 0,
      },
    ],
    disputes: [
      {
        round: 1,
        votingOpensAt: 600,
        votingDeadline: 900,
        evidenceDeadline: 600,
        evidenceClientSubmitted: false,
        evidenceFreelancerSubmitted: false,
        aiBriefAttached: false,
        votes: [0, 0, 0],
        outcomeExecuted: false,
      },
      {
        round: 0,
        votingOpensAt: 0,
        votingDeadline: 0,
        evidenceDeadline: 0,
        evidenceClientSubmitted: false,
        evidenceFreelancerSubmitted: false,
        aiBriefAttached: false,
        votes: [0, 0, 0],
        outcomeExecuted: false,
      },
      {
        round: 0,
        votingOpensAt: 0,
        votingDeadline: 0,
        evidenceDeadline: 0,
        evidenceClientSubmitted: false,
        evidenceFreelancerSubmitted: false,
        aiBriefAttached: false,
        votes: [0, 0, 0],
        outcomeExecuted: false,
      },
    ],
    arbitrators: [ARB1, ARB2, ARB3],
    windows: {
      acceptWindow: 300,
      fundingWindow: 300,
      reviewWindow: 300,
      revisionWindow: 300,
      gracePeriod: 300,
    },
    nowSec: 650,
    pendingWithdrawalWei: 100n,
  };

  it("blocks all write actions when isWrongNetwork is true", () => {
    const res = getAvailableActions({
      ...baseParams,
      role: "client",
      account: CLIENT,
      isWrongNetwork: true,
    });
    expect(res.canWithdraw).toBe(false);
    expect(res.milestoneActions[0].canApprove).toBe(false);
    expect(res.milestoneActions[0].canRequestRevision).toBe(false);
    expect(res.milestoneActions[0].canOpenDispute).toBe(false);
  });

  it("shows role-specific actions including v2 fix requests, settlements, and arbitration", () => {
    const clientRes = getAvailableActions({
      ...baseParams,
      role: "client",
      account: CLIENT,
      isWrongNetwork: false,
    });
    expect(clientRes.milestoneActions[0].canApprove).toBe(true);
    expect(clientRes.milestoneActions[0].canRequestRevision).toBe(true);
    expect(clientRes.milestoneActions[0].canOpenDispute).toBe(true);
    expect(clientRes.milestoneActions[0].canProposeSettlement).toBe(false);
    expect(clientRes.milestoneActions[0].canSubmit).toBe(false);
    expect(clientRes.milestoneActions[0].canVote).toBe(false);

    const flRes = getAvailableActions({
      ...baseParams,
      role: "freelancer",
      account: FREELANCER,
      isWrongNetwork: false,
    });
    expect(flRes.milestoneActions[0].canApprove).toBe(false);
    expect(flRes.milestoneActions[0].canRequestRevision).toBe(false);
    expect(flRes.milestoneActions[0].canOpenDispute).toBe(true);

    // Arbitrator can vote when milestone 0 is Disputed (v2 status 4) and voting is open
    const disputedMilestones = [
      { ...baseParams.milestones[0], status: MILESTONE_STATUS.Disputed },
      baseParams.milestones[1],
      baseParams.milestones[2],
    ];
    const arbRes = getAvailableActions({
      ...baseParams,
      milestones: disputedMilestones,
      role: "arbitrator",
      account: ARB1,
      isWrongNetwork: false,
    });
    expect(arbRes.milestoneActions[0].canVote).toBe(true);
    expect(arbRes.milestoneActions[0].canApprove).toBe(false);
  });

  it("allows any connected wallet to trigger permissionless review timeout and expiry", () => {
    const viewerRelease = getAvailableActions({
      ...baseParams,
      role: "viewer",
      account: OUTSIDER,
      nowSec: 850, // > submittedAt (500) + reviewWindow (300)
      isWrongNetwork: false,
    });
    expect(viewerRelease.milestoneActions[0].canReleaseReviewTimeout).toBe(true);

    const viewerExpire = getAvailableActions({
      ...baseParams,
      escrowStatus: 1,
      role: "viewer",
      account: OUTSIDER,
      nowSec: 500, // > createdAt (100) + acceptWindow (300)
      isWrongNetwork: false,
    });
    expect(viewerExpire.canExpire).toBe(true);
  });

  it("computes exact-wei v2 fee previews matching FreelanceEscrow.sol", () => {
    const amt = 400_000_000_000_000_000n; // 0.4 AVAX
    const rel = previewReleaseFees(amt, 50);
    expect(rel.platformFee).toBe(2_000_000_000_000_000n);
    expect(rel.freelancerNet).toBe(398_000_000_000_000_000n);

    const arbRel = previewArbitrationFees(amt, 50, 200, 1, 3);
    expect(arbRel.perVoter).toBe(2_666_666_666_666_666n);
    expect(arbRel.arbDistributed).toBe(7_999_999_999_999_998n);
    expect(
      arbRel.arbDistributed + arbRel.platformFee + arbRel.freelancerNet + arbRel.clientRefund
    ).toBe(amt);

    const settle = previewSettlementFees(amt, 6000, 50);
    expect(settle.freelancerGross).toBe(240_000_000_000_000_000n);
    expect(settle.platformFee).toBe(1_200_000_000_000_000n);
    expect(settle.freelancerNet).toBe(238_800_000_000_000_000n);
    expect(settle.clientRefund).toBe(160_000_000_000_000_000n);
  });

  it("reports next automatic milestone event", () => {
    const ev = getMilestoneNextAutoEvent({
      escrowStatus: 3,
      milestone: baseParams.milestones[0],
      windows: baseParams.windows,
      nowSec: 850,
    });
    expect(ev?.permissionlessAction).toBe("releaseTimeout");
    expect(ev?.readyNow).toBe(true);
  });
});

describe("pickPreferredProvider (EIP-6963 MetaMask preference)", () => {
  const dummy = (tag: string): Eip1193Provider => ({
    request: async () => tag,
  });

  it("prefers MetaMask when multiple EIP-6963 wallets are present", () => {
    const coreProv = dummy("core");
    const mmProv = dummy("metamask");
    const cbProv = dummy("coinbase");
    const list: Eip6963ProviderDetail[] = [
      {
        info: { uuid: "1", name: "Core Wallet", rdns: "app.core.extension" },
        provider: coreProv,
      },
      {
        info: {
          uuid: "2",
          name: "Coinbase Wallet",
          rdns: "com.coinbase.wallet",
        },
        provider: cbProv,
      },
      {
        info: { uuid: "3", name: "MetaMask", rdns: "io.metamask" },
        provider: mmProv,
      },
    ];
    const picked = pickPreferredProvider(list, null);
    expect(picked?.name).toBe("MetaMask");
    expect(picked?.provider).toBe(mmProv);
  });

  it("falls back to window.ethereum when no EIP-6963 providers announce", () => {
    const eth = { ...dummy("eth"), isMetaMask: true };
    const picked = pickPreferredProvider([], eth);
    expect(picked?.name).toBe("MetaMask");
    expect(picked?.provider).toBe(eth);
  });
});
