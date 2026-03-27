#!/usr/bin/env python3
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY 2.2.0 — API server (keys, encrypt, decrypt). Run mitmdump separately for traffic rewrite.
from __future__ import annotations

import argparse
import sys
from pathlib import Path

PROXY_DIR = Path(__file__).resolve().parent
if str(PROXY_DIR) not in sys.path:
    sys.path.insert(0, str(PROXY_DIR))

from aesxy.api import run as run_api, API_PORT


def main() -> None:
    parser = argparse.ArgumentParser(description="AESXY 2.2.0 — API server")
    parser.add_argument("--port", type=int, default=API_PORT, help=f"API port (default {API_PORT})")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host")
    args = parser.parse_args()
    print("AESXY 2.2.0 — API: http://{}:{}  (Compose: http://{}:{}/compose/)".format(
        args.host, args.port, args.host, args.port
    ))
    print("MITM proxy (run in another terminal): cd proxy && mitmdump -s aesxy/mitm_addon.py -p 8080")
    run_api(host=args.host, port=args.port)


if __name__ == "__main__":
    main()
