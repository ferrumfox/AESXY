# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY — AES-GCM crypto with per-key ciphertext layout
from base64 import b64decode, b64encode
import hashlib
import os
import re
from argon2.low_level import Type, hash_secret_raw
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

LEGACY_PREFIX = ".vksec:"
IV_LENGTH = 12
KEY_LENGTH = 32
LAYOUT_VERSION = 1
_TOKEN_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

# Deterministic key derivation for passphrase-based keys (Argon2id).
ARGON2_SALT = b"aesxy-argon2id-v1"
ARGON2_TIME_COST = 3
ARGON2_MEMORY_COST_KIB = 65536
ARGON2_PARALLELISM = 1


def _key_from_base64(b64: str) -> bytes:
    raw = b64decode(b64)
    if len(raw) != KEY_LENGTH:
        raise ValueError("Invalid AES-256 key length")
    return raw


def _token_from_bytes(seed: bytes, length: int = 9) -> str:
    out = []
    for b in seed:
        out.append(_TOKEN_ALPHABET[b % len(_TOKEN_ALPHABET)])
        if len(out) >= length:
            break
    while len(out) < length:
        out.append("x")
    return "".join(out)


def _token_length_from_seed(seed: bytes) -> int:
    # Vary prefix length to reduce visible uniformity.
    return 8 + (seed[0] % 9)  # 8..16


def _marker_length_from_seed(seed: bytes) -> int:
    return 10 + (seed[1] % 9)  # 10..18


def _file_magic_from_seed(seed: bytes) -> bytes:
    # 7-byte magic keeps header size compatible with legacy format.
    return seed[:7]


def generate_random_layout() -> dict:
    seed = os.urandom(32)
    token = _token_from_bytes(seed, _token_length_from_seed(seed))
    marker = _token_from_bytes(hashlib.sha256(b"aesxy-file-marker-v1:" + seed).digest(), _marker_length_from_seed(seed))
    magic = _file_magic_from_seed(hashlib.sha256(b"aesxy-file-layout-v1:" + seed).digest())
    return {
        "version": LAYOUT_VERSION,
        "prefix": token,
        "fileMagicB64": b64encode(magic).decode("ascii"),
        "fileMarkerPrefix": marker,
    }


def layout_from_passphrase(passphrase: str) -> dict:
    seed = hashlib.sha256(("aesxy-layout-v1:" + passphrase).encode("utf-8")).digest()
    token = _token_from_bytes(seed, _token_length_from_seed(seed))
    marker = _token_from_bytes(hashlib.sha256(("aesxy-file-marker-v1:" + passphrase).encode("utf-8")).digest(), _marker_length_from_seed(seed))
    magic = _file_magic_from_seed(hashlib.sha256(("aesxy-file-layout-v1:" + passphrase).encode("utf-8")).digest())
    return {
        "version": LAYOUT_VERSION,
        "prefix": token,
        "fileMagicB64": b64encode(magic).decode("ascii"),
        "fileMarkerPrefix": marker,
    }


def layout_from_key_b64(base64_key: str) -> dict:
    seed = hashlib.sha256(("aesxy-layout-key-v1:" + base64_key).encode("utf-8")).digest()
    token = _token_from_bytes(seed, _token_length_from_seed(seed))
    marker = _token_from_bytes(
        hashlib.sha256(("aesxy-file-marker-key-v1:" + base64_key).encode("utf-8")).digest(),
        _marker_length_from_seed(seed),
    )
    magic = _file_magic_from_seed(hashlib.sha256(("aesxy-file-layout-key-v1:" + base64_key).encode("utf-8")).digest())
    return {
        "version": LAYOUT_VERSION,
        "prefix": token,
        "fileMagicB64": b64encode(magic).decode("ascii"),
        "fileMarkerPrefix": marker,
    }


def normalize_layout(layout: dict | None, base64_key: str | None = None) -> dict:
    base = layout_from_key_b64(base64_key) if base64_key else {"version": LAYOUT_VERSION, "prefix": LEGACY_PREFIX}
    if isinstance(layout, dict):
        prefix = layout.get("prefix")
        if isinstance(prefix, str) and prefix:
            base["prefix"] = prefix
        fm = layout.get("fileMagicB64")
        if isinstance(fm, str) and fm:
            base["fileMagicB64"] = fm
        fmp = layout.get("fileMarkerPrefix")
        if isinstance(fmp, str) and fmp:
            base["fileMarkerPrefix"] = fmp
        base["version"] = int(layout.get("version", base.get("version", LAYOUT_VERSION)))
    return base


def payload_prefix(layout: dict | None, base64_key: str | None = None) -> str:
    return normalize_layout(layout, base64_key).get("prefix", LEGACY_PREFIX)


def file_magic(layout: dict | None, base64_key: str | None = None) -> bytes:
    l = normalize_layout(layout, base64_key)
    fm = l.get("fileMagicB64")
    if isinstance(fm, str) and fm:
        try:
            raw = b64decode(fm)
            if len(raw) == 7:
                return raw
        except Exception:
            pass
    return FILE_MAGIC


def extract_payload(text: str, layout: dict | None, include_legacy: bool = True) -> str | None:
    if not isinstance(text, str) or not text:
        return None
    prefixes = [payload_prefix(layout)]
    if include_legacy and LEGACY_PREFIX not in prefixes:
        prefixes.append(LEGACY_PREFIX)
    for pref in prefixes:
        i = text.find(pref)
        if i < 0:
            continue
        j = i + len(pref)
        while j < len(text) and re.match(r"[A-Za-z0-9+/=]", text[j]):
            j += 1
        if j > i + len(pref):
            return text[i:j]
    return None


def looks_like_payload(payload: str, layout: dict | None, include_legacy: bool = True) -> bool:
    if not isinstance(payload, str) or not payload:
        return False
    pfx = payload_prefix(layout)
    if payload.startswith(pfx):
        return True
    return include_legacy and payload.startswith(LEGACY_PREFIX)


def encrypt(plaintext: str, base64_key: str, layout: dict | None = None) -> str:
    key = _key_from_base64(base64_key)
    iv = os.urandom(IV_LENGTH)
    aes = AESGCM(key)
    plainbytes = plaintext.encode("utf-8")
    cipherbytes = aes.encrypt(iv, plainbytes, None)
    packed = iv + cipherbytes
    return payload_prefix(layout, base64_key) + b64encode(packed).decode("ascii")


def decrypt(payload: str, base64_key: str, layout: dict | None = None) -> str | None:
    pref = payload_prefix(layout, base64_key)
    is_legacy = payload.startswith(LEGACY_PREFIX)
    if not payload.startswith(pref) and not is_legacy:
        return payload
    try:
        off = len(LEGACY_PREFIX) if is_legacy else len(pref)
        packed = b64decode(payload[off:])
        if len(packed) <= IV_LENGTH:
            return None
        iv = packed[:IV_LENGTH]
        cipherbytes = packed[IV_LENGTH:]
        key = _key_from_base64(base64_key)
        aes = AESGCM(key)
        return aes.decrypt(iv, cipherbytes, None).decode("utf-8")
    except Exception:
        return None


def generate_key_base64() -> str:
    return b64encode(os.urandom(KEY_LENGTH)).decode("ascii")


def derive_key_from_passphrase(passphrase: str) -> str:
    """
    Deterministically derive an AES-256 key from a passphrase using Argon2id.
    Returns base64-encoded 32-byte key material.
    """
    if not isinstance(passphrase, str):
        raise TypeError("passphrase must be a string")
    key_bytes = hash_secret_raw(
        secret=passphrase.encode("utf-8"),
        salt=ARGON2_SALT,
        time_cost=ARGON2_TIME_COST,
        memory_cost=ARGON2_MEMORY_COST_KIB,
        parallelism=ARGON2_PARALLELISM,
        hash_len=KEY_LENGTH,
        type=Type.ID,
    )
    return b64encode(key_bytes).decode("ascii")


def is_valid_key_base64(key_b64: str) -> bool:
    try:
        raw = b64decode(key_b64)
        return len(raw) == KEY_LENGTH
    except Exception:
        return False


# --- Зашифрованные вложения (фото/видео/файлы), формат AES-GCM + AAD ---
FILE_MAGIC = b"AESXYF1"


def encrypt_file_bytes(plain: bytes, mime: str, base64_key: str, layout: dict | None = None) -> bytes:
    """Шифрует произвольные байты; mime (до 255 байт UTF-8) в AAD."""
    key = _key_from_base64(base64_key)
    mime_b = mime.encode("utf-8") if isinstance(mime, str) else b"application/octet-stream"
    if len(mime_b) > 255:
        mime_b = mime_b[:255]
    magic = file_magic(layout, base64_key)
    header = magic + bytes([len(mime_b)]) + mime_b
    iv = os.urandom(IV_LENGTH)
    aes = AESGCM(key)
    ct = aes.encrypt(iv, plain, header)
    return header + iv + ct


def decrypt_file_bytes(blob: bytes, base64_key: str, layout: dict | None = None) -> tuple[str, bytes]:
    """Возвращает (mime, plaintext) или бросает ValueError."""
    if len(blob) < len(FILE_MAGIC) + 1 + IV_LENGTH + 16:
        raise ValueError("truncated blob")
    key = _key_from_base64(base64_key)
    aes = AESGCM(key)
    expected = file_magic(layout, base64_key)
    candidates = [expected]
    if expected != FILE_MAGIC:
        candidates.append(FILE_MAGIC)
    for magic in candidates:
        if not blob.startswith(magic):
            continue
        ml = blob[len(magic)]
        o = len(magic) + 1
        if len(blob) < o + ml + IV_LENGTH:
            raise ValueError("truncated mime")
        mime_b = blob[o : o + ml]
        o += ml
        iv = blob[o : o + IV_LENGTH]
        o += IV_LENGTH
        ct = blob[o:]
        header = magic + bytes([len(mime_b)]) + mime_b
        try:
            plain = aes.decrypt(iv, ct, header)
            return mime_b.decode("utf-8", errors="replace"), plain
        except Exception:
            continue
    raise ValueError("file decryption failed")
