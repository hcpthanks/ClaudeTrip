---
name: windows-html-to-pdf-playwright
description: "Windows 上 HTML 转 PDF：用 Playwright 替代 WeasyPrint，零额外依赖"
user-invocable: false
origin: auto-extracted
---

# Windows HTML → PDF：Playwright 替代 WeasyPrint

**Extracted:** 2026-06-26
**Context:** 在 Windows 上为 LAW-AI 项目做 HTML→PDF 转换时触发

## Problem

`pip install weasyprint` 在 Windows 上不可直接用：
```
OSError: cannot load library 'libgobject-2.0-0': error 0x7e
```
WeasyPrint 依赖 GTK3 运行时库，pip 无法自动安装。安装 GTK3 需要 MSYS2/pacman 或 gtk3-runtime，与项目无关且笨重。

`pdfkit` 依赖 `wkhtmltopdf`，需单独下载 exe，且已多年不维护（2018 年最后 release）。

## Solution

用 **Playwright** 的 headless Chromium 生成 PDF。Playwright 的 `pip install playwright && playwright install chromium` 已经在大多数开发环境中就绪，Chromium 自带完整渲染引擎，CSS 打印样式和 Web 字体都完美支持。

### 可复用模块

```python
# law_ai/pdf.py
from pathlib import Path
from playwright.sync_api import sync_playwright

def html_to_pdf(html_path, pdf_path=None, *, page_format="A4", margin="2cm"):
    html_path = Path(html_path).resolve()
    if pdf_path is None:
        pdf_path = html_path.with_suffix(".pdf")
    
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.goto(html_path.as_uri(), wait_until="networkidle")
        page.pdf(path=str(pdf_path), format=page_format, margin=...)
        browser.close()
    return pdf_path
```

### 三种调用方式

| 方式 | 用法 |
|------|------|
| CLI | `python -m law_ai.pdf input.html` |
| Python | `from law_ai.pdf import html_to_pdf` |
| 自然语言 | "转成 PDF" / "生成 PDF 版本" |

### 常见坑

- `page.goto()` 用 `as_uri()` 而非手动拼接 `file:///`，避免 Windows 反斜杠和中文路径编码问题
- `__file__` 在 `python -m` 调用时是绝对路径，`os.path.dirname(__file__)` 指向模块所在目录而非 cwd

## ⚠️  FIRST — Before Trying Anything Else

在 Windows 上 HTML→PDF，**永远不要**依次尝试：

- ❌ `weasyprint` — 缺 GTK3，pip 装不了，报 `OSError: cannot load library 'libgobject-2.0-0'`
- ❌ `wkhtmltopdf` — 2018 年后未维护，需单独下载 exe
- ❌ Edge/Chrome headless CLI — 即使 `--no-pdf-header-footer` 去掉中文页脚乱码，仍会踩文件被占用（"另一个程序正在使用此文件"）等坑，反复调试浪费数轮对话。且 Edge 路径含空格需额外处理

**直接一行搞定：**

```bash
python -m law_ai.pdf input.html
```

如果项目中没有 `law_ai/pdf.py`，用 Playwright 裸调：

```bash
python -c "from playwright.sync_api import sync_playwright; p=sync_playwright().start(); b=p.chromium.launch(); pg=b.new_page(); pg.goto('file:///E:/path/to/file.html'); pg.pdf(path='out.pdf'); b.close()"
```

## When to Use

- Windows 上任何 HTML → PDF 需求
- WeasyPrint / pdfkit 报错时
- 需要 A4 分页、打印 CSS `@page` 规则正确渲染时
- 已在用 Playwright 做 E2E 测试的项目（复用已有依赖）

## Pitfalls — HTML 转 PDF 踩坑集合

### 坑1：`@page` margin 与 Playwright 显式 margin 叠加

**症状**：PDF 每页顶部/底部有大片空白，内容没有填满版心。

**根因**：HTML 中 CSS 定义了 `@page { margin: 3.7cm ... }`，同时 Playwright 调用又传了 `margin={'top': '3.7cm', ...}`。两者叠加，边距翻倍。

**正确做法**：二选一，不能同时用。

| 方案 | 用法 | 适用场景 |
|------|------|---------|
| 只用 CSS | `pg.pdf(path=..., prefer_css_page_size=True)` 不传 margin 参数 | HTML 已经写好 `@page` 规则 |
| 只用 Playwright | CSS `@page { margin: 0 }` + 传 `margin={...}` 参数 | 动态控制边距 |

**推荐方案一**：HTML 中保留 `@page { margin: 3.7cm 2.6cm 3.5cm 2.8cm }`，Python 侧只用 `prefer_css_page_size=True`，不传 `margin` 参数。

### 坑2：`body padding` 做边距只在第一页和最后一页生效

**症状**：去掉 `@page` 改用 `body { padding: 3.7cm ... }` 后，中间各页内容贴纸边。

**根因**：`body` 的 padding 只在元素的开头和结尾出现一次，不会被浏览器的分页引擎在每页重复。

**结论**：需要每页统一的边距 → 用 `@page { margin }` 或 Playwright 的 `margin` 参数，不要用 `body padding`。

### 坑3：`line-height` 影响每页行数

**症状**：PDF 页面底部留白偏多，每页内容看起来稀疏。

**根因**：GB/T 9704-2012 规定公文正文固定行距 28 磅。16pt 字号下 28/16 = 1.75。`line-height: 2.0` 多了 4pt/行，每页少排 2-3 行。

**注意**：`line-height: 1.65` 虽然更紧凑，但偏离国标。公文场景必须用 1.75（≈28磅）。

### 坑4：PDF 文件被占用导致覆盖失败

**症状**：`PermissionError: [Errno 13] Permission denied` 写入 PDF 文件。

**根因**：用户正在浏览器/PDF 阅读器中打开旧的 PDF 文件，Windows 锁定了文件句柄。

**解决**：请用户关闭 PDF 阅读器后再生成；或换一个临时文件名输出。

### 坑5：中文文件名在 Python print 中乱码

**症状**：`print()` 输出中文路径显示为 `????`。

**根因**：Windows 终端默认 GBK 编码，Python print 的 emoji/中文触发 `UnicodeEncodeError`。

**解决**：避免 print 中文字符串和 emoji（✅），或先用 `sys.stdout.reconfigure(encoding='utf-8')` 修复编码。

### 坑6：默认 viewport 1280px 导致 PDF 字体极小（缩放至 46%）

**症状**：PDF 生成成功，但打印出来后字体和字迹都非常小（或不打印直接屏幕预览也需要放大 150%-200% 才能正常阅读）。对排版不敏感的用户可能不觉得有问题——但打印出来就知道不对了。

**根因**：Playwright `browser.new_page()` 默认视口是 **1280×720px**。A4 纸的物理宽度在 96dpi 下约 **794px**。Chromium 在 1280px 宽的画布上渲染 HTML，然后 PDF 输出把这 1280px 的画面塞进 A4 纸宽（595pt = 210mm）——内容被整体缩放至约 46%。对 15-16px 的正文字号来说，46% 后约 7px，非常小。

```
Playwright 默认视口 1280px
        ↓ 被硬塞进
   A4 纸宽 595pt (210mm)
        ↓
内容缩放至原来的 595 ÷ 1280 ≈ 46%
```

**修复**：给 `new_page()` 传一个接近 A4 纸物理尺寸的 viewport：

```python
# ❌ 默认 1280px → PDF 字体缩至 46%
page = browser.new_page()

# ✅ A4 96dpi 物理尺寸 → 渲染即打印比例
A4_VIEWPORT = {"width": 794, "height": 1123}
page = browser.new_page(viewport=A4_VIEWPORT)
```

同时配合 `prefer_css_page_size=True`（不再手动传 `margin`，避免与 HTML 的 `@page` 规则叠加——见坑1）：

```python
page.pdf(
    path=str(pdf_path),
    format="A4",
    print_background=True,
    prefer_css_page_size=True,  # 只用 HTML @page 的 margin，不叠加
)
```

**完整修复参考**：`LAW-AI/law_ai/pdf.py` 中的 `html_to_pdf()` 函数（2026-07-11 修改版）。

**为什么是 794 而不是其他值？** A4 = 210mm × 297mm。96dpi 下：210mm ÷ 25.4 × 96 = 793.7 ≈ 794px。这接近 CSS `@page` 中 A4 的渲染宽度，Chromium 以这个视口渲染后再输出 A4 PDF，内容不会缩放。
