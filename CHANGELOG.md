# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## 0.4.0-beta.5

A test version. Only people who pick it get it, and the settings you have keep working.

- Salt River Project (SRP): signing in no longer ends with "SRP turned the sign-in away". SRP's site refused the kind of connection the plugin used to make, so the plugin now connects the way a web browser does.

## 0.4.0-beta.4

A test version. Only people who pick it get it, and the settings you have keep working.

- Independence Power & Light: the plugin now signs in at the city's current account site, indepmo.portal.mymeter.co, since the old address now forwards there. Use the same email and password you use on that site.

## 0.4.0-beta.3

A test version. Only people who pick it get it, and the settings you have keep working.

- Build tools: a newer glob, for a low-severity advisory (GHSA-w4g8-mp59-hhc3), along with small updates to rimraf and typescript-eslint. These are only used to build and test, not in the plugin you install, so nothing changes in how the plugin works.

## 0.4.0-beta.2

A test version. Only people who pick it get it, and the settings you have keep working.

- **Save and connect:** the settings page can now save your login and sign in right away, so you know straight away whether it works, without restarting Homebridge first.
- **Tell others it works:** after you connect to a utility that nobody has confirmed yet, the settings page offers to let others know it works. It's offered once per utility, and utilities that others have already confirmed don't ask.
- **Report a problem in a couple of taps:** when a sign-in fails, or usage stops coming through later on, the settings page explains what happened and offers a problem report with the details needed to fix it. This works for every utility.
- **You see everything before it's sent:** each report shows exactly what it holds, with your username, email, password, cookies, sign-in tokens, account and meter numbers, and address already removed. You can add a note, then open it on GitHub and submit it yourself. Nothing is sent from Homebridge.
- When updates stop working, the Homebridge log now says that a report is ready on the settings page.

## 0.4.0-beta.1

A test version. Only people who pick it get it, and the settings you have keep working.

- A new settings page: find your utility in one searchable list, then sign in. You no longer need to know which company runs your utility's usage pages; the plugin works that out from the utility you pick.
- Utilities that are new in this beta have a Beta badge until someone reports them working.
- New: 61 electric co-ops and city utilities on SmartHub, plus any other SmartHub co-op by its address. Sign in with the email and password from your co-op's website or the SmartHub app.
- New: Oncor, CenterPoint and TNMP through Smart Meter Texas. It uses its own free account, separate from your electricity company's login; the settings page explains how to get one.
- New: utilities on MyMeter, starting with Snohomish County PUD, Connexus Energy, Chugach Electric, Garland, Kansas City BPU, Rochester Public Utilities, Independence and Wright-Hennepin.
- New: Florida Power & Light. The history starts with the last 15 days. Accounts in FPL Northwest Florida, formerly Gulf Power, can't be read yet.
- New: DTE Energy, with no password. You create a Green Button share link in your DTE account and paste it in the settings.
- New: Salt River Project, with your srpnet.com login and account number.
- Only electricity reaches Apple Home. Water and gas on the same account are left out.

## 0.3.2

- Puget Sound Energy: sign-in no longer stops at PSE's error page. PSE's site turned the plugin away before it could send your login. The plugin now asks for PSE's pages the way a web browser does. PSE is still marked untested until a PSE customer confirms usage shows up, so please report how it goes.
- You can now try new features early. Beta versions, like `0.4.0-beta.1`, can be picked from the plugin's version list in the Homebridge UI, or installed with `npm install -g homebridge-opower@beta`. Betas never install on their own, so everyone else stays on the stable release, and you can switch back the same way. See [Try a beta](README.md#try-a-beta).

## 0.3.1

- Pepco, Delmarva Power and Atlantic City Electric: signing in works again. These utilities moved their sign-in to Exelon's own site, and every sign-in stopped with "sign-in moved to an unexpected site". The plugin now accepts Exelon's sign-in site, and still refuses any other.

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
