#!/usr/bin/env python3
"""Локальный линт-гейт: те же четыре линтера, что и в CI.

Запуск из корня репозитория:

    python tools/lint.py

JS-линтеры ищутся в PATH, затем в .lint/node_modules/.bin и
node_modules/.bin; каталог можно задать через --node-bin или LINT_NODE_BIN.
Python-линтеры запускаются как `python -m ruff` и `python -m pylint`.
Код выхода 0 — все четыре линтера чисты, 1 — есть нарушения или линтер
не найден.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIRS = ("tools", "tests")


def _windows_names(name: str) -> list[str]:
    if os.name != "nt":
        return [name]
    return [name + ".cmd", name + ".exe", name + ".bat", name]


def find_node_tool(name: str, node_bin: str | None) -> str | None:
    """Возвращает путь к исполняемому файлу линтера или None."""
    dirs: list[Path] = []
    if node_bin:
        dirs.append(Path(node_bin))
    env_bin = os.environ.get("LINT_NODE_BIN")
    if env_bin:
        dirs.append(Path(env_bin))
    dirs.append(ROOT / ".lint" / "node_modules" / ".bin")
    dirs.append(ROOT / "node_modules" / ".bin")

    for directory in dirs:
        for candidate in _windows_names(name):
            path = directory / candidate
            if path.is_file():
                return str(path)
    for candidate in _windows_names(name):
        found = shutil.which(candidate)
        if found:
            return found
    return None


def python_files() -> list[str]:
    files: list[Path] = []
    for directory in PYTHON_DIRS:
        files.extend(sorted((ROOT / directory).glob("*.py")))
    return [path.relative_to(ROOT).as_posix() for path in files]


def build_commands(node_bin: str | None) -> list[tuple[str, list[str]]]:
    eslint = find_node_tool("eslint", node_bin)
    jshint = find_node_tool("jshint", node_bin)
    commands: list[tuple[str, list[str]]] = []

    if eslint:
        commands.append(("ESLint", [eslint, ".", "--max-warnings", "0"]))
    else:
        commands.append(("ESLint", []))
    if jshint:
        commands.append(("JSHint", [jshint, "js", "tests", "tools"]))
    else:
        commands.append(("JSHint", []))
    commands.append(("Ruff", [sys.executable, "-m", "ruff", "check", "."]))
    commands.append(
        ("Pylint", [sys.executable, "-m", "pylint", "--rcfile=pylintrc", *python_files()])
    )
    return commands


def run_linter(name: str, command: list[str]) -> bool:
    if not command:
        print(f"[FAIL] {name}: исполняемый файл не найден")
        print("       npm install --prefix .lint eslint@8.57.1 jshint@2.13.6")
        return False

    print(f"[RUN ] {name}: {' '.join(command)}")
    result = subprocess.run(
        command,
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    output = (result.stdout + result.stderr).strip()
    if output:
        print(output)
    if result.returncode != 0:
        print(f"[FAIL] {name}: код {result.returncode}")
        return False
    print(f"[ OK ] {name}")
    return True


def _utf8_streams() -> None:
    """Windows-консоль по умолчанию cp1252: кириллица в выводе роняет print."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")


def main() -> int:
    _utf8_streams()
    parser = argparse.ArgumentParser(description="Запустить линт-гейт проекта.")
    parser.add_argument(
        "--node-bin",
        default=None,
        help="каталог node_modules/.bin с eslint и jshint",
    )
    args = parser.parse_args()

    results = []
    for name, command in build_commands(args.node_bin):
        results.append((name, run_linter(name, command)))
        print()

    failed = [name for name, ok in results if not ok]
    if failed:
        print("Линт-гейт: FAIL — " + ", ".join(failed))
        return 1
    print("Линт-гейт: OK — ESLint, JSHint, Ruff, Pylint чисты")
    return 0


if __name__ == "__main__":
    sys.exit(main())
