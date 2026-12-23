# Utilities

The plugin works with utilities whose usage pages are run by Opower. The usage, cost and forecast requests are the same for all of them. What differs is how each utility signs you in.

## Supported now

| Utility | Id | Sign-in | Tested with a real account |
| --- | --- | --- | --- |
| Evergy | `evergy` | PingOne widget on evergy.com | Yes |
| Burbank Water and Power | `bwp` | Opower's own login page | Not yet |
| Clark Public Utilities | `clark` | Opower's own login page | Not yet |
| Glendale Water and Power | `gwp` | Opower's own login page | Not yet |
| NIPSCO | `nipsco` | Opower's own login page | Not yet |
| Rhode Island Energy | `rienergy` | Opower's own login page | Not yet |

If you have an account with an untested utility, you can check it without Homebridge:

```sh
OPOWER_UTILITY=nipsco OPOWER_USERNAME='you@example.com' OPOWER_PASSWORD='your password' npx -p homebridge-opower opower-check
```

Please report the result in an issue, without your password.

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
4. Leave `tested: false` until someone has signed in with a real account.
