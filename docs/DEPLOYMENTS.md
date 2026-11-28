# Freelance Money Backer — Avalanche Fuji Deployments

All deployments are on **Avalanche Fuji C-Chain Testnet (`chainId 43113`, hex `0xA869`)**.

## Active Deployments (v2 — Revision 1)

| Profile | Status | Contract Address | Deploy Tx | Block | Windows (`accept/fund/review/rev/ev/vote/grace`) | Fees (`platform/arb`) | Explorer |
|---|---|---|---|---|---|---|---|
| **Main v2** (`shared/deployment.json`) | **ACTIVE** | `0x51458d645b20C0e2AE427CE5F30371C86Cf301AC` | `0x7671e6951e144d4b3259c62effe8412f60115607069e2b5cedaa09d23e2c6b56` | `#61755958` | `7d / 7d / 7d / 5d / 2d / 3d / 3d` | `0.5% (50 bps) / 2.0% (200 bps)` | [View on Snowtrace](https://testnet.snowtrace.io/address/0x51458d645b20C0e2AE427CE5F30371C86Cf301AC) |
| **Testing v2** (`shared/deployment.testing.json`) | **ACTIVE (E2E)** | `0xD8f4E6003EA36618b6cB12A5D9b49307b0c3e071` | `0x85df0311f3cacc2204770e61ef5dbaa1b17f618476134b2dd9c966eaa8846e84` | Fuji | `120s / 120s / 120s / 120s / 90s / 180s / 120s` | `0.5% (50 bps) / 2.0% (200 bps)` | [View on Snowtrace](https://testnet.snowtrace.io/address/0xD8f4E6003EA36618b6cB12A5D9b49307b0c3e071) |

- **Authorized `aiAgent()`:** `0x3275F9E242cB235759AF9Cd3E3051607546CE7aA` ([Snowtrace](https://testnet.snowtrace.io/address/0x3275F9E242cB235759AF9Cd3E3051607546CE7aA))
- **Protocol `treasury()`:** `0xa7670bB61737cdFe5B2Fb924F8311179F842Cc44` ([Snowtrace](https://testnet.snowtrace.io/address/0xa7670bB61737cdFe5B2Fb924F8311179F842Cc44))
- **Max revisions per milestone:** `2`
- **Compiler settings:** Solidity `0.8.24`, Optimizer enabled (`runs: 50`), `viaIR: true`, EVM `paris` (deployed runtime size: `22,140` bytes).

---

## Superseded Deployments (v1 — Historical Only)

> **Do not create new escrows on v1.** Kept on-chain for audit history only.

| Profile | Status | Contract Address | Deploy Tx | Block | Explorer |
|---|---|---|---|---|---|
| Main v1 | **SUPERSEDED** | `0x1F89e34895fE620936aA5B2a46A833978A205b49` | `0x95b709a1776297651f9bddc3a79518911b70f35dc99be44c5bb3a7a92884322d` | `#61736810` | [Snowtrace](https://testnet.snowtrace.io/address/0x1F89e34895fE620936aA5B2a46A833978A205b49) |
| Testing v1 | **SUPERSEDED** | `0x6305730e8f2F2d3116465b08F5F38d5EC841cB0f` | `0xd55f4370d10d5ca07317cc9c1a4cc378b6b9423c87b58e3e00df2abf36075c30` | `#61736824` | [Snowtrace](https://testnet.snowtrace.io/address/0x6305730e8f2F2d3116465b08F5F38d5EC841cB0f) |
