---
name: powershell-junction-double-count-trap
description: "PowerShell Get-ChildItem -Recurse 会穿过junction/symlink，导致磁盘使用量双倍计算"
user-invocable: false
origin: auto-extracted
---

# PowerShell Junction 扫描双重计数陷阱

**提取:** 2026-06-23
**场景:** Windows 上用 PowerShell 扫描磁盘使用量（C盘清理、空间分析）

## 问题

`Get-ChildItem -Recurse` 默认会穿过 NTFS reparse point（junction、symbolic link），把目标目录的文件算进当前目录的大小统计。

```
# 这会把 E盘数据算进 C盘
Get-ChildItem 'C:\Users\xxx\.claude' -Recurse | Measure-Object Length -Sum
```

结果：`.claude/models/` 是 junction→E盘，扫描显示 14GB，实际 C盘物理占用 0。

## 解决

**方法1：用 `-Attributes` 过滤掉 reparse point**
```powershell
Get-ChildItem $path -Recurse -File | Where-Object {
    ($_.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0
} | Measure-Object Length -Sum
```

**方法2：先确认是不是 junction 再扫**
```powershell
$item = Get-Item $path -Force
if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    # 跳过，不递归
}
```

**方法3：用 cmd `dir` 做交叉验证**
```cmd
dir /a C:\Users\xxx\.claude\models
```
junction 会显示 `<JUNCTION>` 标记。

**方法4：用 fsutil 确认真实磁盘可用空间**
```cmd
fsutil volume diskfree C:
```
不依赖文件系统遍历，是真实的磁盘剩余字节。

## 何时用

- 扫描 C 盘空间时发现某个目录大得不合理
- 对比两个目录"内容一样"但怀疑一个是 junction
- PowerShell 磁盘报告和 `fsutil volume diskfree` 对不上
