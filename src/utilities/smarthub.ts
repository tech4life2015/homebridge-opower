/**
 * Electric co-ops and city utilities whose account site is NISC SmartHub. Each one's address comes
 * from its own website (checked Dec 29, 2026). A co-op that is not listed can enter its address.
 */
import { SMARTHUB_HOST, SmartHubSource } from '../sources/smarthub.js';
import type { SourceUtility } from './types.js';

const NEW_YORK = 'America/New_York';
const CHICAGO = 'America/Chicago';
const DENVER = 'America/Denver';

const HINT = 'Use the email and password from your co-op\'s website or the SmartHub app. You get hourly usage, usually a day late.';

interface CoopDetails {
  id: string;
  name: string;
  shortName: string;
  host: string;
  timeZone: string;
  aliases?: string[];
}

function coop({ id, name, shortName, host, timeZone, aliases }: CoopDetails): SourceUtility {
  return {
    id, name, shortName, website: host, timeZone, aliases, tested: false, platform: 'smarthub', codes: 'totp',
    usernameLabel: 'Email', signInHint: HINT,
    passwordNote: `Sent only to ${host}, the co-op's SmartHub site.`,
    connect: (context) => SmartHubSource.signIn(context, host),
  };
}

const LISTED: CoopDetails[] = [
  { id: 'pec', name: 'Pedernales Electric Cooperative', shortName: 'PEC', host: 'pec.smarthub.coop', timeZone: CHICAGO },
  { id: 'mte', name: 'Middle Tennessee Electric', shortName: 'MTE', host: 'mtemc.smarthub.coop', timeZone: CHICAGO },
  { id: 'coserv', name: 'CoServ', shortName: 'CoServ', host: 'coserv.smarthub.coop', timeZone: CHICAGO, aliases: ['Denton County'] },
  { id: 'jacksonemc', name: 'Jackson EMC', shortName: 'Jackson EMC', host: 'jacksonemc.smarthub.coop', timeZone: NEW_YORK },
  { id: 'lcec', name: 'LCEC (Lee County Electric Cooperative)', shortName: 'LCEC', host: 'lcecswfl.smarthub.coop', timeZone: NEW_YORK },
  { id: 'wrec', name: 'Withlacoochee River Electric Cooperative', shortName: 'WREC', host: 'withlacoochee.smarthub.coop', timeZone: NEW_YORK },
  { id: 'seco', name: 'SECO Energy', shortName: 'SECO', host: 'secoenergy.smarthub.coop', timeZone: NEW_YORK, aliases: ['Sumter Electric'] },
  { id: 'cobbemc', name: 'Cobb EMC', shortName: 'Cobb EMC', host: 'cobbemc.smarthub.coop', timeZone: NEW_YORK },
  { id: 'huntsville', name: 'Huntsville Utilities', shortName: 'Huntsville Utilities', host: 'hsvutil.smarthub.coop', timeZone: CHICAGO },
  { id: 'sawnee', name: 'Sawnee EMC', shortName: 'Sawnee EMC', host: 'sawnee.smarthub.coop', timeZone: NEW_YORK },
  { id: 'clayelectric', name: 'Clay Electric Cooperative', shortName: 'Clay Electric', host: 'clayelectric.smarthub.coop', timeZone: NEW_YORK },
  { id: 'myrec', name: 'Rappahannock Electric Cooperative', shortName: 'REC', host: 'myrec.smarthub.coop', timeZone: NEW_YORK },
  { id: 'novec', name: 'NOVEC', shortName: 'NOVEC', host: 'novec.smarthub.coop', timeZone: NEW_YORK, aliases: ['Northern Virginia Electric Cooperative'] },
  { id: 'core', name: 'CORE Electric Cooperative', shortName: 'CORE', host: 'core.smarthub.coop', timeZone: DENVER },
  { id: 'energyunited', name: 'EnergyUnited', shortName: 'EnergyUnited', host: 'energyunited.smarthub.coop', timeZone: NEW_YORK },
  { id: 'greatlakes', name: 'Great Lakes Energy', shortName: 'Great Lakes Energy', host: 'glenergy.smarthub.coop', timeZone: 'America/Detroit' },
  { id: 'tcectexas', name: 'Tri-County Electric Cooperative (Texas)', shortName: 'Tri-County', host: 'tcectexas.smarthub.coop', timeZone: CHICAGO },
  { id: 'berkeley', name: 'Berkeley Electric Cooperative', shortName: 'Berkeley Electric', host: 'becsc.smarthub.coop', timeZone: NEW_YORK },
  { id: 'bluebonnet', name: 'Bluebonnet Electric Cooperative', shortName: 'Bluebonnet', host: 'bluebonnet.smarthub.coop', timeZone: CHICAGO },
  { id: 'carroll', name: 'Carroll Electric Cooperative', shortName: 'Carroll Electric', host: 'cecpower.smarthub.coop', timeZone: CHICAGO },
  { id: 'demco', name: 'DEMCO', shortName: 'DEMCO', host: 'demco.smarthub.coop', timeZone: CHICAGO, aliases: ['Dixie Electric Membership'] },
  { id: 'slemco', name: 'SLEMCO', shortName: 'SLEMCO', host: 'slemco.smarthub.coop', timeZone: CHICAGO, aliases: ['Southwest Louisiana'] },
  { id: 'ssemc', name: 'Snapping Shoals EMC', shortName: 'Snapping Shoals', host: 'ssemc.smarthub.coop', timeZone: NEW_YORK },
  { id: 'decoop', name: 'Delaware Electric Cooperative', shortName: 'Delaware Electric', host: 'decoop.smarthub.coop', timeZone: NEW_YORK },
  { id: 'volunteer', name: 'Volunteer Energy Cooperative', shortName: 'VEC', host: 'volunteer.smarthub.coop', timeZone: NEW_YORK },
  { id: 'unitedpower', name: 'United Power', shortName: 'United Power', host: 'unitedpower.smarthub.coop', timeZone: DENVER },
  { id: 'cemc', name: 'Cumberland Electric Membership Corporation', shortName: 'CEMC', host: 'cemc.smarthub.coop', timeZone: CHICAGO },
  { id: 'firstelectric', name: 'First Electric Cooperative', shortName: 'First Electric', host: 'firstelectric.smarthub.coop', timeZone: CHICAGO },
  { id: 'gvec', name: 'GVEC', shortName: 'GVEC', host: 'gvec.smarthub.coop', timeZone: CHICAGO, aliases: ['Guadalupe Valley'] },
  { id: 'graysoncollin', name: 'Grayson-Collin Electric Cooperative', shortName: 'Grayson-Collin', host: 'graysoncollin.smarthub.coop', timeZone: CHICAGO },
  { id: 'samhouston', name: 'Sam Houston Electric Cooperative', shortName: 'Sam Houston', host: 'samhouston.smarthub.coop', timeZone: CHICAGO },
  { id: 'ozarks', name: 'Ozarks Electric Cooperative', shortName: 'Ozarks Electric', host: 'ozarksecc.smarthub.coop', timeZone: CHICAGO },
  { id: 'baldwinemc', name: 'Baldwin EMC', shortName: 'Baldwin EMC', host: 'baldwinemc.smarthub.coop', timeZone: CHICAGO },
  { id: 'tvec', name: 'Trinity Valley Electric Cooperative', shortName: 'TVEC', host: 'tvec.smarthub.coop', timeZone: CHICAGO },
  { id: 'nhec', name: 'New Hampshire Electric Cooperative', shortName: 'NHEC', host: 'nhec.smarthub.coop', timeZone: NEW_YORK },
  { id: 'singingriver', name: 'Singing River Electric', shortName: 'Singing River', host: 'singingriver.smarthub.coop', timeZone: CHICAGO },
  { id: 'skrecc', name: 'South Kentucky RECC', shortName: 'South Kentucky RECC', host: 'skrecc.smarthub.coop', timeZone: NEW_YORK },
  { id: 'lumbeeriver', name: 'Lumbee River EMC', shortName: 'Lumbee River', host: 'lumbeeriver.smarthub.coop', timeZone: NEW_YORK },
  { id: 'mea', name: 'Matanuska Electric Association', shortName: 'MEA', host: 'mea.smarthub.coop', timeZone: 'America/Anchorage' },
  { id: 'flathead', name: 'Flathead Electric Cooperative', shortName: 'Flathead Electric', host: 'flatheadelectric.smarthub.coop', timeZone: DENVER },
  { id: 'wrecc', name: 'Warren RECC', shortName: 'Warren RECC', host: 'wrecc.smarthub.coop', timeZone: CHICAGO },
  { id: 'eastcentral', name: 'East Central Energy', shortName: 'East Central Energy', host: 'ecemn.smarthub.coop', timeZone: CHICAGO },
  { id: 'mvea', name: 'Mountain View Electric Association', shortName: 'MVEA', host: 'mvea.smarthub.coop', timeZone: DENVER },
  { id: 'avecc', name: 'Arkansas Valley Electric Cooperative', shortName: 'AVECC', host: 'avecc.smarthub.coop', timeZone: CHICAGO },
  { id: 'okcoop', name: 'Oklahoma Electric Cooperative', shortName: 'OEC', host: 'okcoop.smarthub.coop', timeZone: CHICAGO },
  { id: 'peaceriver', name: 'Peace River Electric Cooperative', shortName: 'PRECO', host: 'precorp.smarthub.coop', timeZone: NEW_YORK },
  { id: 'southside', name: 'Southside Electric Cooperative', shortName: 'Southside Electric', host: 'sec.smarthub.coop', timeZone: NEW_YORK },
  { id: 'midcarolina', name: 'Mid-Carolina Electric Cooperative', shortName: 'Mid-Carolina', host: 'mcecoop.smarthub.coop', timeZone: NEW_YORK },
  { id: 'wakeelectric', name: 'Wake Electric', shortName: 'Wake Electric', host: 'wemc.smarthub.coop', timeZone: NEW_YORK },
  { id: 'trico', name: 'Trico Electric Cooperative', shortName: 'Trico', host: 'trico.smarthub.coop', timeZone: 'America/Phoenix' },
  { id: 'casscounty', name: 'Cass County Electric Cooperative', shortName: 'Cass County Electric', host: 'kwh.smarthub.coop', timeZone: CHICAGO },
  { id: 'wste', name: 'Washington-St. Tammany Electric Cooperative', shortName: 'WST Electric', host: 'wste.smarthub.coop', timeZone: CHICAGO },
  { id: 'choptank', name: 'Choptank Electric Cooperative', shortName: 'Choptank Electric', host: 'choptankelectric.smarthub.coop', timeZone: NEW_YORK },
  { id: 'bentonpud', name: 'Benton PUD', shortName: 'Benton PUD', host: 'bentonpud.smarthub.coop', timeZone: 'America/Los_Angeles' },
  { id: 'pvrea', name: 'Poudre Valley REA', shortName: 'Poudre Valley REA', host: 'pvrea.smarthub.coop', timeZone: DENVER },
  { id: 'jacksonenergy', name: 'Jackson Energy Cooperative', shortName: 'Jackson Energy', host: 'jacksonenergy.smarthub.coop', timeZone: NEW_YORK },
  { id: 'cowlitzpud', name: 'Cowlitz PUD', shortName: 'Cowlitz PUD', host: 'cowlitzpud.smarthub.coop', timeZone: 'America/Los_Angeles' },
  { id: 'lakecountry', name: 'Lake Country Power', shortName: 'Lake Country Power', host: 'lakecountrypower.smarthub.coop', timeZone: CHICAGO },
  { id: 'crowwing', name: 'Crow Wing Power', shortName: 'Crow Wing Power', host: 'cwpower.smarthub.coop', timeZone: CHICAGO },
  { id: 'appalachianelectric', name: 'Appalachian Electric Cooperative', shortName: 'AEC', host: 'aec.smarthub.coop', timeZone: NEW_YORK },
  { id: 'mvec', name: 'Minnesota Valley Electric Cooperative', shortName: 'MVEC', host: 'mvec.smarthub.coop', timeZone: CHICAGO },
];

/** For co-ops not listed above. The server's own time zone stands in for the co-op's. */
const otherCoop: SourceUtility = {
  id: 'smarthub',
  name: 'Another co-op on SmartHub',
  shortName: 'Co-op',
  website: 'your co-op\'s SmartHub site',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || CHICAGO,
  aliases: ['cooperative', 'co-op', 'EMC', 'electric membership', 'REC', 'PUD', 'not listed'],
  tested: false,
  platform: 'smarthub',
  codes: 'totp',
  usernameLabel: 'Email',
  signInHint: HINT,
  passwordNote: 'Sent only to the SmartHub address you enter.',
  extraField: {
    key: 'host',
    label: 'SmartHub address',
    help: 'The address you sign in at, ending in .smarthub.coop. Your password is only ever sent there.',
    placeholder: 'yourcoop.smarthub.coop',
    pattern: SMARTHUB_HOST,
    invalid: 'The SmartHub address should look like yourcoop.smarthub.coop. Check it in the plugin settings.',
  },
  connect: (context) => SmartHubSource.signIn(context, context.host ?? ''),
};

export const smartHubUtilities: SourceUtility[] = [...LISTED.map(coop), otherCoop];
