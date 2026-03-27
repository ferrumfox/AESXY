#!/usr/bin/env python3
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY 2.2.0 — start API + mitmdump in one process (API in thread, mitmdump in subprocess)
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

PROXY_DIR = Path(__file__).resolve().parent
if str(PROXY_DIR) not in sys.path:
    sys.path.insert(0, str(PROXY_DIR))

API_PORT = 8765
MITM_PORT = 8080


def run_api():
    from aesxy.api import app
    app.run(host="127.0.0.1", port=API_PORT, use_reloader=False, threaded=True)


def main():
    parser = argparse.ArgumentParser(description="AESXY 2.2.0 — API + MITM proxy")
    parser.add_argument("--api-port", type=int, default=API_PORT)
    parser.add_argument("--mitm-port", type=int, default=MITM_PORT)
    parser.add_argument("--api-only", action="store_true", help="Only run API (no mitmdump)")
    args = parser.parse_args()

    t = threading.Thread(target=run_api, daemon=True)
    t.start()
    time.sleep(0.5)

    print("AESXY 2.2.0")
    print("  API:      http://127.0.0.1:{}".format(args.api_port))
    print("  Compose:  http://127.0.0.1:{}/compose/".format(args.api_port))
    if not args.api_only:
        addon = str(PROXY_DIR / "aesxy" / "mitm_addon.py")
        env = os.environ.copy()
        env["PYTHONPATH"] = str(PROXY_DIR)
        # Use mitmproxy.tools.mitmdump (module) or Scripts/mitmdump.exe
        scripts_dir = Path(sys.executable).parent
        mitmdump_exe = scripts_dir / ("mitmdump.exe" if sys.platform == "win32" else "mitmdump")
        if mitmdump_exe.exists():
            cmd = [str(mitmdump_exe), "-s", addon, "-p", str(args.mitm_port)]
        else:
            cmd = [sys.executable, "-m", "mitmproxy.tools.mitmdump", "-s", addon, "-p", str(args.mitm_port)]
        p = subprocess.Popen(
            cmd,
            cwd=str(PROXY_DIR),
            env=env,
        )
        print("  MITM:   127.0.0.1:{} (set browser proxy to this)".format(args.mitm_port))
        print("  Then open http://mitm.it to install the certificate.")
        try:
            p.wait()
        except KeyboardInterrupt:
            p.terminate()
    else:
        t.join()


if __name__ == "__main__":
    main()
