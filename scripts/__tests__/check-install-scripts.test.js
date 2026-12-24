<<<<<<< HEAD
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
=======
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT_PATH = path.join(__dirname, '..', 'check-install-scripts.js');

function createFixture({ allowlist, rootPkg, pnpmPackages = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-install-scripts-'));
  fs.writeFileSync(
    path.join(dir, '.pnpm-install-scripts-allowlist.json'),
    JSON.stringify(allowlist, null, 2)
  );
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(rootPkg, null, 2));

  for (const pkg of pnpmPackages) {
    const pkgDir = path.join(dir, 'node_modules', '.pnpm', pkg.storeEntry, 'node_modules', pkg.dir);
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), pkg.rawPackageJson);
  }

  return dir;
}

function runScript(fixtureDir) {
  return spawnSync(process.execPath, [SCRIPT_PATH, fixtureDir], {
>>>>>>> origin/main
    encoding: 'utf8',
  });
}

<<<<<<< HEAD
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
=======
test('exits 1 and prints offending path when an installed package.json fails to parse', () => {
  const fixtureDir = createFixture({
    allowlist: { packages: [{ name: 'esbuild' }], denied: [] },
    rootPkg: { pnpm: { onlyBuiltDependencies: ['esbuild'] } },
    pnpmPackages: [
      {
        storeEntry: 'malformed@1.0.0',
        dir: 'malformed',
        rawPackageJson: '{ "name": "malformed", "scripts": { "postinstall": "evil" ',
      },
    ],
  });

  try {
    const result = runScript(fixtureDir);
    const offendingPath = path.join(
      fixtureDir,
      'node_modules',
      '.pnpm',
      'malformed@1.0.0',
      'node_modules',
      'malformed',
      'package.json'
    );

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Failed to parse package\.json files:/);
    assert.ok(
      result.stderr.includes(offendingPath),
      `Expected stderr to include ${offendingPath}, got:\n${result.stderr}`
    );
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test('exits 0 for valid fixtures with allowlisted, denied, and script-free packages', () => {
  const fixtureDir = createFixture({
    allowlist: {
      packages: [{ name: 'esbuild' }],
      denied: [{ name: 'blocked-pkg' }],
    },
    rootPkg: { pnpm: { onlyBuiltDependencies: ['esbuild'] } },
    pnpmPackages: [
      {
        storeEntry: 'esbuild@0.21.5',
        dir: 'esbuild',
        rawPackageJson: JSON.stringify({
          name: 'esbuild',
          scripts: { postinstall: 'node install.js' },
        }),
      },
      {
        storeEntry: 'blocked-pkg@1.0.0',
        dir: 'blocked-pkg',
        rawPackageJson: JSON.stringify({
          name: 'blocked-pkg',
          scripts: { install: 'node build.js' },
        }),
      },
      {
        storeEntry: 'pure-lib@1.0.0',
        dir: 'pure-lib',
        rawPackageJson: JSON.stringify({
          name: 'pure-lib',
          scripts: { test: 'node --test' },
        }),
      },
    ],
  });

  try {
    const result = runScript(fixtureDir);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /All install scripts are allowlisted and consistent\./);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test('exits 1 when a valid package declares an unallowlisted install script', () => {
  const fixtureDir = createFixture({
    allowlist: { packages: [{ name: 'esbuild' }], denied: [] },
    rootPkg: { pnpm: { onlyBuiltDependencies: ['esbuild'] } },
    pnpmPackages: [
      {
        storeEntry: 'rogue@1.0.0',
        dir: 'rogue',
        rawPackageJson: JSON.stringify({
          name: 'rogue',
          scripts: { preinstall: 'echo surprise' },
        }),
      },
    ],
  });

  try {
    const result = runScript(fixtureDir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unallowlisted packages with install scripts found:/);
    assert.match(result.stderr, /rogue: preinstall/);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
>>>>>>> origin/main
});
