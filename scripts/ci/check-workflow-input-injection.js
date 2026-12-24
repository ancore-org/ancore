#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const UNSAFE_INPUT_EXPR = /\$\{\{[^}]*\b(?:github\.event\.inputs|inputs)\b/;

function scanWorkflowContent(content, filePath) {
  const lines = content.split(/\r?\n/);
  const violations = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const runMatch = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(line);
    if (!runMatch) continue;

    const baseIndent = runMatch[1].length + (line.trimStart().startsWith('- ') ? 2 : 0);
    const rest = runMatch[2].trim();

    if (/^[|>][+-]?(?:\d+)?(?:\s+#.*)?$/.test(rest)) {
      // Multi-line YAML block scalar: scan all indented lines until dedent.
      for (let j = i + 1; j < lines.length; j++) {
        const blockLine = lines[j];
        if (blockLine.trim() === '') continue;
        const indent = blockLine.length - blockLine.trimStart().length;
        if (indent <= baseIndent) {
          i = j - 1;
          break;
        }
        if (UNSAFE_INPUT_EXPR.test(blockLine)) {
          violations.push({
            file: filePath,
            line: j + 1,
            text: blockLine.trim(),
          });
        }
        if (j === lines.length - 1) {
          i = j;
        }
      }
    } else if (UNSAFE_INPUT_EXPR.test(rest)) {
      violations.push({
        file: filePath,
        line: i + 1,
        text: line.trim(),
      });
    }
  }

  return violations;
}

function checkWorkflowDirectory(workflowsDir) {
  const entries = fs
    .readdirSync(workflowsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  const violations = [];
  for (const entry of entries) {
    const fullPath = path.join(workflowsDir, entry.name);
    const content = fs.readFileSync(fullPath, 'utf8');
    violations.push(...scanWorkflowContent(content, fullPath));
  }
  return violations;
}

if (require.main === module) {
  const targetDir = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(__dirname, '..', '..', '.github', 'workflows');

  const violations = checkWorkflowDirectory(targetDir);
  if (violations.length > 0) {
    console.error('Unsafe workflow input interpolation found inside run: blocks:');
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line}: ${v.text}`);
    }
    console.error('\nPass workflow_dispatch inputs through env: and reference "$VAR" instead.');
    process.exitCode = 1;
  } else {
    console.log('No unsafe workflow_dispatch input interpolations found in run: blocks.');
  }
}

module.exports = { scanWorkflowContent, checkWorkflowDirectory };
