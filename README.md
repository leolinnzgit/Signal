# Signal

![Signal — Stay current on what matters](public/og.png)

Signal is a self-hosted personal news monitor that turns the topics and
publishers you trust into one focused briefing. It collects stories from
multiple sources, refreshes each topic independently, tracks what you have
read, and keeps useful context such as market prices and local weather close
at hand.

The primary application is a React client backed by ASP.NET Core, SQLite, and
ASP.NET Core Identity. It is designed to run locally during development and on
IIS for a persistent personal deployment.

## Highlights

- Follow any number of topics and move quickly to the next unread topic using
  a floating navigation bar with previous topic, next unread, back-to-top,
  and add-topic shortcuts that can be switched between sides of the viewport.
- Collect stories from Google News, GDELT, and up to 100 custom RSS or Atom
  publisher feeds with source-balanced selection that prevents aggregators
  from crowding out direct publisher content.
- Deduplicate feeds and articles before they enter the briefing.
- Refresh topics on independent schedules from 5 minutes to 8 hours, or
  refresh them manually.
- Receive Web Push notifications when scheduled refreshes find new stories,
  and see unread counts on the OS app badge.
  In Settings, **Show each news title** is on by default and sends a separate
  notification with each new story's title, publisher, and a short summary from
  the news feed when available (up to 180 characters). Turn it off for topic
  summaries. This preference applies to all notification-enabled devices on
  your account; notification permission is still enabled separately per device.
- Store article history in SQLite with topic and source filters, pagination,
  and multi-term full text search accessible from the search icon.
- Bookmark stories indefinitely while automatically purging unbookmarked
  history on a configurable schedule (from 1 day to 1 year).
- Track read status and show unread indicators whenever a topic receives new
  stories.
- Play unread headlines across all topics or start a random headline briefing with
  the floating play button. The full-screen, title-only briefing shows each title
  for at least six seconds, with pause, previous/next, shuffle, and speed controls.
  Random briefings compile recent headlines across followed topics without duplicating
  stories, streaming audio clips progressively so listening begins immediately before
  the entire batch finishes cloud speech preparation. Read-aloud is on by default in supported
  browsers and finishes each title before advancing; the voice toggle mutes it.
  Automatic voice selection prefers voices labelled Natural, Neural, Enhanced,
  Premium, or Google when available, with a relaxed default speaking speed and
  a brief pause between titles. Choose a reading voice and speaking speed in
  the player; choices are remembered on that device, with a voice saved for each language.
  Pause also pauses speech, and skipping or closing stops it. Displayed
  headlines are marked as read; closing early leaves unseen stories unread.
  Choose a headline to jump to a story and pause playback. **Read article** opens
  Signal Reader, **Open original** opens the publisher in a new tab and pauses
  the briefing, and **Back to news** returns to the feed at any time.
  **Read full news aloud** pauses headline playback, opens the article reader,
  and prepares the article title and all available extracted paragraphs with
  the server's female voices. The reader also has this button for articles opened
  from the feed. Full article audio has play/pause, seeking, speaking speed,
  lock-screen media controls and separate English and Chinese reading voice
  selectors. Available server voices
  show their names, gender and language; choices are saved on the device and
  shared with screen-off headline audio. Changing a voice prepares a new
  recording from the current article section or headline. Automatic selection
  still prefers female voices if a saved voice is no longer installed.
  Tap Play if the browser blocks automatic playback.
  Closing the reader cancels preparation and stops its narration. Publishers that
  block extraction show an explanation and a link to read the original article.
  With voice on, narration continues when you switch tabs, minimize the
  browser, or minimize the player window into the floating dock at the bottom
  of the screen. Pressing the browser or system Back button returns cleanly to
  the previous view without interrupting playback unexpectedly. Muted playback
  pauses while hidden, and manual Pause always applies.
  On PC, playback opens in a windowed player. Choose **Full screen** to expand it,
  and **Exit full screen** to return to the window without interrupting audio.
  Leaving native fullscreen keeps the briefing running; use **Close** or
  **Back to news** to end playback.
  For screen-off listening, choose **Screen-off audio**, wait for the entire
  recording to be prepared, and tap **Play** before locking the device. Signal
  opens this mode by default in the installed Android app. On Samsung phones,
  check **Settings → Battery → Background usage limits** if recorded audio
  stops after pressing Home; exclude Signal (or its installing browser) from
  sleeping apps. The player includes a link to Samsung's guidance.
  Signal creates one continuous audio track with English and Chinese voices installed
  on the Windows server, preferring female voices in both languages and including
  the pauses between headlines. Supported
  browsers expose lock-screen play/pause and headline navigation controls.
  **Preview voice** plays a short sample of the selected English or Chinese
  voice before a reading. Previewing pauses current narration; switching voices
  or closing the reader cancels the sample. Samples reuse the private clip cache.
  This mode uses the server's voices; **Use browser voice** returns to the usual
  voice picker. Ready recordings and playback positions are kept in this app
  session when a reader or player closes. Returning to the same reading reuses
  its audio; remaining unread headlines can reuse clips from a previous queue.
  The cache holds at most 96 MiB of source WAV data and 512 clips, with least-used
  clips removed first, and clears on sign-out or a page reload. Changed text,
  voices, language or headline interval require matching new audio. Long briefings are prepared in small batches,
  with progress shown, then joined into one recording before playback. There is
  no 200-headline limit on the briefing. Preparation requires Windows server
  speech voices. Individual narration clips are cached privately on the server
  in `App_Data/HeadlineAudioClips` for seven days, with a 256 MiB cache limit.
  Repeat headlines reuse their clips across briefings and display intervals.
  Recordings use HTTP Brotli/gzip compression to reduce download time, including
  the silent gaps. New headlines still require speech preparation; these Windows
  voices are older speech voices rather than modern neural narration.
  Speech generation uses native Windows SAPI on a dedicated STA thread in a
  disposable child process with a 45-second deadline
  per batch. Closing preparation cancels that worker, and a timeout releases the
  queue for later attempts. A startup check verifies a full 50-headline English/Chinese batch and records synthesis
  results privately in `App_Data/headline-audio-health.json` under the server's
  actual account.
  On IIS, Windows may restrict the profile's `Speech_OneCore/Isolated` registry
  key to interactive users. If the private startup check reports a registry
  error, run `scripts/Repair-SignalSpeechProfile.ps1 -Permission FullControl -VerifyProductionAudio`
  once from elevated Windows PowerShell. The script backs up the original permissions
  and grants only the specified pool full access to that single key in its own
  loaded user profile. It temporarily takes ownership to update the permissions
  and restores the original owner. It restarts that pool and tests production audio;
  a failed test restores the permissions from before the repair attempt.
  Phone screen-lock and background playback depend on the browser and operating
  system keeping the page active; browser speech cannot guarantee uninterrupted
  playback when the page is suspended.
- Read supported articles inside Signal, with an automatic fallback to the
  publisher's original page when extraction is blocked or paywalled.
- Display feed images when publishers provide them.
- Discuss articles with other Signal users through per-article comment
  threads and a site-wide latest-comments feed, with direct threaded replies
  and full discussions displayed directly below stories in Signal Reader.
- Share stories via public hosted links with optional Azure audio narration.
  Recipients can read and listen without an account and participate in story
  discussions with an optional guest name or anonymously. Re-sharing updates
  summary-only pages to full article text in place when available, preserving
  URLs and existing comments.
- Find friends by email, send and accept friend requests, and see real-time
  online presence.
- Send direct messages to friends with an emoji picker, paginated message
  history, a Web Audio chime on incoming messages, and a minimizable floating
  chat dock.
- Share stories directly to a friend's conversation. If the friend is
  offline, Signal automatically sends an email notification.
- Upload a profile photo or capture one from a device camera, with
  client-side square crop to 512×512 JPEG and server-side binary validation.
- Suggest publishers and current Google Trends from up to 20 English- and
  Mandarin-speaking regions with configurable trend counts per region.
- Show current market pricing for matching topics, with manual ticker
  overrides, including qualified NZX symbols such as `AIR:NZX`.
- Show current conditions and a seven-day forecast for a weather location
  searched by city or region worldwide, or from device GPS.
  In the phone/web app, device coordinates resolve to a town such as Hamilton
  through the configured Azure Maps service; unavailable town lookups retain
  **Current location** while the forecast still loads. See [weather location](docs/weather-location.md).
  When Azure Maps is configured, Signal also shows UV index, air quality,
  minute-by-minute two-hour precipitation alerts and timeline bars, and a
  **Live radar** shortcut that opens the map with precipitation radar and
  infrared cloud overlays.
- Open the **Settings** gear at the top right for separate **Briefing**, **Display**,
  and **Notifications** preferences. Topic and source management stay in the main controls.
- Enable **Disaster alerts** under **Settings → Notifications** for this device (or `#disaster-alerts`).
  Choose earthquakes, floods, tropical cyclones, wildfires, volcanic activity, and droughts;
  all six are selected by default. Existing earthquake settings retain their distance,
  magnitude, voice choice, device registration, and seen-event history. Reopen Signal
  once after updating to save the expanded disaster preferences for background monitoring.
  Signal refreshes GPS and checks every minute using [GeoNet](https://api.geonet.org.nz/)
  for NZ earthquakes, [USGS](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php)
  elsewhere, and [GDACS](https://www.gdacs.org/feed_reference.aspx) for the other disasters.
  Choose a radius (50–1000 km; default 300 km), earthquake magnitude (2–7; default 4),
  and GDACS alert level (all green/orange/red, orange and red, or red only).
  Earthquakes must be new within 15 minutes and after monitoring was enabled. GDACS
  reports must have been updated within 24 hours, including long-running disasters
  that began earlier. Each episode and alert level is announced once; a new episode
  or changed level can produce another alert. GDACS data shares a six-minute cache.
  Distance refers to the source's reported point, not an affected boundary.
  Each report opens a full-screen alert above news, players, and Settings. Earthquakes
  show magnitude and depth; other hazards show their GDACS level and report details.
  Multiple reports queue; dismiss an alert to stop its voice and view the next one.
  Displayed reports stay deduplicated after reload. Use **Preview type** and
  **Preview full-screen alert** to try a marked example of any type without monitoring.
  Choose **View on map** in an alert or **View disaster map** in Settings (or `#disaster-map`;
  the existing `#earthquake-map` link also works) to open the Disaster Map. It combines
  GeoNet/USGS earthquake reports with [GDACS](https://www.gdacs.org/feed_reference.aspx)
  global reports updated in the past week: floods, tropical cyclones, wildfires,
  volcanoes, and droughts. Toggle individual hazard types, filter earthquake magnitude,
  select a marker or report to see source details, report dates, distance when a location
  is available, and the source report link. GDACS reports show their green/orange/red
  alert level; earthquake reports show magnitude and depth. The earthquake source
  selector and magnitude filters apply only to earthquakes.
  Feeds refresh every minute while the map is open; GDACS requests share a six-minute
  server cache. Each source can fail independently, with an explicit warning and retry.
  Configure Azure Maps with `Configure Signal Maps.cmd` for street, night, and satellite
  maps, plus live precipitation radar and infrared cloud overlays. If mapping is unavailable, a global coordinate overview plots actual locations.
  Pins indicate reported locations, not flood extents, affected boundaries, or evacuation
  zones. Coverage is incomplete and reports can be delayed; follow local authorities.
  Voice uses the existing server-side Azure Speech integration and your saved
  English reading voice (or the configured default neural voice). Azure API keys
  stay on the server. Voice requires the app to remain open and may require
  tapping **Read alert**; a blocked attempt reuses its prepared audio on the next tap.
  Azure failures keep the visual alert and show a retry message.
  Enable **Phone notifications & app badge** to also receive Web Push while closed;
  these use the phone's normal notification sound. The server uses this device's
  last known location for up to 24 hours. Reopen
  Signal to refresh GPS after travelling. Weather locations are independent.
  Disabling disaster alerts removes the device's saved location; expired device
  registrations are removed after seven days. Feed failures are shown and retried;
  reports can arrive late or be revised. This is reporting after detection,
  not an early-warning or evacuation service.
- Display a secondary time zone clock searched from cities worldwide via
  Open-Meteo geocoding.
- Send a formatted email briefing after scheduled refreshes.
- Adjust story and topic heading sizes, independently toggle pinned topic and
  source filter visibility, switch between light and dark themes, and install
  Signal as a progressive web app with platform-specific installation help.
- Automatically detect new deployments and reload the client.
- Protect each account with confirmed email, secure cookies, CSRF protection,
  password reset, login lockout, rate-limited account endpoints, and optional
  Google account sign-in with password linking.

## Hands-free hand and eye gestures

Tap the floating **hand button** at the bottom right of the feed, headline player,
or article reader to directly toggle the camera on/off or open the guide. Tap
**Start gestures** and allow the front camera; the guide closes and gestures
control Signal. **Practise gestures** is an optional mode that recognises gestures
without changing the app. Turn off **Practice only** and close the guide when ready.
The button shows a green dot while the camera is on; tap it to toggle the camera
or reopen the guide.
The small live preview shows **Hand detected**, **No hand in view**, or
**Show just one hand**, with green dots over tracked hand landmarks. The preview
can be hidden in the guide. **Use gestures now** leaves practice and closes the guide.
Opening the guide does not suspend gestures. Only the explicit **Practice only**
option prevents recognised gestures from changing Signal.

Rest the phone on a stand in good light and show one whole hand to the camera.
In the news feed, swipe an open hand left/right for the next/previous followed
topic, including when starting from All topics. Move about one palm's width and
keep the hand inside the preview; no stationary hold is needed before a swipe.
Motion tracking tolerates slower phone frames and brief palm-classifier dropouts.
In a reader or player, swipes
move between stories or headlines. Move the hand up/down to scroll, hold a palm
still for about one second to pause, hold a fist
briefly to resume, and hold a thumbs-up to save the current article. To select,
point your index finger until the on-screen dot outlines a reading button or
story, then pinch thumb and index finger together. Release or lower the hand
briefly between commands. Existing bookmarks remain saved.

Camera frames are processed locally by a worker using the bundled MediaPipe
model and WASM files. Video is neither uploaded nor recorded. Camera use is
optional, consumes extra battery, requires HTTPS (or localhost), and ends when
Signal becomes hidden, is closed, or **Stop camera** is pressed. It never starts
automatically. Audio may require an on-screen Play tap before gestures can resume
it. Other pop-up windows suspend reading gestures. Lighting, hand visibility and
browser performance affect recognition; the normal touch controls remain usable.

For eye and head controls, open the floating guide and select **Eye winks, blink & head turns**.
You can switch between eye and hand controls at any time, and toggle **Show camera preview**
(or tap **Hide preview** on the floating monitor) to hide the live video box while keeping
controls active. Choose **Practise gestures** to learn first.
Look at the camera with both eyes open until **Eyes ready** appears. Nod your
head up and down to play or pause audio playback. Turn your head slightly right
for the next topic/story/headline or left for the previous one, then return your
head to the centre. You can also wink your right eye for next, wink your left eye
for previous, or blink both eyes deliberately (for about a quarter-second or longer)
for the next topic in the news feed or to pause/resume narration or headline playback
when one is open. Eye closures confirm after reopening both eyes.
Thresholds adapt to each eye's normal open reading (for example when looking
down at a phone), and a wink still counts if the other eye squints slightly.
Quick involuntary blinks are ignored; closures longer than 3 seconds, lost face
tracking, multiple faces and processing gaps over 1 second cancel the command. Wait for
**Eyes ready** between commands. The preview includes left/right eye-closure
meters and recognition instructions. Turn off **Practice only** to control Signal.
Glasses, reflections and lighting affect recognition. Audio may still need a
Play tap. Eye frames and expression scores remain on the device and are not saved.

## Technology

| Area | Implementation |
| --- | --- |
| Client | React 19, TypeScript, Vite |
| Server | ASP.NET Core 10 |
| Authentication | ASP.NET Core Identity |
| Data | Entity Framework Core and SQLite |
| News | Google News, GDELT, RSS, and Atom |
| Market data | Twelve Data |
| Weather & Clocks | Open-Meteo weather and geocoding APIs |
| Push notifications | VAPID Web Push (RFC 8291/8292) and OS App Badging API |
| Social & Messaging | Direct messages, friend relationships, presence, and comments |
| Email | Gmail API OAuth, SMTP, or local mail-drop |
| Hosting | IIS with optional Tailscale Funnel access |
| Installability | Web app manifest and service worker |

### Additional Azure AI capabilities

- **Word Lookup pronunciation & NZ/ticker SSML lexicon**: Highlight any word or phrase in the feed or reader to hear Azure Neural English or Mandarin pronunciation (with browser speech fallback), and all Azure Speech briefings apply an NZ/Māori & financial ticker SSML pronunciation lexicon (`RBNZ`, `NZX`, `NVDA`, `Whangārei`, `Aotearoa`, `Kāinga Ora`, etc.).
- **Semantic bookmark archive search**: When `CortexNews` Azure AI Search is configured, Signal uses a second Free-tier index (`signal-bookmarks-v1`) with local ONNX embeddings to search each user's bookmarked stories inside Signal Cortex and show **Related saved stories** in Reader coverage (falling back to local archive ranking when unconfigured).
- **Aspect-level Opinion Mining & Wikipedia Entity Linking**: Reader story analysis extracts target-level sentiment pills alongside Wikipedia links for disambiguated entities using the configured `AzureLanguage` resource.
- **Prompt Shields & profile photo moderation**: When `AzureContentSafety` is configured, Signal Bot and Product Watch screen prompts and scraped snippets with Prompt Shields, and profile photo uploads are screened before saving.
- **PDF reading in Signal Reader**: Configure `AzureDocumentIntelligence` with `Configure Signal Document Intelligence.cmd` (Free F0 tier supports up to 4 MB PDFs) to extract paragraphs and tables from linked PDFs inside Signal Reader.

## Repository layout

```text
iis-client/                         React client used by the IIS application
Signal.Server/                      ASP.NET Core API, scheduler, and web host
Signal.Server.TopicMatcher.Tests/   Server-side integration and unit tests
Signal.GmailSetup/                  Windows Gmail OAuth setup utility
public/                             Shared images, icons, manifest, service worker
tests/                              Client unit and rendered HTML tests
scripts/                            Configuration, watchdog, host relocation, and maintenance scripts
work/                               IIS deployment, backup, and operational scripts
build/                              Build plugins for earlier Sites/Vinext platform
app/                                Earlier OpenAI Sites/Vinext implementation
```

## Requirements

- Node.js 22.13 or newer
- npm
- .NET 10 SDK
- For IIS deployment: IIS and the .NET 10 Hosting Bundle
- Optional: a Twelve Data API key for stock quotes
- Optional: a Google OAuth desktop client with the Gmail API enabled, or an
  SMTP account, for real email delivery
- Optional: a Google OAuth **Web application** client for Google account sign-in

## Run locally

Install dependencies, build the React client, and start the server:

```powershell
npm install
npm run iis:client:build
npm run iis:server
```

Open <http://127.0.0.1:5168>.

The SQLite database, data-protection keys, and development mail are created
under `Signal.Server/App_Data`. Account emails use the local mail-drop by
default, so confirmation and password-reset messages can be tested without
configuring an external email provider.

### Client hot reload

Keep the server running in one terminal:

```powershell
npm run iis:server
```

Start Vite in another terminal:

```powershell
npm run iis:client:dev
```

Open <http://127.0.0.1:3000>. Vite proxies `/api` requests to the ASP.NET Core
server on port `5168`.

## Configuration

ASP.NET Core configuration can be supplied through `appsettings.json`, user
secrets during development, or environment variables in production. Do not
commit API keys, OAuth credentials, passwords, SQLite databases, or generated
data-protection keys.

### Market pricing

Set a Twelve Data API key to enable automatic stock matching and quotes:

```powershell
dotnet user-secrets --project Signal.Server set "MarketData:ApiKey" "YOUR_API_KEY"
```

For IIS, configure the equivalent `MarketData__ApiKey` environment variable on
the application pool and recycle the pool.

Signal supports exchange-qualified ticker overrides using
`SYMBOL:EXCHANGE`. For New Zealand Exchange listings, use the `NZX` exchange
code—for example, `AIR:NZX`, `SPK:NZX`, or `FBU:NZX`. The Twelve Data `XNZE`
market identifier is accepted and normalized to `NZX`.

Twelve Data currently makes NZX prices available on its Pro and Venture plans
or higher. Signal identifies valid NZX tickers on lower plans and reports this
provider requirement explicitly instead of treating the ticker as invalid.

### Paid API usage limits

Signal caps outbound requests to paid APIs per provider per minute and per UTC day. The daily
limits persist in `App_Data/paid-api-usage.db` across IIS restarts. Requests with
bodies also have per-request and daily volume limits. Speech synthesis counts
generated SSML characters conservatively, and paid model responses have separate
per-request token ceilings. Cached results consume no outbound allowance.

Set overrides in `appsettings.Production.json` under
`PaidApiLimits:<provider>:RequestsPerMinute`, `RequestsPerDay`, `UnitsPerDay`,
or `MaxRequestBytes`. Providers are `SpeechSynthesis`, `SpeechTranscription`,
`Language`, `Translator`, `Maps`, `MapRendering`, `Foundry`, `MarketData`,
`Vision`, `ContentSafety`, `DocumentIntelligence`, and `Search`. Daily units
are SSML characters for synthesis and request-body bytes for other services.
Set a request count to `0` to block paid calls to that provider. Provider invoices
depend on the configured plan and the operations used.

For verified Azure F0 resources, set `Speech:FreeTier` or `AzureTranslator:FreeTier`
to `true`. The Speech setting covers synthesis and transcription. For another
provider with a verified free-only plan, set `PaidApiLimits:<provider>:FreeTier`
to `true`. Free tiers follow the provider's own quotas. Per-request payload limits
and feature access checks still apply.

Device town names and automatic article location lookup are off by default.
See [device weather location](docs/weather-location.md) for the settings.

### Paid API access

Set `PaidApiAccess:AdministratorUserId` in the IIS production configuration to
the existing, verified administrator account's Signal user ID. In **Account
Settings → Paid API access**, enter a verified account's email, choose its paid
features and save. Editing an account replaces its selected features. Any
existing all-feature grant continues to work until edited or revoked.

Set `AzureTranslator:FreeTier` to `true` only for a verified Azure Translator
F0 resource. Signed-in accounts can then use it without a grant. The AI lookup
and translation fallback has a separate grant from Signal Bot and Product Watch
AI. When F0 is exhausted, accounts without fallback permission see a quota
message. Signal checks access on outbound calls, including background jobs, and
shares each paid provider's usage allowance across accounts.

### Google account sign-in

Google sign-in uses a separate OAuth client of type **Web application**. The
registered redirect URI for the public Signal site is:

```text
https://signal.tail445c22.ts.net/signin-google
```

The public client ID is stored in `Signal.Server/appsettings.json`. Keep the
client secret outside Git. After deploying, run `Configure Signal Google
Login.cmd` on the IIS machine and paste the client secret into its hidden
prompt. The script stores it only in the preserved IIS
`appsettings.Production.json` file and restarts Signal.

Existing password accounts must sign in first and use **Connect Google** in
Account settings. Signal deliberately does not link accounts solely because
their email addresses match. Accounts created via Google sign-in can also set
an account password in settings to enable direct password login.

### Gmail API OAuth

Signal can send confirmation, password-reset, and refreshed-briefing emails
through the Gmail API without storing a Gmail password.

Build the Windows setup utility:

```powershell
npm run gmail:setup:build
```

The utility expects a Google OAuth client JSON file of type **Desktop app**. It
uses a loopback browser authorization flow, requests Gmail send-only access,
sends a test message, and stores the refresh token encrypted with the same
machine-protected ASP.NET Core Data Protection keys used by Signal.

To launch the setup utility easily on Windows, run `Configure Signal Gmail.cmd`
with the path to your client secret JSON file:

```cmd
"Configure Signal Gmail.cmd" "C:\path\to\client_secret.json"
```

The included setup utility is intended for an IIS installation at
`C:\sites\SignalHost`. Its generated credential file belongs in `App_Data` and
must never be committed.

### SMTP

SMTP remains available for providers that support a password or API key.
Configure these IIS application-pool environment variables:

```text
Smtp__Mode=Smtp
Smtp__Host=smtp.example.com
Smtp__Port=587
Smtp__EnableSsl=true
Smtp__Username=your-address@example.com
Smtp__AppPassword=your-provider-secret
Smtp__FromAddress=your-address@example.com
Smtp__FromName=Signal
```

For Gmail accounts using an App Password, helper scripts are provided in `work/`:
- `work/configure-signal-gmail.ps1` (command line)
- `work/configure-signal-gmail-gui.ps1` (Windows graphical interface)

Recycle the application pool after changing its environment variables.

## Topic date search and API access

Select a followed topic on the news page, choose **Date range**, and enter a
start and end date. Signal searches your enabled news sources across those dates
in your browser’s time zone. Found stories are added to Article history and can
be bookmarked. Use **Clear dates** to return to the latest coverage.

To query the News API from a script, open **Account → API access**, name your
key, choose an expiration, and select **Create key**. Your account email must
be verified. Copy the key when it appears and store it securely. You can revoke
it from the same panel. The key grants read access to `GET /api/news`.

```sh
curl -H 'Authorization: Bearer YOUR_SIGNAL_API_KEY' 'https://YOUR_SIGNAL_HOST/api/news?topic=Reserve+Bank&from=2026-11-02&to=2026-11-08&provider=all'
```

The API accepts `Authorization: Bearer` or `X-API-Key`. Date-only bounds are
inclusive UTC days. You can also send ISO 8601 timestamps with a UTC offset.
Use `GET /api/api-keys/verify` with the same header to check a key.

Add `includeText=true` and `includeMarketQuotes=true` to request both fields, or
send either parameter on its own.

```sh
curl -H 'Authorization: Bearer YOUR_SIGNAL_API_KEY' 'https://YOUR_SIGNAL_HOST/api/news?topic=NVIDIA&from=2026-11-02&to=2026-11-08&provider=all&limit=10&includeText=true&includeMarketQuotes=true'
```

- `articles[].fullText` contains plain text extracted by Signal Reader, with
  blank lines between paragraphs. Signal attempts extraction for the first 20
  results and omits `fullText` when the publisher text is unavailable. Use the
  existing `summary` and `url` fields for those stories.
- `articles[].marketQuotes` contains historical closing prices for stocks matched
  to the story. Each quote includes `symbol`, `exchange`, `currency`, `price`,
  and `quoteTime`. Signal uses the latest available close at or before the
  story's timestamp. An empty array indicates that a quote was unavailable,
  including when the story predates the available price history.

## Validation

Run the client type check, production build, client unit tests, and server integration tests:

```powershell
npm run iis:typecheck
npm run iis:client:build
npm run test:client
npm run test:server
```

Or run all verification tests in a single command:

```powershell
npm run iis:test
```

- **Client unit tests** (`npm run test:client`): Verify app badge normalization,
  Web Share link resolution and HTTPS enforcement, profile photo square crop
  geometry and file type limits, IANA timezone validation, publisher suggestion
  matching, and token/phrase matching.
- **Server test suite** (`npm run test:server` or `dotnet run --project Signal.Server.TopicMatcher.Tests`): Integration and unit
  tests covering core subsystems: topic relevance matching, feed URL
  canonicalization and tracking stripping, profile photo binary validation,
  market ticker parsing and Twelve Data quote handling, Google Trends regional
  caching, article reader extraction and redirects, SQLite multi-term history
  search, and background topic refresh scheduling with cross-device version cursors.
  (`dotnet test Signal.Server.TopicMatcher.Tests` is also supported to verify compilation).

The earlier Sites/Vinext implementation also has its own validation command:

```powershell
npm test
```

## Build and deploy to IIS

The included scripts deploy Signal as an ASP.NET Core application named
`Signal`, using the `SignalAppPool` application pool and local HTTPS on port
`8443`. The default physical path is `C:\sites\SignalHost`.

### IIS prerequisites

The included workflow builds and deploys on the IIS machine. Install:

- Node.js 22.13 or newer and npm
- .NET 10 SDK (needed to build the application)
- Python 3, used to create transactionally consistent SQLite backups
- IIS, including the IIS Management Console and PowerShell management tools
- The .NET 10 Hosting Bundle, which installs ASP.NET Core Module V2 for IIS
- 7-Zip (`C:\Program Files\7-Zip\7z.exe`), used for encrypted disaster-recovery backups

Install the Hosting Bundle after IIS is enabled. If IIS was installed after the
Hosting Bundle, repair or reinstall the Hosting Bundle, then restart the server
or IIS. An administrator can verify the hosting module in PowerShell:

```powershell
Import-Module WebAdministration
Get-WebGlobalModule | Where-Object Name -eq "AspNetCoreModuleV2"
```

The setup and deployment scripts currently target this checkout path:

```text
D:\Backup\My Documents\Development\Signal
```

If the repository is cloned elsewhere, update `$sourcePath`, `$resultPath`, and
other repository paths near the top of the scripts in `work/` before running
them. The IIS destination may also be changed there if required.

### Create and validate the deployment package

From the repository root, install the locked dependencies, type-check the IIS
client, run the server tests, and publish the application:

```powershell
npm ci
npm run iis:typecheck
dotnet test Signal.Server.TopicMatcher.Tests
npm run iis:build
```

`iis:build` first creates the production React client and then runs
`dotnet publish`. The complete deployment package is written to `iis-publish`. Confirm
that `iis-publish\Signal.Server.dll` exists before continuing.

### First-time IIS installation

The first-time setup must run from an **Administrator PowerShell** window:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\work\setup-signal-iis.ps1
```

The setup script stops without overwriting an existing `Signal` IIS site or a
non-empty `C:\sites\SignalHost` directory. On a clean installation it:

1. Copies the validated `iis-publish` package to `C:\sites\SignalHost`.
2. Creates `SignalAppPool` with **No Managed Code**, integrated mode, and
   `AlwaysRunning` enabled.
3. Creates the `Signal` website.
4. Creates and trusts a two-year self-signed `localhost` certificate.
5. Adds the `https://localhost:8443` IIS binding.
6. Grants the application-pool identity read access to the application and
   modify access to `App_Data`.
7. Starts the application pool and website.

The initial production email mode is `File`, which writes messages locally
instead of sending them. Configure Gmail API OAuth or SMTP before relying on
account, briefing, or shared-story email delivery.

Signal creates `App_Data\signal.db` on first startup. `App_Data` also contains
data-protection keys and may contain encrypted Gmail credentials, so the entire
directory is private operational data and must not be committed.

### Enable routine deployment without UAC

After the site has been created, run this one-time setup:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\work\enable-signal-uac-free-deploy.ps1
```

Windows asks for administrator approval once. The script grants the current
Windows account **Modify** permission only on `C:\sites\SignalHost`. Later routine
deployments can then use application-offline mode without stopping IIS or
requesting UAC approval.

### Deploy an update

Build and deploy from the repository root:

```powershell
npm ci
npm run iis:typecheck
dotnet test Signal.Server.TopicMatcher.Tests
npm run iis:build
npm run iis:deploy
```

For a previously validated `iis-publish` package, `npm run iis:deploy` is the
recommended routine deployment command. It runs `work/deploy-signal-without-uac.ps1`
using `app_offline.htm` without requiring administrative elevation.

Alternatively, `Update Signal Website.cmd` provides a double-clickable Windows command
file that invokes `work\setup-signal-iis.ps1 -DeployUpdate` (which stops and restarts
the application pool and requests administrator elevation).

During each deployment, the update script:

- places `app_offline.htm` so IIS shuts the application down cleanly;
- waits for the server assembly to be released;
- creates a SQLite-consistent database backup;
- copies the new package; and
- removes the maintenance page so IIS starts Signal again.

The deploy preserves these production-owned items:

```text
App_Data
appsettings.json
appsettings.Development.json
appsettings.Production.json
```

Database backups are stored in
`C:\sites\SignalHost\App_Data\backups` as compressed `.db.zip` files. Each ZIP
contains one transactionally consistent SQLite database snapshot. Compression
is verified against the original using SHA-256 before the uncompressed snapshot
is removed. Retention keeps only the latest 7 backups, recognizing both ZIP
and older uncompressed backups, including legacy feed-update snapshots. Do not use
`-SkipBackup` for a normal
deployment.

The deployment result is recorded in `work\full-deploy-result.json`, including
the backup path or the error that stopped deployment. The script does not retain
the previous application binaries; keep a known-good release package separately
if binary rollback is required.

### Verify the deployment

Check the local HTTPS endpoint after setup or deployment:

```powershell
curl.exe --ssl-no-revoke --insecure --fail --silent --show-error `
  --output NUL https://localhost:8443/
if ($LASTEXITCODE -eq 0) { "Signal is healthy" }
```

`--insecure` is appropriate only for this local self-signed certificate. A
public endpoint must use a publicly trusted TLS certificate or a secure tunnel
such as Tailscale Funnel. When Funnel is configured, verify the public URL
separately as well as the local IIS endpoint.

Also confirm the following in IIS Manager:

- the `Signal` website is **Started**;
- `SignalAppPool` is **Started**; and
- the site has an HTTPS binding on port `8443`.

### Keep scheduled refreshes running

Signal's topic scheduler runs inside the IIS process. Install the recovery task
once so the local endpoint is checked every five minutes and an unhealthy
application pool is restarted:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  .\work\configure-signal-keepalive-task.ps1
```

This command requests administrator approval and registers the
`Signal IIS Keepalive` scheduled task as `SYSTEM`.

To ensure the IIS application pool stays running continuously without idle timeouts
and starts automatically when IIS boots:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  .\work\configure-signal-background-refresh.ps1
```

This sets `startMode: AlwaysRunning`, `processModel.idleTimeout: 00:00:00`, and
`preloadEnabled: true` on the `Signal/` IIS application.

### Disaster recovery backups

Routine deployments create automatic unencrypted ZIP-compressed SQLite database backups in
`C:\sites\SignalHost\App_Data\backups`. For full-system disaster recovery, run
`New-SignalDisasterRecoveryBackup.ps1` from an elevated prompt:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  .\work\New-SignalDisasterRecoveryBackup.ps1
```

This script prompts for an encryption passphrase (minimum 16 characters) and
creates a transactionally consistent, AES-256 encrypted 7-Zip archive containing
the entire `App_Data` folder—including the SQLite database, machine-wide Data
Protection keys, and OAuth credentials. Archives are stored in:

```text
D:\Backup\Signal\DisasterRecovery
```

### Security and permissions hardening

To harden permissions on the operational data directory, an administrator can run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  .\work\Set-SignalDataAcl.ps1
```

This script restricts access to `C:\sites\SignalHost\App_Data` and its backups folder
so that only `IIS AppPool\SignalAppPool`, `NT AUTHORITY\SYSTEM`, `Administrators`,
and the designated deployment user have access, removing inheritance and any broader
user access.

### Tailscale Funnel and tunnel recovery

When hosting Signal publicly via Tailscale Funnel (`https://signal.tail445c22.ts.net/`),
routing issues may occasionally occur after Windows network or adapter changes. Helper
scripts assist with automated monitoring and diagnosing tunnel connectivity:

- `scripts/Install-SignalPublicWatchdog.ps1`: Registers an unattended scheduled task
  (`Signal Public Watchdog`) that validates public relay addresses via DNS-over-HTTPS and
  triggers bounded recovery with a 20-minute cooldown if all relays fail. See
  [public access recovery](docs/public-access-recovery.md).
- `work/Repair-SignalTunnelRouting.ps1`: Configures the Tailscale Windows service with
  `TS_BIND_TO_INTERFACE_BY_ROUTE=true` and restarts the service.
- `work/Restore-SignalTunnel.ps1`: Restarts the Tailscale service, inspects funnel status,
  and tests HTTPS responses from the public funnel domain.

### Host relocation and workspace cleanup

- **Move IIS installation path**: To relocate the IIS site from `C:\inetpub\Signal` to
  `C:\sites\SignalHost`, run `scripts/Move-SignalHost.ps1` from an elevated prompt. The script
  stops the runtime, verifies file hashes, updates IIS site physical paths, and restarts
  Signal.
- **Clean build artifacts**: Run `scripts/Clear-SignalBuildArtifacts.ps1` to safely prune
  old release packages, probe builds, and build caches from the workspace without touching
  operational data or installed packages. See [disk storage](docs/storage.md).

### Production configuration and secrets

Put production-only settings in the preserved
`C:\sites\SignalHost\appsettings.Production.json` file or in application-pool
environment variables. Recycle `SignalAppPool` after changing application-pool
variables. Never place API keys, client secrets, mail credentials, OAuth token
files, the SQLite database, or data-protection keys in the repository.

For the existing installation:

- run `Configure Signal Google Login.cmd` to store the Google web-client secret;
- follow the Gmail API OAuth section to configure Gmail sending; or
- set the SMTP variables documented above.

Send a real test email after configuring mail. A successful UI action only
proves that the request was accepted; the configured provider and recipient
mailbox must also accept delivery.

### Troubleshooting

- **`ASP.NET Core Module V2 is not registered with IIS`**: install or repair the
  .NET 10 Hosting Bundle after enabling IIS.
- **`The validated IIS package is missing`**: run `npm run iis:build` and confirm
  that `iis-publish\Signal.Server.dll` exists.
- **HTTP 503**: check that both the site and `SignalAppPool` are started, then
  inspect the application pool's recent failures in Windows Event Viewer.
- **HTTP 500.30 or immediate pool shutdown**: inspect the Windows **Application**
  log for ASP.NET Core Module errors and verify that the pool identity can modify
  `C:\sites\SignalHost\App_Data`.
- **Deployment appears stuck in maintenance mode**: read
  `work\full-deploy-result.json`. If no deployment process is still running,
  remove `C:\sites\SignalHost\app_offline.htm` and retry the local health check.
- **Database-related startup failure**: preserve the failed database, then
  restore a verified backup from `App_Data\backups` while Signal is offline.
  For a `.db.zip` backup, first extract its `.db` file into a staging folder,
  check it with SQLite `PRAGMA quick_check`, then restore it as `signal.db`.
  Back up the entire `App_Data` directory before any manual recovery.
- **Local certificate warning**: use `https://localhost:8443`; the self-signed
  certificate is created for `localhost`, not for a LAN IP or public hostname.

For recovery or binding repair on the existing installation, an administrator
can run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  .\work\setup-signal-iis.ps1 -StartOnly
```

## Operational notes

- Scheduled refresh state is stored separately for each user and topic.
- Bookmarked articles are exempt from history retention purges.
- Article reader availability depends on the publisher. When a publisher
  blocks extraction or does not expose enough readable content, Signal opens
  the original article instead.
- User preferences are saved per user in SQLite, including weather location,
  secondary time zone, market ticker overrides, pinned filter visibility,
  trend regions, and story limits.
- Web Push notifications and subscriptions are stored per user and endpoint,
  automatically pruning expired endpoints.
- Direct messages and friend relationships are persisted in SQLite, with
  automatic offline email dispatch when sharing stories with inactive friends.
- HTTPS is required for production authentication cookies, Web Push, and installable
  PWA behavior.

## Original Sites build

The earlier OpenAI Sites/Vinext version remains in `app/` and can be built with
`npm run build`. The actively deployed IIS client is in `iis-client/`, and its
server is in `Signal.Server/`.

## License

Signal is available under the [MIT License](LICENSE).

### Local weather on watch and companion

SignalWatch 0.14.1 (25) supports optional precise foreground location for fresh high-accuracy weather fixes using GPS when available. Existing users can choose **Use precise location** in **Local weather**; approximate access also works. Weather displays **Current location** instead of deriving a town from the forecast timezone. Signal Companion 0.12.0 (21) retains approximate weather location. Both provide current conditions and a seven-day Open-Meteo forecast. Use **Refresh location** after moving. No background location or history is used. Weather location is separate from disaster-alert registration. On the web, **Refresh weather** resolves device location again; automatic refreshes also obtain a new fix while the page is visible. Saved weather cities remain available.
