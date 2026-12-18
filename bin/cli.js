#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { auditProject, renderMarkdown, renderTaskPlan } = require('../src/index.js');

const HELP = `engine-portability-auditor — audit how hard a Unity/Godot/Roblox project is to port.

Usage:
  engine-portability-auditor scan <dir> [--target godot|unity|roblox] [--json] [--md] [--plan] [--out-dir <dir>] [--max-hours <n>]

Options:
  --target <engine>  Target engine (unity, godot, roblox)
  --json             Print the full report as JSON
  --md               Print the report as Markdown
  --plan             Print an AI/engineer task plan (Markdown)
  --out-dir <dir>    Write report.json, report.md and task-plan.md into <dir>
  --max-hours <n>    CI gate: exit 3 if the likely effort estimate exceeds <n> hours
  -h, --help         Show this help
`;

function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') { process.stdout.write(HELP); return 0; }
  if (cmd !== 'scan') { process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}`); return 2; }
  let dir = null; const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--target' || a === '--out-dir' || a === '--max-hours') {
      const v = rest[++i];
      if (v === undefined || v.startsWith('--')) { process.stderr.write(`${a} requires a value.\n`); return 2; }
      if (a === '--target') opts.target = v;
      else if (a === '--out-dir') opts.outDir = v;
      else {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) { process.stderr.write(`--max-hours expects a non-negative number, got "${v}".\n`); return 2; }
        opts.maxHours = n;
      }
    }
    else if (a === '--json') opts.json = true;
    else if (a === '--md') opts.md = true;
    else if (a === '--plan') opts.plan = true;
    else if (a === '-h' || a === '--help') { process.stdout.write(HELP); return 0; }
    else if (!a.startsWith('-') && !dir) dir = a;
    else { process.stderr.write(`Unexpected argument "${a}".\n`); return 2; }
  }
  if (!dir) { process.stderr.write('scan requires a project directory.\n'); return 2; }
  let report;
  try { report = auditProject(dir, { target: opts.target }); }
  catch (e) { process.stderr.write(`Error: ${e.message}\n`); return 1; }

  if (opts.outDir) {
    fs.mkdirSync(opts.outDir, { recursive: true });
    fs.writeFileSync(path.join(opts.outDir, 'report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(opts.outDir, 'report.md'), renderMarkdown(report));
    fs.writeFileSync(path.join(opts.outDir, 'task-plan.md'), renderTaskPlan(report));
    process.stdout.write(`Wrote report.json, report.md, task-plan.md to ${opts.outDir}\n`);
  }
  if (opts.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  else if (opts.md) process.stdout.write(renderMarkdown(report));
  else if (opts.plan) process.stdout.write(renderTaskPlan(report));
  else if (!opts.outDir) {
    const s = report.summary;
    process.stdout.write([
      `Source: ${report.sourceEngine || 'unknown'}  Target: ${report.targetEngine || '(not specified)'}`,
      `Items: ${s.itemsInventoried}  auto-portable ${s.byClassification['auto-portable']} (${s.autoPortablePercent}%)  assisted ${s.byClassification.assisted}  manual ${s.byClassification.manual}  impossible ${s.byClassification.impossible}`,
      `Estimated effort: ${s.estimatedEffortHours.low}-${s.estimatedEffortHours.high}h (likely ~${s.estimatedEffortHours.likely}h, heuristic)`,
      ...report.risks.map((r) => `Risk: ${r}`),
      'Use --md for the full report, --json for machine-readable output, --plan for an AI task plan.',
      '',
    ].join('\n'));
  }
  if (opts.maxHours !== undefined && report.summary.estimatedEffortHours.likely > opts.maxHours) {
    process.stderr.write(`Effort gate failed: likely ~${report.summary.estimatedEffortHours.likely}h exceeds --max-hours ${opts.maxHours}.\n`);
    return 3;
  }
  return 0;
}
if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { main };
