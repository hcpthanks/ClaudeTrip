# Coding Style（核心）

> 完整版：`rules/ecc/reference/common/coding-style.full.md`

- **不可变优先**：返回新对象，不改原对象。
- **KISS / DRY / YAGNI**：用最简单的能跑方案；重复真实存在才抽；不预建抽象。
- **文件规模**：200–400 行典型，最多 800；按功能域组织。
- **错误处理**：每层显式处理，不吞错；界面给可读消息，服务端记上下文。
- **输入校验**：系统边界处校验，schema 优先，失败给明确错误；不信任外部数据。
- **命名**：变量/函数 camelCase；布尔 `is/has/should/can`；类型/组件 PascalCase；常量 UPPER_SNAKE；hook 用 `use` 前缀。
- **气味**：深层嵌套 → 早返回；魔法数字 → 命名常量；长函数 → 拆分。
