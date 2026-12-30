/** Utilities whose account site is VertexOne's MyMeter. Each address comes from the utility's own site or a published announcement. */
import { MyMeterSource } from '../sources/myMeter.js';
import type { SourceUtility } from './types.js';

const CHICAGO = 'America/Chicago';

function myMeter(id: string, name: string, shortName: string, host: string, timeZone: string, aliases: string[] = []): SourceUtility {
  return {
    id, name, shortName, aliases, website: host, timeZone, tested: false, platform: 'mymeter',
    usernameLabel: 'Email',
    signInHint: `Use the email and password you use at ${host}. You get hourly usage, a few hours late.`,
    passwordNote: `Sent only to ${host}.`,
    connect: (context) => MyMeterSource.signIn(context, host),
  };
}

export const myMeterUtilities: SourceUtility[] = [
  myMeter('snopud', 'Snohomish County PUD', 'SnoPUD', 'my.snopud.com', 'America/Los_Angeles', ['MySnoPUD', 'Everett']),
  myMeter('connexus', 'Connexus Energy', 'Connexus', 'myaccount.connexusenergy.com', CHICAGO),
  myMeter('chugach', 'Chugach Electric', 'Chugach', 'myaccount.chugachelectric.com', 'America/Anchorage', ['Anchorage']),
  myMeter('garland', 'Garland Power & Light', 'Garland', 'utilities.garlandtx.gov', CHICAGO, ['City of Garland']),
  myMeter('kcbpu', 'Kansas City Board of Public Utilities', 'BPU', 'mymeter.bpu.com', CHICAGO, ['BPU', 'Kansas City, Kansas']),
  myMeter('rpu', 'Rochester Public Utilities', 'RPU', 'my.rpu.org', CHICAGO, ['RPU Connect']),
  myMeter('ipl', 'Independence Power & Light', 'IPL', 'utilities.independencemo.gov', CHICAGO, ['City of Independence']),
  myMeter('whe', 'Wright-Hennepin Electric', 'Wright-Hennepin', 'mymeter.whe.org', CHICAGO, ['WH Electric']),
];
