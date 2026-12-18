twitch-videoad.js text/javascript
//
// Based on Nello1717/TwitchAdBlock v1.3.4 (https://github.com/Nello1717/TwitchAdBlock).
// MIT License
//
// Copyright (c) 2026 Nello
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
// During ads, prefer a matching Twitch stream, then a lower resolution.
// If every source has ads, wait for live segments. Merge them by Twitch's
// channel-wide sequence number to avoid duplicates when switching sources.
//
// Worker injection and React player lookup are adapted from TwitchAdSolutions
// (https://github.com/pixeltris/TwitchAdSolutions, MIT License, Copyright (c) 2020-present TwitchAdSolutions Contributors).
//
// Maintenance guide
// Keep the uBlock Origin resource header on line 1. A blank line ends the resource,
// so use comment lines as separators. For a JS syntax check, skip the first line.
// 1. Page startup is at the bottom. hookFetch observes Twitch token requests and
//    hookWorker places workerMain and createPlaylistLib inside the player worker.
// 2. In workerMain, start at scope.fetch. handleMaster discovers the stream's
//    qualities. handleMedia processes the playlist for the quality the player reads.
// 3. processMediaPlaylist chooses the source. pickBackup compares Twitch sessions.
//    appendToTimeline and renderTimeline turn their segments into one HLS playlist.
// 4. reportStatus sends changes back to onStatus on the page. That is where to
//    follow the wait screen, resuming playback and restoring the viewer's quality.
//    For a frozen picture after the switch, see watchHandoffGap and checkPlaybackRecovery.
(function (root) {
    'use strict';
    if (/(^|\.)twitch\.tv$/.test(document.location.hostname) === false) { return; }
    const VERSION = '1.3.4-handoff.9';
    const MESSAGE_TAG = '__twitchAdBlockHQ';
    const SETTINGS_STORAGE_KEY = 'twitchAdBlockHQ.settings';
    const DEFAULT_SETTINGS = {
        // What to play while the player's session shows an ad and no ad-free stream at your quality exists yet:
        //   'lowres' - keep playing: show the best lower quality ad-free stream (usually 360p) for that short gap and
        //              switch back to your quality as soon as any session offers it ad-free
        //   'hold'   - never lower the quality; the player waits until an ad-free stream at your quality is available
        fallbackMode: 'lowres',
        // 'lowres' only: never show a fallback stream below this height in pixels (0 = no limit).
        minFallbackHeight: 0,
        // 'hold' only: pause the player while waiting, instead of showing a loading spinner. Off by default: restarting
        // Twitch's player after the pause can leave the video stuttering while audio plays (seen in Opera GX).
        pauseDuringHold: false,
        // 'hold' only: after a long wait, continue at the live edge (like Twitch after an ad) rather than where
        // playback stopped. Continuing where it stopped keeps every second of the stream but adds delay.
        resumeAtLiveEdge: true,
        // Keep backup sessions open between ads and check on them now and then, so any ad of their own is already over
        // when the next ad break starts. Makes a full quality backup available right away instead of after a gap.
        keepBackupsWarm: true,
        // Access token player types used for full quality backup sessions ('type' or 'type/platform'). All are
        // opened in parallel; the order only breaks ties.
        backupPlayerTypes: ['site', 'popout', 'mobile_web', 'embed'],
        // Player types used for the low quality fallback. These can also receive ads.
        fallbackPlayerTypes: ['autoplay/android'],
        // Try public Twitch playlists for the first break at stream start.
        prerollBackups: true,
        // Player type requested for the player's own session instead of 'site' (null = leave unchanged).
        forcePlayerType: 'popout',
        // Hide, mute and pause Twitch's separate video ads (beside the player and in chat) and stream display ads.
        // These are delivered outside the stream, so playlist handling can't remove them.
        hideDisplayAds: true,
        // Show a notice on the player while an ad is being blocked, and a clear "Ad break" screen while waiting.
        showBanner: true,
        // Claim the channel points bonus ("Claim Bonus" next to the points balance) as soon as it appears. Logged in only.
        autoClaimBonus: false,
        debug: false,
        // Advanced: override values from TUNING below, e.g. { sessionWaitMs: 2000 }.
        tuning: {},
    };
    const TUNING = {
        sessionWaitMs: 3000, // How long a playlist request waits for backup sessions that are still opening
        prerollWindowMs: 15000, // Include ads that begin just after initial playback, even when tagged MIDROLL
        prerollHeadStartMs: 600, // Open remaining sessions if the first group still has no playable source
        mediaFetchTimeoutMs: 2500, // Timeout for backup media playlist requests
        pageFetchTimeoutMs: 5000, // Timeout for access token requests made through the page
        sessionRetryMs: 5000, // Delay before a failed backup session is opened again (doubles on repeated failures)
        sessionRetryMaxMs: 60000, // Longest delay between retries of a failing player type
        sessionLingerMs: 30000, // Keep backup sessions this long after an ad, in case ad markers come back
        sessionMaxAdMs: 90000, // Replace a backup session that has shown ads for this long (except during channel-wide breaks)
        channelBreakWindowMs: 30000, // Ads starting this close together on every session count as one channel-wide break
        sessionMaxAgeMs: 600000, // Replace backup sessions around this age, between ads (access tokens expire after ~20 min)
        warmStartDelayMs: 15000, // Open warm backup sessions this long after a stream starts, so they don't slow down its start
        warmPollMs: 10000, // How often warm backup sessions are checked between ads
        streamIdleMs: 60000, // Forget streams whose playlists have not been requested for this long
        maxTimelineSegments: 15, // Segments kept in rewritten playlists
        segmentsAfterGap: 3, // Segments added when playback resumes after skipped content (keeps latency low)
        skipToLiveAfterHoldMs: 6000, // After holding this long, resume at the live edge instead of where playback paused
        holdRefreshMs: 2000, // Playlist refresh interval while the player is paused for an ad
        holdStaleMs: 15000, // Allow normal playback recovery if the worker stops seeing new ad segments
        maxHoldMs: 300000, // Stop refreshing on the player's behalf after this long
        sessionReportMs: 5000, // How often the worker sends the page its backup session table for diagnostics()
        holdPauseDelayMs: 1500, // Pause the player this long after a hold starts, before its quality selection reacts
    };
    // Public web client values, used until the page's own requests reveal the current ones.
    const DEFAULT_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
    const DEFAULT_TOKEN_HASH = 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9';
    // -----------------------------------------------------------------------------------------------------------------
    // HLS playlist helpers. Pure functions: injected into the player's Web Worker and covered by the unit tests.
    // -----------------------------------------------------------------------------------------------------------------
    function createPlaylistLib() {
        function parseAttributes(text) {
            const attributes = {};
            const pattern = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
            let match;
            while ((match = pattern.exec(text)) !== null) {
                const value = match[2];
                attributes[match[1]] = value.startsWith('"') ? value.slice(1, -1) : value;
            }
            return attributes;
        }
        function codecFamily(codecs) {
            const value = String(codecs || '').toLowerCase();
            if (/(^|,)\s*(hev1|hvc1)/.test(value)) return 'hevc';
            if (/(^|,)\s*av01/.test(value)) return 'av1';
            if (/(^|,)\s*avc[13]/.test(value)) return 'avc';
            if (/mp4a/.test(value)) return 'audio';
            return value.split('.')[0] || 'unknown';
        }
        function nextUriIndex(lines, start) {
            for (let i = start; i < lines.length; i++) {
                const line = lines[i].trim();
                if (!line) continue;
                if (!line.startsWith('#')) return i;
                if (line.startsWith('#EXTINF') || line.startsWith('#EXT-X-STREAM-INF')) return -1;
            }
            return -1;
        }
        function describeVariant(attributes, url) {
            const size = String(attributes.RESOLUTION || '').split('x');
            const width = parseInt(size[0], 10) || 0;
            const height = parseInt(size[1], 10) || 0;
            const fps = attributes['FRAME-RATE'] ? Math.round(parseFloat(attributes['FRAME-RATE'])) : 0;
            const codec = codecFamily(attributes.CODECS);
            const group = attributes.VIDEO || '';
            return {
                url,
                width,
                height,
                fps,
                codec,
                codecs: attributes.CODECS || '',
                bandwidth: parseInt(attributes.BANDWIDTH, 10) || 0,
                group,
                key: height ? `${width}x${height}@${fps}/${codec}` : `audio/${group || codec}`,
                label: height ? `${height}p${fps >= 48 ? fps : ''}` : 'audio only',
            };
        }
        function parseMaster(text) {
            const lines = String(text).replace(/\r/g, '').split('\n');
            const variants = [];
            for (let i = 0; i < lines.length; i++) {
                if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
                const uriIndex = nextUriIndex(lines, i + 1);
                if (uriIndex < 0) continue;
                variants.push(describeVariant(parseAttributes(lines[i].slice(18)), lines[uriIndex].trim()));
            }
            return variants;
        }
        function qualityScore(variant) {
            return variant.height * 1000 + variant.fps;
        }
        // Finds the variant of another session to use for `target`: the identical rendition if it exists, otherwise
        // the best rendition that doesn't exceed the target and uses the same codec (the player can't switch codecs).
        function matchVariant(variants, target) {
            const exact = variants.find((v) => v.key === target.key && (!target.bandwidth || v.bandwidth >= target.bandwidth * 0.9));
            if (exact) {
                return { variant: exact, exact: true };
            }
            let best = null;
            for (const variant of variants) {
                if (!variant.height || !target.height || variant.codec !== target.codec) continue;
                if (qualityScore(variant) > qualityScore(target)) continue;
                if (!best || qualityScore(variant) > qualityScore(best) || (qualityScore(variant) === qualityScore(best) && variant.bandwidth > best.bandwidth)) {
                    best = variant;
                }
            }
            return best ? { variant: best, exact: false } : null;
        }
        // URL fragments of ad and placeholder segments, as observed in the field by TwitchAdSolutions.
        // Real segment URLs use a base64url token, so these slash-delimited fragments can't occur in them by chance.
        const AD_SEGMENT_URL_PATTERNS = ['/adsquared/', '/_404/', '/processing'];
        // twitch-stitched-ad, twitch-stitched-* variants, twitch-ad-quartile, twitch-maf-ad, ...
        function isAdDateRangeClass(className) {
            return /(^|-)ad(-|$)/.test(className) || className.includes('stitched');
        }
        // Each ad of a break is announced with its own DATERANGE, which also says how many ads the break ("pod")
        // holds and which one this is. All times in seconds, on Twitch's clock.
        function parseAdPod(attributes) {
            const startsAt = Date.parse(attributes['START-DATE'] || '') / 1000;
            if (!Number.isFinite(startsAt)) return null;
            const duration = Number(attributes.DURATION) || 0;
            const length = Number(attributes['X-TV-TWITCH-AD-POD-LENGTH']) || 1;
            const position = Number(attributes['X-TV-TWITCH-AD-POD-POSITION']) || 0;
            const filled = Number(attributes['X-TV-TWITCH-AD-POD-FILLED-DURATION']) || 0;
            return { startsAt, duration, length, position, filled };
        }
        // The time of the playlist's newest segment, in seconds: Twitch's clock as of this response. The
        // X-SERVER-TIME of the timestamp DATERANGE is the time the playlist was created and never moves, so it
        // would make an ad break look as long as the session is old.
        function liveEdgeTime(playlist) {
            const last = playlist.segments[playlist.segments.length - 1];
            if (!last || !Number.isFinite(last.pdtMs)) return null;
            return last.pdtMs / 1000 + (last.duration || 0);
        }
        // How much of the ad break is left, in seconds, or null when the playlist doesn't say. The ads still to come
        // in this break ("pod") are assumed to be as long as the ones Twitch already filled it with.
        function adBreakRemainingSeconds(playlist) {
            const pod = playlist.adBreak;
            const now = liveEdgeTime(playlist);
            if (!pod || !now) return null;
            const perAd = pod.length > 0 && pod.filled > 0 ? pod.filled / pod.length : pod.duration;
            const left = Math.max(0, pod.length - pod.position - 1);
            const endsAt = pod.startsAt + (pod.duration || perAd) + left * perAd;
            const remaining = endsAt - now;
            if (!Number.isFinite(remaining) || remaining < 0 || remaining > 1800) return null;
            return Math.round(remaining);
        }
        function parseMedia(text, knownSequenceByUri) {
            const lines = String(text).replace(/\r/g, '').split('\n');
            const playlist = {
                mediaSequence: 0,
                liveSequence: null,
                targetDuration: 0,
                segments: [],
                prefetch: [],
                dateRanges: [],
                hasAdMarkers: false,
                adBreak: null,
                endList: false,
            };
            let pdt = null;
            let discontinuity = false;
            let inCue = false; // Between SCTE-35 #EXT-X-CUE-OUT and #EXT-X-CUE-IN
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i].trim();
                if (!line) continue;
                if (line.startsWith('#EXTINF:')) {
                    const uriIndex = nextUriIndex(lines, i + 1);
                    if (uriIndex < 0) continue;
                    const comma = line.indexOf(',');
                    const durationText = comma < 0 ? line.slice(8) : line.slice(8, comma);
                    const title = comma < 0 ? '' : line.slice(comma + 1);
                    const uri = lines[uriIndex].trim();
                    const forcedAd = inCue || /^Amazon\|/i.test(title) || AD_SEGMENT_URL_PATTERNS.some((pattern) => uri.includes(pattern));
                    playlist.segments.push({
                        seq: playlist.mediaSequence + playlist.segments.length,
                        duration: parseFloat(durationText) || 0,
                        durationText,
                        title,
                        live: title.startsWith('live') && !forcedAd,
                        forcedAd,
                        uri,
                        pdt,
                        pdtMs: pdt ? Date.parse(pdt) : NaN,
                        discontinuity,
                        gseq: null,
                    });
                    pdt = null;
                    discontinuity = false;
                    i = uriIndex;
                } else if (line.startsWith('#EXT-X-CUE-OUT')) {
                    inCue = true;
                    playlist.hasAdMarkers = true;
                } else if (line.startsWith('#EXT-X-CUE-IN')) {
                    inCue = false;
                } else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
                    pdt = line.slice(25);
                } else if (line === '#EXT-X-DISCONTINUITY') {
                    discontinuity = true;
                } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
                    playlist.mediaSequence = parseInt(line.slice(22), 10) || 0;
                } else if (line.startsWith('#EXT-X-TWITCH-LIVE-SEQUENCE:')) {
                    const value = parseInt(line.slice(28), 10);
                    playlist.liveSequence = Number.isFinite(value) ? value : null;
                } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
                    playlist.targetDuration = parseInt(line.slice(22), 10) || 0;
                } else if (line.startsWith('#EXT-X-DATERANGE:')) {
                    const attributes = parseAttributes(line.slice(17));
                    const className = attributes.CLASS || '';
                    if (isAdDateRangeClass(className) || line.includes('X-TV-TWITCH-AD') || line.includes('SCTE35-OUT')) {
                        playlist.hasAdMarkers = true;
                    }
                    if (className === 'twitch-stitched-ad') {
                        const pod = parseAdPod(attributes);
                        if (pod && (!playlist.adBreak || pod.startsAt > playlist.adBreak.startsAt)) playlist.adBreak = pod;
                    }
                    playlist.dateRanges.push({ line, className });
                } else if (line.startsWith('#EXT-X-TWITCH-PREFETCH:')) {
                    playlist.prefetch.push(line.slice(23));
                } else if (line === '#EXT-X-ENDLIST') {
                    playlist.endList = true;
                }
            }
            if (!playlist.hasAdMarkers && !playlist.segments.some((s) => s.title.startsWith('live'))) {
                // Unknown segment titles and no ad markers: don't mistake the stream for an ad.
                playlist.segments.forEach((s) => { s.live = !s.forcedAd; });
            }
            assignGlobalSequence(playlist, knownSequenceByUri);
            return playlist;
        }
        // Numbers live segments with the channel-wide sequence. Sessions that showed an ad restart MEDIA-SEQUENCE at 0,
        // but #EXT-X-TWITCH-LIVE-SEQUENCE always holds the channel-wide number of the first live segment.
        function assignGlobalSequence(playlist, knownSequenceByUri) {
            let previous = null;
            let gap = false;
            for (const segment of playlist.segments) {
                if (!segment.live) {
                    gap = true;
                    continue;
                }
                const known = knownSequenceByUri ? knownSequenceByUri.get(segment.uri) : undefined;
                if (known !== undefined) {
                    segment.gseq = known;
                } else if (!previous) {
                    segment.gseq = playlist.liveSequence !== null ? playlist.liveSequence : segment.seq;
                } else if (!gap && !segment.discontinuity) {
                    segment.gseq = previous.gseq + 1;
                } else {
                    // Live segments on both sides of an ad: the ad occupies real time, so count the skipped segments.
                    const stepMs = (previous.duration || playlist.targetDuration || 2) * 1000;
                    const elapsedMs = segment.pdtMs - previous.pdtMs;
                    segment.gseq = previous.gseq + (Number.isFinite(elapsedMs) ? Math.max(1, Math.round(elapsedMs / stepMs)) : 1);
                }
                if (previous && segment.gseq <= previous.gseq) {
                    segment.gseq = previous.gseq + 1;
                }
                previous = segment;
                gap = false;
            }
        }
        function rememberSequence(knownSequenceByUri, playlist) {
            const current = new Set();
            for (const segment of playlist.segments) {
                if (segment.live && segment.gseq !== null) {
                    knownSequenceByUri.set(segment.uri, segment.gseq);
                    current.add(segment.uri);
                }
            }
            for (const uri of knownSequenceByUri.keys()) {
                if (knownSequenceByUri.size <= 64) break;
                if (!current.has(uri)) knownSequenceByUri.delete(uri);
            }
        }
        function hasAdSegments(playlist) {
            return playlist.segments.some((s) => !s.live);
        }
        // Markers may linger after live video returns. Only fall back to markers if
        // the playlist has no segments. The newest segment decides otherwise.
        function isShowingAd(playlist) {
            const last = playlist.segments[playlist.segments.length - 1];
            return last ? !last.live : playlist.hasAdMarkers;
        }
        function newestLiveSegment(playlist) {
            for (let i = playlist.segments.length - 1; i >= 0; i--) {
                if (playlist.segments[i].live) return playlist.segments[i];
            }
            return null;
        }
        // One timeline per variant playlist the player requests. `virtual` becomes true once the playlist is rewritten.
        // seq is local to a source, gseq identifies the same live moment across
        // sources, and vseq is what the player sees after gaps have been closed.
        // Deduplicate by gseq before mapping to vseq in appendToTimeline.
        function createTimeline() {
            return { segments: [], lastGseq: -1, pdtOffsets: {}, virtual: false, skipToLive: false, heldRefreshes: 0 };
        }
        // Sequence numbers shown to the player, shared by every variant of a stream so quality switches stay aligned.
        // They equal the channel-wide sequence until content is skipped (e.g. while holding during an ad); the gap is
        // then closed so the player sees contiguous numbers.
        function createSequenceState() {
            return { offset: 0, offsetSince: -1, lastGseq: -1, lastVseq: -1 };
        }
        // Adds live segments newer than the timeline's newest segment. Returns what changed.
        // After a gap only the newest `maxAfterGap` segments are added, so playback resumes close to live.
        function appendToTimeline(timeline, segments, variantKey, sourceId, sequence, maxAfterGap) {
            const result = { appended: 0, resumedAfterGap: false, switchedSource: false, changedRendition: false };
            let fresh = segments.filter((s) => s.live && s.gseq !== null && s.gseq > timeline.lastGseq
                && !(timeline.virtual && s.gseq < sequence.offsetSince)); // Older ones would reuse numbers from before a gap
            const newest = timeline.segments[timeline.segments.length - 1];
            if (maxAfterGap && newest && fresh.length > maxAfterGap && (fresh[0].gseq !== newest.gseq + 1 || timeline.skipToLive)) {
                fresh = fresh.slice(-maxAfterGap);
            }
            if (fresh.length) {
                timeline.skipToLive = false;
            }
            for (const segment of fresh) {
                if (timeline.virtual && sequence.lastGseq >= 0 && segment.gseq > sequence.lastGseq + 1) {
                    sequence.offset = sequence.lastVseq + 1 - segment.gseq;
                    sequence.offsetSince = segment.gseq;
                }
                const vseq = segment.gseq + sequence.offset;
                if (segment.gseq > sequence.lastGseq) {
                    sequence.lastGseq = segment.gseq;
                    sequence.lastVseq = vseq;
                }
                const previous = timeline.segments[timeline.segments.length - 1];
                const contiguous = !!previous && segment.gseq === previous.gseq + 1;
                const sameSource = !!previous && previous.sourceId === sourceId;
                const discontinuity = !!previous && (!contiguous || previous.variantKey !== variantKey || (sameSource && segment.discontinuity));
                if (previous && !contiguous) {
                    result.resumedAfterGap = true;
                }
                if (previous && !sameSource) {
                    result.switchedSource = true;
                }
                if (previous && previous.variantKey !== variantKey) {
                    result.changedRendition = true;
                }
                // Sessions label the same segment with slightly different times; keep the timeline's clock continuous.
                let pdtMs = segment.pdtMs;
                if (Number.isFinite(pdtMs)) {
                    if (previous && contiguous && !sameSource && Number.isFinite(previous.pdtMs)) {
                        timeline.pdtOffsets[sourceId] = previous.pdtMs + previous.duration * 1000 - segment.pdtMs;
                    } else if (!contiguous) {
                        timeline.pdtOffsets[sourceId] = 0;
                    }
                    pdtMs += timeline.pdtOffsets[sourceId] || 0;
                }
                if (previous && vseq !== previous.vseq + 1) {
                    // The player got the missing numbers from another variant. A playlist can't have holes, so start over.
                    timeline.segments.length = 0;
                }
                timeline.segments.push({
                    gseq: segment.gseq,
                    vseq,
                    duration: segment.duration,
                    durationText: segment.durationText,
                    uri: segment.uri,
                    pdtMs,
                    discontinuity,
                    discontinuityNumber: previous ? previous.discontinuityNumber + (discontinuity ? 1 : 0) : 0,
                    variantKey,
                    sourceId,
                });
                timeline.lastGseq = segment.gseq;
                result.appended++;
            }
            return result;
        }
        function trimTimeline(timeline, maxSegments) {
            if (timeline.segments.length > maxSegments) {
                timeline.segments.splice(0, timeline.segments.length - maxSegments);
            }
        }
        function renderTimeline(timeline, options) {
            const opts = options || {};
            const segments = timeline.segments;
            const first = segments[0];
            let targetDuration = opts.targetDuration || 0;
            for (const segment of segments) {
                targetDuration = Math.max(targetDuration, Math.ceil(segment.duration));
            }
            const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${targetDuration || 6}`];
            lines.push(`#EXT-X-MEDIA-SEQUENCE:${first ? first.vseq : Math.max(0, opts.nextSequence || 0)}`);
            if (first) {
                lines.push(`#EXT-X-TWITCH-LIVE-SEQUENCE:${first.vseq}`);
                const discontinuitySequence = first.discontinuityNumber - (first.discontinuity ? 1 : 0);
                if (discontinuitySequence > 0) {
                    lines.push(`#EXT-X-DISCONTINUITY-SEQUENCE:${discontinuitySequence}`);
                }
            }
            for (const line of opts.headerLines || []) {
                lines.push(line);
            }
            for (const segment of segments) {
                if (segment.discontinuity) lines.push('#EXT-X-DISCONTINUITY');
                if (Number.isFinite(segment.pdtMs)) lines.push(`#EXT-X-PROGRAM-DATE-TIME:${new Date(segment.pdtMs).toISOString()}`);
                lines.push(`#EXTINF:${segment.durationText},live`);
                lines.push(segment.uri);
            }
            for (const uri of opts.prefetch || []) {
                lines.push(`#EXT-X-TWITCH-PREFETCH:${uri}`);
            }
            if (opts.endList) lines.push('#EXT-X-ENDLIST');
            return lines.join('\n') + '\n';
        }
        return {
            parseAttributes,
            codecFamily,
            parseMaster,
            parseMedia,
            adBreakRemainingSeconds,
            liveEdgeTime,
            matchVariant,
            qualityScore,
            rememberSequence,
            hasAdSegments,
            isShowingAd,
            newestLiveSegment,
            createTimeline,
            createSequenceState,
            appendToTimeline,
            trimTimeline,
            renderTimeline,
        };
    }
    // -----------------------------------------------------------------------------------------------------------------
    // Runs inside the player's Web Worker (before Twitch's own worker code). `scope` is the worker global scope.
    // -----------------------------------------------------------------------------------------------------------------
    function workerMain(init, scope, createLib) {
        const Lib = createLib();
        const realFetch = scope.fetch.bind(scope);
        const tag = init.messageTag;
        let settings = init.settings;
        let tuning = Object.assign({}, init.tuning, settings.tuning);
        const gql = Object.assign({}, init.gql);
        const streams = new Map();
        const mainPlaylists = new Map(); // player's media playlist URL -> { stream, variant, timeline, memo }
        const pendingPageFetches = new Map();
        const standbySegments = new Map();
        const standbyMaxAgeMs = 8000;
        const standbyMaxBytes = 2 * 1024 * 1024;
        let simulation = { until: 0, includeBackups: false };
        let nextId = 1;
        const now = () => Date.now();
        const log = (...args) => {
            if (settings.debug) console.log('[TwitchAdBlockHQ]', ...args);
        };
        const post = (message) => scope.postMessage(Object.assign({ [tag]: true }, message));
        scope.addEventListener('message', (event) => {
            const data = event.data;
            if (!data || data[tag] !== true) return;
            event.stopImmediatePropagation();
            if (data.type === 'gql') {
                Object.assign(gql, data.value);
            } else if (data.type === 'settings') {
                settings = data.value;
                tuning = Object.assign({}, init.tuning, settings.tuning);
            } else if (data.type === 'simulate-ad') {
                simulation = { until: now() + data.seconds * 1000, includeBackups: !!data.includeBackups };
                log('simulating ad for', data.seconds, 's', data.includeBackups ? '(including backups)' : '');
            } else if (data.type === 'page-fetch-result') {
                const resolve = pendingPageFetches.get(data.id);
                if (resolve) {
                    pendingPageFetches.delete(data.id);
                    resolve(data.value);
                }
            }
        });
        // Intercept player requests here. Internal session reads use realFetch so
        // a backup master cannot register itself as another player stream.
        scope.fetch = function (input, options) {
            let url = null;
            try {
                url = (typeof input === 'string' ? input : (input && input.url) || String(input)).trim();
            } catch (err) {
                url = null;
            }
            if (url) {
                if (isUsherUrl(url)) {
                    return handleMaster(url, input, options);
                }
                const cached = standbySegments.get(url);
                if (settings.fallbackMode === 'lowres' && settings.keepBackupsWarm && cached &&
                    now() - cached.at < standbyMaxAgeMs && canServeStandby(input, options)) {
                    return cached.ready.then(() => cached.blob && canServeStandby(input, options)
                        ? new Response(cached.blob, { headers: cached.headers })
                        : realFetch(input, options));
                }
                const entry = mainPlaylists.get(url);
                if (entry) {
                    return handleMedia(entry, input, options);
                }
            }
            return realFetch(input, options);
        };
        Object.defineProperty(scope.fetch, 'toString', { value: () => 'function fetch() { [native code] }', configurable: true });
        function canServeStandby(input, options) {
            const request = typeof input === 'object' && input?.url ? input : {};
            const headers = new Headers(options?.headers ?? request.headers);
            const method = options?.method ?? request.method ?? 'GET';
            const mode = options?.mode ?? request.mode;
            const credentials = options?.credentials ?? request.credentials;
            const cache = options?.cache ?? request.cache;
            const signal = options?.signal ?? request.signal;
            return method.toUpperCase() === 'GET' && !signal?.aborted && !options?.integrity && !request.integrity &&
                (!mode || mode === 'cors') && credentials !== 'include' && (!cache || cache === 'default') &&
                headers.keys().next().done;
        }
        async function loadStandbySegment(url, cached) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 2500);
            try {
                const response = await realFetch(url, { credentials: 'omit', signal: controller.signal });
                if (response.status !== 200 || !response.body) return;
                const reader = response.body.getReader();
                const chunks = [];
                let size = 0;
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > standbyMaxBytes) {
                        await reader.cancel();
                        return;
                    }
                    chunks.push(value);
                }
                if (size && standbySegments.get(url) === cached) {
                    const headers = new Headers(response.headers);
                    headers.delete('content-encoding');
                    headers.set('content-length', String(size));
                    cached.blob = new Blob(chunks);
                    cached.headers = headers;
                }
            } catch (err) {
                log('360p standby segment unavailable', err?.name);
            } finally {
                clearTimeout(timeout);
                if (!cached.blob && standbySegments.get(url) === cached) standbySegments.delete(url);
            }
        }
        function cacheStandbySegment(url) {
            if (!url.startsWith('https://')) return;
            const previous = standbySegments.get(url);
            if (previous && now() - previous.at < standbyMaxAgeMs) return;
            standbySegments.delete(url);
            while (standbySegments.size >= 3) {
                standbySegments.delete(standbySegments.keys().next().value);
            }
            const cached = { at: now(), blob: null };
            standbySegments.set(url, cached);
            cached.ready = loadStandbySegment(url, cached);
        }
        // Called during normal playback. Limit preloading to 360p near the main
        // live edge. pickBackup checks continuity again before using the cache,
        // because the main stream can advance while a download is in flight.
        function prepareStandby(entry, mainGseq) {
            if (!settings.keepBackupsWarm || settings.fallbackMode !== 'lowres') return;
            const { stream, variant } = entry;
            if (stream.standbyPending || now() - (stream.standbyPollAt ?? -Infinity) < 600) return;
            const session = [...stream.sessions.values()].find(candidate =>
                candidate.kind === 'fallback' && candidate.state === 'ready');
            if (!session) return;
            const match = Lib.matchVariant(session.variants, variant);
            if (!match || match.variant.height !== 360 || match.variant.height < settings.minFallbackHeight) return;
            stream.standbyPollAt = now();
            stream.standbyPending = true;
            pollSession(stream, session, match).then(result => {
                stream.standby = null;
                if (!result?.newest || result.showingAd || result.playlist.endList) return;
                stream.standby = { session, result, at: now() };
                for (const segment of result.playlist.segments.filter(segment =>
                    segment.live && segment.gseq >= mainGseq && segment.gseq <= mainGseq + 2).slice(0, 3)) {
                    cacheStandbySegment(segment.uri);
                }
            }).catch(err => log('360p standby playlist unavailable', err?.name)).finally(() => {
                stream.standbyPending = false;
            });
        }
        function isUsherUrl(url) {
            return /\/channel\/hls\/[^/?]+\.m3u8/.test(url) && !url.includes('picture-by-picture');
        }
        function playlistResponse(text) {
            return new Response(text, { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } });
        }
        function withTimeout(promise, ms) {
            return new Promise((resolve) => {
                const timer = setTimeout(() => resolve(null), ms);
                promise.then((value) => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(null); });
            });
        }
        function pageFetch(url, options) {
            return new Promise((resolve) => {
                const id = nextId++;
                const timer = setTimeout(() => {
                    pendingPageFetches.delete(id);
                    resolve({ error: 'timeout' });
                }, tuning.pageFetchTimeoutMs);
                pendingPageFetches.set(id, (value) => {
                    clearTimeout(timer);
                    resolve(value);
                });
                post({ type: 'page-fetch', id, url, options });
            });
        }
        async function handleMaster(url, input, options) {
            let requestUrl = url;
            if (settings.forcePlayerType) {
                // parent_domains marks the player as embedded, which attracts extra ads.
                const parsed = new URL(url);
                if (parsed.searchParams.has('parent_domains')) {
                    parsed.searchParams.delete('parent_domains');
                    requestUrl = parsed.href;
                }
            }
            const response = await realFetch(requestUrl === url ? input : requestUrl, options);
            if (response.status !== 200) return response;
            const text = await response.text();
            try {
                registerStream(requestUrl, text);
            } catch (err) {
                console.warn('[TwitchAdBlockHQ] failed to read master playlist', err);
            }
            return playlistResponse(text);
        }
        function registerStream(url, text) {
            const usherUrl = new URL(url);
            const variants = Lib.parseMaster(text);
            if (!variants.length) return;
            const channel = decodeURIComponent(usherUrl.pathname.split('/').pop().replace(/\.m3u8$/, '')).toLowerCase();
            // A reloaded player keeps the backup sessions already running for the channel. New ones would start with
            // prerolls of their own, just when the reloaded player's new session may get one too.
            const previous = [...streams.values()]
                .filter((s) => s.channel === channel && now() - s.lastRequestAt < tuning.streamIdleMs)
                .sort((a, b) => b.lastRequestAt - a.lastRequestAt)[0];
            const stream = {
                id: nextId++, channel, usherUrl, variants, sessions: previous ? previous.sessions : new Map(), failures: previous ? previous.failures : new Map(),
                openedAt: now(), firstBreak: true, preroll: false, startupSessions: new Map(),
                cleanSince: 0, lastVariant: null, warmTimer: null, mainAdSince: 0,
                sequence: Lib.createSequenceState(), lastRequestAt: now(), adActive: false, statusKey: null,
            };
            streams.set(stream.id, stream);
            for (const variant of variants) {
                mainPlaylists.set(variant.url, { stream, variant, timeline: Lib.createTimeline(), memo: new Map(), source: null });
            }
            pruneStreams(stream);
            log(`stream ${channel}: ${variants.map((v) => v.label).join(', ')}`);
        }
        function pruneStreams(keep) {
            for (const stream of streams.values()) {
                if (stream === keep || now() - stream.lastRequestAt < tuning.streamIdleMs) continue;
                streams.delete(stream.id);
                for (const [url, entry] of mainPlaylists) {
                    if (entry.stream === stream) mainPlaylists.delete(url);
                }
            }
        }
        // Bound both the response and its body. A hanging background read must not
        // lock a session in "opening" or prevent the next hold refresh.
        async function readBackgroundPlaylist(url, timeoutMs) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await realFetch(url, { signal: controller.signal });
                if (response.status !== 200) throw new Error(`playlist HTTP ${response.status}`);
                return await response.text();
            } finally {
                clearTimeout(timer);
            }
        }
        async function handleMedia(entry, input, options) {
            entry.stream.activeEntry = entry;
            entry.requestId = (entry.requestId || 0) + 1;
            entry.lastPlayerRequestAt = entry.stream.lastRequestAt = now();
            const response = await realFetch(input, options);
            if (response.status !== 200) return response;
            const text = await response.text();
            try {
                return playlistResponse(await processMediaPlaylist(entry, text));
            } catch (err) {
                console.warn('[TwitchAdBlockHQ] failed to process media playlist', err);
                return playlistResponse(text);
            }
        }
        // A waiting player can stop requesting playlists, especially with pauseDuringHold.
        // Poll only while those requests are missing. Recheck current() after async
        // work so a late reply cannot put a recovered player back on hold.
        function keepRefreshingWhileHolding(entry) {
            if (entry.holdTimer) return;
            const startedAt = now();
            entry.holdTimer = setInterval(async () => {
                if (!entry.holding || entry.stream.activeEntry !== entry || mainPlaylists.get(entry.variant.url) !== entry || now() - startedAt > tuning.maxHoldMs) {
                    clearInterval(entry.holdTimer);
                    entry.holdTimer = null;
                    return;
                }
                if (entry.refreshing || now() - entry.lastPlayerRequestAt < tuning.holdRefreshMs) return;
                entry.refreshing = true;
                try {
                    const requestId = entry.requestId;
                    const current = () => entry.holding && entry.stream.activeEntry === entry &&
                        mainPlaylists.get(entry.variant.url) === entry && entry.requestId === requestId;
                    const text = await readBackgroundPlaylist(entry.variant.url, tuning.mediaFetchTimeoutMs);
                    if (current() && text.startsWith('#EXTM3U')) await processMediaPlaylist(entry, text, current);
                } catch (err) {
                    log('refresh while holding failed', err);
                } finally {
                    entry.refreshing = false;
                }
            }, tuning.holdRefreshMs);
            if (entry.holdTimer && typeof entry.holdTimer.unref === 'function') entry.holdTimer.unref();
        }
        // Both player requests and background refreshes enter here. A clean,
        // globally numbered playlist can pass through until we start rewriting.
        // After that, keep the same virtual timeline even when the main feed returns.
        // A null source means hold. Keep polling without appending ad segments.
        async function processMediaPlaylist(entry, text, current) {
            const { stream, variant, timeline } = entry;
            stream.lastVariant = variant;
            keepSessionsWarm(stream);
            const simulating = simulation.until > now();
            const main = Lib.parseMedia(text, entry.memo);
            Lib.rememberSequence(entry.memo, main);
            const mainShowingAd = simulating || Lib.isShowingAd(main);
            if (!mainShowingAd) {
                if (Lib.newestLiveSegment(main)) {
                    if (stream.mainAdSince) stream.firstBreak = false;
                    stream.mainAdSince = 0;
                    stream.preroll = false;
                    stream.startupSessions.clear();
                }
            } else if (!stream.mainAdSince) {
                stream.mainAdSince = now();
                stream.preroll = settings.prerollBackups && !simulating && stream.firstBreak &&
                    (stream.sequence.lastGseq < 0 || now() - stream.openedAt < tuning.prerollWindowMs);
            }
            const mainClean = !simulating && !main.hasAdMarkers && !Lib.hasAdSegments(main);
            const mainEdge = Lib.newestLiveSegment(main);
            if (!mainShowingAd && mainEdge && !main.endList) prepareStandby(entry, mainEdge.gseq);
            if (!mainClean) stream.cleanSince = 0;
            // Sessions that showed an ad number their segments from 0; those always need rewriting.
            const numberedGlobally = main.segments.length > 0 && main.segments[0].gseq === main.segments[0].seq;
            if (!timeline.virtual && mainClean && numberedGlobally && stream.sequence.offset === 0) {
                // Nothing to do: return Twitch's playlist untouched, but track it so a later switch is seamless.
                Lib.appendToTimeline(timeline, main.segments, variant.key, 'main', stream.sequence);
                Lib.trimTimeline(timeline, tuning.maxTimelineSegments);
                releaseIdleSessions(stream);
                reportStatus(stream, { adActive: false });
                return text;
            }
            timeline.virtual = true;
            let source = null;
            const unavailable = {};
            if (mainShowingAd) {
                source = await pickBackup(entry, unavailable);
            } else {
                // The ad is over. Leave a full quality backup only once the player's session is completely clean,
                // otherwise switch back right away.
                const onFullQualityBackup = entry.source && entry.source.id !== 'main' &&
                    !entry.source.id.startsWith('startup:') && entry.source.exact;
                if (onFullQualityBackup && !mainClean) {
                    source = await pickBackup(entry);
                    if (source && !source.exact) source = null;
                }
                if (!source) {
                    // Also covers breaks where Twitch only announces the ad (markers) while every segment stays live:
                    // the main session is played at full quality and the markers are left out of the playlist.
                    source = { id: 'main', label: 'main', variant, exact: true, playlist: main };
                }
            }
            if (current && !current()) return;
            entry.holding = !source;
            if (source) {
                timeline.heldSince = 0;
            } else {
                keepRefreshingWhileHolding(entry);
                if (!timeline.heldSince) {
                    timeline.heldSince = now();
                } else if (settings.resumeAtLiveEdge !== false && now() - timeline.heldSince > tuning.skipToLiveAfterHoldMs) {
                    timeline.skipToLive = true; // Like Twitch after an ad: continue at the live edge instead of replaying the pause
                }
            }
            const change = source ? Lib.appendToTimeline(timeline, source.playlist.segments, source.variant.key, source.id, stream.sequence, tuning.segmentsAfterGap) : { appended: 0 };
            Lib.trimTimeline(timeline, tuning.maxTimelineSegments);
            if (source) {
                if (!entry.source || entry.source.id !== source.id) {
                    log(`${stream.channel} ${variant.label}: using ${source.label} (${source.variant.label})`);
                }
                entry.source = source;
            }
            if (mainClean && (!entry.source || entry.source.id === 'main')) {
                releaseIdleSessions(stream);
            }
            // Low latency prefetch hints are only passed on from an ad-free source whose live edge we're at.
            const sourceNewest = source && Lib.newestLiveSegment(source.playlist);
            const sourceClean = source && (source.id === 'main' ? mainClean : !source.playlist.hasAdMarkers && !Lib.hasAdSegments(source.playlist));
            const prefetch = sourceClean && sourceNewest && sourceNewest.gseq === timeline.lastGseq ? source.playlist.prefetch : [];
            const usingBackup = !!source && source.id !== 'main';
            const mode = !source ? 'hold' : usingBackup ? (source.exact ? 'backup' : 'lowres') : 'main';
            const channelBreak = mainShowingAd && inChannelBreak(stream);
            postSessionReport();
            reportStatus(stream, {
                adActive: mainShowingAd || usingBackup,
                mode,
                quality: variant.label,
                sourceQuality: source ? source.variant.label : null,
                source: source ? source.label : null,
                resumedAfterGap: !!change.resumedAfterGap,
                changedRendition: !!change.changedRendition,
                channelBreak,
                adRemaining: mainShowingAd ? Lib.adBreakRemainingSeconds(main) : null,
            }, !source && main.segments.at(-1), source ? null : unavailable);
            if (settings.debug && timeline.segments.length) {
                const last = timeline.segments[timeline.segments.length - 1];
                log(`${stream.channel} ${variant.label}: ${source ? source.label : 'hold'} +${change.appended}, player sequence ${timeline.segments[0].vseq}-${last.vseq}${change.resumedAfterGap ? ' (after gap)' : ''}`);
            }
            const sourcePlaylist = source ? source.playlist : main;
            return Lib.renderTimeline(timeline, {
                targetDuration: main.targetDuration,
                nextSequence: stream.sequence.lastVseq + 1,
                headerLines: sourcePlaylist.dateRanges.filter((d) => d.className === 'timestamp' || d.className === 'twitch-session').map((d) => d.line),
                prefetch,
                endList: main.endList,
            });
        }
        // Startup profiles cover the first early break only. Their separate keys
        // keep them out of the regular warm pool, even for the same player type.
        function candidates(startup = false) {
            const list = [];
            const add = (entry, kind, order) => {
                const [playerType, platform] = String(entry).split('/');
                if (!playerType) return;
                const resolvedPlatform = platform || (playerType === 'autoplay' ? 'android' : 'web');
                const profile = playerType + '/' + resolvedPlatform;
                list.push({ key: (startup ? 'startup:' : kind + ':') + profile, label: startup ? profile : playerType,
                    playerType, platform: resolvedPlatform, kind, order, startup });
            };
            if (startup) {
                add('site/ps4', 'full', 0);
                add('site/android', 'full', 1);
                if (settings.fallbackMode === 'lowres') add('picture-by-picture/web', 'fallback', 101);
                return list;
            }
            (settings.backupPlayerTypes || []).forEach((entry, i) => add(entry, 'full', i));
            if (settings.fallbackMode === 'lowres') {
                (settings.fallbackPlayerTypes || []).forEach((entry, i) => add(entry, 'fallback', 100 + i));
            }
            return list;
        }
        function ensureSessions(stream, onlyFallback = false, startup = false) {
            const time = now();
            const sessions = startup ? stream.startupSessions : stream.sessions;
            if (inChannelBreak(stream)) {
                // A new session would join the break with a full break of its own: keep these, they end with it.
                for (const session of stream.sessions.values()) {
                    if (session.kind === 'full' && session.adSince) session.channelBreakAdSince = session.adSince;
                }
            }
            for (const candidate of candidates(startup)) {
                if (onlyFallback && candidate.kind !== 'fallback') continue;
                const session = sessions.get(candidate.key);
                const failure = stream.failures.get(candidate.key);
                // A player type that keeps failing (e.g. GQL "server error") is retried less and less often.
                const coolingDown = failure && time - failure.at < Math.min(tuning.sessionRetryMs * 2 ** (failure.count - 1), tuning.sessionRetryMaxMs);
                const maxAdMs = session && session.adSince && session.adSince === session.channelBreakAdSince ? tuning.sessionMaxAdMs * 3 : tuning.sessionMaxAdMs;
                // Warm sessions are renewed gracefully before this; this only replaces sessions close to token expiry.
                const replace = !session
                    || session.state === 'failed'
                    || (session.adSince && time - session.adSince > maxAdMs)
                    || time - session.createdAt > tuning.sessionMaxAgeMs * 1.8;
                if (replace && !coolingDown) {
                    sessions.set(candidate.key, openSession(stream, candidate));
                }
            }
        }
        function markSessionFailed(stream, session, reason) {
            session.state = 'failed';
            session.error = String(reason);
            const failure = stream.failures.get(session.key) || { count: 0, at: 0 };
            failure.count++;
            failure.at = now();
            failure.error = String(reason);
            stream.failures.set(session.key, failure);
            log(`backup ${session.key} failed (${failure.count}x): ${reason}`);
        }
        // Some ad breaks run on the whole channel at once (seen on 24/7 rebroadcast channels): every session shows the same
        // break, and a session opened during it joins with a full break of its own a few seconds later. Replacing backups
        // then only causes brief switches to full quality and backups that stay in ads after the break. Recognised when
        // every full quality backup went into its ad around the time the player's session did.
        function inChannelBreak(stream) {
            if (!stream.mainAdSince) return false;
            const full = [...stream.sessions.values()].filter((session) => session.kind === 'full' && session.state === 'ready');
            return full.length >= 2 && full.every((session) => session.adSince && Math.abs(session.adSince - stream.mainAdSince) <= tuning.channelBreakWindowMs);
        }
        // Backup sessions are kept for a while after an ad: Twitch sometimes shows ad markers again moments later.
        function releaseIdleSessions(stream) {
            if (settings.keepBackupsWarm || !stream.sessions.size) return;
            if (!stream.cleanSince) {
                stream.cleanSince = now();
            } else if (now() - stream.cleanSince >= tuning.sessionLingerMs) {
                stream.sessions.clear();
            }
        }
        // Between ads, keep backup sessions open and look at them now and then: any ad of their own runs out in the
        // meantime, so a full quality backup is ready the moment the player's session shows an ad.
        function keepSessionsWarm(stream) {
            if (!settings.keepBackupsWarm || stream.warmTimer) return;
            // Prepare just the low-resolution session near startup. The HD warmup schedule
            // stays separate; all media playlist reads still use the player's current variant.
            if (settings.fallbackMode === 'lowres') {
                const timer = setTimeout(() => {
                    if (settings.keepBackupsWarm && settings.fallbackMode === 'lowres' &&
                        streams.has(stream.id) && now() - stream.lastRequestAt <= tuning.streamIdleMs) {
                        ensureSessions(stream, true);
                    }
                }, Math.min(1000, tuning.warmStartDelayMs));
                if (typeof timer.unref === 'function') timer.unref();
            }
            const startAt = now() + tuning.warmStartDelayMs;
            stream.warmTimer = setInterval(() => {
                if (!streams.has(stream.id) || !settings.keepBackupsWarm || now() - stream.lastRequestAt > tuning.streamIdleMs) {
                    clearInterval(stream.warmTimer);
                    stream.warmTimer = null;
                    return;
                }
                if (now() < startAt || stream.adActive || stream.warming) return;
                stream.warming = true;
                warmSessions(stream)
                    .catch((err) => log('keeping backup sessions warm failed', err))
                    .then(() => { stream.warming = false; });
            }, tuning.warmPollMs);
            if (typeof stream.warmTimer.unref === 'function') stream.warmTimer.unref();
        }
        async function warmSessions(stream) {
            await pollWarmSessions(stream);
            // After polling, so decisions about sessions in ads use their current state.
            ensureSessions(stream);
        }
        async function pollWarmSessions(stream) {
            const target = stream.lastVariant;
            if (!target) return;
            const polls = [];
            for (const [key, session] of stream.sessions) {
                if (session.successor && session.successor.state === 'failed') session.successor = null;
                // Renew before the access token expires. The old session stays in use until its successor is ad-free.
                if (session.state === 'ready' && !session.successor && now() - session.createdAt > session.renewAfterMs) {
                    session.successor = openSession(stream, session.candidate);
                }
                for (const current of [session, session.successor]) {
                    if (!current || current.state !== 'ready') continue;
                    const match = Lib.matchVariant(current.variants, target);
                    if (match) polls.push(pollSession(stream, current, match).then((result) => ({ key, current, result })));
                }
            }
            for (const { key, current, result } of await Promise.all(polls)) {
                const session = stream.sessions.get(key);
                if (session && session.successor === current && result && !result.showingAd && result.newest) {
                    stream.sessions.set(key, current);
                    log(`backup ${key} renewed`);
                }
            }
        }
        function openSession(stream, candidate) {
            const session = Object.assign({
                state: 'opening', createdAt: now(), variants: [], memos: new Map(), polls: new Map(), adSince: null, candidate,
                renewAfterMs: tuning.sessionMaxAgeMs * (0.8 + Math.random() * 0.4),
            }, candidate);
            session.ready = (async () => {
                const token = await requestAccessToken(stream.channel, candidate);
                const usherUrl = new URL(stream.usherUrl.href);
                if (candidate.startup) {
                    // A public playback request needs no account or page session parameters.
                    usherUrl.search = new URLSearchParams({ player_type: candidate.playerType,
                        allow_source: 'true', allow_audio_only: 'true', playlist_include_framerate: 'true',
                        player_backend: 'mediaplayer', supported_codecs: stream.usherUrl.searchParams.get('supported_codecs') || 'avc1' });
                }
                usherUrl.searchParams.set('sig', token.signature);
                usherUrl.searchParams.set('token', token.value);
                usherUrl.searchParams.set('p', String(Math.floor(Math.random() * 10000000)));
                usherUrl.searchParams.delete('parent_domains');
                if (usherUrl.searchParams.has('play_session_id')) {
                    usherUrl.searchParams.set('play_session_id', randomHex(32));
                }
                const master = await readBackgroundPlaylist(usherUrl.href, tuning.pageFetchTimeoutMs);
                session.variants = Lib.parseMaster(master);
                if (!session.variants.length) throw new Error('no variants');
                session.state = 'ready';
                stream.failures.delete(session.key);
                log(`backup ${session.key} ready: ${session.variants.map((v) => v.label).join(', ')}`);
            })().catch((err) => {
                markSessionFailed(stream, session, err && err.message ? err.message : err);
            });
            return session;
        }
        function randomHex(length) {
            let value = '';
            while (value.length < length) value += Math.floor(Math.random() * 16).toString(16);
            return value;
        }
        // Startup token requests omit cookies and account headers. Regular sessions
        // reuse the page's Twitch context. Keep that context and signed playback
        // URLs out of settings, status messages and diagnostic output.
        async function requestAccessToken(login, { playerType, platform, startup }) {
            const variables = Object.assign({}, startup ? {} : gql.tokenVariables, { isLive: true, login, isVod: false, vodID: '', playerType, platform });
            const body = { operationName: gql.tokenOperationName || 'PlaybackAccessToken', variables };
            if (gql.tokenHash || !gql.tokenQuery) {
                body.extensions = { persistedQuery: { version: 1, sha256Hash: gql.tokenHash || init.defaults.tokenHash } };
            } else {
                body.query = gql.tokenQuery;
            }
            const headers = { 'Client-ID': gql.clientId || init.defaults.clientId };
            if (!startup) {
                if (gql.deviceId) headers['X-Device-Id'] = gql.deviceId;
                if (gql.authorization) headers.Authorization = gql.authorization;
                if (gql.integrity) headers['Client-Integrity'] = gql.integrity;
                if (gql.clientVersion) headers['Client-Version'] = gql.clientVersion;
                if (gql.clientSession) headers['Client-Session-Id'] = gql.clientSession;
            }
            const result = await pageFetch('https://gql.twitch.tv/gql', { method: 'POST', headers,
                credentials: startup ? 'omit' : 'same-origin', body: JSON.stringify(body) });
            if (result.error || result.status !== 200) throw new Error(`token ${result.error || 'HTTP ' + result.status}`);
            const json = JSON.parse(result.body);
            const token = json && json.data && json.data.streamPlaybackAccessToken;
            if (!token || !token.value || !token.signature) {
                throw new Error('playback token missing');
            }
            return token;
        }
        // Poll sessions concurrently. Prefer candidates that can continue from
        // timeline.lastGseq without a gap, then rank by quality within that set.
        // available also admits jumps. unchanged keeps a working source between
        // segment arrivals. If none qualify, return null and let the caller wait.
        async function pickBackup(entry, unavailable = {}) {
            const { stream, variant, timeline } = entry;
            const preferred = entry.source;
            const simulatingBackups = simulation.includeBackups && simulation.until > now();
            const startup = stream.preroll && settings.prerollBackups;
            if (startup) ensureSessions(stream, false, true);
            ensureSessions(stream, startup);
            // A ready session can already supply the next segment while another is still opening.
            const available = [];
            const contiguous = [];
            let unchanged = null;
            const fullAds = new Set();
            let release;
            const early = new Promise((resolve) => { release = resolve; });
            let graceTimer;
            let deadline = Infinity;
            let finished = false;
            function best(results) {
                return results.sort((a, b) => (b.exact - a.exact)
                    || (Lib.qualityScore(b.variant) - Lib.qualityScore(a.variant))
                    || ((b.id === preferred?.id) - (a.id === preferred?.id))
                    || (b.newest.gseq - a.newest.gseq)
                    || (a.order - b.order))[0] || null;
            }
            function joinsTimeline(result) {
                return result.playlist.segments.some(segment => segment.live &&
                    segment.gseq === timeline.lastGseq + 1 && segment.gseq >= stream.sequence.offsetSince);
            }
            async function consider(session) {
                if (session.state === 'opening') await withTimeout(session.ready, tuning.sessionWaitMs);
                const skip = reason => { unavailable[session.key] = reason; };
                if (session.state !== 'ready') return skip(session.state);
                const match = Lib.matchVariant(session.variants, variant);
                if (!match) return skip('no compatible rendition');
                // A slow HD response to the previous refresh may already contain the next
                // segment. Reuse it once, only on the same timeline and during the same break.
                const saved = entry.lateHD?.get(session.key);
                entry.lateHD?.delete(session.key);
                let result;
                if (saved && saved.session === session && saved.breakStart === stream.mainAdSince &&
                    now() - saved.at < 2000 && joinsTimeline(saved.result)) {
                    result = { ...saved.result, playlist: { ...saved.result.playlist, prefetch: [] } };
                } else {
                    const breakStart = stream.mainAdSince;
                    result = await pollSession(stream, session, match);
                    if (finished) {
                        if (breakStart && breakStart === stream.mainAdSince && !simulatingBackups && result?.exact &&
                            !result.showingAd && !result.playlist.endList && result.newest) {
                            entry.lateHD ??= new Map();
                            entry.lateHD.set(session.key, { session, at: now(), breakStart, result });
                        }
                        return;
                    }
                }
                if (!result) return skip('playlist unavailable');
                if (result.playlist.endList) return skip('ended');
                if (result.showingAd || (simulatingBackups && result.kind === 'full')) {
                    if (result.kind === 'full') {
                        fullAds.add(session.playerType);
                        if (fullAds.size >= 2 && contiguous.length) release();
                    }
                    return skip(result.showingAd ? 'ad' : 'simulated ad');
                }
                if (!result.newest || result.newest.gseq < stream.sequence.offsetSince) return skip('no usable segment');
                if (!result.exact && (settings.fallbackMode !== 'lowres' || result.variant.height < settings.minFallbackHeight)) return skip('quality excluded');
                // Repeated reads between segments should not toggle hold. A stale
                // backup must still yield to fresh data, including after a gap.
                if (result.newest.gseq <= timeline.lastGseq) {
                    if (stream.mainAdSince && !entry.holding && preferred?.id === result.id &&
                        result.newest.gseq === timeline.lastGseq) unchanged = result;
                    return skip('no newer segment');
                }
                available.push(result);
                // On an established timeline the next live segment must actually be present.
                if (timeline.lastGseq >= 0 && !joinsTimeline(result)) return;
                if (settings.keepBackupsWarm && settings.fallbackMode === 'lowres' &&
                    result.kind === 'fallback' && result.variant.height === 360) {
                    const next = result.playlist.segments.find(segment =>
                        segment.live && segment.gseq === timeline.lastGseq + 1);
                    // If standby could not download the upcoming segment in advance, overlap its
                    // download with the last part of the HD search and reuse the pending fetch.
                    cacheStandbySegment((next || result.newest).uri);
                }
                contiguous.push(result);
                if (fullAds.size >= 2 || (result.exact && (!preferred?.exact || preferred.id === 'main' || preferred.id === result.id))) {
                    release();
                    return;
                }
                // Give the current HD source a short lead, or allow HD to beat a ready low-res source.
                const grace = result.exact ? 80 : 125;
                if (now() + grace < deadline) {
                    deadline = now() + grace;
                    clearTimeout(graceTimer);
                    graceTimer = setTimeout(release, grace);
                }
            }
            const standby = stream.standby;
            if ((!preferred?.exact || preferred.id === 'main') && settings.keepBackupsWarm &&
                settings.fallbackMode === 'lowres' && standby &&
                now() - standby.at < standbyMaxAgeMs && stream.sessions.get(standby.session.key) === standby.session &&
                standby.session.state === 'ready' && standby.result.variant.height >= settings.minFallbackHeight &&
                Lib.matchVariant(standby.session.variants, variant)?.variant.url === standby.result.variant.url) {
                const next = standby.result.playlist.segments.find(segment => segment.live &&
                    segment.gseq === timeline.lastGseq + 1 && segment.gseq >= stream.sequence.offsetSince);
                const cached = next && standbySegments.get(next.uri);
                if (cached?.blob && now() - cached.at < standbyMaxAgeMs) {
                    // Publish exactly the segment known to be downloaded. Polls below keep looking for HD.
                    contiguous.push({ ...standby.result, exact: standby.result.variant.key === variant.key,
                        newest: next, playlist: { ...standby.result.playlist, segments: [next], prefetch: [] } });
                    release();
                }
            }
            // Share session openings and playlist reads across concurrent quality requests.
            const first = [...stream.sessions.values()];
            if (startup) first.push(...stream.startupSessions.values());
            const polls = first.map(consider);
            try {
                if (startup) {
                    await Promise.race([early, withTimeout(Promise.allSettled(polls), tuning.prerollHeadStartMs)]);
                    if (!available.length && !contiguous.length && !unchanged && stream.preroll) {
                        ensureSessions(stream);
                        for (const session of stream.sessions.values()) {
                            if (!first.includes(session)) polls.push(consider(session));
                        }
                    }
                }
                await Promise.race([early, Promise.allSettled(polls)]);
                return best(contiguous.length ? contiguous : available) || unchanged;
            } finally {
                finished = true;
                clearTimeout(graceTimer);
            }
        }
        function pollSession(stream, session, match) {
            // Share only in-flight work. The next refresh after completion still gets a fresh playlist.
            const url = match.variant.url;
            let pending = session.polls.get(url);
            if (!pending) {
                pending = readSessionPlaylist(stream, session, match).finally(() => session.polls.delete(url));
                session.polls.set(url, pending);
            }
            return pending.then(result => result && { ...result, exact: match.exact });
        }
        async function readSessionPlaylist(stream, session, match) {
            const response = await withTimeout(realFetch(match.variant.url), tuning.mediaFetchTimeoutMs);
            if (!response) return null;
            if (response.status !== 200) {
                if (response.status === 403 || response.status === 404) markSessionFailed(stream, session, `playlist HTTP ${response.status}`);
                return null;
            }
            const text = await withTimeout(response.text(), tuning.mediaFetchTimeoutMs);
            if (text === null) return null;
            let memo = session.memos.get(match.variant.url);
            if (!memo) {
                memo = new Map();
                session.memos.set(match.variant.url, memo);
            }
            const playlist = Lib.parseMedia(text, memo);
            Lib.rememberSequence(memo, playlist);
            const showingAd = Lib.isShowingAd(playlist);
            session.adSince = showingAd ? session.adSince || now() : null;
            return {
                id: session.key,
                label: session.label,
                kind: session.kind,
                order: session.order,
                variant: match.variant,
                exact: match.exact,
                playlist,
                showingAd,
                newest: Lib.newestLiveSegment(playlist),
            };
        }
        // The page uses the age of the last status to detect stalled playback.
        // A moving ad edge renews a hold even when the mode stays the same.
        // Repeated reads of a frozen playlist must let the recovery timer expire.
        function reportStatus(stream, status, holdEdge, unavailable) {
            const full = Object.assign({ channel: stream.channel, adActive: false, mode: null, quality: null, sourceQuality: null, source: null, resumedAfterGap: false, changedRendition: false, channelBreak: false, adRemaining: null }, status);
            const disrupted = full.resumedAfterGap || full.changedRendition;
            const key = JSON.stringify(Object.assign({}, full, { resumedAfterGap: false, changedRendition: false, adRemaining: null }));
            // Only a moving playlist confirms that a hold is still intentional.
            // Keep segment identifiers in the worker, never in the diagnostic report.
            const edge = holdEdge ? holdEdge.pdt || holdEdge.uri : null;
            if (key === stream.statusKey && !disrupted && edge === stream.holdEdge) return;
            stream.holdEdge = edge;
            stream.statusKey = key;
            if (full.adActive !== stream.adActive) {
                stream.adActive = full.adActive;
                log(full.adActive ? `${stream.channel}: ad detected (${full.mode})` : `${stream.channel}: ad finished`);
            }
            // Diagnostic changes alone must not extend a stalled hold.
            if (unavailable) full.unavailable = unavailable;
            post({ type: 'status', status: full });
        }
        // Snapshot of the backup sessions for twitchAdBlockHQ.diagnostics(). The page can't see the worker's state, so
        // "why did it wait instead of showing a lower quality?" can only be answered from here.
        function sessionReport() {
            const time = now();
            const seconds = (value) => (value ? Math.round((time - value) / 1000) : 0);
            return [...streams.values()].map((stream) => ({
                channel: stream.channel,
                playing: stream.lastVariant ? stream.lastVariant.label : null,
                codec: stream.lastVariant ? stream.lastVariant.codec : null,
                adActive: !!stream.mainAdSince,
                adForSeconds: seconds(stream.mainAdSince),
                channelBreak: inChannelBreak(stream),
                sessions: [...stream.sessions.values(), ...stream.startupSessions.values()].map((session) => ({
                    key: session.key,
                    state: session.state,
                    ageSeconds: seconds(session.createdAt),
                    adForSeconds: seconds(session.adSince),
                    qualities: session.variants.filter((v) => v.height).map((v) => v.label).join(',') || null,
                    codec: (session.variants.find((v) => v.height) || {}).codec || null,
                    error: session.error || null,
                })),
                failures: [...stream.failures.entries()].map(([key, failure]) => `${key}: ${failure.count}x, last ${seconds(failure.at)}s ago (${failure.error || 'unknown'})`),
            }));
        }
        let lastSessionReportAt = 0;
        function postSessionReport() {
            if (now() - lastSessionReportAt < tuning.sessionReportMs) return;
            lastSessionReportAt = now();
            post({ type: 'sessions', streams: sessionReport() });
        }
        log('worker hooks installed');
    }
    // -----------------------------------------------------------------------------------------------------------------
    // Page side
    // -----------------------------------------------------------------------------------------------------------------
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
        module.exports = { createPlaylistLib, workerMain, DEFAULT_SETTINGS, TUNING };
        return;
    }
    // Twitch pages contain several hidden auxiliary iframes. Only the top page and Twitch's embed player host a stream.
    let nestedFrame = true;
    try {
        nestedFrame = root.top !== root;
    } catch (err) {
        // Treat an inaccessible parent as nested.
    }
    if (nestedFrame && !/^(player|embed)\.twitch\.tv$/.test(root.location.hostname) && !root.location.pathname.startsWith('/embed/')) {
        return;
    }
    if (root[MESSAGE_TAG]) {
        return;
    }
    root[MESSAGE_TAG] = VERSION;
    const realFetch = root.fetch;
    const workers = new Set();
    const gqlContext = {};
    let settings = loadSettings();
    let lastStatus = null;
    let workerReport = null;
    if (typeof root.twitchAdSolutionsVersion !== 'undefined') {
        console.warn('[TwitchAdBlockHQ] Another Twitch ad blocking script (TwitchAdSolutions) is active. Use only one of them.');
    }
    function loadSettings() {
        try {
            const stored = JSON.parse(root.localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
            const migrated = migrateLegacySettings(stored);
            const loaded = sanitizeSettings(Object.assign({}, DEFAULT_SETTINGS, migrated || stored));
            if (migrated) saveSettings(loaded);
            return loaded;
        } catch (err) {
            return Object.assign({}, DEFAULT_SETTINGS);
        }
    }
    // Up to version 1.1.3 every setting was stored, which would keep the defaults of that time forever. Such a full copy
    // has every setting those versions knew; values that were defaults back then are dropped, once.
    function migrateLegacySettings(stored) {
        const legacyKeys = ['fallbackMode', 'minFallbackHeight', 'backupPlayerTypes', 'fallbackPlayerTypes', 'forcePlayerType', 'showBanner', 'debug'];
        const legacyDefaults = { fallbackMode: ['hold'], pauseDuringHold: [true, false], backupPlayerTypes: [['embed', 'site', 'popout']] };
        if (!legacyKeys.every((key) => key in stored)) return null;
        const result = Object.assign({}, stored);
        for (const [key, values] of Object.entries(legacyDefaults)) {
            if (values.some((value) => JSON.stringify(value) === JSON.stringify(result[key]))) delete result[key];
        }
        return result;
    }
    function effectiveTuning() {
        return Object.assign({}, TUNING, settings.tuning);
    }
    function sanitizeSettings(value) {
        const result = Object.assign({}, DEFAULT_SETTINGS);
        if (value.fallbackMode === 'hold' || value.fallbackMode === 'lowres') result.fallbackMode = value.fallbackMode;
        if (Number.isFinite(value.minFallbackHeight) && value.minFallbackHeight >= 0) result.minFallbackHeight = value.minFallbackHeight;
        if (Array.isArray(value.backupPlayerTypes)) result.backupPlayerTypes = value.backupPlayerTypes.map(String).filter(Boolean);
        if (Array.isArray(value.fallbackPlayerTypes)) result.fallbackPlayerTypes = value.fallbackPlayerTypes.map(String).filter(Boolean);
        if (value.forcePlayerType === null || typeof value.forcePlayerType === 'string') result.forcePlayerType = value.forcePlayerType || null;
        for (const key of ['prerollBackups', 'pauseDuringHold', 'resumeAtLiveEdge', 'keepBackupsWarm', 'hideDisplayAds', 'showBanner', 'autoClaimBonus', 'debug']) {
            if (typeof value[key] === 'boolean') result[key] = value[key];
        }
        result.tuning = {};
        for (const [key, number] of Object.entries(value.tuning || {})) {
            if (Object.prototype.hasOwnProperty.call(TUNING, key) && Number.isFinite(number) && number >= 0) result.tuning[key] = number;
        }
        return result;
    }
    // Only settings that differ from the defaults are stored, so improved defaults reach everyone else.
    function saveSettings(value = settings) {
        const changed = {};
        for (const [key, defaultValue] of Object.entries(DEFAULT_SETTINGS)) {
            if (JSON.stringify(value[key]) !== JSON.stringify(defaultValue)) changed[key] = value[key];
        }
        try {
            if (Object.keys(changed).length) {
                root.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(changed));
            } else {
                root.localStorage.removeItem(SETTINGS_STORAGE_KEY);
            }
        } catch (err) {
            console.warn('[TwitchAdBlockHQ] could not save settings', err);
        }
    }
    function broadcast(message) {
        for (const worker of workers) {
            worker.postMessage(Object.assign({ [MESSAGE_TAG]: true }, message));
        }
    }
    function readHeader(headers, name) {
        if (!headers) return null;
        if (typeof Headers !== 'undefined' && headers instanceof Headers) return headers.get(name);
        const wanted = name.toLowerCase();
        for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === wanted) return headers[key];
        }
        return null;
    }
    // Hooks look like the browser's own functions to page code that inspects them.
    function maskAsNative(fn, name) {
        Object.defineProperty(fn, 'toString', { value: () => `function ${name}() { [native code] }`, configurable: true });
        Object.defineProperty(fn, 'name', { value: name, configurable: true });
        return fn;
    }
    // Client-side ads are delivered outside the stream, so playlist handling can't remove them. Counting the requests
    // tells an ad break the script can block apart from one Twitch runs on the page itself.
    const clientAdRequests = { total: 0, byType: {}, lastAt: 0 };
    function noteClientAdRequest(url) {
        if (!String(url).includes('edge.ads.twitch.tv')) return;
        const type = /[?&]bp=(\w+)/.exec(url);
        const key = type ? type[1] : 'unknown';
        clientAdRequests.total++;
        clientAdRequests.lastAt = Date.now();
        clientAdRequests.byType[key] = (clientAdRequests.byType[key] || 0) + 1;
        if (settings.debug && (clientAdRequests.byType[key] === 1 || clientAdRequests.byType[key] % 10 === 0)) {
            console.log(`[TwitchAdBlockHQ] client-side ad request (${key}) #${clientAdRequests.byType[key]}, stream ad blocking active: ${!!(lastStatus && lastStatus.adActive)}`);
        }
    }
    function hookFetch() {
        root.fetch = maskAsNative(function (input, init) {
            try {
                const url = typeof input === 'string' ? input : input && input.url;
                noteClientAdRequest(url);
                if (url && url.startsWith('https://gql.twitch.tv/') && init) {
                    captureGqlContext(init);
                    if (typeof init.body === 'string' && init.body.includes('PlaybackAccessToken')) {
                        const body = rewriteAccessTokenRequest(init.body);
                        if (body !== init.body) {
                            return realFetch.call(this, input, Object.assign({}, init, { body }));
                        }
                    }
                }
            } catch (err) {
                console.warn('[TwitchAdBlockHQ] fetch hook error', err);
            }
            return realFetch.apply(this, arguments);
        }, 'fetch');
        if (settings.debug) {
            const realOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = maskAsNative(function (method, url) {
                noteClientAdRequest(url);
                return realOpen.apply(this, arguments);
            }, 'open');
        }
    }
    function captureGqlContext(init) {
        const update = {
            clientId: readHeader(init.headers, 'Client-ID'),
            deviceId: readHeader(init.headers, 'X-Device-Id') || readHeader(init.headers, 'Device-ID'),
            authorization: readHeader(init.headers, 'Authorization'),
            integrity: readHeader(init.headers, 'Client-Integrity'),
            clientVersion: readHeader(init.headers, 'Client-Version'),
            clientSession: readHeader(init.headers, 'Client-Session-Id'),
        };
        let changed = false;
        for (const [key, value] of Object.entries(update)) {
            if (typeof value === 'string' && value && value !== 'undefined' && gqlContext[key] !== value) {
                gqlContext[key] = value;
                changed = true;
            }
        }
        if (changed) broadcast({ type: 'gql', value: Object.assign({}, gqlContext) });
    }
    function rewriteAccessTokenRequest(bodyText) {
        let body;
        try {
            body = JSON.parse(bodyText);
        } catch (err) {
            return bodyText;
        }
        let changed = false;
        for (const operation of Array.isArray(body) ? body : [body]) {
            if (!operation || !operation.variables || !String(operation.operationName).startsWith('PlaybackAccessToken') || !operation.variables.isLive) continue;
            const hash = operation.extensions && operation.extensions.persistedQuery && operation.extensions.persistedQuery.sha256Hash;
            if ((hash && hash !== gqlContext.tokenHash) || (!hash && operation.query && operation.query !== gqlContext.tokenQuery)) {
                gqlContext.tokenOperationName = operation.operationName;
                gqlContext.tokenHash = hash || null;
                gqlContext.tokenQuery = hash ? null : operation.query;
                gqlContext.tokenVariables = Object.assign({}, operation.variables);
                broadcast({ type: 'gql', value: Object.assign({}, gqlContext) });
            }
            if (settings.forcePlayerType && operation.variables.playerType === 'site') {
                operation.variables.playerType = settings.forcePlayerType;
                changed = true;
            }
        }
        return changed ? JSON.stringify(body) : bodyText;
    }
    function hookWorker() {
        const BaseWorker = root.Worker;
        if (typeof BaseWorker !== 'function') return;
        class TwitchAdBlockWorker extends BaseWorker {
            constructor(scriptURL, options) {
                let source = null;
                if (isTwitchWorkerUrl(scriptURL)) {
                    try {
                        source = loadWorkerSource(scriptURL);
                    } catch (err) {
                        console.warn('[TwitchAdBlockHQ] could not read the player worker', err);
                    }
                }
                if (source === null) {
                    super(scriptURL, options);
                    return;
                }
                if (source.includes(MESSAGE_TAG)) {
                    // Already carries our hooks (e.g. another Worker wrapper passed our blob through): don't hook twice.
                    super(scriptURL, options);
                    attachWorker(this);
                    return;
                }
                const blobUrl = URL.createObjectURL(new Blob([buildWorkerSource(source)], { type: 'text/javascript' }));
                super(blobUrl, options);
                attachWorker(this);
                // Free the blob once the worker is running.
                const revoke = () => URL.revokeObjectURL(blobUrl);
                this.addEventListener('message', revoke, { once: true });
                setTimeout(revoke, 30000);
            }
            terminate() {
                workers.delete(this);
                super.terminate();
            }
        }
        maskAsNative(TwitchAdBlockWorker, 'Worker');
        Object.defineProperty(root, 'Worker', {
            configurable: true,
            get() {
                return TwitchAdBlockWorker;
            },
            set(value) {
                // Another script wrapped Worker after us: keep our hook on top and let theirs run underneath.
                if (typeof value === 'function' && value !== TwitchAdBlockWorker) {
                    Object.setPrototypeOf(TwitchAdBlockWorker, value);
                    Object.setPrototypeOf(TwitchAdBlockWorker.prototype, value.prototype);
                }
            },
        });
    }
    function isTwitchWorkerUrl(scriptURL) {
        try {
            return new URL(String(scriptURL), root.location.href).origin.endsWith('twitch.tv');
        } catch (err) {
            return false;
        }
    }
    function loadWorkerSource(scriptURL) {
        const request = new XMLHttpRequest();
        request.open('GET', String(scriptURL), false);
        request.overrideMimeType('text/javascript');
        request.send();
        if (request.status !== 200 && request.status !== 0) throw new Error(`HTTP ${request.status}`);
        return request.responseText;
    }
    // Both functions below are copied as source text. They lose access to this
    // page's closure. Pass new dependencies through init or define them inside
    // the serialized functions. Later updates travel through tagged messages.
    function buildWorkerSource(twitchSource) {
        const init = { messageTag: MESSAGE_TAG, settings, tuning: TUNING, gql: gqlContext, defaults: { clientId: DEFAULT_CLIENT_ID, tokenHash: DEFAULT_TOKEN_HASH } };
        const prelude = `(function () {\n'use strict';\n(${workerMain.toString()})(${JSON.stringify(init)}, self, ${createPlaylistLib.toString()});\n})();\n`;
        // Keep a leading "use strict" directive of Twitch's worker in first position.
        const directive = /^\s*(['"])use strict\1;?/.exec(twitchSource);
        return directive ? `${directive[0]}\n${prelude}${twitchSource.slice(directive[0].length)}` : prelude + twitchSource;
    }
    function attachWorker(worker) {
        workers.add(worker);
        worker.addEventListener('message', (event) => {
            const data = event.data;
            if (!data || data[MESSAGE_TAG] !== true) return;
            event.stopImmediatePropagation();
            if (data.type === 'page-fetch') {
                handleWorkerPageFetch(worker, data);
            } else if (data.type === 'status') {
                onStatus(data.status);
            } else if (data.type === 'sessions') {
                workerReport = { at: Date.now(), streams: data.streams };
            }
        });
    }
    async function handleWorkerPageFetch(worker, data) {
        let value;
        try {
            if (!String(data.url).startsWith('https://gql.twitch.tv/')) throw new Error('not allowed');
            const response = await realFetch.call(root, data.url, data.options);
            value = { status: response.status, body: await response.text() };
        } catch (err) {
            value = { error: String(err && err.message ? err.message : err) };
        }
        worker.postMessage({ [MESSAGE_TAG]: true, type: 'page-fetch-result', id: data.id, value });
    }
    // Recent decisions and actions, for twitchAdBlockHQ.diagnostics() and the debug console log.
    const events = [];
    function note(type, detail) {
        events.push(Object.assign({ at: new Date().toISOString().slice(11, 23), type }, detail));
        if (events.length > 200) events.splice(0, events.length - 200);
        if (settings.debug) console.log(`[TwitchAdBlockHQ] ${type}`, detail ? JSON.stringify(detail) : '');
    }
    // 'hold' pauses the player: a starving player would lower its automatic quality and stop requesting playlists.
    let hold = null;
    let lastStatusAt = 0;
    // The worker knows which segments it supplied. Only the page can tell if
    // the video is actually moving. Save playback intent on entry to hold and
    // respect a manual pause even if a clean source appears a moment later.
    function onStatus(status) {
        lastStatusAt = Date.now();
        const previous = lastStatus;
        lastStatus = status;
        renderBanner(status);
        if (!previous || previous.mode !== status.mode || previous.source !== status.source) {
            note('status', { mode: status.mode, quality: status.quality, source: status.source, sourceQuality: status.sourceQuality });
        }
        if (status.adActive) {
            armPlaybackRecovery();
        }
        if (status.adActive && status.mode === 'hold') {
            // Keep naming the quality being watched, not the one automatic quality steps down to while starved.
            showWaitOverlay('hold', waitOverlay.reason === 'hold' && waitOverlay.detail ? waitOverlay.detail : status.quality);
            waitOverlay.channelBreak = !!status.channelBreak;
            // Twitch says how long the break runs; show that instead of a stopwatch nobody can judge.
            if (status.adRemaining) waitOverlay.endsAt = Date.now() + status.adRemaining * 1000;
        } else if (waitOverlay.reason === 'hold') {
            showWaitOverlay('resuming', 'The ad is over');
        }
        if (status.mode === 'hold') {
            if (!hold) {
                const video = findVideo();
                // At stream start the player hasn't played anything yet; it should start once the ad is handled.
                const current = { startedAt: lastStatusAt, wasPlaying: !!video && !video.paused, startup: !video || video.readyState < 2, quality: readQuality(findMediaPlayer()), paused: false, timer: null };
                hold = current;
                if (current.wasPlaying && settings.pauseDuringHold) {
                    current.timer = setTimeout(() => {
                        const player = findMediaPlayer();
                        if (hold === current && player && typeof player.pause === 'function') {
                            note('pausing the player until the ad is over', { quality: current.quality });
                            current.paused = true;
                            player.pause();
                        }
                    }, effectiveTuning().holdPauseDelayMs);
                }
            }
        } else if (hold) {
            const ended = hold;
            note('hold ended', { durationMs: lastStatusAt - ended.startedAt, unavailable: previous?.unavailable, resumedVia: status.source });
            clearTimeout(ended.timer);
            hold = null;
            if (recovery.viewerPaused) return;
            const video = findVideo();
            if (ended.wasPlaying && !ended.paused && video && video.paused && !recovery.viewerPaused && reloadPlayer('the player stopped while waiting for the ad', false)) {
                // A player that ran dry and stopped itself tends to stay stuck (OFFLINE screen) or stop again after
                // play(): reloading it on the same, now ad-free session is the quickest way back.
                recovery.reloads++;
                recovery.lastReloadAt = Date.now();
                recovery.lastProgressAt = Date.now();
                restoreQuality(ended.quality);
            } else if (ended.wasPlaying || ended.startup) {
                note('resuming playback', { quality: ended.quality });
                resumePlayer();
                if (ended.paused) {
                    // The player restarts its pipeline: leave it alone apart from a late play() and the quality.
                    restoreQuality(ended.quality);
                    watchResume();
                } else {
                    scheduleStallCheck();
                }
            }
        } else if ((status.resumedAfterGap || status.changedRendition) && previous) {
            scheduleStallCheck();
        }
    }
    function resumePlayer() {
        if (recovery.viewerPaused || (hold && Date.now() - lastStatusAt < effectiveTuning().holdStaleMs)) return;
        const player = findMediaPlayer();
        if (player && typeof player.play === 'function') {
            player.play();
        } else {
            const video = findVideo();
            if (video) video.play().catch(() => {});
        }
    }
    function readQuality(player) {
        try {
            const quality = player && typeof player.getQuality === 'function' ? player.getQuality() : null;
            const auto = player && typeof player.isAutoQualityMode === 'function' ? player.isAutoQualityMode() : true;
            return quality && quality.name ? { name: quality.name, auto } : null;
        } catch (err) {
            return null;
        }
    }
    // Restarting the player can bring it back on automatic quality; put back a quality the viewer picked. Only once the
    // player is playing again: changing quality while it is still starting up leaves it stuck buffering.
    function restoreQuality(saved) {
        if (!saved || saved.auto) return;
        let attempts = 0;
        const timer = setInterval(() => {
            attempts++;
            try {
                const player = findMediaPlayer();
                const video = findVideo();
                const playing = player && typeof player.getState === 'function' ? player.getState() === 'Playing' : !!video && !video.paused && video.readyState >= 3;
                if (!playing || !video || video.currentTime < 1) {
                    if (attempts >= 60) clearInterval(timer);
                    return;
                }
                const qualities = typeof player.getQualities === 'function' ? player.getQualities() || [] : [];
                const match = qualities.find((quality) => quality.name === saved.name);
                if (match) {
                    const current = readQuality(player);
                    if (!current || current.auto || current.name !== saved.name) {
                        player.setQuality(match);
                        note('restored quality', { quality: saved.name, was: current && current.name });
                    }
                    clearInterval(timer);
                }
            } catch (err) {
                note('could not restore quality', { error: String(err) });
                clearInterval(timer);
            }
            if (attempts >= 40) clearInterval(timer);
        }, 500);
    }
    function watchResume() {
        setTimeout(() => {
            const video = findVideo();
            if (video && video.paused) {
                note('player still paused after the ad; starting it again');
                resumePlayer();
            }
        }, 8000);
    }
    // Cheap lookup of the stream's <video>, safe to call every second (unlike findMediaPlayer).
    function findVideo() {
        const videos = [...document.querySelectorAll('.video-player video'), ...document.getElementsByTagName('video')];
        return videos.find((video) => !isAdVideo(video) && video.dataset.twitchAdblockHq !== 'ad') || null;
    }
    // Twitch also plays ads outside the stream: separate <video> ads beside the player and in chat, served from the
    // Amazon ad CDN, plus stream display ads. The stream itself always plays from a MediaSource blob: URL, so the
    // host check can't match it.
    function isAdVideo(video) {
        const src = video.currentSrc || video.getAttribute('src') || '';
        if (!src || src.startsWith('blob:')) return false;
        try {
            return /(^|\.)media-amazon\.com$/.test(new URL(src, root.location.href).hostname);
        } catch (err) {
            return false;
        }
    }
    function hideDisplayAds() {
        if (!settings.hideDisplayAds) return;
        for (const video of document.getElementsByTagName('video')) {
            const marked = video.dataset.twitchAdblockHq === 'ad';
            if (isAdVideo(video)) {
                const src = video.currentSrc || video.getAttribute('src');
                if (!marked || video.dataset.twitchAdblockHqSrc !== src) {
                    if (!marked) video.dataset.twitchAdblockHqMuted = String(video.muted);
                    video.dataset.twitchAdblockHq = 'ad';
                    video.dataset.twitchAdblockHqSrc = src;
                    video.dataset.twitchAdblockHqPauses = '0';
                    note('hiding a separate video ad', { host: new URL(src, root.location.href).hostname, inPlayer: !!video.closest('.video-player') });
                }
                // Re-applied every time: re-renders can drop the style, and a hidden video would still play audio.
                video.style.setProperty('display', 'none', 'important');
                video.muted = true;
                // Pause a few times at most, so a player that keeps restarting the ad isn't fought forever.
                const pauses = Number(video.dataset.twitchAdblockHqPauses) || 0;
                if (!video.paused && pauses < 3) {
                    video.dataset.twitchAdblockHqPauses = String(pauses + 1);
                    video.pause();
                }
            } else if (marked) {
                // Twitch reuses <video> elements: restore one that now plays something else.
                video.style.removeProperty('display');
                video.muted = video.dataset.twitchAdblockHqMuted === 'true';
                for (const key of ['twitchAdblockHq', 'twitchAdblockHqMuted', 'twitchAdblockHqSrc', 'twitchAdblockHqPauses']) delete video.dataset[key];
                note('restored a reused video element');
            }
        }
        for (const element of document.querySelectorAll('[data-test-selector="sda-wrapper"]')) {
            element.style.setProperty('display', 'none', 'important');
        }
    }
    function startDisplayAdGuard() {
        for (const type of ['loadstart', 'play']) {
            document.addEventListener(type, (event) => {
                if (event.target instanceof HTMLVideoElement) hideDisplayAds();
            }, true);
        }
        setInterval(hideDisplayAds, 1000);
    }
    // Channel points: while you watch logged in, Twitch offers a bonus every ~15 minutes as a "Claim Bonus" button next
    // to the points balance under the chat. Click it the way a viewer would.
    const bonus = { clicks: 0, lastClickAt: 0 };
    function startBonusClaimer() {
        setInterval(claimBonus, 5000);
    }
    function claimBonus() {
        if (!settings.autoClaimBonus || Date.now() - bonus.lastClickAt < 10000) return;
        const button = findBonusButton();
        if (!button || button.disabled) return;
        bonus.lastClickAt = Date.now();
        bonus.clicks++;
        note('claiming the channel points bonus', { page: root.location.pathname });
        button.click();
    }
    function findBonusButton() {
        const summary = document.querySelector('[data-test-selector="community-points-summary"], .community-points-summary');
        if (!summary) return null;
        const icon = summary.querySelector('.claimable-bonus__icon');
        if (icon && icon.closest('button')) return icon.closest('button');
        // Twitch's newer chat layout renders the button without that class: recognise it by the component behind it,
        // which holds the available claim. Other buttons here (the points balance) aren't inside that component.
        for (const button of summary.querySelectorAll('button')) {
            const claimer = findClaimComponent(button);
            if (claimer) return claimer.getClaim() ? button : null;
        }
        return null;
    }
    function findClaimComponent(element) {
        const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'));
        let fiber = key ? element[key] : null;
        for (let depth = 0; fiber && depth < 40; depth++, fiber = fiber.return) {
            const node = fiber.stateNode;
            if (node && typeof node.getClaim === 'function' && node.props && typeof node.props.claimCommunityPoints === 'function') return node;
        }
        return null;
    }
    // Twitch can leave the channel's offline artwork over a playing video after
    // a hold. The artwork contains no DOM text, so an OFFLINE text check misses it.
    let suppressedPoster = null;
    function restoreOfflinePoster() {
        if (!suppressedPoster) return;
        const { element, value, priority } = suppressedPoster;
        suppressedPoster = null;
        const style = element.style;
        if (style.getPropertyValue('background-image') !== 'none' || style.getPropertyPriority('background-image') !== 'important') return;
        if (value) style.setProperty('background-image', value, priority);
        else style.removeProperty('background-image');
    }
    function checkOfflinePoster(video, advancing) {
        const channel = root.location.pathname.split('/')[1].toLowerCase();
        if (!video || !lastStatus || channel !== lastStatus.channel || lastStatus.mode === 'hold' ||
            video.ended || !video.isConnected || !video.currentSrc?.startsWith('blob:')) {
            restoreOfflinePoster();
            return;
        }
        const active = suppressedPoster;
        if (active && (active.video !== video || active.src !== video.currentSrc || !active.element.isConnected ||
            active.element.style.getPropertyValue('background-image') !== 'none')) restoreOfflinePoster();
        if (!advancing || video.paused || video.seeking || video.readyState < 3 || document.visibilityState !== 'visible') {
            if (suppressedPoster && Date.now() - suppressedPoster.lastFrame > 4000) restoreOfflinePoster();
            return;
        }
        if (suppressedPoster) {
            suppressedPoster.lastFrame = Date.now();
            return;
        }
        const player = video.closest('.video-player');
        if (!player) return;
        const rect = video.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const layers = document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const index = layers.indexOf(video);
        for (let i = 0; i < index; i++) {
            const element = layers[i];
            if (!player.contains(element)) continue;
            const image = getComputedStyle(element).backgroundImage;
            if (!/^url\(["']?https:\/\/static-cdn\.jtvnw\.net\/jtv_user_pictures\/[^/)"']+-channel_offline_image-[^/)"']+["']?\)$/i.test(image)) continue;
            const style = element.style;
            suppressedPoster = { element, video, src: video.currentSrc, lastFrame: Date.now(),
                value: style.getPropertyValue('background-image'), priority: style.getPropertyPriority('background-image') };
            style.setProperty('background-image', 'none', 'important');
            note('hid offline artwork over advancing live video');
            break;
        }
    }
    // Per-second playback samples of the stream's video element, for diagnostics.
    const samples = [];
    function startPlaybackSampler() {
        let previous = null;
        setInterval(() => {
            const video = findVideo();
            if (!video) {
                previous = null;
                restoreOfflinePoster();
                return;
            }
            const quality = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
            const current = { time: video.currentTime, frames: quality ? quality.totalVideoFrames : 0, dropped: quality ? quality.droppedVideoFrames : 0, at: performance.now() };
            current.video = video;
            current.src = video.currentSrc;
            if (previous && (previous.video !== video || previous.src !== current.src)) previous = null;
            checkOfflinePoster(video, previous && current.time > previous.time &&
                current.frames - current.dropped > previous.frames - previous.dropped);
            if (previous) {
                const seconds = (current.at - previous.at) / 1000 || 1;
                samples.push({
                    at: new Date().toISOString().slice(11, 19),
                    fps: Math.round((current.frames - previous.frames - (current.dropped - previous.dropped)) / seconds),
                    dropped: current.dropped - previous.dropped,
                    rate: Math.round(((current.time - previous.time) / seconds) * 100) / 100,
                    height: video.videoHeight,
                    paused: video.paused,
                });
                if (samples.length > 120) samples.shift();
            }
            previous = current;
        }, 1000);
    }
    function renderBanner(status) {
        const player = document.querySelector('.video-player');
        let banner = document.querySelector('.twitch-adblock-hq-banner');
        const visible = settings.showBanner && status && status.adActive && !!player && !waitOverlay.visible;
        if (!visible) {
            if (banner) banner.style.display = 'none';
            return;
        }
        if (!banner || banner.parentElement !== player) {
            if (banner) banner.remove();
            banner = document.createElement('div');
            banner.className = 'twitch-adblock-hq-banner';
            Object.assign(banner.style, {
                position: 'absolute', top: '0', left: '0', zIndex: '10', padding: '4px 8px', margin: '8px',
                borderRadius: '4px', background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: '12px/1.4 sans-serif', pointerEvents: 'none',
            });
            player.appendChild(banner);
        }
        let text;
        if (status.mode === 'backup') {
            text = `Ad blocked · ${status.quality}`;
        } else if (status.mode === 'lowres' && status.channelBreak) {
            text = `Ad blocked · ${status.sourceQuality} until the channel-wide ad break ends`;
        } else if (status.mode === 'lowres') {
            text = `Ad blocked · ${status.sourceQuality} until ${status.quality} is ad-free`;
        } else if (status.mode === 'hold') {
            text = status.channelBreak ? 'Ad blocked · waiting for the channel-wide ad break to end' : `Ad blocked · waiting for an ad-free ${status.quality} stream`;
        } else {
            text = 'Ad blocked';
        }
        banner.textContent = text;
        banner.style.display = 'block';
    }
    // Covers the player while it waits for an ad-free stream or is being restarted, so Twitch's OFFLINE screen or a
    // frozen picture doesn't look like a crash. Only shown once the picture has actually stopped; clicks go through.
    const waitOverlay = { reason: null, detail: '', channelBreak: false, endsAt: 0, since: 0, element: null, timer: null, video: null, lastTime: -1, lastProgressAt: 0, visible: false };
    function showWaitOverlay(reason, detail) {
        if (waitOverlay.reason !== reason) waitOverlay.since = Date.now();
        waitOverlay.reason = reason;
        waitOverlay.detail = detail || '';
        if (!waitOverlay.timer) {
            waitOverlay.lastProgressAt = Date.now();
            waitOverlay.timer = setInterval(updateWaitOverlay, 500);
        }
        updateWaitOverlay();
    }
    function hideWaitOverlay() {
        clearInterval(waitOverlay.timer);
        Object.assign(waitOverlay, { reason: null, timer: null, video: null, lastTime: -1, endsAt: 0 });
        setWaitOverlayVisible(false);
    }
    function updateWaitOverlay() {
        const now = Date.now();
        const video = findVideo();
        // A new video element (after a reload) starts from its own time: only count progress on the same element.
        if (video && video === waitOverlay.video && !video.paused && video.readyState >= 3 && video.currentTime !== waitOverlay.lastTime) {
            waitOverlay.lastProgressAt = now;
        }
        waitOverlay.video = video;
        waitOverlay.lastTime = video ? video.currentTime : -1;
        const stopped = (!!video && video.paused) || now - waitOverlay.lastProgressAt >= 1000;
        if (waitOverlay.reason === 'resuming' && ((!stopped && now - waitOverlay.since >= 1000) || now - waitOverlay.since > 45000)) {
            hideWaitOverlay();
            return;
        }
        if (!settings.showBanner || !stopped || recovery.viewerPaused) {
            setWaitOverlayVisible(false);
            return;
        }
        const left = waitOverlay.endsAt ? Math.round((waitOverlay.endsAt - now) / 1000) : 0;
        const seconds = left > 0 ? left : Math.floor((now - waitOverlay.since) / 1000);
        const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        // Once Twitch's own estimate runs out, don't start a second clock: the break is about to end.
        const when = waitOverlay.endsAt ? (left > 0 ? `about ${clock} left` : 'any moment now') : clock;
        if (waitOverlay.reason === 'hold') {
            const waitingFor = waitOverlay.channelBreak ? 'the channel-wide ad break to end' : `an ad-free ${[waitOverlay.detail, 'stream'].filter(Boolean).join(' ')}`;
            setWaitOverlayVisible(true, 'Ad break blocked', `Waiting for ${waitingFor} · ${when}`);
        } else {
            setWaitOverlayVisible(true, 'Resuming the stream…', waitOverlay.detail);
        }
    }
    function setWaitOverlayVisible(visible, title, detail) {
        const player = document.querySelector('.video-player');
        let element = waitOverlay.element;
        if (!visible || !player) {
            if (element) element.style.display = 'none';
            if (waitOverlay.visible) {
                waitOverlay.visible = false;
                renderBanner(lastStatus);
            }
            return;
        }
        if (!element || element.parentElement !== player) {
            if (element) element.remove();
            element = document.createElement('div');
            element.className = 'twitch-adblock-hq-overlay';
            Object.assign(element.style, {
                position: 'absolute', inset: '0', zIndex: '1000', display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: 'rgba(14, 14, 16, 0.92)', color: '#efeff1', font: '14px/1.4 sans-serif', textAlign: 'center', pointerEvents: 'none',
            });
            const spinner = document.createElement('div');
            Object.assign(spinner.style, {
                width: '36px', height: '36px', margin: '0 auto 14px', borderRadius: '50%', boxSizing: 'border-box',
                border: '4px solid rgba(255, 255, 255, 0.2)', borderTopColor: '#a970ff',
            });
            if (typeof spinner.animate === 'function') {
                spinner.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 1000, iterations: Infinity });
            }
            const heading = document.createElement('div');
            heading.className = 'twitch-adblock-hq-overlay-title';
            Object.assign(heading.style, { fontSize: '18px', fontWeight: '600' });
            const text = document.createElement('div');
            text.className = 'twitch-adblock-hq-overlay-detail';
            Object.assign(text.style, { marginTop: '4px', opacity: '0.75' });
            const box = document.createElement('div');
            box.append(spinner, heading, text);
            element.appendChild(box);
            player.appendChild(element);
            waitOverlay.element = element;
        }
        element.querySelector('.twitch-adblock-hq-overlay-title').textContent = title;
        element.querySelector('.twitch-adblock-hq-overlay-detail').textContent = detail || '';
        element.style.display = 'flex';
        if (!waitOverlay.visible) {
            waitOverlay.visible = true;
            renderBanner(lastStatus);
        }
    }
    // After an ad without a pause, the player can get stuck: skipped time leaves a hole in its buffer, and a quality change
    // can leave the picture frozen while audio keeps playing. Watch playback for a while and fix these gently.
    let handoffGapTimer = null;
    function watchHandoffGap() {
        clearInterval(handoffGapTimer);
        const video = findVideo();
        if (!video) return;
        const startedAt = Date.now();
        const initialSource = video.currentSrc;
        let previousTime = video.currentTime;
        let stalledTicks = 0;
        handoffGapTimer = setInterval(() => {
            if (Date.now() - startedAt >= 10000 || !video.isConnected || video.currentSrc !== initialSource ||
                video.paused || recovery.viewerPaused || lastStatus?.mode === 'hold') {
                clearInterval(handoffGapTimer);
                handoffGapTimer = null;
                return;
            }
            const currentTime = video.currentTime;
            const stalled = currentTime === previousTime && document.visibilityState === 'visible' &&
                !video.seeking && video.readyState < 3;
            previousTime = currentTime;
            stalledTicks = stalled ? stalledTicks + 1 : 0;
            if (!stalled) return;
            // Seek only across a short gap into media already buffered by the browser.
            // Firefox can stop just inside a range, e.g. with 99 ms left. Confirm
            // the stall across several samples before skipping that small tail.
            const ranges = video.buffered;
            for (let i = 0; i < ranges.length; i++) {
                const start = ranges.start(i);
                const end = ranges.end(i);
                if (currentTime < end && currentTime >= start && (end - currentTime > 0.12 || stalledTicks < 3)) return;
                if (start <= currentTime) continue;
                const gap = start - currentTime;
                if (gap > 0.75 || end - start < 0.3) return;
                note('resuming across a short buffered handoff gap', {
                    gapMs: Math.round(gap * 1000),
                    elapsedMs: Date.now() - startedAt,
                });
                video.currentTime = start + 0.02;
                clearInterval(handoffGapTimer);
                handoffGapTimer = null;
                return;
            }
        }, 100);
    }
    let stallWatchTimer = null;
    function scheduleStallCheck() {
        watchHandoffGap();
        clearInterval(stallWatchTimer);
        const startedAt = Date.now();
        const initialVideo = findVideo();
        const initialSource = initialVideo?.currentSrc;
        let lastTime = -1;
        let lastFrames = -1;
        let stuckSince = 0;
        let frozenSince = 0;
        let fixes = 0;
        stallWatchTimer = setInterval(() => {
            const video = findVideo();
            if (!video || video !== initialVideo || video.currentSrc !== initialSource ||
                recovery.viewerPaused || hold || Date.now() - startedAt > 30000) {
                clearInterval(stallWatchTimer);
                return;
            }
            const time = video.currentTime;
            // Larger gaps are left to checkPlaybackRecovery after sustained inactivity.
            const stuck = time === lastTime && video.paused && Date.now() - startedAt < 8000;
            stuckSince = stuck ? stuckSince || Date.now() : 0;
            // Browsers stop decoding video in hidden tabs, so frame counts are only meaningful while visible.
            const frames = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality().totalVideoFrames : -1;
            const frozen = !video.paused && document.visibilityState === 'visible' && time !== lastTime && frames > 0 && frames === lastFrames;
            frozenSince = frozen ? frozenSince || Date.now() : 0;
            lastTime = time;
            lastFrames = frames;
            if (fixes >= 3) return;
            if (stuckSince && Date.now() - stuckSince > 3000) {
                fixes++;
                stuckSince = 0;
                note('player paused after the ad; starting it again');
                resumePlayer();
            } else if (frozenSince && Date.now() - frozenSince > 3000) {
                fixes++;
                frozenSince = 0;
                note('picture frozen while audio plays; resynchronising video', { attempt: fixes });
                if (fixes === 1) {
                    // Seeking in place makes the browser flush and resynchronise the video with the audio.
                    video.currentTime = video.currentTime;
                } else {
                    const player = findMediaPlayer();
                    if (player && typeof player.pause === 'function' && typeof player.play === 'function') {
                        player.pause();
                        player.play();
                    }
                }
            }
        }, 500);
    }
    // Twitch's React components for the stream: the media player, and the component that loads the player's source
    // (used to reload it). Twitch can have several players (e.g. a preview), so prefer the one whose video is largest.
    let cachedComponents = null;
    let cachedComponentsAt = 0;
    function findMediaPlayer() {
        return findPlayerComponents().player;
    }
    function findPlayerComponents() {
        if (cachedComponents && Date.now() - cachedComponentsAt < 2000) return cachedComponents;
        const rootNode = document.querySelector('#root');
        if (!rootNode) return { player: null, loader: null };
        const containerKey = Object.keys(rootNode).find((key) => key.startsWith('__reactContainer'));
        let fiber = containerKey ? rootNode[containerKey] : rootNode._reactRootContainer && rootNode._reactRootContainer._internalRoot && rootNode._reactRootContainer._internalRoot.current;
        const stack = fiber ? [fiber] : [];
        const candidates = [];
        let loader = null;
        let visited = 0;
        while (stack.length && visited++ < 50000) {
            fiber = stack.pop();
            const node = fiber.stateNode;
            if (node && node.setPlayerActive && node.props && node.props.mediaPlayerInstance) {
                const instance = node.props.mediaPlayerInstance;
                const player = instance.playerInstance || instance;
                if (!candidates.includes(player)) candidates.push(player);
            }
            if (!loader && node && typeof node.setSrc === 'function' && node.setInitialPlaybackSettings) {
                loader = node;
            }
            if (fiber.sibling) stack.push(fiber.sibling);
            if (fiber.child) stack.push(fiber.child);
        }
        const area = (player) => {
            try {
                const video = typeof player.getHTMLVideoElement === 'function' ? player.getHTMLVideoElement() : null;
                return video && video.isConnected ? video.clientWidth * video.clientHeight : 0;
            } catch (err) {
                return 0;
            }
        };
        candidates.sort((a, b) => area(b) - area(a));
        cachedComponents = { player: candidates[0] || null, loader };
        cachedComponentsAt = Date.now();
        return cachedComponents;
    }
    // Reloads the player the way Twitch does when switching streams: a fresh player without any leftover errors.
    // Without newSession it keeps the current playback session, so no new preroll is requested.
    function reloadPlayer(reason, newSession) {
        const { player, loader } = findPlayerComponents();
        if (!loader) {
            note('could not find the player to reload', { reason });
            return false;
        }
        note('reloading the player', { reason, newSession: !!newSession });
        showWaitOverlay('resuming', 'Restarting the player');
        cachedComponents = null;
        loader.setSrc({ isNewMediaPlayerInstance: true, refreshAccessToken: !!newSession });
        if (player && typeof player.play === 'function') player.play();
        return true;
    }
    // After an ad, Twitch's player can stop for good: paused behind its OFFLINE screen while the stream is live, where
    // play() no longer helps. While ads are being handled (and for a while after), watch for playback that should be
    // running but isn't: start the player again, then reload it. Pauses by the viewer are left alone.
    const recovery = { armedUntil: 0, timer: null, lastTime: -1, lastProgressAt: 0, lastInputAt: 0, viewerPaused: false, plays: 0, reloads: 0, lastReloadAt: 0 };
    function startPlaybackRecovery() {
        const markInput = () => { recovery.lastInputAt = Date.now(); };
        document.addEventListener('pointerdown', markInput, true);
        document.addEventListener('keydown', markInput, true);
        document.addEventListener('pause', (event) => {
            if (event.target instanceof HTMLVideoElement && Date.now() - recovery.lastInputAt < 1500) recovery.viewerPaused = true;
        }, true);
        document.addEventListener('play', (event) => {
            if (event.target instanceof HTMLVideoElement) recovery.viewerPaused = false;
        }, true);
    }
    function armPlaybackRecovery() {
        const now = Date.now();
        if (recovery.armedUntil < now || recovery.path !== root.location.pathname) {
            recovery.path = root.location.pathname;
            recovery.plays = 0;
            recovery.reloads = 0;
            recovery.lastProgressAt = now;
        }
        recovery.armedUntil = now + 10 * 60000;
        if (!recovery.timer) recovery.timer = setInterval(checkPlaybackRecovery, 1000);
    }
    // Slow recovery runs independently of the short buffered-gap check. Stop
    // on navigation. For a visible, stalled video, try resuming before reloading
    // the player. A fresh hold status means the wait is still intentional.
    function checkPlaybackRecovery() {
        const now = Date.now();
        if (now > recovery.armedUntil || recovery.path !== root.location.pathname) {
            clearInterval(recovery.timer);
            recovery.timer = null;
            return;
        }
        const video = findVideo();
        const advancing = video && !video.paused && video.currentTime !== recovery.lastTime;
        if (video) recovery.lastTime = video.currentTime;
        const waitingOnPurpose = hold && now - lastStatusAt < effectiveTuning().holdStaleMs;
        if (advancing || waitingOnPurpose || recovery.viewerPaused || video?.seeking || document.visibilityState !== 'visible') {
            if (advancing) {
                recovery.plays = 0;
                if (now - recovery.lastReloadAt > 60000) recovery.reloads = 0;
            }
            recovery.lastProgressAt = now;
            return;
        }
        const stuckFor = now - recovery.lastProgressAt;
        // The offline screen can replace the entire video. Try the existing
        // session once, only close to the break and on the same channel.
        if (!video) {
            if (stuckFor >= 12000 && !recovery.reloads && now - lastStatusAt < 60000 &&
                /\boffline\b/i.test(document.querySelector('.video-player')?.innerText || '') &&
                reloadPlayer('offline screen without video after ad', false)) {
                recovery.reloads++;
                recovery.lastReloadAt = recovery.lastProgressAt = now;
            }
            return;
        }
        if ((stuckFor >= 4000 && recovery.plays === 0) || (stuckFor >= 8000 && recovery.plays === 1)) {
            recovery.plays++;
            note('playback stopped; starting the player again', { stuckSeconds: Math.round(stuckFor / 1000) });
            showWaitOverlay('resuming', waitOverlay.reason === 'resuming' ? waitOverlay.detail : '');
            for (let i = 0; i < video.buffered.length; i++) {
                const start = video.buffered.start(i);
                if (start > video.currentTime && start - video.currentTime < 60) {
                    video.currentTime = start + 0.05;
                    break;
                }
            }
            resumePlayer();
        } else if (stuckFor >= 12000 && recovery.reloads < 3 && now - recovery.lastReloadAt > 20000) {
            recovery.reloads++;
            recovery.lastReloadAt = now;
            recovery.plays = 0;
            recovery.lastProgressAt = now;
            // First keep the session; if that didn't help (e.g. the session expired), start a new one.
            reloadPlayer(`playback stopped for ${Math.round(stuckFor / 1000)}s`, recovery.reloads > 1);
        }
    }
    function diagnostics() {
        const player = findMediaPlayer();
        let own = findVideo();
        try {
            own = (player && typeof player.getHTMLVideoElement === 'function' && player.getHTMLVideoElement()) || own;
        } catch (err) {
            // keep the DOM lookup
        }
        const videos = [...document.getElementsByTagName('video')].map((video) => {
            const src = video.currentSrc || video.getAttribute('src') || '';
            const quality = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : {};
            let host = src;
            try {
                host = src.startsWith('blob:') ? 'blob' : src ? new URL(src, root.location.href).hostname : '';
            } catch (err) {
                // keep the raw value
            }
            return {
                stream: video === own,
                src: host,
                display: getComputedStyle(video).display,
                size: `${video.clientWidth}x${video.clientHeight}`,
                decoded: `${video.videoWidth}x${video.videoHeight}`,
                paused: video.paused,
                muted: video.muted,
                readyState: video.readyState,
                time: Math.round(video.currentTime * 10) / 10,
                frames: quality.totalVideoFrames,
                dropped: quality.droppedVideoFrames,
                hiddenAsAd: video.dataset.twitchAdblockHq === 'ad',
            };
        });
        let playerState = null;
        try {
            playerState = player ? { state: typeof player.getState === 'function' ? player.getState() : null, quality: readQuality(player) } : null;
        } catch (err) {
            playerState = { error: String(err) };
        }
        const playerElement = document.querySelector('.video-player');
        const report = {
            version: VERSION,
            browser: navigator.userAgent,
            settings,
            status: lastStatus,
            statusAgeSeconds: lastStatus ? Math.round((Date.now() - lastStatusAt) / 1000) : null,
            backups: workerReport ? Object.assign({ ageSeconds: Math.round((Date.now() - workerReport.at) / 1000) }, { streams: workerReport.streams }) : null,
            player: playerState,
            offlineShown: !!playerElement && /\boffline\b/i.test(playerElement.innerText),
            offlineArtworkSuppressed: !!suppressedPoster,
            overlay: waitOverlay.reason ? { reason: waitOverlay.reason, visible: waitOverlay.visible, seconds: Math.round((Date.now() - waitOverlay.since) / 1000) } : null,
            recovery: { armed: recovery.armedUntil > Date.now(), viewerPaused: recovery.viewerPaused, reloads: recovery.reloads, reloadable: !!findPlayerComponents().loader },
            videos,
            clientSideAds: { requests: clientAdRequests.total, byType: clientAdRequests.byType, lastSecondsAgo: clientAdRequests.lastAt ? Math.round((Date.now() - clientAdRequests.lastAt) / 1000) : null },
            bonus: { enabled: settings.autoClaimBonus, clicks: bonus.clicks, lastClick: bonus.lastClickAt ? new Date(bonus.lastClickAt).toISOString().slice(11, 19) : null, available: !!findBonusButton() },
            playbackLastMinute: samples.slice(-60).map((s) => `${s.at} ${s.fps}fps dropped:${s.dropped} speed:${s.rate} ${s.height}p${s.paused ? ' paused' : ''}`),
            events: events.slice(-60),
        };
        console.log(`[TwitchAdBlockHQ] diagnostics\n${JSON.stringify(report, null, 1)}`);
        return report;
    }
    function exposeApi() {
        root.twitchAdBlockHQ = Object.freeze({
            version: VERSION,
            getSettings: () => Object.assign({}, settings),
            setSettings(partial) {
                settings = sanitizeSettings(Object.assign({}, settings, partial));
                saveSettings();
                broadcast({ type: 'settings', value: settings });
                return Object.assign({}, settings);
            },
            resetSettings() {
                settings = Object.assign({}, DEFAULT_SETTINGS);
                saveSettings();
                broadcast({ type: 'settings', value: settings });
                return Object.assign({}, settings);
            },
            status: () => lastStatus,
            // Snapshot of playback, video elements and recent actions, for bug reports.
            diagnostics,
            // Pretend the player's session shows an ad. includeBackups also pretends full quality backups do.
            simulateAd(seconds = 60, includeBackups = false) {
                broadcast({ type: 'simulate-ad', seconds, includeBackups });
            },
        });
    }
    hookFetch();
    hookWorker();
    startDisplayAdGuard();
    startBonusClaimer();
    startPlaybackSampler();
    startPlaybackRecovery();
    exposeApi();
    console.log(`[TwitchAdBlockHQ] v${VERSION} active (fallback: ${settings.fallbackMode})`);
    if (settings.debug) console.log('[TwitchAdBlockHQ] settings', JSON.stringify(settings));
})(typeof window !== 'undefined' ? window : globalThis);
