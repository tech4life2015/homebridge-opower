# Utilities

The plugin works with utilities whose usage pages are run by Opower. The usage, cost and forecast requests are the same for all of them. What differs is how each utility signs you in.

## Supported now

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

## Not supported

- **City of Austin Utilities:** its Opower portal gives only bill totals, with no usage, so there is nothing for a meter to count.
- **Southwest Gas and Washington Gas:** gas only. Apple Home's Energy view shows electricity only.

## Check a utility

You can check a login in two ways. Neither changes anything in your utility account.

**From a terminal**, without touching Homebridge, on any computer with Node.js 22 or later:

```sh
OPOWER_UTILITY=nipsco OPOWER_USERNAME='you@example.com' OPOWER_PASSWORD='your password' npx -p homebridge-opower opower-check
```

Use your utility's id from the table. For Con Edison or Orange and Rockland with two-step sign-in, also set `OPOWER_TOTP_SECRET`. If your utility sends a code, `opower-check` asks where to send it and then for the code. Your shell may keep this command, and so your password, in its history.

**In Homebridge**, install the plugin, choose your utility, save, and restart. If your utility sends codes, use **Send code** on the settings page first. For more detail in the log, turn on **Homebridge Debug Mode** in the Homebridge UI's settings and restart again.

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

## Adding a utility

1. Add a module in `src/utilities/` that exports a `Utility` (see `types.ts`). Its `login` returns the Opower subdomain, the utility code used in API paths (usually the same), and a token, or `null` when Opower keeps the session in a cookie. A sign-in that needs a code throws `MfaRequired` with a handler; what the handler's `submit` returns is saved and passed back as `loginData` next time.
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
