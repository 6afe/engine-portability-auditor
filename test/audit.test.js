'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { auditProject, renderMarkdown, renderTaskPlan } = require('../src/index.js');

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epa-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}
const unity = () => fixture({
  'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 2022.3.0f1',
  'Assets/Player.cs': 'using UnityEngine;\npublic class Player : MonoBehaviour {\n  Rigidbody rb;\n  void Update(){ if (Input.GetKey(KeyCode.Space)) rb.AddForce(Vector3.up); }\n}',
  'Assets/Net.cs': 'using UnityEngine;\npublic class Net : NetworkBehaviour { [ServerRpc] void Cmd(){} }',
  'Assets/Main.unity': '%YAML 1.1\n--- !u!29 &1\n',
  'Assets/hero.png': 'not-really-a-png',
  'Assets/Water.shader': 'Shader "Custom/Water" {}',
});

test('detects Unity and inventories categories', () => {
  const r = auditProject(unity(), { target: 'godot' });
  assert.equal(r.sourceEngine, 'unity');
  assert.equal(r.summary.byCategory.script, 2);
  assert.equal(r.summary.byCategory.scene, 1);
  assert.equal(r.summary.byCategory.shader, 1);
});

test('portable asset is auto-portable, scene/shader manual, networking manual with evidence', () => {
  const r = auditProject(unity(), { target: 'godot' });
  const by = Object.fromEntries(r.items.map((i) => [i.path, i]));
  assert.equal(by['Assets/hero.png'].classification, 'auto-portable');
  assert.equal(by['Assets/Main.unity'].classification, 'manual');
  assert.equal(by['Assets/Water.shader'].classification, 'manual');
  assert.equal(by['Assets/Net.cs'].classification, 'manual');
  assert.ok(by['Assets/Net.cs'].evidence.some((e) => e.domain === 'networking' && e.line >= 1));
  assert.ok(by['Assets/Player.cs'].evidence.some((e) => e.domain === 'physics'));
});

test('detects Godot and Roblox projects', () => {
  const godot = fixture({ 'project.godot': '[application]', 'player.gd': 'extends CharacterBody2D\nfunc _physics_process(d): pass', 'main.tscn': '[gd_scene]' });
  assert.equal(auditProject(godot, { target: 'unity' }).sourceEngine, 'godot');
  const roblox = fixture({
    'default.project.json': '{"name":"game"}',
    'src/server.luau': 'local Players = game:GetService("Players")\nlocal ds = game:GetService("DataStoreService")',
    'src/shop.luau': 'local MarketplaceService = game:GetService("MarketplaceService")',
  });
  const r = auditProject(roblox, { target: 'godot' });
  assert.equal(r.sourceEngine, 'roblox');
  const shop = r.items.find((i) => i.path.endsWith('shop.luau'));
  assert.equal(shop.classification, 'impossible');
  assert.ok(r.risks.length > 0);
});

test('same-engine target is auto-portable; invalid target/dir throw', () => {
  const r = auditProject(unity(), { target: 'unity' });
  assert.ok(r.items.every((i) => i.classification === 'auto-portable'));
  assert.throws(() => auditProject(unity(), { target: 'unreal' }), /Unknown target/);
  assert.throws(() => auditProject('/no/such/dir'), /Not a directory/);
});

test('effort estimate and markdown/task-plan rendering', () => {
  const r = auditProject(unity(), { target: 'roblox' });
  assert.ok(r.summary.estimatedEffortHours.high >= r.summary.estimatedEffortHours.likely);
  assert.match(renderMarkdown(r), /Classification/);
  assert.match(renderMarkdown(r), /Limitations/);
  const plan = renderTaskPlan(r);
  assert.match(plan, /Phase 2/);
  assert.match(plan, /Assets\/Player\.cs/);
});

test('ignored directories are skipped', () => {
  const dir = fixture({ 'project.godot': '', 'node_modules/x.gd': 'extends Node', 'a.gd': 'extends Node' });
  const r = auditProject(dir, { target: 'unity' });
  assert.equal(r.summary.byCategory.script, 1);
});

test('CLI scan --json and --out-dir', () => {
  const dir = unity();
  const out = execFileSync(process.execPath, [path.join(__dirname, '../bin/cli.js'), 'scan', dir, '--target', 'godot', '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(out).sourceEngine, 'unity');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epa-out-'));
  execFileSync(process.execPath, [path.join(__dirname, '../bin/cli.js'), 'scan', dir, '--target', 'godot', '--out-dir', outDir], { encoding: 'utf8' });
  for (const f of ['report.json', 'report.md', 'task-plan.md']) assert.ok(fs.existsSync(path.join(outDir, f)), f);
});

test('ESM wrapper exposes the API', async () => {
  const mod = await import('../src/index.mjs');
  assert.equal(typeof mod.auditProject, 'function');
});

const { stripComments, classifyFile } = require('../src/index.js');
const cf = (rel, text, source, target = 'unity') => classifyFile({ rel, full: rel, size: text.length }, text, source, target);

test('Godot idioms with identifiers/at-annotations are detected (regression: \\b bugs)', () => {
  const r = cf('p.gd', '@export var speed = 3\n@onready var s = $Sprite2D\nfunc _input(event):\n  pass\n', 'godot');
  assert.ok(r.evidence.some((e) => e.domain === 'engine-api' && e.line === 1));
  const r2 = cf('q.gd', 'var n = $Player\n', 'godot');
  assert.ok(r2.evidence.some((e) => e.domain === 'engine-api'));
  assert.ok(cf('q2.gd', 'rpc(\"hit\")\n@rpc func f(): pass', 'godot').evidence.some((e) => e.domain === 'networking'));
  assert.ok(cf('q3.gd', 'var f = FileAccess.open(\"user://save.dat\", 1)', 'godot').evidence.some((e) => e.domain === 'storage'));
});

test('Unity Instantiate()/Destroy() with empty or nested args are detected', () => {
  assert.ok(cf('A.cs', 'Destroy();', 'unity', 'godot').evidence.some((e) => e.domain === 'engine-api'));
  assert.ok(cf('B.cs', 'var x = Instantiate(prefab);', 'unity', 'godot').evidence.some((e) => e.domain === 'engine-api'));
});

test('commented-out API use is ignored; strings keep // and -- inside', () => {
  const cs = '// NetworkBehaviour old code\n/* Rigidbody\n rb; */\nstring u = "http://x"; Destroy(go);';
  const r = cf('A.cs', cs, 'unity', 'godot');
  assert.deepEqual(r.evidence.map((e) => e.domain), ['engine-api']);
  assert.equal(r.evidence[0].line, 4);
  assert.equal(stripComments('a -- c\nb', '.lua'), 'a     \nb');
  assert.equal(stripComments('x = "a--b" -- c', '.lua'), 'x = "a--b"     ');
  assert.equal(stripComments('--[[ MarketplaceService\n]] ok', '.luau').includes('Marketplace'), false);
  assert.equal(stripComments('x', '.png'), 'x');
});

test('patterns are scoped to the detected source engine', () => {
  // "Button"/"Label" are Unity/Godot UI words, but this is a Roblox file: no UI evidence from them.
  const roblox = cf('a.luau', 'local Button = 1\nlocal Label = 2', 'roblox', 'godot');
  assert.equal(roblox.evidence.filter((e) => e.domain === 'ui').length, 0);
  // Unknown source: all patterns still apply.
  assert.ok(cf('a.cs', 'Button b;', null, 'godot').evidence.some((e) => e.domain === 'ui'));
});

test('CLI: missing option values and bad --max-hours exit 2; --max-hours gate exits 3', () => {
  const cli = path.join(__dirname, '../bin/cli.js');
  const dir = unity();
  const run = (...args) => { try { execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: 'pipe' }); return 0; } catch (e) { return e.status; } };
  assert.equal(run('scan', dir, '--target'), 2);
  assert.equal(run('scan', dir, '--out-dir'), 2);
  assert.equal(run('scan', dir, '--max-hours', 'abc'), 2);
  assert.equal(run('scan', dir, '--target', 'godot', '--max-hours', '0'), 3);
  assert.equal(run('scan', dir, '--target', 'godot', '--max-hours', '100000'), 0);
});

test('type declarations exist and are wired in package.json', () => {
  const pkg = require('../package.json');
  assert.equal(pkg.types, './src/index.d.ts');
  assert.ok(fs.existsSync(path.join(__dirname, '..', pkg.types)));
  assert.equal(pkg.exports['.'].types, pkg.types);
});
