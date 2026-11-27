# Youtube for Apple TV — MuTube comparison build

MuTube's native YouTube tvOS app with a locally bundled TizenTube, HDR selection,
Siri Remote Quick Skip, and pause/subtitle dimming fixes. The home-screen name is
**Youtube** and the original YouTube icon/assets are preserved.

The bundle ID is `com.google.ios.youtube.85Q4P85JP3`, matching the existing
sideloaded installation so updates replace it. It remains separate from
ReactTube and the App Store app. Branding and the target model live in `build-config.json`.

## Build

Requires macOS, Xcode with the tvOS SDK, Python 3.14+, and Node.js/npm. Dependencies
are pinned in `requirements-build.txt` and the npm lockfiles; no global `uv` is required.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-build.txt
npm ci --ignore-scripts --no-audit --no-fund --prefix vendor/mods
npm ci --ignore-scripts --no-audit --no-fund --prefix tests
npm run build --prefix vendor/mods
```

Use a decrypted **tvOS** input, supplied via `--in` under any filename. The current
native addresses are tested on the 4.54.01 layout. This is not a version-number
lock: every hook must match its expected instructions and required imports.
Other layouts need a separately researched patch profile, not disabled checks.

The optional downloader uses the pinned community dump recorded in
`base-source.json`. Its Reddit and GitHub copies have identical SHA-256; this is
not independent authentication against an Apple binary hash. Without `--out`,
the downloader only displays source metadata.

```sh
.venv/bin/python tools/fetch-base.py --out ipa/base.ipa
.venv/bin/python patcher.py --in ipa/base.ipa --out dist/Youtube-MuTube-tvOS.ipa --report dist/build-report.json
make test PYTHON=.venv/bin/python
MUTUBE_BASE_IPA=ipa/base.ipa MUTUBE_OUTPUT_IPA=dist/Youtube-MuTube-tvOS.ipa .venv/bin/python tests/patcher_test.py
```

The GitHub Actions **Build Youtube for tvOS** workflow performs these steps and
uploads one unsigned stable IPA plus its build report. Signing and device installation are
separate. No Apple account, certificate, provisioning profile, or input IPA is
committed.

## Features and experiments

- Bundled TizenTube ad blocking, SponsorBlock, settings, playback controls, and
  the Kids/profile, navigation, cache, and startup fixes from dmytrokoren.
- **Allow HDR** defaults on. Disabling it filters HDR choices when SDR is available.
- **Quick Skip** is available under Video Player settings, defaults off, and
  includes the latest PR35 Click Only, held-key, and UI-exclusion fixes.
- Dimming uses an overlay instead of changing the native video/caption container's opacity.
- Sidebar settings hide/restore recognized adult menu entries, keep Search and
  Shorts distinct, and refresh the native guide after changes. Kids guides and
  unknown native endpoints are preserved.
- **AI filter:** one settings row selects Off, community-reviewed channels, or
  reviewed plus suspected channels from AiSList. It matches canonical channel
  handles/IDs, not video titles; missing data fails open. See
  [sources, caching and coverage limits](docs/ai-filter-sources.md).
- Server-provided long-press panels and their execution context are preserved so
  YouTube handles feedback and immediate tile dismissal itself. Those panels use
  the native menu without an injected Queue row. Legacy menus retain Queue support;
  successful feedback does not produce an extra TizenTube toast.
- Cached native thumbnail models receive real player progress and repaint on
  return to browsing; no watch-history writes or synthetic progress overlay.
- Runtime JavaScript is bundled; updating features requires rebuilding the IPA.
  Manual Cobalt release checks report availability only and do not update the engine.

`--experimental-playback` enables PR33's decoder priority, queue/preroll and
late-frame changes, including corrected late-frame accounting from playback-stack.
`--sdr-color-tags` enables PR39's BT.709 workaround, which retains a known small
dictionary leak per renderer. Neither is enabled in the default IPA. The workflow builds only the stable IPA; it does not build experimental IPAs or Android packages.

See [feature selection and source attribution](docs/feature-selection.md) for the
PR/fork review and excluded changes.

## Apple TV 4K (4th generation, 2026)

The target is `AppleTV18,1` on tvOS 27.3. The input is arm64/AppleTVOS, with minimum
tvOS 13.0. Its historical `UISupportedDevices` list omits newer hardware: the build
adds **only AppleTV18,1**, retaining existing models, minimum OS, and capabilities.
It does not strip all device restrictions or impose the older-model quality cap
from PR32. Assets and original native code outside reviewed patch sites are audited.

These checks establish archive integrity and the intended metadata. They do not
prove launch, 4K60, SDR/HDR color, remote behavior, or long-video synchronization
on the 2026 hardware. Test those on the actual TV after signing; the reports retain
`device_runtime_verified: false` until such evidence exists. The build does not
grant Apple's private decoder entitlements or add AV1 support to the old engine.

## Credits

- [Exaphis/MuTube](https://github.com/Exaphis/mutube), base `ffa68bfc5691e45669f20cc8764b57db1168e777`.
- [dmytrokoren/MuTube](https://github.com/dmytrokoren/mutube/tree/fa343c9891fac83feeb3acc20d1744e1732cf20c), local bundle and tvOS fixes.
- [reisxd/TizenTube](https://github.com/reisxd/TizenTube), source `f99945a84ff767bf14ad8c1146e8e3fd49a3d628`; license retained in `vendor/LICENSE`.
- fupzlito PRs 34–36, danaimone PR39 and playback-stack; exact sources are recorded in the selection document.
