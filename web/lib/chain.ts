import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  decodeEventLog,
  fallback,
  http,
  pad,
  toHex,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import abiJson from "./abi.json";
import {
  CONTRACT_ADDRESS,
  DEPLOY_BLOCK,
  FUJI_RPC_URLS,
  fujiChain,
} from "./config";
import { recordId, RecordKind } from "./merkle";

export const ESCROW_ABI = abiJson as Abi;

const ROUTESCAN_LOGS_API =
  "https://api.routescan.io/v2/network/testnet/evm/43113/etherscan/api";

export const publicClient = createPublicClient({
  chain: fujiChain,
  transport: fallback(
    FUJI_RPC_URLS.map((url) =>
      http(url, {
        batch: { batchSize: 10, wait: 25 },
        retryCount: 1,
        retryDelay: 300,
        timeout: 10_000,
      })
    ),
    { rank: false }
  ),
});

export function requireContractAddress(): Address {
  if (!CONTRACT_ADDRESS) {
    throw new Error(
      "Contract address is not configured. Deploy Phase 1 to Fuji and run `npm run sync-shared` in /web."
    );
  }
  return CONTRACT_ADDRESS;
}

export interface EscrowView {
  id: bigint;
  client: Address;
  freelancer: Address;
  arbitrators: [Address, Address, Address];
  status: number;
  totalAmount: bigint;
  paidToFreelancer: bigint;
  specCid: string;
  createdAt: number;
}

export interface MilestoneView {
  index: number;
  amount: bigint;
  deadline: number;
  submittedAt: number;
  status: number;
  deliverableCid: string;
}

export interface DisputeView {
  opener: Address;
  round: number;
  votingOpensAt: number;
  votingDeadline: number;
  evidenceDeadline: number;
  evidenceClientSubmitted: boolean;
  evidenceFreelancerSubmitted: boolean;
  aiBriefAttached: boolean;
  recommendation: number;
  votes: [number, number, number];
  outcomeExecuted: boolean;
  finalOutcome: number;
  evidenceClientCid: string | null;
  evidenceFreelancerCid: string | null;
  briefCid: string | null;
}

export interface AnchorView {
  root: Hex;
  anchoredBy: Address;
  timestamp: number;
}

export interface ProofItem {
  kind: string;
  txHash: Hex;
  blockNumber: bigint;
  detail: string;
}

export interface EscrowBundle {
  escrow: EscrowView;
  milestones: MilestoneView[];
  disputes: DisputeView[];
  anchors: {
    spec: AnchorView;
    deliveries: AnchorView[];
    evidenceClient: AnchorView[];
    evidenceFreelancer: AnchorView[];
    aiBriefs: AnchorView[];
    aiActionLogs: AnchorView[];
  };
  windows: {
    reviewWindow: number;
    evidenceWindow: number;
    votingWindow: number;
    gracePeriod: number;
  };
  contractBalance: bigint;
  proofs: ProofItem[];
}

export interface ProfileStatsView {
  completedContracts: number;
  milestonesPaid: number;
  disputesOpened: number;
  disputesWon: number;
  disputesLost: number;
  totalEarned: bigint;
}

const CUSTOM_ERROR_MESSAGES: Record<string, string> = {
  ZeroAddress: "An address cannot be the zero address.",
  InvalidWindow: "Contract timing windows must be positive.",
  NotAIAgent: "Only the authorized AI agent wallet can call this function.",
  NotClient: "Only the escrow client wallet can perform this action.",
  NotFreelancer: "Only the escrow freelancer wallet can perform this action.",
  NotParty: "Only the client or freelancer can perform this action.",
  NotArbitrator: "Only one of the 3 assigned arbitrators can vote.",
  InvalidParties: "Client and freelancer must be different wallets.",
  InvalidArbitrators:
    "All 3 arbitrators must be distinct and cannot be the client or freelancer.",
  InvalidAmount: "Every milestone amount must be greater than 0 AVAX.",
  InvalidDeadlines: "Milestone deadlines must be strictly increasing and in the future.",
  ZeroRoot: "Merkle root cannot be empty (zero bytes).",
  AlreadyAnchored: "This record is already anchored on-chain (write-once).",
  EscrowNotFound: "Escrow ID does not exist on-chain.",
  InvalidEscrowStatus: "Escrow status does not permit this action.",
  InvalidMilestoneIndex: "Milestone index must be 0, 1, or 2.",
  InvalidMilestoneStatus: "Milestone status does not permit this action.",
  PreviousMilestoneNotFinal:
    "Previous milestones must be Approved or Resolved before submitting this milestone.",
  WrongDepositAmount: "Deposit value must match the exact escrow total amount.",
  ReviewWindowActive: "Review window has not expired yet.",
  ReviewWindowExpired: "Review window expired; disputes must be opened inside the review window.",
  DeadlineNotPassed: "Milestone deadline + grace period has not passed yet.",
  MilestoneInProgress: "Cannot refund while a milestone is Submitted or Disputed.",
  NothingToRefund: "No pending milestones remain to refund.",
  EvidenceWindowClosed: "Evidence submission window has closed.",
  EvidenceAlreadySubmitted: "Your party has already submitted evidence for this dispute.",
  BriefAlreadyAttached: "An AI advisory brief is already attached to this dispute.",
  InvalidRecommendation: "Invalid AI recommendation value.",
  InvalidOutcome: "Select Release, Refund, or Split.",
  VotingNotOpen: "Voting is not currently open (either before votingOpensAt or past votingDeadline).",
  AlreadyVoted: "You have already voted in this round.",
  DisputeAlreadyResolved: "This dispute has already been resolved.",
  VotingStillOpen: "Voting deadline has not passed yet; fallback cannot run early.",
  NothingToWithdraw: "No pending withdrawal balance for your wallet.",
  WithdrawFailed: "Withdrawal transfer to your wallet failed.",
  OwnableUnauthorizedAccount: "Only the contract owner can update the AI agent.",
};

export function decodeContractError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertErr = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertErr instanceof ContractFunctionRevertedError) {
      const name = revertErr.data?.errorName;
      if (name && CUSTOM_ERROR_MESSAGES[name]) {
        return `${CUSTOM_ERROR_MESSAGES[name]} (${name})`;
      }
      if (name) return `Contract reverted: ${name}`;
    }
    if (err.shortMessage) return err.shortMessage;
  }
  if (err instanceof Error) return err.message;
  return "Transaction failed.";
}

interface DecodedLogItem {
  eventName: string;
  args: Record<string, unknown>;
  transactionHash: Hex;
  blockNumber: bigint;
}

async function fetchDecodedContractLogs(
  address: Address,
  escrowId?: bigint
): Promise<DecodedLogItem[]> {
  const params = new URLSearchParams({
    module: "logs",
    action: "getLogs",
    fromBlock: DEPLOY_BLOCK.toString(),
    toBlock: "latest",
    address,
  });
  if (escrowId !== undefined) {
    params.set("topic1", pad(toHex(escrowId), { size: 32 }));
  }

  try {
    const resp = await fetch(`${ROUTESCAN_LOGS_API}?${params.toString()}`, {
      cache: "no-store",
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        status?: string;
        result?: Array<{
          topics: Hex[];
          data: Hex;
          transactionHash: Hex;
          blockNumber: string;
        }>;
      };
      if (Array.isArray(json.result)) {
        const out: DecodedLogItem[] = [];
        for (const raw of json.result) {
          try {
            const decoded = decodeEventLog({
              abi: ESCROW_ABI,
              data: raw.data,
              topics: raw.topics as [Hex, ...Hex[]],
            });
            out.push({
              eventName: String(decoded.eventName),
              args: ((decoded.args ?? {}) as unknown) as Record<string, unknown>,
              transactionHash: raw.transactionHash,
              blockNumber: BigInt(raw.blockNumber),
            });
          } catch {
            // skip non-matching topics
          }
        }
        return out;
      }
    }
  } catch {
    // Fall back to bounded sequential RPC getLogs below.
  }

  // Fallback: bounded sequential 100-block RPC scan (avoids 429 fan-out).
  try {
    const latest = await publicClient.getBlockNumber();
    const minStart = latest > 500n ? latest - 500n : 0n;
    const start = DEPLOY_BLOCK > minStart ? DEPLOY_BLOCK : minStart;
    if (latest < start) return [];
    const out: DecodedLogItem[] = [];
    for (let from = start; from <= latest; from += 100n) {
      const to = from + 99n > latest ? latest : from + 99n;
      const logs = await publicClient.getLogs({
        address,
        fromBlock: from,
        toBlock: to,
      });
      for (const raw of logs) {
        try {
          const decoded = decodeEventLog({
            abi: ESCROW_ABI,
            data: raw.data,
            topics: raw.topics as [Hex, ...Hex[]],
          });
          const argsObj = ((decoded.args ?? {}) as unknown) as Record<string, unknown>;
          if (escrowId !== undefined && argsObj.escrowId !== escrowId) continue;
          out.push({
            eventName: String(decoded.eventName),
            args: argsObj,
            transactionHash: raw.transactionHash,
            blockNumber: raw.blockNumber,
          });
        } catch {
          // ignore
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function getAnchorOnChain(recId: Hex): Promise<AnchorView> {
  const address = requireContractAddress();
  const [root, anchoredBy, ts] = (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "getAnchor",
    args: [recId],
  })) as [Hex, Address, bigint];
  return { root, anchoredBy, timestamp: Number(ts) };
}

export async function verifyRootOnChain(recId: Hex, root: Hex): Promise<boolean> {
  const address = requireContractAddress();
  return (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "verifyRoot",
    args: [recId, root],
  })) as boolean;
}

export async function getUserEscrowIds(user: Address): Promise<bigint[]> {
  const address = requireContractAddress();
  return (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "getUserEscrows",
    args: [user],
  })) as bigint[];
}

export async function getEscrowSummary(id: bigint): Promise<EscrowView> {
  const address = requireContractAddress();
  const raw = (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "getEscrow",
    args: [id],
  })) as any;
  return {
    id,
    client: raw.client,
    freelancer: raw.freelancer,
    arbitrators: raw.arbitrators,
    status: Number(raw.status),
    totalAmount: BigInt(raw.totalAmount),
    paidToFreelancer: BigInt(raw.paidToFreelancer),
    specCid: raw.specCid,
    createdAt: Number(raw.createdAt),
  };
}

export async function getWindows(): Promise<{
  reviewWindow: number;
  evidenceWindow: number;
  votingWindow: number;
  gracePeriod: number;
}> {
  const address = requireContractAddress();
  const [r, e, v, g] = await Promise.all([
    publicClient.readContract({ address, abi: ESCROW_ABI, functionName: "reviewWindow" }),
    publicClient.readContract({ address, abi: ESCROW_ABI, functionName: "evidenceWindow" }),
    publicClient.readContract({ address, abi: ESCROW_ABI, functionName: "votingWindow" }),
    publicClient.readContract({ address, abi: ESCROW_ABI, functionName: "gracePeriod" }),
  ]);
  return {
    reviewWindow: Number(r),
    evidenceWindow: Number(e),
    votingWindow: Number(v),
    gracePeriod: Number(g),
  };
}

export async function getEscrowFull(id: bigint): Promise<EscrowBundle> {
  const address = requireContractAddress();
  const [escrow, windows, contractBalance] = await Promise.all([
    getEscrowSummary(id),
    getWindows(),
    publicClient.getBalance({ address }),
  ]);

  const milestonesRaw = await Promise.all(
    [0, 1, 2].map((i) =>
      publicClient.readContract({
        address,
        abi: ESCROW_ABI,
        functionName: "getMilestone",
        args: [id, i],
      })
    )
  );
  const disputesRaw = await Promise.all(
    [0, 1, 2].map((i) =>
      publicClient.readContract({
        address,
        abi: ESCROW_ABI,
        functionName: "getDispute",
        args: [id, i],
      })
    )
  );

  const allLogs = await fetchDecodedContractLogs(address, id);
  const byName = (name: string) => allLogs.filter((l) => l.eventName === name);
  const evLogs = byName("EvidenceSubmitted");
  const briefLogs = byName("AIBriefAttached");
  const createdLogs = byName("EscrowCreated");
  const acceptedLogs = byName("EscrowAccepted");
  const lockedLogs = byName("FundsLocked");
  const submittedLogs = byName("MilestoneSubmitted");
  const releasedLogs = byName("MilestoneReleased");
  const disputedLogs = byName("DisputeOpened");
  const voteLogs = byName("VoteCast");
  const resolvedLogs = byName("DisputeResolved");

  const [specAnchor, del0, del1, del2, ec0, ec1, ec2, ef0, ef1, ef2, b0, b1, b2, l0, l1, l2] =
    await Promise.all([
      getAnchorOnChain(recordId(id, RecordKind.Spec, 0)),
      ...[0, 1, 2].map((i) => getAnchorOnChain(recordId(id, RecordKind.Delivery, i))),
      ...[0, 1, 2].map((i) => getAnchorOnChain(recordId(id, RecordKind.EvidenceClient, i))),
      ...[0, 1, 2].map((i) => getAnchorOnChain(recordId(id, RecordKind.EvidenceFreelancer, i))),
      ...[0, 1, 2].map((i) => getAnchorOnChain(recordId(id, RecordKind.AIBrief, i))),
      ...[0, 1, 2].map((i) => getAnchorOnChain(recordId(id, RecordKind.AIActionLog, i))),
    ]);

  const milestones: MilestoneView[] = milestonesRaw.map((m: any, i: number) => ({
    index: i,
    amount: BigInt(m.amount),
    deadline: Number(m.deadline),
    submittedAt: Number(m.submittedAt),
    status: Number(m.status),
    deliverableCid: m.deliverableCid,
  }));

  const disputes: DisputeView[] = disputesRaw.map((d: any, i: number) => {
    const evForM = evLogs.filter((l) => Number(l.args.index) === i);
    const clientLog = evForM.find(
      (l) => String(l.args.party).toLowerCase() === escrow.client.toLowerCase()
    );
    const flLog = evForM.find(
      (l) => String(l.args.party).toLowerCase() === escrow.freelancer.toLowerCase()
    );
    const briefLog = briefLogs.find((l) => Number(l.args.index) === i);
    return {
      opener: d.opener,
      round: Number(d.round),
      votingOpensAt: Number(d.votingOpensAt),
      votingDeadline: Number(d.votingDeadline),
      evidenceDeadline: Number(d.evidenceDeadline),
      evidenceClientSubmitted: Boolean(d.evidenceClientSubmitted),
      evidenceFreelancerSubmitted: Boolean(d.evidenceFreelancerSubmitted),
      aiBriefAttached: Boolean(d.aiBriefAttached),
      recommendation: Number(d.recommendation),
      votes: [Number(d.votes[0]), Number(d.votes[1]), Number(d.votes[2])],
      outcomeExecuted: Boolean(d.outcomeExecuted),
      finalOutcome: Number(d.finalOutcome),
      evidenceClientCid: clientLog ? String(clientLog.args.evidenceCid) : null,
      evidenceFreelancerCid: flLog ? String(flLog.args.evidenceCid) : null,
      briefCid: briefLog ? String(briefLog.args.briefCid) : null,
    };
  });

  const proofs: ProofItem[] = [
    ...createdLogs.map((l) => ({ kind: "EscrowCreated", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: "Contract created & Spec anchored" })),
    ...acceptedLogs.map((l) => ({ kind: "EscrowAccepted", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: "Freelancer accepted terms & arbitrators" })),
    ...lockedLogs.map((l) => ({ kind: "FundsLocked", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: "Client deposited escrow AVAX" })),
    ...submittedLogs.map((l) => ({ kind: "MilestoneSubmitted", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `Milestone ${Number(l.args.index) + 1} submitted` })),
    ...releasedLogs.map((l) => ({ kind: "MilestoneReleased", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `Milestone ${Number(l.args.index) + 1} paid` })),
    ...disputedLogs.map((l) => ({ kind: "DisputeOpened", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `Milestone ${Number(l.args.index) + 1} disputed` })),
    ...evLogs.map((l) => ({ kind: "EvidenceSubmitted", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `Evidence anchored (M${Number(l.args.index) + 1})` })),
    ...briefLogs.map((l) => ({ kind: "AIBriefAttached", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `AI advisory brief anchored (M${Number(l.args.index) + 1})` })),
    ...voteLogs.map((l) => ({ kind: "VoteCast", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `Arbitrator vote cast (M${Number(l.args.index) + 1}, R${Number(l.args.round)})` })),
    ...resolvedLogs.map((l) => ({ kind: "DisputeResolved", txHash: l.transactionHash, blockNumber: l.blockNumber, detail: `Dispute settled (M${Number(l.args.index) + 1})` })),
  ].sort((a, b) => Number(a.blockNumber - b.blockNumber));

  return {
    escrow,
    milestones,
    disputes,
    anchors: {
      spec: specAnchor,
      deliveries: [del0, del1, del2],
      evidenceClient: [ec0, ec1, ec2],
      evidenceFreelancer: [ef0, ef1, ef2],
      aiBriefs: [b0, b1, b2],
      aiActionLogs: [l0, l1, l2],
    },
    windows,
    contractBalance,
    proofs,
  };
}

export async function getPendingWithdrawal(user: Address): Promise<bigint> {
  const address = requireContractAddress();
  return (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "pendingWithdrawals",
    args: [user],
  })) as bigint;
}

export async function getProfileStats(user: Address): Promise<ProfileStatsView> {
  const address = requireContractAddress();
  const s = (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "getProfileStats",
    args: [user],
  })) as any;
  return {
    completedContracts: Number(s.completedContracts),
    milestonesPaid: Number(s.milestonesPaid),
    disputesOpened: Number(s.disputesOpened),
    disputesWon: Number(s.disputesWon),
    disputesLost: Number(s.disputesLost),
    totalEarned: BigInt(s.totalEarned),
  };
}

export async function getArbitratorEscrows(arbitrator: Address): Promise<EscrowBundle[]> {
  const address = requireContractAddress();
  const allLogs = await fetchDecodedContractLogs(address);
  const logs = allLogs.filter((l) => l.eventName === "EscrowCreated");
  const matchingIds: bigint[] = [];
  const target = arbitrator.toLowerCase();
  for (const l of logs) {
    const arbs = (l.args.arbitrators as string[] | undefined) ?? [];
    if (arbs.some((a) => a.toLowerCase() === target)) {
      matchingIds.push(BigInt(l.args.escrowId as bigint));
    }
  }
  const uniqueIds = Array.from(new Set(matchingIds));
  return Promise.all(uniqueIds.map((id) => getEscrowFull(id)));
}
