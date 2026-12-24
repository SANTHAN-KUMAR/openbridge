#!/usr/bin/env node
// Validate pull-request titles without adding a dependency or external action.

const title = String(process.env.PR_TITLE || '').trim();
const conventional =
  /^(build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(\([a-z0-9._/-]+\))?!?: .+/;

if (!title) {
  console.error('Pull-request title is required.');
  process.exit(1);
}

if (/^(wip|do not merge)\b|\[wip\]/i.test(title)) {
  console.error('Pull-request title must not be marked as work in progress.');
  process.exit(1);
}

if (!conventional.test(title)) {
  console.error(
    'Pull-request title must use "type(scope): description" (scope optional). ' +
      'Allowed types: build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test.',
  );
  process.exit(1);
}

if (title.length > 100) {
  console.error(`Pull-request title must be at most 100 characters (got ${title.length}).`);
  process.exit(1);
}
