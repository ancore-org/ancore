const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const sourceScript = path.join(__dirname, '..', 'check-install-scripts.js');

function makeFixture(t, pnpmEntries, allowlist = { packages: [], denied: [] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-install-scripts-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const scriptDir = path.join(root, 'scripts');
  fs.mkdirSync(scriptDir);
  fs.copyFileSync(sourceScript, path.join(scriptDir, 'check-install-scripts.js'));

  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'fixture-root',
      pnpm: { onlyBuiltDependencies: allowlist.packages.map((pkg) => pkg.name) },
    })
  );
  fs.writeFileSync(
    path.join(root, '.pnpm-install-scripts-allowlist.json'),
    JSON.stringify(allowlist)
  );

  for (const [entryName, itemName, pkgContents] of pnpmEntries) {
    const pkgDir = path.join(root, 'node_modules', '.pnpm', entryName, 'node_modules', itemName);
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), pkgContents);
  }

  return root;
}

function runFixture(root) {
  return spawnSync(process.execPath, [path.join(root, 'scripts', 'check-install-scripts.js')], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('fails with the offending path when a package.json is malformed', (t) => {
  const root = makeFixture(t, [
    ['bad@1.0.0', 'bad', '{"name":"bad","scripts":'],
    ['ok@1.0.0', 'ok', JSON.stringify({ name: 'ok', scripts: {} })],
  ]);

  const result = runFixture(root);
  const expectedPath = path.join(
    root,
    'node_modules',
    '.pnpm',
    'bad@1.0.0',
    'node_modules',
    'bad',
    'package.json'
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Packages with unreadable package\.json:/);
  assert.ok(result.stderr.includes(expectedPath), `stderr should include ${expectedPath}`);
});

test('passes valid package fixtures as before', (t) => {
  const root = makeFixture(
    t,
    [
      ['ok@1.0.0', 'ok', JSON.stringify({ name: 'ok', scripts: {} })],
      [
        'allowed@1.0.0',
        'allowed',
        JSON.stringify({ name: 'allowed', scripts: { postinstall: 'build' } }),
      ],
    ],
    { packages: [{ name: 'allowed' }], denied: [] }
  );

  const result = runFixture(root);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /All install scripts are allowlisted and consistent\./);
});
