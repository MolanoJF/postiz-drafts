# Release verification

## Local checks

Run `npm ci`, `npm run lint`, `npm test`, and `npm run verify:release` from a clean checkout. The build checks that the bundle avoids Node and Electron runtime imports and produces `main.js`, `manifest.json`, and `styles.css` in `dist/`. Continuous integration runs the portable checks on Windows and Linux.

Open a dedicated vault and run the desktop smoke test with the Obsidian CLI. Test fixture writes go to a loopback server. A connected production account is never needed for the fixture.

## Compatibility checks

- Provider fixtures exercise the identifiers and payload variants supported by the plugin. They cover channel settings validation, multipart upload, several media combinations, scheduled and published status, cancellation, and time-zone conversion. They cannot prove a social account's OAuth scopes or a provider's acceptance of a given media file.
- Live Postiz testing uses a distinct test workspace or an explicitly approved test destination. Record the Postiz version, channel type, auth state, post state, and cleanup result. Include a text provider, a required-video provider, and a provider whose settings require live lookups. A created draft or a queued record is separate evidence from actual platform delivery.
- Install the release in an Obsidian vault on recent iOS and Android versions. Verify initial load and Secret Storage, local autosave after backgrounding, file picker and upload, calendar navigation, scheduling review, and touch access with the keyboard visible. Use a fixture or a test workspace for writes. Browser responsive checks should be recorded separately from a phone-app pass.

## Local evidence for 0.4.0

| Check | Result |
| --- | --- |
| Obsidian developer lint and release manifest | Passed locally |
| Provider/API fixtures | 43 tests across 35 named provider identifiers, a future identifier, and shared API behavior |
| Obsidian 1.15.1 desktop on Windows | Passed draft, uploaded image, generated channel settings, library video, live calendar fixture, schedule, and cancel |
| Obsidian desktop with emulated phone viewport | Passed 390px coarse-pointer targets, drawer, weekly agenda, and shorter viewport |
| Self-hosted Postiz v2.26.0 | X and LinkedIn accounts, settings endpoints, calendar read, and media library read verified with 0.4.0 |
| Real social account writes | Earlier builds verified a LinkedIn draft and an image post scheduled then moved to draft on the self-hosted instance |
| Obsidian on physical iOS and Android | Awaiting verification |
| Other live provider accounts | Awaiting additional connected test channels |

## Community submission

1. Review the license and public source, including screenshots and documentation. Keep API keys, deployment-specific URLs, test vault files, and test records out of the public repository.
2. Create a GitHub release using the manifest version as the tag. Attach `main.js`, `manifest.json`, and `styles.css` from the same verified build. See [Obsidian's submission guide](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin).
3. Use the Obsidian Community directory to add the plugin and resolve automated review findings before publishing the listing.
