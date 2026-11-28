"""Optional permissionless timeout keeper for Freelance Money Backer.

Disabled by default (`KEEPER_ENABLED=false`). When enabled with a dedicated `KEEPER_PRIVATE_KEY`
(never the AI agent key), scans escrows every 60 seconds and triggers ONLY permissionless
time-based transitions that are already due:
  - expireContract(id)
  - releaseAfterReviewTimeout(id, i)
  - executeFallback(id, i)

Without a keeper running, anyone can trigger these exact same calls via on-screen buttons.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from pathlib import Path
from typing import Any

from eth_account import Account
from web3 import Web3

logger = logging.getLogger(__name__)

ESCROW_CREATED = 1
ESCROW_ACCEPTED = 2
ESCROW_FUNDED = 3
MS_SUBMITTED = 1
MS_DISPUTED = 4


class PermissionlessKeeper:
    def __init__(
        self,
        rpc_url: str,
        contract_address: str,
        abi_path: Path,
        keeper_private_key: str,
        chain_id: int = 43113,
        interval_seconds: int = 60,
    ) -> None:
        self.w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 20}))
        self.chain_id = chain_id
        self.interval_seconds = interval_seconds
        abi = json.loads(abi_path.read_text(encoding="utf-8"))
        self.contract = self.w3.eth.contract(
            address=Web3.to_checksum_address(contract_address), abi=abi
        )
        self._account = Account.from_key(keeper_private_key)
        self.keeper_address: str = self._account.address
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    def _send(self, fn_call: Any, label: str) -> str:
        if int(self.w3.eth.chain_id) != 43113:
            raise RuntimeError("Keeper refused non-Fuji chainId")
        nonce = self.w3.eth.get_transaction_count(self.keeper_address, "pending")
        est = fn_call.estimate_gas({"from": self.keeper_address})
        tx = fn_call.build_transaction(
            {
                "from": self.keeper_address,
                "nonce": nonce,
                "chainId": self.chain_id,
                "gas": int(est * 1.25) + 15000,
                "gasPrice": max(int(self.w3.eth.gas_price * 1.1), 1),
            }
        )
        signed = self._account.sign_transaction(tx)
        raw = getattr(signed, "raw_transaction", None) or signed.rawTransaction
        tx_hash = self.w3.eth.send_raw_transaction(raw)
        receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash, timeout=90)
        hx = "0x" + tx_hash.hex() if not tx_hash.hex().startswith("0x") else tx_hash.hex()
        logger.info("Keeper executed %s -> tx=%s status=%s", label, hx, receipt["status"])
        return hx

    def run_once(self) -> list[str]:
        """Scan all escrows once and execute any due permissionless transitions. Idempotent."""
        actions: list[str] = []
        now = int(self.w3.eth.get_block("latest")["timestamp"])
        count = int(self.contract.functions.escrowCount().call())

        for eid in range(1, count + 1):
            try:
                e = self.contract.functions.getEscrow(eid).call()
                status = int(e[3])
                if status not in (ESCROW_CREATED, ESCROW_ACCEPTED, ESCROW_FUNDED):
                    continue
                t = self.contract.functions.getEscrowTerms(eid).call()
                accept_w, fund_w, review_w = int(t[0]), int(t[1]), int(t[2])

                if status == ESCROW_CREATED and now > int(e[7]) + accept_w:
                    tx = self._send(self.contract.functions.expireContract(eid), f"expireContract({eid})")
                    actions.append(f"expireContract({eid}):{tx}")
                    continue

                if status == ESCROW_ACCEPTED and now > int(e[8]) + fund_w:
                    tx = self._send(self.contract.functions.expireContract(eid), f"expireContract({eid})")
                    actions.append(f"expireContract({eid}):{tx}")
                    continue

                if status == ESCROW_FUNDED:
                    for idx in range(3):
                        m = self.contract.functions.getMilestone(eid, idx).call()
                        m_status = int(m[3])
                        if m_status == MS_SUBMITTED and now > int(m[2]) + review_w:
                            tx = self._send(
                                self.contract.functions.releaseAfterReviewTimeout(eid, idx),
                                f"releaseAfterReviewTimeout({eid},{idx})",
                            )
                            actions.append(f"releaseAfterReviewTimeout({eid},{idx}):{tx}")
                        elif m_status == MS_DISPUTED:
                            d = self.contract.functions.getDispute(eid, idx).call()
                            if not bool(d[10]) and now > int(d[3]):
                                tx = self._send(
                                    self.contract.functions.executeFallback(eid, idx),
                                    f"executeFallback({eid},{idx})",
                                )
                                actions.append(f"executeFallback({eid},{idx}):{tx}")
            except Exception as exc:
                logger.warning("Keeper skipped escrow #%s due to error: %s", eid, exc)
        return actions

    async def _loop(self) -> None:
        logger.info(
            "Permissionless keeper started (address=%s, interval=%ss)",
            self.keeper_address,
            self.interval_seconds,
        )
        while not self._stop_event.is_set():
            try:
                await asyncio.to_thread(self.run_once)
            except Exception as exc:
                logger.warning("Keeper cycle error: %s", exc)
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self.interval_seconds)
            except asyncio.TimeoutError:
                continue

    def start(self) -> None:
        self._stop_event.clear()
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
