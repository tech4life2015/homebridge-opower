# Utilities

The plugin works with utilities whose usage pages are run by Opower. The usage, cost and forecast requests are the same for all of them. What differs is how each utility signs you in.

## Supported now

Each utility stays **untested** until someone reports that it works with a real account. If you use one, please [check it](#check-a-utility) and tell us how it went, even when everything works.

| Utility | Id | Sign-in | Status |
| --- | --- | --- | --- |
| Evergy | `evergy` | PingOne widget on evergy.com | Working |
| Burbank Water and Power | `bwp` | Opower's own login page | Untested |
| Clark Public Utilities | `clark` | Opower's own login page | Untested |
| Glendale Water and Power | `gwp` | Opower's own login page | Untested |
| NIPSCO | `nipsco` | Opower's own login page | Untested |
| Rhode Island Energy | `rienergy` | Opower's own login page | Untested |

## Check a utility

You can check a login in two ways. Neither changes anything in your utility account.

**From a terminal**, without touching Homebridge, on any computer with Node.js 22 or later:

```sh
OPOWER_UTILITY=nipsco OPOWER_USERNAME='you@example.com' OPOWER_PASSWORD='your password' npx -p homebridge-opower opower-check
```

Use your utility's id from the table. Your shell may keep this command, and so your password, in its history.

**In Homebridge**, install the plugin, choose your utility, save, and restart. For more detail in the log, turn on **Homebridge Debug Mode** in the Homebridge UI's settings and restart again.

A working sign-in looks like this in the log. The debug line appears only in debug mode:

```text
[Opower] Signed in; 1 electric account(s)
[Opower] Account ending 6789: 24.3 kWh on 2026-12-21, the latest complete day
[Opower] Added NIPSCO Meter (Matter)
```

`opower-check` prints the same lines, then the current bill. Compare the kWh with your utility's usage page for that day.

A refused login says `rejected this username or password` and stops until Homebridge restarts, so that it cannot lock your account. Check that the same login works on your utility's website first.

### Tell us how it went

- **It works:** [report a working utility](https://github.com/tech4life2015/homebridge-opower/issues/new?template=utility-works.yml). After a report or two, the utility is marked working.
- **It doesn't work:** [report a problem](https://github.com/tech4life2015/homebridge-opower/issues/new?template=utility-problem.yml).
- **Your utility isn't listed:** [ask for a utility](https://github.com/tech4life2015/homebridge-opower/issues/new?template=add-utility.yml).

Copy only the plugin's log lines. **Never post your password, username or whole `config.json`.** The log shows only the last four digits of your account number, and you can remove those too.

## Possible next utilities

These use Opower too, according to [tronikos/opower](https://github.com/tronikos/opower), the library behind Home Assistant's Opower integration. Each needs its sign-in ported and a tester with an account.

| Utilities | Sign-in | Notes |
| --- | --- | --- |
| Duquesne Light, Puget Sound Energy, Lafayette Utilities System, SMECO | Utility's own login form | No MFA. LUS and SMECO use Opower's older "DSS" portal. |
| AEP Ohio, AEP Texas, Appalachian Power, Indiana Michigan Power, Kentucky Power, PSO, SWEPCO | AEP's shared login | No MFA. Since October 2026 their usage comes from Opower's GraphQL API, which the shared client does not read yet. |
| Seattle City Light, SMUD, AES Indiana | SAML through Okta or Oracle IDCS | No MFA, but long multi-step flows. |
| City of Austin Utilities | SAML, DSS portal | Only bill totals are available, not hourly usage. |
| ComEd, BGE, PECO, Pepco, Delmarva, Atlantic City Electric (Exelon) | Azure B2C | MFA code required. Needs a way to enter a code in the settings page. |
| PG&E | Salesforce login | MFA code required. |
| Eversource | Okta | MFA code required. |
| ConEd, Orange & Rockland | Okta | MFA required; works headless only with an authenticator app's secret key. |

Southwest Gas and Washington Gas are gas only, and Apple Home's Energy view shows electricity only.

## Adding a utility

1. Add a module in `src/utilities/` that exports a `Utility` (see `types.ts`). Its `login` returns the Opower subdomain, the utility code used in API paths (usually the same), and a token, or `null` when Opower keeps the session in a cookie.
2. Send the password only to the utility's own sign-in service, and check that service's address before you do.
3. Add it to `UTILITIES` in `src/utilities/index.ts` and to the `utility` list in `config.schema.json`. A test checks that the two match.
4. Leave `tested: false`, which shows it as untested, until someone reports that it works with a real account.
