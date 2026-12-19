# -*- coding: utf-8 -*-
"""W79：把本地明文密钥迁进 Windows DPAPI 加密库，并清掉明文文件。

迁移内容：
  .dev.vars          → 逐项存入密钥库（同名），随后粉碎并删除
  .admin-key         → 存为 ADMIN_KEY_FILE，随后粉碎并删除
  E:\\日语 JP\\admin-key.txt 里单独一行的短 token → 存为 ADMIN_KEY_NOTE，
                        该行从说明文件里删掉（说明文字保留）

默认只预览（dry-run）；加 --apply 才真正写入并删除。

用法：
  python tools/migrate_secrets.py            # 预览
  python tools/migrate_secrets.py --apply    # 执行
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import secret_store  # noqa: E402

WORKER = HERE.parent
DEV_VARS = WORKER / ".dev.vars"
ADMIN_KEY_FILE = WORKER / ".admin-key"
NOTE_FILE = Path(r"E:\日语 JP\admin-key.txt")
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{6,16}$")


def _parse_dev_vars(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        out[key.strip()] = value.strip().strip('"')
    return out


def _shred(path: Path) -> None:
    size = path.stat().st_size
    with open(path, "r+b") as f:
        f.write(b"\0" * size)
        f.flush()
        os.fsync(f.fileno())
    path.unlink()


def _token_lines(text: str) -> list[int]:
    hits = []
    for i, line in enumerate(text.splitlines()):
        s = line.strip()
        if TOKEN_RE.match(s) and not s.isdigit():
            hits.append(i)
    return hits


def plan() -> dict:
    items: dict[str, str] = {}
    dev = _parse_dev_vars(DEV_VARS) if DEV_VARS.exists() else {}
    items.update({k: v for k, v in dev.items() if v})
    if ADMIN_KEY_FILE.exists():
        value = ADMIN_KEY_FILE.read_text(encoding="utf-8").strip()
        if value:
            items["ADMIN_KEY_FILE"] = value
    note_text = ""
    note_idx: list[int] = []
    if NOTE_FILE.exists():
        original = NOTE_FILE.read_text(encoding="utf-8", errors="replace")
        note_idx = _token_lines(original)
        if len(note_idx) == 1:
            lines = original.splitlines()
            token = lines[note_idx[0]].strip()
            items["ADMIN_KEY_NOTE"] = token
            del lines[note_idx[0]]
            note_text = "\n".join(lines) + ("\n" if original.endswith("\n") else "")
    return {"items": items, "note_text": note_text, "note_idx": note_idx, "has_dev": DEV_VARS.exists(),
            "has_key_file": ADMIN_KEY_FILE.exists()}


def main(argv: list[str]) -> int:
    apply = "--apply" in argv
    p = plan()
    print(f"密钥库：{secret_store._store_path()}（现有 {len(secret_store.names())} 项）")
    print("待写入名字：" + ", ".join(sorted(p["items"])) if p["items"] else "没有可迁移的明文")
    if p["note_idx"] and len(p["note_idx"]) != 1:
        print(f"[跳过] admin-key.txt 找到 {len(p['note_idx'])} 行可疑 token，未自动处理，请人工检查", file=sys.stderr)
    print(f"将删除：{DEV_VARS}（存在={p['has_dev']}）、{ADMIN_KEY_FILE}（存在={p['has_key_file']}）")
    if not apply:
        print("预览模式：未写入、未删除。确认后加 --apply。")
        return 0
    written: list[str] = []
    for name, value in p["items"].items():
        secret_store.set_secret(name, value)
        if secret_store.get_secret(name) != value:
            print(f"[失败] {name} 回读不一致，已中止，未删除任何明文", file=sys.stderr)
            return 1
        written.append(name)
    if p["has_dev"]:
        _shred(DEV_VARS)
    if p["has_key_file"]:
        _shred(ADMIN_KEY_FILE)
    if p["note_text"] and len(p["note_idx"]) == 1:
        NOTE_FILE.write_text(p["note_text"], encoding="utf-8")
    print(f"完成：写入并回读校验 {len(written)} 项，明文文件已清除。")
    print("下一步：python tools\\dev_env.py 可把变量临时导出给 wrangler dev。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
