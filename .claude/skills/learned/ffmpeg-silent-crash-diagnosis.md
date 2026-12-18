---
name: ffmpeg-silent-crash-diagnosis
description: "当 Windows 上 FFmpeg 返回 'Command failed with no output' 时，系统性诊断静默崩溃问题。"
user-invocable: false
origin: auto-extracted
---

# FFmpeg 静默崩溃诊断

**提取日期:** 2026-06-24
**上下文:** 视频管线中通过包装工具（agnes、Python subprocess、Node child_process）调用 ffmpeg 处理字幕时，出现"Command failed with no output"错误。

## 问题

你通过进程包装器（agnes、Python subprocess、Node child_process）运行一条 ffmpeg 命令，得到的却是：

```
Command failed with no output
```

正常情况下，ffmpeg **一定会**向 stderr 输出内容——参数错误、找不到文件、滤镜语法错误——所有这些都会产生日志。完全无输出意味着该进程**异常终止**（崩溃、被杀死，或加载失败），而非常规的参数错误。

## 双层分解

该错误总是一个**双层交互**问题：

| 层 | 发生了什么 | 故障模式 |
|---|-----------|------------|
| **第 1 层**: ffmpeg | 进程崩溃、被杀死，或未启动 | 路径解析崩溃、二进制损坏、OOM 终止、文件锁冲突 |
| **第 2 层**: 包装器 | 包装器未捕获 stderr，或在缓冲区刷新前进程就没了 | stderr 被丢弃、超时熔断、只读取 stdout |

**两者都不是完全有罪——这是交互层面的失效。** 修复第 2 层（让包装器同时捕获 stderr）能让第 1 层的错误**可见**，实现真正的调试。

## Windows 字幕场景的 4 条因果链

当为视频添加 `subtitles=xxx.srt` 滤镜时：

### 1. 滤镜路径带盘符 → 解析崩溃（最高发）
```
# 崩溃写法:
-vf "subtitles=D:/sub.srt:original_size=1920x1080"
# ffmpeg 用 ':' 分割滤镜参数。读到 D: 时语法崩溃 → abort → stdout/stderr 无输出

# 安全写法:
-vf "subtitles='D\\:/sub.srt':original_size=1920x1080"
# 用 \\: 转义盘符中的冒号
```
**此问题已在** `generate_simple_video.py:150` **修复**（`replace(":", "\\:")`）。其他脚本必须采用相同写法。

### 2. 文件系统异常 → IO 崩溃
SRT 文件被编辑器/播放器锁定、D 盘离线、权限不足、路径包含不可见字符。

### 3. 包装器丢弃 stderr
包装器只管道捕获了 stdout。ffmpeg 的**所有错误信息都输出到 stderr**。若只读 stdout → 丢失所有诊断信息 → "无输出"。

### 4. FFmpeg 二进制本身损坏
缺失 DLL 依赖、64/32 位不匹配、旧版 subtitles 滤镜存在原生冒号崩溃 bug。

## 诊断协议（5 步，按顺序执行）

### 第 1 步: 绕过包装器，在 CMD 直接运行
```cmd
ffmpeg -i "D:\input.mp4" -vf "subtitles='D\:/sub.srt':original_size=1920x1080" -c:a copy "D:\out.mp4"
```
- **CMD 能显示错误** → 问题出在第 2 层（包装器丢弃了 stderr）
- **CMD 一闪而过，无任何输出** → 问题出在第 1 层（ffmpeg 自身崩溃）

### 第 2 步: 检查 `D:` 是否用 `\:` 转义
```python
# 正确格式:
srt_safe = srt_path.replace("\\", "/").replace(":", "\\:")
# 生成: D\:/path/to/sub.srt
```
这是最常见的触发因素。`generate_simple_video.py:150` 已包含此修复——确保其他脚本也采用相同写法。

### 第 3 步: 确保包装器同时捕获 stderr
Python 示例:
```python
result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
# capture_output=True 同时捕获 stdout 和 stderr
# 始终打印两者用于调试:
print(result.stderr)  # ← ffmpeg 所有错误信息都在这里
```

### 第 4 步: 延长超时时间
若存在超时熔断 → 延长至 120 秒。短超时会在 ffmpeg 完成解析和输出日志之前就将其杀死。

### 第 5 步: 在调用 ffmpeg 之前验证文件可读性
```python
import os
if not os.path.isfile(srt_path):
    raise FileNotFoundError(f"SRT not found: {srt_path}")
if not os.access(srt_path, os.R_OK):
    raise PermissionError(f"SRT not readable: {srt_path}")
```
将文件级别的错误转化为清晰的 Python 异常，而非静默的 ffmpeg 崩溃。

## 使用时机

- 来自任何包装器（agnes、`subprocess.run`、`child_process.exec`）的 ffmpeg 命令返回 `Command failed with no output`
- ffmpeg 在使用 `subtitles=` 或任何带文件路径的滤镜时静默失败
- Windows 视频管线故障排查，异常退出码（例如 4294967274 = 无符号溢出 -22）
- 任何在字幕合成步骤中表现空洞的 `生成 → 合成` 工作流

## 关联

- [[tts-video-srt-fix]] — 针对 `generate_simple_video.py` 的 `\:` 转义修复
- [[video-three-track-routing]] — 极速轨引擎（TTS + FFmpeg + 字幕）
