"""End-to-end integration test against Avalanche Fuji (chainId 43113) + live Groq FastAPI agent.

Covers all 4 required scenarios:
  1. Happy path (main contract): create -> accept -> deposit -> submit/approve M0..M2 -> Completed & reputation.
  2. Dispute path (main contract): M1 disputed -> both evidences -> LIVE Groq /analyze -> 2-of-3 Release -> 3rd voter locked out.
  3. Tamper path (main contract): direct disk edit on working copy -> /verify + direct Merkle report exact tampered line.
  4. Tie + fallback path (testing-profile contract in shared/deployment.testing.json):
     3 different votes -> Round 2 (ReVoteRequired) -> wait past votingDeadline -> executeFallback 50/50 split.

Prints Snowtrace explorer links for every transaction and total AVAX spent.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx
import requests
from dotenv import load_dotenv
from eth_account import Account
from web3 import Web3
from web3.exceptions import ContractLogicError, Web3RPCError

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "agent"))

from app.merkle import locate_tamper  # noqa: E402

FAUCET_URL = "https://build.avax.network/console/primary-network/faucet"


def _req_env(name: str) -> str:
    val = os.getenv(name, "").strip()
    if not val:
        raise RuntimeError(f"Missing required env var {name} in .env.test")
    return val


def _b32(hex_str: str) -> bytes:
    s = hex_str[2:] if hex_str.startswith(("0x", "0X")) else hex_str
    return bytes.fromhex(s)


def _resolve(raw: str) -> Path:
    p = Path(raw)
    return p if p.is_absolute() else (ROOT_DIR / p).resolve()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", choices=["all", "4"], default="all")
    cli_args = parser.parse_args()

    env_test = ROOT_DIR / ".env.test"
    if env_test.exists():
        load_dotenv(env_test, override=False)

    rpc_url = os.getenv("E2E_RPC_URL", "https://api.avax-test.network/ext/bc/C/rpc").strip()
    agent_url = os.getenv("AGENT_URL", "http://127.0.0.1:8000").rstrip("/")
    explorer_base = os.getenv("EXPLORER_BASE_URL", "https://testnet.snowtrace.io").rstrip("/")
    dep_path = _resolve(os.getenv("DEPLOYMENT_PATH", "shared/deployment.json"))
    test_dep_path = _resolve(os.getenv("TESTING_DEPLOYMENT_PATH", "shared/deployment.testing.json"))
    abi_path = _resolve(os.getenv("ABI_PATH", "shared/FreelanceEscrow.abi.json"))
    local_store_dir = _resolve(os.getenv("LOCAL_STORAGE_DIR", "agent/.local_store"))

    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    chain_id = int(w3.eth.chain_id)
    if chain_id != 43113:
        raise RuntimeError(
            f"ABORT: RPC eth_chainId returned {chain_id}; expected 43113 (Avalanche Fuji ONLY)."
        )

    dep = json.loads(dep_path.read_text(encoding="utf-8"))
    test_dep = json.loads(test_dep_path.read_text(encoding="utf-8"))
    abi = json.loads(abi_path.read_text(encoding="utf-8"))

    main_addr = Web3.to_checksum_address(dep["address"])
    testing_addr = Web3.to_checksum_address(test_dep["address"])
    contract = w3.eth.contract(address=main_addr, abi=abi)
    test_contract = w3.eth.contract(address=testing_addr, abi=abi)

    client_acc = Account.from_key(_req_env("CLIENT_PRIVATE_KEY"))
    fl_acc = Account.from_key(_req_env("FREELANCER_PRIVATE_KEY"))
    arb_accs = [
        Account.from_key(_req_env("ARBITRATOR1_PRIVATE_KEY")),
        Account.from_key(_req_env("ARBITRATOR2_PRIVATE_KEY")),
        Account.from_key(_req_env("ARBITRATOR3_PRIVATE_KEY")),
    ]
    agent_acc = Account.from_key(_req_env("AGENT_PRIVATE_KEY"))
    all_accs = [client_acc, fl_acc, *arb_accs, agent_acc]

    # Pre-flight balance check
    min_client = Web3.to_wei(0.05, "ether")
    min_other = Web3.to_wei(0.01, "ether")
    low: list[str] = []
    start_balances: dict[str, int] = {}
    for acc in all_accs:
        bal = int(w3.eth.get_balance(acc.address))
        start_balances[acc.address] = bal
        req = min_client if acc.address == client_acc.address else min_other
        if bal < req:
            low.append(f"{acc.address} ({Web3.from_wei(bal, 'ether')} AVAX < {Web3.from_wei(req, 'ether')} AVAX)")
    if low:
        raise RuntimeError(
            "Insufficient Fuji test AVAX in wallets:\n  "
            + "\n  ".join(low)
            + f"\nFund the deployer from {FAUCET_URL} and run fund-test-wallets.ts."
        )

    tx_links: list[tuple[str, str]] = []
    total_gas_spent_wei = 0

    def rpc_retry(fn: Any) -> Any:
        for attempt in range(6):
            try:
                return fn()
            except requests.exceptions.HTTPError as exc:
                if exc.response is not None and exc.response.status_code == 429 and attempt < 5:
                    wait = 2 * (attempt + 1)
                    print(f"  [rpc 429 backoff] sleeping {wait}s...", flush=True)
                    time.sleep(wait)
                    continue
                raise

    def send_tx(account: Any, fn_call: Any, label: str, value: int = 0) -> Any:
        nonlocal total_gas_spent_wei
        time.sleep(1.0)
        nonce = rpc_retry(lambda: w3.eth.get_transaction_count(account.address, "pending"))
        est = rpc_retry(lambda: fn_call.estimate_gas({"from": account.address, "value": value}))
        gp = max(int(rpc_retry(lambda: w3.eth.gas_price) * 1.15), 1)
        tx = fn_call.build_transaction(
            {
                "from": account.address,
                "value": value,
                "nonce": nonce,
                "chainId": 43113,
                "gas": int(est * 1.25) + 20000,
                "gasPrice": gp,
            }
        )
        signed = account.sign_transaction(tx)
        raw = getattr(signed, "raw_transaction", None) or signed.rawTransaction
        h = rpc_retry(lambda: w3.eth.send_raw_transaction(raw))
        receipt = rpc_retry(lambda: w3.eth.wait_for_transaction_receipt(h, timeout=180))
        assert int(receipt["status"]) == 1, f"{label} reverted"
        eff_price = int(receipt.get("effectiveGasPrice") or gp)
        total_gas_spent_wei += int(receipt["gasUsed"]) * eff_price
        hx = "0x" + h.hex() if not h.hex().startswith("0x") else h.hex()
        url = f"{explorer_base}/tx/{hx}"
        tx_links.append((label, url))
        print(f"  [tx] {label}: {url}", flush=True)
        return receipt

    def prepare(http: httpx.Client, text: str, label: str) -> dict[str, Any]:
        r = http.post(f"{agent_url}/records/prepare", json={"text": text, "label": label})
        r.raise_for_status()
        return r.json()

    with httpx.Client(timeout=120.0) as http:
        health = http.get(f"{agent_url}/health")
        health.raise_for_status()
        hjson = health.json()
        assert hjson["ok"] and hjson["agentIsAuthorized"], f"Agent unhealthy: {hjson}"
        assert hjson["chainId"] == 43113, f"Agent not on Fuji 43113: {hjson}"
        assert hjson["groqMode"] == "live", f"Expected live Groq mode, got: {hjson}"
        print(f"Agent health OK (Fuji 43113, live Groq {hjson.get('groqModel')}): {hjson}", flush=True)

        amounts = [Web3.to_wei(0.002, "ether"), Web3.to_wei(0.004, "ether"), Web3.to_wei(0.004, "ether")]
        total = sum(amounts)
        arbs = [a.address for a in arb_accs]

        # ------------------------------------------------------------------
        # Scenario 1: Happy path on main Fuji contract
        # ------------------------------------------------------------------
        if cli_args.scenario == "all":
          print(f"\n=== Scenario 1: Happy Path (main contract {main_addr}) ===", flush=True)
          now = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
          deadlines = [now + 86400, now + 172800, now + 259200]
          spec = prepare(http, "# Happy Spec\nLine 2: Build API\nLine 3: Write tests", "fuji-s1-spec")
          fl_stats_before = rpc_retry(lambda: contract.functions.getProfileStats(fl_acc.address).call())

          send_tx(
              client_acc,
              contract.functions.createContract(
                  fl_acc.address, arbs, _b32(spec["root"]), spec["cid"], amounts, deadlines
              ),
              "S1 createContract",
          )
          e1_id = rpc_retry(lambda: contract.functions.escrowCount().call())
          send_tx(fl_acc, contract.functions.acceptContract(e1_id), "S1 acceptContract")
          send_tx(client_acc, contract.functions.depositFunds(e1_id), "S1 depositFunds", value=total)

          for m_idx in range(3):
              deliv = prepare(http, f"Milestone {m_idx} delivered on Fuji\nAll checks passed", f"fuji-s1-m{m_idx}")
              send_tx(
                  fl_acc,
                  contract.functions.submitMilestone(e1_id, m_idx, deliv["cid"], _b32(deliv["root"])),
                  f"S1 submitMilestone({m_idx})",
              )
              bal_before = rpc_retry(lambda: w3.eth.get_balance(fl_acc.address))
              send_tx(client_acc, contract.functions.approveMilestone(e1_id, m_idx), f"S1 approveMilestone({m_idx})")
              bal_after = rpc_retry(lambda: w3.eth.get_balance(fl_acc.address))
              assert bal_after - bal_before == amounts[m_idx], "Freelancer payout mismatch"

          esc1 = rpc_retry(lambda: contract.functions.getEscrow(e1_id).call())
          assert esc1[3] == 4, f"Expected Completed (4), got {esc1[3]}"
          fl_stats_after = rpc_retry(lambda: contract.functions.getProfileStats(fl_acc.address).call())
          assert fl_stats_after[0] == fl_stats_before[0] + 1
          assert fl_stats_after[1] == fl_stats_before[1] + 3
          assert fl_stats_after[5] == fl_stats_before[5] + total
          print(f"Scenario 1 PASSED (escrowId={e1_id}).", flush=True)

          # ------------------------------------------------------------------
          # Scenario 2: Dispute + LIVE Groq brief + 2-of-3 Release on main contract
          # ------------------------------------------------------------------
          print("\n=== Scenario 2: Dispute + LIVE Groq Brief + 2-of-3 Release ===", flush=True)
          now = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
          spec2 = prepare(
              http,
              "# Fuji Dispute Spec\nC1: Deliver responsive dashboard\nC2: Include MetaMask switch button",
              "fuji-s2-spec",
          )
          send_tx(
              client_acc,
              contract.functions.createContract(
                  fl_acc.address, arbs, _b32(spec2["root"]), spec2["cid"], amounts, [now + 86400, now + 172800, now + 259200]
              ),
              "S2 createContract",
          )
          e2_id = rpc_retry(lambda: contract.functions.escrowCount().call())
          send_tx(fl_acc, contract.functions.acceptContract(e2_id), "S2 acceptContract")
          send_tx(client_acc, contract.functions.depositFunds(e2_id), "S2 depositFunds", value=total)

          d0 = prepare(http, "M0 architecture delivered", "fuji-s2-m0")
          send_tx(fl_acc, contract.functions.submitMilestone(e2_id, 0, d0["cid"], _b32(d0["root"])), "S2 submit M0")
          send_tx(client_acc, contract.functions.approveMilestone(e2_id, 0), "S2 approve M0")

          d1 = prepare(http, "Dashboard deployed to Fuji\nMetaMask switch button included in Navbar\nAll tests green", "fuji-s2-m1")
          send_tx(fl_acc, contract.functions.submitMilestone(e2_id, 1, d1["cid"], _b32(d1["root"])), "S2 submit M1")
          ev_c = prepare(http, "Client claim: could not find switch button on narrow screen", "fuji-s2-ev-client")
          send_tx(client_acc, contract.functions.openDispute(e2_id, 1, ev_c["cid"], _b32(ev_c["root"])), "S2 openDispute M1")
          ev_f = prepare(http, "Freelancer rebuttal: switch button is visible in Navbar and tested", "fuji-s2-ev-fl")
          send_tx(fl_acc, contract.functions.submitEvidence(e2_id, 1, ev_f["cid"], _b32(ev_f["root"])), "S2 submitEvidence M1")

          an_resp = http.post(f"{agent_url}/disputes/{e2_id}/1/analyze")
          an_resp.raise_for_status()
          an = an_resp.json()
          print(f"  [LIVE GROQ] recommendation={an['recommendation']} briefCid={an['briefCid']}", flush=True)
          print(f"  [tx] S2 attachAIBrief: {explorer_base}/tx/{an['attachTxHash']}", flush=True)
          print(f"  [tx] S2 anchorRoot(actionLog): {explorer_base}/tx/{an['anchorTxHash']}", flush=True)
          tx_links.append(("S2 attachAIBrief", f"{explorer_base}/tx/{an['attachTxHash']}"))
          tx_links.append(("S2 anchorRoot(actionLog)", f"{explorer_base}/tx/{an['anchorTxHash']}"))

          brief_rec_id = rpc_retry(lambda: contract.functions.recordId(e2_id, 4, 1).call())
          log_rec_id = rpc_retry(lambda: contract.functions.recordId(e2_id, 5, 1).call())
          assert rpc_retry(lambda: contract.functions.verifyRoot(brief_rec_id, _b32(an["briefRoot"])).call())
          assert rpc_retry(lambda: contract.functions.verifyRoot(log_rec_id, _b32(an["actionLogRoot"])).call())

          fl_before = rpc_retry(lambda: w3.eth.get_balance(fl_acc.address))
          send_tx(arb_accs[0], contract.functions.castVote(e2_id, 1, 1), "S2 arb1 Release")
          send_tx(arb_accs[1], contract.functions.castVote(e2_id, 1, 1), "S2 arb2 Release")
          assert rpc_retry(lambda: w3.eth.get_balance(fl_acc.address)) - fl_before == amounts[1]

          locked_out = False
          try:
              contract.functions.castVote(e2_id, 1, 2).estimate_gas({"from": arb_accs[2].address})
          except (ContractLogicError, Web3RPCError, ValueError):
              locked_out = True
          assert locked_out, "Third arbitrator should be locked out after ruling"
          print(f"Scenario 2 PASSED (escrowId={e2_id}).", flush=True)

          # ------------------------------------------------------------------
          # Scenario 3: Tamper path (direct disk mutation -> /verify + direct Merkle)
          # ------------------------------------------------------------------
          print("\n=== Scenario 3: Tamper Detection (Exact Line) ===", flush=True)
          if not d1["cid"].startswith("local:"):
              raise RuntimeError("Scenario 3 requires local storage mode to mutate working copy directly.")
          digest = d1["cid"].split(":")[1]
          working_file = local_store_dir / "working" / digest
          manifest_file = local_store_dir / "manifests" / f"{digest}.json"
          original_bytes = working_file.read_bytes()
          try:
              working_file.write_bytes(
                  b"Dashboard deployed to Fuji\nTAMPERED LINE TWO\nAll tests green"
              )
              v_resp = http.post(f"{agent_url}/verify", json={"escrowId": e2_id, "kind": 1, "index": 1})
              v_resp.raise_for_status()
              vj = v_resp.json()
              assert vj["verified"] is False and vj["line"] == 2, f"Unexpected /verify result: {vj}"

              on_chain_root = (
                  "0x"
                  + rpc_retry(lambda: contract.functions.getAnchor(contract.functions.recordId(e2_id, 1, 1).call()).call())[0].hex()
              )
              man = json.loads(manifest_file.read_text(encoding="utf-8"))
              direct_loc = locate_tamper(working_file.read_bytes(), man, on_chain_root)
              assert direct_loc["status"] == "tampered" and direct_loc["firstDifferingLine"] == 2
              print("Scenario 3 PASSED (both /verify and direct Merkle report line 2 tampered).", flush=True)
          finally:
              working_file.write_bytes(original_bytes)

        # ------------------------------------------------------------------
        # Scenario 4: Tie -> Re-Vote -> Fallback 50/50 on testing-profile contract
        # ------------------------------------------------------------------
        print(f"\n=== Scenario 4: Tie -> Re-Vote -> Fallback 50/50 (testing contract {testing_addr}) ===", flush=True)
        now = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
        s4 = prepare(http, "# Tie Spec\nDeliverable check", "fuji-s4-spec")
        send_tx(
            client_acc,
            test_contract.functions.createContract(
                fl_acc.address, arbs, _b32(s4["root"]), s4["cid"], amounts, [now + 3600, now + 7200, now + 10800]
            ),
            "S4 createContract (testing)",
        )
        e4_id = rpc_retry(lambda: test_contract.functions.escrowCount().call())
        send_tx(fl_acc, test_contract.functions.acceptContract(e4_id), "S4 acceptContract")
        send_tx(client_acc, test_contract.functions.depositFunds(e4_id), "S4 depositFunds", value=total)

        d4 = prepare(http, "Tie deliverable", "fuji-s4-m0")
        send_tx(fl_acc, test_contract.functions.submitMilestone(e4_id, 0, d4["cid"], _b32(d4["root"])), "S4 submit M0")
        ev4c = prepare(http, "Client dispute", "fuji-s4-evc")
        send_tx(client_acc, test_contract.functions.openDispute(e4_id, 0, ev4c["cid"], _b32(ev4c["root"])), "S4 openDispute M0")
        ev4f = prepare(http, "Freelancer evidence", "fuji-s4-evf")
        send_tx(fl_acc, test_contract.functions.submitEvidence(e4_id, 0, ev4f["cid"], _b32(ev4f["root"])), "S4 submitEvidence M0")

        send_tx(arb_accs[0], test_contract.functions.castVote(e4_id, 0, 1), "S4 R1 arb1 Release")
        send_tx(arb_accs[1], test_contract.functions.castVote(e4_id, 0, 2), "S4 R1 arb2 Refund")
        send_tx(arb_accs[2], test_contract.functions.castVote(e4_id, 0, 3), "S4 R1 arb3 Split")
        disp4 = rpc_retry(lambda: test_contract.functions.getDispute(e4_id, 0).call())
        assert disp4[1] == 2, f"Expected round 2 after 3-way split, got {disp4[1]}"

        voting_deadline = int(disp4[3])
        while True:
            latest_ts = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
            rem = voting_deadline - latest_ts
            if rem < 0:
                break
            sleep_chunk = min(45, rem + 4)
            print(f"  Waiting for Fuji Round-2 votingDeadline ({rem}s remaining)...", flush=True)
            time.sleep(sleep_chunk)

        fl_before4 = rpc_retry(lambda: w3.eth.get_balance(fl_acc.address))
        cl_before4 = rpc_retry(lambda: w3.eth.get_balance(client_acc.address))
        send_tx(arb_accs[0], test_contract.functions.executeFallback(e4_id, 0), "S4 executeFallback")
        assert rpc_retry(lambda: w3.eth.get_balance(fl_acc.address)) - fl_before4 == amounts[0] // 2
        assert rpc_retry(lambda: w3.eth.get_balance(client_acc.address)) - cl_before4 == amounts[0] - (amounts[0] // 2)
        print(f"Scenario 4 PASSED (testing escrowId={e4_id}).", flush=True)

    end_total = sum(int(w3.eth.get_balance(a.address)) for a in all_accs)
    start_total = sum(start_balances.values())
    net_spent_wei = max(0, start_total - end_total)
    print(f"\nAll 4 Fuji E2E scenarios PASSED ({len(tx_links)} transactions).", flush=True)
    print(f"Total AVAX spent across all 6 wallets (incl. locked M2/M3 on S2/S4 + gas): {Web3.from_wei(net_spent_wei, 'ether')} AVAX", flush=True)
    print(f"Gas spent on party/arbitrator txs: {Web3.from_wei(total_gas_spent_wei, 'ether')} AVAX", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
