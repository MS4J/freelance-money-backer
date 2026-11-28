import { ethers, network } from "hardhat";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { exportAbi } from "./export-abi";

const FAUCET_MSG =
  "Fund the deployer address with test AVAX from the Fuji faucet " +
  "https://build.avax.network/console/primary-network/faucet, then re-run.";

function envInt(name: string, fallback: number, allowZero = false): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || (allowZero ? n < 0 : n <= 0)) {
    throw new Error(`${name} must be a valid integer, got "${raw}"`);
  }
  return n;
}

async function main() {
  if (network.name !== "fuji") {
    throw new Error(`Refusing to deploy to "${network.name}". Avalanche Fuji (chainId 43113) ONLY.`);
  }

  const chainHex = (await ethers.provider.send("eth_chainId", [])) as string;
  const chainId = parseInt(chainHex, 16);
  if (chainId !== 43113) {
    throw new Error(`ABORT: eth_chainId returned ${chainId} (${chainHex}); expected 43113 (Avalanche Fuji).`);
  }

  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new Error(`DEPLOYER_PRIVATE_KEY is missing or invalid. ${FAUCET_MSG}`);
  const deployer = signers[0];
  const balance = await ethers.provider.getBalance(deployer.address);
  if (balance === 0n) {
    throw new Error(`Deployer ${deployer.address} has zero Fuji balance. ${FAUCET_MSG}`);
  }

  const aiAgentRaw = process.env.AI_AGENT_ADDRESS?.trim();
  if (!aiAgentRaw || !ethers.isAddress(aiAgentRaw)) {
    throw new Error("AI_AGENT_ADDRESS is missing or invalid in contracts/.env.");
  }
  const aiAgent = ethers.getAddress(aiAgentRaw);
  if (aiAgent === ethers.ZeroAddress) throw new Error("AI_AGENT_ADDRESS cannot be zero address.");

  const treasuryRaw = (process.env.TREASURY_ADDRESS || deployer.address).trim();
  if (!ethers.isAddress(treasuryRaw)) {
    throw new Error("TREASURY_ADDRESS is invalid in contracts/.env.");
  }
  const treasury = ethers.getAddress(treasuryRaw);

  const explorerBase = (process.env.EXPLORER_BASE_URL || "https://testnet.snowtrace.io")
    .trim()
    .replace(/\/+$/, "");

  const isTestingProfile = (process.env.DEPLOY_PROFILE || "").trim().toLowerCase() === "testing";
  const DAY = 86400;
  const windows = isTestingProfile
    ? {
        accept: envInt("TEST_ACCEPT_WINDOW_SECONDS", 120),
        funding: envInt("TEST_FUNDING_WINDOW_SECONDS", 120),
        review: envInt("TEST_REVIEW_WINDOW_SECONDS", 120),
        revision: envInt("TEST_REVISION_WINDOW_SECONDS", 120),
        evidence: envInt("TEST_EVIDENCE_WINDOW_SECONDS", 90),
        voting: envInt("TEST_VOTING_WINDOW_SECONDS", 180),
        grace: envInt("TEST_GRACE_WINDOW_SECONDS", 120),
      }
    : {
        accept: envInt("ACCEPT_WINDOW_SECONDS", 7 * DAY),
        funding: envInt("FUNDING_WINDOW_SECONDS", 7 * DAY),
        review: envInt("REVIEW_WINDOW_SECONDS", 7 * DAY),
        revision: envInt("REVISION_WINDOW_SECONDS", 5 * DAY),
        evidence: envInt("EVIDENCE_WINDOW_SECONDS", 2 * DAY),
        voting: envInt("VOTING_WINDOW_SECONDS", 3 * DAY),
        grace: envInt("GRACE_WINDOW_SECONDS", 3 * DAY),
      };

  const maxRevisions = envInt("MAX_REVISIONS", 2, true);
  const arbitratorFeeBps = envInt("ARBITRATOR_FEE_BPS", 200, true);
  const platformFeeBps = envInt("PLATFORM_FEE_BPS", 50, true);

  console.log(`Product:  Freelance Money Backer (Contract v2)`);
  console.log(`Profile:  ${isTestingProfile ? "testing (deployment.testing.json)" : "main (deployment.json)"}`);
  console.log(`Network:  avalanche-fuji (eth_chainId=${chainId})`);
  console.log(`Deployer: ${deployer.address} (${ethers.formatEther(balance)} AVAX)`);
  console.log(`AI agent: ${aiAgent}`);
  console.log(`Treasury: ${treasury}`);
  console.log(`Windows:  ${JSON.stringify(windows)}`);
  console.log(`Fees:     arbitrator=${arbitratorFeeBps}bps, platform=${platformFeeBps}bps, maxRevisions=${maxRevisions}`);

  const preSendChain = parseInt((await ethers.provider.send("eth_chainId", [])) as string, 16);
  if (preSendChain !== 43113) {
    throw new Error(`ABORT pre-send: eth_chainId=${preSendChain}, expected 43113.`);
  }

  const factory = await ethers.getContractFactory("FreelanceEscrow");
  const contract = await factory.deploy(
    aiAgent,
    treasury,
    [
      windows.accept,
      windows.funding,
      windows.review,
      windows.revision,
      windows.evidence,
      windows.voting,
      windows.grace,
    ],
    maxRevisions,
    arbitratorFeeBps,
    platformFeeBps
  );
  const tx = contract.deploymentTransaction()!;
  console.log(`Deploy tx: ${tx.hash} — waiting for 2 confirmations...`);
  const receipt = await tx.wait(2);
  const address = await contract.getAddress();

  const deployment = {
    version: 2,
    product: "Freelance Money Backer",
    chainId: 43113,
    network: "avalanche-fuji",
    address,
    deployTxHash: tx.hash,
    deployBlock: receipt!.blockNumber,
    aiAgent,
    treasury,
    windows,
    maxRevisions,
    arbitratorFeeBps,
    platformFeeBps,
    explorerBase,
  };

  const shared = join(__dirname, "..", "..", "shared");
  mkdirSync(shared, { recursive: true });
  const targetFile = isTestingProfile ? "deployment.testing.json" : "deployment.json";
  writeFileSync(join(shared, targetFile), JSON.stringify(deployment, null, 2) + "\n");
  console.log(`Wrote shared/${targetFile}`);

  exportAbi();

  console.log(`\nContract v2: ${address}`);
  console.log(`Explorer (contract):  ${explorerBase}/address/${address}`);
  console.log(`Explorer (deploy tx): ${explorerBase}/tx/${tx.hash}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
