# How it works

```
utility sign-in  ->  Opower session  ->  usage, cost, bill forecast  ->  saved on your server  ->  Matter meter, history
```

1. **Sign in.** Each utility has its own sign-in module in `src/utilities/`. Evergy uses a PingOne sign-in widget, so the plugin follows the same steps as a browser, then asks Evergy for a token for Opower. Utilities that sign customers in on Opower's own page leave a session cookie instead of a token. The plugin signs in again for each check and never saves the token or cookie. When a utility asks for a code, you enter it once on the settings page; what the utility returns, such as a refresh token or a remembered-device cookie, is saved in the plugin's folder (readable only by Homebridge) so later sign-ins skip the code.
2. **Download.** Hourly usage and cost come from Opower's data browser, in 26-day pieces, or from Opower's GraphQL API for AEP's utilities, and from the older self-service portal for LUS and SMECO. Usage without a published price is filled in from a second endpoint. After the first download, each check covers the last week again, to pick up corrections. Days are counted in the utility's own time zone.
3. **Save.** Everything goes in the `homebridge-opower` folder inside your Homebridge storage folder: one JSON file and one CSV file per account.
4. **Publish.** Homebridge sends the numbers to Apple Home.

## Why it signs in as you

Oracle documents an official [Opower API](https://docs.oracle.com/en/industries/utilities/integration-hub/), but its keys go to utilities and their approved partners, not to customers. The plugin instead uses your own utility login and reads the same data as your utility's usage pages. The bill forecast uses the query from Oracle's GraphQL guide.

## The meter reading

A meter must never run backwards, or Apple Home would record nonsense. The plugin adds up every hour since the first download and keeps the highest total it has reported. If the utility later lowers an earlier hour, the meter waits until new usage catches up. Downloading more history later does not change the reading.

## When something fails

| Problem | What the plugin does |
| --- | --- |
| Wrong login, or the utility needs an answer from you | Stops until Homebridge restarts |
| Network or service problem | Tries again after 15 minutes, then 30, 60 and so on, up to your refresh interval |
| Bill forecast missing | Keeps the last forecast and updates everything else |

## Code map

| File | |
| --- | --- |
| `src/utilities/index.ts` | The list of supported utilities |
| `src/utilities/evergy.ts` | Evergy sign-in |
| `src/utilities/opowerDirect.ts` | Sign-in for utilities that use Opower's own login page |
| `src/utilities/*.ts` | The other utilities' sign-ins, one file per utility or family |
| `src/codeEntry.ts` | Entering a sign-in code from the settings page |
| `src/opower/client.ts` | Opower requests, shared by every utility |
| `src/collector.ts` | One full check |
| `src/store.ts` | Saved data, daily totals, meter reading |
| `src/evergyImport.ts` | One-time copy of homebridge-evergy's saved history for people who switch |
| `src/smoke.ts`, `scripts/smoke-logins.mjs` | No-login smoke test of every utility's sign-in, run by hand |
| `src/platform.ts` | Homebridge entry point and schedule |
| `src/meter.ts` | Matter meter |
| `homebridge-ui/` | Settings page with the utility picker and history chart |

To add a utility, see [Utilities](utilities.md).
