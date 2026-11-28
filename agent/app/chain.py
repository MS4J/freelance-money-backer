"""Web3.py chain client for reading FreelanceEscrow v2 state and sending agent-signed transactions."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from eth_account import Account
from web3 import Web3
from web3.exceptions import Web3RPCError


def _to_hex32(val: bytes | str) -> str:
    if isinstance(val, bytes):
        return "0x" + val.hex()
    s = val.lower()
    return s if s.startswith("0x") else "0x" + s


def _to_bytes32(val: str) -> bytes:
    s = val[2:] if val.startswith(("0x", "0X")) else val
    if len(s) != 64:
        raise ValueError(f"Expected 32-byte hex string, got length {len(s)}")
    return bytes.fromhex(s)


class ChainClient:
    """Thread-safe web3.py wrapper restricted to reads + `attachAIBrief` + `anchorRoot`."""

    LOG_CHUNK_SIZE = 100

    def __init__(
        self,
        rpc_url: str,
        contract_address: str,
        abi_path: Path,
        agent_private_key: str,
        chain_id: int,
        deploy_block: int = 0,
    ) -> None:
        self.w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
        self.chain_id = chain_id
        self.deploy_block = max(0, int(deploy_block))
        self.contract_address = Web3.to_checksum_address(contract_address)
        abi = json.loads(abi_path.read_text(encoding="utf-8"))
        self.contract = self.w3.eth.contract(address=self.contract_address, abi=abi)
        self._account = Account.from_key(agent_private_key)
        self.agent_address: str = self._account.address
        self._tx_lock = threading.Lock()
        self._next_nonce: int | None = None

    def get_chain_id(self) -> int:
        return int(self.w3.eth.chain_id)

    def get_ai_agent(self) -> str:
        return Web3.to_checksum_address(self.contract.functions.aiAgent().call())

    def get_balance_wei(self, address: str | None = None) -> int:
        addr = Web3.to_checksum_address(address or self.agent_address)
        return int(self.w3.eth.get_balance(addr))

    def record_id(self, escrow_id: int, kind: int, index: int) -> str:
        raw = self.contract.functions.recordId(int(escrow_id), int(kind), int(index)).call()
        return _to_hex32(raw)

    def verify_root(self, rec_id: str, root: str) -> bool:
        return bool(
            self.contract.functions.verifyRoot(_to_bytes32(rec_id), _to_bytes32(root)).call()
        )

    def get_anchor(self, rec_id: str) -> dict[str, Any]:
        root, anchored_by, ts = self.contract.functions.getAnchor(_to_bytes32(rec_id)).call()
        return {
            "root": _to_hex32(root),
            "anchoredBy": anchored_by,
            "timestamp": int(ts),
        }

    def get_escrow(self, escrow_id: int) -> dict[str, Any]:
        e = self.contract.functions.getEscrow(int(escrow_id)).call()
        return {
            "client": e[0],
            "freelancer": e[1],
            "arbitrators": list(e[2]),
            "status": int(e[3]),
            "totalAmount": int(e[4]),
            "paidToFreelancer": int(e[5]),
            "specCid": e[6],
            "createdAt": int(e[7]),
            "acceptedAt": int(e[8]) if len(e) > 8 else 0,
            "fundedAt": int(e[9]) if len(e) > 9 else 0,
            "mutualCancelProposer": e[10] if len(e) > 10 else "0x0000000000000000000000000000000000000000",
        }

    def get_milestone(self, escrow_id: int, index: int) -> dict[str, Any]:
        m = self.contract.functions.getMilestone(int(escrow_id), int(index)).call()
        return {
            "amount": int(m[0]),
            "deadline": int(m[1]),
            "submittedAt": int(m[2]),
            "status": int(m[3]),
            "deliverableCid": m[4],
            "revisionCount": int(m[5]) if len(m) > 5 else 0,
            "revisionDeadline": int(m[6]) if len(m) > 6 else 0,
        }

    def get_dispute(self, escrow_id: int, index: int) -> dict[str, Any]:
        d = self.contract.functions.getDispute(int(escrow_id), int(index)).call()
        return {
            "opener": d[0],
            "round": int(d[1]),
            "votingOpensAt": int(d[2]),
            "votingDeadline": int(d[3]),
            "evidenceDeadline": int(d[4]),
            "evidenceClientSubmitted": bool(d[5]),
            "evidenceFreelancerSubmitted": bool(d[6]),
            "aiBriefAttached": bool(d[7]),
            "recommendation": int(d[8]),
            "votes": [int(v) for v in d[9]],
            "outcomeExecuted": bool(d[10]),
            "finalOutcome": int(d[11]),
        }

    def _get_logs_chunked(self, event_obj: Any, argument_filters: dict[str, Any]) -> list[Any]:
        latest = int(self.w3.eth.block_number)
        start = self.deploy_block
        if latest < start:
            return []
        out: list[Any] = []
        cur = start
        while cur <= latest:
            end = min(latest, cur + self.LOG_CHUNK_SIZE - 1)
            logs = event_obj.get_logs(
                from_block=cur,
                to_block=end,
                argument_filters=argument_filters,
            )
            out.extend(logs)
            cur = end + 1
        return out

    def get_evidence_and_brief_cids(self, escrow_id: int, index: int) -> dict[str, Any]:
        """Resolve evidence, brief, delivery version history, and revision request CIDs for (escrowId, milestone)."""
        escrow = self.get_escrow(escrow_id)
        client_addr = escrow["client"].lower()
        freelancer_addr = escrow["freelancer"].lower()

        client_ev_cid: str | None = None
        freelancer_ev_cid: str | None = None
        brief_cid: str | None = None
        deliveries_by_rev: dict[int, str] = {}
        revisions_by_num: dict[int, str] = {}

        # Fast path: Routescan Fuji logs API
        try:
            import httpx

            topic1 = f"0x{int(escrow_id):064x}"
            resp = httpx.get(
                "https://api.routescan.io/v2/network/testnet/evm/43113/etherscan/api",
                params={
                    "module": "logs",
                    "action": "getLogs",
                    "fromBlock": str(self.deploy_block),
                    "toBlock": "latest",
                    "address": self.contract_address,
                    "topic1": topic1,
                },
                timeout=15.0,
            )
            if resp.status_code == 200:
                items = resp.json().get("result")
                if isinstance(items, list):
                    ev_abi = self.contract.events.EvidenceSubmitted()
                    br_abi = self.contract.events.AIBriefAttached()
                    sub_abi = self.contract.events.MilestoneSubmitted()
                    rev_abi = self.contract.events.RevisionRequested()
                    for raw in items:
                        log_obj = {
                            "address": self.contract_address,
                            "topics": [bytes.fromhex(t[2:]) for t in raw["topics"]],
                            "data": raw["data"],
                            "blockNumber": int(raw["blockNumber"], 16),
                            "transactionHash": bytes.fromhex(raw["transactionHash"][2:]),
                            "transactionIndex": 0,
                            "blockHash": b"\x00" * 32,
                            "logIndex": int(raw.get("logIndex", "0x0"), 16)
                            if raw.get("logIndex", "0x") != "0x"
                            else 0,
                        }
                        for abi_ev, tag in (
                            (ev_abi, "ev"),
                            (br_abi, "br"),
                            (sub_abi, "sub"),
                            (rev_abi, "rev"),
                        ):
                            try:
                                dec = abi_ev.process_log(log_obj)
                                if int(dec["args"]["index"]) != int(index):
                                    break
                                if tag == "ev":
                                    party = str(dec["args"]["party"]).lower()
                                    if party == client_addr:
                                        client_ev_cid = str(dec["args"]["evidenceCid"])
                                    elif party == freelancer_addr:
                                        freelancer_ev_cid = str(dec["args"]["evidenceCid"])
                                elif tag == "br":
                                    brief_cid = str(dec["args"]["briefCid"])
                                elif tag == "sub":
                                    rev_num = int(dec["args"].get("revisionNumber", 0))
                                    deliveries_by_rev[rev_num] = str(dec["args"]["deliverableCid"])
                                elif tag == "rev":
                                    rev_num = int(dec["args"]["revisionNumber"])
                                    revisions_by_num[rev_num] = str(dec["args"]["reasonCid"])
                                break
                            except Exception:
                                continue
                    return {
                        "evidenceClientCid": client_ev_cid,
                        "evidenceFreelancerCid": freelancer_ev_cid,
                        "briefCid": brief_cid,
                        "deliveriesByRev": deliveries_by_rev,
                        "revisionsByNum": revisions_by_num,
                    }
        except Exception:
            pass

        # Fallback: chunked RPC getLogs
        for ev in self._get_logs_chunked(
            self.contract.events.EvidenceSubmitted(),
            {"escrowId": int(escrow_id), "index": int(index)},
        ):
            party = str(ev["args"]["party"]).lower()
            cid = str(ev["args"]["evidenceCid"])
            if party == client_addr:
                client_ev_cid = cid
            elif party == freelancer_addr:
                freelancer_ev_cid = cid

        brief_logs = self._get_logs_chunked(
            self.contract.events.AIBriefAttached(),
            {"escrowId": int(escrow_id), "index": int(index)},
        )
        brief_cid = str(brief_logs[-1]["args"]["briefCid"]) if brief_logs else None

        for sub in self._get_logs_chunked(
            self.contract.events.MilestoneSubmitted(),
            {"escrowId": int(escrow_id), "index": int(index)},
        ):
            rev_num = int(sub["args"].get("revisionNumber", 0))
            deliveries_by_rev[rev_num] = str(sub["args"]["deliverableCid"])

        for rev in self._get_logs_chunked(
            self.contract.events.RevisionRequested(),
            {"escrowId": int(escrow_id), "index": int(index)},
        ):
            revisions_by_num[int(rev["args"]["revisionNumber"])] = str(rev["args"]["reasonCid"])

        return {
            "evidenceClientCid": client_ev_cid,
            "evidenceFreelancerCid": freelancer_ev_cid,
            "briefCid": brief_cid,
            "deliveriesByRev": deliveries_by_rev,
            "revisionsByNum": revisions_by_num,
        }

    def _send_agent_tx(self, fn_call: Any) -> str:
        rpc_chain_id = self.get_chain_id()
        if rpc_chain_id != 43113:
            raise RuntimeError(
                f"ABORT: RPC eth_chainId returned {rpc_chain_id}, expected 43113 (Avalanche Fuji)."
            )
        with self._tx_lock:
            for attempt in range(2):
                try:
                    pending_nonce = self.w3.eth.get_transaction_count(
                        self.agent_address, "pending"
                    )
                    if self._next_nonce is None or attempt > 0 or pending_nonce > self._next_nonce:
                        nonce = pending_nonce
                    else:
                        nonce = self._next_nonce

                    estimated_gas = fn_call.estimate_gas({"from": self.agent_address})
                    gas_limit = int(estimated_gas * 1.25) + 15000
                    gas_price = int(self.w3.eth.gas_price * (1.2 if attempt > 0 else 1.05))

                    tx = fn_call.build_transaction(
                        {
                            "from": self.agent_address,
                            "nonce": nonce,
                            "chainId": self.chain_id,
                            "gas": gas_limit,
                            "gasPrice": gas_price,
                        }
                    )
                    signed = self._account.sign_transaction(tx)
                    raw_tx = getattr(signed, "raw_transaction", None) or signed.rawTransaction
                    tx_hash = self.w3.eth.send_raw_transaction(raw_tx)
                    receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash, timeout=120)
                    if int(receipt["status"]) != 1:
                        raise RuntimeError(f"Transaction reverted: {tx_hash.hex()}")
                    self._next_nonce = nonce + 1
                    return "0x" + tx_hash.hex() if not tx_hash.hex().startswith("0x") else tx_hash.hex()
                except (Web3RPCError, ValueError) as exc:
                    msg = str(exc).lower()
                    retryable = any(
                        token in msg
                        for token in ("nonce", "underpriced", "replacement", "already known")
                    )
                    self._next_nonce = None
                    if attempt == 0 and retryable:
                        continue
                    raise
            raise RuntimeError("Unreachable transaction retry failure")

    def attach_ai_brief(
        self,
        escrow_id: int,
        milestone: int,
        brief_root: str,
        brief_cid: str,
        recommendation_enum: int,
    ) -> str:
        fn = self.contract.functions.attachAIBrief(
            int(escrow_id),
            int(milestone),
            _to_bytes32(brief_root),
            str(brief_cid),
            int(recommendation_enum),
        )
        return self._send_agent_tx(fn)

    def anchor_root(self, escrow_id: int, index: int, root: str) -> str:
        fn = self.contract.functions.anchorRoot(
            int(escrow_id),
            int(index),
            _to_bytes32(root),
        )
        return self._send_agent_tx(fn)
