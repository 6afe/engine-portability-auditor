# engine-portability-auditor

Before you commit months to porting a game between **Unity, Godot and Roblox**, get an evidence-based estimate of what actually has to move.

Point it at a project directory. It detects the source engine, inventories scripts / scenes / assets / shaders / materials, scans code for engine APIs (physics, UI, networking, input, audio, animation, rendering, storage, platform services), and classifies every item as:

| Classification | Meaning |
|---|---|
| `auto-portable` | Standard formats (png, wav, glTF…) that import anywhere |
| `assisted` | Translatable with systematic work (most scripts, UI, physics, input) |
| `manual` | Must be rebuilt (scenes, shaders, animation trees, networking design) |
| `impossible` | Depends on platform services with no equivalent (e.g. Roblox Marketplace/Teleport/Badge services off-platform) — replace or drop the feature |

Every classification carries file evidence (pattern, line, snippet) so you can audit the auditor.

## Install / usage

```bash
npx engine-portability-auditor scan ./MyUnityGame --target godot
npx engine-portability-auditor scan ./MyGame --target roblox --md
npx engine-portability-auditor scan ./MyGame --target unity --json > report.json
npx engine-portability-auditor scan ./MyGame --target godot --plan        # AI/engineer task plan
npx engine-portability-auditor scan ./MyGame --target godot --out-dir ./port-audit
# writes report.json + report.md + task-plan.md
npx engine-portability-auditor scan ./MyGame --target godot --max-hours 200   # CI gate: exit 3 if likely effort > 200h
```

Exit codes: `0` ok, `1` scan error, `2` bad arguments, `3` effort gate (`--max-hours`) exceeded.

## Library

```js
// CommonJS
const { auditProject, renderMarkdown, renderTaskPlan } = require('engine-portability-auditor');
// ESM
import { auditProject } from 'engine-portability-auditor';

const report = auditProject('./MyGame', { target: 'godot' });
console.log(report.sourceEngine, report.summary.byClassification);
console.log(report.summary.estimatedEffortHours); // { low, likely, high }
```

The JSON report contains the full item inventory with per-file classification, reasons, API evidence and effort hours — suitable for feeding to an AI coding agent together with the generated task plan (`--plan`), which is phased: decisions → impossible items → manual rebuilds → assisted translation → asset import → verification.

TypeScript types ship with the package (`src/index.d.ts`).

## How detection works

- **Unity**: `ProjectSettings/ProjectVersion.txt`, `Assets/`, `.unity`/`.prefab`, C# using `UnityEngine`.
- **Godot**: `project.godot`, `.tscn`, `.gd`.
- **Roblox**: `.rbxl(x)`/`.rbxm(x)`, `.luau`, Rojo `default.project.json`, `game:GetService(...)`.
- Ignores `node_modules`, `.git`, `Library`, `Temp`, `.godot`, build output, etc.

## Honest scope / limitations

This is **heuristic static analysis**, not a converter and not a quote:

- No code is executed; binary scenes/places (`.rbxl`, `.scn`) are flagged for manual rebuild, not parsed.
- API patterns are scoped to the detected source engine, and commented-out code is ignored (`//`, `/* */`, `#`, `--`, `--[[ ]]`).
- Regex API detection can miss aliased/dynamic calls and can false-positive on comments or strings.
- Effort hours are planning ballparks derived from file/line counts and API hits. Playtesting, art rework, store/platform submission and backend hosting are excluded.
- A clean report does not mean the port is trivial — it means no *known* blockers were found statically.

## License

MIT
