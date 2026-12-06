"""Bounded, passive decoder for observed Zalo WebSocket envelopes."""
import base64
import json
import re
import time
import urllib.parse
import zlib
from dataclasses import dataclass, field
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAX_BYTES = 4 * 1024 * 1024


def inflate_limited(raw: bytes) -> bytes:
    if len(raw) > MAX_BYTES:
        raise ValueError("compressed_size")
    if raw.startswith(b"\x1f\x8b"):
        bits = 31
    elif len(raw) >= 2 and raw[0] & 15 == 8 and int.from_bytes(raw[:2], "big") % 31 == 0:
        bits = 15
    else:
        bits = -15
    decoder = zlib.decompressobj(bits)
    clear = decoder.decompress(raw, MAX_BYTES + 1)
    if len(clear) > MAX_BYTES or decoder.unconsumed_tail or not decoder.eof or decoder.unused_data:
        raise ValueError("compression_bounds")
    return clear


def decode_envelope(envelope: dict, key: bytes | bytearray | None):
    mode = envelope.get("encrypt")
    if type(mode) is not int or mode not in (0, 1, 2, 3):
        raise ValueError("encryption_mode")
    encoded = envelope.get("data")
    if mode == 0:
        if isinstance(encoded, str):
            if len(encoded.encode("utf-8")) > MAX_BYTES:
                raise ValueError("event_size")
            return json.loads(encoded)
        if isinstance(encoded, (dict, list)):
            return encoded
        raise ValueError("event_format")
    if not isinstance(encoded, str) or len(encoded) > MAX_BYTES:
        raise ValueError("event_format")
    if mode in (2, 3):
        encoded = urllib.parse.unquote(encoded)
    raw = base64.b64decode(encoded, validate=True)
    if mode in (2, 3):
        if key is None or len(key) not in (16, 32) or len(raw) < 48:
            raise ValueError("missing_session_key")
        raw = AESGCM(bytes(key)).decrypt(raw[:16], raw[32:], raw[16:32])
    if mode != 3:
        raw = inflate_limited(raw)
    if len(raw) > MAX_BYTES:
        raise ValueError("event_size")
    return json.loads(raw.decode("utf-8"))


@dataclass
class DecodedFrame:
    command: int
    subcommand: int
    payload: object = field(repr=False, default=None)
    session_key: bytearray | None = field(repr=False, default=None)


def decode_frame(raw: bytes, key=None) -> DecodedFrame:
    if len(raw) < 4 or len(raw) > MAX_BYTES or raw[0] != 1:
        raise ValueError("frame_header")
    command, subcommand = int.from_bytes(raw[1:3], "little"), raw[3]
    if len(raw) == 4 or command == 2:
        return DecodedFrame(command, subcommand)
    envelope = json.loads(raw[4:])
    if not isinstance(envelope, dict):
        raise ValueError("frame_format")
    if command == 1 and subcommand == 1:
        encoded = envelope.get("key")
        if not isinstance(encoded, str) or len(encoded) > 128:
            raise ValueError("key_format")
        material = base64.b64decode(encoded, validate=True)
        if len(material) not in (16, 32):
            raise ValueError("key_length")
        return DecodedFrame(command, subcommand, session_key=bytearray(material))
    return DecodedFrame(command, subcommand, decode_envelope(envelope, key))


def identifier(value):
    if type(value) is int:
        value = str(value)
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9:_-]{1,128}", value) else None


def project_messages(payload) -> list[dict]:
    """Export only message fields, never complete envelopes or authentication data."""
    if not isinstance(payload, dict):
        return []
    payload = payload.get("data", payload)
    if not isinstance(payload, dict):
        return []
    records = []
    observed_at = int(time.time() * 1000)
    for collection, group in (("msgs", False), ("groupMsgs", True)):
        messages = payload.get(collection, [])
        if not isinstance(messages, list) or len(messages) > 20000:
            continue
        for message in messages:
            if not isinstance(message, dict):
                continue
            sender, recipient = identifier(message.get("uidFrom")), identifier(message.get("idTo"))
            conversation = recipient if group or sender == "0" else sender
            if not conversation:
                continue
            content = message.get("content")
            if isinstance(content, dict) and "deleteMsg" in content:
                target = identifier(content.get("globalMsgId"))
                if target:
                    records.append({"kind": "recall", "at": observed_at, "data": {
                        "type": "MITM_RECALL", "msgIds": [target], "conversationId": conversation,
                    }})
                continue
            msg_id = identifier(message.get("msgId"))
            if not msg_id or not sender:
                continue
            media = {}
            file_name = ""
            if isinstance(content, dict):
                file_name = str(content.get("fileName") or content.get("title") or "")[:256]
                for key in ("oriUrl", "hdUrl", "normalUrl", "url", "stickerUrl", "thumbUrl", "thumb", "href", "fileUrl", "downloadUrl"):
                    value = content.get(key)
                    if isinstance(value, str) and len(value) <= 8192 and value.startswith("https://"):
                        media[key] = value
                params = content.get("params", {})
                if isinstance(params, str):
                    try:
                        params = json.loads(params)
                    except (ValueError, TypeError):
                        params = {}
                if isinstance(params, dict):
                    for key in ("oriUrl", "hdUrl", "normalUrl", "url", "fileUrl", "downloadUrl"):
                        value = params.get(key)
                        if key not in media and isinstance(value, str) and len(value) <= 8192 and value.startswith("https://"):
                            media[key] = value
                content = next((content.get(key) for key in ("text", "title", "caption") if isinstance(content.get(key), str)), "")
            if not isinstance(content, str) or (not content.strip() and not media):
                continue
            kind = message.get("msgType", "webchat")
            if not isinstance(kind, (str, int)) or any(word in str(kind).lower() for word in ("signal", "e2ee", "pcloud")):
                continue
            timestamp = message.get("ts")
            try:
                timestamp = int(timestamp)
                if timestamp < 100000000000:
                    timestamp *= 1000
                if not 946684800000 <= timestamp < 4102444800000:
                    timestamp = None
            except (TypeError, ValueError):
                timestamp = None
            name = message.get("dName")
            records.append({"kind": "msg", "at": observed_at, "data": {
                "msgId": msg_id, "fromUid": sender, "toUid": recipient or "0",
                "conversationId": conversation, "isGroup": group, "convName": str(message.get("groupName") or "")[:256], "msgType": kind, "content": content[:4000],
                "ts": timestamp, "fileName": file_name, "dName": name[:256] if isinstance(name, str) else "",
            }})
            if media:
                records[-1]["data"]["media"] = media
    return records
