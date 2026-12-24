const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT_PATH = path.join(__dirname, '..', 'check-workflow-input-injection.js');
const REPO_WORKFLOWS_DIR = path.join(__dirname, '..', '..', '..', '.github', 'workflows');

test('passes on the repository .github/workflows directory', () => {
  const result = spawnSync(process.execPath, [SCRIPT_PATH, REPO_WORKFLOWS_DIR], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});

test('fails when ${{ github.event.inputs.* }} appears in a single-line or multi-line run block', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-injection-check-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'bad.yml'),
      [
        'name: Bad Workflow',
        'on: workflow_dispatch',
        'jobs:',
        '  test:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Safe env',
        '        env:',
        '          TAG: ${{ github.event.inputs.tag }}',
        '        run: printf "%s\\n" "$TAG"',
        '      - name: Unsafe inline',
        '        run: echo "${{ github.event.inputs.tag }}"',
        '      - name: Unsafe multiline',
        '        run: |',
        '          TAG="${{ github.event.inputs.rollback_tag }}"',
        '          echo "$TAG"',
      ].join('\n')
    );

    const result = spawnSync(process.execPath, [SCRIPT_PATH, tmpDir], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /bad\.yml:12:/);
    assert.match(result.stderr, /bad\.yml:15:/);
    assert.doesNotMatch(result.stderr, /bad\.yml:9:/);
    assert.doesNotMatch(result.stderr, /bad\.yml:10:/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
