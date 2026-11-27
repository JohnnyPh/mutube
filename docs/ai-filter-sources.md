# AI channel filter: sources and behavior

Research date: 2026-11-27. The filter operates on community-reviewed **channels**,
not model predictions about individual videos. It does not infer AI use from
titles, display names, language, country, thumbnails or video popularity.

## Source and classifications

- [YTKACE source](https://github.com/itzzace/ytkace/tree/5567ec32bcf9344c00cd88689de159f2e6a73d2b/Tweak/Features/Interface):
  `AiSList.mm` downloads the two lists, refreshes after four hours, and matches
  channel handles or IDs; `AiSListReport.mm` resolves a video through YouTube
  oEmbed and adds one action to the existing native video menu.
- [AiSList README](https://github.com/Override92/AiSList/blob/d1835c5ca6d422a415e5fac25a2cdac7b7dfe80b/README.md):
  community submissions undergo validation and maintainer review. An approved
  high-confidence case goes to the blocklist; a possible or lighter-use case goes
  to the warnlist. Occasional AI assistance, discussing AI and educational content
  about AI do not by themselves qualify under the project's stated criteria.
- [Blocklist](https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist.txt)
  and [warnlist](https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_warnlist.txt):
  UTF-8 text; one `@handle` or `UC…` channel ID per line; `!` starts a comment.
  Handles are normalized to NFC/lowercase; channel IDs remain case-sensitive.

The three filter modes are `off`, `block`, and `block+warn`. There is no separate
public list of pending reports. A submitted report is not an approved finding.
AiSList may make incorrect or outdated additions; unlisted channels are unknown,
not verified non-AI. The filter applies channel membership to eligible video
tiles without claiming that each matching video has been individually reviewed.

## Availability and licensing evidence

During research, both public raw-list GETs returned HTTP 200, UTF-8 text,
`Access-Control-Allow-Origin: *` and `Cache-Control: max-age=300`.

| Observed file | Bytes | Identifiers | SHA-256 |
| --- | ---: | ---: | --- |
| Blocklist | 1,205,716 | 71,092 | `001ef7cc2b966c488740e5af3418a7309feb9f2f5e9535d63598c06c98612161` |
| Warnlist | 22,886 | 1,381 | `87d55da70880acc90016fe05fea2c86fe27249946b9f6debb28cb64eaabb6eb7` |

All identifiers in these observed copies were handles, despite support for channel
IDs in the file format. Counts and hashes describe that observation and will
change as the community updates the lists. The static header's Last Modified
date and the website's displayed counts can lag behind the live contents.

The source repository's [LICENSE](https://github.com/Override92/AiSList/blob/d1835c5ca6d422a415e5fac25a2cdac7b7dfe80b/LICENSE)
and the lists' own headers specify **CC BY-NC 4.0**. The landing page's MIT claim
conflicts with them; this integration uses the repository/list license and keeps
attribution in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Handle lookup and privacy

Eligible TV tiles can contain only a video ID, channel ID and display name.
Matching only channel IDs would provide little coverage against the observed
handle-only lists. The filter first reads canonical owner endpoints already
present in the tile. It ignores arbitrary text mentions and ambiguous ownership.

When enabled, unresolved tiles may use this **GET on YouTube's own origin**:

`https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DVIDEO_ID&format=json`

An unauthenticated request for `jNQXAC9IVRw` returned HTTP 200, `type: video` and
`author_url: https://www.youtube.com/@jawed` during research. That response from
YouTube itself, the [oEmbed provider registry](https://oembed.com/providers.json)
listing YouTube's endpoint, and YTKACE's implementation are the concrete sources
for this lookup; no current Google developer documentation promising a stable
oEmbed schema was found. This is a metadata lookup, not an authenticated Data API
call.

- The lookup requires no key or login. Requests ask Fetch for `credentials: omit`
  and `referrerPolicy: no-referrer`; no custom authentication header is added.
  The bundled [whatwg-fetch caveat](https://github.com/JakeChampion/fetch#sending-cookies)
  notes that its XMLHttpRequest fallback cannot omit same-origin cookies. An
  older Cobalt runtime using that fallback may still send YouTube cookies to
  YouTube; omission is not guaranteed on that runtime. List downloads contain no
  video/feed data and go to a different origin.
- Video IDs used for fallback lookup go only to YouTube, which already supplies
  the feed. No video IDs, titles, usernames or watch history go to AiSList.
- Only canonical `youtube.com/@handle` author URLs from `type: video` responses
  are accepted. Non-YouTube URLs, display names and unavailable metadata are not
  guessed. The user can still see an unresolved tile.
- YouTube oEmbed did not return a CORS header during the probe. Calls from
  `https://www.youtube.com/tv` are same-origin; use from a different origin is not
  verified and may fail. No proxy or CORS bypass is included.

## Cache, bounds and update behavior

- No fetch is started while the mode is off. List cache loads lazily when enabled.
- Each list has an independent four-hour cache timestamp, a two-megacharacter
  response bound, and a five-minute retry delay after failure. A partial failure,
  malformed response or quota error does not discard the other last-good list.
  Last-good list data remains usable offline.
- Metadata cache contains at most 400 video/channel records. Positive handle
  results expire after seven days; unavailable results expire after one hour and
  affect only that video. Cache storage is local to the app's YouTube web storage
  and may be cleared by tvOS.
- Metadata queue holds at most 64 items, deduplicates known channel IDs, permits
  at most two in flight, spaces starts by 500 ms and caps starts at 120 per hour.
  Queue work stops when filtering is disabled. Requests time out after 15 seconds.
- Changed list membership and newly resolved matching channels trigger a
  coalesced callback. The integration decides how to update visible content;
  this module never reloads the page or invokes a YouTube navigation action.
- First-load unresolved tiles remain visible until data arrives. A valid list
  download alone does not prove complete feed coverage or Apple TV runtime
  behavior. Private/unavailable videos, missing IDs and changing TV schemas can
  remain unresolved.

## Reporting boundary

No automatic community submission is implemented here. The maintainer's
[published API instructions](https://github.com/Tonwalter888/YouMod/issues/71#issuecomment-4415950660)
describe a POST to `https://api.aisloplist.com` with `channel_handle`, evidence
`video_url` and `username`. Acceptance means submitted, not approved. During
research an OPTIONS request returned no browser CORS permission, so the native
iOS client's reporting path cannot be assumed to work in Cobalt JavaScript.

The project's [bot privacy policy](https://aisloplist.com/bot_pp.html) describes
submission details, public contributor attribution and indefinite submission
history. Any future user-triggered reporting integration needs its own review;
the feed filter does not send those reports.
