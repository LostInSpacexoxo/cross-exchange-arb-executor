import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const temp = await mkdtemp(join(tmpdir(), 'arb-package-'));
const root = process.cwd();
const name = 'cross-exchange-arb-executor';
const run = (bin, args, cwd = root) => execFileSync(bin, args, { cwd, encoding: 'utf8' }).trim();
try {
  const [pack] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', temp]));
  assert(
    pack.files.every(
      ({ path }) =>
        path.startsWith('dist/') || ['package.json', 'README.md', 'LICENSE'].includes(path),
    ),
  );
  const head = run('git', ['rev-parse', 'HEAD']);
  for (const [source, spec] of [
    ['tarball', join(temp, pack.filename)],
    ['git', 'git+' + pathToFileURL(root).href + '#' + head],
  ]) {
    const cwd = join(temp, source);
    await mkdir(cwd);
    await writeFile(
      join(cwd, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
    );
    run('npm', ['install', '--no-fund', '--no-audit', spec], cwd);
    const cli = join(cwd, 'node_modules', '.bin', name);
    assert.equal(run(cli, ['--version'], cwd), '0.1.0');
    assert.match(run(cli, ['--help'], cwd), /--live/);
    run(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import assert from 'node:assert/strict';
      import * as arb from 'cross-exchange-arb-executor';
      assert.equal(arb.SUPPORTED_EXCHANGES.length,10);
      for (const key of ['scanArbOpportunities','planArbExecution','executeArbPlan']) assert.equal(typeof arb[key],'function');
    `,
      ],
      cwd,
    );
    console.log(source + ' install, CLI and ESM import passed');
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
