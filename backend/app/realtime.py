"""In-process WebSocket hub.

Each consultation has a room; each user has an inbox channel (used to ring
astrologers about new requests and to tell customers a request was accepted).
For several API workers behind a load balancer, swap this for Redis pub/sub.
"""
import asyncio
from collections import defaultdict

from fastapi import WebSocket


class Hub:
    def __init__(self) -> None:
        self.rooms: dict[int, set[WebSocket]] = defaultdict(set)
        self.inboxes: dict[int, set[WebSocket]] = defaultdict(set)

    async def _send_all(self, sockets: set[WebSocket], payload: dict) -> None:
        dead = []
        for ws in list(sockets):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            sockets.discard(ws)

    async def to_room(self, consultation_id: int, payload: dict) -> None:
        await self._send_all(self.rooms[consultation_id], payload)

    async def to_user(self, user_id: int, payload: dict) -> None:
        await self._send_all(self.inboxes[user_id], payload)

    def fire(self, coro) -> None:
        """Schedule a send from sync code running inside the event loop's threadpool."""
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(coro)
        except RuntimeError:
            if MAIN_LOOP:
                asyncio.run_coroutine_threadsafe(coro, MAIN_LOOP)


hub = Hub()
MAIN_LOOP: asyncio.AbstractEventLoop | None = None
