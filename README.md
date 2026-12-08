# Postiz Drafts

Write social drafts in Obsidian, attach media, and manage the publishing calendar in Postiz. The plugin discovers channels from your Postiz workspace, including self-hosted instances. This early release is available for desktop, iOS, and Android testing. See [release verification](RELEASE.md) for tested environments.

## Install for testing

Download the release ZIP from [GitHub Releases](https://github.com/MolanoJF/postiz-drafts/releases). To install manually on desktop, extract `main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/postiz-drafts/` in your test vault. On a phone with [Pluscan](https://community.obsidian.md/plugins/pluscan) installed, run **Pluscan: Install from URL** and paste the direct link to the release ZIP. Enable **Postiz Drafts** under **Community plugins**.

## Connect Postiz

1. Connect your accounts in Postiz and obtain a workspace API key.
2. In **Settings → Postiz Drafts**, select the key from Obsidian Secret Storage. For Postiz Cloud, use `https://api.postiz.com/public/v1`. For a self-hosted setup, use its full HTTPS API URL, typically `https://your-instance.example/api/public/v1`.
3. Choose **Test connection**, then open **Postiz Drafts: Open composer** from the command palette.

Obsidian 1.11.4 or later and a Postiz account with public API access are required for network features. Cloud access and some providers may require a paid plan or approved app permissions. Local drafting works offline.

## Write and schedule

- Start a draft, or create one from selected text in a note. Drafts save as Markdown in your configured vault folder.
- Choose accounts in **Accounts**. Each platform inherits Shared copy until edited. Assign media per platform if the same attachments do not suit every channel.
- Open **Post options → Channel settings** to load the live Postiz schema for that account. Use the generated fields for simple values and **Settings JSON** for nested or advanced values. Supported channel tools can look up values such as Pinterest boards, Discord channels, and Reddit flairs.
- Add photos or MP4 video from your device or vault, or reuse files from the Postiz Media Library. Locally imported photos are capped at 20 MiB and MP4 uploads at 64 MiB. Use the Postiz media library for larger files already uploaded there. Postiz and each social account can apply additional limits.
- Use **Schedule** to pick a date and time. The review shows what goes to each account. The date picker uses your device's time zone and the API receives the corresponding UTC instant. For one account at a time, **Use next Postiz slot** can look up an available time.
- Open the arrow beside **Schedule** to send to Postiz as an unscheduled draft instead.
- **Calendar** reads your Postiz workspace's weekly schedule. It shows upcoming posts, published posts, and failures in a wide week grid or a narrow agenda. Select a queued post to move it back to a Postiz draft and cancel its publication. Use **Scheduled** for the next 90 days and **History** for publication activity from the last 30 days while writing.
- On phones, **Publish** shows drafts and publishing activity, and **Scheduled** shows the weekly queue by day. Tap a suggested time to plan a draft. The time is saved with the draft and can be changed when you review it before scheduling.

Channels, schemas, and visibility depend on the connected Postiz instance and the access granted by each platform. Kick supports draft handoff only in this release. To schedule a post to other channels, deselect Kick before opening the scheduling review.

## Data and network use

The plugin sends requests to the Postiz API URL you select. It uses that connection to list your accounts, retrieve channel settings and posting slots, show the workspace calendar, look up channel options when requested, and upload or submit content when you confirm a handoff. Canceling a queued post changes its status through Postiz. There is no plugin telemetry.

The API key stays in Obsidian Secret Storage. Plugin preferences store the secret's name and the API URL. Draft notes store the text and the Postiz receipt and media references after delivery. Those notes and vault media can sync according to your vault's own sync settings. The key may need to be added separately on each device.

The system file picker can read images and videos you explicitly choose outside the vault. Imported files are copied to the `Images` subfolder of the drafts folder. Files from the Postiz Media Library are referenced by ID. Calendar results stay in memory. Opening a published post link opens the URL returned by Postiz.

## Build and install in a test vault

Use Node.js 22.13+ or 24+.

```sh
npm ci
npm run lint
npm test
npm run verify:release
npm run install:test-vault -- "/path/to/test-vault"
```

Enable the plugin in the test vault. Run `npm run test:obsidian` with the Windows desktop app and Obsidian CLI available. Run `npm run test:mobile-layout` in the same vault to check the responsive UI with phone-sized viewport and coarse-pointer emulation. The smoke test accepts `POSTIZ_TEST_VAULT_NAME`, `POSTIZ_TEST_VAULT_PATH`, and `POSTIZ_OBSIDIAN_CLI` for a different test installation. It points the plugin at a loopback fixture for live write tests.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
