# Retired historical behaviours

The owner confirmed that no one uses or migrates a Marquee installation; the
supported plugin and update path are Velvetfin. The following old-name-only
behaviours are therefore retired from the active inventory:

| ID | Historical behaviour | Reason |
| --- | --- | --- |
| VF-0009 | Part A 1.1: copy Marquee data to Velvetfin atomically and retry | Old-name migration is unsupported. |
| VF-0015 | Part A 1.7: transfer the scheduled-task configuration across the rename | Old-name migration is unsupported. |
| VF-0315 | Recover an interrupted copy of Marquee settings | Old-name migration is unsupported. |
| VF-0316 | Continue configuration upgrade after a failed Marquee state copy | Old-name migration is unsupported. |

The two historical Part A control manifests remain in the checkout, but only
their exact old paths and IDs are excluded from the active control campaign.
This does not retire preservation of current Velvetfin settings, logo state or
scheduled-task settings when updating an existing installation. VF-0403 still
requires corrupt or unreadable current settings to be preserved and rejected;
Old schema rewrites (versions 1 through 3 to 4) and their dedicated backup, retry,
source-race and crash-migration tests are also retired: no old-version migration
is supported. The serialized schema-4 fields and choices remain intact, including
retained fields. Current settings preservation, normal updates, journal recovery,
malformed/future-file rejection and settings-save crash qualification remain
required. VF-0364 covers recovery and subsequent writes for current Velvetfin
settings.

F-16 removed the speculative first Home media page in `92ec7f8` after the
hidden-library startup read was removed. VF-0476 now documents the current
readiness, visibility filtering and visible-parent fallback checks.
