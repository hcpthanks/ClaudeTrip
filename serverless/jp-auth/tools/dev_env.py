# -*- coding: utf-8 -*-
"""把 DPAPI 密钥库导出成临时 .env 文件，给 `wrangler dev --env-file <path>` 用（W79）。

明文只写到仓库外临时目录（默认 D:\\Cache\\Temp\\jp-auth-dev\\dev.env），
用完删除即可；不要写进仓库、不要提交。密钥库还没迁移时，回退复制旧 .dev.vars。

用法：
  python tools/dev_env.py                 # 导出到默认临时路径，打印路径
  python tools/dev_env.py --out D:\\x\\dev.env
  python tools/dev_env.py --remove D:\\x\\dev.env
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import secret_store  # noqa: E402

DEFAULT_OUT = Path(os.environ.get("JP_DEV_ENV") or r"D:\Cache\Temp\jp-auth-dev\dev.env")
WORKER = HERE.parent
LEGACY_DEV_VARS = WORKER / ".dev.vars"
# 密钥库里这些名字不是 Worker 变量，不导出
NOT_WORKER_VARS = {"ADMIN_KEY_FILE", "ADMIN_KEY_NOTE"}


def _lines_from_legacy() -> dict[str, str]:
    out: dict[str, str] = {}
    if not LEGACY_DEV_VARS.exists():
        return out
    for line in LEGACY_DEV_VARS.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        out[key.strip()] = value.strip().strip('"')
    return out


def load_vars() -> dict[str, str]:
    out: dict[str, str] = {}
    for name in secret_store.names():
        if name in NOT_WORKER_VARS:
            continue
        value = secret_store.get_secret(name)
        if value:
            out[name] = value
    if not out:
        out = _lines_from_legacy()
    return out


def export_env(path: Path | str = DEFAULT_OUT) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    vars_ = load_vars()
    text = "".join(f"{k}={v}\n" for k, v in vars_.items())
    target.write_text(text, encoding="utf-8")
    return target


def remove_env(path: Path | str = DEFAULT_OUT) -> bool:
    target = Path(path)
    if target.exists():
        target.unlink()
        return True
    return False


def main(argv: list[str]) -> int:
    if len(argv) >= 3 and argv[1] == "--remove":
        print("removed" if remove_env(argv[2]) else "not found")
        return 0
    out = DEFAULT_OUT
    if len(argv) >= 3 and argv[1] == "--out":
        out = Path(argv[2])
    target = export_env(out)
    print(f"已导出 {len(load_vars())} 个变量到 {target}（用完删掉：python tools\\dev_env.py --remove \"{target}\"）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
