# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY — HTTP API for extension (keys meta, encrypt, decrypt) + static Secure Composer
from __future__ import annotations

from pathlib import Path

from base64 import b64decode, b64encode

from flask import Flask, jsonify, request, send_from_directory

from . import crypto, keystore

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 45 * 1024 * 1024  # ~34 MiB base64 JSON для файлов
STATIC_COMPOSE_DIR = Path(__file__).resolve().parent / "static_compose"
API_PORT = 8765

MAX_FILE_PLAIN_BYTES = 32 * 1024 * 1024


@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


@app.route("/compose/", methods=["GET"])
@app.route("/compose", methods=["GET"])
def compose_index():
    """Secure Composer UI (plaintext never typed in vk.com)."""
    if not STATIC_COMPOSE_DIR.is_dir():
        return jsonify({"error": "compose static not found"}), 404
    return send_from_directory(STATIC_COMPOSE_DIR, "index.html")


@app.route("/compose/<path:filename>", methods=["GET"])
def compose_static(filename: str):
    if not STATIC_COMPOSE_DIR.is_dir():
        return jsonify({"error": "compose static not found"}), 404
    if "/" in filename or "\\" in filename or ".." in filename:
        return jsonify({"error": "bad path"}), 400
    target = (STATIC_COMPOSE_DIR / filename).resolve()
    try:
        target.relative_to(STATIC_COMPOSE_DIR.resolve())
    except ValueError:
        return jsonify({"error": "bad path"}), 400
    if not target.is_file():
        return jsonify({"error": "not found"}), 404
    return send_from_directory(STATIC_COMPOSE_DIR, filename)


@app.route("/health", methods=["GET"])
def health():
    keys = keystore.load_keys()
    active = keystore.get_active_key()
    return jsonify({
        "ok": True,
        "service": "aesxy",
        "version": "2.2.0",
        "keys_count": len(keys),
        "active_key": active.get("name") if active else None,
        "encryption_enabled": keystore.get_encryption_enabled(),
        "cipher_prefix": crypto.payload_prefix(active.get("cipherLayout"), active.get("key")) if active else None,
        "file_marker_prefix": (active.get("cipherLayout") or {}).get("fileMarkerPrefix") if active else None,
    })


@app.route("/keys", methods=["GET"])
def keys_list():
    return jsonify(keystore.keys_meta())


@app.route("/keys/active", methods=["GET", "POST"])
def keys_active():
    if request.method == "GET":
        active = keystore.get_active_key()
        return jsonify({"active_key_name": active.get("name") if active else None})
    data = request.get_json() or {}
    name = data.get("name")
    if name and not keystore.get_key_by_name(name):
        return jsonify({"error": "Key not found"}), 400
    keystore.set_active_key(name)
    return jsonify({"ok": True, "active_key_name": name})


@app.route("/keys/generate", methods=["POST"])
def keys_generate():
    data = request.get_json() or {}
    name = data.get("name") or "default"
    try:
        entry = keystore.generate_key(name)
        return jsonify({"ok": True, "name": entry["name"], "created": entry["created"]})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400


@app.route("/keys/add", methods=["POST"])
def keys_add():
    data = request.get_json() or {}
    name = data.get("name")
    key_b64 = data.get("key")
    if not name or not key_b64:
        return jsonify({"error": "name and key required"}), 400
    try:
        layout = crypto.layout_from_key_b64(key_b64)
        entry = keystore.add_key(name, key_b64, extra={"passphraseDerived": False, "cipherLayout": layout})
        return jsonify({"ok": True, "name": entry["name"]})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400


@app.route("/keys/generate_from_passphrase", methods=["POST"])
def keys_generate_from_passphrase():
    data = request.get_json() or {}
    name = data.get("name") or "default"
    passphrase = data.get("passphrase")
    try:
        entry = keystore.generate_key_from_passphrase(name, passphrase)
        return jsonify(
            {"ok": True, "name": entry["name"], "created": entry["created"], "passphraseDerived": True}
        )
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/keys/rename", methods=["POST"])
def keys_rename():
    data = request.get_json() or {}
    old_name = data.get("oldName") or data.get("old_name")
    new_name = data.get("newName") or data.get("new_name")
    if not old_name or not new_name:
        return jsonify({"error": "oldName and newName required"}), 400
    try:
        keystore.rename_key(old_name, new_name)
        return jsonify({"ok": True, "oldName": old_name, "newName": new_name})
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/keys/<name>", methods=["DELETE"])
def keys_delete(name: str):
    try:
        keystore.delete_key(name)
        return jsonify({"ok": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/keys/export/active", methods=["GET"])
def keys_export_active():
    active = keystore.get_active_key()
    if not active:
        return jsonify({"error": "no active key"}), 400
    return jsonify(active)


@app.route("/keys/export/all", methods=["GET"])
def keys_export_all():
    return jsonify(keystore.export_all_keys())


@app.route("/keys/import", methods=["POST"])
def keys_import():
    data = request.get_json() or {}
    json_text = data.get("jsonText") or data.get("json_text")
    if not isinstance(json_text, str) or not json_text.strip():
        return jsonify({"error": "jsonText is required"}), 400
    try:
        imported = keystore.import_keys_from_json(json_text)
        return jsonify({"ok": True, "importedCount": len(imported)})
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/settings/encryption", methods=["GET", "POST"])
def settings_encryption():
    if request.method == "GET":
        return jsonify({"enabled": keystore.get_encryption_enabled()})

    data = request.get_json() or {}
    enabled = data.get("enabled")
    if not isinstance(enabled, bool):
        return jsonify({"error": "enabled must be boolean"}), 400
    keystore.set_encryption_enabled(enabled)
    return jsonify({"ok": True, "enabled": enabled})


@app.route("/encrypt", methods=["POST"])
def encrypt():
    data = request.get_json() or {}
    plaintext = data.get("plaintext", "")
    if not isinstance(plaintext, str):
        return jsonify({"error": "plaintext must be string"}), 400
    key = keystore.get_active_key()
    if not key:
        return jsonify({"error": "no active key"}), 400
    try:
        ciphertext = crypto.encrypt(plaintext, key["key"], key.get("cipherLayout"))
        return jsonify({"ciphertext": ciphertext})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/decrypt", methods=["POST"])
def decrypt():
    data = request.get_json() or {}
    ciphertext = data.get("ciphertext", "")
    if not isinstance(ciphertext, str):
        return jsonify({"error": "ciphertext must be string"}), 400
    key = keystore.get_active_key()
    if not key:
        return jsonify({"error": "no active key"}), 400
    if not crypto.looks_like_payload(ciphertext, key.get("cipherLayout")):
        return jsonify({"plaintext": ciphertext})
    plaintext = crypto.decrypt(ciphertext, key["key"], key.get("cipherLayout"))
    if plaintext is None:
        return jsonify({"error": "decryption failed"}), 400
    return jsonify({"plaintext": plaintext})


@app.route("/encrypt_file", methods=["POST"])
def encrypt_file():
    """JSON: fileBase64, mime (optional). Возвращает encryptedBase64 (формат из layout ключа)."""
    data = request.get_json() or {}
    b64 = data.get("fileBase64")
    mime = data.get("mime") or "application/octet-stream"
    if not isinstance(b64, str) or not b64.strip():
        return jsonify({"error": "fileBase64 required"}), 400
    if not isinstance(mime, str):
        return jsonify({"error": "mime must be string"}), 400
    try:
        raw = b64decode(b64)
    except Exception:
        return jsonify({"error": "invalid base64"}), 400
    if len(raw) > MAX_FILE_PLAIN_BYTES:
        return jsonify({"error": f"file too large (max {MAX_FILE_PLAIN_BYTES} bytes)"}), 400
    key = keystore.get_active_key()
    if not key:
        return jsonify({"error": "no active key"}), 400
    try:
        enc = crypto.encrypt_file_bytes(raw, mime, key["key"], key.get("cipherLayout"))
        return jsonify({"encryptedBase64": b64encode(enc).decode("ascii"), "mime": mime})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/decrypt_file", methods=["POST"])
def decrypt_file():
    """JSON: encryptedBase64 → mime, fileBase64 (plaintext файла)."""
    data = request.get_json() or {}
    b64 = data.get("encryptedBase64")
    if not isinstance(b64, str) or not b64.strip():
        return jsonify({"error": "encryptedBase64 required"}), 400
    try:
        blob = b64decode(b64)
    except Exception:
        return jsonify({"error": "invalid base64"}), 400
    key = keystore.get_active_key()
    if not key:
        return jsonify({"error": "no active key"}), 400
    try:
        mime, plain = crypto.decrypt_file_bytes(blob, key["key"], key.get("cipherLayout"))
        return jsonify({"mime": mime, "fileBase64": b64encode(plain).decode("ascii")})
    except Exception as e:
        return jsonify({"error": str(e)}), 400


def run(host: str = "127.0.0.1", port: int = API_PORT, debug: bool = False):
    app.run(host=host, port=port, debug=debug, use_reloader=False)
