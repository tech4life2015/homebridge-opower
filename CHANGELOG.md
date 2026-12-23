# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## 0.1.0

First release, built from homebridge-evergy 0.2.1.

- Choose your utility on the settings page. Evergy works as in homebridge-evergy.
- 29 more utilities, untested until someone reports that they work: AEP's seven utilities, Exelon's six (ComEd, BGE, PECO, Pepco, Delmarva, ACE), PG&E, Eversource, Con Edison, Orange and Rockland, Duquesne Light, Puget Sound Energy, Seattle City Light, SMUD, AES Indiana, LUS, SMECO, Burbank Water and Power, Clark Public Utilities, Glendale Water and Power, NIPSCO and Rhode Island Energy.
- **Send code** on the settings page for utilities that send sign-in codes, and an authenticator secret key for Con Edison and Orange and Rockland.
- Days are counted in each utility's own time zone.
- `opower-check` checks a login outside Homebridge, and asks for a code when the utility sends one.
- Issue forms to report a working utility, a problem, or a utility to add.
