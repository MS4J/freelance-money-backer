# Phase 1 Report — On-chain

> [!WARNING]
> **This contract was written by an AI.** A human must read `contracts/contracts/FreelanceEscrow.sol`
> line by line before any deploy or demo. Do not trust AI-generated code blindly — compile it, then
> check `anchorRoot` and `verifyRoot` yourself.

## Deployment
| Item | Value |
|---|---|
| Network | Avalanche Fuji C-Chain (chainId 43113) |
| Contract address | **NOT DEPLOYED YET** — needs a funded deployer key (see below) |
| Explorer link | `<EXPLORER_BASE_URL>/address/<address>` (printed by `npm run deploy:fuji`) |

The agent cannot hold keys or use a faucet. To finish the gate: fill `contracts/.env`, fund the
deployer from the official Fuji faucet via Core Wallet, run `npm run deploy:fuji`. The script writes
`shared/deployment.json` and prints the explorer links; then paste them into this table.

## Tests
`npx hardhat test` → **58 passing, 0 failing** (34 escrow tests + 24 Merkle tests).

| Area | Coverage |
|---|---|
| Deployment/admin | windows, zero-agent/zero-window guards, `setAIAgent` owner-only, plain transfers rejected |
| Happy path | full 3-milestone flow with exact balance deltas, Completed status, reputation; review-timeout claim; cancel |
| Creation/funding guards | zero/duplicate arbitrators, arbitrator = client/freelancer, client = freelancer, zero amount, bad/past deadlines, zero spec root, wrong `msg.value`, deposit before accept, approve by non-client, out-of-order submission |
| Anchoring | `recordId` vs ethers + fixed literal, `verifyRoot` true / one-bit-flip false, unknown id false, `AlreadyAnchored`, non-agent `anchorRoot`/`attachAIBrief` revert |
| Disputes | funds frozen, opener rules, evidence deadline, early voting, 2-of-3 Release/Refund/Split (odd wei), third voter locked out, double vote, non-arbitrator/party vote, re-vote round, round-2 auto Split, round-2 majority, `executeFallback` before/after/twice, **AI recommendation independence**, completion by ruling |
| Safety | re-entrant receiver can't double-claim, reverting receiver → `pendingWithdrawals` + `withdraw()`, settlement not blockable, `claimMissedDeadline` exact refund / refuses while Submitted / Cancelled if nothing paid, balance invariant after every major scenario |
| Merkle | 14 vectors, hand-computed structure, normalization equivalences, reorder detection, tamper localization (changed/added/removed line, forged manifest), on-chain anchor + `verifyRoot` true/false |

## Gas (Hardhat, optimizer 200, paris)
| Function | Min | Max | Avg |
|---|---:|---:|---:|
| Deploy `FreelanceEscrow` | — | — | 3,924,378 |
| `createContract` | 475,929 | 527,241 | 522,558 |
| `acceptContract` | — | — | 30,689 |
| `depositFunds` | — | — | 35,189 |
| `submitMilestone` | 105,411 | 110,311 | 106,512 |
| `approveMilestone` | 72,040 | 153,505 | 111,796 |
| `claimAfterReviewTimeout` | — | — | 116,600 |
| `openDispute` | 153,929 | 156,092 | 154,738 |
| `submitEvidence` | 91,333 | 93,532 | 93,156 |
| `attachAIBrief` | — | — | 85,818 |
| `castVote` (max = vote that executes the ruling) | 48,888 | 175,969 | 104,980 |
| `executeFallback` (executes ruling) | — | — | 155,855 |
| `claimMissedDeadline` | 63,250 | 68,810 | 64,839 |
| `anchorRoot` | — | — | 73,808 |

`_executeRuling` is internal; its cost is the difference between the max `castVote` and a plain vote (~127k incl. two payouts).

## Functions
| Function | Who | Effect |
|---|---|---|
| `constructor(aiAgent, review, evidence, voting, grace)` | deployer | sets owner, agent, immutable windows |
| `setAIAgent(addr)` | owner | rotate agent (`AIAgentUpdated`) |
| `recordId(id, kind, index)` | view | `keccak256(abi.encode(id, kind, index))` |
| `anchorRoot(escrowId, index, root)` | AI agent | write-once anchor of an AI action log under `recordId(escrowId, AIActionLog, index)` — **see DECISIONS #1** |
| `verifyRoot(id, root)` / `getAnchor(id)` | view | tamper check / anchor details |
| `createContract(freelancer, arbitrators[3], specRoot, specCid, amounts[3], deadlines[3])` | client | new escrow, anchors spec root |
| `acceptContract(id)` | freelancer | Created → Accepted (accepts arbitrator panel) |
| `depositFunds(id)` payable | client | exact total, Accepted → Funded |
| `cancelContract(id)` | client | Created/Accepted → Cancelled |
| `submitMilestone(id, i, cid, root)` | freelancer | in order, anchors deliverable |
| `approveMilestone(id, i)` | client | pays freelancer |
| `claimAfterReviewTimeout(id, i)` | freelancer | pays after review window |
| `claimMissedDeadline(id)` | client | refunds all Pending after deadline + grace |
| `openDispute(id, i, cid, root)` | client/freelancer | inside review window, freezes funds, anchors evidence |
| `submitEvidence(id, i, cid, root)` | other party | once, before evidence deadline; opens voting early |
| `attachAIBrief(id, i, root, cid, rec)` | AI agent | once per dispute, advisory only |
| `castVote(id, i, outcome)` | arbitrator | 2-of-3 executes; 3-way split → re-vote; 2nd 3-way → Split |
| `executeFallback(id, i)` | anyone | 50/50 after voting deadline |
| `withdraw()` | anyone with credit | pull failed payouts |
| Views | — | `getEscrow`, `getMilestone`, `getDispute`, `getArbitrators`, `getUserEscrows`, `getVotes`, `getProfileStats`, `escrowCount`, `pendingWithdrawals`, windows, `aiAgent` |

## Events
`EscrowCreated`, `EscrowAccepted`, `FundsLocked`, `EscrowCancelled`, `MilestoneSubmitted`,
`RootAnchored`, `MilestoneReleased`, `DisputeOpened`, `EvidenceSubmitted`, `AIBriefAttached`,
`VoteCast`, `ReVoteRequired`, `DisputeResolved`, `MissedDeadlineRefund`, `EscrowCompleted`,
`Withdrawn`, `AIAgentUpdated`, plus `PaymentDeferred` (DECISIONS #13).

## Shared artifacts
- Merkle spec: [`shared/MERKLE_SPEC.md`](../shared/MERKLE_SPEC.md)
- Reference impl: [`shared/merkle.ts`](../shared/merkle.ts) · vectors: [`shared/merkle.vectors.json`](../shared/merkle.vectors.json) (14 cases)
- ABI: [`shared/FreelanceEscrow.abi.json`](../shared/FreelanceEscrow.abi.json)
- Deployment: [`shared/deployment.json`](../shared/deployment.json) (placeholder until deployed)

## Known limitations
- Arbitrators are chosen by the client and accepted by the freelancer; no staking, slashing, fees, or appeals.
- Arbitrator collusion (2 of 3) can decide any dispute; there is no on-chain identity or reputation for arbitrators.
- `anchorRoot` is limited to the AI agent and to its own `AIActionLog` namespace (max 256 checkpoints per escrow, `uint8` index).
- The AI recommendation is stored and emitted only; it never affects payouts (tested).
- Fixed 3 milestones and 3 arbitrators per escrow; native AVAX only; amounts are wei (no USD oracle).
- Only one dispute per milestone; evidence is one root per side (write-once). IPFS availability of CIDs is off-chain.
- Disputes can only be opened inside the review window; after it, the freelancer can claim.
- Not audited. Testnet only. No upgradeability by design.

## Manual checks (human — required)
Before deploying:
- [ ] Read `FreelanceEscrow.sol` line by line (AI-written code). Pay special attention to `_executeRuling`, `_pay`, `claimMissedDeadline`, `anchorRoot`, `verifyRoot`.
- [ ] `npm run compile` and `npm test` locally — 58 passing.
- [ ] Confirm `.env` is not tracked: `git status` must not list it.

After deploying (Core Wallet on Fuji, test AVAX from the official faucet):
- [ ] 1. The contract appears on the explorer at the printed link.
- [ ] 2. Create a test escrow using distinct wallets for client, freelancer and 3 arbitrators.
- [ ] 3. Accept (freelancer), deposit (client), submit milestone 0 with a real anchored root (compute it with `shared/merkle.ts`).
- [ ] 4. Call `verifyRoot(recordId(id,1,0), root)` → true; with one changed byte → false.
- [ ] 5. Submit milestone 1, open a dispute, submit counter-evidence, have two arbitrators vote the same outcome.
- [ ] 6. Confirm payout amounts on the explorer match the ruling (Release / Refund / Split).
- [ ] Fill the deployment table at the top of this report.

---
**Phase 1 gate reached. Stopping here — the agent (Phase 2) and the dashboard are not started.**
