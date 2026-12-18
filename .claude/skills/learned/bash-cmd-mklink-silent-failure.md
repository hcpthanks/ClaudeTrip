---
name: bash-cmd-mklink-silent-failure
description: "通过Bash(Git Bash)执行cmd /c mklink /J 静默失败——junction不创建且不报错的根本原因和替代方案"
user-invocable: false
origin: auto-extracted
---

# Bash 中 mklink /J 静默失败

**提取:** 2026-06-23
**场景:** 在 Git Bash (MSYS2) 中通过 `cmd /c` 调用 Windows mklink 创建 junction

## 问题

在 Bash 中执行以下命令，终端显示"成功"但 junction 实际上没有创建：

```bash
cmd.exe /c "mklink /J \"C:\target\" \"E:\source\""
# 输出乱码，没有报错，但 junction 不存在
```

**根因:** MSYS2/Bash 的 POSIX 路径转换层干扰了 `cmd /c` 的参数传递。中文 Windows 的 GBK 编码进一步导致输出乱码。

## 解决

**用 PowerShell `New-Item -ItemType Junction`（唯一可靠方案）：**

```powershell
New-Item -ItemType Junction -Path 'C:\target\dir' -Target 'E:\source\dir'
```

**或者在 .bat 文件中执行：**
1. 写入 `mklink /J "C:\target" "E:\source"` 到 `.bat`
2. 在文件管理器中双击执行

## 验证 junction 是否生效

```powershell
Get-Item $path -Force | Select-Object LinkType, Target
# LinkType: Junction  Target: E:\source\dir → 成功
# LinkType: (空)     Target: (空)        → 失败，是普通空目录
```

## 关联

- [[bash-powershell-escape-rule]] — Bash 中执行 PowerShell 的通用规则
