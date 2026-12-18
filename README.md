# Twitch AdBlock for Firefox and uBlock Origin

Block pre-roll and mid-roll ads on Twitch live streams with [uBlock Origin](https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/). This script looks for an ad-free Twitch stream at your selected quality. If every source shows ads, playback waits until live video returns.

## How to block Twitch ads in Firefox

Disable other Twitch ad blockers first. You'll need one script URL and one filter.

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

## Credits

- [Nello (Nello1717)](https://github.com/Nello1717/TwitchAdBlock) created **Twitch AdBlock HQ**. This project builds on v1.3.4 and its approach to selecting backup streams and merging HLS playlists.
- [pixeltris and the TwitchAdSolutions contributors](https://github.com/pixeltris/TwitchAdSolutions) developed the Web Worker injection and React player lookup techniques used here.
- [ryanbr and contributors to the TwitchAdSolutions fork](https://github.com/ryanbr/TwitchAdSolutions) documented ad signals and retry behavior that informed [the upstream implementation](https://github.com/Nello1717/TwitchAdBlock#credits).

This version adds extra backup sources at stream startup, preloads selected 360p segments and helps Firefox recover from short gaps in buffered video.

[Source code](./twitch-adblock-ublock-origin.js) · [MIT license](./LICENSE)
