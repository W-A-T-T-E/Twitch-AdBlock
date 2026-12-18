# Twitch AdBlock for Firefox and uBlock Origin

**[Yeah, yeah, I know what I’m doing. Just give me the links.](#script-urls)**

Block pre-roll and mid-roll ads on Twitch live streams with [uBlock Origin](https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/). This script looks for an ad-free Twitch stream at your selected quality. If every source shows ads, playback waits until live video returns.

[Setup](#how-to-block-twitch-ads-in-firefox) · [Updates](#updates-and-removal) · [Troubleshooting](#troubleshooting) · [Privacy](#privacy) · [Contributing](#contributing) · [Credits](#credits) · [MIT license](#license)

## How to block Twitch ads in Firefox

Use **Firefox with the full uBlock Origin extension**. These steps require the advanced settings in uBlock Origin and won't work in uBlock Origin Lite. Disable other Twitch ad blockers before you start.

### 1. Open advanced settings

**The yellow-orange boxes in the images show where to click and which values to check or change.**

Choose either way to open the [uBlock Origin dashboard](https://github.com/gorhill/uBlock/wiki/Dashboard).

**From the Firefox toolbar**

Click the **uBlock Origin** shield in the toolbar, then click the **gears** at the bottom right of the popup (**Open the dashboard**). If the gears are hidden, click **More** until they appear.

![Firefox toolbar with the uBlock Origin shield highlighted and the dashboard gears marked in the open popup](./docs/images/dashboard.png)

**Or from `about:addons`**

Type `about:addons` in the Firefox address bar and press **Enter**. Select **Extensions**, then click the **three dots** next to **uBlock Origin**.

![Firefox Add-ons Manager with about:addons, Extensions and the three-dot menu on the uBlock Origin card highlighted](./docs/images/addons.png)

Choose **Preferences** (**Options** on Windows) to open the dashboard.

![uBlock Origin menu in Firefox with Preferences highlighted](./docs/images/preferences.png)

**In the dashboard**

Open **Settings** and scroll down to **Advanced**. Check **I am an advanced user**, then click the **gears** next to that checkbox.

![Settings tab with the advanced user checkbox and gears highlighted](./docs/images/settings.png)

### 2. Choose one script URL

[`userResourcesLocation`](https://github.com/gorhill/uBlock/wiki/Advanced-settings#userresourceslocation) is usually near the end of the advanced settings list. You can also press **Ctrl+F** (**Cmd+F** on Mac) and search for `userResourcesLocation`. Save its current value so you can undo the change.

Replace only `unset` or your previous Twitch URL with **one** of the URLs below. Keep unrelated URLs separated by spaces. Click **Apply changes**.

![Advanced settings with the word unset highlighted beside userResourcesLocation and the Apply changes button above](./docs/images/resource.png)

<a name="script-urls"></a>

**Fixed version (v1.0.0, recommended)**

Use this URL to choose when to update. The `v1.0.0` part names [this release](https://github.com/W-A-T-T-E/Twitch-AdBlock/releases/tag/v1.0.0).

```text
https://raw.githubusercontent.com/W-A-T-T-E/Twitch-AdBlock/v1.0.0/twitch-adblock-ublock-origin.js
```

**Automatic updates**

Use this URL if you want uBlock Origin to pick up future changes from `main`. Those changes can run on Twitch without asking you again.

```text
https://raw.githubusercontent.com/W-A-T-T-E/Twitch-AdBlock/main/twitch-adblock-ublock-origin.js
```

### 3. Add the Twitch filter

Open **My filters** in the dashboard. Make sure **Enable my custom filters** is checked. Add this line once and click **Apply changes**.

```text
twitch.tv##+js(twitch-videoad)
```

![My filters with the Twitch filter on its own line and Apply changes highlighted](./docs/images/filters.png)

**First, reload your Twitch tab** or open a live stream in a new tab. If uBlock Origin is still downloading the script, give it a moment and reload the tab again.

**If reloading doesn’t work, quit Firefox completely.** Close all Firefox windows, including any private windows. On macOS, use **Firefox → Quit Firefox** (**Cmd+Q**). Once Firefox has fully closed, reopen it once and visit Twitch.

> **After restarting Firefox, the Twitch tab may stay blank with a spinning loading icon.** uBlock Origin can temporarily pause page loads while it prepares its filter lists and scripts. If it needs to download any of them, this can take longer. [Give uBlock Origin time to finish](#why-is-the-tab-blank-right-after-firefox-starts) before trying to reload the tab.

## Troubleshooting

### Why is the tab blank right after Firefox starts?

On startup, uBlock Origin can [pause network requests while it loads filter lists](https://github.com/gorhill/uBlock/wiki/Dashboard:-Filter-lists#suspend-network-activity-until-all-filter-lists-are-loaded). If it also needs to [download the script](https://github.com/gorhill/uBlock/blob/1.77.4/src/js/storage.js#L1192-L1238), a slow download can delay the page before the script runs. Leave Firefox open and reload the tab once uBlock Origin is ready.

### Why am I still seeing Twitch ads?

Check that the URL is in `userResourcesLocation` and the filter is in **My filters**. Leave the URL out of **Filter lists**.

To check the installed version, open the Firefox Web Console in the Twitch tab with **Ctrl+Shift+K** (**Cmd+Option+K** on Mac), reload the page and search for `[TwitchAdBlockHQ]`. The startup message includes the version, for example `v1.0.0 active`.

### Why does the video switch to 360p or pause?

The script can temporarily use a lower resolution when that’s the only ad-free option. Preloading backup video uses extra bandwidth. During a channel-wide ad break, all available sources may show ads at once. The player then waits for live video to return.

## Updates and removal

* **Fixed version:**
  * To upgrade, replace your Twitch URL with the latest [fixed version URL](#2-choose-one-script-url). An older URL with a long string of letters and numbers points to a specific Git commit. It still works for that older version.
* **Automatic updates:**
  * Switch to the `main` URL once and leave automatic filter list updates enabled. When uBlock Origin [updates its filter lists](https://github.com/gorhill/uBlock/blob/1.77.4/src/js/storage.js#L1662-L1672), it [reloads custom resources](https://github.com/gorhill/uBlock/blob/1.77.4/src/js/storage.js#L1192-L1238). This can take time. Reload open Twitch tabs after a refresh.
* **Remove:**
  * Restore the original value of `userResourcesLocation` and remove the filter if you added it during setup.

After editing the URL or filter, apply your changes and reload any open Twitch tabs. If the change doesn’t take effect, follow the [restart instructions and startup warning in step 3](#3-add-the-twitch-filter).

## Privacy

**What does the script send to the project maintainers?**

Nothing. The maintainers receive no IP address, viewing history, Twitch token or diagnostics from the script.

**Does the script read my Twitch password?**

No. You sign in directly with Twitch. The script never asks for or reads your password.

**What does the script use when I’m signed in?**

Your browser already sends Twitch a temporary access token so Twitch can recognize your session. The script reads this token from those requests and keeps it in the tab’s memory. It never saves the token in your preferences.

The script sends the token **only to Twitch** when requesting access to a backup stream. It can include your device and session IDs, so Twitch can link the request to your account. The extra stream access checks at startup omit the token and cookies.

**Who sees my IP address and why?**

Servers see the public IP address of your connection so they can send data back. This is a normal part of browsing and streaming.

* [Twitch](https://legal.twitch.com/en/legal/privacy-notice/) and its video servers see that address when you watch a stream, even without this script. Twitch sees which channel you open. The script requests other versions of the same stream and may preload short video segments, which uses extra bandwidth.
* [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) sees that address and the requested script URL when uBlock Origin downloads or refreshes the script.

**What stays in my browser?**

The script saves your preferences in Firefox’s storage for Twitch. The tab keeps track of the current channel and up to 60 recent playback events, such as a change in video quality or a restart. Reloading or closing the tab clears that record.

**Who can see what I post in a GitHub issue?**

Anyone can read this project’s public issues, including comments and screenshots. Remove personal details, cookies and access tokens before posting.

## Contributing

[Check existing issues](https://github.com/W-A-T-T-E/Twitch-AdBlock/issues) before opening a new one. Include your Firefox, uBlock Origin and script versions, steps to reproduce, and whether the problem occurred at startup or mid-stream. Describe what you expected and what happened. **Keep cookies, tokens, signed stream URLs and unedited console logs out of public reports.**

For pull requests, describe the change and how you tested it. The [script](./twitch-adblock-ublock-origin.js) runs without a build step. Keep the uBlock Origin header on line 1 and avoid blank lines, which end the resource. To check JavaScript syntax with Node.js on macOS or Linux, run `tail -n +2 twitch-adblock-ublock-origin.js | node --check`.

## Credits

- [Nello (Nello1717)](https://github.com/Nello1717/TwitchAdBlock) created **Twitch AdBlock HQ**. This project builds on v1.3.4 and its approach to selecting backup streams and merging HLS playlists.
- [pixeltris and the TwitchAdSolutions contributors](https://github.com/pixeltris/TwitchAdSolutions) developed the Web Worker injection and React player lookup techniques used here.
- [ryanbr and contributors to the TwitchAdSolutions fork](https://github.com/ryanbr/TwitchAdSolutions) documented ad signals and retry behavior that informed [the upstream implementation](https://github.com/Nello1717/TwitchAdBlock#credits).

This version adds extra backup sources at stream startup, preloads selected 360p segments and helps Firefox recover from short gaps in buffered video.

The setup images are highlighted examples based on the English interfaces of [Mozilla Firefox](https://www.firefox.com/) and [uBlock Origin 1.77.4](https://github.com/gorhill/uBlock/tree/1.77.4) by Raymond Hill and contributors.

## License

This script and the Twitch projects it builds on use the [MIT License](./LICENSE). Keep the copyright notices and permission notice with copies or substantial portions of the software.

- Copyright © 2026 Nello · [Twitch AdBlock HQ license](https://github.com/Nello1717/TwitchAdBlock/blob/main/LICENSE)
- Copyright © 2020-present TwitchAdSolutions Contributors · [Original license](https://github.com/pixeltris/TwitchAdSolutions/blob/master/LICENSE) · [Fork license](https://github.com/ryanbr/TwitchAdSolutions/blob/master/LICENSE)
