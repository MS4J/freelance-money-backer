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
import { deliveryRecordIndex, recordId, RecordKind } from "./merkle";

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
      "Contract address is not configured. Deploy the contract to Fuji and run `npm run sync-shared` in /web."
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
  acceptedAt: number;
  fundedAt: number;
  mutualCancelProposer: Address;
}

export interface EscrowTermsView {
  acceptWindow: number;
  fundingWindow: number;
  reviewWindow: number;
  revisionWindow: number;
  evidenceWindow: number;
  votingWindow: number;
  gracePeriod: number;
  maxRevisions: number;
  arbitratorFeeBps: number;
  platformFeeBps: number;
  treasury: Address;
}

export interface RevisionHistoryItem {
  revisionNumber: number;
  cid: string;
  reasonCid?: string | null;
  txHash: Hex;
}

export interface MilestoneView {
  index: number;
  amount: bigint;
  deadline: number;
  submittedAt: number;
  status: number;
  deliverableCid: string;
  revisionCount: number;
  revisionDeadline: number;
  revisionReasonCid: string | null;
  revisionHistory: RevisionHistoryItem[];
  payoutTxHash: Hex | null;
}

export interface SettlementProposalView {
  proposer: Address;
  freelancerBps: number;
  active: boolean;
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
  briefTxHash: Hex | null;
  actionLogTxHash: Hex | null;
  resolvedTxHash: Hex | null;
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
  terms: EscrowTermsView;
  milestones: MilestoneView[];
  settlements: SettlementProposalView[];
  disputes: DisputeView[];
  anchors: {
    spec: AnchorView;
    deliveries: AnchorView[];
    revisionRequests: AnchorView[];
    evidenceClient: AnchorView[];
    evidenceFreelancer: AnchorView[];
    aiBriefs: AnchorView[];
    aiActionLogs: AnchorView[];
  };
  windows: {
    acceptWindow: number;
    fundingWindow: number;
    reviewWindow: number;
    revisionWindow: number;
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
  contractsAbandoned: number;
  missedDeadlines: number;
  revisionsRequested: number;
  settlements: number;
}

export interface ContractFeesView {
  platformFeeBps: number;
  arbitratorFeeBps: number;
  maxRevisions: number;
  treasury: Address;
}

const CUSTOM_ERROR_MESSAGES: Record<string, string> = {
  ZeroAddress: "An address cannot be the zero address.",
  InvalidWindow: "Contract timing windows must be positive.",
  InvalidFeeBps: "Fee basis points exceed the contract safety cap.",
  InvalidMaxRevisions: "Max revisions value is out of range.",
  NotAIAgent: "Only the authorized AI agent wallet can call this function.",
  NotClient: "Only the escrow client wallet can perform this action.",
  NotFreelancer: "Only the escrow freelancer wallet can perform this action.",
  NotParty: "Only the client or freelancer can perform this action.",
  NotArbitrator: "Only one of the 3 assigned arbitrators can vote.",
  InvalidParties: "Client and freelancer must be different wallets.",
  InvalidArbitrators:
    "All 3 arbitrators must be distinct and cannot be the client or freelancer.",
  InvalidAmount: "Every milestone amount must be greater than 0 AVAX.",
  InvalidDeadlines:
    "Milestone deadlines must be strictly increasing and in the future.",
  ZeroRoot: "Fingerprint root cannot be empty (zero bytes).",
  AlreadyAnchored: "This record is already anchored on-chain (write-once).",
  EscrowNotFound: "Escrow ID does not exist on-chain.",
  InvalidEscrowStatus: "Escrow status does not permit this action.",
  InvalidMilestoneIndex: "Milestone index must be 0, 1, or 2.",
  InvalidMilestoneStatus: "Milestone status does not permit this action.",
  PreviousMilestoneNotFinal:
    "Previous milestones must be finalized before submitting this milestone.",
  WrongDepositAmount:
    "Deposit value must match the exact escrow total amount.",
  ReviewWindowActive: "The 7-day review window has not expired yet.",
  ReviewWindowExpired:
    "The review window has expired; payment is ready for release.",
  DeadlineNotPassed: "Milestone deadline + grace period has not passed yet.",
  MilestoneInProgress:
    "Cannot perform this action while a milestone is Submitted, in Fix Requested, or Disputed.",
  NothingToRefund: "No pending milestones remain to refund.",
  EvidenceWindowClosed: "The evidence submission window has closed.",
  EvidenceAlreadySubmitted:
    "Your party has already submitted evidence for this dispute.",
  BriefAlreadyAttached:
    "An AI advisory brief is already attached to this dispute.",
  InvalidRecommendation: "Invalid AI recommendation value.",
  InvalidOutcome: "Select Release, Refund, or Split.",
  VotingNotOpen:
    "Voting is not currently open (before opening time or past voting deadline).",
  AlreadyVoted: "You have already voted in this round.",
  DisputeAlreadyResolved: "This dispute has already been resolved.",
  VotingStillOpen:
    "Voting deadline has not passed yet; fallback split cannot run early.",
  NothingToWithdraw: "No pending withdrawal balance for your wallet.",
  WithdrawFailed: "Withdrawal transfer to your wallet failed.",
  NotExpired: "The acceptance or funding expiry window has not elapsed yet.",
  AlreadyRequested: "Mutual cancellation has already been requested.",
  CannotConfirmOwnRequest:
    "The other party must confirm the mutual cancellation request.",
  NoMutualCancelRequest: "No mutual cancellation request is pending.",
  MaxRevisionsReached:
    "Maximum fix requests (2) reached for this milestone. Approve or open a dispute.",
  RevisionDeadlinePassed: "The fix submission deadline has already passed.",
  InvalidExtension: "The new deadline must be later than the current deadline.",
  InvalidSplitBps: "Settlement split must be between 0% and 100% (0–10000 bps).",
  NoSettlementProposed: "No active settlement proposal exists for this milestone.",
  CannotAcceptOwnProposal:
    "The other party must accept your settlement proposal.",
  OwnableUnauthorizedAccount:
    "Only the contract owner can update admin settings.",
};

export function decodeContractError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertErr = err.walk(
      (e) => e instanceof ContractFunctionRevertedError
    );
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
              args: ((decoded.args ?? {}) as unknown) as Record<
                string,
                unknown
              >,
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
          const argsObj = ((decoded.args ?? {}) as unknown) as Record<
            string,
            unknown
          >;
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

export async function getContractFees(): Promise<ContractFeesView> {
  const address = requireContractAddress();
  const [platformFeeBps, arbitratorFeeBps, maxRevisions, treasury] =
    await Promise.all([
      publicClient.readContract({
        address,
        abi: ESCROW_ABI,
        functionName: "platformFeeBps",
      }),
      publicClient.readContract({
        address,
        abi: ESCROW_ABI,
        functionName: "arbitratorFeeBps",
      }),
      publicClient.readContract({
        address,
        abi: ESCROW_ABI,
        functionName: "maxRevisions",
      }),
      publicClient.readContract({
        address,
        abi: ESCROW_ABI,
        functionName: "treasury",
      }),
    ]);
  return {
    platformFeeBps: Number(platformFeeBps),
    arbitratorFeeBps: Number(arbitratorFeeBps),
    maxRevisions: Number(maxRevisions),
    treasury: treasury as Address,
  };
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

export async function verifyRootOnChain(
  recId: Hex,
  root: Hex
): Promise<boolean> {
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
    acceptedAt: Number(raw.acceptedAt ?? 0),
    fundedAt: Number(raw.fundedAt ?? 0),
    mutualCancelProposer:
      (raw.mutualCancelProposer as Address) ??
      "0x0000000000000000000000000000000000000000",
  };
}

export async function getEscrowTerms(id: bigint): Promise<EscrowTermsView> {
  const address = requireContractAddress();
  const raw = (await publicClient.readContract({
    address,
    abi: ESCROW_ABI,
    functionName: "getEscrowTerms",
    args: [id],
  })) as any;
  return {
    acceptWindow: Number(raw.acceptWindow),
    fundingWindow: Number(raw.fundingWindow),
    reviewWindow: Number(raw.reviewWindow),
    revisionWindow: Number(raw.revisionWindow),
    evidenceWindow: Number(raw.evidenceWindow ?? 0),
    votingWindow: Number(raw.votingWindow ?? 0),
    gracePeriod: Number(raw.graceWindow ?? raw.gracePeriod ?? 0),
    maxRevisions: Number(raw.maxRevisions ?? 2),
    arbitratorFeeBps: Number(raw.arbitratorFeeBps),
    platformFeeBps: Number(raw.platformFeeBps),
    treasury: raw.treasury as Address,
  };
}

export async function getEscrowFull(id: bigint): Promise<EscrowBundle> {
  const address = requireContractAddress();
  const [escrow, terms, contractBalance] = await Promise.all([
    getEscrowSummary(id),
    getEscrowTerms(id),
    publicClient.getBalance({ address }),
  ]);

  const [milestonesRaw, disputesRaw, settlementsRaw] = await Promise.all([
    Promise.all(
      [0, 1, 2].map((i) =>
        publicClient.readContract({
          address,
          abi: ESCROW_ABI,
          functionName: "getMilestone",
          args: [id, i],
        })
      )
    ),
    Promise.all(
      [0, 1, 2].map((i) =>
        publicClient.readContract({
          address,
          abi: ESCROW_ABI,
          functionName: "getDispute",
          args: [id, i],
        })
      )
    ),
    Promise.all(
      [0, 1, 2].map((i) =>
        publicClient.readContract({
          address,
          abi: ESCROW_ABI,
          functionName: "getSettlementProposal",
          args: [id, i],
        })
      )
    ),
  ]);

  const allLogs = await fetchDecodedContractLogs(address, id);
  const byName = (name: string) => allLogs.filter((l) => l.eventName === name);
  const evLogs = byName("EvidenceSubmitted");
  const briefLogs = byName("AIBriefAttached");
  const anchorLogs = byName("RecordAnchored");
  const createdLogs = byName("EscrowCreated");
  const acceptedLogs = byName("EscrowAccepted");
  const lockedLogs = byName("FundsLocked");
  const expiredLogs = byName("EscrowExpired");
  const cancelledLogs = byName("EscrowCancelled");
  const mutualReqLogs = byName("MutualCancelRequested");
  const mutualExecLogs = byName("MutualCancelExecuted");
  const resignedLogs = byName("FreelancerResigned");
  const extendedLogs = byName("DeadlineExtended");
  const submittedLogs = byName("MilestoneSubmitted");
  const revLogs = byName("RevisionRequested");
  const releasedLogs = byName("MilestoneReleased");
  const missedLogs = byName("MissedDeadlineRefunded");
  const settlePropLogs = byName("SettlementProposed");
  const settleExecLogs = byName("SettlementExecuted");
  const disputedLogs = byName("DisputeOpened");
  const voteLogs = byName("VoteCast");
  const resolvedLogs = byName("DisputeResolved");
  const feeLogs = byName("FeesCharged");

  const revCounts = milestonesRaw.map((m: any) => Number(m.revisionCount ?? 0));

  const [
    specAnchor,
    del0,
    del1,
    del2,
    rev0,
    rev1,
    rev2,
    ec0,
    ec1,
    ec2,
    ef0,
    ef1,
    ef2,
    b0,
    b1,
    b2,
    l0,
    l1,
    l2,
  ] = await Promise.all([
    getAnchorOnChain(recordId(id, RecordKind.Spec, 0)),
    ...[0, 1, 2].map((i) => {
      const mStatus = Number((milestonesRaw[i] as any).status ?? 0);
      const delivRev =
        mStatus === 2 && revCounts[i] > 0 ? revCounts[i] - 1 : revCounts[i];
      return getAnchorOnChain(
        recordId(id, RecordKind.Delivery, deliveryRecordIndex(i, delivRev))
      );
    }),
    ...[0, 1, 2].map((i) =>
      revCounts[i] > 0
        ? getAnchorOnChain(
            recordId(
              id,
              RecordKind.RevisionRequest,
              deliveryRecordIndex(i, revCounts[i])
            )
          )
        : Promise.resolve({
            root: `0x${"00".repeat(32)}` as Hex,
            anchoredBy:
              "0x0000000000000000000000000000000000000000" as Address,
            timestamp: 0,
          })
    ),
    ...[0, 1, 2].map((i) =>
      getAnchorOnChain(recordId(id, RecordKind.EvidenceClient, i))
    ),
    ...[0, 1, 2].map((i) =>
      getAnchorOnChain(recordId(id, RecordKind.EvidenceFreelancer, i))
    ),
    ...[0, 1, 2].map((i) =>
      getAnchorOnChain(recordId(id, RecordKind.AIBrief, i))
    ),
    ...[0, 1, 2].map((i) =>
      getAnchorOnChain(recordId(id, RecordKind.AIActionLog, i))
    ),
  ]);

  const milestones: MilestoneView[] = milestonesRaw.map((m: any, i: number) => {
    const subs = submittedLogs.filter((l) => Number(l.args.index) === i);
    const revs = revLogs.filter((l) => Number(l.args.index) === i);
    const lastRev = revs.length > 0 ? revs[revs.length - 1] : null;
    const payoutLog =
      releasedLogs.find((l) => Number(l.args.index) === i) ??
      settleExecLogs.find((l) => Number(l.args.index) === i) ??
      resolvedLogs.find((l) => Number(l.args.index) === i);

    const history: RevisionHistoryItem[] = subs.map((s, idx) => {
      const revNum = Number(s.args.revisionNumber ?? idx);
      const matchingReq = revs.find(
        (r) => Number(r.args.revisionNumber) === revNum
      );
      return {
        revisionNumber: revNum,
        cid: String(s.args.deliverableCid ?? ""),
        reasonCid: matchingReq ? String(matchingReq.args.reasonCid ?? "") : null,
        txHash: s.transactionHash,
      };
    });

    return {
      index: i,
      amount: BigInt(m.amount),
      deadline: Number(m.deadline),
      submittedAt: Number(m.submittedAt),
      status: Number(m.status),
      deliverableCid: m.deliverableCid,
      revisionCount: Number(m.revisionCount ?? 0),
      revisionDeadline: Number(m.revisionDeadline ?? 0),
      revisionReasonCid: lastRev ? String(lastRev.args.reasonCid ?? "") : null,
      revisionHistory: history,
      payoutTxHash: payoutLog ? payoutLog.transactionHash : null,
    };
  });

  const settlements: SettlementProposalView[] = settlementsRaw.map(
    (s: any) => ({
      proposer: s.proposer as Address,
      freelancerBps: Number(s.freelancerShareBps ?? s.freelancerBps ?? 0),
      active: Boolean(s.active),
    })
  );

  const disputes: DisputeView[] = disputesRaw.map((d: any, i: number) => {
    const evForM = evLogs.filter((l) => Number(l.args.index) === i);
    const clientLog = evForM.find(
      (l) =>
        String(l.args.party).toLowerCase() === escrow.client.toLowerCase()
    );
    const flLog = evForM.find(
      (l) =>
        String(l.args.party).toLowerCase() === escrow.freelancer.toLowerCase()
    );
    const briefLog = briefLogs.find((l) => Number(l.args.index) === i);
    const expectedActionRecId = recordId(
      id,
      RecordKind.AIActionLog,
      i
    ).toLowerCase();
    const actionLog = anchorLogs.find(
      (l) => String(l.args.recordId ?? "").toLowerCase() === expectedActionRecId
    );
    const resLog = resolvedLogs.find((l) => Number(l.args.index) === i);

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
      briefTxHash: briefLog ? briefLog.transactionHash : null,
      actionLogTxHash: actionLog ? actionLog.transactionHash : null,
      resolvedTxHash: resLog ? resLog.transactionHash : null,
    };
  });

  const proofs: ProofItem[] = [
    ...createdLogs.map((l) => ({
      kind: "EscrowCreated",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Escrow created & spec fingerprinted",
    })),
    ...acceptedLogs.map((l) => ({
      kind: "EscrowAccepted",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Freelancer accepted terms & arbitrators",
    })),
    ...lockedLogs.map((l) => ({
      kind: "FundsLocked",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Client locked escrow AVAX",
    })),
    ...expiredLogs.map((l) => ({
      kind: "EscrowExpired",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Escrow expired after timeout",
    })),
    ...cancelledLogs.map((l) => ({
      kind: "EscrowCancelled",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Escrow cancelled before funding",
    })),
    ...mutualReqLogs.map((l) => ({
      kind: "MutualCancelRequested",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Mutual cancellation proposed",
    })),
    ...mutualExecLogs.map((l) => ({
      kind: "MutualCancelExecuted",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Mutual cancellation finalized & remaining AVAX refunded",
    })),
    ...resignedLogs.map((l) => ({
      kind: "FreelancerResigned",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Freelancer resigned; pending milestones refunded",
    })),
    ...extendedLogs.map((l) => ({
      kind: "DeadlineExtended",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Milestone ${Number(l.args.index) + 1} deadline extended`,
    })),
    ...submittedLogs.map((l) => {
      const rev = Number(l.args.revisionNumber ?? 0);
      return {
        kind: "MilestoneSubmitted",
        txHash: l.transactionHash,
        blockNumber: l.blockNumber,
        detail:
          rev > 0
            ? `Milestone ${Number(l.args.index) + 1} resubmitted (fix #${rev})`
            : `Milestone ${Number(l.args.index) + 1} submitted`,
      };
    }),
    ...revLogs.map((l) => ({
      kind: "RevisionRequested",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Fix #${Number(l.args.revisionNumber)} requested for Milestone ${Number(l.args.index) + 1}`,
    })),
    ...releasedLogs.map((l) => ({
      kind: "MilestoneReleased",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Milestone ${Number(l.args.index) + 1} paid`,
    })),
    ...missedLogs.map((l) => ({
      kind: "MissedDeadlineRefunded",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: "Missed-deadline refund executed",
    })),
    ...settlePropLogs.map((l) => ({
      kind: "SettlementProposed",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Settlement proposed (${(Number(l.args.freelancerShareBps ?? l.args.freelancerBps ?? 0) / 100).toFixed(0)}% freelancer) on M${Number(l.args.index) + 1}`,
    })),
    ...settleExecLogs.map((l) => ({
      kind: "SettlementExecuted",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Settlement accepted (${(Number(l.args.freelancerShareBps ?? l.args.freelancerBps ?? 0) / 100).toFixed(0)}% freelancer) on M${Number(l.args.index) + 1}`,
    })),
    ...disputedLogs.map((l) => ({
      kind: "DisputeOpened",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Milestone ${Number(l.args.index) + 1} disputed`,
    })),
    ...evLogs.map((l) => ({
      kind: "EvidenceSubmitted",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Evidence fingerprinted (M${Number(l.args.index) + 1})`,
    })),
    ...briefLogs.map((l) => ({
      kind: "AIBriefAttached",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `AI summary attached (M${Number(l.args.index) + 1})`,
    })),
    ...voteLogs.map((l) => ({
      kind: "VoteCast",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Arbitrator vote cast (M${Number(l.args.index) + 1}, R${Number(l.args.round)})`,
    })),
    ...resolvedLogs.map((l) => ({
      kind: "DisputeResolved",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Dispute ruled & settled (M${Number(l.args.index) + 1})`,
    })),
    ...feeLogs.map((l) => ({
      kind: "FeesCharged",
      txHash: l.transactionHash,
      blockNumber: l.blockNumber,
      detail: `Protocol fees recorded (M${Number(l.args.milestone ?? l.args.index ?? 0) + 1})`,
    })),
  ].sort((a, b) => Number(a.blockNumber - b.blockNumber));

  return {
    escrow,
    terms,
    milestones,
    settlements,
    disputes,
    anchors: {
      spec: specAnchor,
      deliveries: [del0, del1, del2],
      revisionRequests: [rev0, rev1, rev2],
      evidenceClient: [ec0, ec1, ec2],
      evidenceFreelancer: [ef0, ef1, ef2],
      aiBriefs: [b0, b1, b2],
      aiActionLogs: [l0, l1, l2],
    },
    windows: {
      acceptWindow: terms.acceptWindow,
      fundingWindow: terms.fundingWindow,
      reviewWindow: terms.reviewWindow,
      revisionWindow: terms.revisionWindow,
      evidenceWindow: terms.evidenceWindow,
      votingWindow: terms.votingWindow,
      gracePeriod: terms.gracePeriod,
    },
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
    contractsAbandoned: Number(s.contractsAbandoned ?? 0),
    missedDeadlines: Number(s.missedDeadlines ?? 0),
    revisionsRequested: Number(s.revisionsRequested ?? 0),
    settlements: Number(s.settlements ?? 0),
  };
}

export async function getArbitratorEscrows(
  arbitrator: Address
): Promise<EscrowBundle[]> {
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
