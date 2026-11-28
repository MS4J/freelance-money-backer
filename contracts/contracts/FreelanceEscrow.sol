// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title Freelance Money Backer
/// @notice Milestone-based freelance escrow in native AVAX with write-once evidence anchoring,
///         revisions, mutual cancellation, settlement proposals, exact-wei platform/arbitrator fees,
///         permissionless timeout exits, and 2-of-3 human arbitration.
///         An AI agent may attach advisory briefs and anchor its own action logs, but it can never
///         move funds or influence payouts.
/// @dev Testnet contract (Avalanche Fuji). Exactly 3 milestones and 3 arbitrators per escrow, so
///      every loop is bounded. All AVAX movement goes through `_pay`, which falls back to a
///      pull-payment credit so a hostile receiver cannot block settlement.
///      Arbitration fee is paid from the disputed milestone in proportion to who receives it
///      (Release: from freelancer; Refund: from client; Split: half each) and split equally among
///      arbitrators who voted in the final round.
contract FreelanceEscrow is ReentrancyGuard, Ownable {
    // ------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------

    uint8 public constant MILESTONE_COUNT = 3;
    uint8 public constant ARBITRATOR_COUNT = 3;
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant MAX_ARBITRATOR_FEE_BPS = 500;
    uint16 public constant MAX_PLATFORM_FEE_BPS = 200;
    uint8 public constant MAX_REVISIONS_CAP = 2;

    // ------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------

    enum EscrowStatus { None, Created, Accepted, Funded, Completed, Cancelled }
    enum MilestoneStatus { Pending, Submitted, RevisionRequested, Approved, Disputed, Resolved, Refunded }
    /// @dev Release = 100% freelancer, Refund = 100% client, Split = 50/50.
    enum Outcome { None, Release, Refund, Split }
    /// @dev AI advisory only. Never read by payout logic.
    enum Recommendation { None, Approve, Partial, Refund }
    enum RecordKind {
        Spec,
        Delivery,
        EvidenceClient,
        EvidenceFreelancer,
        AIBrief,
        AIActionLog,
        RevisionRequest,
        Settlement
    }
    enum ReleaseReason { ClientApproved, ReviewTimeout }

    struct EscrowTerms {
        uint64 acceptWindow;
        uint64 fundingWindow;
        uint64 reviewWindow;
        uint64 revisionWindow;
        uint64 evidenceWindow;
        uint64 votingWindow;
        uint64 graceWindow;
        uint8 maxRevisions;
        uint16 arbitratorFeeBps;
        uint16 platformFeeBps;
        address treasury;
    }

    struct Escrow {
        address client;
        address freelancer;
        address[3] arbitrators;
        EscrowStatus status;
        uint256 totalAmount;
        uint256 paidToFreelancer;
        string specCid;
        uint64 createdAt;
        uint64 acceptedAt;
        uint64 fundedAt;
        address mutualCancelProposer;
    }

    struct Milestone {
        uint256 amount;
        uint64 deadline;
        uint64 submittedAt;
        MilestoneStatus status;
        string deliverableCid;
        uint8 revisionCount;
        uint64 revisionDeadline;
    }

    struct SettlementProposal {
        address proposer;
        uint16 freelancerShareBps;
        bool active;
    }

    struct Dispute {
        address opener;
        uint8 round;
        uint64 votingOpensAt;
        uint64 votingDeadline;
        uint64 evidenceDeadline;
        bool evidenceClientSubmitted;
        bool evidenceFreelancerSubmitted;
        bool aiBriefAttached;
        Recommendation recommendation;
        Outcome[3] votes;
        bool outcomeExecuted;
        Outcome finalOutcome;
    }

    struct Anchor {
        bytes32 root;
        address anchoredBy;
        uint64 timestamp;
    }

    struct Stats {
        uint32 completedContracts;
        uint32 milestonesPaid;
        uint32 disputesOpened;
        uint32 disputesWon;
        uint32 disputesLost;
        uint32 contractsAbandoned;
        uint32 missedDeadlines;
        uint32 revisionsRequested;
        uint32 settlements;
        uint256 totalEarned;
    }

    // ------------------------------------------------------------------
    // Storage (defaults snapshotted into each new escrow at creation)
    // ------------------------------------------------------------------

    uint64 public acceptWindow;
    uint64 public fundingWindow;
    uint64 public reviewWindow;
    uint64 public revisionWindow;
    uint64 public evidenceWindow;
    uint64 public votingWindow;
    uint64 public graceWindow;
    uint8 public maxRevisions;

    uint16 public arbitratorFeeBps;
    uint16 public platformFeeBps;
    address public treasury;

    address public aiAgent;
    uint256 public escrowCount;
    mapping(address => uint256) public pendingWithdrawals;

    mapping(uint256 => Escrow) private _escrows;
    mapping(uint256 => EscrowTerms) private _terms;
    mapping(uint256 => mapping(uint8 => Milestone)) private _milestones;
    mapping(uint256 => mapping(uint8 => Dispute)) private _disputes;
    mapping(uint256 => mapping(uint8 => SettlementProposal)) private _settlements;
    mapping(bytes32 => Anchor) private _anchors;
    mapping(address => uint256[]) private _userEscrows;
    mapping(address => Stats) private _stats;

    // ------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed client,
        address indexed freelancer,
        address[3] arbitrators,
        uint256 totalAmount,
        string specCid
    );
    event EscrowAccepted(uint256 indexed escrowId, address indexed freelancer);
    event FundsLocked(uint256 indexed escrowId, uint256 amount);
    event EscrowCancelled(uint256 indexed escrowId);
    event EscrowExpired(uint256 indexed escrowId, EscrowStatus previousStatus);
    event MutualCancelRequested(uint256 indexed escrowId, address indexed proposer);
    event MutualCancelExecuted(uint256 indexed escrowId, uint256 refundedAmount);
    event FreelancerResigned(uint256 indexed escrowId, address indexed freelancer, uint256 refundedAmount);
    event DeadlineExtended(uint256 indexed escrowId, uint8 indexed index, uint64 newDeadline);
    event MilestoneSubmitted(
        uint256 indexed escrowId,
        uint8 indexed index,
        uint8 revisionNumber,
        string deliverableCid,
        bytes32 deliverableRoot
    );
    event RevisionRequested(
        uint256 indexed escrowId,
        uint8 indexed index,
        uint8 revisionNumber,
        uint64 revisionDeadline,
        string reasonCid,
        bytes32 reasonRoot
    );
    event RootAnchored(bytes32 indexed id, bytes32 root, address indexed anchoredBy, uint64 timestamp);
    event MilestoneReleased(
        uint256 indexed escrowId, uint8 indexed index, address indexed to, uint256 amount, ReleaseReason reason
    );
    event DisputeOpened(uint256 indexed escrowId, uint8 indexed index, address indexed opener, uint64 evidenceDeadline);
    event EvidenceSubmitted(
        uint256 indexed escrowId, uint8 indexed index, address indexed party, string evidenceCid, bytes32 evidenceRoot
    );
    event AIBriefAttached(
        uint256 indexed escrowId, uint8 indexed index, bytes32 briefRoot, string briefCid, Recommendation recommendation
    );
    event VoteCast(uint256 indexed escrowId, uint8 indexed index, address indexed arbitrator, uint8 round, Outcome outcome);
    event ReVoteRequired(uint256 indexed escrowId, uint8 indexed index, uint64 newVotingDeadline);
    event DisputeResolved(
        uint256 indexed escrowId,
        uint8 indexed index,
        Outcome outcome,
        uint256 freelancerAmount,
        uint256 clientAmount,
        bool byFallback
    );
    event SettlementProposed(uint256 indexed escrowId, uint8 indexed index, address indexed proposer, uint16 freelancerShareBps);
    event SettlementExecuted(
        uint256 indexed escrowId,
        uint8 indexed index,
        uint16 freelancerShareBps,
        uint256 freelancerNet,
        uint256 clientAmount,
        uint256 platformFee
    );
    event FeesCharged(
        uint256 indexed escrowId,
        uint8 indexed milestone,
        uint256 arbitratorFeeTotal,
        uint256 platformFee,
        uint8 voters
    );
    event MissedDeadlineRefund(uint256 indexed escrowId, address indexed client, uint256 amount);
    event EscrowCompleted(uint256 indexed escrowId);
    event Withdrawn(address indexed account, uint256 amount);
    event AIAgentUpdated(address indexed previousAgent, address indexed newAgent);
    event FeesUpdated(uint16 arbitratorFeeBps, uint16 platformFeeBps);
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);
    event PaymentDeferred(address indexed to, uint256 amount);

    // ------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------

    error ZeroAddress();
    error InvalidWindow();
    error InvalidFee();
    error InvalidMaxRevisions();
    error InvalidShareBps();
    error NotAIAgent();
    error NotClient();
    error NotFreelancer();
    error NotParty();
    error NotArbitrator();
    error InvalidParties();
    error InvalidArbitrators();
    error InvalidAmount();
    error InvalidDeadlines();
    error ZeroRoot();
    error AlreadyAnchored(bytes32 id);
    error EscrowNotFound(uint256 escrowId);
    error InvalidEscrowStatus(EscrowStatus current);
    error InvalidMilestoneIndex(uint8 index);
    error InvalidMilestoneStatus(MilestoneStatus current);
    error PreviousMilestoneNotFinal();
    error WrongDepositAmount(uint256 expected, uint256 received);
    error WindowNotExpired();
    error ReviewWindowActive();
    error ReviewWindowExpired();
    error RevisionsExhausted();
    error DeadlineNotPassed();
    error MilestoneInProgress();
    error NothingToRefund();
    error NoMutualCancelPending();
    error CannotConfirmOwnProposal();
    error NoSettlementProposal();
    error SettlementShareMismatch();
    error EvidenceWindowClosed();
    error EvidenceAlreadySubmitted();
    error BriefAlreadyAttached();
    error InvalidRecommendation();
    error InvalidOutcome();
    error VotingNotOpen();
    error AlreadyVoted();
    error DisputeAlreadyResolved();
    error VotingStillOpen();
    error NothingToWithdraw();
    error WithdrawFailed();

    // ------------------------------------------------------------------
    // Modifiers
    // ------------------------------------------------------------------

    modifier onlyAIAgent() {
        if (msg.sender != aiAgent) revert NotAIAgent();
        _;
    }

    // ------------------------------------------------------------------
    // Constructor / admin (future escrows only; no pause; no fund access)
    // ------------------------------------------------------------------

    /// @param aiAgent_ Authorized advisory AI agent address.
    /// @param treasury_ Treasury receiving platform fees.
    /// @param windows_ [accept, funding, review, revision, evidence, voting, grace] in seconds.
    /// @param maxRevisions_ Max client revision requests per milestone (<= 2).
    /// @param arbitratorFeeBps_ Dispute arbitration fee in bps (<= 500, default 200).
    /// @param platformFeeBps_ Platform release fee in bps (<= 200, default 50).
    constructor(
        address aiAgent_,
        address treasury_,
        uint64[7] memory windows_,
        uint8 maxRevisions_,
        uint16 arbitratorFeeBps_,
        uint16 platformFeeBps_
    ) Ownable(msg.sender) {
        if (aiAgent_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        for (uint256 k = 0; k < 7; k++) {
            if (windows_[k] == 0) revert InvalidWindow();
        }
        if (maxRevisions_ > MAX_REVISIONS_CAP) revert InvalidMaxRevisions();
        if (arbitratorFeeBps_ > MAX_ARBITRATOR_FEE_BPS || platformFeeBps_ > MAX_PLATFORM_FEE_BPS) {
            revert InvalidFee();
        }

        aiAgent = aiAgent_;
        treasury = treasury_;
        acceptWindow = windows_[0];
        fundingWindow = windows_[1];
        reviewWindow = windows_[2];
        revisionWindow = windows_[3];
        evidenceWindow = windows_[4];
        votingWindow = windows_[5];
        graceWindow = windows_[6];
        maxRevisions = maxRevisions_;
        arbitratorFeeBps = arbitratorFeeBps_;
        platformFeeBps = platformFeeBps_;
    }

    /// @notice Backward-compatible alias for graceWindow.
    function gracePeriod() external view returns (uint64) {
        return graceWindow;
    }

    function setAIAgent(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert ZeroAddress();
        emit AIAgentUpdated(aiAgent, newAgent);
        aiAgent = newAgent;
    }

    /// @notice Update fee rates for FUTURE escrows only. Existing escrows keep their snapshot.
    function setFees(uint16 newArbitratorFeeBps, uint16 newPlatformFeeBps) external onlyOwner {
        if (newArbitratorFeeBps > MAX_ARBITRATOR_FEE_BPS || newPlatformFeeBps > MAX_PLATFORM_FEE_BPS) {
            revert InvalidFee();
        }
        arbitratorFeeBps = newArbitratorFeeBps;
        platformFeeBps = newPlatformFeeBps;
        emit FeesUpdated(newArbitratorFeeBps, newPlatformFeeBps);
    }

    /// @notice Update treasury for FUTURE escrows only. Existing escrows keep their snapshot.
    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    // ------------------------------------------------------------------
    // Anchoring
    // ------------------------------------------------------------------

    function recordId(uint256 escrowId, RecordKind kind, uint8 index) public pure returns (bytes32) {
        return keccak256(abi.encode(escrowId, kind, index));
    }

    /// @notice Delivery record index for milestone `milestoneIndex` (0..2) and `revisionNumber` (0..2).
    function deliveryRecordIndex(uint8 milestoneIndex, uint8 revisionNumber) public pure returns (uint8) {
        if (milestoneIndex >= MILESTONE_COUNT) revert InvalidMilestoneIndex(milestoneIndex);
        if (revisionNumber > MAX_REVISIONS_CAP) revert RevisionsExhausted();
        return milestoneIndex * 3 + revisionNumber;
    }

    function anchorRoot(uint256 escrowId, uint8 index, bytes32 root) external onlyAIAgent returns (bytes32 id) {
        _escrow(escrowId);
        id = recordId(escrowId, RecordKind.AIActionLog, index);
        _anchor(id, root);
    }

    function verifyRoot(bytes32 id, bytes32 root) external view returns (bool) {
        Anchor storage a = _anchors[id];
        return a.anchoredBy != address(0) && a.root == root;
    }

    function getAnchor(bytes32 id) external view returns (bytes32 root, address anchoredBy, uint64 timestamp) {
        Anchor storage a = _anchors[id];
        return (a.root, a.anchoredBy, a.timestamp);
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    function createContract(
        address freelancer,
        address[3] calldata arbitrators,
        bytes32 specRoot,
        string calldata specCid,
        uint256[3] calldata amounts,
        uint64[3] calldata deadlines
    ) external returns (uint256 id) {
        _validateParties(msg.sender, freelancer, arbitrators);
        uint256 total = _validateSchedule(amounts, deadlines);
        if (specRoot == bytes32(0)) revert ZeroRoot();

        id = ++escrowCount;
        Escrow storage e = _escrows[id];
        e.client = msg.sender;
        e.freelancer = freelancer;
        e.arbitrators = arbitrators;
        e.status = EscrowStatus.Created;
        e.totalAmount = total;
        e.specCid = specCid;
        e.createdAt = uint64(block.timestamp);

        _terms[id] = EscrowTerms({
            acceptWindow: acceptWindow,
            fundingWindow: fundingWindow,
            reviewWindow: reviewWindow,
            revisionWindow: revisionWindow,
            evidenceWindow: evidenceWindow,
            votingWindow: votingWindow,
            graceWindow: graceWindow,
            maxRevisions: maxRevisions,
            arbitratorFeeBps: arbitratorFeeBps,
            platformFeeBps: platformFeeBps,
            treasury: treasury
        });

        for (uint8 i = 0; i < MILESTONE_COUNT; i++) {
            Milestone storage m = _milestones[id][i];
            m.amount = amounts[i];
            m.deadline = deadlines[i];
        }

        _userEscrows[msg.sender].push(id);
        _userEscrows[freelancer].push(id);

        _anchor(recordId(id, RecordKind.Spec, 0), specRoot);
        emit EscrowCreated(id, msg.sender, freelancer, arbitrators, total, specCid);
    }

    function acceptContract(uint256 id) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.freelancer) revert NotFreelancer();
        if (e.status != EscrowStatus.Created) revert InvalidEscrowStatus(e.status);
        e.status = EscrowStatus.Accepted;
        e.acceptedAt = uint64(block.timestamp);
        emit EscrowAccepted(id, msg.sender);
    }

    function depositFunds(uint256 id) external payable nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Accepted) revert InvalidEscrowStatus(e.status);
        if (msg.value != e.totalAmount) revert WrongDepositAmount(e.totalAmount, msg.value);
        e.status = EscrowStatus.Funded;
        e.fundedAt = uint64(block.timestamp);
        emit FundsLocked(id, msg.value);
    }

    /// @notice Case 1 & 2: Client may cancel while Created; either party may cancel while Accepted.
    function cancelContract(uint256 id) external {
        Escrow storage e = _escrow(id);
        if (e.status == EscrowStatus.Created) {
            if (msg.sender != e.client) revert NotClient();
        } else if (e.status == EscrowStatus.Accepted) {
            if (msg.sender != e.client && msg.sender != e.freelancer) revert NotParty();
        } else {
            revert InvalidEscrowStatus(e.status);
        }
        e.status = EscrowStatus.Cancelled;
        emit EscrowCancelled(id);
    }

    /// @notice Case 1 & 2: Anyone may expire an unaccepted or unfunded escrow after its window.
    function expireContract(uint256 id) external {
        Escrow storage e = _escrow(id);
        EscrowTerms storage t = _terms[id];
        EscrowStatus prev = e.status;
        if (prev == EscrowStatus.Created) {
            if (block.timestamp <= uint256(e.createdAt) + t.acceptWindow) revert WindowNotExpired();
        } else if (prev == EscrowStatus.Accepted) {
            if (block.timestamp <= uint256(e.acceptedAt) + t.fundingWindow) revert WindowNotExpired();
        } else {
            revert InvalidEscrowStatus(prev);
        }
        e.status = EscrowStatus.Cancelled;
        emit EscrowExpired(id, prev);
        emit EscrowCancelled(id);
    }

    /// @notice Case 3: Either party proposes mutual cancellation between milestones.
    function requestMutualCancel(uint256 id) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client && msg.sender != e.freelancer) revert NotParty();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        _requireNoActiveMilestone(id);
        e.mutualCancelProposer = msg.sender;
        emit MutualCancelRequested(id, msg.sender);
    }

    /// @notice Case 3: Counterparty confirms mutual cancellation; refunds unreleased funds (no fee).
    function confirmMutualCancel(uint256 id) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client && msg.sender != e.freelancer) revert NotParty();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        if (e.mutualCancelProposer == address(0)) revert NoMutualCancelPending();
        if (msg.sender == e.mutualCancelProposer) revert CannotConfirmOwnProposal();
        _requireNoActiveMilestone(id);

        uint256 refund = _refundRemainingPending(id);
        e.mutualCancelProposer = address(0);
        e.status = EscrowStatus.Cancelled;
        emit MutualCancelExecuted(id, refund);
        emit EscrowCancelled(id);
        _pay(e.client, refund);
    }

    /// @notice Case 4: Freelancer resigns between milestones; refunds unreleased funds, logs abandonment.
    function resign(uint256 id) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.freelancer) revert NotFreelancer();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        _requireNoActiveMilestone(id);

        uint256 refund = _refundRemainingPending(id);
        e.mutualCancelProposer = address(0);
        e.status = EscrowStatus.Cancelled;
        _stats[e.freelancer].contractsAbandoned++;
        emit FreelancerResigned(id, e.freelancer, refund);
        emit EscrowCancelled(id);
        _pay(e.client, refund);
    }

    /// @notice Case 5: Client extends a Pending milestone's deadline to a later timestamp.
    function extendDeadline(uint256 id, uint8 i, uint64 newDeadline) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Pending) revert InvalidMilestoneStatus(m.status);
        if (newDeadline <= m.deadline || newDeadline <= block.timestamp) revert InvalidDeadlines();
        m.deadline = newDeadline;
        emit DeadlineExtended(id, i, newDeadline);
    }

    /// @notice Submit or resubmit milestone `i`. Anchors under `deliveryRecordIndex(i, revisionCount)`.
    function submitMilestone(uint256 id, uint8 i, string calldata deliverableCid, bytes32 deliverableRoot) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.freelancer) revert NotFreelancer();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Pending && m.status != MilestoneStatus.RevisionRequested) {
            revert InvalidMilestoneStatus(m.status);
        }
        for (uint8 j = 0; j < i; j++) {
            MilestoneStatus s = _milestones[id][j].status;
            if (s != MilestoneStatus.Approved && s != MilestoneStatus.Resolved) revert PreviousMilestoneNotFinal();
        }
        if (deliverableRoot == bytes32(0)) revert ZeroRoot();

        e.mutualCancelProposer = address(0);
        m.status = MilestoneStatus.Submitted;
        m.submittedAt = uint64(block.timestamp);
        m.deliverableCid = deliverableCid;

        uint8 recIdx = deliveryRecordIndex(i, m.revisionCount);
        _anchor(recordId(id, RecordKind.Delivery, recIdx), deliverableRoot);
        emit MilestoneSubmitted(id, i, m.revisionCount, deliverableCid, deliverableRoot);
    }

    /// @notice Case 7: Client requests fixes within reviewWindow up to maxRevisions.
    function requestRevision(uint256 id, uint8 i, string calldata reasonCid, bytes32 reasonRoot) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Submitted) revert InvalidMilestoneStatus(m.status);
        EscrowTerms storage t = _terms[id];
        if (block.timestamp > uint256(m.submittedAt) + t.reviewWindow) revert ReviewWindowExpired();
        if (m.revisionCount >= t.maxRevisions) revert RevisionsExhausted();
        if (reasonRoot == bytes32(0)) revert ZeroRoot();

        m.revisionCount++;
        m.status = MilestoneStatus.RevisionRequested;
        m.revisionDeadline = uint64(block.timestamp) + t.revisionWindow;
        _stats[e.client].revisionsRequested++;

        uint8 recIdx = deliveryRecordIndex(i, m.revisionCount);
        _anchor(recordId(id, RecordKind.RevisionRequest, recIdx), reasonRoot);
        emit RevisionRequested(id, i, m.revisionCount, m.revisionDeadline, reasonCid, reasonRoot);
    }

    /// @notice Client approves a submitted milestone; pays freelancer minus platform fee.
    function approveMilestone(uint256 id, uint8 i) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        _release(id, i, ReleaseReason.ClientApproved);
    }

    /// @notice Case 6: Anyone may release a submitted milestone after reviewWindow has elapsed.
    function releaseAfterReviewTimeout(uint256 id, uint8 i) external nonReentrant {
        _escrow(id);
        _release(id, i, ReleaseReason.ReviewTimeout);
    }

    /// @notice Case 5: Client reclaims unreleased Pending/RevisionRequested funds after missed deadline.
    function claimMissedDeadline(uint256 id) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        EscrowTerms storage t = _terms[id];

        bool found;
        uint8 next;
        for (uint8 i = 0; i < MILESTONE_COUNT; i++) {
            MilestoneStatus s = _milestones[id][i].status;
            if (s == MilestoneStatus.Submitted || s == MilestoneStatus.Disputed) revert MilestoneInProgress();
            if (!found && (s == MilestoneStatus.Pending || s == MilestoneStatus.RevisionRequested)) {
                found = true;
                next = i;
            }
        }
        if (!found) revert NothingToRefund();

        Milestone storage target = _milestones[id][next];
        if (target.status == MilestoneStatus.RevisionRequested) {
            if (block.timestamp <= uint256(target.revisionDeadline)) revert DeadlineNotPassed();
        } else {
            if (block.timestamp <= uint256(target.deadline) + t.graceWindow) revert DeadlineNotPassed();
        }

        uint256 refund;
        for (uint8 i = next; i < MILESTONE_COUNT; i++) {
            Milestone storage m = _milestones[id][i];
            if (m.status == MilestoneStatus.Pending || m.status == MilestoneStatus.RevisionRequested) {
                refund += m.amount;
                m.status = MilestoneStatus.Refunded;
            }
        }

        e.mutualCancelProposer = address(0);
        _stats[e.freelancer].missedDeadlines++;
        emit MissedDeadlineRefund(id, e.client, refund);
        if (e.paidToFreelancer > 0) {
            e.status = EscrowStatus.Completed;
            emit EscrowCompleted(id);
        } else {
            e.status = EscrowStatus.Cancelled;
            emit EscrowCancelled(id);
        }
        _pay(e.client, refund);
    }

    // ------------------------------------------------------------------
    // Disputes, settlement, and arbitration
    // ------------------------------------------------------------------

    /// @notice Case 8 & 9: Open dispute from Submitted (either party inside reviewWindow)
    ///         or from RevisionRequested (freelancer only).
    function openDispute(uint256 id, uint8 i, string calldata evidenceCid, bytes32 evidenceRoot) external {
        Escrow storage e = _escrow(id);
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        bool isClient = msg.sender == e.client;
        if (!isClient && msg.sender != e.freelancer) revert NotParty();
        Milestone storage m = _milestone(id, i);
        EscrowTerms storage t = _terms[id];

        if (m.status == MilestoneStatus.Submitted) {
            if (block.timestamp > uint256(m.submittedAt) + t.reviewWindow) revert ReviewWindowExpired();
        } else if (m.status == MilestoneStatus.RevisionRequested) {
            if (isClient) revert NotFreelancer();
        } else {
            revert InvalidMilestoneStatus(m.status);
        }
        if (evidenceRoot == bytes32(0)) revert ZeroRoot();

        e.mutualCancelProposer = address(0);
        m.status = MilestoneStatus.Disputed;
        Dispute storage d = _disputes[id][i];
        d.opener = msg.sender;
        d.round = 1;
        d.evidenceDeadline = uint64(block.timestamp) + t.evidenceWindow;
        d.votingOpensAt = d.evidenceDeadline;
        d.votingDeadline = d.votingOpensAt + t.votingWindow;

        RecordKind kind;
        if (isClient) {
            d.evidenceClientSubmitted = true;
            kind = RecordKind.EvidenceClient;
        } else {
            d.evidenceFreelancerSubmitted = true;
            kind = RecordKind.EvidenceFreelancer;
        }
        _stats[msg.sender].disputesOpened++;

        _anchor(recordId(id, kind, i), evidenceRoot);
        emit DisputeOpened(id, i, msg.sender, d.evidenceDeadline);
        emit EvidenceSubmitted(id, i, msg.sender, evidenceCid, evidenceRoot);
    }

    function submitEvidence(uint256 id, uint8 i, string calldata evidenceCid, bytes32 evidenceRoot) external {
        Escrow storage e = _escrow(id);
        bool isClient = msg.sender == e.client;
        if (!isClient && msg.sender != e.freelancer) revert NotParty();
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        Dispute storage d = _disputes[id][i];
        if (block.timestamp > d.evidenceDeadline) revert EvidenceWindowClosed();
        if (evidenceRoot == bytes32(0)) revert ZeroRoot();

        RecordKind kind;
        if (isClient) {
            if (d.evidenceClientSubmitted) revert EvidenceAlreadySubmitted();
            d.evidenceClientSubmitted = true;
            kind = RecordKind.EvidenceClient;
        } else {
            if (d.evidenceFreelancerSubmitted) revert EvidenceAlreadySubmitted();
            d.evidenceFreelancerSubmitted = true;
            kind = RecordKind.EvidenceFreelancer;
        }
        if (d.evidenceClientSubmitted && d.evidenceFreelancerSubmitted) {
            d.votingOpensAt = uint64(block.timestamp);
            d.votingDeadline = uint64(block.timestamp) + _terms[id].votingWindow;
        }

        _anchor(recordId(id, kind, i), evidenceRoot);
        emit EvidenceSubmitted(id, i, msg.sender, evidenceCid, evidenceRoot);
    }

    /// @notice Case 10: Propose a compromise share (in bps, 0..10000) for freelancer during a dispute.
    function proposeSettlement(uint256 id, uint8 i, uint16 freelancerShareBps) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client && msg.sender != e.freelancer) revert NotParty();
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        if (freelancerShareBps > BPS_DENOMINATOR) revert InvalidShareBps();

        SettlementProposal storage s = _settlements[id][i];
        s.proposer = msg.sender;
        s.freelancerShareBps = freelancerShareBps;
        s.active = true;
        emit SettlementProposed(id, i, msg.sender, freelancerShareBps);
    }

    /// @notice Case 10: Counterparty accepts exact live settlement. No arbitrator fee; platform fee on freelancer share.
    function acceptSettlement(uint256 id, uint8 i, uint16 freelancerShareBps) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client && msg.sender != e.freelancer) revert NotParty();
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        SettlementProposal storage s = _settlements[id][i];
        if (!s.active) revert NoSettlementProposal();
        if (msg.sender == s.proposer) revert CannotConfirmOwnProposal();
        if (s.freelancerShareBps != freelancerShareBps) revert SettlementShareMismatch();

        s.active = false;
        Dispute storage d = _disputes[id][i];
        d.outcomeExecuted = true;
        m.status = MilestoneStatus.Resolved;

        EscrowTerms storage t = _terms[id];
        uint256 amount = m.amount;
        uint256 grossFreelancer = (amount * freelancerShareBps) / BPS_DENOMINATOR;
        uint256 toClient = amount - grossFreelancer;
        uint256 platformFee = (grossFreelancer * t.platformFeeBps) / BPS_DENOMINATOR;
        uint256 netFreelancer = grossFreelancer - platformFee;

        e.paidToFreelancer += netFreelancer;
        Stats storage fs = _stats[e.freelancer];
        Stats storage cs = _stats[e.client];
        fs.totalEarned += netFreelancer;
        if (netFreelancer > 0) fs.milestonesPaid++;
        fs.settlements++;
        cs.settlements++;

        emit FeesCharged(id, i, 0, platformFee, 0);
        emit SettlementExecuted(id, i, freelancerShareBps, netFreelancer, toClient, platformFee);
        _checkCompletion(id);

        _pay(e.freelancer, netFreelancer);
        _pay(t.treasury, platformFee);
        _pay(e.client, toClient);
    }

    function attachAIBrief(uint256 id, uint8 i, bytes32 briefRoot, string calldata briefCid, Recommendation rec)
        external
        onlyAIAgent
    {
        _escrow(id);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        Dispute storage d = _disputes[id][i];
        if (d.aiBriefAttached) revert BriefAlreadyAttached();
        if (rec == Recommendation.None) revert InvalidRecommendation();
        if (briefRoot == bytes32(0)) revert ZeroRoot();

        d.aiBriefAttached = true;
        d.recommendation = rec;
        _anchor(recordId(id, RecordKind.AIBrief, i), briefRoot);
        emit AIBriefAttached(id, i, briefRoot, briefCid, rec);
    }

    function castVote(uint256 id, uint8 i, Outcome outcome) external nonReentrant {
        Escrow storage e = _escrow(id);
        Milestone storage m = _milestone(id, i);
        if (m.status == MilestoneStatus.Resolved) revert DisputeAlreadyResolved();
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        if (outcome == Outcome.None) revert InvalidOutcome();
        uint256 idx = _arbitratorIndex(e, msg.sender);

        Dispute storage d = _disputes[id][i];
        if (block.timestamp < d.votingOpensAt || block.timestamp > d.votingDeadline) revert VotingNotOpen();
        if (d.votes[idx] != Outcome.None) revert AlreadyVoted();

        d.votes[idx] = outcome;
        emit VoteCast(id, i, msg.sender, d.round, outcome);

        (Outcome majority, uint8 cast) = _tally(d.votes);
        if (majority != Outcome.None) {
            _executeRuling(id, i, majority, false, cast);
        } else if (cast == ARBITRATOR_COUNT) {
            if (d.round == 1) {
                d.round = 2;
                delete d.votes;
                d.votingOpensAt = uint64(block.timestamp);
                d.votingDeadline = uint64(block.timestamp) + _terms[id].votingWindow;
                emit ReVoteRequired(id, i, d.votingDeadline);
            } else {
                _executeRuling(id, i, Outcome.Split, false, cast);
            }
        }
    }

    /// @notice Case 12: Anyone may settle a dispute 50/50 once votingDeadline has passed.
    function executeFallback(uint256 id, uint8 i) external nonReentrant {
        _escrow(id);
        Milestone storage m = _milestone(id, i);
        if (m.status == MilestoneStatus.Resolved) revert DisputeAlreadyResolved();
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        Dispute storage d = _disputes[id][i];
        if (block.timestamp <= d.votingDeadline) revert VotingStillOpen();
        (, uint8 cast) = _tally(d.votes);
        _executeRuling(id, i, Outcome.Split, true, cast);
    }

    // ------------------------------------------------------------------
    // Payments
    // ------------------------------------------------------------------

    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pendingWithdrawals[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert WithdrawFailed();
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function getEscrow(uint256 id) external view returns (Escrow memory) {
        return _escrows[id];
    }

    function getEscrowTerms(uint256 id) external view returns (EscrowTerms memory) {
        return _terms[id];
    }

    function getMilestone(uint256 id, uint8 i) external view returns (Milestone memory) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        return _milestones[id][i];
    }

    function getDispute(uint256 id, uint8 i) external view returns (Dispute memory) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        return _disputes[id][i];
    }

    function getSettlementProposal(uint256 id, uint8 i) external view returns (SettlementProposal memory) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        return _settlements[id][i];
    }

    function getArbitrators(uint256 id) external view returns (address[3] memory) {
        return _escrows[id].arbitrators;
    }

    function getUserEscrows(address user) external view returns (uint256[] memory) {
        return _userEscrows[user];
    }

    function getVotes(uint256 id, uint8 i) external view returns (Outcome[3] memory votes, uint8 round) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        Dispute storage d = _disputes[id][i];
        return (d.votes, d.round);
    }

    function getProfileStats(address user) external view returns (Stats memory) {
        return _stats[user];
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _escrow(uint256 id) internal view returns (Escrow storage e) {
        e = _escrows[id];
        if (e.status == EscrowStatus.None) revert EscrowNotFound(id);
    }

    function _milestone(uint256 id, uint8 i) internal view returns (Milestone storage) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        return _milestones[id][i];
    }

    function _anchor(bytes32 id, bytes32 root) internal {
        if (root == bytes32(0)) revert ZeroRoot();
        Anchor storage a = _anchors[id];
        if (a.anchoredBy != address(0)) revert AlreadyAnchored(id);
        a.root = root;
        a.anchoredBy = msg.sender;
        a.timestamp = uint64(block.timestamp);
        emit RootAnchored(id, root, msg.sender, uint64(block.timestamp));
    }

    function _validateParties(address client, address freelancer, address[3] calldata arb) internal pure {
        if (freelancer == address(0)) revert ZeroAddress();
        if (client == freelancer) revert InvalidParties();
        for (uint256 a = 0; a < ARBITRATOR_COUNT; a++) {
            address x = arb[a];
            if (x == address(0)) revert ZeroAddress();
            if (x == client || x == freelancer) revert InvalidArbitrators();
            for (uint256 b = a + 1; b < ARBITRATOR_COUNT; b++) {
                if (x == arb[b]) revert InvalidArbitrators();
            }
        }
    }

    function _validateSchedule(uint256[3] calldata amounts, uint64[3] calldata deadlines)
        internal
        view
        returns (uint256 total)
    {
        if (deadlines[0] <= block.timestamp) revert InvalidDeadlines();
        for (uint256 k = 0; k < MILESTONE_COUNT; k++) {
            if (amounts[k] == 0) revert InvalidAmount();
            if (k > 0 && deadlines[k] <= deadlines[k - 1]) revert InvalidDeadlines();
            total += amounts[k];
        }
    }

    function _requireNoActiveMilestone(uint256 id) internal view {
        for (uint8 i = 0; i < MILESTONE_COUNT; i++) {
            MilestoneStatus s = _milestones[id][i].status;
            if (
                s == MilestoneStatus.Submitted || s == MilestoneStatus.RevisionRequested
                    || s == MilestoneStatus.Disputed
            ) {
                revert MilestoneInProgress();
            }
        }
    }

    function _refundRemainingPending(uint256 id) internal returns (uint256 refund) {
        for (uint8 i = 0; i < MILESTONE_COUNT; i++) {
            Milestone storage m = _milestones[id][i];
            if (m.status == MilestoneStatus.Pending) {
                refund += m.amount;
                m.status = MilestoneStatus.Refunded;
            }
        }
        if (refund == 0) revert NothingToRefund();
    }

    function _arbitratorIndex(Escrow storage e, address who) internal view returns (uint256) {
        for (uint256 k = 0; k < ARBITRATOR_COUNT; k++) {
            if (e.arbitrators[k] == who) return k;
        }
        revert NotArbitrator();
    }

    function _tally(Outcome[3] storage votes) internal view returns (Outcome majority, uint8 cast) {
        uint8[4] memory counts;
        for (uint256 k = 0; k < ARBITRATOR_COUNT; k++) {
            Outcome o = votes[k];
            if (o != Outcome.None) {
                cast++;
                counts[uint8(o)]++;
            }
        }
        for (uint8 o = 1; o <= 3; o++) {
            if (counts[o] >= 2) return (Outcome(o), cast);
        }
        return (Outcome.None, cast);
    }

    function _isFinal(MilestoneStatus s) internal pure returns (bool) {
        return s == MilestoneStatus.Approved || s == MilestoneStatus.Resolved || s == MilestoneStatus.Refunded;
    }

    function _checkCompletion(uint256 id) internal {
        for (uint8 i = 0; i < MILESTONE_COUNT; i++) {
            if (!_isFinal(_milestones[id][i].status)) return;
        }
        Escrow storage e = _escrows[id];
        e.status = EscrowStatus.Completed;
        _stats[e.client].completedContracts++;
        _stats[e.freelancer].completedContracts++;
        emit EscrowCompleted(id);
    }

    /// @dev Shared effects for approve / review-timeout release. Deducts platform fee only.
    function _release(uint256 id, uint8 i, ReleaseReason reason) internal {
        Escrow storage e = _escrows[id];
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Submitted) revert InvalidMilestoneStatus(m.status);
        EscrowTerms storage t = _terms[id];
        if (reason == ReleaseReason.ReviewTimeout && block.timestamp <= uint256(m.submittedAt) + t.reviewWindow) {
            revert ReviewWindowActive();
        }

        m.status = MilestoneStatus.Approved;
        uint256 amount = m.amount;
        uint256 platformFee = (amount * t.platformFeeBps) / BPS_DENOMINATOR;
        uint256 netFreelancer = amount - platformFee;

        e.paidToFreelancer += netFreelancer;
        Stats storage s = _stats[e.freelancer];
        s.milestonesPaid++;
        s.totalEarned += netFreelancer;

        emit FeesCharged(id, i, 0, platformFee, 0);
        emit MilestoneReleased(id, i, e.freelancer, netFreelancer, reason);
        _checkCompletion(id);
        _pay(e.freelancer, netFreelancer);
        _pay(t.treasury, platformFee);
    }

    struct RulingPayouts {
        uint256 netFreelancer;
        uint256 netClient;
        uint256 platformFee;
        uint256 arbFeePaid;
        uint256 perVoter;
    }

    function _computeRulingPayouts(
        uint256 amount,
        Outcome outcome,
        uint8 voterCount,
        uint16 arbBps,
        uint16 platBps
    ) internal pure returns (RulingPayouts memory p) {
        uint256 grossFreelancer;
        if (outcome == Outcome.Release) {
            grossFreelancer = amount;
        } else if (outcome == Outcome.Split) {
            grossFreelancer = amount / 2;
        }
        uint256 grossClient = amount - grossFreelancer;

        if (voterCount > 0 && arbBps > 0) {
            uint256 rawArbFee = (amount * arbBps) / BPS_DENOMINATOR;
            p.perVoter = rawArbFee / voterCount;
            p.arbFeePaid = p.perVoter * voterCount;
        }

        uint256 flArbFee;
        uint256 clArbFee;
        if (outcome == Outcome.Release) {
            flArbFee = p.arbFeePaid;
        } else if (outcome == Outcome.Refund) {
            clArbFee = p.arbFeePaid;
        } else {
            flArbFee = p.arbFeePaid / 2;
            clArbFee = p.arbFeePaid - flArbFee;
        }

        uint256 flAfterArb = grossFreelancer - flArbFee;
        p.platformFee = (flAfterArb * platBps) / BPS_DENOMINATOR;
        p.netFreelancer = flAfterArb - p.platformFee;
        p.netClient = grossClient - clArbFee;
    }

    /// @dev Exact-wei ruling settlement: gross -> subtract arb fee share -> subtract platform fee from freelancer remainder.
    function _executeRuling(uint256 id, uint8 i, Outcome outcome, bool byFallback, uint8 voterCount) internal {
        Escrow storage e = _escrows[id];
        Milestone storage m = _milestones[id][i];
        Dispute storage d = _disputes[id][i];
        EscrowTerms storage t = _terms[id];

        _settlements[id][i].active = false;
        d.outcomeExecuted = true;
        d.finalOutcome = outcome;
        m.status = MilestoneStatus.Resolved;

        RulingPayouts memory p = _computeRulingPayouts(
            m.amount, outcome, voterCount, t.arbitratorFeeBps, t.platformFeeBps
        );

        e.paidToFreelancer += p.netFreelancer;
        _recordRulingStats(e.freelancer, e.client, outcome, p.netFreelancer);

        emit FeesCharged(id, i, p.arbFeePaid, p.platformFee, voterCount);
        emit DisputeResolved(id, i, outcome, p.netFreelancer, p.netClient, byFallback);
        _checkCompletion(id);

        _pay(e.freelancer, p.netFreelancer);
        _pay(e.client, p.netClient);
        _pay(t.treasury, p.platformFee);
        if (p.perVoter > 0) {
            for (uint256 k = 0; k < ARBITRATOR_COUNT; k++) {
                if (d.votes[k] != Outcome.None) {
                    _pay(e.arbitrators[k], p.perVoter);
                }
            }
        }
    }

    function _recordRulingStats(address freelancer, address client, Outcome outcome, uint256 netFreelancer) internal {
        Stats storage fs = _stats[freelancer];
        Stats storage cs = _stats[client];
        fs.totalEarned += netFreelancer;
        if (netFreelancer > 0) fs.milestonesPaid++;
        if (outcome == Outcome.Release) {
            fs.disputesWon++;
            cs.disputesLost++;
        } else if (outcome == Outcome.Refund) {
            cs.disputesWon++;
            fs.disputesLost++;
        }
    }

    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) {
            pendingWithdrawals[to] += amount;
            emit PaymentDeferred(to, amount);
        }
    }
}
