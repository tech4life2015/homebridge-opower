import { aepUtilities } from './aep.js';
import { aesIndiana } from './aesIndiana.js';
import { conEdison, orangeRockland } from './coned.js';
import { evergy } from './evergy.js';
import { eversource } from './eversource.js';
import { exelonUtilities } from './exelon.js';
import { opowerDirect } from './opowerDirect.js';
import { dte, fpl, srp } from './ownSites.js';
import { pge } from './pge.js';
import { seattleCityLight } from './seattle.js';
import { duquesneLight, lafayetteUtilities, pugetSoundEnergy, smeco } from './simple.js';
import { myMeterUtilities } from './myMeter.js';
import { smartHubUtilities } from './smarthub.js';
import { smartMeterTexasUtilities } from './smartMeterTexas.js';
import { smud } from './smud.js';
import type { OpowerUtility, Utility } from './types.js';

export type { LoginData, MfaHandler, OpowerSession, OpowerUtility, SourceUtility, Utility } from './types.js';
export { PLATFORM_LABELS, platformOf } from './types.js';

/**
 * Every supported utility, in the order the settings page lists them. Gas-only utilities are left
 * out because Apple Home's Energy view shows electricity only.
 */
const OPOWER: OpowerUtility[] = [
  evergy,
  duquesneLight,
  pugetSoundEnergy,
  lafayetteUtilities,
  smeco,
  ...aepUtilities,
  seattleCityLight,
  smud,
  aesIndiana,
  ...exelonUtilities,
  pge,
  eversource,
  conEdison,
  orangeRockland,
  opowerDirect({
    id: 'bwp', name: 'Burbank Water and Power', shortName: 'BWP', website: 'burbankwaterandpower.com',
    timeZone: 'America/Los_Angeles', subdomain: 'bwp',
  }),
  opowerDirect({
    id: 'clark', name: 'Clark Public Utilities', shortName: 'Clark Public Utilities', website: 'clarkpublicutilities.com',
    timeZone: 'America/Los_Angeles', subdomain: 'clrk',
  }),
  opowerDirect({
    id: 'gwp', name: 'Glendale Water and Power', shortName: 'GWP', website: 'glendaleca.gov/gwp',
    timeZone: 'America/Los_Angeles', subdomain: 'gwp',
  }),
  opowerDirect({
    id: 'nipsco', name: 'NIPSCO', shortName: 'NIPSCO', website: 'nipsco.com',
    timeZone: 'America/Indiana/Indianapolis', subdomain: 'nipsco', utilityCode: 'nie',
  }),
  opowerDirect({
    id: 'rienergy', name: 'Rhode Island Energy', shortName: 'RI Energy', website: 'rienergy.com',
    timeZone: 'America/New_York', subdomain: 'rienergy', utilityCode: 'ngri',
  }),
];

/** Utilities on other platforms. Each stays marked as a beta in the settings until it has testers. */
const OTHERS: Utility[] = [
  ...smartHubUtilities,
  ...smartMeterTexasUtilities,
  ...myMeterUtilities,
  fpl,
  dte,
  srp,
];

const ALL: Utility[] = [...OPOWER, ...OTHERS];

/** Sorted by name for the settings page, with the entry for an unlisted co-op last. */
export const UTILITIES: readonly Utility[] = [...ALL].sort((a, b) =>
  Number(Boolean(a.extraField?.key === 'host')) - Number(Boolean(b.extraField?.key === 'host')) || a.name.localeCompare(b.name));

export function findUtility(id: unknown): Utility | undefined {
  return UTILITIES.find((utility) => utility.id === id);
}
