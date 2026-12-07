#!/usr/bin/env python3
"""Отдаёт tools/hw-probe по HTTP для проверки HLS на телевизоре.

Запуск из корня репозитория:

    python tools/hw-probe/serve.py
    python tools/hw-probe/serve.py --port 8080 --dir tools/hw-probe

Скрипт добавляет CORS и запрещает кэширование. Range-запросы не
поддерживаются: 12-секундные сегменты отдаются целиком, чего достаточно
для нативного HLS-плеера. CORS нужен на случай, если платформенный
демультиплексор запрашивает сегменты из страницы.
"""

from __future__ import annotations

import argparse
import http.server
import os
import socketserver
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent


def _utf8_streams() -> None:
    """Windows-консоль по умолчанию cp1252: кириллица в пути роняет print."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")


def make_handler(directory: str) -> type[http.server.SimpleHTTPRequestHandler]:
    """Обработчик с CORS и без журнала на каждый сегмент."""

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, directory=directory, **kwargs)

        def end_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, format: str, *args: object) -> None:
            # Имя format повторяет сигнатуру BaseHTTPRequestHandler;
            # журнал на каждый сегмент не нужен.
            del format, args

    return Handler


def main() -> int:
    _utf8_streams()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--dir", default=str(ROOT))
    args = parser.parse_args()

    handler = make_handler(os.path.abspath(args.dir))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("0.0.0.0", args.port), handler) as httpd:
        print(f"serving {os.path.abspath(args.dir)} on http://0.0.0.0:{args.port}/")
        print(f"open http://<PC-IP>:{args.port}/probe.html in the TV browser")
        httpd.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
