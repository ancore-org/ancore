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
    encoding: 'utf8',
  });
}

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
});
