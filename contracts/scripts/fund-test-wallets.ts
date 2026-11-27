/**
 * Funds the 6 test wallets in root .env.test from the Fuji deployer wallet.
 * Enforces eth_chainId == 43113 before sending any transaction. Prints addresses & explorer links only.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import dotenv from "dotenv";
import { ethers } from "hardhat";

const ROOT = join(__dirname, "..", "..");
const ENV_TEST_PATH = join(ROOT, ".env.test");

async function main() {
  const chainHex = (await ethers.provider.send("eth_chainId", [])) as string;
  const chainId = parseInt(chainHex, 16);
  if (chainId !== 43113) {
    throw new Error(`ABORT: eth_chainId returned ${chainId} (${chainHex}); expected 43113 (Avalanche Fuji).`);
  }

  if (!existsSync(ENV_TEST_PATH)) {
    throw new Error(`Missing ${ENV_TEST_PATH}. Run gen-wallets.ts first.`);
  }
  const testEnv = dotenv.parse(readFileSync(ENV_TEST_PATH, "utf8"));
  const explorerBase = (process.env.EXPLORER_BASE_URL || testEnv.EXPLORER_BASE_URL || "https://testnet.snowtrace.io").replace(/\/+$/, "");

  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("DEPLOYER_PRIVATE_KEY is missing in contracts/.env.");

  const defaultAmt = ethers.parseEther(process.env.FUND_AMOUNT_AVAX || "0.5");
  const clientAmt = ethers.parseEther(process.env.CLIENT_FUND_AMOUNT_AVAX || "1.2");

  const targets: Array<{ name: string; address: string; targetWei: bigint }> = [
    { name: "client", address: new ethers.Wallet(testEnv.CLIENT_PRIVATE_KEY).address, targetWei: clientAmt },
    { name: "freelancer", address: new ethers.Wallet(testEnv.FREELANCER_PRIVATE_KEY).address, targetWei: defaultAmt },
    { name: "arbitrator1", address: new ethers.Wallet(testEnv.ARBITRATOR1_PRIVATE_KEY).address, targetWei: defaultAmt },
    { name: "arbitrator2", address: new ethers.Wallet(testEnv.ARBITRATOR2_PRIVATE_KEY).address, targetWei: defaultAmt },
    { name: "arbitrator3", address: new ethers.Wallet(testEnv.ARBITRATOR3_PRIVATE_KEY).address, targetWei: defaultAmt },
    { name: "agent", address: new ethers.Wallet(testEnv.AGENT_PRIVATE_KEY).address, targetWei: defaultAmt },
  ];

  const deployerBal = await ethers.provider.getBalance(deployer.address);
  let totalNeeded = 0n;
  const topUps: Array<{ name: string; address: string; sendWei: bigint }> = [];

  for (const t of targets) {
    const cur = await ethers.provider.getBalance(t.address);
    const diff = t.targetWei > cur ? t.targetWei - cur : 0n;
    topUps.push({ name: t.name, address: t.address, sendWei: diff });
    totalNeeded += diff;
  }

  const safetyGasReserve = ethers.parseEther("0.05");
  console.log(`Deployer: ${deployer.address} (balance: ${ethers.formatEther(deployerBal)} AVAX)`);
  console.log(`Total top-up needed: ${ethers.formatEther(totalNeeded)} AVAX (+ 0.05 AVAX deploy reserve)`);

  if (deployerBal < totalNeeded + safetyGasReserve) {
    throw new Error(
      `Deployer balance (${ethers.formatEther(deployerBal)} AVAX) is too low for funding (${ethers.formatEther(totalNeeded)} AVAX + reserve). ` +
        `Fund the deployer address shown above with test AVAX from the Fuji faucet https://build.avax.network/console/primary-network/faucet, then re-run.`
    );
  }

  for (const item of topUps) {
    if (item.sendWei === 0n) {
      console.log(`  [skip] ${item.name} (${item.address}) already funded`);
      continue;
    }
    const tx = await deployer.sendTransaction({ to: item.address, value: item.sendWei });
    await tx.wait(1);
    console.log(
      `  [funded] ${item.name} (${item.address}) +${ethers.formatEther(item.sendWei)} AVAX -> ${explorerBase}/tx/${tx.hash}`
    );
  }

  const remaining = await ethers.provider.getBalance(deployer.address);
  console.log(`Remaining deployer balance: ${ethers.formatEther(remaining)} AVAX`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
