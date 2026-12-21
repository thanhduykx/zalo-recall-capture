# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
"""Passive Zalo-only observer. Does not save raw flows, headers, URLs or keys."""
import asyncio
import json
import sys
import time
from pathlib import Path
from mitmproxy import http
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mitm_wire import MAX_BYTES, decode_frame, inflate_limited, project_messages

DOMAINS = ("zalo.me", "zaloapp.com", "zadn.vn", "zdn.vn", "mdchat.me", "pchat.vn", "flchat.vn", "z-cdn.me")


def in_scope(host):
    host = host.lower().rstrip(".")
    return any(host == domain or host.endswith("." + domain) for domain in DOMAINS)


class ZaloObserver:
    def __init__(self):
        self.keys = {}
        self.queue = asyncio.Queue(maxsize=2048)
        self.counts = {name: 0 for name in ("httpsResponses", "websocketConnections", "websocketFrames", "decodedFrames", "sessionKeysSeen", "decodeErrors", "tlsClientFailures", "tlsServerFailures", "droppedRecords")}
        self.last_status = 0
        self.writer = None

    async def running(self):
        self.writer = asyncio.create_task(self.write_records())
        self.status(force=True)

    async def write_records(self):
        while True:
            record = await self.queue.get()
            batch = [record]
            while not self.queue.empty() and len(batch) < 100:
                batch.append(self.queue.get_nowait())
            lines = "".join("ZCAP:" + json.dumps(item, ensure_ascii=True, separators=(",", ":")) + "\n" for item in batch)
            await asyncio.to_thread(self.write_line, lines)

    @staticmethod
    def write_line(line):
        sys.stdout.write(line)
        sys.stdout.flush()

    def emit(self, record):
        try:
            self.queue.put_nowait(record)
        except asyncio.QueueFull:
            pass  # Status updates may be coalesced; message records use backpressure.

    async def export(self, records):
        for record in records:
            await self.queue.put(record)

    def status(self, force=False):
        if force or time.monotonic() - self.last_status >= 1:
            self.emit({"kind": "mitm-status", "data": dict(self.counts)})
            self.last_status = time.monotonic()

    async def response(self, flow: http.HTTPFlow):
        if not in_scope(flow.request.host):
            return
        self.counts["httpsResponses"] += int(flow.request.scheme == "https")
        raw = flow.response.raw_content
        content_type = flow.response.headers.get("content-type", "").lower()
        # Zalo HTTP APIs return Content-Type: text/javascript;charset=utf-8 (as well as application/json)
        if raw and len(raw) <= MAX_BYTES and ("json" in content_type or "javascript" in content_type):
            try:
                encoding = flow.response.headers.get("content-encoding", "").lower()
                if encoding in ("gzip", "deflate"):
                    raw = inflate_limited(raw)
                elif encoding not in ("", "identity"):
                    raw = b""
                if raw:
                    stripped = raw.lstrip(b"\xef\xbb\xbf \t\r\n")
                    if "json" not in content_type and not stripped.startswith((b"{", b"[")):
                        self.status()
                        return
                    try:
                        parsed = json.loads(stripped)
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        if "json" in content_type:
                            self.counts["decodeErrors"] += 1
                        self.status()
                        return
                    await self.export(project_messages(parsed))
            except Exception:
                self.counts["decodeErrors"] += 1
        self.status()

    def websocket_start(self, flow):
        if in_scope(flow.request.host):
            self.counts["websocketConnections"] += 1
            self.status(force=True)

    async def websocket_message(self, flow):
        if not in_scope(flow.request.host) or not flow.websocket:
            return
        message = flow.websocket.messages[-1]
        if message.from_client:
            del flow.websocket.messages[:-1]
            return
        self.counts["websocketFrames"] += 1
        try:
            frame = decode_frame(message.content, self.keys.get(flow.id))
            if frame.session_key is not None:
                previous = self.keys.pop(flow.id, None)
                if previous:
                    previous[:] = b"\0" * len(previous)
                self.keys[flow.id] = frame.session_key
                self.counts["sessionKeysSeen"] += 1
            elif frame.payload is not None:
                self.counts["decodedFrames"] += 1
                await self.export(project_messages(frame.payload))
        except Exception:
            self.counts["decodeErrors"] += 1
        # Retain the current message for mitmproxy's other hooks, not the entire chat.
        del flow.websocket.messages[:-1]
        self.status()

    def websocket_end(self, flow):
        key = self.keys.pop(flow.id, None)
        if key:
            key[:] = b"\0" * len(key)
        self.status(force=True)

    def tls_failed_client(self, data):
        self.counts["tlsClientFailures"] += 1
        self.status(force=True)

    def tls_failed_server(self, data):
        self.counts["tlsServerFailures"] += 1
        self.status(force=True)

    def done(self):
        for key in self.keys.values():
            key[:] = b"\0" * len(key)
        self.keys.clear()
        if self.writer:
            self.writer.cancel()


addons = [ZaloObserver()]
