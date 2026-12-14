"""Run the retired account/novel UI tests with the last V2 frontend, offline."""
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
V2 = "275f02c7766f96e49ffcb67f51a33099508b2d2f"
FILES = ("app.js", "style.css", "index.html", "admin.html", "tv.html", "api_routing.js",
         "history_state.js", "auth_session.js", "vod_client.js", "manifest.json", "icon.svg")


def main():
    with tempfile.TemporaryDirectory(prefix="novahub-v2-") as folder:
        for prefix in ("", "docs/"):
            for name in FILES:
                file = Path(folder, prefix, name)
                file.parent.mkdir(exist_ok=True, parents=True)
                file.write_bytes(subprocess.check_output(["git", "show", V2 + ":" + prefix + name], cwd=ROOT))
        test_dir = Path(folder) / "tests"
        test_dir.mkdir()
        for test in (ROOT / "tests" / "v2").glob("*.cjs"):
            (test_dir / test.name).write_bytes(test.read_bytes())
        tests = sorted(test_dir.glob("*.cjs"))
        subprocess.run(["node", "--test", "--test-isolation=none", *tests], cwd=folder, check=True)


if __name__ == "__main__":
    main()
