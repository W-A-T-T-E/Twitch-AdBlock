# Twitch AdBlock for Firefox and uBlock Origin

Block pre-roll and mid-roll ads on Twitch live streams with [uBlock Origin](https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/). This script looks for an ad-free Twitch stream at your selected quality. If every source shows ads, playback waits until live video returns.

[Setup](#how-to-block-twitch-ads-in-firefox) · [Troubleshooting](#troubleshooting) · [Privacy](#privacy) · [Contributing](#contributing) · [Credits](#credits) · [MIT license](#license)

## How to block Twitch ads in Firefox

Use **Firefox with the full uBlock Origin extension**. These steps require the advanced settings in uBlock Origin and won't work in uBlock Origin Lite. Disable other Twitch ad blockers before you start.

### 1. Add the script URL

1. Click the **uBlock Origin** icon in Firefox and open the **Dashboard**.
2. Under **Settings**, check **I am an advanced user** and click the gears next to it.
3. Find [`userResourcesLocation`](https://github.com/gorhill/uBlock/wiki/Advanced-settings#userresourceslocation) with **Ctrl+F**. Save its current value so you can undo the change.
4. Replace `unset` or your previous Twitch script URL with the address below. Keep any unrelated URLs separated by spaces. Click **Apply changes**.

```text
https://raw.githubusercontent.com/W-A-T-T-E/Twitch-AdBlock/51177eb501b552a0fae3dc3ad744cce6775123c7/twitch-adblock-ublock-origin.js
```

### 2. Add the Twitch filter

Open **My filters** in the dashboard. Add this line once and click **Apply changes**.

```text
twitch.tv##+js(twitch-videoad)
```

**Restart Firefox** and open a Twitch live stream.

## Troubleshooting

### Why am I still seeing Twitch ads?

Check that the URL is in `userResourcesLocation` and the filter is in **My filters**. Leave the URL out of **Filter lists**.

To check whether the script loaded, open the Firefox Web Console in the Twitch tab with **Ctrl+Shift+K** (**Cmd+Option+K** on Mac), reload the page and look for `[TwitchAdBlockHQ] v1.3.4-handoff.9 active`.

### Why does the video switch to 360p or pause?

The script can temporarily use a lower resolution when that’s the only ad-free option. Preloading backup video uses extra bandwidth. During a channel-wide ad break, all available sources may show ads at once. The player then waits for live video to return.

## Update or remove

- **Update** – The URL is pinned to a specific version. To upgrade, replace it with the latest URL from this README.
- **Remove** – Restore the original value of `userResourcesLocation` and remove the filter if you added it during setup.

Apply your changes and restart Firefox.

## Privacy

The script requests backup streams directly from Twitch. Regular backup requests can reuse your Twitch session headers. The extra playback token requests at startup omit cookies and account headers.

Custom preferences are stored in your browser's local storage for Twitch. The script keeps recent playback diagnostics in memory and has no external logging service.

## Contributing

[Check existing issues](https://github.com/W-A-T-T-E/Twitch-AdBlock/issues) before opening a new one. Include your Firefox, uBlock Origin and script versions, steps to reproduce, and whether the problem occurred at startup or mid-stream. Describe what you expected and what happened. **Keep cookies, tokens, signed stream URLs and unedited console logs out of public reports.**

For pull requests, describe the change and how you tested it. The [script](./twitch-adblock-ublock-origin.js) runs without a build step. Keep the uBlock Origin header on line 1 and avoid blank lines, which end the resource. To check JavaScript syntax with Node.js on macOS or Linux, run `tail -n +2 twitch-adblock-ublock-origin.js | node --check`.

## Credits

- [Nello (Nello1717)](https://github.com/Nello1717/TwitchAdBlock) created **Twitch AdBlock HQ**. This project builds on v1.3.4 and its approach to selecting backup streams and merging HLS playlists.
- [pixeltris and the TwitchAdSolutions contributors](https://github.com/pixeltris/TwitchAdSolutions) developed the Web Worker injection and React player lookup techniques used here.
- [ryanbr and contributors to the TwitchAdSolutions fork](https://github.com/ryanbr/TwitchAdSolutions) documented ad signals and retry behavior that informed [the upstream implementation](https://github.com/Nello1717/TwitchAdBlock#credits).

This version adds extra backup sources at stream startup, preloads selected 360p segments and helps Firefox recover from short gaps in buffered video.

## License

This project and the upstream projects credited above use the [MIT License](./LICENSE). Keep the copyright notices and permission notice with copies or substantial portions of the software.

- Copyright © 2026 Nello · [Twitch AdBlock HQ license](https://github.com/Nello1717/TwitchAdBlock/blob/main/LICENSE)
- Copyright © 2020–present TwitchAdSolutions Contributors · [Original license](https://github.com/pixeltris/TwitchAdSolutions/blob/master/LICENSE) · [Fork license](https://github.com/ryanbr/TwitchAdSolutions/blob/master/LICENSE)
