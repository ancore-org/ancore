#!/usr/bin/env node
/**
 * Verifies that the `ci-status` aggregate gate job in `.github/workflows/ci.yml`
 * lists every gating CI job in its `needs` array.
 *
 * Without this guard, adding a new job (or dropping an existing one like
 * `typecheck`, `actionlint`, or `install-scripts`) from `ci-status.needs`
 * silently lets a failing job leave the required `ci-status` check green.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NON_GATING_JOBS = new Set(['changes', 'ci-status']);
const DEFAULT_WORKFLOW_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../.github/workflows/ci.yml'
);

function stripInlineComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Extracts top-level job IDs and the `ci-status` `needs` list from a GitHub
 * Actions workflow YAML string without relying on external dependencies.
 */
export function parseCiWorkflowJobs(yamlSource) {
  const lines = yamlSource.split(/\r?\n/);
  let inJobs = false;
  let jobsIndent = null;
  let currentJob = null;
  const jobs = [];
  const ciStatusNeeds = [];

  for (let i = 0; i < lines.length; i += 1) {
    const raw = stripInlineComment(lines[i]);
    if (!raw.trim()) {
      continue;
    }

    const indent = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();

    if (!inJobs) {
      if (/^jobs\s*:\s*$/.test(trimmed) && indent === 0) {
        inJobs = true;
      }
      continue;
    }

    if (indent === 0) {
      break;
    }

    if (jobsIndent === null) {
      jobsIndent = indent;
    }

    if (indent === jobsIndent) {
      const jobMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:/);
      if (jobMatch) {
        currentJob = jobMatch[1];
        jobs.push(currentJob);
      } else {
        currentJob = null;
      }
      continue;
    }

    if (currentJob === 'ci-status' && indent === jobsIndent + 2) {
      const needsMatch = trimmed.match(/^needs\s*:\s*(.*)$/);
      if (!needsMatch) {
        continue;
      }

      const parseFlowSequence = (initial) => {
        let collected = initial;
        while (!collected.includes(']') && i + 1 < lines.length) {
          i += 1;
          collected += ' ' + stripInlineComment(lines[i]).trim();
        }
        const closeIdx = collected.indexOf(']');
        const inner = closeIdx === -1 ? collected.slice(1) : collected.slice(1, closeIdx);
        for (const token of inner.split(',')) {
          const item = unquote(token);
          if (item) {
            ciStatusNeeds.push(item);
          }
        }
      };

      const rest = needsMatch[1].trim();
      if (rest.startsWith('[')) {
        parseFlowSequence(rest);
      } else if (rest.length > 0) {
        ciStatusNeeds.push(unquote(rest));
      } else {
        // Multi-line block sequence (`- job-name`) or next-line flow sequence (`[\n  ...\n]`)
        while (i + 1 < lines.length) {
          const nextRaw = stripInlineComment(lines[i + 1]);
          if (!nextRaw.trim()) {
            i += 1;
            continue;
          }
          const nextIndent = nextRaw.length - nextRaw.trimStart().length;
          if (nextIndent <= indent) {
            break;
          }
          const nextTrimmed = nextRaw.trim();
          if (nextTrimmed.startsWith('[')) {
            i += 1;
            parseFlowSequence(nextTrimmed);
            break;
          }
          const itemMatch = nextTrimmed.match(/^-\s+(.+)$/);
          if (!itemMatch) {
            break;
          }
          ciStatusNeeds.push(unquote(itemMatch[1]));
          i += 1;
        }
      }
    }
  }

  return { jobs, ciStatusNeeds };
}

export function validateCiStatusNeeds(yamlSource) {
  const { jobs, ciStatusNeeds } = parseCiWorkflowJobs(yamlSource);

  if (!jobs.includes('ci-status')) {
    return {
      ok: false,
      errors: ['Workflow does not define a `ci-status` job.'],
      gatingJobs: [],
      ciStatusNeeds,
    };
  }

  const gatingJobs = jobs.filter((job) => !NON_GATING_JOBS.has(job));
  const jobSet = new Set(jobs);
  const seenNeeds = new Set();
  const duplicates = [];

  for (const need of ciStatusNeeds) {
    if (seenNeeds.has(need)) {
      duplicates.push(need);
    }
    seenNeeds.add(need);
  }

  const missing = gatingJobs.filter((job) => !seenNeeds.has(job));
  const unknown = ciStatusNeeds.filter((need) => !jobSet.has(need));

  const errors = [];
  if (missing.length > 0) {
    errors.push(
      `ci-status.needs is missing gating job(s): ${missing.join(', ')}. Add them to .github/workflows/ci.yml.`
    );
  }
  if (unknown.length > 0) {
    errors.push(`ci-status.needs references unknown job(s): ${unknown.join(', ')}.`);
  }
  if (duplicates.length > 0) {
    errors.push(`ci-status.needs contains duplicate job(s): ${duplicates.join(', ')}.`);
  }

  return {
    ok: errors.length === 0,
    errors,
    gatingJobs,
    ciStatusNeeds,
  };
}

function main() {
  const workflowPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_WORKFLOW_PATH;
  const source = readFileSync(workflowPath, 'utf8');
  const result = validateCiStatusNeeds(source);

  if (!result.ok) {
    for (const error of result.errors) {
      console.error(`Error: ${error}`);
    }
    process.exit(1);
  }

  console.log(
    `ci-status gate covers all ${result.gatingJobs.length} gating jobs: ${result.gatingJobs.join(', ')}`
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main();
}
