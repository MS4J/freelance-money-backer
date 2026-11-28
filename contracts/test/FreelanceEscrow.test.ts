import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const DAY = 86400;
const DEFAULT_WINDOWS: [number, number, number, number, number, number, number] = [
  7 * DAY, // acceptWindow
  7 * DAY, // fundingWindow
  7 * DAY, // reviewWindow
  5 * DAY, // revisionWindow
  2 * DAY, // evidenceWindow
  3 * DAY, // votingWindow
  3 * DAY, // graceWindow
];

const SPEC_ROOT = ethers.keccak256(ethers.toUtf8Bytes("spec-v2"));
const DELIV_ROOT = (tag: string) => ethers.keccak256(ethers.toUtf8Bytes(`deliv-${tag}`));
const EV_ROOT = (tag: string) => ethers.keccak256(ethers.toUtf8Bytes(`ev-${tag}`));
const REV_ROOT = (tag: string) => ethers.keccak256(ethers.toUtf8Bytes(`rev-${tag}`));
const BRIEF_ROOT = ethers.keccak256(ethers.toUtf8Bytes("brief-v2"));
const LOG_ROOT = ethers.keccak256(ethers.toUtf8Bytes("log-v2"));

// MilestoneStatus enum in v2:
// 0 Pending, 1 Submitted, 2 RevisionRequested, 3 Approved, 4 Disputed, 5 Resolved, 6 Refunded
const MS = {
  Pending: 0n,
  Submitted: 1n,
  RevisionRequested: 2n,
  Approved: 3n,
  Disputed: 4n,
  Resolved: 5n,
  Refunded: 6n,
};

const ES = {
  None: 0n,
  Created: 1n,
  Accepted: 2n,
  Funded: 3n,
  Completed: 4n,
  Cancelled: 5n,
};

async function deployFixture(
  windows = DEFAULT_WINDOWS,
  maxRevisions = 2,
  arbFeeBps = 200,
  platFeeBps = 50
) {
  const [owner, agent, treasury, client, freelancer, a1, a2, a3, outsider, newTreasury] =
    await ethers.getSigners();
  const Factory = await ethers.getContractFactory("FreelanceEscrow");
  const escrow: any = await Factory.deploy(
    agent.address,
    treasury.address,
    windows,
    maxRevisions,
    arbFeeBps,
    platFeeBps
  );
  await escrow.waitForDeployment();
  return {
    escrow,
    owner,
    agent,
    treasury,
    client,
    freelancer,
    a1,
    a2,
    a3,
    outsider,
    newTreasury,
  };
}

async function createAndFund(
  fx: Awaited<ReturnType<typeof deployFixture>>,
  amounts: [bigint, bigint, bigint] = [
    ethers.parseEther("0.4"),
    ethers.parseEther("0.4"),
    ethers.parseEther("0.2"),
  ]
) {
  const now = await time.latest();
  const deadlines: [number, number, number] = [
    now + 10 * DAY,
    now + 20 * DAY,
    now + 30 * DAY,
  ];
  await fx.escrow
    .connect(fx.client)
    .createContract(
      fx.freelancer.address,
      [fx.a1.address, fx.a2.address, fx.a3.address],
      SPEC_ROOT,
      "cid:spec",
      amounts,
      deadlines
    );
  const id: bigint = await fx.escrow.escrowCount();
  await fx.escrow.connect(fx.freelancer).acceptContract(id);
  const total = amounts[0] + amounts[1] + amounts[2];
  await fx.escrow.connect(fx.client).depositFunds(id, { value: total });
  return { id, amounts, deadlines, total };
}

async function assertBalanceInvariant(escrow: any, accounts: string[]) {
  const count: bigint = await escrow.escrowCount();
  let expectedUnreleased = 0n;
  for (let id = 1n; id <= count; id++) {
    const e = await escrow.getEscrow(id);
    if (e.status === ES.Funded) {
      for (let i = 0; i < 3; i++) {
        const m = await escrow.getMilestone(id, i);
        if (m.status === MS.Pending || m.status === MS.Submitted || m.status === MS.RevisionRequested || m.status === MS.Disputed) {
          expectedUnreleased += m.amount;
        }
      }
    }
  }
  let expectedPending = 0n;
  for (const addr of accounts) {
    expectedPending += await escrow.pendingWithdrawals(addr);
  }
  const actualBalance = await ethers.provider.getBalance(await escrow.getAddress());
  expect(actualBalance).to.equal(expectedUnreleased + expectedPending);
}

describe("Freelance Money Backer (FreelanceEscrow v2)", () => {
  describe("Deployment, constructor guards & snapshotted terms", () => {
    it("stores defaults, enforces caps, and snapshots terms per escrow", async () => {
      const fx = await deployFixture();
      expect(await fx.escrow.acceptWindow()).to.equal(7 * DAY);
      expect(await fx.escrow.fundingWindow()).to.equal(7 * DAY);
      expect(await fx.escrow.reviewWindow()).to.equal(7 * DAY);
      expect(await fx.escrow.revisionWindow()).to.equal(5 * DAY);
      expect(await fx.escrow.evidenceWindow()).to.equal(2 * DAY);
      expect(await fx.escrow.votingWindow()).to.equal(3 * DAY);
      expect(await fx.escrow.graceWindow()).to.equal(3 * DAY);
      expect(await fx.escrow.maxRevisions()).to.equal(2);
      expect(await fx.escrow.arbitratorFeeBps()).to.equal(200);
      expect(await fx.escrow.platformFeeBps()).to.equal(50);
      expect(await fx.escrow.treasury()).to.equal(fx.treasury.address);

      const Factory = await ethers.getContractFactory("FreelanceEscrow");
      await expect(
        Factory.deploy(ethers.ZeroAddress, fx.treasury.address, DEFAULT_WINDOWS, 2, 200, 50)
      ).to.be.revertedWithCustomError(fx.escrow, "ZeroAddress");
      await expect(
        Factory.deploy(fx.agent.address, ethers.ZeroAddress, DEFAULT_WINDOWS, 2, 200, 50)
      ).to.be.revertedWithCustomError(fx.escrow, "ZeroAddress");
      await expect(
        Factory.deploy(fx.agent.address, fx.treasury.address, DEFAULT_WINDOWS, 2, 501, 50)
      ).to.be.revertedWithCustomError(fx.escrow, "InvalidFee");
      await expect(
        Factory.deploy(fx.agent.address, fx.treasury.address, DEFAULT_WINDOWS, 2, 200, 201)
      ).to.be.revertedWithCustomError(fx.escrow, "InvalidFee");
      await expect(
        Factory.deploy(fx.agent.address, fx.treasury.address, DEFAULT_WINDOWS, 3, 200, 50)
      ).to.be.revertedWithCustomError(fx.escrow, "InvalidMaxRevisions");

      // Create escrow 1, then change owner fees & treasury -> escrow 1 keeps snapshot, escrow 2 gets new values
      const { id: id1 } = await createAndFund(fx);
      await expect(fx.escrow.connect(fx.outsider).setFees(100, 25)).to.be.reverted;
      await expect(fx.escrow.connect(fx.owner).setFees(501, 50)).to.be.revertedWithCustomError(fx.escrow, "InvalidFee");
      await expect(fx.escrow.connect(fx.owner).setFees(300, 100)).to.emit(fx.escrow, "FeesUpdated").withArgs(300, 100);
      await expect(fx.escrow.connect(fx.owner).setTreasury(fx.newTreasury.address))
        .to.emit(fx.escrow, "TreasuryUpdated")
        .withArgs(fx.treasury.address, fx.newTreasury.address);

      const t1 = await fx.escrow.getEscrowTerms(id1);
      expect(t1.arbitratorFeeBps).to.equal(200);
      expect(t1.platformFeeBps).to.equal(50);
      expect(t1.treasury).to.equal(fx.treasury.address);

      const { id: id2 } = await createAndFund(fx);
      const t2 = await fx.escrow.getEscrowTerms(id2);
      expect(t2.arbitratorFeeBps).to.equal(300);
      expect(t2.platformFeeBps).to.equal(100);
      expect(t2.treasury).to.equal(fx.newTreasury.address);
    });
  });

  describe("Case Matrix (Rows 1–15)", () => {
    it("Case 1: Freelancer never accepts — client cancels or anyone expires after acceptWindow", async () => {
      const fx = await deployFixture();
      const now = await time.latest();
      const amts: [bigint, bigint, bigint] = [1000n, 1000n, 1000n];
      const dls: [number, number, number] = [now + 10 * DAY, now + 20 * DAY, now + 30 * DAY];

      await fx.escrow.connect(fx.client).createContract(fx.freelancer.address, [fx.a1.address, fx.a2.address, fx.a3.address], SPEC_ROOT, "c1", amts, dls);
      await expect(fx.escrow.connect(fx.freelancer).cancelContract(1)).to.be.revertedWithCustomError(fx.escrow, "NotClient");
      await fx.escrow.connect(fx.client).cancelContract(1);
      expect((await fx.escrow.getEscrow(1)).status).to.equal(ES.Cancelled);

      // Expire path by outsider
      await fx.escrow.connect(fx.client).createContract(fx.freelancer.address, [fx.a1.address, fx.a2.address, fx.a3.address], SPEC_ROOT, "c2", amts, dls);
      await expect(fx.escrow.connect(fx.outsider).expireContract(2)).to.be.revertedWithCustomError(fx.escrow, "WindowNotExpired");
      await time.increase(7 * DAY + 1);
      await expect(fx.escrow.connect(fx.outsider).expireContract(2)).to.emit(fx.escrow, "EscrowExpired");
      expect((await fx.escrow.getEscrow(2)).status).to.equal(ES.Cancelled);
      await expect(fx.escrow.connect(fx.outsider).expireContract(2)).to.be.revertedWithCustomError(fx.escrow, "InvalidEscrowStatus");
    });

    it("Case 2: Client never funds after accept — either party cancels or anyone expires after fundingWindow", async () => {
      const fx = await deployFixture();
      const now = await time.latest();
      const amts: [bigint, bigint, bigint] = [1000n, 1000n, 1000n];
      const dls: [number, number, number] = [now + 10 * DAY, now + 20 * DAY, now + 30 * DAY];

      // Freelancer cancels while Accepted
      await fx.escrow.connect(fx.client).createContract(fx.freelancer.address, [fx.a1.address, fx.a2.address, fx.a3.address], SPEC_ROOT, "c1", amts, dls);
      await fx.escrow.connect(fx.freelancer).acceptContract(1);
      await fx.escrow.connect(fx.freelancer).cancelContract(1);
      expect((await fx.escrow.getEscrow(1)).status).to.equal(ES.Cancelled);

      // Outsider expires after fundingWindow
      await fx.escrow.connect(fx.client).createContract(fx.freelancer.address, [fx.a1.address, fx.a2.address, fx.a3.address], SPEC_ROOT, "c2", amts, dls);
      await fx.escrow.connect(fx.freelancer).acceptContract(2);
      await expect(fx.escrow.connect(fx.outsider).expireContract(2)).to.be.revertedWithCustomError(fx.escrow, "WindowNotExpired");
      await time.increase(7 * DAY + 1);
      await fx.escrow.connect(fx.outsider).expireContract(2);
      expect((await fx.escrow.getEscrow(2)).status).to.equal(ES.Cancelled);
    });

    it("Case 3: Mutual cancel after funding — no unilateral escape, refunds unreleased with 0 fees", async () => {
      const fx = await deployFixture();
      const { id, amounts } = await createAndFund(fx);

      // Pay M0 first, then mutual cancel remaining M1 + M2
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0", DELIV_ROOT("m0"));
      await expect(fx.escrow.connect(fx.client).requestMutualCancel(id)).to.be.revertedWithCustomError(fx.escrow, "MilestoneInProgress");
      await fx.escrow.connect(fx.client).approveMilestone(id, 0);

      await fx.escrow.connect(fx.client).requestMutualCancel(id);
      await expect(fx.escrow.connect(fx.client).confirmMutualCancel(id)).to.be.revertedWithCustomError(fx.escrow, "CannotConfirmOwnProposal");

      const expectedRefund = amounts[1] + amounts[2];
      await expect(() => fx.escrow.connect(fx.freelancer).confirmMutualCancel(id)).to.changeEtherBalances(
        [fx.client, fx.treasury],
        [expectedRefund, 0n]
      );
      expect((await fx.escrow.getEscrow(id)).status).to.equal(ES.Cancelled);
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address]);
    });

    it("Case 4: Freelancer resigns — refunds unreleased with 0 fees and increments contractsAbandoned", async () => {
      const fx = await deployFixture();
      const { id, total } = await createAndFund(fx);

      await expect(fx.escrow.connect(fx.client).resign(id)).to.be.revertedWithCustomError(fx.escrow, "NotFreelancer");
      await expect(() => fx.escrow.connect(fx.freelancer).resign(id)).to.changeEtherBalances(
        [fx.client, fx.treasury],
        [total, 0n]
      );
      expect((await fx.escrow.getEscrow(id)).status).to.equal(ES.Cancelled);
      expect((await fx.escrow.getProfileStats(fx.freelancer.address)).contractsAbandoned).to.equal(1);
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address]);
    });

    it("Case 5: Missed deadline (Pending & RevisionRequested) + extendDeadline", async () => {
      const fx = await deployFixture();
      const { id, deadlines, total } = await createAndFund(fx);

      // Client extends M0 deadline
      await expect(fx.escrow.connect(fx.outsider).extendDeadline(id, 0, deadlines[0] + 5 * DAY)).to.be.revertedWithCustomError(fx.escrow, "NotClient");
      await expect(fx.escrow.connect(fx.client).extendDeadline(id, 0, deadlines[0])).to.be.revertedWithCustomError(fx.escrow, "InvalidDeadlines");
      const extended = deadlines[0] + 5 * DAY;
      await expect(fx.escrow.connect(fx.client).extendDeadline(id, 0, extended)).to.emit(fx.escrow, "DeadlineExtended").withArgs(id, 0, extended);

      // Before extended + grace -> reverts
      await time.increaseTo(extended + 3 * DAY - 5);
      await expect(fx.escrow.connect(fx.client).claimMissedDeadline(id)).to.be.revertedWithCustomError(fx.escrow, "DeadlineNotPassed");

      // After extended + grace -> refunds all with 0 fees, increments missedDeadlines
      await time.increase(10);
      await expect(() => fx.escrow.connect(fx.client).claimMissedDeadline(id)).to.changeEtherBalances(
        [fx.client, fx.treasury],
        [total, 0n]
      );
      expect((await fx.escrow.getProfileStats(fx.freelancer.address)).missedDeadlines).to.equal(1);

      // RevisionRequested missed deadline path
      const { id: id2, total: total2 } = await createAndFund(fx);
      await fx.escrow.connect(fx.freelancer).submitMilestone(id2, 0, "m0", DELIV_ROOT("r0"));
      await fx.escrow.connect(fx.client).requestRevision(id2, 0, "rev1", REV_ROOT("1"));
      await expect(fx.escrow.connect(fx.client).claimMissedDeadline(id2)).to.be.revertedWithCustomError(fx.escrow, "DeadlineNotPassed");
      await time.increase(5 * DAY + 1);
      await expect(() => fx.escrow.connect(fx.client).claimMissedDeadline(id2)).to.changeEtherBalance(fx.client, total2);
      expect((await fx.escrow.getProfileStats(fx.freelancer.address)).missedDeadlines).to.equal(2);
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address]);
    });

    it("Case 6: Permissionless releaseAfterReviewTimeout pays freelancer minus 0.5% platform fee", async () => {
      const fx = await deployFixture();
      const { id, amounts } = await createAndFund(fx);

      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0", DELIV_ROOT("t0"));
      await expect(fx.escrow.connect(fx.outsider).releaseAfterReviewTimeout(id, 0)).to.be.revertedWithCustomError(fx.escrow, "ReviewWindowActive");

      await time.increase(7 * DAY + 1);
      const fee = (amounts[0] * 50n) / 10000n; // 0.002 AVAX on 0.4 AVAX
      const net = amounts[0] - fee; // 0.398 AVAX
      await expect(() => fx.escrow.connect(fx.outsider).releaseAfterReviewTimeout(id, 0)).to.changeEtherBalances(
        [fx.freelancer, fx.treasury],
        [net, fee]
      );
      // Cannot run twice
      await expect(fx.escrow.connect(fx.outsider).releaseAfterReviewTimeout(id, 0)).to.be.revertedWithCustomError(fx.escrow, "InvalidMilestoneStatus");
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address]);
    });

    it("Case 7 & 8: Revision cycle (up to maxRevisions=2) + new write-once anchors + freelancer dispute from RevisionRequested", async () => {
      const fx = await deployFixture();
      const { id } = await createAndFund(fx);

      // Delivery rev 0 -> record index 0*3+0 = 0
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0-v0", DELIV_ROOT("v0"));
      expect(await fx.escrow.verifyRoot(await fx.escrow.recordId(id, 1, 0), DELIV_ROOT("v0"))).to.equal(true);

      // Revision 1 -> anchors RevisionRequest index 1, resubmission anchors Delivery index 1
      await fx.escrow.connect(fx.client).requestRevision(id, 0, "rev1", REV_ROOT("r1"));
      expect((await fx.escrow.getMilestone(id, 0)).status).to.equal(MS.RevisionRequested);
      expect((await fx.escrow.getProfileStats(fx.client.address)).revisionsRequested).to.equal(1);
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0-v1", DELIV_ROOT("v1"));
      expect(await fx.escrow.verifyRoot(await fx.escrow.recordId(id, 1, 1), DELIV_ROOT("v1"))).to.equal(true);

      // Revision 2 -> anchors RevisionRequest index 2, resubmission anchors Delivery index 2
      await fx.escrow.connect(fx.client).requestRevision(id, 0, "rev2", REV_ROOT("r2"));
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0-v2", DELIV_ROOT("v2"));
      expect(await fx.escrow.verifyRoot(await fx.escrow.recordId(id, 1, 2), DELIV_ROOT("v2"))).to.equal(true);

      // Revision 3 -> exhausted!
      await expect(fx.escrow.connect(fx.client).requestRevision(id, 0, "rev3", REV_ROOT("r3"))).to.be.revertedWithCustomError(fx.escrow, "RevisionsExhausted");
      await fx.escrow.connect(fx.client).approveMilestone(id, 0);

      // Case 8: Freelancer disputes an unreasonable revision request on M1
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 1, "m1-v0", DELIV_ROOT("m1v0"));
      await fx.escrow.connect(fx.client).requestRevision(id, 1, "m1-rev1", REV_ROOT("m1r1"));
      await expect(fx.escrow.connect(fx.client).openDispute(id, 1, "cl", EV_ROOT("c"))).to.be.revertedWithCustomError(fx.escrow, "NotFreelancer");
      await fx.escrow.connect(fx.freelancer).openDispute(id, 1, "fl-unreasonable", EV_ROOT("fl-unr"));
      expect((await fx.escrow.getMilestone(id, 1)).status).to.equal(MS.Disputed);
    });

    it("Case 10: Settlement during dispute — exact share match, 0 arbitrator fee, 0.5% platform fee on freelancer share", async () => {
      const fx = await deployFixture();
      const { id, amounts } = await createAndFund(fx); // M0 = 0.4 AVAX

      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0", DELIV_ROOT("s0"));
      await fx.escrow.connect(fx.client).openDispute(id, 0, "evc", EV_ROOT("sc"));

      // Client proposes 60%, freelancer counters with 50% (replaces previous)
      await fx.escrow.connect(fx.client).proposeSettlement(id, 0, 6000);
      await fx.escrow.connect(fx.freelancer).proposeSettlement(id, 0, 5000);
      await expect(fx.escrow.connect(fx.freelancer).acceptSettlement(id, 0, 5000)).to.be.revertedWithCustomError(fx.escrow, "CannotConfirmOwnProposal");
      await expect(fx.escrow.connect(fx.client).acceptSettlement(id, 0, 6000)).to.be.revertedWithCustomError(fx.escrow, "SettlementShareMismatch");

      // 0.4 AVAX @ 50% -> grossFl = 0.2, toClient = 0.2, platFee = 0.001, netFl = 0.199, arbFee = 0
      const grossFl = (amounts[0] * 5000n) / 10000n;
      const toClient = amounts[0] - grossFl;
      const platFee = (grossFl * 50n) / 10000n;
      const netFl = grossFl - platFee;

      await expect(() => fx.escrow.connect(fx.client).acceptSettlement(id, 0, 5000)).to.changeEtherBalances(
        [fx.freelancer, fx.client, fx.treasury, fx.a1, fx.a2, fx.a3],
        [netFl, toClient, platFee, 0n, 0n, 0n]
      );
      expect(netFl + toClient + platFee).to.equal(amounts[0]);
      expect((await fx.escrow.getProfileStats(fx.client.address)).settlements).to.equal(1);
      expect((await fx.escrow.getProfileStats(fx.freelancer.address)).settlements).to.equal(1);
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address]);
    });

    it("Cases 9, 11, 12, 13: One-sided evidence timeout, ruled Release with fees, 3-way tie re-vote, and 0-voter vs 1-voter fallback", async () => {
      const fx = await deployFixture();
      const { id, amounts } = await createAndFund(fx); // 0.4, 0.4, 0.2 AVAX

      // M0: Client opens dispute, freelancer never submits evidence -> voting opens after 2d -> 2-of-3 Release (2 voters share 2% arb fee)
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0", DELIV_ROOT("d0"));
      await fx.escrow.connect(fx.client).openDispute(id, 0, "evc", EV_ROOT("d0c"));
      await fx.escrow.connect(fx.agent).attachAIBrief(id, 0, BRIEF_ROOT, "brief0", 3); // AI says Refund, arbitrators will Release
      await fx.escrow.connect(fx.agent).anchorRoot(id, 0, LOG_ROOT);

      await expect(fx.escrow.connect(fx.a1).castVote(id, 0, 1)).to.be.revertedWithCustomError(fx.escrow, "VotingNotOpen");
      await time.increase(2 * DAY + 1);

      const m0 = amounts[0]; // 0.4 AVAX
      const arbTotal2 = (m0 * 200n) / 10000n; // 0.008 AVAX
      const perVoter2 = arbTotal2 / 2n; // 0.004 AVAX each to a1, a2; a3 gets 0
      const flAfterArb = m0 - perVoter2 * 2n; // 0.392 AVAX
      const platFee = (flAfterArb * 50n) / 10000n; // 0.00196 AVAX
      const netFl = flAfterArb - platFee; // 0.39004 AVAX

      await fx.escrow.connect(fx.a1).castVote(id, 0, 1);
      await expect(() => fx.escrow.connect(fx.a2).castVote(id, 0, 1)).to.changeEtherBalances(
        [fx.freelancer, fx.treasury, fx.a1, fx.a2, fx.a3],
        [netFl, platFee, perVoter2, perVoter2, 0n]
      );
      expect(netFl + platFee + perVoter2 * 2n).to.equal(m0);

      // M1: 3-way tie in R1 -> ReVoteRequired -> 3-way tie in R2 -> automatic Split with 3 voters sharing 2% arb fee!
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 1, "m1", DELIV_ROOT("d1"));
      await fx.escrow.connect(fx.client).openDispute(id, 1, "evc1", EV_ROOT("d1c"));
      await fx.escrow.connect(fx.freelancer).submitEvidence(id, 1, "evf1", EV_ROOT("d1f"));

      await fx.escrow.connect(fx.a1).castVote(id, 1, 1);
      await fx.escrow.connect(fx.a2).castVote(id, 1, 2);
      await expect(fx.escrow.connect(fx.a3).castVote(id, 1, 3)).to.emit(fx.escrow, "ReVoteRequired");

      // Round 2: 3 different votes again -> automatic Split, 3 voters paid equally
      const m1 = amounts[1]; // 0.4 AVAX
      const rawArb = (m1 * 200n) / 10000n;
      const per3 = rawArb / 3n;
      const arbPaid3 = per3 * 3n;
      const flArb = arbPaid3 / 2n;
      const clArb = arbPaid3 - flArb;
      const flAfter = m1 / 2n - flArb;
      const pf1 = (flAfter * 50n) / 10000n;
      const nf1 = flAfter - pf1;
      const nc1 = m1 - m1 / 2n - clArb;

      await fx.escrow.connect(fx.a1).castVote(id, 1, 1);
      await fx.escrow.connect(fx.a2).castVote(id, 1, 2);
      await expect(() => fx.escrow.connect(fx.a3).castVote(id, 1, 3)).to.changeEtherBalances(
        [fx.freelancer, fx.client, fx.treasury, fx.a1, fx.a2, fx.a3],
        [nf1, nc1, pf1, per3, per3, per3]
      );
      expect(nf1 + nc1 + pf1 + per3 * 3n).to.equal(m1);

      // M2: 0 voters -> voting deadline expires -> anyone executes fallback -> 0 arbitrator fee!
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 2, "m2", DELIV_ROOT("d2"));
      await fx.escrow.connect(fx.client).openDispute(id, 2, "evc2", EV_ROOT("d2c"));
      await fx.escrow.connect(fx.freelancer).submitEvidence(id, 2, "evf2", EV_ROOT("d2f"));
      await expect(fx.escrow.connect(fx.outsider).executeFallback(id, 2)).to.be.revertedWithCustomError(fx.escrow, "VotingStillOpen");
      await time.increase(3 * DAY + 1);

      const m2 = amounts[2]; // 0.2 AVAX
      const grossFl2 = m2 / 2n;
      const pf2 = (grossFl2 * 50n) / 10000n;
      const nf2 = grossFl2 - pf2;
      const nc2 = m2 - grossFl2;
      await expect(() => fx.escrow.connect(fx.outsider).executeFallback(id, 2)).to.changeEtherBalances(
        [fx.freelancer, fx.client, fx.treasury, fx.a1, fx.a2, fx.a3],
        [nf2, nc2, pf2, 0n, 0n, 0n]
      );
      expect((await fx.escrow.getEscrow(id)).status).to.equal(ES.Completed);
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address, fx.a1.address, fx.a2.address, fx.a3.address]);
    });

    it("Case 14: Reverting receiver credits pendingWithdrawals and withdraw() works", async () => {
      const fx = await deployFixture();
      const escrowAddr = await fx.escrow.getAddress();
      const Rev = await ethers.getContractFactory("RevertingReceiver");
      const rev = await Rev.deploy(escrowAddr);
      const revAddr = await rev.getAddress();
      const now = await time.latest();
      const amt = ethers.parseEther("0.1");

      await fx.escrow
        .connect(fx.client)
        .createContract(
          revAddr,
          [fx.a1.address, fx.a2.address, fx.a3.address],
          SPEC_ROOT,
          "spec",
          [amt, amt, amt],
          [now + 10 * DAY, now + 20 * DAY, now + 30 * DAY]
        );
      await rev.exec(fx.escrow.interface.encodeFunctionData("acceptContract", [1]));
      await fx.escrow.connect(fx.client).depositFunds(1, { value: amt * 3n });
      await rev.exec(
        fx.escrow.interface.encodeFunctionData("submitMilestone", [1, 0, "d0", DELIV_ROOT("rev")])
      );

      await expect(fx.escrow.connect(fx.client).approveMilestone(1, 0)).to.emit(fx.escrow, "PaymentDeferred");
      const expectedNet = amt - (amt * 50n) / 10000n;
      expect(await fx.escrow.pendingWithdrawals(revAddr)).to.equal(expectedNet);
      await assertBalanceInvariant(fx.escrow, [revAddr, fx.client.address, fx.treasury.address]);

      await rev.setAccept(true);
      await rev.exec(fx.escrow.interface.encodeFunctionData("withdraw", []));
      expect(await fx.escrow.pendingWithdrawals(revAddr)).to.equal(0n);
      expect(await ethers.provider.getBalance(revAddr)).to.equal(expectedNet);
    });

    it("Reentrancy guard & unauthorized callers revert for every restricted function", async () => {
      const fx = await deployFixture();
      const escrowAddr = await fx.escrow.getAddress();
      const Mal = await ethers.getContractFactory("MaliciousReceiver");
      const mal = await Mal.deploy(escrowAddr);
      const malAddr = await mal.getAddress();
      const now = await time.latest();
      const amt = ethers.parseEther("0.1");

      await fx.escrow
        .connect(fx.client)
        .createContract(
          malAddr,
          [fx.a1.address, fx.a2.address, fx.a3.address],
          SPEC_ROOT,
          "spec",
          [amt, amt, amt],
          [now + 10 * DAY, now + 20 * DAY, now + 30 * DAY]
        );
      await mal.exec(fx.escrow.interface.encodeFunctionData("acceptContract", [1]));
      await fx.escrow.connect(fx.client).depositFunds(1, { value: amt * 3n });
      await mal.exec(
        fx.escrow.interface.encodeFunctionData("submitMilestone", [1, 0, "d0", DELIV_ROOT("mal")])
      );
      await time.increase(7 * DAY + 1);
      await mal.setReentryData(
        fx.escrow.interface.encodeFunctionData("releaseAfterReviewTimeout", [1, 0])
      );
      await fx.escrow.connect(fx.outsider).releaseAfterReviewTimeout(1, 0);
      expect(await mal.reentryAttempted()).to.equal(true);
      expect(await mal.reentrySucceeded()).to.equal(false);

      // Unauthorized callers across restricted functions
      const { id } = await createAndFund(fx);
      await expect(fx.escrow.connect(fx.outsider).resign(id)).to.be.revertedWithCustomError(fx.escrow, "NotFreelancer");
      await expect(fx.escrow.connect(fx.outsider).requestMutualCancel(id)).to.be.revertedWithCustomError(fx.escrow, "NotParty");
      await expect(fx.escrow.connect(fx.outsider).submitMilestone(id, 0, "x", DELIV_ROOT("x"))).to.be.revertedWithCustomError(fx.escrow, "NotFreelancer");
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "x", DELIV_ROOT("x"));
      await expect(fx.escrow.connect(fx.outsider).approveMilestone(id, 0)).to.be.revertedWithCustomError(fx.escrow, "NotClient");
      await expect(fx.escrow.connect(fx.outsider).requestRevision(id, 0, "r", REV_ROOT("r"))).to.be.revertedWithCustomError(fx.escrow, "NotClient");
      await expect(fx.escrow.connect(fx.outsider).openDispute(id, 0, "e", EV_ROOT("e"))).to.be.revertedWithCustomError(fx.escrow, "NotParty");
      await fx.escrow.connect(fx.client).openDispute(id, 0, "e", EV_ROOT("e"));
      await expect(fx.escrow.connect(fx.outsider).attachAIBrief(id, 0, BRIEF_ROOT, "b", 1)).to.be.revertedWithCustomError(fx.escrow, "NotAIAgent");
      await expect(fx.escrow.connect(fx.outsider).anchorRoot(id, 0, LOG_ROOT)).to.be.revertedWithCustomError(fx.escrow, "NotAIAgent");
      await expect(fx.escrow.connect(fx.outsider).proposeSettlement(id, 0, 5000)).to.be.revertedWithCustomError(fx.escrow, "NotParty");
      await time.increase(2 * DAY + 1);
      await expect(fx.escrow.connect(fx.outsider).castVote(id, 0, 1)).to.be.revertedWithCustomError(fx.escrow, "NotArbitrator");
    });

    it("Fallback with 1 voter pays 100% of 2% arbitrator fee to the sole voter and 0 to non-voters", async () => {
      const fx = await deployFixture();
      const { id, amounts } = await createAndFund(fx);
      const m0 = amounts[0]; // 0.4 AVAX
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "m0", DELIV_ROOT("fb1"));
      await fx.escrow.connect(fx.client).openDispute(id, 0, "c", EV_ROOT("fbc"));
      await fx.escrow.connect(fx.freelancer).submitEvidence(id, 0, "f", EV_ROOT("fbf"));
      await fx.escrow.connect(fx.a1).castVote(id, 0, 1); // only a1 votes!
      await time.increase(3 * DAY + 1);

      const arbFee = (m0 * 200n) / 10000n; // 0.008 AVAX -> 100% to a1
      const flArb = arbFee / 2n; // 0.004
      const clArb = arbFee - flArb; // 0.004
      const flAfter = m0 / 2n - flArb; // 0.196
      const pf = (flAfter * 50n) / 10000n; // 0.00098
      const nf = flAfter - pf; // 0.19502
      const nc = m0 - m0 / 2n - clArb; // 0.196

      await expect(() => fx.escrow.connect(fx.outsider).executeFallback(id, 0)).to.changeEtherBalances(
        [fx.freelancer, fx.client, fx.treasury, fx.a1, fx.a2, fx.a3],
        [nf, nc, pf, arbFee, 0n, 0n]
      );
      expect(nf + nc + pf + arbFee).to.equal(m0);
    });
  });

  describe("Fee Accounting Exact-Wei Properties (Odd & Small Amounts)", () => {
    it("exact-wei conservation holds for odd amounts across Approve, Release(3), Refund(2), Split(3), and Settlement", async () => {
      const oddAmounts: [bigint, bigint, bigint] = [1001n, 333333333333333333n, 7n];
      const fx = await deployFixture();
      const { id } = await createAndFund(fx, oddAmounts);

      // M0 (1001 wei): Approve
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 0, "o0", DELIV_ROOT("o0"));
      const pf0 = (1001n * 50n) / 10000n; // 5 wei
      const nf0 = 1001n - pf0; // 996 wei
      await expect(() => fx.escrow.connect(fx.client).approveMilestone(id, 0)).to.changeEtherBalances(
        [fx.freelancer, fx.treasury],
        [nf0, pf0]
      );

      // M1 (333333333333333333 wei): 3-voter Release (a1 Refund, a2 Release, a3 Release -> 3 voters!)
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 1, "o1", DELIV_ROOT("o1"));
      await fx.escrow.connect(fx.client).openDispute(id, 1, "oc1", EV_ROOT("oc1"));
      await fx.escrow.connect(fx.freelancer).submitEvidence(id, 1, "of1", EV_ROOT("of1"));
      await fx.escrow.connect(fx.a1).castVote(id, 1, 2);
      await fx.escrow.connect(fx.a2).castVote(id, 1, 1);

      const m1 = oddAmounts[1];
      const perVoter = (m1 * 200n) / 10000n / 3n;
      const arbPaid = perVoter * 3n;
      const afterArb = m1 - arbPaid;
      const pf1 = (afterArb * 50n) / 10000n;
      const nf1 = afterArb - pf1;
      await expect(() => fx.escrow.connect(fx.a3).castVote(id, 1, 1)).to.changeEtherBalances(
        [fx.freelancer, fx.treasury, fx.a1, fx.a2, fx.a3],
        [nf1, pf1, perVoter, perVoter, perVoter]
      );
      expect(nf1 + pf1 + perVoter * 3n).to.equal(m1);

      // M2 (7 wei): 2-voter Refund (fees round down to 0, client gets all 7 wei)
      await fx.escrow.connect(fx.freelancer).submitMilestone(id, 2, "o2", DELIV_ROOT("o2"));
      await fx.escrow.connect(fx.client).openDispute(id, 2, "oc2", EV_ROOT("oc2"));
      await fx.escrow.connect(fx.freelancer).submitEvidence(id, 2, "of2", EV_ROOT("of2"));
      await fx.escrow.connect(fx.a1).castVote(id, 2, 2);
      await expect(() => fx.escrow.connect(fx.a2).castVote(id, 2, 2)).to.changeEtherBalances(
        [fx.client, fx.treasury, fx.a1, fx.a2],
        [7n, 0n, 0n, 0n]
      );
      await assertBalanceInvariant(fx.escrow, [fx.client.address, fx.freelancer.address, fx.treasury.address, fx.a1.address, fx.a2.address, fx.a3.address]);
    });
  });

  describe("Case 15: Liveness Proof (No Dead-End Reachable States)", () => {
    it("every reachable (escrowStatus, milestoneStatus) state has a forward exit reaching 0 trapped funds", async () => {
      const fx = await deployFixture();
      const LONGEST = 40 * DAY;
      const amts: [bigint, bigint, bigint] = [10000n, 10000n, 10000n];

      // 1) (Created, Pending) -> expireContract -> Cancelled
      const now1 = await time.latest();
      await fx.escrow.connect(fx.client).createContract(fx.freelancer.address, [fx.a1.address, fx.a2.address, fx.a3.address], SPEC_ROOT, "l1", amts, [now1 + 10 * DAY, now1 + 20 * DAY, now1 + 30 * DAY]);
      const id1 = await fx.escrow.escrowCount();
      await time.increase(LONGEST);
      await fx.escrow.connect(fx.outsider).expireContract(id1);
      expect((await fx.escrow.getEscrow(id1)).status).to.equal(ES.Cancelled);

      // 2) (Accepted, Pending) -> expireContract -> Cancelled
      const now2 = await time.latest();
      await fx.escrow.connect(fx.client).createContract(fx.freelancer.address, [fx.a1.address, fx.a2.address, fx.a3.address], SPEC_ROOT, "l2", amts, [now2 + 10 * DAY, now2 + 20 * DAY, now2 + 30 * DAY]);
      const id2 = await fx.escrow.escrowCount();
      await fx.escrow.connect(fx.freelancer).acceptContract(id2);
      await time.increase(LONGEST);
      await fx.escrow.connect(fx.outsider).expireContract(id2);
      expect((await fx.escrow.getEscrow(id2)).status).to.equal(ES.Cancelled);

      // 3) (Funded, Pending) -> claimMissedDeadline -> Cancelled, 0 trapped
      const { id: id3 } = await createAndFund(fx, amts);
      await time.increase(LONGEST);
      await fx.escrow.connect(fx.client).claimMissedDeadline(id3);
      expect((await fx.escrow.getEscrow(id3)).status).to.equal(ES.Cancelled);

      // 4) (Funded, Submitted) -> releaseAfterReviewTimeout -> Approved -> then claimMissedDeadline on remaining -> Completed, 0 trapped
      const { id: id4 } = await createAndFund(fx, amts);
      await fx.escrow.connect(fx.freelancer).submitMilestone(id4, 0, "l4", DELIV_ROOT("l4"));
      await time.increase(LONGEST);
      await fx.escrow.connect(fx.outsider).releaseAfterReviewTimeout(id4, 0);
      await fx.escrow.connect(fx.client).claimMissedDeadline(id4);
      expect((await fx.escrow.getEscrow(id4)).status).to.equal(ES.Completed);

      // 5) (Funded, RevisionRequested) -> claimMissedDeadline -> Cancelled, 0 trapped
      const { id: id5 } = await createAndFund(fx, amts);
      await fx.escrow.connect(fx.freelancer).submitMilestone(id5, 0, "l5", DELIV_ROOT("l5"));
      await fx.escrow.connect(fx.client).requestRevision(id5, 0, "lr5", REV_ROOT("lr5"));
      await time.increase(LONGEST);
      await fx.escrow.connect(fx.client).claimMissedDeadline(id5);
      expect((await fx.escrow.getEscrow(id5)).status).to.equal(ES.Cancelled);

      // 6) (Funded, Disputed) -> executeFallback -> Resolved -> then claimMissedDeadline on remaining -> Completed, 0 trapped
      const { id: id6 } = await createAndFund(fx, amts);
      await fx.escrow.connect(fx.freelancer).submitMilestone(id6, 0, "l6", DELIV_ROOT("l6"));
      await fx.escrow.connect(fx.client).openDispute(id6, 0, "le6", EV_ROOT("le6"));
      await time.increase(LONGEST);
      await fx.escrow.connect(fx.outsider).executeFallback(id6, 0);
      await fx.escrow.connect(fx.client).claimMissedDeadline(id6);
      expect((await fx.escrow.getEscrow(id6)).status).to.equal(ES.Completed);

      // Contract balance must be EXACTLY 0 wei after all 6 terminal states!
      expect(await ethers.provider.getBalance(await fx.escrow.getAddress())).to.equal(0n);
    });
  });
});
