# MuTube PR/fork selection — 2026-11-27

Reviewed all nine Exaphis PRs, 73 forks and 85 public branches. One fork
(`daisuke1227/mutube`) returned 404. Branch counts describe this snapshot, not all
unpublished work. Source review and mocked tests are not device playback proof.

## Pull requests

| Source | Decision | Reason |
| --- | --- | --- |
| [27](https://github.com/Exaphis/mutube/pull/27) | Already in upstream | VP9 Profile 2/HDR capability path. |
| [31](https://github.com/Exaphis/mutube/pull/31) | Already in upstream | Cobalt DOMContentLoaded compatibility. |
| [32](https://github.com/Exaphis/mutube/pull/32) | Do not merge as a whole | Its model allowlist classifies AppleTV18,1 as slow, caps high-frame-rate quality, and enables an unknown-model banner. Add only the owner's target to archive metadata instead. |
| [33](https://github.com/Exaphis/mutube/pull/33) | Optional build flag | Draft playback tuning; use the corrected late-frame counter and Capstone expectations from danaimone's stack. Not independently verified on fourth-generation hardware. |
| [34](https://github.com/Exaphis/mutube/pull/34) | Integrated | HDR selection, with SDR availability fallback. Settings are integrated directly into the local bundle to avoid polling/wrapper conflicts. |
| [35](https://github.com/Exaphis/mutube/pull/35) | Integrated latest head | Include all Click Only/touch simulation, debounce, held-key, modal and related-video exclusions; expose as opt-in. |
| [36](https://github.com/Exaphis/mutube/pull/36) | Integrated in source | Overlay dimming fixes the Cobalt pause/caption compositing behavior without monkey-patching CSSStyleDeclaration. |
| [39](https://github.com/Exaphis/mutube/pull/39) | Optional build flag | BT.709 SDR tagging workaround for software VP9 after sideload; it does not restore private hardware-decoder entitlement. Known dictionary leak per renderer remains. |
| [40](https://github.com/Exaphis/mutube/pull/40) | Excluded | Closed accidental CI proposal, no app feature. Build a verified workflow instead. |

## Forks and branches

| Source at reviewed SHA | Selection |
| --- | --- |
| [dmytrokoren/main, fa343c9](https://github.com/dmytrokoren/mutube/tree/fa343c9891fac83feeb3acc20d1744e1732cf20c) | Integration base: pinned local TizenTube, Kids/adult detection, native guides, startup/cache guards, direct settings source and tests. Dedicated read-only payload segment avoids finite JS caves. |
| [danaimone/playback-stack, 5cffbd5](https://github.com/danaimone/mutube/tree/5cffbd546fcbbf2ed5fb6019e8de05768095b41b) | Reference for optional native playback/color changes, operand corrections and late-frame accounting. Do not adopt wholesale: stale PR35, model cap, mutable CDN, extra diagnostics. |
| [fupzlito/PR35, ef07eff](https://github.com/fupzlito/mutube/tree/ef07eff01d05030e1e8df059e0d4ea365b12fce0) | Latest remote implementation, adapted to the bundled config/settings system. |
| [fupzlito/PR34, e9d1997](https://github.com/fupzlito/mutube/tree/e9d1997d13c40b564bc3ed6b091bb1e17391c291) | HDR filtering adapted to the local bundle; no closure-prone resolver wrapper. |
| [fupzlito/PR36, de7d9eb](https://github.com/fupzlito/mutube/tree/de7d9eb5e5ba83f8c670b096e0dbef728218b662) | Dimming behavior implemented directly in TizenTube's source. |
| [leehao178/main, ec4de07](https://github.com/leehao178/mutube/tree/ec4de07d1f370b310dbeb75a4cfb5a6c9fc5f434) | Do not stack its conflicting remote shortcuts or finite tail allocator over the selected implementations. No restore tool needed when preserving a hashed original input. |
| [EdgeSoftwareLabs/youtube-plus, 714207b](https://github.com/EdgeSoftwareLabs/mutube/tree/714207bc45c8770ecea640498aeb2a571e1f9d67) | Excluded from default: author reports no TV test, feedback depends on context tokens and otherwise only hides locally; mutable remote-code fallback. Keep original icon/name instead of its branding. |
| [jithatsonei/main, 4db8102](https://github.com/jithatsonei/mutube/tree/4db810274f9a34788a609ed912ee044d20ab4dc0) | Not a newer-version solution. Executable-name adaptation still failed to resolve a required string import in its HEAD build. |
| [popolski/main, b3faf92](https://github.com/popolski/mutube/tree/b3faf92099b1f2d569b826bb1498b2fa9be2c66f) | Input-check ideas useful; do not claim its prebuilt verifier authenticates all native code, because it retains unexamined bytes from the prebuilt itself. |

Other default branches were identical, behind, or CI-only. The two legacy branches
for YouTube 4.50.03 and 4.51.08 use older Frida/dylib patching and distinct offsets;
they are not multi-version support for the modern patcher and were not selected.

## Version and hardware limits

No reviewed modern branch discovers every native target across versions. Main and
the selected feature stack use the 4.54.01 executable layout. Therefore **4.54.01
is the verified patch profile**, not a universal historical MuTube requirement.
Do not disable instruction/import checks to accept another app version.

Apple's `tvSoftware` lookup for app 544007664 still returns version 4.54.01 and lists
AppleTV4KFourthGen on this review date. That describes the Store release; it does
not independently validate this community dump or its patched playback on tvOS 27.3.

New menu strings are in both `en.json` and `vi.json`. Other languages use TizenTube's
English fallback for the new keys; no existing translations or proper nouns were rewritten.

## Sidebar correction

The dmytrokoren baseline deliberately removed `customGuideAction.js` while leaving
the sidebar settings visible, so saved hide/sort preferences had no effect in
either IPA variant. The consumer and native `reloadGuideAction` listener are now
restored using upstream's [PR668](https://github.com/reisxd/TizenTube/pull/668) as a
reference. Unknown entries stay in place; Kids and unknown profiles keep their
native guide. Native endpoint objects and tracking parameters are retained.

Search is identified only by `searchEndpoint`. The documented Shorts pivot maps
to `FEshorts`, rather than the old generic `search` fallback. Settings and runtime
share this mapping, and the popup retains hidden entries so they can be restored.
Existing configuration is not cleared or guessed: a previously saved `search`
selection still means Search and can be changed in the popup.
The main navigation section is identified by its endpoints, not by being the
first group; account and footer sections retain their native placement. Move
actions follow visible neighbors and skip obsolete IDs retained in saved order.


## Stable UI and recommendation update

- Shorts has one effective preference shared by the sidebar and feed. Legacy
  negative sidebar settings are respected until an explicit switch changes them.
- Missing feedback options were [reported on September 16, 2026 (#662)](https://github.com/reisxd/TizenTube/issues/662).
  [PR676, merged September 25](https://github.com/reisxd/TizenTube/pull/676), restored
  engagement-panel token fetching; [open PR720](https://github.com/reisxd/TizenTube/pull/720)
  identifies a second problem: top-level custom actions were not rendered by the
  TV client. Native server panels are now preserved intact: YouTube's
  `ShowEngagementPanelEndpointCommandResolver` carries the originating form/context
  into feedback and dismissal. Replacing it with a menu built only from
  panelId/params lost that context. Native panels have no injected Queue row;
  older native menus keep their Queue augmentation. Extra TizenTube success
  toasts are removed. These are observed report/fix dates, not proof of the exact
  server rollout date or of the user's former Android app/version.
- The AI setting uses the same two community lists as YTKACE, without automatically
  submitting reports or classifying pending reports as verified. See the
  [source and privacy notes](ai-filter-sources.md).
- Only the stable IPA is built. Its fixed filename is `Youtube-MuTube-tvOS.ipa`
  and its bundle ID matches the existing installation.

## Unresolved browse behavior

Owner testing on AppleTV18,1 found no improvement from the custom guide paint
selectors or thumbnail progress adapter. Both attempts and their tests were
removed. `theme.js` is restored exactly to `9c951ad`; progress rendering uses
YouTube's native behavior. AI filtering, sidebar preferences and native feedback
handling are retained.

- [TizenTubeCobalt #165](https://github.com/reisxd/TizenTubeCobalt/issues/165#issuecomment-3912800531)
  describes Home progress indicators lagging behind History. The maintainer
  recommends refreshing Home and closed it as not planned. [Google's help](https://support.google.com/youtube/answer/7174115?hl=en)
  also documents delayed thumbnail progress updates. This does not establish a
  watch-history/resume failure on the owner's device.
- [TizenTube #748](https://github.com/reisxd/TizenTube/issues/748) and its
  [proposed CSS injection change](https://github.com/nyanpasu64/TizenTube/commit/581ebed8873af46f1fb8f42fd1591a54b95cf1c5)
  report that Switch Cobalt 22 ignores edits to an attached style's textContent.
  The author creates a new style with CSS and nonce before inserting it. This is
  a community-tested Switch candidate, not an accepted sidebar fix or Apple TV
  runtime evidence; it is not included here.

No verified community fix for immediate thumbnail progress or content showing
behind the collapsed guide on this Apple TV was found in the reviewed issues,
pull requests and forks. No replacement overlay, renderer hook or automatic
feed reload is added for these behaviors.
