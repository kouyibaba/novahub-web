"""Build or check the exact web bundle shared by Pages and the Android app."""
import argparse
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "web-version.json"
ANDROID = ROOT / "android-app/app/src/main/assets/web"


def sync(check):
    info = json.loads((ROOT / MANIFEST).read_bytes())
    names = info["files"]
    if not names or any(Path(n).name != n or n.startswith(".") for n in names):
        raise ValueError("Unexpected web asset path")
    files = {name: (ROOT / name).read_bytes().replace(b"\r\n", b"\n") for name in names}
    version = info["version"]
    build = str(info["build"])
    js = files["app.js"].decode("utf-8")
    expected = f'const WEB_VERSION = "{version}";'
    if expected not in js:
        raise ValueError("Update WEB_VERSION and web-version.json together")
    sources = json.loads(files["sources.json"])
    embedded = json.loads(js.split("const BUILTIN_VOD_SOURCES = ", 1)[1].split(";", 1)[0])
    if sources != embedded:
        raise ValueError("sources.json does not match the bundled catalog")
    html = files["index.html"].decode("utf8")
    for asset in re.findall(r'(?:src|href)="([^:/?#"]+\.(?:js|css|json|svg))(?:\?[^"]*)?"', html):
        if asset not in names:
            raise ValueError(f"Asset missing from web manifest: {asset}")
    files["index.html"] = re.sub(r'((?:src|href)="[^:/?"]+\.(?:js|css))\?v=[^"]+', r'\g<1>?v=' + build, html).encode()
    info["sha256"] = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
    files[MANIFEST] = (json.dumps(info, ensure_ascii=False, indent=2) + "\n").encode()
    ANDROID = ROOT / "android-app/app/src/main/assets/web"
    CAR5_ANDROID = ROOT / "android-car5/app/src/main/assets/web"
    extra_targets = [
        ("legacy.html", [ROOT / "docs/legacy.html", CAR5_ANDROID / "legacy.html"]),
        ("sources.json", [CAR5_ANDROID / "sources.json"]),
    ]
    missing = []
    for folder in (ROOT, ROOT / "docs", ANDROID):
        for name, data in files.items():
            dst = folder / name
            if dst.exists() and dst.read_bytes() == data:
                continue
            if check:
                missing.append(str(dst.relative_to(ROOT)))
            else:
                dst.parent.mkdir(exist_ok=True, parents=True)
                dst.write_bytes(data)
    for src_name, targets in extra_targets:
        src_data = (ROOT / src_name).read_bytes().replace(b"\r\n", b"\n")
        for dst in (ROOT / src_name, *targets):
            if dst.exists() and dst.read_bytes() == src_data:
                continue
            if check:
                missing.append(str(dst.relative_to(ROOT)))
            else:
                dst.parent.mkdir(exist_ok=True, parents=True)
                dst.write_bytes(src_data)
    if missing:
        raise SystemExit("Out of sync: " + ", ".join(missing))
    print(f"{version} build {build} / {len(names)} files / 3 locations")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    sync(parser.parse_args().check)
