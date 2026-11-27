import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const DAY = 86400;
const REVIEW = 7 * DAY;
const EVIDENCE = 2 * DAY;
const VOTING = 3 * DAY;
const GRACE = 3 * DAY;
const AMOUNTS = [ethers.parseEther("0.2"), ethers.parseEther("0.4"), ethers.parseEther("0.4")];
const TOTAL = AMOUNTS[0] + AMOUNTS[1] + AMOUNTS[2];

const ES = { None: 0n, Created: 1n, Accepted: 2n, Funded: 3n, Completed: 4n, Cancelled: 5n };
const MS = { Pending: 0n, Submitted: 1n, Approved: 2n, Disputed: 3n, Resolved: 4n, Refunded: 5n };
const O = { None: 0, Release: 1, Refund: 2, Split: 3 };
const REC = { None: 0, Approve: 1, Partial: 2, Refund: 3 };
const RK = { Spec: 0, Delivery: 1, EvidenceClient: 2, EvidenceFreelancer: 3, AIBrief: 4, AIActionLog: 5 };

const h = (s: string) => ethers.keccak256(ethers.toUtf8Bytes(s));
const flipBit = (hex: string) => {
  const b = ethers.getBytes(hex);
  b[31] ^= 0x01;
  return ethers.hexlify(b);
};

async function futureDeadlines(): Promise<[number, number, number]> {
  const now = await time.latest();
  return [now + 10 * DAY, now + 20 * DAY, now + 30 * DAY];
}

async function deployFixture() {
  const signers = await ethers.getSigners();
  const [owner, agent, client, freelancer, a1, a2, a3, outsider] = signers;
  const escrow: any = await (
    await ethers.getContractFactory("FreelanceEscrow")
  ).deploy(agent.address, REVIEW, EVIDENCE, VOTING, GRACE);
  return { escrow, signers, owner, agent, client, freelancer, a1, a2, a3, outsider };
}

type F = Awaited<ReturnType<typeof deployFixture>>;

async function create(f: F, opts: { freelancer?: string; amounts?: bigint[] } = {}) {
  const fl = opts.freelancer ?? f.freelancer.address;
  await f.escrow
    .connect(f.client)
    .createContract(fl, [f.a1.address, f.a2.address, f.a3.address], h("spec"), "bafySpec", opts.amounts ?? AMOUNTS, await futureDeadlines());
  return await f.escrow.escrowCount();
}

async function createdFixture() {
  const f = await deployFixture();
  const id = await create(f);
  return { ...f, id };
}
async function fundedFixture() {
  const f = await createdFixture();
  await f.escrow.connect(f.freelancer).acceptContract(f.id);
  await f.escrow.connect(f.client).depositFunds(f.id, { value: TOTAL });
  return f;
}
async function submittedFixture() {
  const f = await fundedFixture();
  await f.escrow.connect(f.freelancer).submitMilestone(f.id, 0, "bafyM0", h("delivery-0"));
  return f;
}
async function disputedFixture() {
  const f = await submittedFixture();
  await f.escrow.connect(f.client).openDispute(f.id, 0, "bafyEvC", h("evidence-client"));
  return f;
}
async function votingOpenFixture() {
  const f = await disputedFixture();
  await f.escrow.connect(f.freelancer).submitEvidence(f.id, 0, "bafyEvF", h("evidence-freelancer"));
  return f;
}

/** balance == unreleased milestone amounts across Funded escrows + sum(pendingWithdrawals) */
async function expectInvariant(f: F, extra: string[] = []) {
  let locked = 0n;
  const n = await f.escrow.escrowCount();
  for (let id = 1n; id <= n; id++) {
    const e = await f.escrow.getEscrow(id);
    if (e.status !== ES.Funded) continue;
    for (let i = 0; i < 3; i++) {
      const m = await f.escrow.getMilestone(id, i);
      if ([MS.Pending, MS.Submitted, MS.Disputed].includes(m.status)) locked += m.amount;
    }
  }
  let pending = 0n;
  for (const a of [...f.signers.map((s) => s.address), ...extra]) pending += await f.escrow.pendingWithdrawals(a);
  expect(await ethers.provider.getBalance(await f.escrow.getAddress())).to.equal(locked + pending);
}

describe("FreelanceEscrow", () => {
  describe("Deployment & admin", () => {
    it("stores windows and agent", async () => {
      const { escrow, agent, owner } = await loadFixture(deployFixture);
      expect(await escrow.reviewWindow()).to.equal(REVIEW);
      expect(await escrow.evidenceWindow()).to.equal(EVIDENCE);
      expect(await escrow.votingWindow()).to.equal(VOTING);
      expect(await escrow.gracePeriod()).to.equal(GRACE);
      expect(await escrow.aiAgent()).to.equal(agent.address);
      expect(await escrow.owner()).to.equal(owner.address);
    });
    it("rejects zero agent and zero windows", async () => {
      const Fac = await ethers.getContractFactory("FreelanceEscrow");
      const { escrow } = await loadFixture(deployFixture);
      await expect(Fac.deploy(ethers.ZeroAddress, 1, 1, 1, 1)).to.be.revertedWithCustomError(escrow, "ZeroAddress");
      await expect(Fac.deploy(ethers.Wallet.createRandom().address, 1, 0, 1, 1)).to.be.revertedWithCustomError(escrow, "InvalidWindow");
    });
    it("owner rotates the AI agent; others cannot", async () => {
      const { escrow, owner, agent, outsider } = await loadFixture(deployFixture);
      await expect(escrow.connect(owner).setAIAgent(outsider.address))
        .to.emit(escrow, "AIAgentUpdated")
        .withArgs(agent.address, outsider.address);
      await expect(escrow.connect(agent).setAIAgent(agent.address)).to.be.revertedWithCustomError(escrow, "OwnableUnauthorizedAccount");
      await expect(escrow.connect(owner).setAIAgent(ethers.ZeroAddress)).to.be.revertedWithCustomError(escrow, "ZeroAddress");
    });
    it("rejects plain AVAX transfers", async () => {
      const { escrow, outsider } = await loadFixture(deployFixture);
      await expect(outsider.sendTransaction({ to: await escrow.getAddress(), value: 1n })).to.be.reverted;
    });
  });

  describe("Happy path", () => {
    it("create -> accept -> deposit -> 3 milestones approved -> Completed, reputation updated", async () => {
      const f = await loadFixture(createdFixture);
      const { escrow, client, freelancer, id } = f;
      expect((await escrow.getEscrow(id)).status).to.equal(ES.Created);
      expect(await escrow.getUserEscrows(client.address)).to.deep.equal([id]);
      expect(await escrow.getUserEscrows(freelancer.address)).to.deep.equal([id]);

      await expect(escrow.connect(freelancer).acceptContract(id)).to.emit(escrow, "EscrowAccepted").withArgs(id, freelancer.address);
      const dep = escrow.connect(client).depositFunds(id, { value: TOTAL });
      await expect(dep).to.changeEtherBalances([client, escrow], [-TOTAL, TOTAL]);
      await expect(dep).to.emit(escrow, "FundsLocked").withArgs(id, TOTAL);
      await expectInvariant(f);

      for (let i = 0; i < 3; i++) {
        await expect(escrow.connect(freelancer).submitMilestone(id, i, `bafyM${i}`, h(`d${i}`)))
          .to.emit(escrow, "MilestoneSubmitted")
          .withArgs(id, i, `bafyM${i}`, h(`d${i}`));
        const tx = escrow.connect(client).approveMilestone(id, i);
        await expect(tx).to.changeEtherBalances([freelancer, escrow], [AMOUNTS[i], -AMOUNTS[i]]);
        await expect(tx).to.emit(escrow, "MilestoneReleased").withArgs(id, i, freelancer.address, AMOUNTS[i], 0);
        if (i === 2) await expect(tx).to.emit(escrow, "EscrowCompleted").withArgs(id);
        await expectInvariant(f);
      }
      expect((await escrow.getEscrow(id)).status).to.equal(ES.Completed);
      expect((await escrow.getEscrow(id)).paidToFreelancer).to.equal(TOTAL);
      const fs = await escrow.getProfileStats(freelancer.address);
      expect(fs.completedContracts).to.equal(1n);
      expect(fs.milestonesPaid).to.equal(3n);
      expect(fs.totalEarned).to.equal(TOTAL);
      expect((await escrow.getProfileStats(client.address)).completedContracts).to.equal(1n);
    });

    it("claimAfterReviewTimeout pays only after the review window", async () => {
      const f = await loadFixture(submittedFixture);
      await expect(f.escrow.connect(f.freelancer).claimAfterReviewTimeout(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "ReviewWindowActive");
      await time.increase(REVIEW + 1);
      await expect(f.escrow.connect(f.client).claimAfterReviewTimeout(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "NotFreelancer");
      const tx = f.escrow.connect(f.freelancer).claimAfterReviewTimeout(f.id, 0);
      await expect(tx).to.changeEtherBalance(f.freelancer, AMOUNTS[0]);
      await expect(tx).to.emit(f.escrow, "MilestoneReleased").withArgs(f.id, 0, f.freelancer.address, AMOUNTS[0], 1);
      expect((await f.escrow.getMilestone(f.id, 0)).status).to.equal(MS.Approved);
      await expectInvariant(f);
    });

    it("client can cancel in Created or Accepted, not after funding", async () => {
      const f = await loadFixture(createdFixture);
      await expect(f.escrow.connect(f.freelancer).cancelContract(f.id)).to.be.revertedWithCustomError(f.escrow, "NotClient");
      await expect(f.escrow.connect(f.client).cancelContract(f.id)).to.emit(f.escrow, "EscrowCancelled").withArgs(f.id);
      expect((await f.escrow.getEscrow(f.id)).status).to.equal(ES.Cancelled);
      await expect(f.escrow.connect(f.freelancer).acceptContract(f.id)).to.be.revertedWithCustomError(f.escrow, "InvalidEscrowStatus");

      const id2 = await create(f);
      await f.escrow.connect(f.freelancer).acceptContract(id2);
      await f.escrow.connect(f.client).cancelContract(id2);
      expect((await f.escrow.getEscrow(id2)).status).to.equal(ES.Cancelled);

      const g = await loadFixture(fundedFixture);
      await expect(g.escrow.connect(g.client).cancelContract(g.id)).to.be.revertedWithCustomError(g.escrow, "InvalidEscrowStatus");
    });
  });

  describe("Creation and funding guards", () => {
    it("rejects zero / duplicate arbitrators and conflicts of interest", async () => {
      const { escrow, client, freelancer, a1, a2 } = await loadFixture(deployFixture);
      const d = await futureDeadlines();
      const mk = (fl: string, arb: string[]) => escrow.connect(client).createContract(fl, arb, h("s"), "c", AMOUNTS, d);
      await expect(mk(freelancer.address, [a1.address, a2.address, ethers.ZeroAddress])).to.be.revertedWithCustomError(escrow, "ZeroAddress");
      await expect(mk(ethers.ZeroAddress, [a1.address, a2.address, freelancer.address])).to.be.revertedWithCustomError(escrow, "ZeroAddress");
      await expect(mk(freelancer.address, [a1.address, a2.address, a1.address])).to.be.revertedWithCustomError(escrow, "InvalidArbitrators");
      await expect(mk(freelancer.address, [a1.address, a1.address, a2.address])).to.be.revertedWithCustomError(escrow, "InvalidArbitrators");
      await expect(mk(freelancer.address, [a1.address, a2.address, client.address])).to.be.revertedWithCustomError(escrow, "InvalidArbitrators");
      await expect(mk(freelancer.address, [freelancer.address, a1.address, a2.address])).to.be.revertedWithCustomError(escrow, "InvalidArbitrators");
      await expect(mk(client.address, [a1.address, a2.address, freelancer.address])).to.be.revertedWithCustomError(escrow, "InvalidParties");
    });

    it("rejects zero amounts, bad deadlines and zero spec root", async () => {
      const { escrow, client, freelancer, a1, a2, a3 } = await loadFixture(deployFixture);
      const arb = [a1.address, a2.address, a3.address];
      const [d0, d1, d2] = await futureDeadlines();
      const now = await time.latest();
      const c = escrow.connect(client);
      await expect(c.createContract(freelancer.address, arb, h("s"), "c", [1n, 0n, 1n], [d0, d1, d2])).to.be.revertedWithCustomError(escrow, "InvalidAmount");
      await expect(c.createContract(freelancer.address, arb, h("s"), "c", AMOUNTS, [d0, d0, d2])).to.be.revertedWithCustomError(escrow, "InvalidDeadlines");
      await expect(c.createContract(freelancer.address, arb, h("s"), "c", AMOUNTS, [d1, d0, d2])).to.be.revertedWithCustomError(escrow, "InvalidDeadlines");
      await expect(c.createContract(freelancer.address, arb, h("s"), "c", AMOUNTS, [now - 1, d1, d2])).to.be.revertedWithCustomError(escrow, "InvalidDeadlines");
      await expect(c.createContract(freelancer.address, arb, ethers.ZeroHash, "c", AMOUNTS, [d0, d1, d2])).to.be.revertedWithCustomError(escrow, "ZeroRoot");
    });

    it("only the freelancer accepts; deposit needs Accepted and the exact amount", async () => {
      const f = await loadFixture(createdFixture);
      await expect(f.escrow.connect(f.client).depositFunds(f.id, { value: TOTAL })).to.be.revertedWithCustomError(f.escrow, "InvalidEscrowStatus");
      await expect(f.escrow.connect(f.outsider).acceptContract(f.id)).to.be.revertedWithCustomError(f.escrow, "NotFreelancer");
      await f.escrow.connect(f.freelancer).acceptContract(f.id);
      await expect(f.escrow.connect(f.client).depositFunds(f.id, { value: TOTAL - 1n }))
        .to.be.revertedWithCustomError(f.escrow, "WrongDepositAmount")
        .withArgs(TOTAL, TOTAL - 1n);
      await expect(f.escrow.connect(f.client).depositFunds(f.id, { value: TOTAL + 1n })).to.be.revertedWithCustomError(f.escrow, "WrongDepositAmount");
      await expect(f.escrow.connect(f.outsider).depositFunds(f.id, { value: TOTAL })).to.be.revertedWithCustomError(f.escrow, "NotClient");
      await expect(f.escrow.connect(f.client).acceptContract(99)).to.be.revertedWithCustomError(f.escrow, "EscrowNotFound");
    });

    it("only the client approves", async () => {
      const f = await loadFixture(submittedFixture);
      for (const s of [f.freelancer, f.a1, f.outsider, f.agent]) {
        await expect(f.escrow.connect(s).approveMilestone(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "NotClient");
      }
    });

    it("enforces in-order submission and freelancer-only submission", async () => {
      const f = await loadFixture(fundedFixture);
      await expect(f.escrow.connect(f.freelancer).submitMilestone(f.id, 1, "c", h("x"))).to.be.revertedWithCustomError(f.escrow, "PreviousMilestoneNotFinal");
      await expect(f.escrow.connect(f.client).submitMilestone(f.id, 0, "c", h("x"))).to.be.revertedWithCustomError(f.escrow, "NotFreelancer");
      await expect(f.escrow.connect(f.freelancer).submitMilestone(f.id, 3, "c", h("x"))).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneIndex");
      await f.escrow.connect(f.freelancer).submitMilestone(f.id, 0, "c", h("x"));
      await expect(f.escrow.connect(f.freelancer).submitMilestone(f.id, 1, "c", h("y"))).to.be.revertedWithCustomError(f.escrow, "PreviousMilestoneNotFinal");
      await expect(f.escrow.connect(f.freelancer).submitMilestone(f.id, 0, "c", h("z"))).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus");
    });
  });

  describe("Anchoring and tamper detection", () => {
    it("recordId matches a value precomputed with ethers", async () => {
      const { escrow } = await loadFixture(deployFixture);
      const coder = ethers.AbiCoder.defaultAbiCoder();
      for (const [id, kind, idx] of [[1, RK.Spec, 0], [7, RK.Delivery, 2], [42, RK.AIActionLog, 255]]) {
        const expected = ethers.keccak256(coder.encode(["uint256", "uint8", "uint8"], [id, kind, idx]));
        expect(await escrow.recordId(id, kind, idx)).to.equal(expected);
      }
      // Fixed literal so other languages can check against it.
      expect(await escrow.recordId(1, RK.Spec, 0)).to.equal(
        ethers.keccak256("0x" + "0".repeat(63) + "1" + "0".repeat(128))
      );
    });

    it("verifyRoot: true for the anchored root, false after flipping one bit", async () => {
      const f = await loadFixture(submittedFixture);
      const specId = await f.escrow.recordId(f.id, RK.Spec, 0);
      expect(await f.escrow.verifyRoot(specId, h("spec"))).to.equal(true);
      expect(await f.escrow.verifyRoot(specId, flipBit(h("spec")))).to.equal(false);
      const [root, by] = await f.escrow.getAnchor(specId);
      expect(root).to.equal(h("spec"));
      expect(by).to.equal(f.client.address);

      const delId = await f.escrow.recordId(f.id, RK.Delivery, 0);
      expect(await f.escrow.verifyRoot(delId, h("delivery-0"))).to.equal(true);
      expect(await f.escrow.verifyRoot(delId, flipBit(h("delivery-0")))).to.equal(false);
      // Unknown id is never verified, even for the zero root.
      const unknown = await f.escrow.recordId(f.id, RK.Delivery, 1);
      expect(await f.escrow.verifyRoot(unknown, ethers.ZeroHash)).to.equal(false);
    });

    it("agent anchors AI action logs write-once; re-anchoring reverts AlreadyAnchored", async () => {
      const f = await loadFixture(createdFixture);
      const id = await f.escrow.recordId(f.id, RK.AIActionLog, 0);
      await expect(f.escrow.connect(f.agent).anchorRoot(f.id, 0, h("log-0")))
        .to.emit(f.escrow, "RootAnchored")
        .withArgs(id, h("log-0"), f.agent.address, (await time.latest()) + 1);
      expect(await f.escrow.verifyRoot(id, h("log-0"))).to.equal(true);
      await expect(f.escrow.connect(f.agent).anchorRoot(f.id, 0, h("log-0b")))
        .to.be.revertedWithCustomError(f.escrow, "AlreadyAnchored")
        .withArgs(id);
      await expect(f.escrow.connect(f.agent).anchorRoot(f.id, 1, ethers.ZeroHash)).to.be.revertedWithCustomError(f.escrow, "ZeroRoot");
      await expect(f.escrow.connect(f.agent).anchorRoot(999, 0, h("x"))).to.be.revertedWithCustomError(f.escrow, "EscrowNotFound");
    });

    it("non-agent cannot anchorRoot or attachAIBrief", async () => {
      const f = await loadFixture(disputedFixture);
      for (const s of [f.owner, f.client, f.freelancer, f.a1]) {
        await expect(f.escrow.connect(s).anchorRoot(f.id, 0, h("x"))).to.be.revertedWithCustomError(f.escrow, "NotAIAgent");
        await expect(f.escrow.connect(s).attachAIBrief(f.id, 0, h("b"), "c", REC.Approve)).to.be.revertedWithCustomError(f.escrow, "NotAIAgent");
      }
    });
  });

  describe("Disputes and arbitration", () => {
    it("dispute freezes funds", async () => {
      const f = await loadFixture(disputedFixture);
      expect((await f.escrow.getMilestone(f.id, 0)).status).to.equal(MS.Disputed);
      await expect(f.escrow.connect(f.client).approveMilestone(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus").withArgs(MS.Disputed);
      await time.increase(REVIEW + 1);
      await expect(f.escrow.connect(f.freelancer).claimAfterReviewTimeout(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus");
      await time.increase(40 * DAY);
      await expect(f.escrow.connect(f.client).claimMissedDeadline(f.id)).to.be.revertedWithCustomError(f.escrow, "MilestoneInProgress");
      await expectInvariant(f);
    });

    it("openDispute guards: party only, inside review window, records opener evidence", async () => {
      const f = await loadFixture(submittedFixture);
      await expect(f.escrow.connect(f.outsider).openDispute(f.id, 0, "c", h("e"))).to.be.revertedWithCustomError(f.escrow, "NotParty");
      await expect(f.escrow.connect(f.client).openDispute(f.id, 1, "c", h("e"))).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus");
      const tx = f.escrow.connect(f.freelancer).openDispute(f.id, 0, "bafyF", h("e"));
      await expect(tx).to.emit(f.escrow, "DisputeOpened");
      await expect(tx).to.emit(f.escrow, "EvidenceSubmitted").withArgs(f.id, 0, f.freelancer.address, "bafyF", h("e"));
      const d = await f.escrow.getDispute(f.id, 0);
      expect(d.opener).to.equal(f.freelancer.address);
      expect(d.round).to.equal(1n);
      expect(d.evidenceFreelancerSubmitted).to.equal(true);
      expect(d.votingOpensAt).to.equal(d.evidenceDeadline);
      expect(d.votingDeadline).to.equal(d.evidenceDeadline + BigInt(VOTING));
      expect(await f.escrow.verifyRoot(await f.escrow.recordId(f.id, RK.EvidenceFreelancer, 0), h("e"))).to.equal(true);
      expect((await f.escrow.getProfileStats(f.freelancer.address)).disputesOpened).to.equal(1n);

      const g = await loadFixture(submittedFixture);
      await time.increase(REVIEW + 1);
      await expect(g.escrow.connect(g.client).openDispute(g.id, 0, "c", h("e"))).to.be.revertedWithCustomError(g.escrow, "ReviewWindowExpired");
    });

    it("evidence deadline: voting closed until deadline when only one party submitted", async () => {
      const f = await loadFixture(disputedFixture);
      await expect(f.escrow.connect(f.a1).castVote(f.id, 0, O.Release)).to.be.revertedWithCustomError(f.escrow, "VotingNotOpen");
      await expect(f.escrow.connect(f.client).submitEvidence(f.id, 0, "c", h("again"))).to.be.revertedWithCustomError(f.escrow, "EvidenceAlreadySubmitted");
      await expect(f.escrow.connect(f.outsider).submitEvidence(f.id, 0, "c", h("x"))).to.be.revertedWithCustomError(f.escrow, "NotParty");
      await time.increase(EVIDENCE + 1);
      await expect(f.escrow.connect(f.freelancer).submitEvidence(f.id, 0, "c", h("late"))).to.be.revertedWithCustomError(f.escrow, "EvidenceWindowClosed");
      await expect(f.escrow.connect(f.a1).castVote(f.id, 0, O.Release)).to.emit(f.escrow, "VoteCast").withArgs(f.id, 0, f.a1.address, 1, O.Release);
    });

    it("voting opens early once both parties submitted evidence", async () => {
      const f = await loadFixture(disputedFixture);
      await f.escrow.connect(f.freelancer).submitEvidence(f.id, 0, "bafyEvF", h("ef"));
      const now = BigInt(await time.latest());
      const d = await f.escrow.getDispute(f.id, 0);
      expect(d.votingOpensAt).to.equal(now);
      expect(d.votingDeadline).to.equal(now + BigInt(VOTING));
      expect(d.votingOpensAt).to.be.lessThan(d.evidenceDeadline);
      await expect(f.escrow.connect(f.freelancer).submitEvidence(f.id, 0, "c", h("x"))).to.be.revertedWithCustomError(f.escrow, "EvidenceAlreadySubmitted");
      await f.escrow.connect(f.a2).castVote(f.id, 0, O.Refund);
    });

    it("2-of-3 Release executes on the second matching vote; third arbitrator is locked out", async () => {
      const f = await loadFixture(votingOpenFixture);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      const tx = f.escrow.connect(f.a3).castVote(f.id, 0, O.Release);
      await expect(tx).to.changeEtherBalances([f.freelancer, f.client], [AMOUNTS[0], 0n]);
      await expect(tx).to.emit(f.escrow, "DisputeResolved").withArgs(f.id, 0, O.Release, AMOUNTS[0], 0n, false);
      await expect(f.escrow.connect(f.a2).castVote(f.id, 0, O.Refund)).to.be.revertedWithCustomError(f.escrow, "DisputeAlreadyResolved");
      const d = await f.escrow.getDispute(f.id, 0);
      expect(d.outcomeExecuted).to.equal(true);
      expect(d.finalOutcome).to.equal(BigInt(O.Release));
      expect((await f.escrow.getMilestone(f.id, 0)).status).to.equal(MS.Resolved);
      expect((await f.escrow.getProfileStats(f.freelancer.address)).disputesWon).to.equal(1n);
      expect((await f.escrow.getProfileStats(f.client.address)).disputesLost).to.equal(1n);
      // Next milestone continues normally after resolution.
      await f.escrow.connect(f.freelancer).submitMilestone(f.id, 1, "c", h("d1"));
      await expectInvariant(f);
    });

    it("2-of-3 Refund pays the client exactly", async () => {
      const f = await loadFixture(votingOpenFixture);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Refund);
      await f.escrow.connect(f.a2).castVote(f.id, 0, O.Release);
      const tx = f.escrow.connect(f.a3).castVote(f.id, 0, O.Refund);
      await expect(tx).to.changeEtherBalances([f.client, f.freelancer], [AMOUNTS[0], 0n]);
      await expect(tx).to.emit(f.escrow, "DisputeResolved").withArgs(f.id, 0, O.Refund, 0n, AMOUNTS[0], false);
      expect((await f.escrow.getProfileStats(f.client.address)).disputesWon).to.equal(1n);
      expect((await f.escrow.getProfileStats(f.freelancer.address)).disputesLost).to.equal(1n);
      await expectInvariant(f);
    });

    it("2-of-3 Split pays exact halves with an odd-wei amount (no dust lost)", async () => {
      const f = await loadFixture(deployFixture);
      const odd = ethers.parseEther("0.2") + 1n;
      const amounts = [odd, AMOUNTS[1], AMOUNTS[2]];
      const id = await create(f, { amounts });
      await f.escrow.connect(f.freelancer).acceptContract(id);
      await f.escrow.connect(f.client).depositFunds(id, { value: odd + AMOUNTS[1] + AMOUNTS[2] });
      await f.escrow.connect(f.freelancer).submitMilestone(id, 0, "c", h("d"));
      await f.escrow.connect(f.freelancer).openDispute(id, 0, "c", h("ef"));
      await f.escrow.connect(f.client).submitEvidence(id, 0, "c", h("ec"));
      await f.escrow.connect(f.a1).castVote(id, 0, O.Split);
      const tx = f.escrow.connect(f.a2).castVote(id, 0, O.Split);
      const half = odd / 2n;
      await expect(tx).to.changeEtherBalances([f.freelancer, f.client, f.escrow], [half, odd - half, -odd]);
      await expect(tx).to.emit(f.escrow, "DisputeResolved").withArgs(id, 0, O.Split, half, odd - half, false);
      expect(half + (odd - half)).to.equal(odd);
      const fs = await f.escrow.getProfileStats(f.freelancer.address);
      expect(fs.disputesWon + fs.disputesLost).to.equal(0n);
      await expectInvariant(f);
    });

    it("rejects double votes, non-arbitrators, parties and Outcome.None", async () => {
      const f = await loadFixture(votingOpenFixture);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      await expect(f.escrow.connect(f.a1).castVote(f.id, 0, O.Release)).to.be.revertedWithCustomError(f.escrow, "AlreadyVoted");
      await expect(f.escrow.connect(f.a1).castVote(f.id, 0, O.Refund)).to.be.revertedWithCustomError(f.escrow, "AlreadyVoted");
      for (const s of [f.outsider, f.client, f.freelancer, f.agent]) {
        await expect(f.escrow.connect(s).castVote(f.id, 0, O.Release)).to.be.revertedWithCustomError(f.escrow, "NotArbitrator");
      }
      await expect(f.escrow.connect(f.a2).castVote(f.id, 0, O.None)).to.be.revertedWithCustomError(f.escrow, "InvalidOutcome");
      await expect(f.escrow.connect(f.a2).castVote(f.id, 1, O.Release)).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus");
    });

    it("three different votes -> ReVoteRequired and votes cleared; second three-way split -> automatic Split", async () => {
      const f = await loadFixture(votingOpenFixture);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      await f.escrow.connect(f.a2).castVote(f.id, 0, O.Refund);
      const t = f.escrow.connect(f.a3).castVote(f.id, 0, O.Split);
      await expect(t).to.emit(f.escrow, "ReVoteRequired").withArgs(f.id, 0, (await time.latest()) + 1 + VOTING);
      await expect(t).to.not.emit(f.escrow, "DisputeResolved");
      const [votes, round] = await f.escrow.getVotes(f.id, 0);
      expect(round).to.equal(2n);
      expect(votes.map((v: bigint) => Number(v))).to.deep.equal([0, 0, 0]);
      await expectInvariant(f);

      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Refund);
      await f.escrow.connect(f.a2).castVote(f.id, 0, O.Split);
      const half = AMOUNTS[0] / 2n;
      const tx = f.escrow.connect(f.a3).castVote(f.id, 0, O.Release);
      await expect(tx).to.emit(f.escrow, "DisputeResolved").withArgs(f.id, 0, O.Split, half, AMOUNTS[0] - half, false);
      await expect(tx).to.changeEtherBalances([f.freelancer, f.client], [half, AMOUNTS[0] - half]);
      await expectInvariant(f);
    });

    it("round-2 majority executes normally", async () => {
      const f = await loadFixture(votingOpenFixture);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      await f.escrow.connect(f.a2).castVote(f.id, 0, O.Refund);
      await f.escrow.connect(f.a3).castVote(f.id, 0, O.Split);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      await expect(f.escrow.connect(f.a2).castVote(f.id, 0, O.Release)).to.changeEtherBalance(f.freelancer, AMOUNTS[0]);
    });

    it("executeFallback: reverts before deadline, pays 50/50 after, cannot run twice", async () => {
      const f = await loadFixture(votingOpenFixture);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      await expect(f.escrow.connect(f.outsider).executeFallback(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "VotingStillOpen");
      await time.increase(VOTING + 1);
      await expect(f.escrow.connect(f.a2).castVote(f.id, 0, O.Release)).to.be.revertedWithCustomError(f.escrow, "VotingNotOpen");
      const half = AMOUNTS[0] / 2n;
      const tx = f.escrow.connect(f.outsider).executeFallback(f.id, 0);
      await expect(tx).to.emit(f.escrow, "DisputeResolved").withArgs(f.id, 0, O.Split, half, AMOUNTS[0] - half, true);
      await expect(tx).to.changeEtherBalances([f.freelancer, f.client], [half, AMOUNTS[0] - half]);
      await expect(f.escrow.connect(f.outsider).executeFallback(f.id, 0)).to.be.revertedWithCustomError(f.escrow, "DisputeAlreadyResolved");
      await expect(f.escrow.connect(f.outsider).executeFallback(f.id, 1)).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus");
      await expectInvariant(f);
    });

    it("AI recommendation is advisory only: brief says Refund, arbitrators Release, freelancer paid in full", async () => {
      const f = await loadFixture(votingOpenFixture);
      await expect(f.escrow.connect(f.agent).attachAIBrief(f.id, 0, h("brief"), "bafyBrief", REC.None)).to.be.revertedWithCustomError(f.escrow, "InvalidRecommendation");
      await expect(f.escrow.connect(f.agent).attachAIBrief(f.id, 0, h("brief"), "bafyBrief", REC.Refund))
        .to.emit(f.escrow, "AIBriefAttached")
        .withArgs(f.id, 0, h("brief"), "bafyBrief", REC.Refund);
      await expect(f.escrow.connect(f.agent).attachAIBrief(f.id, 0, h("brief2"), "c", REC.Approve)).to.be.revertedWithCustomError(f.escrow, "BriefAlreadyAttached");
      const d = await f.escrow.getDispute(f.id, 0);
      expect(d.aiBriefAttached).to.equal(true);
      expect(d.recommendation).to.equal(BigInt(REC.Refund));
      expect(await f.escrow.verifyRoot(await f.escrow.recordId(f.id, RK.AIBrief, 0), h("brief"))).to.equal(true);

      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Release);
      const tx = f.escrow.connect(f.a2).castVote(f.id, 0, O.Release);
      await expect(tx).to.changeEtherBalances([f.freelancer, f.client], [AMOUNTS[0], 0n]);
      await expect(tx).to.emit(f.escrow, "DisputeResolved").withArgs(f.id, 0, O.Release, AMOUNTS[0], 0n, false);
      await expect(f.escrow.connect(f.agent).attachAIBrief(f.id, 1, h("b"), "c", REC.Approve)).to.be.revertedWithCustomError(f.escrow, "InvalidMilestoneStatus");
    });

    it("escrow completes when the last milestone is resolved by dispute", async () => {
      const f = await loadFixture(fundedFixture);
      for (let i = 0; i < 2; i++) {
        await f.escrow.connect(f.freelancer).submitMilestone(f.id, i, "c", h(`d${i}`));
        await f.escrow.connect(f.client).approveMilestone(f.id, i);
      }
      await f.escrow.connect(f.freelancer).submitMilestone(f.id, 2, "c", h("d2"));
      await f.escrow.connect(f.client).openDispute(f.id, 2, "c", h("e2"));
      await f.escrow.connect(f.freelancer).submitEvidence(f.id, 2, "c", h("f2"));
      await f.escrow.connect(f.a1).castVote(f.id, 2, O.Refund);
      await expect(f.escrow.connect(f.a2).castVote(f.id, 2, O.Refund)).to.emit(f.escrow, "EscrowCompleted").withArgs(f.id);
      expect((await f.escrow.getEscrow(f.id)).status).to.equal(ES.Completed);
      await expectInvariant(f);
    });
  });

  describe("Safety", () => {
    it("re-entrant freelancer cannot double-claim on payout", async () => {
      const f = await loadFixture(deployFixture);
      const mal: any = await (await ethers.getContractFactory("MaliciousReceiver")).deploy(await f.escrow.getAddress());
      const malAddr = await mal.getAddress();
      const id = await create(f, { freelancer: malAddr });
      const I = f.escrow.interface;
      await mal.exec(I.encodeFunctionData("acceptContract", [id]));
      await f.escrow.connect(f.client).depositFunds(id, { value: TOTAL });
      await mal.exec(I.encodeFunctionData("submitMilestone", [id, 0, "c", h("d")]));
      await mal.setReentryData(I.encodeFunctionData("claimAfterReviewTimeout", [id, 0]));

      const tx = f.escrow.connect(f.client).approveMilestone(id, 0);
      await expect(tx).to.changeEtherBalances([malAddr, f.escrow], [AMOUNTS[0], -AMOUNTS[0]]);
      expect(await mal.reentryAttempted()).to.equal(true);
      expect(await mal.reentrySucceeded()).to.equal(false);
      expect(await f.escrow.pendingWithdrawals(malAddr)).to.equal(0n);
      await expectInvariant(f, [malAddr]);
    });

    it("payout to a reverting receiver lands in pendingWithdrawals; withdraw() works", async () => {
      const f = await loadFixture(deployFixture);
      const rr: any = await (await ethers.getContractFactory("RevertingReceiver")).deploy(await f.escrow.getAddress());
      const rrAddr = await rr.getAddress();
      const id = await create(f, { freelancer: rrAddr });
      const I = f.escrow.interface;
      await rr.exec(I.encodeFunctionData("acceptContract", [id]));
      await f.escrow.connect(f.client).depositFunds(id, { value: TOTAL });
      await rr.exec(I.encodeFunctionData("submitMilestone", [id, 0, "c", h("d")]));

      await expect(f.escrow.connect(f.client).approveMilestone(id, 0)).to.emit(f.escrow, "PaymentDeferred").withArgs(rrAddr, AMOUNTS[0]);
      expect(await ethers.provider.getBalance(rrAddr)).to.equal(0n);
      expect(await f.escrow.pendingWithdrawals(rrAddr)).to.equal(AMOUNTS[0]);
      await expectInvariant(f, [rrAddr]);

      // A hostile receiver cannot block dispute settlement either: the client is still paid.
      await rr.exec(I.encodeFunctionData("submitMilestone", [id, 1, "c", h("d1")]));
      await f.escrow.connect(f.client).openDispute(id, 1, "c", h("e1"));
      await rr.exec(I.encodeFunctionData("submitEvidence", [id, 1, "c", h("f1")]));
      await f.escrow.connect(f.a1).castVote(id, 1, O.Split);
      const half = AMOUNTS[1] / 2n;
      await expect(f.escrow.connect(f.a2).castVote(id, 1, O.Split)).to.changeEtherBalance(f.client, AMOUNTS[1] - half);
      expect(await f.escrow.pendingWithdrawals(rrAddr)).to.equal(AMOUNTS[0] + half);
      await expectInvariant(f, [rrAddr]);

      await expect(rr.exec(I.encodeFunctionData("withdraw"))).to.be.reverted; // still rejecting -> WithdrawFailed
      await rr.setAccept(true);
      await expect(rr.exec(I.encodeFunctionData("withdraw")))
        .to.emit(f.escrow, "Withdrawn")
        .withArgs(rrAddr, AMOUNTS[0] + half);
      expect(await ethers.provider.getBalance(rrAddr)).to.equal(AMOUNTS[0] + half);
      expect(await f.escrow.pendingWithdrawals(rrAddr)).to.equal(0n);
      await expect(rr.exec(I.encodeFunctionData("withdraw"))).to.be.revertedWithCustomError(f.escrow, "NothingToWithdraw");
      await expectInvariant(f, [rrAddr]);
    });

    it("claimMissedDeadline refunds exactly the remaining Pending amounts", async () => {
      const f = await loadFixture(fundedFixture);
      await f.escrow.connect(f.freelancer).submitMilestone(f.id, 0, "c", h("d0"));
      await f.escrow.connect(f.client).approveMilestone(f.id, 0);
      const m1 = await f.escrow.getMilestone(f.id, 1);
      await expect(f.escrow.connect(f.client).claimMissedDeadline(f.id)).to.be.revertedWithCustomError(f.escrow, "DeadlineNotPassed");
      await time.increaseTo(m1.deadline + BigInt(GRACE) - 1n); // next tx lands exactly at deadline + grace
      await expect(f.escrow.connect(f.client).claimMissedDeadline(f.id)).to.be.revertedWithCustomError(f.escrow, "DeadlineNotPassed");
      await time.increase(1);
      await expect(f.escrow.connect(f.freelancer).claimMissedDeadline(f.id)).to.be.revertedWithCustomError(f.escrow, "NotClient");
      const tx = f.escrow.connect(f.client).claimMissedDeadline(f.id);
      await expect(tx).to.changeEtherBalances([f.client, f.escrow], [AMOUNTS[1] + AMOUNTS[2], -(AMOUNTS[1] + AMOUNTS[2])]);
      await expect(tx).to.emit(f.escrow, "MissedDeadlineRefund").withArgs(f.id, f.client.address, AMOUNTS[1] + AMOUNTS[2]);
      await expect(tx).to.emit(f.escrow, "EscrowCompleted").withArgs(f.id);
      expect((await f.escrow.getMilestone(f.id, 1)).status).to.equal(MS.Refunded);
      expect((await f.escrow.getMilestone(f.id, 2)).status).to.equal(MS.Refunded);
      expect((await f.escrow.getEscrow(f.id)).status).to.equal(ES.Completed);
      await expect(f.escrow.connect(f.client).claimMissedDeadline(f.id)).to.be.revertedWithCustomError(f.escrow, "InvalidEscrowStatus");
      await expectInvariant(f);
    });

    it("claimMissedDeadline refuses while a milestone is Submitted; Cancelled when nothing was paid", async () => {
      const f = await loadFixture(submittedFixture);
      await time.increase(40 * DAY);
      await expect(f.escrow.connect(f.client).claimMissedDeadline(f.id)).to.be.revertedWithCustomError(f.escrow, "MilestoneInProgress");

      const g = await loadFixture(fundedFixture);
      await time.increase(11 * DAY + GRACE);
      await expect(g.escrow.connect(g.client).claimMissedDeadline(g.id)).to.changeEtherBalance(g.client, TOTAL);
      expect((await g.escrow.getEscrow(g.id)).status).to.equal(ES.Cancelled);
      await expectInvariant(g);
    });

    it("balance invariant holds across several concurrent escrows", async () => {
      const f = await loadFixture(votingOpenFixture);
      const id2 = await create(f);
      await f.escrow.connect(f.freelancer).acceptContract(id2);
      await f.escrow.connect(f.client).depositFunds(id2, { value: TOTAL });
      await f.escrow.connect(f.freelancer).submitMilestone(id2, 0, "c", h("x"));
      await expectInvariant(f);
      await f.escrow.connect(f.client).approveMilestone(id2, 0);
      await f.escrow.connect(f.a1).castVote(f.id, 0, O.Split);
      await f.escrow.connect(f.a2).castVote(f.id, 0, O.Split);
      await expectInvariant(f);
    });
  });
});
