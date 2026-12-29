# Changelog

This project follows [Semantic Versioning](https://semver.org/).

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
