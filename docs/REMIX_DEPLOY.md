# Remix fallback deploy (Fuji, Core Wallet)

Use this if the Hardhat deploy path is unavailable. Testnet only.

1. In `/contracts`, run `npm install` then `npm run flatten`. This writes
   `contracts/FreelanceEscrow.flat.sol` (one SPDX header, OpenZeppelin inlined).
   Alternatively paste `contracts/contracts/FreelanceEscrow.sol` as is — Remix resolves
   `@openzeppelin/contracts/...` imports from npm (v5.x).
2. Open https://remix.ethereum.org, create `FreelanceEscrow.flat.sol`, paste the file contents.
3. **Solidity compiler** tab: compiler `0.8.24`, *Advanced configurations* → Optimization **on**,
   runs **200**, EVM version **paris**. Compile `FreelanceEscrow`.
4. In Core Wallet, switch to **Avalanche Fuji (C-Chain)** and make sure the account has test AVAX from
   the official Fuji faucet.
5. **Deploy & run** tab: Environment **"Injected Provider - Core"**. Confirm Remix shows
   **chainId 43113**. If it shows anything else, stop.
6. Contract: `FreelanceEscrow`. Constructor arguments, in order:
   - `aiAgent_` — the AI agent's public address
   - `reviewWindow_` — e.g. `604800` (7 d) or `300` for the testing profile
   - `evidenceWindow_` — `172800` (2 d) or `120`
   - `votingWindow_` — `259200` (3 d) or `600`
   - `gracePeriod_` — `259200` (3 d) or `300`
7. Click **Deploy**, confirm in Core Wallet, wait for the transaction to be mined.
8. Copy the deployed address into `shared/deployment.json` (`address`). Also fill in **by hand**:
   `deployTxHash` (from the Remix console / Core activity), `deployBlock` (block number shown on the
   explorer for that tx), `aiAgent`, `windows`, and `explorerBase`. Remove the `_status` field.
9. Export the ABI: Solidity compiler tab → **ABI** button (copies to clipboard) → save as
   `shared/FreelanceEscrow.abi.json` (the JSON array only). Or run `npm run export-abi` in
   `/contracts`, which produces the identical ABI from the same source.
10. Open `<EXPLORER_BASE_URL>/address/<address>` and confirm the contract exists. Optionally verify
    the source with the flat file and the same compiler settings.
