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

**Keep Firefox open** while uBlock Origin downloads the script. Reload your Twitch tab or open a live stream in a new tab. [Check which version is running](#how-do-i-check-which-script-version-is-running). If you see the expected version followed by `active`, you’re done.

**If the script still hasn’t started after a reload, restart Firefox once.** Close all Firefox windows, including any private windows. On macOS, use **Firefox → Quit Firefox** (**Cmd+Q**). Once Firefox has fully closed, reopen it and visit Twitch. This is normally a one-time step during setup, if needed at all.

> **After a restart, the Twitch tab may stay blank with a spinning loading icon.** This is most likely when uBlock Origin needs to download the script or filter lists. [Give uBlock Origin time to finish](#why-is-the-tab-blank-right-after-firefox-starts) instead of restarting Firefox again.

## Troubleshooting

### How do I check which script version is running?

1. Open a live stream on [Twitch](https://www.twitch.tv/) in Firefox. Keep that tab selected.
2. Press the keys in the **Open Web Console** column together. Firefox opens the tab’s [Web Console](https://firefox-source-docs.mozilla.org/devtools-user/web_console/index.html), usually at the bottom or side of the tab. Select **Console** if another panel is open.

   | System | Open Web Console | Reload Twitch |
   | --- | --- | --- |
   | Windows | **Ctrl + Shift + K** | **Ctrl + R** |
   | Linux | **Ctrl + Shift + K** | **Ctrl + R** |
   | macOS | **Command + Option + K** | **Command + R** |

3. Click the **trash can** in the Console toolbar to clear old messages. Make sure **Logs** is enabled. In the example below, the blue text means it’s already on.
4. Click **Filter Output** next to the funnel icon and type `TwitchAdBlockHQ`. Leave the `>>` command line at the bottom empty. You don’t need to run any code.

   ![Firefox Web Console with the trash can, Filter Output box and enabled Logs button highlighted](./docs/images/console-filter.png)

5. Keep the Console open. Click Firefox’s **Reload** button next to the address bar or use the reload shortcut above.

   ![Firefox toolbar with the circular Reload arrow highlighted to the left of the Twitch address](./docs/images/reload.png)

6. Wait for Twitch to load. Look for the version number followed by `active` in the Console output.

   ![Web Console filtered by TwitchAdBlockHQ with v1.0.0 active highlighted in the startup message](./docs/images/console-version.png)

   ```text
   [TwitchAdBlockHQ] v1.0.0 active (fallback: lowres)
   ```

**What does the result mean?**

The `active` message confirms that the script started in this tab. It doesn’t guarantee that an ad-free stream is available.

* **Fixed version**
  * Compare the version with the one in your URL. For example, `/v1.0.0/` should show `v1.0.0 active`.
* **Automatic updates**
  * Open the [current script on `main`](https://raw.githubusercontent.com/W-A-T-T-E/Twitch-AdBlock/main/twitch-adblock-ublock-origin.js) in another tab. Search for `const VERSION` with **Ctrl + F** (**Command + F** on macOS) and compare the number in quotes with the Console message.
* **No line with `active`**
  * Check that **Logs** is enabled and the filter reads `TwitchAdBlockHQ`. If the line is still missing, [check the URL and filter](#why-am-i-still-seeing-twitch-ads), then reload the Twitch tab.
* **Different version**
  * Check the URL you selected in [step 2](#2-choose-one-script-url). If you use `main`, [automatic updates can take time](#updates-and-removal).

### Why is the tab blank right after Firefox starts?

Firefox can open the tab while uBlock Origin is still [waiting for its filter lists to load](https://github.com/gorhill/uBlock/wiki/Dashboard:-Filter-lists#suspend-network-activity-until-all-filter-lists-are-loaded). This can delay the page before the Twitch script even starts. The script can’t prevent that delay. To avoid an unnecessary wait during setup, leave Firefox open and reload just the Twitch tab. You don’t need to change any additional uBlock Origin settings.

**You shouldn’t have to wait for a fresh download every time Firefox starts.** uBlock Origin normally [reuses a cached copy](https://github.com/gorhill/uBlock/blob/1.77.4/src/js/storage.js#L1192-L1238). It may download the script again when you switch to a new version, when [filter lists update](https://github.com/gorhill/uBlock/blob/1.77.4/src/js/storage.js#L1662-L1672) or when the cache is cleared. This can happen even with a fixed URL.

### Why am I still seeing Twitch ads?

Check that the URL is in `userResourcesLocation` and `twitch.tv##+js(twitch-videoad)` is in **My filters** with **Enable my custom filters** checked. Leave the URL out of **Filter lists**. Then [verify the running version](#how-do-i-check-which-script-version-is-running) in the Twitch tab.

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

Before opening a GitHub issue, [verify the running script version](#how-do-i-check-which-script-version-is-running) and [check existing issues](https://github.com/W-A-T-T-E/Twitch-AdBlock/issues). Report the version shown next to `active` or mention that the message was missing. Include your Firefox and uBlock Origin versions, steps to reproduce, and whether the problem occurred at startup or mid-stream. Describe what you expected and what happened. **Keep cookies, tokens, signed stream URLs and unedited console logs out of public reports.**

For pull requests, describe the change and how you tested it. The [script](./twitch-adblock-ublock-origin.js) runs without a build step. Keep the uBlock Origin header on line 1 and avoid blank lines, which end the resource. To check JavaScript syntax with Node.js on macOS or Linux, run `tail -n +2 twitch-adblock-ublock-origin.js | node --check`.

## Credits

- [Nello (Nello1717)](https://github.com/Nello1717/TwitchAdBlock) created **Twitch AdBlock HQ**. This project builds on v1.3.4 and its approach to selecting backup streams and merging HLS playlists.
- [pixeltris and the TwitchAdSolutions contributors](https://github.com/pixeltris/TwitchAdSolutions) developed the Web Worker injection and React player lookup techniques used here.
- [ryanbr and contributors to the TwitchAdSolutions fork](https://github.com/ryanbr/TwitchAdSolutions) documented ad signals and retry behavior that informed [the upstream implementation](https://github.com/Nello1717/TwitchAdBlock#credits).

This version adds extra backup sources at stream startup, preloads selected 360p segments and helps Firefox recover from short gaps in buffered video.

The setup and troubleshooting images are highlighted examples based on the English interfaces of [Mozilla Firefox](https://www.firefox.com/) and [uBlock Origin 1.77.4](https://github.com/gorhill/uBlock/tree/1.77.4) by Raymond Hill and contributors.

## License

This script and the Twitch projects it builds on use the [MIT License](./LICENSE). Keep the copyright notices and permission notice with copies or substantial portions of the software.

- Copyright © 2026 Nello · [Twitch AdBlock HQ license](https://github.com/Nello1717/TwitchAdBlock/blob/main/LICENSE)
- Copyright © 2020-present TwitchAdSolutions Contributors · [Original license](https://github.com/pixeltris/TwitchAdSolutions/blob/master/LICENSE) · [Fork license](https://github.com/ryanbr/TwitchAdSolutions/blob/master/LICENSE)
