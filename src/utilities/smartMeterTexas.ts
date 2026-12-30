/** Texas delivery companies whose meters report to Smart Meter Texas. AEP Texas customers use AEP's Opower site instead. */
import { SmartMeterTexasSource } from '../sources/smartMeterTexas.js';
import type { SourceUtility } from './types.js';

function texas(id: string, name: string, shortName: string, aliases: string[]): SourceUtility {
  return {
    id, name, shortName, aliases, website: 'smartmetertexas.com', timeZone: 'America/Chicago', tested: false, platform: 'smartmetertexas',
    signInHint: `${name} meters report to Smart Meter Texas, a free state site with its own account, not your electricity company's login. ` +
      'No account yet? Create one at smartmetertexas.com with the ESI ID and meter number from your bill, then enter that username and password here. ' +
      'You get usage by the hour, about a day late.',
    usernameLabel: 'Smart Meter Texas username',
    passwordNote: 'Sent only to smartmetertexas.com.',
    connect: (context) => SmartMeterTexasSource.signIn(context),
  };
}

export const smartMeterTexasUtilities: SourceUtility[] = [
  texas('oncor', 'Oncor', 'Oncor', ['Dallas', 'Fort Worth', 'TXU', 'Texas']),
  texas('centerpoint', 'CenterPoint Energy (Houston)', 'CenterPoint', ['Houston', 'Reliant', 'Texas']),
  texas('tnmp', 'TNMP (Texas-New Mexico Power)', 'TNMP', ['Texas']),
];
