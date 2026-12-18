"""Moteur Python de l'application de bureau (Tauri).

Lancé en arrière-plan par l'application ; il sert l'API sur 127.0.0.1 et
s'arrête seul quand l'application se ferme (surveillance du processus parent).

    somachame-moteur --port 8765 --parent-pid 1234
"""

from __future__ import annotations

import argparse
import os
import sys
import threading
import time


def _surveiller(pid: int) -> None:
    """Quitte dès que le processus de l'application disparaît."""
    if sys.platform == "win32":
        import ctypes

        SYNCHRONIZE, INFINITE = 0x00100000, 0xFFFFFFFF
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(SYNCHRONIZE, False, pid)
        if h:
            k32.WaitForSingleObject(h, INFINITE)
            os._exit(0)
    while True:  # autres systèmes, ou handle refusé
        try:
            os.kill(pid, 0)
        except OSError:
            os._exit(0)
        time.sleep(2)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--parent-pid", type=int, default=0)
    a = p.parse_args()
    if a.parent_pid:
        threading.Thread(target=_surveiller, args=(a.parent_pid,), daemon=True).start()

    import uvicorn

    from app import app

    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning")


if __name__ == "__main__":
    main()
