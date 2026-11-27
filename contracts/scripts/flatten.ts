/**
 * Produces FreelanceEscrow.flat.sol with a single SPDX header for the Remix fallback.
 * Run: npm run flatten
 */
import { execSync } from "child_process";
import { writeFileSync } from "fs";
import { join } from "path";

const raw = execSync("npx hardhat flatten contracts/FreelanceEscrow.sol", {
  cwd: join(__dirname, ".."),
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
});
const body = raw
  .split(/\r?\n/)
  .filter((l) => !/^\s*\/\/\s*SPDX-License-Identifier:/.test(l))
  .filter((l) => !/^\s*\/\/ Sources flattened with hardhat/.test(l))
  .join("\n")
  .replace(/^\s+/, "");
const out = join(__dirname, "..", "FreelanceEscrow.flat.sol");
writeFileSync(out, "// SPDX-License-Identifier: MIT\n" + body);
console.log(`Wrote ${out}`);
