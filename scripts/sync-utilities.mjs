#!/usr/bin/env node
/** Copy the utility list from the build into config.schema.json and the issue forms. Run after `npm run build`. */
import { readFile, writeFile } from 'node:fs/promises';

import { UTILITIES } from '../dist/utilities/index.js';

const root = new URL('../', import.meta.url);
// Utilities on the platforms that are new in the beta say so; others say whether anyone has tried them.
const label = (utility) => {
  if (utility.platform && utility.platform !== 'opower') {
    return `${utility.name} (beta)`;
  }
  return utility.tested ? utility.name : `${utility.name} (untested)`;
};

const schemaUrl = new URL('config.schema.json', root);
const schema = JSON.parse(await readFile(schemaUrl, 'utf8'));
schema.schema.properties.utility.oneOf = UTILITIES.map((utility) => ({ title: label(utility), enum: [utility.id] }));
await writeFile(schemaUrl, `${JSON.stringify(schema, null, 2)}\n`);

for (const file of ['utility-works.yml', 'utility-problem.yml']) {
  const url = new URL(`.github/ISSUE_TEMPLATE/${file}`, root);
  const form = await readFile(url, 'utf8');
  const options = UTILITIES.map((utility) => `        - ${utility.name}`).join('\n');
  const updated = form.replace(/(id: utility\n {4}attributes:\n {6}label: Utility\n {6}options:\n)(?: {8}- .+\n)+/, `$1${options}\n`);
  if (updated === form && !form.includes(options)) {
    throw new Error(`Could not find the utility list in ${file}`);
  }
  await writeFile(url, updated);
}
console.log(`Synced ${UTILITIES.length} utilities.`);
