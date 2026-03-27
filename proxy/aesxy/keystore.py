# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY — key storage on host (file-based)
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

DEFAULT_DIR = Path(os.environ.get("AESXY_HOME", Path.home() / ".aesxy"))
KEYS_FILE = "keys.json"
SETTINGS_FILE = "settings.json"


def _dir() -> Path:
    d = DEFAULT_DIR
    d.mkdir(parents=True, exist_ok=True)
    return d


def load_keys() -> list[dict[str, Any]]:
    from . import crypto
    p = _dir() / KEYS_FILE
    if not p.exists():
        return []
    with open(p, "r", encoding="utf-8") as f:
        data = json.load(f)
    keys = data if isinstance(data, list) else []
    changed = False
    for k in keys:
        if not isinstance(k, dict):
            continue
        old_layout = k.get("cipherLayout")
        new_layout = crypto.normalize_layout(old_layout, k.get("key"))
        k["cipherLayout"] = new_layout
        if old_layout != new_layout:
            changed = True
    if changed:
        save_keys(keys)
    return keys


def save_keys(keys: list[dict[str, Any]]) -> None:
    with open(_dir() / KEYS_FILE, "w", encoding="utf-8") as f:
        json.dump(keys, f, indent=2)


def load_settings() -> dict[str, Any]:
    p = _dir() / SETTINGS_FILE
    if not p.exists():
        return {"active_key_name": None, "enabled": True}
    with open(p, "r", encoding="utf-8") as f:
        return json.load(f)


def save_settings(settings: dict[str, Any]) -> None:
    defaults = {"active_key_name": None, "enabled": True}
    merged = {**defaults, **(settings or {})}
    with open(_dir() / SETTINGS_FILE, "w", encoding="utf-8") as f:
        json.dump(merged, f, indent=2)


def get_encryption_enabled() -> bool:
    settings = load_settings()
    return bool(settings.get("enabled", True))


def set_encryption_enabled(enabled: bool) -> None:
    settings = load_settings()
    settings["enabled"] = bool(enabled)
    save_settings(settings)


def get_active_key() -> dict[str, Any] | None:
    keys = load_keys()
    settings = load_settings()
    name = settings.get("active_key_name")
    if not name:
        return keys[0] if keys else None
    for k in keys:
        if k.get("name") == name:
            return k
    return keys[0] if keys else None


def set_active_key(name: str | None) -> None:
    settings = load_settings()
    settings["active_key_name"] = name
    save_settings(settings)


def keys_meta() -> list[dict[str, Any]]:
    """Return list of key metadata (no key material)."""
    keys = load_keys()
    meta: list[dict[str, Any]] = []
    for k in keys:
        meta.append(
            {
                "name": k.get("name"),
                "created": k.get("created", ""),
                "passphraseDerived": bool(k.get("passphraseDerived", False)),
                "cipherPrefix": (k.get("cipherLayout") or {}).get("prefix"),
            }
        )
    return meta


def _validate_key_b64(key_b64: str) -> None:
    from . import crypto

    if not crypto.is_valid_key_base64(key_b64):
        raise ValueError("Invalid AES-256 key (expected base64 of 32 bytes)")


def add_key(name: str, key_b64: str, created: str | None = None, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    import datetime
    keys = load_keys()
    if any(k.get("name") == name for k in keys):
        raise ValueError("Key name already exists")
    _validate_key_b64(key_b64)
    entry: dict[str, Any] = {"name": name, "key": key_b64, "created": created or datetime.date.today().isoformat()}
    if extra:
        entry.update(extra)
    keys.append(entry)
    save_keys(keys)
    return entry


def generate_key(name: str) -> dict[str, Any]:
    from . import crypto
    key_b64 = crypto.generate_key_base64()
    layout = crypto.generate_random_layout()
    return add_key(name, key_b64, extra={"passphraseDerived": False, "cipherLayout": layout})


def generate_key_from_passphrase(name: str, passphrase: str, salt_version: str = "aesxy-argon2id-v1") -> dict[str, Any]:
    from . import crypto

    if not passphrase or not isinstance(passphrase, str):
        raise ValueError("passphrase is required")
    key_b64 = crypto.derive_key_from_passphrase(passphrase)
    layout = crypto.layout_from_passphrase(passphrase)
    return add_key(
        name, key_b64, extra={"passphraseDerived": True, "saltVersion": salt_version, "cipherLayout": layout}
    )


def rename_key(old_name: str, new_name: str) -> None:
    keys = load_keys()
    if any(k.get("name") == new_name for k in keys):
        raise ValueError("New key name already exists")
    target = None
    for k in keys:
        if k.get("name") == old_name:
            target = k
            break
    if not target:
        raise ValueError("Key not found")
    target["name"] = new_name
    save_keys(keys)
    settings = load_settings()
    if settings.get("active_key_name") == old_name:
        settings["active_key_name"] = new_name
        save_settings(settings)


def delete_key(name: str) -> None:
    keys = load_keys()
    keys = [k for k in keys if k.get("name") != name]
    save_keys(keys)
    settings = load_settings()
    if settings.get("active_key_name") == name:
        settings["active_key_name"] = keys[0].get("name") if keys else None
        save_settings(settings)


def get_key_by_name(name: str) -> dict[str, Any] | None:
    keys = load_keys()
    for k in keys:
        if k.get("name") == name:
            return k
    return None


def export_key_by_name(name: str) -> dict[str, Any]:
    key = get_key_by_name(name)
    if not key:
        raise ValueError("Key not found")
    return key


def export_all_keys() -> list[dict[str, Any]]:
    return load_keys()


def _normalize_import_entry(entry: Any) -> dict[str, Any] | None:
    if not isinstance(entry, dict):
        return None
    name = entry.get("name")
    key_b64 = entry.get("key")
    if not isinstance(name, str) or not name.strip():
        return None
    if not isinstance(key_b64, str) or not key_b64.strip():
        return None

    try:
        _validate_key_b64(key_b64.strip())
    except ValueError:
        return None

    normalized: dict[str, Any] = {
        "name": name.strip(),
        "key": key_b64.strip(),
        "created": entry.get("created", ""),
        "passphraseDerived": bool(entry.get("passphraseDerived", False)),
    }
    from . import crypto
    layout = crypto.normalize_layout(entry.get("cipherLayout"), key_b64.strip())
    normalized["cipherLayout"] = layout
    if not normalized["created"]:
        normalized["created"] = None
    if isinstance(entry.get("saltVersion"), str):
        normalized["saltVersion"] = entry.get("saltVersion")
    return normalized


def import_keys_from_json(json_text: str) -> list[dict[str, Any]]:
    try:
        parsed = json.loads(json_text)
    except Exception:
        raise ValueError("Invalid JSON")

    incoming = parsed if isinstance(parsed, list) else [parsed]
    normalized = []
    for e in incoming:
        n = _normalize_import_entry(e)
        if n:
            normalized.append(n)

    if not normalized:
        raise ValueError("No valid keys to import")

    keys = load_keys()
    existing_names = {k.get("name") for k in keys}

    imported: list[dict[str, Any]] = []
    import datetime
    today = datetime.date.today().isoformat()
    for n in normalized:
        name = n["name"]
        i = 1
        while name in existing_names:
            name = f"{n['name']}_{i}"
            i += 1
        existing_names.add(name)

        entry = {
            "name": name,
            "key": n["key"],
            "created": n.get("created") or today,
            "passphraseDerived": bool(n.get("passphraseDerived", False)),
            "cipherLayout": n.get("cipherLayout"),
        }
        if "saltVersion" in n:
            entry["saltVersion"] = n["saltVersion"]
        imported.append(entry)

    merged = keys + imported
    save_keys(merged)

    settings = load_settings()
    if not settings.get("active_key_name") and imported:
        settings["active_key_name"] = imported[0]["name"]
        save_settings(settings)

    return imported
