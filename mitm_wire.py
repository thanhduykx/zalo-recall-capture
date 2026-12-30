# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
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
    if len(raw) == 4 or command in (2, 4):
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


def _normalize_timestamp(timestamp):
    try:
        timestamp = int(timestamp)
        if timestamp < 100000000000:
            timestamp *= 1000
        if not 946684800000 <= timestamp < 4102444800000:
            return None
        return timestamp
    except (TypeError, ValueError):
        return None


def _recall_reason(message: dict, content_dict: dict | None) -> str | None:
    kind = message.get("msgType")
    kind_l = str(kind).lower() if kind is not None else ""
    if message.get("e2eeStatus") in (3007, "3007"):
        return "e2ee_undo"
    if kind == -27 or kind_l in ("-27", "chat.delete.everyone"):
        return "delete_everyone"
    if kind == -28 or kind_l in ("-28", "chat.vanish"):
        return "vanish"
    if kind_l == "chat.delete":
        return "delete"
    if kind == 20 or kind_l in ("20", "chat.undo"):
        return "undo"
    if content_dict and "deleteMsg" in content_dict:
        return "undo"
    return None


def _extract_quote(message: dict, conversation: str, group: bool, observed_at: int):
    """Extract compact quote summary and an optional secondary msg record for the quoted original."""
    q = message.get("quote")
    if not isinstance(q, dict):
        return None, None
    q_msg_id = identifier(q.get("globalMsgId") or q.get("msgId"))
    q_cli_id = identifier(q.get("cliMsgId"))
    if not q_msg_id and not q_cli_id:
        return None, None
    q_from = identifier(q.get("ownerId") or q.get("uidFrom")) or "0"
    q_dname = str(q.get("fromD") or q.get("dName") or "")[:256].strip()
    q_ts = _normalize_timestamp(q.get("ts"))
    raw_q_text = q.get("msg") if q.get("msg") is not None else (q.get("text") if q.get("text") is not None else q.get("content"))
    if isinstance(raw_q_text, str):
        q_text = raw_q_text[:4000].strip()
    elif isinstance(raw_q_text, dict):
        q_text = next((raw_q_text.get(k)[:4000].strip() for k in ("text", "title", "caption", "description") if isinstance(raw_q_text.get(k), str) and raw_q_text.get(k).strip()), "")
    else:
        q_text = ""

    q_media = {}
    attach_raw = q.get("attach")
    attach_obj = None
    if isinstance(attach_raw, dict):
        attach_obj = attach_raw
    elif isinstance(attach_raw, str) and attach_raw.strip().startswith("{"):
        try:
            parsed_att = json.loads(attach_raw)
            if isinstance(parsed_att, dict):
                attach_obj = parsed_att
        except (ValueError, TypeError):
            attach_obj = None
    if isinstance(attach_obj, dict):
        for key in ("oriUrl", "hdUrl", "normalUrl", "url", "stickerUrl", "thumbUrl", "thumb", "href", "fileUrl", "downloadUrl"):
            val = attach_obj.get(key)
            if isinstance(val, str) and len(val) <= 8192 and val.startswith("https://"):
                q_media[key] = val
        if not q_text:
            q_text = str(attach_obj.get("title") or attach_obj.get("description") or "")[:4000].strip()

    summary = {}
    if q_msg_id:
        summary["msgId"] = q_msg_id
    if q_cli_id:
        summary["cliMsgId"] = q_cli_id
    if q_from:
        summary["fromUid"] = q_from
    if q_dname:
        summary["dName"] = q_dname
    if q_text:
        summary["text"] = q_text[:1000]
    if q_ts is not None:
        summary["ts"] = q_ts

    harvested = None
    if q_msg_id and (q_text or q_media):
        raw_q_type = q.get("cliMsgType")
        q_type = raw_q_type if (isinstance(raw_q_type, str) or type(raw_q_type) is int) else "webchat"
        q_to = conversation if (group or q_from == "0") else "0"
        q_data = {
            "msgId": q_msg_id,
            "fromUid": q_from,
            "toUid": q_to,
            "conversationId": conversation,
            "isGroup": group,
            "msgType": q_type,
            "content": q_text,
            "ts": q_ts,
            "dName": q_dname,
            "fromQuote": True,
        }
        if q_cli_id:
            q_data["cliMsgId"] = q_cli_id
        if q_media:
            q_data["media"] = q_media
        harvested = {"kind": "msg", "at": observed_at, "data": q_data}
    return (summary or None), harvested


def project_messages(payload) -> list[dict]:
    """Export normalized message, recall, conversation, reaction & control records, never raw envelopes or credentials."""
    if not isinstance(payload, dict):
        return []
    payload = payload.get("data", payload)
    if not isinstance(payload, dict):
        return []
    records = []
    observed_at = int(time.time() * 1000)

    # 1. Messages, group messages & OA/page messages (cmd=501/510/511/521)
    for collection, group in (("msgs", False), ("groupMsgs", True), ("pageMsgs", False)):
        messages = payload.get(collection, [])
        if not isinstance(messages, list) or len(messages) > 20000:
            continue
        for message in messages:
            if not isinstance(message, dict):
                continue
            sender, recipient = identifier(message.get("uidFrom")), identifier(message.get("idTo"))
            content = message.get("content")
            content_dict = content if isinstance(content, dict) else None
            if content_dict is None and isinstance(content, str) and content.startswith("{") and content.endswith("}"):
                try:
                    parsed = json.loads(content)
                    if isinstance(parsed, dict):
                        content_dict = parsed
                except (ValueError, TypeError):
                    content_dict = None
            del_obj = content_dict.get("deleteMsg") if (content_dict and isinstance(content_dict.get("deleteMsg"), dict)) else None
            dest_override = identifier((del_obj.get("destId") if del_obj else None) or (content_dict.get("destId") if content_dict else None))
            conversation = dest_override if (dest_override and dest_override != "0" and (not recipient or recipient == "0")) else (recipient if group or sender == "0" else sender)
            if not conversation:
                continue
            reason = _recall_reason(message, content_dict)
            if reason is not None:
                target = identifier(
                    (del_obj.get("globalMsgId") if del_obj else None)
                    or (del_obj.get("msgId") if del_obj else None)
                    or (content_dict.get("globalMsgId") if content_dict else None)
                    or message.get("globalMsgId")
                    or (content_dict.get("msgId") if content_dict else None)
                    or message.get("msgId")
                )
                target_cli = identifier(
                    (del_obj.get("cliMsgId") if del_obj else None)
                    or (content_dict.get("cliMsgId") if content_dict else None)
                    or message.get("cliMsgId")
                )
                if target or target_cli:
                    rec_data = {
                        "type": "MITM_RECALL",
                        "msgIds": [target] if target else [target_cli],
                        "conversationId": conversation,
                        "recallReason": reason,
                    }
                    if target_cli:
                        rec_data["cliMsgIds"] = [target_cli]
                    if sender:
                        rec_data["fromUid"] = sender
                    dname = message.get("dName")
                    if isinstance(dname, str) and dname.strip():
                        rec_data["dName"] = dname[:256]
                    sent_at = _normalize_timestamp(message.get("ts"))
                    if sent_at is not None:
                        rec_data["sentAt"] = sent_at
                    records.append({"kind": "recall", "at": observed_at, "data": rec_data})
                continue
            msg_id = identifier(message.get("msgId"))
            if not msg_id or not sender:
                continue
            cli_msg_id = identifier(message.get("cliMsgId"))
            media = {}
            file_name = ""
            structured_keys = ("oriUrl", "hdUrl", "normalUrl", "url", "stickerUrl", "thumbUrl", "thumb", "href", "fileUrl", "downloadUrl", "params", "catId", "action", "normal", "thumbnail")
            structured = content if isinstance(content, dict) else (content_dict if (isinstance(content_dict, dict) and any(k in content_dict for k in structured_keys)) else None)
            if isinstance(structured, dict):
                file_name = str(structured.get("fileName") or structured.get("title") or "")[:256]
                for key in ("oriUrl", "hdUrl", "normalUrl", "url", "stickerUrl", "thumbUrl", "thumb", "href", "fileUrl", "downloadUrl"):
                    value = structured.get(key)
                    if isinstance(value, str) and len(value) <= 8192 and value.startswith("https://"):
                        media[key] = value
                for nested_key, out_key in (("normal", "normalUrl"), ("thumbnail", "thumbUrl")):
                    nested = structured.get(nested_key)
                    if isinstance(nested, dict):
                        value = nested.get("url")
                        if out_key not in media and isinstance(value, str) and len(value) <= 8192 and value.startswith("https://"):
                            media[out_key] = value
                params = structured.get("params", {})
                if isinstance(params, str):
                    try:
                        params = json.loads(params)
                    except (ValueError, TypeError):
                        params = {}
                if isinstance(params, dict):
                    for key in ("oriUrl", "hdUrl", "hd", "normalUrl", "url", "fileUrl", "downloadUrl"):
                        value = params.get(key)
                        out_key = "hdUrl" if key == "hd" else key
                        if out_key not in media and isinstance(value, str) and len(value) <= 8192 and value.startswith("https://"):
                            media[out_key] = value
                sticker_id = identifier(structured.get("id"))
                if sticker_id and sticker_id.isdigit() and structured.get("catId") is not None and "stickerUrl" not in media:
                    media["stickerUrl"] = f"https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid={sticker_id}&size=130"
                action_name = str(structured.get("action") or "").strip()
                content = next((structured.get(key) for key in ("text", "title", "caption", "description") if isinstance(structured.get(key), str) and structured.get(key).strip()), "")
                if not content and not media:
                    p_title = str(params.get("title") or params.get("desc") or params.get("description") or "").strip() if isinstance(params, dict) else ""
                    if action_name == "zinstant.bankcard":
                        content = "[Thẻ ngân hàng]" + (f" {p_title[:200]}" if p_title else "")
                    elif message.get("msgType") == "chat.webcontent" or action_name.startswith("zinstant."):
                        content = p_title[:4000] if p_title else (f"[Thẻ tương tác: {action_name[:64]}]" if action_name else "[Nội dung thẻ]")
            if not isinstance(content, str) or (not content.strip() and not media):
                continue
            kind = message.get("msgType", "webchat")
            if not (isinstance(kind, str) or type(kind) is int) or any(word in str(kind).lower() for word in ("signal", "e2ee", "pcloud")):
                continue
            timestamp = _normalize_timestamp(message.get("ts"))
            name = message.get("dName")
            quote_summary, quote_msg = _extract_quote(message, conversation, group, observed_at)
            msg_data = {
                "msgId": msg_id, "fromUid": sender, "toUid": recipient or "0",
                "conversationId": conversation, "isGroup": group, "convName": str(message.get("groupName") or "")[:256], "msgType": kind, "content": content[:4000],
                "ts": timestamp, "fileName": file_name, "dName": name[:256] if isinstance(name, str) else "",
            }
            if cli_msg_id:
                msg_data["cliMsgId"] = cli_msg_id
            if media:
                msg_data["media"] = media
            if quote_summary:
                msg_data["quote"] = quote_summary
            if quote_msg:
                records.append(quote_msg)
            records.append({"kind": "msg", "at": observed_at, "data": msg_data})

    # 2. Reactions (cmd=610/611/612: reacts & reactGroups)
    for rkey, group in (("reacts", False), ("reactGroups", True)):
        reacts = payload.get(rkey, [])
        if not isinstance(reacts, list) or len(reacts) > 5000:
            continue
        for item in reacts:
            if not isinstance(item, dict):
                continue
            sender, recipient = identifier(item.get("uidFrom")), identifier(item.get("idTo"))
            conversation = recipient if group or sender == "0" else sender
            if not conversation or not sender:
                continue
            rc = item.get("content")
            if isinstance(rc, str):
                try:
                    rc = json.loads(rc)
                except (ValueError, TypeError):
                    rc = None
            if not isinstance(rc, dict):
                continue
            r_icon = str(rc.get("rIcon") or "")[:32]
            r_type = rc.get("rType") if type(rc.get("rType")) is int else 0
            targets = rc.get("rMsg") if isinstance(rc.get("rMsg"), list) else []
            for t in targets[:20]:
                if not isinstance(t, dict):
                    continue
                target_id = identifier(t.get("gMsgID") or t.get("globalMsgId") or t.get("msgId"))
                target_cli = identifier(t.get("cMsgID") or t.get("cliMsgId"))
                if not target_id and not target_cli:
                    continue
                r_name = next((item.get(k) for k in ("dName", "displayName", "fromD", "fromName", "zName") if isinstance(item.get(k), str) and item.get(k).strip()), "")
                r_name = r_name.strip()[:256] if r_name else None
                records.append({"kind": "reaction", "at": observed_at, "data": {
                    "targetMsgId": target_id or "", "targetCliMsgId": target_cli or "",
                    "conversationId": conversation, "isGroup": group, "fromUid": sender,
                    "dName": r_name, "rIcon": r_icon, "rType": r_type, "ts": _normalize_timestamp(item.get("ts")),
                }})

    # 3. Group controls & control-channel undo/metadata (cmd=601/603)
    controls = payload.get("controls", [])
    if isinstance(controls, list) and len(controls) <= 5000:
        for item in controls:
            if not isinstance(item, dict):
                continue
            cobj = item.get("content")
            if isinstance(cobj, str) and cobj.startswith("{"):
                try:
                    cobj = json.loads(cobj)
                except (ValueError, TypeError):
                    cobj = None
            if not isinstance(cobj, dict):
                continue
            act = str(cobj.get("act") or cobj.get("action") or "")[:64].lower()
            inner = cobj.get("data")
            if isinstance(inner, str) and inner.startswith("{"):
                try:
                    inner = json.loads(inner)
                except (ValueError, TypeError):
                    inner = {}
            inner = inner if isinstance(inner, dict) else {}
            group_id = identifier(inner.get("groupId") or item.get("idTo"))
            group_name = str(inner.get("groupName") or "")[:256].strip()
            if group_id and group_name:
                records.append({"kind": "conversation", "at": observed_at, "data": {
                    "conversationId": group_id, "convName": group_name, "isGroup": True,
                }})
            member_pairs = []
            for mk in ("updateMembers", "memberInfos", "members", "memVerList", "mems"):
                arr = inner.get(mk)
                if not isinstance(arr, list):
                    continue
                for mem in arr[:200]:
                    if not isinstance(mem, dict):
                        continue
                    mid = identifier(mem.get("id") or mem.get("uid") or mem.get("userId"))
                    raw = mem.get("dName") or mem.get("name") or mem.get("displayName") or mem.get("zName")
                    if mid and isinstance(raw, str) and raw.strip():
                        member_pairs.append([mid, raw.strip()[:256]])
            if member_pairs:
                records.append({"kind": "names", "at": observed_at, "data": member_pairs})
            if "undo" in act or "recall" in act or "delete_everyone" in act or "vanish" in act:
                target = identifier(inner.get("globalMsgId") or inner.get("msgId") or item.get("globalMsgId"))
                target_cli = identifier(inner.get("cliMsgId") or item.get("cliMsgId"))
                conv = identifier(inner.get("groupId") or inner.get("destId") or item.get("idTo") or item.get("uidFrom"))
                if (target or target_cli) and conv:
                    ctrl_reason = "delete_everyone" if "delete_everyone" in act else "vanish" if "vanish" in act else "undo"
                    ctrl_rec = {
                        "type": "MITM_RECALL",
                        "msgIds": [target] if target else [target_cli],
                        "conversationId": conv,
                        "recallReason": ctrl_reason,
                    }
                    if target_cli:
                        ctrl_rec["cliMsgIds"] = [target_cli]
                    actor = identifier(inner.get("sourceId") or inner.get("uidFrom") or item.get("uidFrom"))
                    if actor:
                        ctrl_rec["fromUid"] = actor
                    records.append({"kind": "recall", "at": observed_at, "data": ctrl_rec})
            elif act and group_id:
                actor = identifier(inner.get("sourceId") or inner.get("creatorId") or item.get("uidFrom")) or ""
                records.append({"kind": "control", "at": observed_at, "data": {
                    "act": act, "conversationId": group_id, "convName": group_name,
                    "actorUid": actor, "isGroup": True, "ts": _normalize_timestamp(item.get("ts")) or observed_at,
                }})

    return records
