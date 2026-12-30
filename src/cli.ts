#!/usr/bin/env node
/**
 * Check a utility login outside Homebridge. Reads OPOWER_UTILITY, OPOWER_USERNAME, OPOWER_PASSWORD
 * and, where a utility needs them, OPOWER_TOTP_SECRET (an authenticator key), OPOWER_HOST (a SmartHub
 * address), OPOWER_LINK (a usage share link) and OPOWER_ACCOUNT (an account number). Asks for a code when the
 * utility sends one.
 */
import { createInterface } from 'node:readline/promises';

import { checkLogin, type CheckedAccount } from './check.js';
import { CodeNeededError } from './opower/errors.js';
import { UTILITIES } from './utilities/index.js';

const env = process.env;
const raw = {
  utility: env.OPOWER_UTILITY, username: env.OPOWER_USERNAME, password: env.OPOWER_PASSWORD, totpSecret: env.OPOWER_TOTP_SECRET,
  host: env.OPOWER_HOST, link: env.OPOWER_LINK, accountNumber: env.OPOWER_ACCOUNT,
};
const log = { info: console.log, warn: console.warn, debug: console.log };

async function withCode(error: CodeNeededError): Promise<CheckedAccount[]> {
  if (!process.stdin.isTTY) {
    throw error;
  }
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const options = Object.entries(await error.handler.options());
    if (options.length > 0) {
      options.forEach(([, label], index) => console.log(`  ${index + 1}. ${label}`));
      const pick = Number(await ask.question('Where should the code go? ')) - 1;
      const option = options[pick];
      if (!option) {
        throw new Error('No such choice');
      }
      await error.handler.select(option[0]);
    }
    const loginData = await error.handler.submit(await ask.question('Code: '));
    console.log('Code accepted. Checking the login again...');
    return await checkLogin(raw, log, undefined, loginData);
  } finally {
    ask.close();
  }
}

if (process.argv.includes('--list')) {
  for (const item of UTILITIES) {
    console.log(`${item.id.padEnd(20)} ${item.name}${item.platform && item.platform !== 'opower' ? ' (beta)' : item.tested ? '' : ' (untested)'}`);
  }
} else if (!raw.utility) {
  console.error('Set OPOWER_UTILITY, OPOWER_USERNAME and OPOWER_PASSWORD first. Run with --list to see utility ids.');
  process.exitCode = 1;
} else {
  try {
    let accounts: CheckedAccount[];
    try {
      accounts = await checkLogin(raw, log);
    } catch (error) {
      if (!(error instanceof CodeNeededError)) {
        throw error;
      }
      accounts = await withCode(error);
    }
    for (const account of accounts) {
      console.log('  Bill:', account.forecast ?? 'no forecast available');
    }
  } catch (error) {
    console.error(`Failed: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
