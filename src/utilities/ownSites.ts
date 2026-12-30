/** Utilities with their own usage sites that have a known way in: FPL, DTE and Salt River Project. */
import { FplSource } from '../sources/fpl.js';
import { DTE_LINK, GreenButtonSource } from '../sources/greenButton.js';
import { SrpSource } from '../sources/srp.js';
import type { SourceUtility } from './types.js';

export const fpl: SourceUtility = {
  id: 'fpl',
  name: 'Florida Power & Light (FPL)',
  shortName: 'FPL',
  website: 'fpl.com',
  timeZone: 'America/New_York',
  aliases: ['Florida', 'NextEra'],
  tested: false,
  platform: 'fpl',
  usernameLabel: 'Email or user ID',
  signInHint: 'Use the same email or user ID and password as fpl.com. You get hourly usage, about a day late, and the history starts with the last 15 days. ' +
    'Accounts in FPL Northwest Florida, formerly Gulf Power, can\'t be read yet.',
  passwordNote: 'Sent only to fpl.com.',
  connect: (context) => FplSource.signIn(context),
};

export const dte: SourceUtility = {
  id: 'dte',
  name: 'DTE Energy',
  shortName: 'DTE',
  website: 'dteenergy.com',
  timeZone: 'America/Detroit',
  aliases: ['Detroit', 'Michigan'],
  tested: false,
  platform: 'greenbutton',
  noPassword: true,
  signInHint: 'DTE shares your usage through a Green Button link, so the plugin needs no password. ' +
    'Sign in at dteenergy.com, open your usage history, choose to share or export your Green Button data, create a link, and paste it here. ' +
    'You get hourly usage, about a day late, with about 13 months of history.',
  passwordNote: 'No password is used. The link is only ever opened at usagedata.dteenergy.com.',
  extraField: {
    key: 'link',
    label: 'Usage data link',
    help: 'Treat it like a password: anyone with the link can see your usage. If it stops working, create a new one.',
    placeholder: 'https://usagedata.dteenergy.com/link/…',
    pattern: DTE_LINK,
    invalid: 'The usage data link should start with https://usagedata.dteenergy.com/link/. Check it in the plugin settings.',
    secret: true,
  },
  connect: (context) => GreenButtonSource.fetch(context),
};

export const srp: SourceUtility = {
  id: 'srp',
  name: 'Salt River Project (SRP)',
  shortName: 'SRP',
  website: 'srpnet.com',
  timeZone: 'America/Phoenix',
  aliases: ['Phoenix', 'Arizona'],
  tested: false,
  platform: 'srp',
  signInHint: 'Use the same username and password as srpnet.com, and the account number from your bill. You get hourly usage and cost, about a day late.',
  passwordNote: 'Sent only to myaccount.srpnet.com.',
  extraField: {
    key: 'accountNumber',
    label: 'SRP account number',
    help: 'The 9-digit number on your bill.',
    placeholder: '123456789',
    pattern: /^\d{9}$/,
    invalid: 'The SRP account number should be 9 digits. Check it in the plugin settings.',
  },
  connect: (context) => SrpSource.signIn(context),
};
