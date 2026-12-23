<p align="center">
  <img src="https://github.com/homebridge/branding/raw/latest/logos/homebridge-wordmark-logo-vertical.png" width="150" alt="Homebridge">
</p>

<div align="center">

# Homebridge Opower

Your utility's electric usage in Apple Home.

[![npm version](https://img.shields.io/npm/v/homebridge-opower)](https://www.npmjs.com/package/homebridge-opower)
[![npm downloads](https://img.shields.io/npm/dt/homebridge-opower)](https://www.npmjs.com/package/homebridge-opower)
[![Build](https://github.com/tech4life2015/homebridge-opower/actions/workflows/build.yml/badge.svg)](https://github.com/tech4life2015/homebridge-opower/actions/workflows/build.yml)

</div>

Many utilities use Opower to run their usage pages. Homebridge Opower signs in to your utility account, downloads your usage from Opower, and publishes it to Apple Home.

**Supported:** Evergy.

**Untested:** Burbank Water and Power, Clark Public Utilities, Glendale Water and Power, NIPSCO and Rhode Island Energy. Each stays untested until someone reports that it works.

> [!TIP]
> **Use one of these, or a utility that isn't listed?** Please [check your utility](docs/utilities.md#check-a-utility) and tell us whether it works. Reports that it works are as useful as problem reports. You can also [ask for a new utility](https://github.com/tech4life2015/homebridge-opower/issues/new?template=add-utility.yml).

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

## Install

1. In the Homebridge UI, open **Plugins** and search for `homebridge-opower`.
2. Install it, choose your utility on the settings page, and enter the username and password you use on its website.
3. Save and restart Homebridge. The first download takes up to a minute or so. After that, the settings page says **Connected**, or tells you why the sign-in did not work.

Or from a terminal:

```sh
npm install -g homebridge-opower
```

To try the newest code before it is released, open the terminal in the Homebridge UI and run this. It needs Git, and builds the plugin on your server:

```sh
npm install git+https://github.com/tech4life2015/homebridge-opower.git
```

### Moving from homebridge-evergy

Install this plugin, choose **Evergy**, and enter the same login. Then remove homebridge-evergy and its meter from Apple Home, and add this plugin's meter as below. Apple Home treats it as a new meter, so its Energy view starts again from that day. Your history stays in this plugin's settings, which download it again from Opower.

### Add the meter to Apple Home

1. Open the plugin's settings and check that they say **Matter is on**. If not, select **Turn on Matter**, save, and restart Homebridge. Unless your main bridge already uses Matter, a new install gives the plugin its own bridge with only Matter on.
2. In the Homebridge UI, open the plugin's menu, choose **Child Bridge Config**, and find the **Matter** code.
3. In Apple Home, choose **Add Accessory** and scan it.

The Energy view shows the meter as **All Home**, in watts. That is your average over the newest hour your utility has published, usually from yesterday, even though Apple Home presents it as current. To leave it blank, turn off **Show average power on the meter**.

## Settings

| Setting | Key | Default | |
| --- | --- | --- | --- |
| Utility | `utility` | | Required. One of the ids in [Utilities](docs/utilities.md), such as `evergy` |
| Username | `username` | | Required |
| Password | `password` | | Required |
| Check for new usage every (hours) | `refreshHours` | `6` | 1 to 24 |
| Days of past usage to download | `historyDays` | `90` | 7 to 1095 |
| Show average power on the meter | `matterEstimatedPower` | `true` | Average watts of the newest published hour, usually from yesterday |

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

- Accounts that ask for a code at every sign-in are not supported, so utilities that require multifactor authentication, such as ComEd and PG&E, are not on the list yet. If Evergy offers to set it up during sign-in, the plugin answers "No".
- Apple Home cannot load past usage from a plugin. Its Energy view starts from the day you add the meter; older usage is in the plugin's settings.
- Usage reaches Apple Home when your utility publishes it, so Apple Home may place it on the day it arrived.
- For homes with solar, the meter counts energy taken from the grid. Hours with net export count as zero there, and as negative numbers in the history and CSV.
- Utilities have no public API for this. A change to a utility's website can break its sign-in until the plugin is updated.

## Privacy

Your username and password stay in your Homebridge `config.json` and go only to your utility's sign-in service. Usage goes from Opower to your Homebridge server. The plugin sends nothing anywhere else.

## Help

- [Troubleshooting](docs/troubleshooting.md)
- [Utilities](docs/utilities.md)
- [How it works](docs/how-it-works.md)
- [Check a utility and report how it went](docs/utilities.md#check-a-utility)
- [Report a problem](https://github.com/tech4life2015/homebridge-opower/issues/new/choose)

## Support this plugin

The plugin is free. If it is useful to you, you can [buy me a coffee](https://buymeacoffee.com/foroic) to support updates.

## Credits

The utility sign-ins and Opower formats come from [tronikos/opower](https://github.com/tronikos/opower), which also powers Home Assistant's Opower integration.

Unofficial. Not affiliated with or endorsed by Oracle or any utility. [Apache 2.0 license](LICENSE).
