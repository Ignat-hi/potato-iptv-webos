#!/usr/bin/env python3
"""
tests/test_service_bundle.py — структурная проверка bundled JS-сервисов.

Проверяем то, без чего сервис не зарегистрируется на шине webOS 3.0 и не
запустится на Node 0.12.2:

  1. Каталог services/<name>/: имя начинается с id приложения (LG
     js-service-usage) и подчиняется ^[a-z0-9.+-]+$.
  2. package.json: name == каталог, main существует и лежит в каталоге.
  3. services.json: id == каталог, services[] не пуст, каждое имя
     начинается с id приложения; это JS-сервис, а не native
     (нет engine/executable).
  4. Точка входа требует webos-service и создаёт Service.
  5. Каждый .js файл сервиса — синтаксис ES5: без const/let/arrow/class/
     template literals/spread/async/await/Promise/Object.assign/Map/Set.
     Комментарии и строки вырезаются перед проверкой (regex-литералы
     остаются как есть — в этом дереве они не содержат // или /*).

Запуск:
    python -I tests/test_service_bundle.py
    python -I tests/test_service_bundle.py --self-test   # порча каждого класса

Код выхода 1 при любом FAIL.
"""

import contextlib
import json
import os
import re
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVICES_DIR = "services"
ES5_FORBIDDEN = [
    (re.compile(r"=>"), "arrow function"),
    (re.compile(r"\bconst\b"), "const"),
    (re.compile(r"\blet\b"), "let"),
    (re.compile(r"`"), "template literal"),
    (re.compile(r"\bclass\s+[A-Za-z_$]"), "class"),
    (re.compile(r"\.\.\."), "spread/rest"),
    (re.compile(r"\bfunction\s*\*"), "generator"),
    (re.compile(r"\basync\b"), "async"),
    (re.compile(r"\bawait\b"), "await"),
    (re.compile(r"\bPromise\b"), "Promise"),
    (re.compile(r"\bObject\.assign\b"), "Object.assign"),
    (re.compile(r"\bArray\.from\b"), "Array.from"),
    (re.compile(r"\.startsWith\s*\("), "String.startsWith"),
    (re.compile(r"\.endsWith\s*\("), "String.endsWith"),
    (re.compile(r"\.includes\s*\("), "Array/String.includes"),
    (re.compile(r"\bnew\s+Map\b"), "Map"),
    (re.compile(r"\bnew\s+Set\b"), "Set"),
]

CHECKS = 0
FAILED = 0
FAILURES = []


def use_utf8_output():
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            with contextlib.suppress(ValueError):
                reconfigure(encoding="utf-8", errors="replace")


use_utf8_output()


def check(ok, label, detail=""):
    global CHECKS, FAILED
    CHECKS += 1
    if ok:
        print(f"PASS {CHECKS:02d} {label}")
    else:
        FAILED += 1
        FAILURES.append(label)
        tail = f"  -- {detail}" if detail else ""
        print(f"FAIL {CHECKS:02d} {label}{tail}")
    return ok


def read_json(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def strip_js(text):
    """Вырезает // и /* */ комментарии и строковые литералы.

    Шаблонные литералы не вырезаются, а помечаются обратной кавычкой:
    это и есть нарушение ES5, которое обязано остаться видимым.
    """
    out = []
    index = 0
    length = len(text)
    state = "code"
    while index < length:
        char = text[index]
        nxt = text[index + 1] if index + 1 < length else ""
        if state == "code":
            if char == "/" and nxt == "/":
                state = "line"
                index += 2
                continue
            if char == "/" and nxt == "*":
                state = "block"
                index += 2
                continue
            if char in ("'", '"'):
                state = char
                out.append(" ")
                index += 1
                continue
            out.append(char)
            index += 1
            continue
        if state == "line":
            if char == "\n":
                state = "code"
                out.append("\n")
            index += 1
            continue
        if state == "block":
            if char == "*" and nxt == "/":
                state = "code"
                index += 2
                continue
            index += 1
            continue
        if state in ("'", '"'):
            if char == "\\":
                index += 2
                continue
            if char == state:
                state = "code"
                out.append(" ")
            index += 1
            continue
    return "".join(out)


def walk_service_js(service_dir):
    found = []
    for base, dirs, files in os.walk(service_dir):
        dirs[:] = sorted(name for name in dirs if not name.startswith("."))
        for name in sorted(files):
            if name.endswith(".js") and not name.startswith("."):
                found.append(os.path.join(base, name))
    return found


def validate(service_root):
    """-> список проблем. Пустой список = сервис корректен."""
    problems = []
    appinfo_path = os.path.join(ROOT, "appinfo.json")
    try:
        app_id = read_json(appinfo_path).get("id", "")
    except (OSError, ValueError) as err:
        return [f"appinfo.json не читается: {err}"]
    if not isinstance(app_id, str) or not app_id:
        return ["appinfo.json без id"]

    if not os.path.isdir(service_root):
        return []  # сервисов нет — не ошибка

    names = sorted(name for name in os.listdir(service_root)
                   if os.path.isdir(os.path.join(service_root, name)))
    if not names:
        return ["services/ пуст"]

    for name in names:
        service_dir = os.path.join(service_root, name)
        if not re.match(r"^[a-z0-9.+-]+$", name):
            problems.append(f"{name}: имя вне ^[a-z0-9.+-]+$")
        if not name.startswith(app_id + "."):
            problems.append(f"{name}: имя не начинается с {app_id}.")

        package_path = os.path.join(service_dir, "package.json")
        services_path = os.path.join(service_dir, "services.json")
        if not os.path.isfile(package_path):
            problems.append(f"{name}: нет package.json")
            continue
        if not os.path.isfile(services_path):
            problems.append(f"{name}: нет services.json")
            continue

        try:
            package = read_json(package_path)
        except (OSError, ValueError) as err:
            problems.append(f"{name}/package.json: {err}")
            continue
        if package.get("name") != name:
            problems.append(
                f"{name}/package.json: name={package.get('name')!r}, ожидалось {name!r}")
        main_rel = ""
        main_file = package.get("main")
        if not isinstance(main_file, str) or not main_file:
            problems.append(f"{name}/package.json: нет main")
        else:
            main_rel = main_file[2:] if main_file.startswith("./") else main_file
            if not os.path.isfile(os.path.join(service_dir, main_rel)):
                problems.append(f"{name}/package.json: main={main_file!r} не существует")

        try:
            manifest = read_json(services_path)
        except (OSError, ValueError) as err:
            problems.append(f"{name}/services.json: {err}")
            continue
        if manifest.get("id") != name:
            problems.append(
                f"{name}/services.json: id={manifest.get('id')!r}, ожидалось {name!r}")
        if manifest.get("engine") or manifest.get("executable"):
            problems.append(f"{name}/services.json: engine/executable — это native-сервис")
        entries = manifest.get("services")
        if not isinstance(entries, list) or not entries:
            problems.append(f"{name}/services.json: services[] пуст")
        else:
            entry_names = []
            for entry in entries:
                entry_name = entry.get("name") if isinstance(entry, dict) else None
                if not isinstance(entry_name, str):
                    problems.append(f"{name}/services.json: элемент без name")
                    continue
                entry_names.append(entry_name)
                if not entry_name.startswith(app_id + "."):
                    problems.append(
                        f"{name}/services.json: {entry_name!r} не начинается с {app_id}.")
            if name not in entry_names:
                problems.append(f"{name}/services.json: нет записи {name!r}")

        main_path = os.path.join(service_dir, main_rel) if main_rel else ""
        if main_path and os.path.isfile(main_path):
            with open(main_path, encoding="utf-8") as fh:
                source = fh.read()
            if "require('webos-service')" not in source and 'require("webos-service")' not in source:
                problems.append(f"{name}/{main_rel}: нет require('webos-service')")
            if not re.search(r"new\s+Service\s*\(", source):
                problems.append(f"{name}/{main_rel}: нет new Service(...)")

        for js_path in walk_service_js(service_dir):
            rel = os.path.relpath(js_path, service_root).replace(os.sep, "/")
            with open(js_path, encoding="utf-8") as fh:
                code = strip_js(fh.read())
            for pattern, label in ES5_FORBIDDEN:
                if pattern.search(code):
                    problems.append(f"{rel}: ES6 {label}")

    return problems


def self_test():
    """Каждая порча обязана дать FAIL именно своей проверки."""
    global CHECKS, FAILED, FAILURES
    app_id = read_json(os.path.join(ROOT, "appinfo.json"))["id"]
    service_name = f"{app_id}.relay"
    real_root = os.path.join(ROOT, SERVICES_DIR)
    if not os.path.isdir(os.path.join(real_root, service_name)):
        print(f"SELF-TEST SKIP: нет services/{service_name}")
        return True

    def make_root():
        temp_root = tempfile.mkdtemp(prefix="orbit-service-bundle-")
        target = os.path.join(temp_root, SERVICES_DIR, service_name)
        shutil.copytree(os.path.join(real_root, service_name), target)
        return temp_root, target

    def mutate_json(target, filename, key, value):
        path = os.path.join(target, filename)
        data = read_json(path)
        data[key] = value
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(data, fh)

    def case_with_patch(label, expected, patch):
        temp_root, target = make_root()
        try:
            patch(target)
            problems = validate(os.path.join(temp_root, SERVICES_DIR))
            ok = any(expected in problem for problem in problems)
            print(f"SELF-TEST {'PASS' if ok else 'FAIL'}: {label} "
                  f"({'; '.join(problems[:3]) if problems else 'проблем нет'})")
            return ok
        finally:
            shutil.rmtree(temp_root, ignore_errors=True)

    passed = True
    passed &= case_with_patch(
        "package.json name",
        "package.json: name=",
        lambda target: mutate_json(target, "package.json", "name", "com.orbit.iptv.wrong"))
    passed &= case_with_patch(
        "services.json id",
        "services.json: id=",
        lambda target: mutate_json(target, "services.json", "id", "com.orbit.iptv.wrong"))
    passed &= case_with_patch(
        "services.json without the service entry",
        "нет записи",
        lambda target: mutate_json(
            target, "services.json", "services",
            [{"name": f"{app_id}.other"}]))
    passed &= case_with_patch(
        "native engine",
        "engine/executable",
        lambda target: mutate_json(target, "services.json", "engine", "native"))
    passed &= case_with_patch(
        "missing main file",
        "main=",
        lambda target: os.remove(os.path.join(target, "main.js")))

    # ES5 reason: the check itself must catch a real arrow function.
    temp_root, target = make_root()
    try:
        with open(os.path.join(target, "main.js"), "a", encoding="utf-8") as fh:
            fh.write("\nvar bad = () => 1;\n")
        problems = validate(os.path.join(temp_root, SERVICES_DIR))
        ok = any("ES6 arrow function" in problem for problem in problems)
        print(f"SELF-TEST {'PASS' if ok else 'FAIL'}: ES5 arrow "
              f"({'; '.join(problems[:3]) if problems else 'проблем нет'})")
        passed &= ok
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)

    return bool(passed)


def main(argv):
    unknown = [arg for arg in argv if arg.startswith("--") and arg != "--self-test"]
    if unknown:
        print("неизвестный флаг: " + ", ".join(unknown))
        return 2

    real_root = os.path.join(ROOT, SERVICES_DIR)
    problems = validate(real_root)
    for problem in problems:
        check(False, problem)
    if not problems:
        check(True, "services/: манифесты, точка входа и ES5-синтаксис корректны")

    ok = True
    if "--self-test" in argv:
        ok = self_test()

    print(f"\n{CHECKS} checks, {FAILED} failed")
    if FAILED or not ok:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
