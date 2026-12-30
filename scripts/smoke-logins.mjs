#!/usr/bin/env node
/**
 * No-login smoke test: tries each utility's sign-in once with a made-up login and reports whether it
 * still answers the way the plugin expects. Run with `npm run smoke-logins`. It contacts the real
 * utilities, so it is never part of `npm test` or CI. A pass shows only that the sign-in still looks
 * right, not that usage downloads work.
 *
 *   --only duquesne,pse   test only these utility ids (see `node dist/cli.js --list`)
 *   --delay 15            seconds to wait between utilities (default 15)
 *   --json                print the results as JSON instead of a table
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { smokeTestUtility } from '../dist/smoke.js';
import { UTILITIES } from '../dist/utilities/index.js';

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    delay: { type: 'string', default: '15' },
    json: { type: 'boolean', default: false },
  },
});

const wanted = values.only ? values.only.split(',').map((id) => id.trim()).filter(Boolean) : null;
const unknown = wanted?.filter((id) => !UTILITIES.some((utility) => utility.id === id)) ?? [];
if (unknown.length > 0) {
  console.error(`Unknown utility id: ${unknown.join(', ')}. Run node dist/cli.js --list to see them.`);
  process.exit(1);
}
const delaySeconds = Number(values.delay);
if (!Number.isFinite(delaySeconds) || delaySeconds < 0) {
  console.error('--delay takes a number of seconds');
  process.exit(1);
}
// The entry for an unlisted SmartHub co-op has no address of its own to try.
const testable = UTILITIES.filter((utility) => utility.extraField?.key !== 'host');
const utilities = wanted ? testable.filter((utility) => wanted.includes(utility.id)) : testable;

const results = [];
for (const [index, utility] of utilities.entries()) {
  if (index > 0) {
    await sleep(delaySeconds * 1000);
  }
  if (!values.json) {
    process.stdout.write(`[${index + 1}/${utilities.length}] ${utility.name}... `);
  }
  const result = await smokeTestUtility(utility);
  results.push(result);
  if (!values.json) {
    console.log(`${result.outcome}\n    ${result.detail}`);
    if (result.outcome !== 'healthy') {
      console.log(`    visited: ${result.visited.join(' -> ') || 'nothing'}`);
    }
  }
}

if (values.json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const counts = {};
  for (const result of results) {
    counts[result.outcome] = (counts[result.outcome] ?? 0) + 1;
  }
  console.log(`\n${Object.entries(counts).map(([outcome, count]) => `${count} ${outcome}`).join(', ')}`);
  console.log('A healthy result means the sign-in still looks right. It does not show that usage downloads work.');
}
process.exitCode = results.some((result) => result.outcome === 'changed' || result.outcome === 'unreachable') ? 1 : 0;
