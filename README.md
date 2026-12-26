# Label Peek

See a video's YouTube disclosures on its thumbnail before you open it. Label Peek reads the labels supplied by YouTube. A missing badge is inconclusive.

## Load the extension

Use the unpacked browser folder from a **Deploy** workflow artifact, or build from source with Node 22.14+ and pnpm 10.14.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

| Browser | How to load the local build |
| --- | --- |
| [Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) | Open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and choose `dist/chrome`. |
| [Firefox 140+](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) | Open `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on**, and choose `dist/firefox/manifest.json`. Repeat after restarting Firefox. |
| [Safari on macOS](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension) | Enable developer features in **Safari → Settings → Advanced**. In **Developer**, choose **Add Temporary Extension** and select `dist/safari`. Approve the prompt and website access. Safari removes temporary extensions on quit or after 24 hours. |

Disable any older Label Peek extension or userscript. Reload open YouTube tabs after installation. After rebuilding, reload the extension and the affected tabs. Use the browser-specific build folder. The root manifest is a build template.

On macOS, press **Command + Shift + G** in the Firefox file picker and paste the absolute path to the built manifest. For an already loaded extension, use **Reload** in **This Firefox** and refresh the website tabs.

## Test on iPhone and iPad

The Safari build includes both `m.youtube.com` and `www.youtube.com`. Use Safari for YouTube and, optionally, X. The extension only runs on web pages. A link that opens a native app leaves the extension's scope.

1. On a Mac with full Xcode selected and an iOS Simulator runtime installed, install the dependencies as above. Run `pnpm build:ios`. The script generates a fresh Xcode project and builds an unsigned simulator app under `dist/ios.*`. It prints both paths. The Safari ZIP alone cannot be installed on iOS.
2. Boot an iPhone or iPad in Simulator. Run `xcrun simctl install booted "/path/to/Label Peek.app"` with the printed app path. For a physical device, open the printed Xcode project, select your signing team on both targets, choose your device and run the app. Set `BUNDLE_ID` before building to override the development identifier `com.suicalondon.labelpeek`. Keep signing changes outside the generated directory if you need to reuse them.
3. In Settings → Apps → Safari → Extensions, enable Label Peek and allow the YouTube sites. Allow X only if you enable it in Label Peek. Open Safari's page menu to change settings. Use the up and down controls to reorder labels on touchscreens.
4. Test search, a channel page and Shorts on the mobile site. Confirm that labels stay on the thumbnail after rotating and scrolling. Check a matching X preview in another Safari tab, with YouTube still open. Also test denied site access and private browsing.

The PR workflow checks an unsigned simulator build. It does not sign, upload or submit an app. See [Apple's packaging guide](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari) for Xcode requirements.

## Choose your labels

Open **Label Peek** in the toolbar and select YouTube or X. Use the site switch to enable labels. Check the labels you want, then drag rows to set their order. Keyboard users can tab to the move buttons.

New installations use **Icon + text**. Each badge pairs a small white symbol with a short label. The **Style** menu also offers icons only, text only, emoji, or emoji with text. Existing settings are preserved. Select a corner and direction to see the result in the sample below the controls. Reset applies to the selected site. Clear cache affects both sites.

| Icon | YouTube disclosure | Default |
| --- | --- | --- |
| Sparkles | Made with AI or altered or synthetic content | On |
| Dollar sign | Includes paid promotion | On |
| Sound wave | Auto-dubbed | On |
| Camera | Captured with a camera | Off |
| Language code | Original language | On for new settings |

**Original language** shows a code such as `EN`, `JA` or `ZH` in every display style. Hover for the localized language name. The globe in settings controls this label. If a site already has saved preferences, check **Original language** to enable it there.

Only a track YouTube explicitly marks as original qualifies. Many videos, including some with a single audio track, have no such marker. The extension leaves the code out when the data is missing or conflicting. It never guesses from captions, the title or the selected playback language.

Auto-dubbing alone never produces an AI badge. Ordinary ad placements never produce a paid promotion badge. Hover for full labels. Thumbnails remain clickable. The top-left layout moves below YouTube's native New badge. On phones, badges on Shorts also stay clear of the title, view count and menu button. While YouTube plays a preview on a thumbnail, the badges stay readable on top of it and step around its promotion notice, captions, buttons and progress bar. They only hide while its seek picture is in the same spot. On thumbnails narrower than 180 pixels, Label Peek switches to compact symbols to leave room for New and the duration.

YouTube starts enabled. **X is opt-in** and needs permission for `x.com`. Scrolling past a preview can send its video ID to YouTube, even if you never open it. The extension skips direct messages, ambiguous previews, unresolved short links, ads and collection covers. Other websites are outside this version's scope.

If labels are missing on X, turn on X in Label Peek and allow access to `x.com`. Keep a YouTube tab open in the same browsing mode with Label Peek enabled there. Without one, Paid promotion and Original language can still be missing, because YouTube refuses those lookups unless they include a version number that only its own pages contain. If an earlier request failed, wait one minute and reload X. Direct background requests can receive HTTP 403. Label Peek never opens a tab or follows a short link for you.

Center the preview on screen and open **Label Peek → X**. The message under the switch reports the state of that preview. If the link could not be matched, X may have omitted part of the video ID. Label Peek can read a complete address split across hidden text and a visible link, including a separate ellipsis. It skips incomplete or conflicting IDs. The popup reads a local status only. It does not receive the URL, post text or video ID.

## Data and limits

- Label Peek runs entirely in the browser. A lookup sends a video ID, client parameters and a field selection to YouTube. When a YouTube tab checks Paid promotion or Original language, it also sends the version number of YouTube's video player, which it reads from that page. YouTube can observe the IP address, time and browser-generated headers. Label Peek omits cookies and referrers, rejects redirects and requests no HTTP caching. It sends no post text, source URLs or analytics. It never starts playback or follows short links.
- A website can read badges displayed on its own page. Label Peek keeps hidden label values and rendering signatures out of the page. On browsers that support [storage access levels](https://developer.chrome.com/docs/extensions/reference/api/storage), it also limits direct local storage access to trusted extension contexts.
- A visible page checks cards within 120 px of the viewport. A tab runs up to two requests at once. Each request times out after eight seconds. A rejection (403), rate limit (429) or server error pauses fresh requests for one minute.
- X uses shared results first. For missing data it looks for a YouTube tab that can make the request: one that is already open and loaded, in the same browsing mode (regular or private), while Label Peek is on for YouTube with at least one label selected. If such a tab exists but does not respond, that lookup ends. If there is none, the extension background contacts YouTube directly. A rejection ends that lookup. No tab is opened automatically.
- A direct background request can carry the extension's ID in its `Origin` header, such as `chrome-extension://…`. YouTube could use the ID to connect lookups made at different times or from different networks. In Chrome, the ID of an unpacked extension comes from its folder path, so it usually differs between installations and stays the same until the folder moves. Clearing the cache or using a private window does not change it. The request does not contain the path itself. Requests made by a YouTube tab carry YouTube's own address instead. Keeping a YouTube tab open makes direct requests less likely but does not rule them out: the browser may unload the tab, or the tab may not meet the conditions above. To avoid direct requests, turn X off.
- Regular browsing keeps up to 5,000 video IDs, disclosure results and timestamps in local extension storage. Anyone with access to this storage may see which previews appeared. Each positive result expires after seven days, a negative after one day and a failure after one minute. A single [browser alarm](https://developer.chrome.com/docs/extensions/reference/api/alarms) contains an expiry time and no video IDs. Cleanup runs on wake and startup. The browser can delay deletion while closed or asleep. Expired fields are never reused.
- If you allow private browsing, its lookup data, pending work and rate limits stay in separate memory. The extension writes no private lookup data to disk. Closing the last private window or unloading the background process drops private results. Site preferences and label order are shared and saved normally. This setting covers Label Peek's own storage. Browser history, operating system storage and YouTube's records are outside its control.
- **Clear cache** removes results on both sites and clears badges on open pages. Visible previews stay cleared until they leave the monitored area or the page reloads. Your settings and an active rate limit are preserved. Disabling X stops queued checks and discards late results. A request that has already reached YouTube cannot be recalled.
- If you used an earlier build in private windows, use **Clear cache** once after updating. Old entries have no browsing-mode marker, so clearing them also removes regular results.
- Original language and paid promotion share a player metadata request. The request includes only missing fields for the enabled options. The cache stores the language tag without retaining the list of audio tracks.
- The current provider depends on undocumented YouTube web interfaces. Access may fail or change. Review [YouTube's terms](https://www.youtube.com/static?template=terms) and [developer policies](https://developers.google.com/youtube/terms/developer-policies) before relying on it. Local installation grants no additional API rights.

## Development and checks

```sh
pnpm exec playwright install chromium
pnpm check
pnpm test:live
```

`pnpm check` runs the TypeScript compiler, Vite build, Vitest and Playwright. Chromium tests use isolated profiles and offline responses. X tests pre-grant host access in a temporary copy to bypass the native permission dialog during automation. The actual builds keep X optional.

`pnpm test:live` is separate because it contacts YouTube. It builds the extension and looks up one public video per label, signed out, in a temporary Chromium profile. It fails if a badge does not appear, and says why. If YouTube refused the lookup, it prints YouTube's reason. If the video no longer has the label, replace it in [tests/live/videos.json](tests/live/videos.json), unless its page still shows the label. In that case YouTube has changed its answers and the extension needs an update.

Run `pnpm test:live` by hand from a normal connection, for example before a release. No workflow runs it, because YouTube refused the lookups when it was tried on GitHub-hosted machines in December 2026.

- Change the export in [src/providers/index.ts](src/providers/index.ts) to swap the provider. Implement [Provider](src/providers/types.ts) with a lookup per video, label group and requested labels. Return true for a confirmed disclosure, a BCP 47 tag for a confirmed original language, false for a checked absence and omit unverified labels. Review permissions and cache compatibility if the data source changes.
- [CI](.github/workflows/ci.yml) runs when a pull request opens, reopens or receives new commits. Changes to `main` go through a pull request and must pass the **check** job. The repository owner handles merges.
- [Deploy](.github/workflows/deploy.yml) builds the merged revision only when a PR merges into `main`. Download **label-peek-chrome**, **label-peek-firefox** and **label-peek-safari** under the run's **Artifacts**. Closing without merging or pushing directly to `main` uploads nothing. The workflow creates no public releases and publishes to no stores.

### Validation limits

Automated browser tests use Chromium and, except for `pnpm test:live`, simulated responses. Manual checks covered Firefox private windows and Apple's WebKit extension framework. Paid promotion and Original language were checked with live YouTube on its desktop site, on its mobile site in Chromium and WebKit, and for a sample X post through a YouTube tab. They have not been checked in Safari on iOS or on the real x.com. Badges on playing previews were checked with live YouTube, signed out, in Chromium and WebKit on the desktop and mobile sites, and in Firefox on the desktop site. Badges on Shorts marked New were checked in Chromium and WebKit on the mobile site. Neither has been checked on a real iPhone or on signed-in feeds. Safari itself and native X permission prompts need further testing. Site markup and YouTube responses can change, and a successful response can still omit individual disclosures.

## License and credits

Label Peek's source code and documentation are available under the [MIT License](LICENSE). Each browser package includes a copy of the license.

The [X preview script](https://greasyfork.org/en/scripts/612036-x-badge-ai-generated-youtube-videos/code) informed the link-matching approach. The sample thumbnail uses a [mountain photograph by Tomas Trajan](https://unsplash.com/photos/lone-hiker-stands-on-a-rocky-mountain-ridge-at-sunset-6YV8BWSqhL0), bundled locally under the [Unsplash License](https://unsplash.com/license). Its badges illustrate your settings.
