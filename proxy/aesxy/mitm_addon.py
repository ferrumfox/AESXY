# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY — mitmproxy addon: rewrite VK API request/response bodies
from __future__ import annotations

import json
import sys
from pathlib import Path

try:
    from . import crypto, keystore
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from aesxy import crypto, keystore

from mitmproxy import http

VK_HOSTS = ("api.vk.com", "vk.com")


def _is_vk(flow: http.HTTPFlow) -> bool:
    host = (flow.request.pretty_host or "").lower()
    return host in VK_HOSTS


def _encrypt_outgoing(text: str) -> str | None:
    if not keystore.get_encryption_enabled():
        return text
    key = keystore.get_active_key()
    if not key:
        return None
    if not text or crypto.looks_like_payload(text, key.get("cipherLayout")):
        return text
    try:
        return crypto.encrypt(text, key["key"], key.get("cipherLayout"))
    except Exception:
        return None


def _is_encrypted_with_active_key(value: str) -> bool:
    key = keystore.get_active_key()
    if not key or not isinstance(value, str):
        return False
    return crypto.looks_like_payload(value, key.get("cipherLayout"))


def _decrypt_incoming(payload: str) -> str | None:
    key = keystore.get_active_key()
    if not key:
        return None
    if not crypto.looks_like_payload(payload, key.get("cipherLayout")):
        return payload
    return crypto.decrypt(payload, key["key"], key.get("cipherLayout"))


def _replace_text_in_obj(obj: object) -> None:
    """Recursively replace encrypted 'text' values with decrypted."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "text" and isinstance(v, str):
                dec = _decrypt_incoming(v)
                if dec is not None:
                    obj[k] = dec
            else:
                _replace_text_in_obj(v)
    elif isinstance(obj, list):
        for item in obj:
            _replace_text_in_obj(item)


def _replace_text_in_body(body: bytes, content_type: str) -> bytes:
    if not body:
        return body
    if "json" not in content_type.lower():
        return body
    try:
        data = json.loads(body.decode("utf-8", errors="replace"))
        _replace_text_in_obj(data)
        return json.dumps(data, ensure_ascii=False).encode("utf-8")
    except Exception:
        return body


def _rewrite_request_body(flow: http.HTTPFlow) -> None:
    """Encrypt outgoing 'message' in request body."""
    if not _is_vk(flow):
        return
    req = flow.request
    body = req.content
    if not body:
        return
    content_type = (req.headers.get("content-type") or "").lower()
    try:
        if "application/x-www-form-urlencoded" in content_type:
            # message=hello&peer_id=...
            from urllib.parse import parse_qsl, urlencode
            pairs = parse_qsl(body.decode("utf-8", errors="replace"))
            out = []
            for k, v in pairs:
                if k == "message" and v and not _is_encrypted_with_active_key(v):
                    enc = _encrypt_outgoing(v)
                    if enc is not None:
                        v = enc
                out.append((k, v))
            flow.request.content = urlencode(out).encode("utf-8")
        elif "json" in content_type:
            data = json.loads(body.decode("utf-8", errors="replace"))

            def _encrypt_message_keys(obj: object) -> bool:
                """Recursively encrypt string values for key 'message' (nested JSON from some clients)."""
                changed = False
                if isinstance(obj, dict):
                    for k, v in list(obj.items()):
                        if k == "message" and isinstance(v, str) and v and not _is_encrypted_with_active_key(v):
                            enc = _encrypt_outgoing(v)
                            if enc is not None:
                                obj[k] = enc
                                changed = True
                        else:
                            if _encrypt_message_keys(v):
                                changed = True
                elif isinstance(obj, list):
                    for item in obj:
                        if _encrypt_message_keys(item):
                            changed = True
                return changed

            if _encrypt_message_keys(data):
                flow.request.content = json.dumps(data, ensure_ascii=False).encode("utf-8")
    except Exception:
        pass


def _rewrite_response_body(flow: http.HTTPFlow) -> None:
    """Decrypt incoming 'text' in response body."""
    if not _is_vk(flow) or not flow.response:
        return
    ct = (flow.response.headers.get("content-type") or "").lower()
    if "json" not in ct:
        return
    flow.response.content = _replace_text_in_body(flow.response.content, ct)


def request(flow: http.HTTPFlow) -> None:
    _rewrite_request_body(flow)


def response(flow: http.HTTPFlow) -> None:
    _rewrite_response_body(flow)
