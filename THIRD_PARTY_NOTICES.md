# Third-party data and source references

## TizenTube

The bundled TizenTube source is licensed under GPL-3.0-only by Reis Can and
contributors. Its license is included in [vendor/LICENSE](vendor/LICENSE).

## AiSList community data

The optional AI channel filter downloads the unmodified AiSList blocklist and
warnlist from [Override92/AiSList](https://github.com/Override92/AiSList), maintained
by Override92 and the AiSList community. The lists are licensed under
[Creative Commons Attribution-NonCommercial 4.0 International](https://creativecommons.org/licenses/by-nc/4.0/).
Their source license is available in the
[AiSList repository](https://github.com/Override92/AiSList/blob/main/LICENSE).
The application reads and normalizes identifiers locally for matching; it does
not redistribute a modified list or imply endorsement by AiSList.

Blocklist membership represents the community's high-confidence channel review.
Warnlist membership represents medium confidence or lighter AI use. Neither is a
claim that every upload on a listed channel is AI-generated.

The list locations, four-hour refresh interval and optional YouTube oEmbed
channel-handle lookup were researched in
[YTKACE](https://github.com/itzzace/ytkace/tree/5567ec32bcf9344c00cd88689de159f2e6a73d2b/Tweak/Features/Interface),
an MIT-licensed project by itzzace and contributors. This repository's JavaScript
filter is an independent implementation; it does not include YTKACE Objective-C
code or Morphe code.

See [AI filter sources and limits](docs/ai-filter-sources.md) for network behavior,
review semantics, acquisition evidence and coverage limits.
