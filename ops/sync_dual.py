#!/usr/bin/env python3
"""NovaHub 平板 + 43 云服务器 双节点代码同步、SQLite 一致性备份同步与运维管理工具。

凭据统一从仓库外 C:\\Users\\kkkyyy\\Documents\\novahub-keys\\ 读取，不进入公开仓库。
"""

import argparse
import base64
import json
import os
import pathlib
import socket
import subprocess
import sys
import time
import paramiko

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
KEY_DIR = pathlib.Path(r"C:\Users\kkkyyy\Documents\novahub-keys")

SYNC_FILES = [
    "server.py", "db.py", "catalog.py", "safe_http.py", "sync_state.py",
    "source_probe.py", "sources.json", "backup_db.py", "admin_cli.py",
    "index.html", "app.js", "style.css", "seed_data.js", "source_importer.js", "local_engine.js", "web-version.json", "admin.html", "tv.html",
    "history_state.js", "vod_client.js", "auth_session.js", "api_routing.js", "manifest.json", "icon.svg",
]


def load_pad_password() -> str:
    txt = (KEY_DIR / "PAD_SSH_PASSWORD.md").read_text(encoding="utf-8")
    for line in txt.splitlines():
        if "最新密码" in line and "|" in line:
            parts = [p.strip() for p in line.split("|") if p.strip()]
            for p in parts:
                if p.startswith("`") and p.endswith("`"):
                    return p.strip("`")
    raise RuntimeError("无法从 PAD_SSH_PASSWORD.md 解析平板密码")


def load_s43_cfg() -> dict:
    return json.loads((KEY_DIR / "server43.json").read_text(encoding="utf-8"))


def _ensure_pad_forward():
    """确保本地 8022 端口已通过 ADB 转发到平板 SSH。"""
    try:
        with socket.create_connection(("127.0.0.1", 8022), timeout=2):
            return
    except OSError:
        pass
    print("[Pad] 正在建立 ADB 8022 端口转发...", flush=True)
    subprocess.run(
        ["adb", "-s", "14243503", "forward", "tcp:8022", "tcp:8022"],
        check=True,
        timeout=8,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def connect_pad():
    """连接平板 Termux SSH。"""
    _ensure_pad_forward()
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(
        "127.0.0.1",
        8022,
        "u0_a295",
        load_pad_password(),
        timeout=12,
        banner_timeout=20,
        auth_timeout=15,
    )
    return c, "/data/data/com.termux/files/home/novahub"


def connect_s43():
    """连接 43 服务器 SSH，带有限重试与超时保护。"""
    cfg = load_s43_cfg()
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    max_attempts = 3
    for i in range(max_attempts):
        try:
            c.connect(
                cfg["host"],
                int(cfg["port"]),
                cfg["user"],
                cfg["password"],
                timeout=12,
                banner_timeout=20,
                auth_timeout=15,
            )
            return c, cfg["workdir"]
        except Exception as exc:
            if i == max_attempts - 1:
                raise
            print(f"[S43] SSH 连接重试 ({i + 1}/{max_attempts - 1}): {type(exc).__name__}", flush=True)
            time.sleep(2)


def run_remote(ssh, cmd: str, timeout: int = 60) -> str:
    """在远端执行 Shell 命令并带通道超时控制。"""
    _, o, e = ssh.exec_command(cmd, timeout=timeout)
    o.channel.settimeout(timeout)
    code = o.channel.recv_exit_status()
    out = o.read().decode("utf-8", "replace")
    err = e.read().decode("utf-8", "replace")
    if code != 0:
        raise RuntimeError(f"远端命令执行失败 ({code}): {err or out}")
    return out.strip()


def run_remote_py(ssh, py_code: str, cwd: str = "", timeout: int = 60) -> str:
    b64 = base64.b64encode(py_code.encode("utf-8")).decode("ascii")
    prefix = f"cd {cwd} && " if cwd else ""
    return run_remote(ssh, f"{prefix}python3 -c \"import base64; exec(base64.b64decode('{b64}').decode())\"", timeout=timeout)


def cmd_status():
    """分别检查平板与 43 节点运行状态。"""
    pad = None
    try:
        pad, pdir = connect_pad()
        p_out = run_remote(
            pad,
            f"curl -s -o /dev/null -w '%{{http_code}}' http://127.0.0.1:11785/api/config && echo ''; "
            f"cat {pdir}/.current_tunnel_url 2>/dev/null || true",
        )
        print("[Pad]", p_out.replace("\n", " | "), flush=True)
    except Exception as exc:
        print(f"[Pad] 状态检查失败: {exc}", flush=True)
    finally:
        if pad is not None:
            pad.close()

    s43 = None
    try:
        s43, sdir = connect_s43()
        s_out = run_remote(
            s43,
            f"systemctl is-active novahub-server novahub-tunnel | tr '\\n' ' '; echo ''; "
            f"curl -s -o /dev/null -w '%{{http_code}}' http://127.0.0.1:11785/api/config && echo ''; "
            f"cat {sdir}/.current_tunnel_url 2>/dev/null || true",
        )
        print("[S43]", s_out.replace("\n", " | "), flush=True)
    except Exception as exc:
        print(f"[S43] 状态检查失败: {exc}", flush=True)
    finally:
        if s43 is not None:
            s43.close()


def cmd_deploy():
    """逐节点同步代码、重启服务并校验本地 HTTP 200。"""
    for name, connector in [("Pad", connect_pad), ("S43", connect_s43)]:
        ssh = None
        try:
            print(f"[{name}] 正在连接节点...", flush=True)
            ssh, rdir = connector()
            print(f"[{name}] 正在上传同步文件 ({len(SYNC_FILES)} 项)...", flush=True)
            sftp = ssh.open_sftp()
            for fn in SYNC_FILES:
                lp = REPO_ROOT / fn
                if lp.exists():
                    sftp.put(str(lp), f"{rdir}/{fn}")
            sftp.close()
            if name == "S43":
                print(f"[{name}] 校验语法并重启 novahub-server...", flush=True)
                run_remote(ssh, f"cd {rdir} && python3 -m py_compile server.py db.py catalog.py && systemctl restart novahub-server")
            else:
                print(f"[{name}] 校验语法并平滑重启 server.py...", flush=True)
                run_remote(ssh, f"cd {rdir} && python3 -m py_compile server.py db.py catalog.py")
                kill_py = """
import os, signal
for p in os.listdir('/proc'):
    if not p.isdigit(): continue
    try: c = open(f'/proc/{p}/cmdline', 'rb').read().replace(b'\\x00', b' ').decode()
    except Exception: continue
    if 'server.py' in c and '11785' in c and 'python' in c:
        os.kill(int(p), signal.SIGTERM)
"""
                run_remote_py(ssh, kill_py, cwd=rdir)
            ok = False
            for _ in range(15):
                time.sleep(1.5)
                code = run_remote(ssh, "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:11785/api/config || true")
                if code.strip() == "200":
                    ok = True
                    break
            assert ok, f"{name} 重启后未返回 HTTP 200"
            print(f"[{name}] 代码已双端同步并验证 HTTP 200", flush=True)
        finally:
            if ssh is not None:
                ssh.close()


def cmd_syncdb(direction: str):
    pad, pdir = connect_pad()
    s43, sdir = connect_s43()
    if direction == "pad2s43":
        src_name, src, src_dir, dst_name, dst, dst_dir = "Pad", pad, pdir, "S43", s43, sdir
    else:
        src_name, src, src_dir, dst_name, dst, dst_dir = "S43", s43, sdir, "Pad", pad, pdir
    scratch_db = pathlib.Path(os.environ.get("TEMP", str(KEY_DIR))) / f"novahub_sync_{int(time.time())}.db"
    try:
        snap = run_remote(src, f"cd {src_dir} && python3 backup_db.py --source {src_dir}/novahub.db --output-dir {src_dir}/backups --keep 14")
        snap_path = snap.splitlines()[-1].strip()
        src_stats = run_remote(src, f"python3 -c \"import sqlite3; c=sqlite3.connect('{snap_path}'); print(c.execute('PRAGMA integrity_check').fetchone()[0], c.execute('SELECT COUNT(*) FROM users').fetchone()[0])\"")
        print(f"[{src_name}] 在线快照 {snap_path} -> {src_stats}", flush=True)
        assert src_stats.startswith("ok "), f"源库完整性校验失败: {src_stats}"

        sftp_src = src.open_sftp()
        sftp_src.get(snap_path, str(scratch_db))
        sftp_src.close()

        run_remote(dst, f"cd {dst_dir} && python3 backup_db.py --source {dst_dir}/novahub.db --output-dir {dst_dir}/backups --keep 14 >/dev/null || true")
        sftp_dst = dst.open_sftp()
        sftp_dst.put(str(scratch_db), f"{dst_dir}/novahub.db.sync_tmp")
        sftp_dst.close()

        if dst_name == "S43":
            run_remote(dst, f"systemctl stop novahub-server && rm -f {dst_dir}/novahub.db-wal {dst_dir}/novahub.db-shm && mv {dst_dir}/novahub.db.sync_tmp {dst_dir}/novahub.db && systemctl start novahub-server")
        else:
            stop_py = """
import os, signal
for p in os.listdir('/proc'):
    if not p.isdigit(): continue
    try: c = open(f'/proc/{p}/cmdline', 'rb').read().replace(b'\\x00', b' ').decode()
    except Exception: continue
    if ('watchdog.py' in c or ('server.py' in c and '11785' in c)) and 'python' in c:
        os.kill(int(p), signal.SIGTERM)
"""
            run_remote_py(dst, stop_py, cwd=dst_dir)
            run_remote(dst, f"sleep 1 && rm -f {dst_dir}/novahub.db-wal {dst_dir}/novahub.db-shm && mv {dst_dir}/novahub.db.sync_tmp {dst_dir}/novahub.db && cd {dst_dir} && nohup python3 watchdog.py >> watchdog.log 2>&1 < /dev/null &")

        ok = False
        for _ in range(15):
            time.sleep(1.5)
            code = run_remote(dst, "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:11785/api/config || true")
            if code.strip() == "200":
                ok = True
                break
        assert ok, f"{dst_name} 数据库同步后服务未恢复 200"
        dst_stats = run_remote(dst, f"python3 -c \"import sqlite3; c=sqlite3.connect('{dst_dir}/novahub.db'); print(c.execute('PRAGMA integrity_check').fetchone()[0], c.execute('SELECT COUNT(*) FROM users').fetchone()[0])\"")
        print(f"[{dst_name}] 数据库已同步并校验 -> {dst_stats}", flush=True)
        assert dst_stats == src_stats, f"同步后校验不一致: {dst_stats} vs {src_stats}"
    finally:
        if scratch_db.exists():
            scratch_db.unlink()
        pad.close()
        s43.close()


def cmd_reset_admin_pwd(new_pwd: str):
    """逐节点重置管理员密码并通过本地登录接口验证。"""
    assert 6 <= len(new_pwd) <= 64, "管理员密码长度需在 6~64 位之间"
    for name, connector in [("Pad", connect_pad), ("S43", connect_s43)]:
        ssh = None
        try:
            print(f"[{name}] 正在连接并重置管理员密码...", flush=True)
            ssh, rdir = connector()
            py = f"""
import sys, secrets
sys.path.insert(0, {json.dumps(rdir)})
import db
s = secrets.token_hex(16)
pw = {json.dumps(new_pwd)}
h = db._hash_pwd(pw, s)
with db._DB_LOCK, db._conn() as c:
    c.execute(
        "INSERT INTO site_config(key, value) VALUES('admin_pwd_hash', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (f"{{s}}${{h}}",),
    )
print('OK' if db.verify_admin_password(pw) else 'FAIL')
"""
            res = run_remote_py(ssh, py, cwd=rdir)
            assert "OK" in res, f"{name} 改密失败: {res}"
            login_res = run_remote(ssh, f"curl -s -X POST http://127.0.0.1:11785/api/admin/login -H 'Content-Type: application/json' -d {json.dumps(json.dumps({'password': new_pwd}))}")
            assert '"token"' in login_res, f"{name} 登录验证失败: {login_res}"
            print(f"[{name}] 管理员密码已重置并实测登录成功", flush=True)
        finally:
            if ssh is not None:
                ssh.close()


def main():
    parser = argparse.ArgumentParser(description="NovaHub 双节点同步运维工具")
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--deploy-code", action="store_true")
    parser.add_argument("--sync-db", choices=["pad2s43", "s432pad"])
    parser.add_argument("--reset-admin-pwd", default=None)
    args = parser.parse_args()
    if args.status:
        cmd_status()
    elif args.deploy_code:
        cmd_deploy()
    elif args.sync_db:
        cmd_syncdb(args.sync_db)
    elif args.reset_admin_pwd is not None:
        cmd_reset_admin_pwd(args.reset_admin_pwd)
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
