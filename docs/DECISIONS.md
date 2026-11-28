# Design decisions (Phase 1)

Ambiguities in the Phase 1 prompt and how they were resolved (simplest safe option).

| # | Topic | Decision | Why |
|---|---|---|---|
| 1 | **`anchorRoot` signature** | **Deviation:** `anchorRoot(uint256 escrowId, uint8 index, bytes32 root) returns (bytes32 id)`; the contract derives `id = recordId(escrowId, AIActionLog, index)` itself. `verifyRoot(bytes32 id, bytes32 root)` and `getAnchor(bytes32 id)` are unchanged. | With a free-form `bytes32 id`, a compromised agent key could pre-anchor an id reserved for a party (e.g. `recordId(1, Delivery, 0)`). Anchors are write-once, so the freelancer's `submitMilestone` would revert forever and the client could then reclaim the funds via `claimMissedDeadline` — a fund-loss vector. Deriving the id on-chain confines the agent to its own namespace. **Phase 2 must call the 3-argument form.** |
| 2 | Escrow ids | Start at 1; `escrowCount()` = number created. `0` is never a valid id. | Lets `status == None` mean "does not exist". |
| 3 | Zero roots | All anchored roots must be non-zero (`ZeroRoot`). | A Merkle-spec root is never zero; zero is used to mean "no anchor". |
| 4 | Anchor existence | `verifyRoot` checks `anchoredBy != 0`, so `verifyRoot(unknownId, 0x0)` is `false`. | Prevents a false positive on empty storage. |
| 5 | Voting deadline | Set eagerly: at `openDispute` `votingOpensAt = evidenceDeadline`, `votingDeadline = votingOpensAt + votingWindow`; reset to `now`/`now + votingWindow` when both parties submit early, and again on re-vote. | Simpler than lazy initialization; same semantics. |
| 6 | Who can submit evidence | `submitEvidence` accepts either party but each side only once (the opener has already submitted, so effectively "the other party"). | Write-once per side, matches the anchor model. |
| 7 | Late milestone submission | Allowed after the deadline as long as the client has not called `claimMissedDeadline`. | Client keeps the choice; no funds can be frozen. |
| 8 | `claimMissedDeadline` result | All Pending milestones → Refunded; escrow → Completed if the freelancer was ever paid anything (`paidToFreelancer > 0`), else Cancelled. Does **not** increment `completedContracts`. | Matches the prompt; reputation shouldn't reward a missed deadline. |
| 9 | Reputation "won/lost" | Release → freelancer won, client lost. Refund → client won, freelancer lost. Split → neither (even though the odd wei goes to the client). | Prompt: freelancer wins iff > 50%. Using the outcome avoids the odd-wei edge case. |
| 10 | `milestonesPaid` / `totalEarned` | Incremented on approve, review-timeout claim, and any ruling where the freelancer receives > 0 (Release or Split). | Counts actual payouts. |
| 11 | `completedContracts` | +1 for both client and freelancer when every milestone is final via approve/claim/ruling. | Simple, symmetric. |
| 12 | `disputesOpened` | +1 for whoever opens the dispute. | — |
| 13 | Extra event `PaymentDeferred(to, amount)` | Emitted when a push payment fails and is credited to `pendingWithdrawals`. | Lets the UI tell the user to call `withdraw()`. Not a new feature, just observability. |
| 14 | `EscrowCreated` includes `arbitrators[3]` | Added to the event. | Arbitrators are not in `userEscrows`; the dashboard can discover their cases from logs. |
| 15 | `MilestoneReleased.reason` | `enum ReleaseReason { ClientApproved, ReviewTimeout }`. | Cheaper than a string. |
| 16 | `getVotes` | Returns `(Outcome[3] votes, uint8 round)` for the current round, indexed like `getArbitrators`. | Round number is needed to interpret cleared votes. |
| 17 | Plain AVAX transfers | No `receive`/`fallback`: direct sends revert. | Keeps the balance invariant exact. |
| 18 | Windows must be > 0 | Constructor reverts `InvalidWindow` on zero; zero agent reverts `ZeroAddress`. | Zero windows would break dispute timing. |
| 19 | Odd-wei Split | Freelancer gets `amount / 2`, client gets `amount - amount / 2` (client gets the extra wei). | As specified; no dust is lost. |
| 20 | Merkle: `"\n"` | One empty line, not zero lines. Only a zero-byte file has 0 lines. | Literal reading of "a file with zero characters has 0 lines" plus the normalization steps. |
| 21 | Merkle: lone `CR` | Kept as part of the line; only `CRLF` is normalized. | Prompt says convert `\r\n` only. |
| 22 | Merkle: hashing on bytes | Reference impl splits raw bytes, not decoded strings; BOM kept. | Guarantees byte-exact parity in Python/JS. |
| 23 | Hardhat version | Hardhat 2.x + toolbox 5 (CommonJS TypeScript). | Mature, matches the prompt's toolbox; Hardhat 3 changed the plugin model. |
| 24 | `evidenceWindow`-only dispute | If only the opener submits evidence, voting opens at `evidenceDeadline`. | As specified. |
| 25 | Testnet only | Config has `hardhat` and `fuji` only; `deploy.ts` refuses any other network. | Rule 3. |

# Design decisions (Phase 2)

| # | Topic | Decision | Why |
|---|---|---|---|
| 26 | **Adherence to 3-arg `anchorRoot` ABI** | `agent/app/chain.py` calls `anchorRoot(uint256 escrowId, uint8 index, bytes32 root)` rather than a 2-arg `(bytes32 id, bytes32 root)` form. | Phase 2 Rule 1 makes the deployed ABI (`shared/FreelanceEscrow.abi.json`) the source of truth; the 3-arg form prevents a compromised agent key from pre-anchoring party record IDs (Decision #1). |
| 27 | **Evidence & AI brief CID discovery** | Both `agent/app/chain.py` and `web/lib/chain.ts` resolve `evidenceClientCid`, `evidenceFreelancerCid`, and `briefCid` from chunked `EvidenceSubmitted` and `AIBriefAttached` logs starting at `deployBlock` (2,000-block chunks). | `Dispute` storage on-chain stores roots/booleans rather than CID strings to save gas, so event logs are the canonical CID source. |
| 28 | **LocalStorage working vs original** | `LocalStorage` writes immutable bytes to `originals/<sha256>` and mutable platform copies to `working/<sha256>`. | Mirrors how a centralized server could alter its working copy while `verifyRoot` against the on-chain root detects exact-line tampering. |
| 29 | **Pure `viem` Merkle in `/web`** | `web/lib/merkle.ts` implements `shared/MERKLE_SPEC.md` using only `viem` (`keccak256`, `encodeAbiParameters`, `concat`, `toBytes`). | Keeps `/web` on one chain library (`viem`) with zero `ethers` bundle overhead, while passing 100% of `shared/merkle.vectors.json`. |
| 30 | **Agent-free `/verify` route** | `/verify` runs Merkle hashing and `verifyRoot` / `getAnchor` in-browser against Fuji RPC without calling `/agent`. | Ensures trust verification works even if the local FastAPI agent is offline or blocked by HTTPS→localhost mixed-content rules. |
| 31 | **E2E fallback timing helper** | `scripts/e2e_lifecycle.py` uses `evm_increaseTime` when `chainId == 31337` and real `time.sleep` when `chainId == 43113` (for Fuji testing-profile windows). | Lets the exact same script run fast locally and run unmodified against Fuji testnet. |

# Design decisions (Fuji Launch & Audit)

| # | Topic | Decision | Why |
|---|---|---|---|
| 32 | **Groq live model catalog verification** | Added startup `models.list()` verification in `agent/app/groq_client.py` and surfaced the exact configured `provider` + `model` from `/health` so the dashboard never hardcodes a model name. Default in code and `.env.example` is `llama-3.3-70b-versatile`. | Ensures the UI always reflects the actual running Groq model and never drifts from `.env`. |
| 33 | **Fuji E2E wallet funding sizing** | Funded 6 generated test wallets from the `0.5 AVAX` deployer using `CLIENT_FUND_AMOUNT_AVAX=0.15` and `FUND_AMOUNT_AVAX=0.04` (total `0.35 AVAX`, leaving `~0.15 AVAX` for both deployments). | Fuji ACP-176 dynamic gas price was ~`0.00000016 gwei`, making deployments and transactions nearly free while staying within the `0.5 AVAX` faucet balance. |
| 34 | **Strict Fuji `43113` network guard** | Removed local `31337` branches from `/web`, `/agent`, `deploy.ts`, and `e2e_lifecycle.py`; every tx script checks `eth_chainId == 43113` directly. | Enforces hard rule #2 so no transaction can ever be sent to mainnet or an unintended RPC. |
| 35 | **MetaMask primary EIP-6963 discovery** | `pickPreferredProvider` prefers MetaMask (`io.metamask`), falling back to other EIP-6963 wallets, then `window.ethereum`. | Matches wallet decision while remaining compatible with Core Wallet and other EIP-6963 wallets. |

# Design decisions (Revision 1 — Contract v2 & Rebrand)

| # | Topic | Decision | Why |
|---|---|---|---|
| 36 | **Contract v2 bytecode size (`viaIR: true`, `runs: 50`)** | Enabled `viaIR: true` and `optimizer.runs = 50` in `contracts/hardhat.config.ts`, bringing deployed bytecode from `27,388` bytes down to `22,140` bytes (`2,436` bytes under the 24 KB limit). | Avoids splitting into a proxy or diamond while preserving all 15 Case Matrix paths, fee accounting, and Merkle anchors in a single verifiable contract. |
| 37 | **Delivery & Fix Request record index formula** | Delivery and `RevisionRequest` anchors use `index = milestoneIndex * 3 + revisionNumber` (`0..8`) with `maxRevisions = 2`. | Keeps write-once immutability for every initial delivery, fix request, and resubmission without colliding on `recordId`. |
| 38 | **Superseded v1 Vercel env auto-upgrade** | `web/lib/config.ts` detects blank or superseded v1 addresses (`0x1F89e348...` / `0x6305730e...`) and automatically defaults to the active v2 Main address (`0x51458d645b20C0e2AE427CE5F30371C86Cf301AC`, block `61755958`). | Guarantees the live Vercel dashboard immediately points to v2 on git push even before manual Vercel environment variable rotation. |
| 39 | **Arbitration fee rounding dust** | `arbPerVoter = (amount * arbitratorFeeBps / 10_000) / voterCount`; `arbDistributed = arbPerVoter * voterCount`; any 1–2 wei integer division remainder stays inside `net = amount - arbDistributed` and goes to the parties, never trapped in the contract. | Guarantees exact-wei conservation (`sum(payouts) == milestone.amount`) and zero stranded wei. |
| 40 | **Optional Keeper key separation** | `agent/app/keeper.py` refuses to enable when `KEEPER_PRIVATE_KEY` resolves to the same address as `AGENT_PRIVATE_KEY`. | Keeps the advisory AI signer strictly separated from permissionless liveness transactions. |

