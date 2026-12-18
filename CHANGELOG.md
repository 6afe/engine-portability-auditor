# Changelog

## 1.1.0 - 2026-12-17
Not yet published to npm (1.0.0 was never released); this is the first version intended for release.

### Fixed
- API patterns ending in `\b` after a non-word character never matched: Godot `$Node` paths (only 1-char names matched), `@export`/`@onready`/`@rpc`, `Instantiate()`/`Destroy()` with empty args, `user://` literals, `_input()`.
- Commented-out code (`//`, `/* */`, `#`, `--`, `--[[ ]]`) no longer counts as API usage; line numbers are preserved and strings containing `//` or `--` are respected.
- API patterns are now scoped to the detected source engine (a 5th element on each `API_PATTERNS` entry), so words like `Button`, `Label`, `Transform` in a Roblox project no longer produce false evidence. Unknown source: all patterns apply.
- CLI: `--target`/`--out-dir` with no value were silently ignored; they now exit 2.

### Added
- `--max-hours <n>` CI gate (exit 3 when the likely estimate exceeds n).
- TypeScript declarations (`src/index.d.ts`), `stripComments` export.
