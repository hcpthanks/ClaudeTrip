# -*- coding: utf-8 -*-
"""Windows DPAPI 密钥库（当前用户可解密；仓库里不再留明文）。

存放位置：D:\\Secrets\\jp-auth\\secrets.json（可用环境变量 JP_SECRETS_FILE 覆盖）。
文件里每个值是 DPAPI 加密后的 base64，密钥绑定当前 Windows 用户账户。

CLI:
  python tools\\secret_store.py names
  python tools\\secret_store.py get ADMIN_KEY
  python tools\\secret_store.py set ADMIN_KEY --stdin     (从标准输入读值，避免留在命令历史)
  python tools\\secret_store.py del ADMIN_KEY
"""
import base64
import ctypes
import json
import os
import sys
from ctypes import wintypes
from pathlib import Path

DEFAULT_STORE = Path(os.environ.get('JP_SECRETS_FILE') or r'D:\Secrets\jp-auth\secrets.json')
_ENTROPY = b'jp-auth-secret-store-v1'


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]


_crypt32 = ctypes.WinDLL('crypt32', use_last_error=True)
_kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
_kernel32.LocalFree.argtypes = [ctypes.c_void_p]
_kernel32.LocalFree.restype = ctypes.c_void_p


def _make_blob(data: bytes):
    buf = ctypes.create_string_buffer(data, len(data))
    blob = _DATA_BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    return blob, buf


def _call(name, data: bytes, fn):
    src, keep = _make_blob(data)
    ent, keep2 = _make_blob(_ENTROPY)
    out = _DATA_BLOB()
    ok = fn(ctypes.byref(src), name, ctypes.byref(ent), None, None, 0x01, ctypes.byref(out))
    if not ok:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        _kernel32.LocalFree(ctypes.cast(out.pbData, ctypes.c_void_p))


def protect(data: bytes) -> bytes:
    return _call('jp-auth-store', data, _crypt32.CryptProtectData)


def unprotect(data: bytes) -> bytes:
    return _call(None, data, _crypt32.CryptUnprotectData)


def _store_path() -> Path:
    return Path(os.environ.get('JP_SECRETS_FILE') or DEFAULT_STORE)


def _load() -> dict:
    p = _store_path()
    if not p.exists():
        return {'version': 1, 'items': {}}
    return json.loads(p.read_text(encoding='utf-8'))


def _save(store: dict) -> None:
    p = _store_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding='utf-8')


def names():
    return sorted(_load().get('items', {}).keys())


def get_secret(name: str) -> str:
    items = _load().get('items', {})
    if name not in items:
        return ''
    return unprotect(base64.b64decode(items[name])).decode('utf-8')


def set_secret(name: str, value: str) -> None:
    store = _load()
    store.setdefault('items', {})[name] = base64.b64encode(protect(value.encode('utf-8'))).decode('ascii')
    _save(store)


def del_secret(name: str) -> None:
    store = _load()
    if name in store.get('items', {}):
        del store['items'][name]
        _save(store)


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd = argv[1]
    if cmd == 'names':
        for n in names():
            print(n)
        return 0
    if cmd == 'get' and len(argv) >= 3:
        val = get_secret(argv[2])
        if not val:
            return 1
        sys.stdout.write(val)
        return 0
    if cmd == 'set' and len(argv) >= 3:
        if '--stdin' in argv:
            val = sys.stdin.read().strip()
        elif len(argv) >= 4:
            val = argv[3]
        else:
            return 2
        set_secret(argv[2], val)
        print('saved', argv[2])
        return 0
    if cmd == 'del' and len(argv) >= 3:
        del_secret(argv[2])
        print('deleted', argv[2])
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
