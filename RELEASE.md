# Release verification

## Local checks

Run `npm ci`, `npm run lint`, `npm test`, and `npm run verify:release` from a clean checkout. The build checks that the bundle avoids Node and Electron runtime imports and produces `main.js`, `manifest.json`, and `styles.css` in `dist/`. Continuous integration runs the portable checks on Windows and Linux.

Open a dedicated vault and run the desktop smoke test with the Obsidian CLI. Test fixture writes go to a loopback server. A connected production account is never needed for the fixture.

## Compatibility checks

- Provider fixtures cover channel settings validation, multipart upload, several media combinations, scheduled and published status, cancellation, and time-zone conversion. The Postiz container test sends plugin-generated payloads through the real public controller and validators with synthetic accounts and a stubbed database write. Live provider checks verify OAuth scopes, media delivery, and actual publication.
- Live Postiz testing uses a distinct test workspace or an explicitly approved test destination. Record the Postiz version, channel type, auth state, post state, and cleanup result. Include a text provider, a required-video provider, and a provider whose settings require live lookups. A created draft or a queued record is separate evidence from actual platform delivery.
- Install the release in an Obsidian vault on recent iOS and Android versions. Verify initial load and Secret Storage, local autosave after backgrounding, file picker and upload, calendar navigation, scheduling review, and touch access with the keyboard visible. Use a fixture or a test workspace for writes. Browser responsive checks should be recorded separately from a phone-app pass.

## Local evidence for 0.4.0

| Check | Result |
| --- | --- |
| Obsidian developer lint and release manifest | Passed locally |
| Provider/API fixtures | 44 tests across 35 named provider identifiers, a future identifier, and shared API behavior |
| Obsidian 1.15.1 desktop on Windows | Passed draft, uploaded image, generated channel settings, library video, live calendar fixture, schedule, and cancel |
| Obsidian desktop with emulated phone viewport | Passed 390px coarse-pointer targets, drawer, weekly agenda, and shorter viewport |
| Self-hosted Postiz v2.26.0 | X and LinkedIn accounts, settings endpoints, calendar read, and media library read verified with 0.4.0 |
| Postiz v2.26.0 container contract | All 35 drafts and 34 schedules accepted. Kick scheduling blocked by the server's empty settings validator. |
| Real social account writes | Earlier builds verified a LinkedIn draft and an image post scheduled then moved to draft on the self-hosted instance |
| Obsidian on physical iOS and Android | iPhone installation and HTTPS fixture connection confirmed. Native Android verification is pending. |
| Other live provider accounts | Awaiting additional connected test channels |

## Keyboard fix in 0.4.1

The iPhone test exposed an editor that vanished while the keyboard was open. The mobile writing pane now uses one scroll container and adjusts to the visible viewport while a draft field has focus. The Windows Obsidian test verified that the focused editor remains visible with 116 CSS pixels left in the pane and expands again when focus leaves. The desktop draft, media, and scheduling smoke test also passed. The iPhone retest of the updated build is pending.

## Phone publishing layout in 0.5.0

The phone flow has a publishing home, a scheduled agenda grouped by day, and a separate composer. The phone-sized Obsidian test covers navigation, touch targets, the weekly agenda, saving and reopening a planned draft, and keeping the editor visible above the simulated keyboard. The native iPhone retest is pending.

## Obsidian mobile controls in 0.5.1

The iPhone test showed the keyboard leaving the composer action row over the draft and Obsidian's navigation bar covering the status. The editor and preview now scroll between the composer header and action row. The viewport calculation reserves space for visible Obsidian controls and responds to the host's keyboard height. The phone-sized Obsidian test covers the bottom bar, keyboard opening and dismissal, long drafts, and the last line of a scrollable preview. The updated layout was confirmed in the native iPhone app.

## Remaining release checks

The 0.5.1 archive matches a clean checkout build byte for byte. Lint, all 44 tests, and release asset verification passed. The Obsidian directory snapshot on 2026-12-08 had no conflicting plugin ID or name.

1. Verify the Postiz provider contract against the latest supported Postiz image in isolation. The Kick fix candidate removes the empty DTO registration from the Kick provider. Verify a scheduled Kick payload against a build with the upstream fix.
2. Run Obsidian natively on Android and verify vault install, Secret Storage, autosave, media picker, keyboard layout, and the scheduling round trip. The iPhone layout passed on-device. The iPhone image upload, schedule, and cancellation round trip still needs direct evidence. Verify the manifest's declared minimum Obsidian version before submission.
3. Verify live delivery in approved test accounts. Cover text, image upload, required video, and an integration that depends on channel-specific lookups. Record the provider, media type, Postiz version, and final platform outcome.
4. Review the public repository contents and publish the tested assets after approval. Keep the provider contract results and device evidence with the release notes.

## Postiz container contract

Use a locally available Postiz image and keep the container disconnected from your production service. This PowerShell example uses a temporary catalog and runs the controller with no database or OAuth credentials. The command exits nonzero if a payload fails, including the known Kick scheduling rejection.

```powershell
$postizImage = 'ghcr.io/gitroomhq/postiz-app:v2.26.0'
$postizCatalog = Join-Path ([IO.Path]::GetTempPath()) 'postiz-contract-catalog.json'
$postizArgs = @('run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--read-only', '--entrypoint', 'node', $postizImage, '-')
$catalogJson = Get-Content -Raw tests/postiz-contract.cjs | docker @postizArgs
if ($LASTEXITCODE -ne 0) { throw 'Postiz capability discovery failed.' }
[IO.File]::WriteAllText($postizCatalog, [string]$catalogJson)
node tests/postiz-contract-payloads.mjs $postizCatalog | docker @postizArgs
```

The upstream Kick provider exposes a settings class with no validation metadata. Postiz v2.26.0 accepts drafts for Kick and rejects scheduling before creating any posts. The plugin surfaces that failure and keeps the draft editable. Removing the optional empty DTO from the provider in an isolated diagnostic run made all 70 payloads pass. The distributed Postiz image still needs an upstream fix. [Kick settings class in Postiz](https://github.com/gitroomhq/postiz-app/blob/v2.26.0/libraries/nestjs-libraries/src/dtos/posts/providers-settings/kick.dto.ts)

## Community submission

1. Review the license and public source, including screenshots and documentation. Keep API keys, deployment-specific URLs, test vault files, and test records out of the public repository.
2. Create a GitHub release using the manifest version as the tag. Attach `main.js`, `manifest.json`, and `styles.css` from the same verified build. See [Obsidian's submission guide](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin).
3. Use the Obsidian Community directory to add the plugin and resolve automated review findings before publishing the listing.
