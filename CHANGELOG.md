# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## Unreleased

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
