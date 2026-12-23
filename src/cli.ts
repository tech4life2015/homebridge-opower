#!/usr/bin/env node
/** Check a utility login outside Homebridge. Reads OPOWER_UTILITY, OPOWER_USERNAME and OPOWER_PASSWORD. */
import { checkLogin } from './check.js';
import { UTILITIES } from './utilities/index.js';

const { OPOWER_UTILITY: utility, OPOWER_USERNAME: username, OPOWER_PASSWORD: password } = process.env;
if (process.argv.includes('--list')) {
  for (const item of UTILITIES) {
    console.log(`${item.id.padEnd(10)} ${item.name}${item.tested ? '' : ' (not yet tested)'}`);
  }
} else if (!utility || !username || !password) {
  console.error('Set OPOWER_UTILITY, OPOWER_USERNAME and OPOWER_PASSWORD first. Run with --list to see utility ids.');
  process.exitCode = 1;
} else {
  try {
    const accounts = await checkLogin({ utility, username, password }, { info: console.log, debug: console.log });
    for (const account of accounts) {
      console.log('  Bill:', account.forecast ?? 'no forecast available');
    }
  } catch (error) {
    console.error(`Failed: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
