'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ENGINES = ['unity', 'godot', 'roblox'];
const IGNORED_DIRS = new Set(['node_modules', '.git', 'Library', 'Temp', 'obj', 'bin', '.godot', '.import', 'Build', 'Builds', 'Logs', 'UserSettings']);
const MAX_TEXT_BYTES = 512 * 1024;

const CATEGORY_BY_EXT = {
  '.cs': 'script', '.gd': 'script', '.lua': 'script', '.luau': 'script', '.js': 'script', '.ts': 'script',
  '.unity': 'scene', '.prefab': 'scene', '.tscn': 'scene', '.scn': 'scene', '.rbxl': 'scene', '.rbxlx': 'scene', '.rbxm': 'scene', '.rbxmx': 'scene',
  '.shader': 'shader', '.shadergraph': 'shader', '.gdshader': 'shader', '.hlsl': 'shader', '.cginc': 'shader', '.glsl': 'shader',
  '.mat': 'material', '.material': 'material', '.tres': 'material',
  '.png': 'asset', '.jpg': 'asset', '.jpeg': 'asset', '.webp': 'asset', '.svg': 'asset', '.wav': 'asset', '.mp3': 'asset', '.ogg': 'asset',
  '.fbx': 'asset', '.obj': 'asset', '.gltf': 'asset', '.glb': 'asset', '.blend': 'asset', '.ttf': 'asset', '.otf': 'asset',
  '.anim': 'animation', '.controller': 'animation', '.res': 'resource', '.asset': 'resource', '.json': 'config', '.cfg': 'config', '.toml': 'config',
};
const PORTABLE_ASSET_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.wav', '.mp3', '.ogg', '.obj', '.gltf', '.glb', '.ttf', '.otf']);
const BINARY_SCENE_EXTS = new Set(['.rbxl', '.rbxm', '.scn']);

// domain, regex, classification when moving to a *different* engine, note
const API_PATTERNS = [
  ['physics', /\b(Rigidbody(?:2D)?|Physics(?:2D)?|CharacterController|Collider(?:2D)?|RaycastHit)\b/, 'assisted', 'Physics concepts map across engines, but solver settings, layers and callbacks must be re-tuned.', ['unity']],
  ['physics', /\b(RigidBody2D|RigidBody3D|CharacterBody2D|CharacterBody3D|Area2D|Area3D|CollisionShape2D|CollisionShape3D)\b/, 'assisted', 'Godot physics bodies have rough equivalents elsewhere; collision layers/masks need remapping.', ['godot']],
  ['physics', /\b(BodyVelocity|BodyForce|LinearVelocity|AngularVelocity|AlignPosition|Workspace\.Gravity|game\.Workspace)\b/, 'assisted', 'Roblox physics movers/constraints need re-implementation with the target physics system.', ['roblox']],
  ['ui', /\b(Canvas|RectTransform|UnityEngine\.UI|TextMeshPro|TMP_Text|Button|Image)\b/, 'assisted', 'UI hierarchy can be recreated, but layout/anchoring semantics differ per engine.', ['unity']],
  ['ui', /\b(Control|CanvasLayer|VBoxContainer|HBoxContainer|TextureRect|Label)\b/, 'assisted', 'Godot Control layout maps conceptually, not 1:1, to Unity Canvas or Roblox GuiObjects.', ['godot']],
  ['ui', /\b(ScreenGui|Frame|TextLabel|TextButton|ImageLabel|UDim2|GuiObject)\b/, 'assisted', 'Roblox GUI tree must be rebuilt in the target UI system; scale/offset sizing differs.', ['roblox']],
  ['networking', /\b(NetworkBehaviour|NetworkManager|Photon|Mirror|Netcode|ClientRpc|ServerRpc|NetworkVariable)\b/, 'manual', 'Networking topology, authority model and replication must be redesigned for the target.', ['unity']],
  ['networking', /(?:\b(?:MultiplayerPeer|ENetMultiplayerPeer|MultiplayerSynchronizer)\b|\brpc\s*\(|@rpc\b)/, 'manual', 'Godot RPC/multiplayer design does not transfer directly; redesign authority and replication.', ['godot']],
  ['networking', /\b(RemoteEvent|RemoteFunction|FireServer|FireClient|FireAllClients|InvokeServer|OnServerEvent)\b/, 'manual', 'Roblox remotes assume Roblox client/server trust model; redesign networking and validation.', ['roblox']],
  ['input', /\b(Input\.GetKey|Input\.GetAxis|UnityEngine\.InputSystem|Keyboard\.current|Gamepad\.current)\b/, 'assisted', 'Input actions can be remapped; device handling and rebinding UI need rework.', ['unity']],
  ['input', /\b(?:Input\.is_action\w*|InputEvent\w*|_input\s*\(|_unhandled_input\w*)/, 'assisted', 'Godot input actions map to target action systems with remapping work.', ['godot']],
  ['input', /\b(UserInputService|ContextActionService|InputBegan|InputEnded)\b/, 'assisted', 'Roblox input services need equivalents plus touch/gamepad re-testing.', ['roblox']],
  ['audio', /\b(AudioSource|AudioClip|AudioMixer)\b/, 'assisted', 'Audio clips port; mixer/routing and spatialisation settings must be recreated.', ['unity']],
  ['audio', /\b(AudioStreamPlayer|AudioStreamPlayer2D|AudioStreamPlayer3D|AudioServer)\b/, 'assisted', 'Audio buses/players need recreation in the target mixer model.', ['godot']],
  ['audio', /\b(SoundService|SoundGroup|\bSound\b.*PlaybackSpeed)\b/, 'assisted', 'Roblox Sound properties map roughly; groups/effects need recreation.', ['roblox']],
  ['animation', /\b(Animator|AnimationClip|RuntimeAnimatorController|PlayableDirector|Timeline)\b/, 'manual', 'Animation state machines/blend trees rarely convert automatically; expect manual rebuild.', ['unity']],
  ['animation', /\b(AnimationPlayer|AnimationTree|AnimationNodeStateMachine)\b/, 'manual', 'Godot animation trees/players need manual rebuild in the target.', ['godot']],
  ['animation', /\b(Animator|AnimationTrack|Humanoid|Motor6D|KeyframeSequence)\b/, 'manual', 'Roblox rigs (Motor6D/Humanoid) and animations need retargeting/rebuild.', ['roblox']],
  ['rendering', /\b(ShaderGraph|UniversalRenderPipeline|HDRenderPipeline|GraphicsSettings|LightProbe|ReflectionProbe)\b/, 'manual', 'Render pipeline features, probes and post-processing must be rebuilt and re-lit.', ['unity']],
  ['rendering', /\b(WorldEnvironment|VoxelGI|LightmapGI|GPUParticles2D|GPUParticles3D)\b/, 'manual', 'GI, environment and particle systems need manual recreation.', ['godot']],
  ['rendering', /\b(Lighting|Atmosphere|Sky|PostEffect|BloomEffect|ColorCorrectionEffect)\b/, 'manual', 'Roblox Lighting/effects have no direct equivalent; scene must be re-lit.', ['roblox']],
  ['storage', /\b(PlayerPrefs|Application\.persistentDataPath|ES3|SaveGame)\b/, 'assisted', 'Save data format can be kept, but storage backend and migration must be rewritten.', ['unity']],
  ['storage', /(?:\b(?:FileAccess|DirAccess|ConfigFile)\b|user:\/\/)/, 'assisted', 'Godot user:// storage maps to target save paths with migration work.', ['godot']],
  ['storage', /\b(DataStoreService|GetDataStore|UpdateAsync|SetAsync|MemoryStoreService)\b/, 'manual', 'Roblox DataStores are platform-hosted; you must build/host your own backend and migrate data.', ['roblox']],
  ['platform', /\b(Steamworks|SteamManager|GooglePlayGames|GameCenter|UnityPurchasing|IAP|AdMob|Firebase)\b/, 'manual', 'Platform SDKs/IAP/ads need target-specific integration and store reconfiguration.', ['unity', 'godot']],
  ['platform', /\b(MarketplaceService|TeleportService|BadgeService|PolicyService|Players\.LocalPlayer)\b/, 'impossible', 'Roblox platform services (economy, teleports, badges, identity) have no equivalent off-platform; the feature must be replaced or dropped.', ['roblox']],
  ['platform', /\b(OS\.has_feature|DisplayServer|JavaScriptBridge)\b/, 'manual', 'Godot platform bridges need target-specific replacements.', ['godot']],
  ['engine-api', /(?:\b(?:using UnityEngine|MonoBehaviour|GameObject|Transform|SerializeField)\b|\b(?:Instantiate|Destroy)\s*\()/, 'assisted', 'Core Unity API usage requires systematic translation to target node/component model.', ['unity']],
  ['engine-api', /(?:\bextends\s+(?:Node|Node2D|Node3D|Control|CharacterBody\w*|RigidBody\w*)\b|@export\b|@onready\b|\bget_node\s*\(|\$\"?[A-Za-z_])/, 'assisted', 'Godot node/scene-tree idioms require translation to the target component model.', ['godot']],
  ['engine-api', /(?:\b(?:game:GetService|Instance\.new|script\.Parent|WaitForChild|FindFirstChild)\b|\brequire\s*\(\s*game)/, 'assisted', 'Roblox instance-tree idioms require translation to the target scene/component model.', ['roblox']],
];

const LINE_COMMENT = { '.cs': '//', '.js': '//', '.ts': '//', '.gd': '#', '.lua': '--', '.luau': '--' };

/**
 * Blank out comments (keeping line numbers and string contents) so API patterns
 * do not match commented-out code. Strings are respected, so `"http://x"` is safe.
 */
function stripComments(text, ext) {
  const lc = LINE_COMMENT[ext];
  if (!lc) return text;
  const block = lc === '//' ? ['/*', '*/'] : lc === '--' ? ['--[[', ']]'] : null;
  let out = ''; let i = 0; let quote = null;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < n) { out += text[i + 1]; i += 2; continue; }
      if (c === quote || c === '\n') quote = null;
      i++; continue;
    }
    if (block && text.startsWith(block[0], i)) {
      const end = text.indexOf(block[1], i + block[0].length);
      const stop = end === -1 ? n : end + block[1].length;
      out += text.slice(i, stop).replace(/[^\r\n]/g, ' ');
      i = stop; continue;
    }
    if (text.startsWith(lc, i)) {
      while (i < n && text[i] !== '\n') { out += text[i] === '\r' ? '\r' : ' '; i++; }
      continue;
    }
    if (c === '"' || c === "'" || (c === '`' && lc === '//')) quote = c;
    out += c; i++;
  }
  return out;
}

function walk(dir, base = dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name)) walk(path.join(dir, e.name), base, out);
    } else if (e.isFile()) {
      const full = path.join(dir, e.name);
      let size = 0; try { size = fs.statSync(full).size; } catch { /* ignore */ }
      out.push({ full, rel: path.relative(base, full).split(path.sep).join('/'), size });
    }
  }
  return out;
}

function readText(file) {
  if (file.size > MAX_TEXT_BYTES) return '';
  try {
    const buf = fs.readFileSync(file.full);
    if (buf.includes(0)) return '';
    return buf.toString('utf8');
  } catch { return ''; }
}

/** Score engine markers. Returns {engine|null, scores, evidence[]}. */
function detectEngine(files) {
  const scores = { unity: 0, godot: 0, roblox: 0 };
  const evidence = [];
  const add = (engine, points, why) => { scores[engine] += points; evidence.push({ engine, points, why }); };
  for (const f of files) {
    const rel = f.rel; const ext = path.extname(rel).toLowerCase(); const baseName = path.basename(rel);
    if (baseName === 'project.godot') add('godot', 10, rel);
    if (rel === 'ProjectSettings/ProjectVersion.txt' || baseName === 'ProjectVersion.txt') add('unity', 10, rel);
    if (baseName === 'default.project.json') add('roblox', 8, `${rel} (Rojo project)`);
    if (ext === '.unity' || ext === '.prefab') add('unity', 4, rel);
    if (ext === '.tscn' || ext === '.gd') add('godot', 4, rel);
    if (['.rbxl', '.rbxlx', '.rbxm', '.rbxmx', '.luau'].includes(ext)) add('roblox', 5, rel);
    if (rel.startsWith('Assets/')) add('unity', 1, rel);
    if (ext === '.cs') add('unity', 1, rel);
  }
  // Content sniffing for ambiguous scripts (only a sample, for speed).
  for (const f of files.filter((x) => ['.cs', '.lua', '.gd'].includes(path.extname(x.rel).toLowerCase())).slice(0, 200)) {
    const text = readText(f);
    if (/using UnityEngine|MonoBehaviour/.test(text)) add('unity', 3, `${f.rel} uses UnityEngine`);
    if (/game:GetService|Instance\.new/.test(text)) add('roblox', 3, `${f.rel} uses Roblox services`);
    if (/extends (Node|CharacterBody|RigidBody)/.test(text)) add('godot', 3, `${f.rel} extends a Godot node`);
  }
  const ranked = ENGINES.slice().sort((a, b) => scores[b] - scores[a]);
  const engine = scores[ranked[0]] > 0 ? ranked[0] : null;
  return { engine, scores, evidence: evidence.slice(0, 50) };
}

const CLASS_RANK = { 'auto-portable': 0, assisted: 1, manual: 2, impossible: 3 };
const EFFORT_PER_LINE = { 'auto-portable': 0.001, assisted: 0.02, manual: 0.06, impossible: 0.1 };

function classifyFile(file, text, source, target) {
  const ext = path.extname(file.rel).toLowerCase();
  const category = CATEGORY_BY_EXT[ext] || 'other';
  const lines = text ? text.split(/\r?\n/).length : 0;
  const sameEngine = source && target && source === target;
  let classification = 'assisted';
  const reasons = [];
  const evidence = [];

  if (sameEngine) { classification = 'auto-portable'; reasons.push('Source and target engine are the same.'); }
  else if (PORTABLE_ASSET_EXTS.has(ext)) { classification = 'auto-portable'; reasons.push(`Standard interchange format (${ext}) imports into all three engines; re-check import settings/scale.`); }
  else if (BINARY_SCENE_EXTS.has(ext)) { classification = 'manual'; reasons.push('Binary scene/place format: export/rebuild the hierarchy manually; contents are not statically readable.'); }
  else if (category === 'scene') { classification = 'manual'; reasons.push('Scene/prefab hierarchy, transforms and component wiring must be rebuilt in the target editor.'); }
  else if (category === 'shader' || category === 'material') { classification = 'manual'; reasons.push('Shaders/materials are engine- and pipeline-specific; recreate and re-tune visually.'); }
  else if (category === 'animation') { classification = 'manual'; reasons.push('Animation controllers/clips need rebuild or retargeting.'); }
  else if (category === 'script') { classification = 'assisted'; reasons.push('Script logic can be translated, but engine API calls and lifecycle differ.'); }
  else if (category === 'config' || category === 'resource') { classification = 'assisted'; reasons.push('Data can usually be converted with a script; schema/semantics must be checked.'); }
  else { classification = 'assisted'; reasons.push('Unrecognised file type; manual review recommended.'); }

  if (text && !sameEngine) {
    const textLines = text.split(/\r?\n/);
    const codeLines = stripComments(text, ext).split(/\r?\n/);
    for (const [domain, re, cls, note, engines] of API_PATTERNS) {
      // Only apply patterns that belong to the detected source engine (all of them if unknown).
      if (source && engines && !engines.includes(source)) continue;
      const idx = codeLines.findIndex((l) => re.test(l));
      if (idx === -1) continue;
      evidence.push({ domain, pattern: String(re), line: idx + 1, snippet: textLines[idx].trim().slice(0, 160), classification: cls, note });
      if (CLASS_RANK[cls] > CLASS_RANK[classification]) classification = cls;
      if (!reasons.includes(note)) reasons.push(note);
    }
  }
  const base = category === 'scene' ? 4 : category === 'shader' ? 3 : 0.25;
  const effort = Math.round((base + lines * (EFFORT_PER_LINE[classification] || 0.02)) * 10) / 10;
  return { path: file.rel, category, ext: ext || null, sizeBytes: file.size, lines, classification, reasons, evidence, effortHours: effort };
}

/**
 * Audit a project directory.
 * @param {string} dir
 * @param {{target?: 'unity'|'godot'|'roblox'}} [options]
 */
function auditProject(dir, options = {}) {
  const target = options.target ? String(options.target).toLowerCase() : null;
  if (target && !ENGINES.includes(target)) throw new Error(`Unknown target "${options.target}". Expected one of: ${ENGINES.join(', ')}`);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Not a directory: ${dir}`);
  const files = walk(dir);
  const detection = detectEngine(files);
  const source = detection.engine;
  const items = files
    .filter((f) => CATEGORY_BY_EXT[path.extname(f.rel).toLowerCase()] || /\.(cs|gd|lua|luau)$/i.test(f.rel))
    .map((f) => classifyFile(f, readText(f), source, target));

  const byClassification = { 'auto-portable': 0, assisted: 0, manual: 0, impossible: 0 };
  const byCategory = {}; const byDomain = {};
  let effort = 0;
  for (const item of items) {
    byClassification[item.classification]++;
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    effort += item.effortHours;
    for (const ev of item.evidence) byDomain[ev.domain] = (byDomain[ev.domain] || 0) + 1;
  }
  const total = items.length;
  const risks = [];
  if (!source) risks.push('Could not detect a source engine from markers; classifications assume a cross-engine move.');
  if (!target) risks.push('No --target given: classifications assume moving to a different engine.');
  if (byClassification.impossible > 0) risks.push(`${byClassification.impossible} item(s) depend on platform services with no target equivalent — scope/feature decisions needed before estimating.`);
  if (byDomain.networking) risks.push('Networking present: authority/replication redesign is usually the largest hidden cost.');
  if (byDomain.storage) risks.push('Persistent storage present: plan data migration and a backend if leaving a hosted platform.');

  return {
    tool: 'engine-portability-auditor', version: 1,
    generatedAt: new Date().toISOString(),
    projectDir: path.resolve(dir),
    sourceEngine: source, targetEngine: target,
    detection,
    summary: {
      filesScanned: files.length, itemsInventoried: total,
      byClassification, byCategory, apiUsageByDomain: byDomain,
      autoPortablePercent: total ? Math.round((byClassification['auto-portable'] / total) * 1000) / 10 : 0,
      estimatedEffortHours: { low: Math.round(effort * 0.6), likely: Math.round(effort), high: Math.round(effort * 1.8) },
      note: 'Heuristic estimate from file counts, line counts and API-pattern hits. Not a quote.',
    },
    risks, items,
    limitations: [
      'Static, heuristic analysis only: no code is executed and binary scenes/places are not parsed.',
      'Regex API detection can miss aliased/dynamic calls and can false-positive on comments/strings.',
      'Effort numbers are planning ballparks, not commitments; playtesting, art rework and store/platform work are excluded.',
    ],
  };
}

function renderTaskPlan(report) {
  const groups = { impossible: [], manual: [], assisted: [], 'auto-portable': [] };
  for (const i of report.items) groups[i.classification].push(i);
  const lines = [
    `# Porting task plan: ${report.sourceEngine || 'unknown'} -> ${report.targetEngine || '(choose target)'}`,
    '',
    'Instructions for an AI coding agent or engineer. Work phase by phase; do not start a phase until the previous phase builds/runs.',
    '',
    '## Phase 0 — Decisions',
    '- Confirm target engine/version, platform list, and whether platform-only features are replaced or dropped.',
    ...report.risks.map((r) => `- Risk: ${r}`),
    '',
  ];
  const phase = (n, title, items, verb) => {
    lines.push(`## Phase ${n} — ${title} (${items.length} items)`, '');
    if (!items.length) lines.push('- None.', '');
    for (const i of items.slice(0, 200)) {
      const ev = i.evidence.length ? ` Evidence: ${i.evidence.map((e) => `${e.domain} @ line ${e.line}`).join('; ')}.` : '';
      lines.push(`- [ ] ${verb} \`${i.path}\` (${i.category}, ~${i.effortHours}h). ${i.reasons[0] || ''}${ev}`);
    }
    if (items.length > 200) lines.push(`- …and ${items.length - 200} more (see JSON report).`);
    lines.push('', 'Acceptance: project opens in target engine, this phase\'s items run without errors, behaviour spot-checked against the original.', '');
  };
  phase(1, 'Replace or drop impossible items', groups.impossible, 'Decide replacement/drop for');
  phase(2, 'Manual rebuilds (scenes, shaders, animation, networking)', groups.manual, 'Rebuild');
  phase(3, 'Assisted translation (scripts, UI, physics, input)', groups.assisted, 'Translate');
  phase(4, 'Auto-portable import', groups['auto-portable'], 'Import and verify settings for');
  lines.push('## Phase 5 — Verification', '- Full playthrough, save-data migration check, performance pass, platform/store checklist.', '');
  return lines.join('\n');
}

function renderMarkdown(report) {
  const s = report.summary;
  const lines = [
    `# Engine portability audit`,
    '',
    `- Project: \`${report.projectDir}\``,
    `- Source engine: **${report.sourceEngine || 'unknown'}** (scores: ${ENGINES.map((e) => `${e}=${report.detection.scores[e]}`).join(', ')})`,
    `- Target engine: **${report.targetEngine || 'not specified'}**`,
    `- Files scanned: ${s.filesScanned}; items inventoried: ${s.itemsInventoried}`,
    `- Auto-portable: ${s.autoPortablePercent}%`,
    `- Estimated effort: ${s.estimatedEffortHours.low}–${s.estimatedEffortHours.high} hours (likely ~${s.estimatedEffortHours.likely}h). ${s.note}`,
    '',
    '## Classification', '',
    '| Classification | Items |', '|---|---:|',
    ...Object.entries(s.byClassification).map(([k, v]) => `| ${k} | ${v} |`),
    '', '## Inventory by category', '',
    '| Category | Items |', '|---|---:|',
    ...Object.entries(s.byCategory).sort().map(([k, v]) => `| ${k} | ${v} |`),
    '', '## API usage by domain', '',
    ...(Object.keys(s.apiUsageByDomain).length
      ? ['| Domain | Files with hits |', '|---|---:|', ...Object.entries(s.apiUsageByDomain).sort().map(([k, v]) => `| ${k} | ${v} |`)]
      : ['No known engine API patterns matched.']),
    '', '## Risks', '',
    ...(report.risks.length ? report.risks.map((r) => `- ${r}`) : ['- None flagged.']),
    '', '## Items', '',
    '| Path | Category | Classification | ~Hours | Evidence |', '|---|---|---|---:|---|',
    ...report.items.map((i) => `| \`${i.path}\` | ${i.category} | ${i.classification} | ${i.effortHours} | ${i.evidence.map((e) => `${e.domain}:${e.line}`).join(', ') || '—'} |`),
    '', '## Limitations', '',
    ...report.limitations.map((l) => `- ${l}`), '',
  ];
  return lines.join('\n');
}

module.exports = { stripComments, auditProject, detectEngine, classifyFile, renderMarkdown, renderTaskPlan, ENGINES, API_PATTERNS };
