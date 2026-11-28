import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "dotenv/config";

// Testnet only. Do NOT add mainnet networks to this file.
const pk = process.env.DEPLOYER_PRIVATE_KEY?.trim();
const validPk = pk && /^(0x)?[0-9a-fA-F]{64}$/.test(pk) ? (pk.startsWith("0x") ? pk : `0x${pk}`) : undefined;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 50 },
      viaIR: true,
      evmVersion: "paris",
    },
  },
  networks: {
    hardhat: {},
    fuji: {
      url: process.env.FUJI_RPC_URL || "https://api.avax-test.network/ext/bc/C/rpc",
      chainId: 43113,
      accounts: validPk ? [validPk] : [],
    },
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    outputFile: process.env.GAS_REPORT_FILE || undefined,
    noColors: !!process.env.GAS_REPORT_FILE,
    excludeContracts: ["MaliciousReceiver", "RevertingReceiver"],
  },
  // Optional source verification on the Fuji explorer (Routescan/Snowtrace-compatible API).
  etherscan: {
    apiKey: { fuji: process.env.SNOWTRACE_API_KEY || process.env.VERIFY_API_KEY || "verifyContract" },
    customChains: [
      {
        network: "fuji",
        chainId: 43113,
        urls: {
          apiURL: process.env.VERIFY_API_URL || "https://api.routescan.io/v2/network/testnet/evm/43113/etherscan",
          browserURL: process.env.EXPLORER_BASE_URL || "https://testnet.snowtrace.io",
        },
      },
    ],
  },
  sourcify: { enabled: false },
  mocha: { timeout: 120000 },
};

export default config;
