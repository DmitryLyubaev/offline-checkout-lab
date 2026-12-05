// Mutation check: prove that each guarantee has a test that fails without it.
// For every mutant in mutants/mutants.json: check out HEAD into a temporary worktree, apply the patch
// that breaks one rule, run each listed test command there, and require EVERY command to fail.
// Needs committed code (it tests HEAD) and the test database (npm run db:up).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mutants = JSON.parse(readFileSync(join(root, 'mutants', 'mutants.json'), 'utf8'));
const only = process.argv.slice(2);

function git(args, cwd = root) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function run(command, cwd) {
  const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: r.status ?? 1, output: `${r.stdout}${r.stderr}` };
}

const results = [];
for (const m of mutants) {
  if (only.length && !only.includes(m.id)) continue;
  const dir = join(root, '.tmp', `mutant-${m.id}`);
  if (existsSync(dir)) {
    spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: root });
    rmSync(dir, { recursive: true, force: true });
  }
  git(['worktree', 'add', '--detach', dir, 'HEAD']);
  try {
    // Share the installed packages: a junction on Windows needs no admin rights.
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    // Baseline: every command must pass on the unbroken copy, so a later failure is the mutant's doing.
    const baseline = m.commands.map((command) => ({ command, ...run(command, dir) })).filter((o) => o.status !== 0);
    if (baseline.length) {
      results.push({ id: m.id, breaks: m.breaks, verdict: 'BASELINE FAILED', detail: `fails without the mutant: ${baseline[0].command}` });
      continue;
    }
    const applied = spawnSync('git', ['apply', join(root, 'mutants', m.patch)], { cwd: dir, encoding: 'utf8' });
    if (applied.status !== 0) {
      results.push({ id: m.id, breaks: m.breaks, verdict: 'PATCH FAILED', detail: applied.stderr.trim() });
      continue;
    }
    const outcomes = m.commands.map((command) => ({ command, ...run(command, dir) }));
    const survivedBy = outcomes.filter((o) => o.status === 0);
    results.push({
      id: m.id,
      breaks: m.breaks,
      verdict: survivedBy.length ? 'SURVIVED' : 'killed',
      detail: survivedBy.length ? `passed despite the mutant: ${survivedBy.map((o) => o.command).join('; ')}` : `${outcomes.length} of ${outcomes.length} commands failed`,
    });
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: root });
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\nMutant | Breaks | Verdict | Detail');
console.log('--- | --- | --- | ---');
for (const r of results) console.log(`${r.id} | ${r.breaks} | ${r.verdict} | ${r.detail}`);
const bad = results.filter((r) => r.verdict !== 'killed');
console.log(`\n${results.length - bad.length} of ${results.length} mutants killed`);
process.exit(bad.length ? 1 : 0);
