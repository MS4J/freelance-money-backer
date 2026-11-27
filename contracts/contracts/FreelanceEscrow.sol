// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title FreelanceEscrow
/// @notice Milestone-based freelance escrow in native AVAX with write-once evidence anchoring
///         and 2-of-3 human arbitration. An AI agent may attach advisory briefs and anchor its
///         own action logs, but it can never move funds or influence payouts.
/// @dev Testnet hackathon contract (Avalanche Fuji). Exactly 3 milestones and 3 arbitrators per
///      escrow, so every loop is bounded. All AVAX movement goes through `_pay`, which falls back to
///      a pull-payment credit so a hostile receiver cannot block settlement.
contract FreelanceEscrow is ReentrancyGuard, Ownable {
    // ------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------

    /// @notice Number of milestones in every escrow.
    uint8 public constant MILESTONE_COUNT = 3;
    /// @notice Number of arbitrators in every escrow.
    uint8 public constant ARBITRATOR_COUNT = 3;

    // ------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------

    enum EscrowStatus { None, Created, Accepted, Funded, Completed, Cancelled }
    enum MilestoneStatus { Pending, Submitted, Approved, Disputed, Resolved, Refunded }
    /// @dev Release = 100% freelancer, Refund = 100% client, Split = 50/50.
    enum Outcome { None, Release, Refund, Split }
    /// @dev AI advisory only. Never read by payout logic.
    enum Recommendation { None, Approve, Partial, Refund }
    enum RecordKind { Spec, Delivery, EvidenceClient, EvidenceFreelancer, AIBrief, AIActionLog }
    enum ReleaseReason { ClientApproved, ReviewTimeout }

    struct Escrow {
        address client;
        address freelancer;
        address[3] arbitrators;
        EscrowStatus status;
        uint256 totalAmount;
        uint256 paidToFreelancer;
        string specCid;
        uint64 createdAt;
    }

    struct Milestone {
        uint256 amount;
        uint64 deadline;
        uint64 submittedAt;
        MilestoneStatus status;
        string deliverableCid;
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
        uint256 totalEarned;
    }

    // ------------------------------------------------------------------
    // Storage
    // ------------------------------------------------------------------

    /// @notice Seconds the client has to review a submitted milestone.
    uint64 public immutable reviewWindow;
    /// @notice Seconds both parties have to submit evidence after a dispute opens.
    uint64 public immutable evidenceWindow;
    /// @notice Seconds arbitrators have to vote once voting opens (per round).
    uint64 public immutable votingWindow;
    /// @notice Seconds after a milestone deadline before the client may reclaim unpaid funds.
    uint64 public immutable gracePeriod;

    /// @notice The only address allowed to attach AI briefs and anchor AI action logs.
    address public aiAgent;
    /// @notice Number of escrows created. Escrow ids run from 1 to escrowCount.
    uint256 public escrowCount;
    /// @notice AVAX owed to accounts whose direct payout failed.
    mapping(address => uint256) public pendingWithdrawals;

    mapping(uint256 => Escrow) private _escrows;
    mapping(uint256 => mapping(uint8 => Milestone)) private _milestones;
    mapping(uint256 => mapping(uint8 => Dispute)) private _disputes;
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
    event MilestoneSubmitted(uint256 indexed escrowId, uint8 indexed index, string deliverableCid, bytes32 deliverableRoot);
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
    event MissedDeadlineRefund(uint256 indexed escrowId, address indexed client, uint256 amount);
    event EscrowCompleted(uint256 indexed escrowId);
    event Withdrawn(address indexed account, uint256 amount);
    event AIAgentUpdated(address indexed previousAgent, address indexed newAgent);
    /// @notice A direct payout failed and was credited to `pendingWithdrawals` instead.
    event PaymentDeferred(address indexed to, uint256 amount);

    // ------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------

    error ZeroAddress();
    error InvalidWindow();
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
    error ReviewWindowActive();
    error ReviewWindowExpired();
    error DeadlineNotPassed();
    error MilestoneInProgress();
    error NothingToRefund();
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
    // Constructor / admin
    // ------------------------------------------------------------------

    /// @param aiAgent_ Address allowed to attach AI briefs and anchor AI action logs.
    /// @param reviewWindow_ Client review window in seconds (product default 7 days).
    /// @param evidenceWindow_ Evidence window in seconds (product default 2 days).
    /// @param votingWindow_ Voting window in seconds per round (product default 3 days).
    /// @param gracePeriod_ Grace period after a milestone deadline in seconds (product default 3 days).
    constructor(
        address aiAgent_,
        uint64 reviewWindow_,
        uint64 evidenceWindow_,
        uint64 votingWindow_,
        uint64 gracePeriod_
    ) Ownable(msg.sender) {
        if (aiAgent_ == address(0)) revert ZeroAddress();
        if (reviewWindow_ == 0 || evidenceWindow_ == 0 || votingWindow_ == 0 || gracePeriod_ == 0) {
            revert InvalidWindow();
        }
        aiAgent = aiAgent_;
        reviewWindow = reviewWindow_;
        evidenceWindow = evidenceWindow_;
        votingWindow = votingWindow_;
        gracePeriod = gracePeriod_;
    }

    /// @notice Rotate the AI agent address. Owner only. The agent can never move funds.
    /// @param newAgent The new agent address (non-zero).
    function setAIAgent(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert ZeroAddress();
        emit AIAgentUpdated(aiAgent, newAgent);
        aiAgent = newAgent;
    }

    // ------------------------------------------------------------------
    // Anchoring
    // ------------------------------------------------------------------

    /// @notice Deterministic record id used for every anchor.
    /// @return keccak256(abi.encode(escrowId, kind, index))
    function recordId(uint256 escrowId, RecordKind kind, uint8 index) public pure returns (bytes32) {
        return keccak256(abi.encode(escrowId, kind, index));
    }

    /// @notice Anchor the Merkle root of an AI action log. AI agent only. Write-once.
    /// @dev The id is derived on-chain as `recordId(escrowId, RecordKind.AIActionLog, index)` so the
    ///      agent can never pre-occupy (grief) an id reserved for party evidence. See docs/DECISIONS.md.
    /// @param escrowId Existing escrow the log belongs to.
    /// @param index Sequence number of this log checkpoint (0..255).
    /// @param root Anchored Merkle root (see shared/MERKLE_SPEC.md). Must be non-zero.
    /// @return id The record id that was anchored.
    function anchorRoot(uint256 escrowId, uint8 index, bytes32 root) external onlyAIAgent returns (bytes32 id) {
        _escrow(escrowId);
        id = recordId(escrowId, RecordKind.AIActionLog, index);
        _anchor(id, root);
    }

    /// @notice True only if an anchor exists for `id` and its root equals `root`.
    function verifyRoot(bytes32 id, bytes32 root) external view returns (bool) {
        Anchor storage a = _anchors[id];
        return a.anchoredBy != address(0) && a.root == root;
    }

    /// @notice Read an anchor. Returns zero values if none exists.
    function getAnchor(bytes32 id) external view returns (bytes32 root, address anchoredBy, uint64 timestamp) {
        Anchor storage a = _anchors[id];
        return (a.root, a.anchoredBy, a.timestamp);
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    /// @notice Create an escrow as the client. Anchors the spec root under `recordId(id, Spec, 0)`.
    /// @param freelancer Freelancer address (non-zero, not the client).
    /// @param arbitrators Three distinct arbitrators, none equal to client or freelancer.
    /// @param specRoot Anchored Merkle root of the spec file (non-zero).
    /// @param specCid IPFS CID of the spec.
    /// @param amounts Milestone amounts in wei (each > 0).
    /// @param deadlines Milestone deadlines (unix seconds), strictly increasing and in the future.
    /// @return id The new escrow id.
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

    /// @notice Freelancer accepts the escrow terms and the proposed arbitrator panel.
    function acceptContract(uint256 id) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.freelancer) revert NotFreelancer();
        if (e.status != EscrowStatus.Created) revert InvalidEscrowStatus(e.status);
        e.status = EscrowStatus.Accepted;
        emit EscrowAccepted(id, msg.sender);
    }

    /// @notice Client locks exactly `totalAmount` AVAX after the freelancer accepted.
    function depositFunds(uint256 id) external payable nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Accepted) revert InvalidEscrowStatus(e.status);
        if (msg.value != e.totalAmount) revert WrongDepositAmount(e.totalAmount, msg.value);
        e.status = EscrowStatus.Funded;
        emit FundsLocked(id, msg.value);
    }

    /// @notice Client cancels before any funds are deposited (Created or Accepted only).
    function cancelContract(uint256 id) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Created && e.status != EscrowStatus.Accepted) {
            revert InvalidEscrowStatus(e.status);
        }
        e.status = EscrowStatus.Cancelled;
        emit EscrowCancelled(id);
    }

    /// @notice Freelancer submits milestone `i`. Milestones must be submitted in order.
    ///         Anchors the deliverable root under `recordId(id, Delivery, i)`.
    /// @dev Late submission (after the deadline) is allowed as long as the client has not yet
    ///      called `claimMissedDeadline`.
    function submitMilestone(uint256 id, uint8 i, string calldata deliverableCid, bytes32 deliverableRoot) external {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.freelancer) revert NotFreelancer();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Pending) revert InvalidMilestoneStatus(m.status);
        for (uint8 j = 0; j < i; j++) {
            MilestoneStatus s = _milestones[id][j].status;
            if (s != MilestoneStatus.Approved && s != MilestoneStatus.Resolved) revert PreviousMilestoneNotFinal();
        }
        if (deliverableRoot == bytes32(0)) revert ZeroRoot();

        m.status = MilestoneStatus.Submitted;
        m.submittedAt = uint64(block.timestamp);
        m.deliverableCid = deliverableCid;

        _anchor(recordId(id, RecordKind.Delivery, i), deliverableRoot);
        emit MilestoneSubmitted(id, i, deliverableCid, deliverableRoot);
    }

    /// @notice Client approves a submitted milestone; its amount is paid to the freelancer.
    function approveMilestone(uint256 id, uint8 i) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        _release(id, i, ReleaseReason.ClientApproved);
    }

    /// @notice Freelancer claims a submitted milestone after the client's review window elapsed
    ///         without approval or dispute (anti-ghosting).
    function claimAfterReviewTimeout(uint256 id, uint8 i) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.freelancer) revert NotFreelancer();
        _release(id, i, ReleaseReason.ReviewTimeout);
    }

    /// @notice Client reclaims all remaining Pending milestone funds when the next Pending
    ///         milestone's `deadline + gracePeriod` has passed.
    /// @dev Reverts while any milestone is Submitted or Disputed. Every Pending milestone is marked
    ///      Refunded and its amount sent to the client. The escrow becomes Completed if the freelancer
    ///      was ever paid anything, otherwise Cancelled. Does not count as a completed contract in
    ///      reputation stats.
    function claimMissedDeadline(uint256 id) external nonReentrant {
        Escrow storage e = _escrow(id);
        if (msg.sender != e.client) revert NotClient();
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);

        bool found;
        uint8 next;
        for (uint8 i = 0; i < MILESTONE_COUNT; i++) {
            MilestoneStatus s = _milestones[id][i].status;
            if (s == MilestoneStatus.Submitted || s == MilestoneStatus.Disputed) revert MilestoneInProgress();
            if (!found && s == MilestoneStatus.Pending) {
                found = true;
                next = i;
            }
        }
        if (!found) revert NothingToRefund();
        if (block.timestamp <= uint256(_milestones[id][next].deadline) + gracePeriod) revert DeadlineNotPassed();

        uint256 refund;
        for (uint8 i = next; i < MILESTONE_COUNT; i++) {
            Milestone storage m = _milestones[id][i];
            if (m.status == MilestoneStatus.Pending) {
                refund += m.amount;
                m.status = MilestoneStatus.Refunded;
            }
        }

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
    // Disputes and arbitration
    // ------------------------------------------------------------------

    /// @notice Client or freelancer disputes a submitted milestone inside its review window.
    ///         Freezes the milestone funds and anchors the opener's evidence root.
    function openDispute(uint256 id, uint8 i, string calldata evidenceCid, bytes32 evidenceRoot) external {
        Escrow storage e = _escrow(id);
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        bool isClient = msg.sender == e.client;
        if (!isClient && msg.sender != e.freelancer) revert NotParty();
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Submitted) revert InvalidMilestoneStatus(m.status);
        if (block.timestamp > uint256(m.submittedAt) + reviewWindow) revert ReviewWindowExpired();
        if (evidenceRoot == bytes32(0)) revert ZeroRoot();

        m.status = MilestoneStatus.Disputed;
        Dispute storage d = _disputes[id][i];
        d.opener = msg.sender;
        d.round = 1;
        d.evidenceDeadline = uint64(block.timestamp) + evidenceWindow;
        d.votingOpensAt = d.evidenceDeadline;
        d.votingDeadline = d.votingOpensAt + votingWindow;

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

    /// @notice The other party submits evidence once, before the evidence deadline. When both
    ///         parties have submitted, voting opens immediately.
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
            d.votingDeadline = uint64(block.timestamp) + votingWindow;
        }

        _anchor(recordId(id, kind, i), evidenceRoot);
        emit EvidenceSubmitted(id, i, msg.sender, evidenceCid, evidenceRoot);
    }

    /// @notice AI agent attaches its advisory brief once per dispute. The recommendation is stored
    ///         and emitted for transparency only; no payout logic ever reads it.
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

    /// @notice An arbitrator of this escrow votes on a disputed milestone. A ruling executes as soon
    ///         as two votes match. Three different votes trigger one re-vote round; a second
    ///         three-way split executes a 50/50 Split.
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

        (Outcome majority, uint256 cast) = _tally(d.votes);
        if (majority != Outcome.None) {
            _executeRuling(id, i, majority, false);
        } else if (cast == ARBITRATOR_COUNT) {
            if (d.round == 1) {
                d.round = 2;
                delete d.votes;
                d.votingOpensAt = uint64(block.timestamp);
                d.votingDeadline = uint64(block.timestamp) + votingWindow;
                emit ReVoteRequired(id, i, d.votingDeadline);
            } else {
                _executeRuling(id, i, Outcome.Split, false);
            }
        }
    }

    /// @notice Anyone may settle a dispute 50/50 once the voting deadline passed with no ruling.
    function executeFallback(uint256 id, uint8 i) external nonReentrant {
        _escrow(id);
        Milestone storage m = _milestone(id, i);
        if (m.status == MilestoneStatus.Resolved) revert DisputeAlreadyResolved();
        if (m.status != MilestoneStatus.Disputed) revert InvalidMilestoneStatus(m.status);
        if (block.timestamp <= _disputes[id][i].votingDeadline) revert VotingStillOpen();
        _executeRuling(id, i, Outcome.Split, true);
    }

    // ------------------------------------------------------------------
    // Payments
    // ------------------------------------------------------------------

    /// @notice Withdraw AVAX credited after a failed direct payout.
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

    /// @notice Full escrow record.
    function getEscrow(uint256 id) external view returns (Escrow memory) {
        return _escrows[id];
    }

    /// @notice Milestone `i` of escrow `id`.
    function getMilestone(uint256 id, uint8 i) external view returns (Milestone memory) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        return _milestones[id][i];
    }

    /// @notice Dispute state for milestone `i` of escrow `id`.
    function getDispute(uint256 id, uint8 i) external view returns (Dispute memory) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        return _disputes[id][i];
    }

    /// @notice The three arbitrators of escrow `id`.
    function getArbitrators(uint256 id) external view returns (address[3] memory) {
        return _escrows[id].arbitrators;
    }

    /// @notice Escrow ids where `user` is client or freelancer.
    function getUserEscrows(address user) external view returns (uint256[] memory) {
        return _userEscrows[user];
    }

    /// @notice Current-round votes (indexed like `getArbitrators`) and the round number.
    function getVotes(uint256 id, uint8 i) external view returns (Outcome[3] memory votes, uint8 round) {
        if (i >= MILESTONE_COUNT) revert InvalidMilestoneIndex(i);
        Dispute storage d = _disputes[id][i];
        return (d.votes, d.round);
    }

    /// @notice Reputation stats for `user`.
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

    function _arbitratorIndex(Escrow storage e, address who) internal view returns (uint256) {
        for (uint256 k = 0; k < ARBITRATOR_COUNT; k++) {
            if (e.arbitrators[k] == who) return k;
        }
        revert NotArbitrator();
    }

    /// @dev Returns the outcome with >= 2 votes (if any) and the number of votes cast.
    function _tally(Outcome[3] storage votes) internal view returns (Outcome majority, uint256 cast) {
        uint256[4] memory counts;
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

    /// @dev Shared effects for approve / review-timeout claim. Interactions last.
    function _release(uint256 id, uint8 i, ReleaseReason reason) internal {
        Escrow storage e = _escrows[id];
        if (e.status != EscrowStatus.Funded) revert InvalidEscrowStatus(e.status);
        Milestone storage m = _milestone(id, i);
        if (m.status != MilestoneStatus.Submitted) revert InvalidMilestoneStatus(m.status);
        if (reason == ReleaseReason.ReviewTimeout && block.timestamp <= uint256(m.submittedAt) + reviewWindow) {
            revert ReviewWindowActive();
        }

        m.status = MilestoneStatus.Approved;
        uint256 amount = m.amount;
        e.paidToFreelancer += amount;
        Stats storage s = _stats[e.freelancer];
        s.milestonesPaid++;
        s.totalEarned += amount;

        emit MilestoneReleased(id, i, e.freelancer, amount, reason);
        _checkCompletion(id);
        _pay(e.freelancer, amount);
    }

    /// @dev Effects first (Resolved + executed), then payouts. Never reads the AI recommendation.
    function _executeRuling(uint256 id, uint8 i, Outcome outcome, bool byFallback) internal {
        Escrow storage e = _escrows[id];
        Milestone storage m = _milestones[id][i];
        Dispute storage d = _disputes[id][i];

        d.outcomeExecuted = true;
        d.finalOutcome = outcome;
        m.status = MilestoneStatus.Resolved;

        uint256 amount = m.amount;
        uint256 toFreelancer;
        if (outcome == Outcome.Release) {
            toFreelancer = amount;
        } else if (outcome == Outcome.Split) {
            toFreelancer = amount / 2;
        }
        uint256 toClient = amount - toFreelancer;

        e.paidToFreelancer += toFreelancer;
        Stats storage fs = _stats[e.freelancer];
        Stats storage cs = _stats[e.client];
        fs.totalEarned += toFreelancer;
        if (toFreelancer > 0) fs.milestonesPaid++;
        // Freelancer "won" = received more than 50% (Release only). Split is neither a win nor a
        // loss for either party, even when the odd wei goes to the client.
        if (outcome == Outcome.Release) {
            fs.disputesWon++;
            cs.disputesLost++;
        } else if (outcome == Outcome.Refund) {
            cs.disputesWon++;
            fs.disputesLost++;
        }

        emit DisputeResolved(id, i, outcome, toFreelancer, toClient, byFallback);
        _checkCompletion(id);
        _pay(e.freelancer, toFreelancer);
        _pay(e.client, toClient);
    }

    /// @dev Push payment with pull fallback so a hostile receiver cannot block settlement.
    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) {
            pendingWithdrawals[to] += amount;
            emit PaymentDeferred(to, amount);
        }
    }
}
