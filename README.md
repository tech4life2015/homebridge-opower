<p align="center">
  <img src="branding/icon.png" width="150" alt="Homebridge Opower logo: a house outline with a lightning bolt">
</p>

<div align="center">

# Homebridge Opower

Your utility's electric usage in Apple Home.

[![certified-by-homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-opower.json&style=flat)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)
[![npm version](https://img.shields.io/npm/v/homebridge-opower)](https://www.npmjs.com/package/homebridge-opower)
[![npm downloads](https://img.shields.io/npm/dt/homebridge-opower)](https://www.npmjs.com/package/homebridge-opower)
[![Build](https://github.com/tech4life2015/homebridge-opower/actions/workflows/build.yml/badge.svg)](https://github.com/tech4life2015/homebridge-opower/actions/workflows/build.yml)

</div>

Homebridge Opower signs in to your utility account, downloads your electricity usage from Opower (the service behind many utilities' usage pages), and shows it in the Energy view of Apple Home (the Home app) through Matter. It started as [Homebridge Evergy](https://github.com/tech4life2015/homebridge-evergy) and now covers 30 utilities. The [beta](#try-a-beta) adds about 75 more: electric co-ops on SmartHub, Texas homes through Smart Meter Texas, utilities on MyMeter, and FPL, DTE and Salt River Project.

> [!TIP]
> **Evergy is the only utility reported working so far.** The other 29 stay **untested** until someone with an account reports back. If you use one, please [check it and tell us how it went](docs/utilities.md#check-a-utility), even when everything works.

> [!NOTE]
> **Built with AI.** The code is developed by [Claude Code](https://claude.com/claude-code), and tested and used by humans.

> [!IMPORTANT]
> **This is not a live power meter.** Utilities publish usage in batches, usually about a day late. The plugin shows the newest data your utility has released. For live watts you need a monitor on your electrical panel.

> [!IMPORTANT]
> **Matter must be on.** Apple Home's Energy section only reads usage through Matter, so the normal HomeKit code does not work for this plugin. New installs turn Matter on for you. You then [add the Matter code](#add-the-meter-to-apple-home) in the Home app.

![Usage history in the plugin settings, shown with sample data](docs/images/history.png)

## What you get

| | Where it appears | Needs |
| --- | --- | --- |
| **Electricity meter** | Apple Home's Energy view | iOS 27, Homebridge 2.5 or later, Matter turned on |
| **Usage history** by day and month, with cost | The plugin's settings in Homebridge | Homebridge UI |
| **Every hour as a CSV file** | Your Homebridge server | Nothing else |

## Supported utilities

| Utility | Sign-in code | Status |
| --- | --- | --- |
| Evergy | No | Working |
| AEP Ohio, AEP Texas, Appalachian Power, Indiana Michigan Power, Kentucky Power, Public Service Company of Oklahoma (PSO), Southwestern Electric Power Company (SWEPCO) | No | Untested |
| Burbank Water and Power, Clark Public Utilities, Glendale Water and Power, NIPSCO, Rhode Island Energy | No | Untested |
| Duquesne Light, Puget Sound Energy, Lafayette Utilities System, Southern Maryland Electric Cooperative (SMECO) | No | Untested |
| Seattle City Light, Sacramento Municipal Utility District (SMUD), AES Indiana | No | Untested |
| ComEd, Baltimore Gas and Electric (BGE), PECO, Pepco, Delmarva Power, Atlantic City Electric | Yes, now and then | Untested |
| Pacific Gas and Electric (PG&E), Eversource | On a new device | Untested |
| Con Edison, Orange and Rockland | With two-step sign-in on, from an authenticator key | Untested |

### New in the beta

These come with the [beta](#try-a-beta) and are marked **Beta** in the settings until someone reports them working. In the settings you just search for your utility; the plugin knows which site to use.

| Utility | How you sign in | Status |
| --- | --- | --- |
| 61 electric co-ops and city utilities on SmartHub, such as Pedernales, Cobb EMC and SECO Energy, plus any other SmartHub co-op by its address | The email and password from your co-op's website or the SmartHub app | Beta |
| Oncor, CenterPoint Energy and Texas-New Mexico Power (TNMP), through Smart Meter Texas | A free Smart Meter Texas account, separate from your electricity company's login | Beta |
| Snohomish County PUD, Connexus Energy, Chugach Electric, Garland Power & Light, Kansas City Board of Public Utilities (BPU), Rochester Public Utilities, Independence Power & Light and Wright-Hennepin Electric, on MyMeter | The email and password from your utility's site | Beta |
| Florida Power & Light (FPL) | Your fpl.com login | Beta |
| DTE Energy | A Green Button share link from your DTE account, with no password | Beta |
| Salt River Project (SRP) | Your srpnet.com login and account number | Beta |

<details>
<summary>All 61 SmartHub co-ops and city utilities in the beta</summary>

Appalachian Electric Cooperative, Arkansas Valley Electric Cooperative, Baldwin EMC, Benton PUD, Berkeley Electric Cooperative, Bluebonnet Electric Cooperative, Carroll Electric Cooperative, Cass County Electric Cooperative, Choptank Electric Cooperative, Clay Electric Cooperative, Cobb EMC, CORE Electric Cooperative, CoServ, Cowlitz PUD, Crow Wing Power, Cumberland Electric Membership Corporation, Delaware Electric Cooperative, DEMCO, East Central Energy, EnergyUnited, First Electric Cooperative, Flathead Electric Cooperative, Grayson-Collin Electric Cooperative, Great Lakes Energy, GVEC, Huntsville Utilities, Jackson EMC, Jackson Energy Cooperative, Lake Country Power, LCEC (Lee County Electric Cooperative), Lumbee River EMC, Matanuska Electric Association, Mid-Carolina Electric Cooperative, Middle Tennessee Electric, Minnesota Valley Electric Cooperative, Mountain View Electric Association, New Hampshire Electric Cooperative, NOVEC, Oklahoma Electric Cooperative, Ozarks Electric Cooperative, Peace River Electric Cooperative, Pedernales Electric Cooperative, Poudre Valley REA, Rappahannock Electric Cooperative, Sam Houston Electric Cooperative, Sawnee EMC, SECO Energy, Singing River Electric, SLEMCO, Snapping Shoals EMC, South Kentucky RECC, Southside Electric Cooperative, Tri-County Electric Cooperative (Texas), Trico Electric Cooperative, Trinity Valley Electric Cooperative, United Power, Volunteer Energy Cooperative, Wake Electric, Warren RECC, Washington-St. Tammany Electric Cooperative, Withlacoochee River Electric Cooperative.

For a SmartHub co-op that isn't listed, choose **Another co-op on SmartHub** and enter the address you sign in at.

</details>

[Utilities](docs/utilities.md) has the details, how to check yours, and what isn't supported. Your utility not listed? [Ask for it](https://github.com/tech4life2015/homebridge-opower/issues/new?template=add-utility.yml).

## Install

1. In the Homebridge UI, open **Plugins** and search for `homebridge-opower`.
2. Install it, find your utility on the settings page, and enter the username and password you use on its website.
3. Save and restart Homebridge. The first download takes up to a minute or so. After that, the settings page says **Connected**, or tells you why the sign-in did not work.

Or from a terminal:

```sh
npm install -g homebridge-opower
```

### Try a beta

New features, such as new utilities, can go out as a beta first, with a version like `0.4.0-beta.1`. Betas never install on their own: everyone stays on the stable release unless they choose a beta.

1. In the Homebridge UI, open **Plugins**, open the menu on **Opower Energy**, and choose the option to install a different version.
2. Pick the newest version marked **beta**, install it, and restart Homebridge.

Or from a terminal:

```sh
npm install -g homebridge-opower@beta
```

Each new beta is installed the same way. To go back, pick the newest version without `-beta` in the same list, or run `npm install -g homebridge-opower@latest`. Once a stable version newer than your beta comes out, Homebridge offers it as a normal update. Please [report how a beta went](https://github.com/tech4life2015/homebridge-opower/issues/new/choose), good or bad, and say which beta you used. The [releases page](https://github.com/tech4life2015/homebridge-opower/releases) lists what each beta changes.

To try the newest code before even a beta, open the terminal in the Homebridge UI and run this. It needs Git, and builds the plugin on your server:

```sh
npm install git+https://github.com/tech4life2015/homebridge-opower.git
```

### Moving from homebridge-evergy

homebridge-evergy is replaced by this plugin. To switch:

1. Install this plugin, choose **Evergy**, and enter the same evergy.com username and password. Your other settings (how often to check, days of history, average power on the meter) are the same as in homebridge-evergy, so copy them across if you changed them.
2. Uninstall homebridge-evergy and restart Homebridge.
3. Add this plugin's meter to Apple Home as below, and put it in the rooms and automations that used the old meter. Apple Home treats it as a new meter, so its Energy view starts again from that day.

On its first start with Evergy, the plugin copies the usage history that homebridge-evergy saved on this server, so your daily history and the meter's energy total carry over, and the first update only downloads the last few days. It only reads homebridge-evergy's files in its `homebridge-evergy` folder and never changes them, and it skips any account this plugin already has. The Homebridge log says what it copied. Once you've switched, you can delete the `homebridge-evergy` folder in your Homebridge storage folder.

### Sign-in codes

Some utilities send a code by email or text when a new device signs in. For those, the settings page shows **Send code** under your login:

1. Enter your username and password, then select **Send code**.
2. Choose where the code goes, and select **Send**.
3. Enter the code and select **Confirm**, then save and restart Homebridge.

The plugin then signs in without a code until the utility asks again. If it does, the log and the settings page say so, and you repeat these steps.

Con Edison and Orange and Rockland accounts with two-step sign-in use an authenticator app. Enter the app's **secret key** (the key shown when you set it up, not a 6-digit code), and the plugin makes each code itself.

### Add the meter to Apple Home

1. Open the plugin's settings and check that they say **Matter is on**. If not, select **Turn on Matter**, save, and restart Homebridge. Unless your main bridge already uses Matter, a new install gives the plugin its own bridge with only Matter on.
2. In the Homebridge UI, open the plugin's menu, choose **Child Bridge Config**, and find the **Matter** code.
3. In Apple Home, choose **Add Accessory** and scan it.

The Energy view shows the meter as **All Home**, in watts. That is your average over the newest hour your utility has published, usually from yesterday, even though Apple Home presents it as current. To leave it blank, turn off **Show average power on the meter**.

## Settings

| Setting | Key | Default | |
| --- | --- | --- | --- |
| Utility | `utility` | | Required. One of the ids in [Utilities](docs/utilities.md), such as `evergy` |
| Username | `username` | | Required, except for DTE |
| Password | `password` | | Required, except for DTE |
| Authenticator secret key | `totpSecret` | | Con Edison, Orange and Rockland and SmartHub co-ops only, with two-step sign-in |
| SmartHub address | `host` | | Beta. Only for **Another co-op on SmartHub**, such as `yourcoop.smarthub.coop` |
| Usage data link | `link` | | Beta. DTE only: the Green Button link from your DTE account |
| Account number | `accountNumber` | | Beta. Salt River Project only |
| Check for new usage every (hours) | `refreshHours` | `6` | 1 to 24 |
| Days of past usage to download | `historyDays` | `90` | 7 to 1095 |
| Show average power on the meter | `matterEstimatedPower` | `true` | Average watts of the newest published hour, usually from yesterday. Left blank when that hour is more than 3 days old, or while updates wait for a restart after a refused sign-in |

```json
{
  "platforms": [
    {
      "platform": "Opower",
      "name": "Opower",
      "utility": "evergy",
      "username": "you@example.com",
      "password": "your password"
    }
  ]
}
```

## Limits

- Utilities that send sign-in codes need you to enter one now and then from the settings page. The plugin cannot read your email or texts.
- After a refused sign-in, updates wait until you correct the login or enter a code and restart Homebridge. With the same login, a restart waits a day before trying again, so a wrong password is not repeated until the utility locks the account.
- City of Austin Utilities is not supported, because its Opower portal gives only bill totals, not usage.
- Apple Home cannot load past usage from a plugin. Its Energy view starts from the day you add the meter; older usage is in the plugin's settings.
- Usage reaches Apple Home when your utility publishes it, so Apple Home may place it on the day it arrived.
- For homes with solar, the meter counts energy taken from the grid. Hours with net export count as zero there, and as negative numbers in the history and CSV.
- When the utility or your internet is down, the meter stays in Apple Home, in its room and automations, with its last reading. If a sign-in stops listing one of your accounts, its meter stays for a week, in case the account comes back, and is then removed.
- Utilities have no public API for this. A change to a utility's website can break its sign-in until the plugin is updated.

## Privacy

Your username and password stay in your Homebridge `config.json` and go only to your utility's sign-in service. What a utility returns after a sign-in code, so the next sign-in can skip it, is kept in the plugin's folder, readable only by Homebridge. Before the password is sent, the plugin checks that the address belongs to your utility or its sign-in service, and error messages leave out account numbers and session details. Usage goes from Opower, or your utility's own site, to your Homebridge server. The plugin sends nothing anywhere else. In the beta, the settings page can prepare a report of how a sign-in went; it removes your login, account and meter numbers and address first, shows you the whole report, and only opens it on GitHub for you to submit yourself. A DTE usage data link is stored like a password and only ever opened at DTE's own address.

## Help

- [Changelog](CHANGELOG.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Utilities](docs/utilities.md)
- [How it works](docs/how-it-works.md)
- [Check a utility and report how it went](docs/utilities.md#check-a-utility). In the beta, the settings page offers these reports itself.
- [Report a problem](https://github.com/tech4life2015/homebridge-opower/issues/new/choose)

## Support this plugin

The plugin is free. If it is useful to you, you can [buy me a coffee](https://buymeacoffee.com/foroic) to support updates.

## Credits

The utility sign-ins and Opower formats come from [tronikos/opower](https://github.com/tronikos/opower), which also powers Home Assistant's Opower integration. The beta's other platforms follow open-source Home Assistant projects for [SmartHub](https://github.com/gagata/ha-smarthub-energy-sensor), [Smart Meter Texas](https://github.com/grahamwetzler/smart-meter-texas), [MyMeter](https://github.com/schubydoo/ha-snopud), [FPL](https://github.com/dotKrad/hass-fpl), [DTE](https://github.com/anthonysecco/dte-stats) and [SRP](https://github.com/lamoreauxlab/srpenergy-api-client-python); see [NOTICE](NOTICE).

Unofficial. Not affiliated with or endorsed by Oracle, NISC, VertexOne, Smart Meter Texas or any utility. [Apache 2.0 license](LICENSE).
