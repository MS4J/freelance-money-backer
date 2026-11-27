import { describe, expect, it } from "vitest";
import { getAvailableActions, validateNewEscrowForm } from "../lib/validation";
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
        deadlinesIso: ["2025-12-31T00:00", "2026-01-20T00:00", "2026-01-30T00:00"],
      },
      now
    );
    expect(errPast.deadlines).toMatch(/future/i);

    const errOrder = validateNewEscrowForm(
      {
        ...baseInput,
        deadlinesIso: ["2026-01-20T00:00", "2026-01-10T00:00", "2026-01-30T00:00"],
      },
      now
    );
    expect(errOrder.deadlines).toMatch(/strictly increasing/i);
  });
});

describe("getAvailableActions role & wrong-network guard", () => {
  const baseParams = {
    escrowStatus: 3,
    milestones: [
      { status: 1, deadline: 1000, submittedAt: 500 },
      { status: 0, deadline: 2000, submittedAt: 0 },
      { status: 0, deadline: 3000, submittedAt: 0 },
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
    windows: { reviewWindow: 300, gracePeriod: 300 },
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
    expect(res.milestoneActions[0].canOpenDispute).toBe(false);
  });

  it("shows role-specific actions only to the matching role", () => {
    const clientRes = getAvailableActions({
      ...baseParams,
      role: "client",
      account: CLIENT,
      isWrongNetwork: false,
    });
    expect(clientRes.milestoneActions[0].canApprove).toBe(true);
    expect(clientRes.milestoneActions[0].canOpenDispute).toBe(true);
    expect(clientRes.milestoneActions[0].canSubmit).toBe(false);
    expect(clientRes.milestoneActions[0].canVote).toBe(false);

    const flRes = getAvailableActions({
      ...baseParams,
      role: "freelancer",
      account: FREELANCER,
      isWrongNetwork: false,
    });
    expect(flRes.milestoneActions[0].canApprove).toBe(false);
    expect(flRes.milestoneActions[0].canOpenDispute).toBe(true);

    // Arbitrator can vote when milestone 0 is Disputed and voting is open
    const disputedMilestones = [
      { status: 3, deadline: 1000, submittedAt: 500 },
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
      { info: { uuid: "1", name: "Core Wallet", rdns: "app.core.extension" }, provider: coreProv },
      { info: { uuid: "2", name: "Coinbase Wallet", rdns: "com.coinbase.wallet" }, provider: cbProv },
      { info: { uuid: "3", name: "MetaMask", rdns: "io.metamask" }, provider: mmProv },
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
