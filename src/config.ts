import type { PlatformConfig } from 'homebridge';

import { findUtility, type Utility } from './utilities/index.js';

export interface OpowerConfig {
  utility: Utility;
  username: string;
  password: string;
  /** An authenticator app's secret key, for utilities that sign in with one. */
  totpSecret?: string;
  refreshHours: number;
  historyDays: number;
  matterEstimatedPower: boolean;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, number));
}

/** Validate the raw Homebridge config. Throws with a user-readable message. */
export function parseConfig(raw: PlatformConfig): OpowerConfig {
  const utility = findUtility(raw.utility);
  if (!utility) {
    throw new Error(raw.utility
      ? `"${String(raw.utility)}" is not a utility this plugin supports. Choose your utility in the plugin settings.`
      : 'Choose your utility in the plugin settings.');
  }
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (!username || !password) {
    throw new Error(`Set your ${utility.website} username and password in the plugin settings.`);
  }
  const totpSecret = typeof raw.totpSecret === 'string' && raw.totpSecret.trim() ? raw.totpSecret.replace(/\s+/g, '') : undefined;
  if (utility.codes === 'totp' && !totpSecret) {
    throw new Error(`${utility.name} asks for a code at every sign-in. Add your authenticator app's secret key in the plugin settings.`);
  }
  return {
    utility,
    username,
    password,
    totpSecret,
    refreshHours: clampNumber(raw.refreshHours, 6, 1, 24),
    historyDays: Math.round(clampNumber(raw.historyDays, 90, 7, 1095)),
    matterEstimatedPower: raw.matterEstimatedPower !== false,
  };
}
