# Utilities

The plugin started with utilities whose usage pages are run by Opower, and the beta adds utilities on other platforms. In the settings you pick your utility from one list, and the plugin knows which platform it uses.

## On Opower

Each utility stays **untested** until someone reports that it works with a real account. If you use one, please [check it](#check-a-utility) and tell us how it went, even when everything works.

| Utility | Id | Sign-in code | Status |
| --- | --- | --- | --- |
| AEP Ohio | `aepohio` | No | Untested |
| AEP Texas | `aeptexas` | No | Untested |
| AES Indiana | `aesindiana` | No | Untested |
| Appalachian Power | `appalachianpower` | No | Untested |
| Atlantic City Electric | `ace` | Sometimes, then remembered | Untested |
| Baltimore Gas and Electric | `bge` | Sometimes, then remembered | Untested |
| Burbank Water and Power | `bwp` | No | Untested |
| Clark Public Utilities | `clark` | No | Untested |
| ComEd | `comed` | Sometimes, then remembered | Untested |
| Con Edison | `coned` | Authenticator key, if two-step sign-in is on | Untested |
| Delmarva Power | `delmarva` | Sometimes, then remembered | Untested |
| Duquesne Light | `duquesne` | No | Untested |
| Evergy | `evergy` | No | Working |
| Eversource | `eversource` | Sometimes, then remembered | Untested |
| Glendale Water and Power | `gwp` | No | Untested |
| Indiana Michigan Power | `imp` | No | Untested |
| Kentucky Power | `kentuckypower` | No | Untested |
| Lafayette Utilities System | `lus` | No | Untested |
| NIPSCO | `nipsco` | No | Untested |
| Orange and Rockland | `oru` | Authenticator key, if two-step sign-in is on | Untested |
| Pacific Gas and Electric | `pge` | Sometimes, then remembered | Untested |
| PECO | `peco` | Sometimes, then remembered | Untested |
| Pepco | `pepco` | Sometimes, then remembered | Untested |
| Public Service Company of Oklahoma | `pso` | No | Untested |
| Puget Sound Energy | `pse` | No | Untested |
| Rhode Island Energy | `rienergy` | No | Untested |
| Sacramento Municipal Utility District | `smud` | No | Untested |
| Seattle City Light | `scl` | No | Untested |
| Southern Maryland Electric Cooperative | `smeco` | No | Untested |
| Southwestern Electric Power Company | `swepco` | No | Untested |

## New in the beta

These platforms are new in the beta (`0.4.0-beta.1` and later; see [Try a beta](../README.md#try-a-beta)). Every utility here stays **untested** until someone reports that it works, so please [check yours](#check-a-utility) and tell us how it went. The plugin reads only electricity: water and gas on the same account never add to the meter.

### SmartHub (electric co-ops)

Many co-ops run their account site on NISC SmartHub. Sign in with the email and password from the co-op's website or the SmartHub app. Usage comes by the hour, usually a day late. If your co-op asks for a code at sign-in, add your authenticator app's secret key in the settings. If your co-op isn't listed, choose **Another co-op on SmartHub** and enter the address you sign in at, ending in `.smarthub.coop`.

| Utility | Id | Sign-in site | Status |
| --- | --- | --- | --- |
| Appalachian Electric Cooperative | `appalachianelectric` | aec.smarthub.coop | Beta, untested |
| Arkansas Valley Electric Cooperative | `avecc` | avecc.smarthub.coop | Beta, untested |
| Baldwin EMC | `baldwinemc` | baldwinemc.smarthub.coop | Beta, untested |
| Benton PUD | `bentonpud` | bentonpud.smarthub.coop | Beta, untested |
| Berkeley Electric Cooperative | `berkeley` | becsc.smarthub.coop | Beta, untested |
| Bluebonnet Electric Cooperative | `bluebonnet` | bluebonnet.smarthub.coop | Beta, untested |
| Carroll Electric Cooperative | `carroll` | cecpower.smarthub.coop | Beta, untested |
| Cass County Electric Cooperative | `casscounty` | kwh.smarthub.coop | Beta, untested |
| Choptank Electric Cooperative | `choptank` | choptankelectric.smarthub.coop | Beta, untested |
| Clay Electric Cooperative | `clayelectric` | clayelectric.smarthub.coop | Beta, untested |
| Cobb EMC | `cobbemc` | cobbemc.smarthub.coop | Beta, untested |
| CORE Electric Cooperative | `core` | core.smarthub.coop | Beta, untested |
| CoServ | `coserv` | coserv.smarthub.coop | Beta, untested |
| Cowlitz PUD | `cowlitzpud` | cowlitzpud.smarthub.coop | Beta, untested |
| Crow Wing Power | `crowwing` | cwpower.smarthub.coop | Beta, untested |
| Cumberland Electric Membership Corporation | `cemc` | cemc.smarthub.coop | Beta, untested |
| Delaware Electric Cooperative | `decoop` | decoop.smarthub.coop | Beta, untested |
| DEMCO | `demco` | demco.smarthub.coop | Beta, untested |
| East Central Energy | `eastcentral` | ecemn.smarthub.coop | Beta, untested |
| EnergyUnited | `energyunited` | energyunited.smarthub.coop | Beta, untested |
| First Electric Cooperative | `firstelectric` | firstelectric.smarthub.coop | Beta, untested |
| Flathead Electric Cooperative | `flathead` | flatheadelectric.smarthub.coop | Beta, untested |
| Grayson-Collin Electric Cooperative | `graysoncollin` | graysoncollin.smarthub.coop | Beta, untested |
| Great Lakes Energy | `greatlakes` | glenergy.smarthub.coop | Beta, untested |
| GVEC | `gvec` | gvec.smarthub.coop | Beta, untested |
| Huntsville Utilities | `huntsville` | hsvutil.smarthub.coop | Beta, untested |
| Jackson EMC | `jacksonemc` | jacksonemc.smarthub.coop | Beta, untested |
| Jackson Energy Cooperative | `jacksonenergy` | jacksonenergy.smarthub.coop | Beta, untested |
| Lake Country Power | `lakecountry` | lakecountrypower.smarthub.coop | Beta, untested |
| LCEC (Lee County Electric Cooperative) | `lcec` | lcecswfl.smarthub.coop | Beta, untested |
| Lumbee River EMC | `lumbeeriver` | lumbeeriver.smarthub.coop | Beta, untested |
| Matanuska Electric Association | `mea` | mea.smarthub.coop | Beta, untested |
| Mid-Carolina Electric Cooperative | `midcarolina` | mcecoop.smarthub.coop | Beta, untested |
| Middle Tennessee Electric | `mte` | mtemc.smarthub.coop | Beta, untested |
| Minnesota Valley Electric Cooperative | `mvec` | mvec.smarthub.coop | Beta, untested |
| Mountain View Electric Association | `mvea` | mvea.smarthub.coop | Beta, untested |
| New Hampshire Electric Cooperative | `nhec` | nhec.smarthub.coop | Beta, untested |
| NOVEC | `novec` | novec.smarthub.coop | Beta, untested |
| Oklahoma Electric Cooperative | `okcoop` | okcoop.smarthub.coop | Beta, untested |
| Ozarks Electric Cooperative | `ozarks` | ozarksecc.smarthub.coop | Beta, untested |
| Peace River Electric Cooperative | `peaceriver` | precorp.smarthub.coop | Beta, untested |
| Pedernales Electric Cooperative | `pec` | pec.smarthub.coop | Beta, untested |
| Poudre Valley REA | `pvrea` | pvrea.smarthub.coop | Beta, untested |
| Rappahannock Electric Cooperative | `myrec` | myrec.smarthub.coop | Beta, untested |
| Sam Houston Electric Cooperative | `samhouston` | samhouston.smarthub.coop | Beta, untested |
| Sawnee EMC | `sawnee` | sawnee.smarthub.coop | Beta, untested |
| SECO Energy | `seco` | secoenergy.smarthub.coop | Beta, untested |
| Singing River Electric | `singingriver` | singingriver.smarthub.coop | Beta, untested |
| SLEMCO | `slemco` | slemco.smarthub.coop | Beta, untested |
| Snapping Shoals EMC | `ssemc` | ssemc.smarthub.coop | Beta, untested |
| South Kentucky RECC | `skrecc` | skrecc.smarthub.coop | Beta, untested |
| Southside Electric Cooperative | `southside` | sec.smarthub.coop | Beta, untested |
| Tri-County Electric Cooperative (Texas) | `tcectexas` | tcectexas.smarthub.coop | Beta, untested |
| Trico Electric Cooperative | `trico` | trico.smarthub.coop | Beta, untested |
| Trinity Valley Electric Cooperative | `tvec` | tvec.smarthub.coop | Beta, untested |
| United Power | `unitedpower` | unitedpower.smarthub.coop | Beta, untested |
| Volunteer Energy Cooperative | `volunteer` | volunteer.smarthub.coop | Beta, untested |
| Wake Electric | `wakeelectric` | wemc.smarthub.coop | Beta, untested |
| Warren RECC | `wrecc` | wrecc.smarthub.coop | Beta, untested |
| Washington-St. Tammany Electric Cooperative | `wste` | wste.smarthub.coop | Beta, untested |
| Withlacoochee River Electric Cooperative | `wrec` | withlacoochee.smarthub.coop | Beta, untested |
| Another co-op on SmartHub | `smarthub` | The address you enter | Beta, untested |

### Smart Meter Texas

Oncor, CenterPoint and TNMP meters report to [Smart Meter Texas](https://www.smartmetertexas.com), a free state site. It has its own account, separate from your electricity company's login. If you don't have one, create it at smartmetertexas.com with the ESI ID and meter number from your bill, then use that username and password in the plugin. Usage comes by the hour, about a day late. AEP Texas customers use AEP's Opower site, listed above.

| Utility | Id | Sign-in site | Status |
| --- | --- | --- | --- |
| CenterPoint Energy (Houston) | `centerpoint` | smartmetertexas.com | Beta, untested |
| Oncor | `oncor` | smartmetertexas.com | Beta, untested |
| TNMP (Texas-New Mexico Power) | `tnmp` | smartmetertexas.com | Beta, untested |

### MyMeter

Some utilities run their account site on MyMeter. Sign in with the email and password you use there. Usage comes by the hour, a few hours late. Accounts that need a code or a security question at every sign-in can't be read yet.

| Utility | Id | Sign-in site | Status |
| --- | --- | --- | --- |
| Chugach Electric | `chugach` | myaccount.chugachelectric.com | Beta, untested |
| Connexus Energy | `connexus` | myaccount.connexusenergy.com | Beta, untested |
| Garland Power & Light | `garland` | utilities.garlandtx.gov | Beta, untested |
| Independence Power & Light | `ipl` | utilities.independencemo.gov | Beta, untested |
| Kansas City Board of Public Utilities | `kcbpu` | mymeter.bpu.com | Beta, untested |
| Rochester Public Utilities | `rpu` | my.rpu.org | Beta, untested |
| Snohomish County PUD | `snopud` | my.snopud.com | Beta, untested |
| Wright-Hennepin Electric | `whe` | mymeter.whe.org | Beta, untested |

### FPL, DTE and Salt River Project

These utilities run their own usage sites, and each has its own way in.

| Utility | Id | How you sign in | Status |
| --- | --- | --- | --- |
| Florida Power & Light (FPL) | `fpl` | Your fpl.com email or user ID and password. The history starts with the last 15 days, because FPL's site turns away clients that ask for more at once. FPL Northwest Florida, formerly Gulf Power, can't be read yet | Beta, untested |
| DTE Energy | `dte` | No password: a Green Button share link. Sign in at dteenergy.com, open your usage history, choose to share or export your Green Button data, and create a link. It starts with `https://usagedata.dteenergy.com/link/`. Treat it like a password, and create a new one if it stops working | Beta, untested |
| Salt River Project (SRP) | `srp` | Your srpnet.com username and password, plus the 9-digit account number from your bill | Beta, untested |

## Not supported

- **City of Austin Utilities:** its Opower portal gives only bill totals, with no usage, so there is nothing for a meter to count.
- **Southwest Gas and Washington Gas:** gas only. Apple Home's Energy view shows electricity only.

## Check a utility

You can check a login in two ways. Neither changes anything in your utility account.

**From a terminal**, without touching Homebridge, on any computer with Node.js 22 or later:

```sh
OPOWER_UTILITY=nipsco OPOWER_USERNAME='you@example.com' OPOWER_PASSWORD='your password' npx -p homebridge-opower opower-check
```

Use your utility's id from the tables. For Con Edison, Orange and Rockland or a SmartHub co-op with two-step sign-in, also set `OPOWER_TOTP_SECRET`. For **Another co-op on SmartHub**, also set `OPOWER_HOST` to your co-op's SmartHub address. For DTE, set `OPOWER_LINK` to your usage data link instead of a username and password. For Salt River Project, also set `OPOWER_ACCOUNT` to your account number. If your utility sends a code, `opower-check` asks where to send it and then for the code. Your shell may keep this command, and so your password, in its history.

**In Homebridge**, install the plugin, choose your utility, enter your login and select **Save and connect**. The settings page signs in, downloads a week of usage and says whether it worked. If your utility sends codes, use **Send code** on the settings page first. Restart Homebridge afterwards to start regular updates. For more detail in the log, turn on **Homebridge Debug Mode** in the Homebridge UI's settings and restart again. (Save and connect is in the beta, `0.4.0-beta.2` and later. In earlier versions, save and restart instead.)

A working sign-in looks like this in the log. The debug line appears only in debug mode:

```text
[Opower] Signed in; 1 electric account(s)
[Opower] Account ending 6789: 24.3 kWh on 2026-12-21, the latest complete day
[Opower] Added NIPSCO Meter (Matter)
```

`opower-check` prints the same lines, then the current bill. Compare the kWh with your utility's usage page for that day.

A refused login says `rejected this username or password` and stops until Homebridge restarts, so that it cannot lock your account. Check that the same login works on your utility's website first.

### Tell us how it went

In the beta, the settings page does this for you after **Save and connect**: it offers a problem report whenever a sign-in fails or usage stops coming through, and, for a utility nobody has confirmed yet, a report that it works. Each report shows exactly what it holds before anything is sent, with your login, account and meter numbers and address already removed, and opens on GitHub for you to submit.

You can also report by hand:

- **It works:** [report a working utility](https://github.com/tech4life2015/homebridge-opower/issues/new?template=utility-works.yml). After a report or two, the utility is marked working.
- **It doesn't work:** [report a problem](https://github.com/tech4life2015/homebridge-opower/issues/new?template=utility-problem.yml).
- **Your utility isn't listed:** [ask for a utility](https://github.com/tech4life2015/homebridge-opower/issues/new?template=add-utility.yml).

Copy only the plugin's log lines. **Never post your password, username or whole `config.json`.** The log shows only the last four digits of your account number, and you can remove those too.

## Adding a utility

1. For an Opower utility, add a module in `src/utilities/` that exports an `OpowerUtility` (see `types.ts`). Its `login` returns the Opower subdomain, the utility code used in API paths (usually the same), and a token, or `null` when Opower keeps the session in a cookie. A sign-in that needs a code throws `MfaRequired` with a handler; what the handler's `submit` returns is saved and passed back as `loginData` next time.
   For a utility on another platform, export a `SourceUtility` whose `connect` signs in and returns a `UsageSource` from `src/sources/`. A source lists electric accounts only and returns usage for a range of days.
2. Send the password only to the utility's own sign-in service, and check that service's address before you do.
3. Add it to `src/utilities/index.ts`, then run `npm run sync-utilities` to update `config.schema.json` and the issue forms. A test checks that they match.
4. Leave `tested: false`, which shows it as untested, until someone reports that it works with a real account.
5. Run `npm run smoke-logins -- --only <id>` to try its sign-in with a made-up login. It should report `healthy`.

## Smoke test the sign-ins

`npm run smoke-logins` tries each utility's sign-in once, using the plugin's own sign-in code with a made-up login (a random `@example.com` address and password). No real account is used, and nothing is saved.

A utility that still works the way the plugin expects refuses the made-up login cleanly. That catches the most common way a utility breaks: a sign-in page or service that moved or changed. It cannot show that meters and usage download correctly, because that needs a real account.

| Result | Meaning |
| --- | --- |
| `healthy` | The sign-in answered as expected and refused the made-up login, or asked for a sign-in code |
| `changed` | The sign-in answered in a way the plugin doesn't expect: a missing page or form, an unexpected reply, a crash, or a made-up login that was accepted |
| `unreachable` | A sign-in address couldn't be reached at all, for example a name that no longer exists or a timeout |
| `blocked` | A bot check, CAPTCHA or rate limit stood in the way, so the sign-in itself wasn't tested |

To stay gentle on the utilities, it makes one attempt per utility and waits 15 seconds between them, so a full run takes about ten minutes. Don't run it repeatedly: several failed logins in a row can get your address blocked by a utility's bot protection.

```sh
npm run smoke-logins                              # every utility
npm run smoke-logins -- --only duquesne,pse       # just these
npm run smoke-logins -- --delay 30 --json         # slower, as JSON
```

It never runs in `npm test` or the Build workflow. To run it on GitHub instead of your own computer, open **Actions**, choose **Smoke test sign-ins** and **Run workflow**. GitHub's servers are more likely than a home connection to meet bot checks, so a `blocked` result there is worth trying again from home. Behind a proxy, set `NODE_USE_ENV_PROXY=1` so Node uses it.
