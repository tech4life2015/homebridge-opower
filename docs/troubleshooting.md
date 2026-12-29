# Troubleshooting

## Check your login

After you save your username and password and restart Homebridge, the settings page says **Connected** and when it last checked. If the sign-in did not work, the page and the Homebridge log say what your utility answered. To change your login, select **Update sign-in**.

To check a login without saving it, run this on the Homebridge server with your own details:

```sh
OPOWER_UTILITY=evergy OPOWER_USERNAME='you@example.com' OPOWER_PASSWORD='your password' npx -p homebridge-opower opower-check
```

Run `npx -p homebridge-opower opower-check --list` for the other utility ids. Your shell may keep the command, and so the password, in its history.

## The sign-in was rejected

Sign in on your utility's website with the same details. After a failed sign-in the plugin stops trying, so that it cannot lock your account. Correct the settings and restart Homebridge.

## Evergy asks about multifactor authentication

Evergy sometimes offers to set up multifactor authentication after the password. The plugin always answers "No", because it cannot enter the codes that Evergy would then ask for. This changes nothing on an account that already has it turned on, and you can still turn it on yourself at evergy.com.

The plugin cannot sign in to an account that has multifactor authentication turned on.

## The newest day is missing

Utilities usually publish about a day late. The plugin skips a day until all its hours are in, so compare with your utility's usage page before reporting a problem.

## "wants a sign-in code"

Your utility asked for a code by email or text. Open the plugin settings, select **Send code**, enter the code, then save and restart Homebridge. Until then the plugin pauses, so that it doesn't keep asking for codes.

For Con Edison and Orange and Rockland, add your authenticator app's secret key instead. If the key is refused, check that it is the key from setup and not a 6-digit code.

## Nothing in Apple Home's Energy view

- Check that your iPhone and home hub run iOS 27 or later.
- Check that the plugin's settings page says **Matter is on**. If not, select **Turn on Matter**, save, and restart Homebridge.
- Check that you added the bridge's **Matter** code. The HomeKit code cannot carry energy readings.
- The first reading sets the starting point. Usage shows only once your utility publishes more.
- Check that **Show average power on the meter** is on. The watts are an average for the newest published hour, not a live reading, so they change only when your utility publishes more. They are left blank when the newest published hour is more than 3 days old, or after a refused sign-in until Homebridge restarts.

## Start over

Stop Homebridge, delete the `homebridge-opower` folder in your Homebridge storage folder, and start it again. This deletes saved history. Most utilities keep about three years in Opower, so the plugin can download it again.

With Evergy chosen, if a `homebridge-evergy` folder is still there, the plugin copies its history again on the next start. Delete that folder too if you want to start with nothing.

## Report a problem

For a utility that does not sign in or shows wrong numbers, see [Check a utility](utilities.md#check-a-utility). For anything else, open an issue with the plugin's log lines and your Homebridge and Node.js versions. The log shows only the last four digits of your account number. Never post your password or the whole `config.json`.
