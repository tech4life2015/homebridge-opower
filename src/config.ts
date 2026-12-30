import type { PlatformConfig } from 'homebridge';

import { findUtility, type Utility } from './utilities/index.js';

export interface OpowerConfig {
  utility: Utility;
  /** Empty for a utility that signs in with a link alone. */
  username: string;
  password: string;
  /** An authenticator app's secret key, for utilities that sign in with one. */
  totpSecret?: string;
  /** A SmartHub co-op's own address, such as yourcoop.smarthub.coop. */
  host?: string;
  /** A share link that gives the usage by itself, such as DTE's Green Button link. */
  link?: string;
  /** The account number some utilities need besides the login. */
  accountNumber?: string;
  refreshHours: number;
  historyDays: number;
  matterEstimatedPower: boolean;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, number));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Validate the raw Homebridge config. Throws with a user-readable message. */
export function parseConfig(raw: PlatformConfig): OpowerConfig {
  const utility = findUtility(raw.utility);
  if (!utility) {
    throw new Error(raw.utility
      ? `"${String(raw.utility)}" is not a utility this plugin supports. Choose your utility in the plugin settings.`
      : 'Choose your utility in the plugin settings.');
  }
  const username = utility.noPassword ? '' : text(raw.username);
  const password = utility.noPassword ? '' : typeof raw.password === 'string' ? raw.password : '';
  if (!utility.noPassword && (!username || !password)) {
    const what = utility.usernameLabel?.toLowerCase() ?? 'username';
    throw new Error(`Set your ${utility.website} ${what} and password in the plugin settings.`);
  }
  const extras: Pick<OpowerConfig, 'host' | 'link' | 'accountNumber'> = {};
  const field = utility.extraField;
  if (field) {
    let value = text(raw[field.key]);
    if (field.key === 'host') {
      // People paste the whole address they sign in at.
      value = value.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    } else if (field.key === 'accountNumber') {
      value = value.replace(/[\s-]/g, '');
    }
    if (!value) {
      throw new Error(`Set the ${field.label.toLowerCase()} in the plugin settings.`);
    }
    if (!field.pattern.test(value)) {
      throw new Error(field.invalid);
    }
    extras[field.key] = value;
  }
  const totpSecret = typeof raw.totpSecret === 'string' && raw.totpSecret.trim() ? raw.totpSecret.replace(/\s+/g, '') : undefined;
  return {
    utility,
    username,
    password,
    totpSecret,
    ...extras,
    refreshHours: clampNumber(raw.refreshHours, 6, 1, 24),
    historyDays: Math.round(clampNumber(raw.historyDays, 90, 7, 1095)),
    matterEstimatedPower: raw.matterEstimatedPower !== false,
  };
}
