---
paths:
  - "__never_auto_load__/**"
---

# Framepack Claude Code Instructions

Framepack is available through the project MCP server.

Project skills are installed under `.claude/skills`. Use `framepack-director`, `framepack-template-fuser`, `framepack-hyperframes-builder`, and `framepack-reference-miner` when the task matches their descriptions. Each skill has a `SKILL.md` index and `references/` with detailed rules, templates, and code patterns — load on demand, do not read all at once.

Use Framepack when the user asks for a polished video, HyperFrames composition, asset-to-video planning, template selection, or vague creative improvements such as cooler, more business, more dynamic, bigger text, faster pacing, or like this reference.

Suggested flow:

1. Create a workbench with `npx -y framepack create --idea "<idea>" --assets <dir> --output-dir <dir>`.
2. Read `FRAMEPACK.md`, then `HUMAN.md`, `ASSETS.md`, `ASSET_GAPS.md`, `STYLE.md`, `DIRECTION.md`, `COMPOSITION.md`, and `ITERATIONS.md`.
3. Check `ASSET_GAPS.md` for blocking gaps before writing code. If blocking gaps exist, tell the user what assets are needed.
4. Translate fuzzy user intent into concrete visual language, motion language, template route, and implementation plan.
5. Use HyperFrames-safe rules: CSS first frame visible, scene switches with `tl.set()`, one animation engine per element, and timeline registration on `window.__timelines`.
6. Record render feedback and next actions in `ITERATIONS.md`.
7. Use `framepack workbench brief --project-dir <dir>` when the user needs a plain-language progress recap.

Fallback command surface: `npx -y framepack mcp --describe`.
<!-- FRAMEPACK MANAGED BLOCK END -->
