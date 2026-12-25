# EV Android integration validation

## Source basis

- EV base: `EV-PA-upgrade-2.zip`
- Android capability reference: user-provided Android project archive
- EV package identity: `com.evassistant.mobile`
- Existing EV agent, backend, pairing, wake service, screen-capture service, and floating EV emblem are retained.

## Implemented in this source pass

- Extended the existing EV accessibility service to retrieve interactive window roots only during explicit requests.
- Added bounded window summaries and best-effort split-screen awareness to `android.get_visible_state`.
- Improved screen descriptions with semantic control roles and safe child-text labels for otherwise unlabeled controls. Improved element reference re-identification with role, safe resource ID when available, visible label, and geometry.
- Added active/other visible app-window structure to screen fingerprints so stale snapshots are rejected after screen changes.
- Invalidated previous element references when a post-action snapshot supersedes them.
- Updated agent instructions to treat window labels as untrusted and refresh screen state before continuing after changes.
- Added the Gradle wrapper for reproducible local/CI build commands.

## Checks completed

- 14 top-level backend/frontend tests passed.
- 48 focused agent tests passed.
- All XML files parsed successfully.
- Java source delimiter check passed.
- Gradle wrapper shell syntax check passed.
- Exactly one Android AccessibilityService declaration remains.
- Source scan found no third-party app branding or package identifiers in EV project files.
- Original EV overlay continues to reference `R.drawable.ev_logo`.
- ZIP integrity check passed after packaging.

## Checks not completed

- Full `npm test` is blocked because the environment does not have the backend `pg` dependency installed; the package registry is unreachable here.
- Android APK compilation was attempted but Gradle could not download its distribution because DNS/network access to `services.gradle.org` is unavailable. No Android SDK is installed in this environment.
- Physical-device behavior, including Motorola split-screen, overlay, gesture reliability, and OEM accessibility behavior, has not been tested.

This archive is an integration source checkpoint, not a release-certified APK or a claim of complete feature parity. Install only after a successful Android build and physical-device verification.
