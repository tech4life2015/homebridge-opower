# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## Unreleased

- New beta channel. Versions like `0.4.0-beta.1`, merged to the new `beta` branch, are published to npm under the `beta` tag and as GitHub pre-releases, so testers can try new features while everyone else stays on the stable release. Merges to `main` keep publishing stable versions as before. The release workflow refuses a stable version from `beta`, a beta version from `main`, and any version that isn't newer than the current release. Nothing changes in the plugin you install. See [Try a beta](README.md#try-a-beta) and [CONTRIBUTING.md](CONTRIBUTING.md).

## 0.3.1

- Fix, Pepco, Delmarva Power and Atlantic City Electric: their sign-in now starts on Exelon's own site, secure.exeloncorp.com, which the plugin's address check refused, so every sign-in stopped with "sign-in moved to an unexpected site". The check now accepts Exelon's domain too, and still refuses any other site. Found by the new smoke test.
- New for contributors: `npm run smoke-logins` tries each utility's sign-in once with a made-up login and reports whether it still answers the way the plugin expects (`healthy`, `changed`, `unreachable` or `blocked`). It catches a utility that moved or changed its sign-in, without anyone's account. It can't show that usage downloads work, which needs a real account. It runs only by hand, from a terminal or the new manual **Smoke test sign-ins** workflow on GitHub, never in the tests or the Build workflow. Nothing changes in the plugin you install. See [Smoke test the sign-ins](docs/utilities.md#smoke-test-the-sign-ins).

## 0.3.0

Fixes from a code and security review.

- Security, Exelon utilities (ComEd, BGE, PECO, Pepco, Delmarva, Atlantic City Electric): the plugin now checks the full sign-in address, after the page's tenant path is added, before it sends your password. Before, it checked only the first part, so an unusual page could have pointed the password at another site.
- Security, PG&E: when a sign-in ends at an unexpected address, the log and the settings page name only that site. Before, they showed the whole address, which can carry session details.
- Privacy, Exelon utilities: the saved sign-in data now keeps only the account number and state, not the full account record with the service address.
- A refused login is not tried again on every restart. The plugin keeps a salted fingerprint of the refused login, and a restart signs in again only once the login has changed, a sign-in code was entered or a sign-in from the settings page worked, or after a day. Before, anything that kept restarting Homebridge could have retried a wrong password until the utility locked the account.
- The meter's energy total never runs backwards. If the saved history is lost, for example to a damaged file, the plugin carries on from the total Apple Home was last shown, and new usage adds to it. Before, the total restarted from the downloaded history, which Apple Home would see as the meter running backwards.
- A meter is no longer counted as missing when some of a login's accounts could not be opened in one update, or when Opower answers without an account list. Either could have led to a meter being removed after a week.
- With incomplete settings, the plugin keeps offering the meters Apple Home already has, so a typo does not cost their rooms and automations.
- One meter that fails to update no longer stops the others.
- History and sign-in files reach the disk before they replace the old ones, so a power cut cannot leave an empty file. The settings page and the plugin no longer share one temporary file name, and opening the settings page no longer moves an unreadable history file aside.
- A failure to save the sign-in data or the sign-in result now shows as a warning in the log, not only in debug output.
- A page with a malformed character code no longer causes a confusing error.
- Build tools: a newer minimatch, for a moderate advisory (GHSA-p9q2-3w37-w9wr). It is only used to build and test, not in the plugin you install.

## 0.2.2

- Switching from homebridge-evergy keeps your history. On the first start with Evergy chosen, the plugin copies the usage history that homebridge-evergy saved in its own folder under the Homebridge storage path, so your daily history, cost and the meter's energy total carry over, and the first update only downloads the last few days. homebridge-evergy's files are only read, never changed or removed. Its saved sign-in is not copied. The copy runs once, skips any account this plugin already has, skips any file it doesn't recognise, and the Homebridge log says what it copied.
- Certified by Homebridge badge in the README.
- README: switch steps for homebridge-evergy users.

## 0.2.1

Fixes for the Certified by Homebridge review.

- The meter stays in Apple Home, with its room and automations, when the utility or the internet is away. Homebridge only offers a saved meter once the plugin hands it back, so the plugin now does that at startup, before it goes online, even with no saved usage. Before, a meter could go missing until the next successful update.
- An account that one sign-in leaves out keeps its meter for a week before it is removed. Before, one answer without the account removed its meter at once.
- Average power is left blank when the newest published hour is more than 3 days old, and while updates wait for a restart after a refused sign-in, so Apple Home does not show an old figure as current.
- If the saved usage cannot be read at startup, the plugin downloads it again instead of stopping its updates.
- The settings file lists required fields the way Homebridge's checks expect.

## 0.2.0

- New logo: a house outline with a lightning bolt, in `branding/` (SVG and PNG). It replaces the Homebridge wordmark at the top of the README.

## 0.1.1

- 13 more utilities, untested until someone reports that they work: Exelon's six (ComEd, BGE, PECO, Pepco, Delmarva, Atlantic City Electric), PG&E, Eversource, Con Edison, Orange and Rockland, Seattle City Light, SMUD and AES Indiana. That makes 30.
- **Send code** on the settings page for utilities that send sign-in codes, and an authenticator secret key for Con Edison and Orange and Rockland. `opower-check` asks for the code in the terminal.
- Security: bearer tokens and form tokens are never sent on to another site after a redirect, and account numbers are left out of error messages.
- README and docs list every utility, how to enter a sign-in code, and what isn't supported.

## 0.1.0

First release, built from homebridge-evergy 0.2.1. Published from a build that was still in progress.

- Choose your utility on the settings page. Evergy works as in homebridge-evergy.
- 16 more utilities, untested: AEP's seven utilities, Duquesne Light, Puget Sound Energy, LUS, SMECO, Burbank Water and Power, Clark Public Utilities, Glendale Water and Power, NIPSCO and Rhode Island Energy.
- Days are counted in each utility's own time zone.
- `opower-check` checks a login outside Homebridge.
- Issue forms to report a working utility, a problem, or a utility to add.
