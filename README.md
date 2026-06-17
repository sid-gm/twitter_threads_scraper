# Twitter & Threads Scraper

A self-contained Chrome/Edge extension that scrapes **public posts and replies
from X (Twitter) and Threads** straight from the pages you're logged into, and
saves them to a **local JSON file**. There is **no account, server, or API key** —
everything runs in your browser and the data never leaves your machine until you
choose to download it.

It works by reading the DOM of real tabs (the same content you can already see),
so it respects whatever you're allowed to view while signed in. No platform APIs
are used.

## Features

- 🔎 **Keyword auto-collect** — search terms on X and/or Threads on a schedule
  (every 30 min – 4 hours) or on demand with **Run now**.
- 👤 **Tracked profiles** — re-scrape specific X handles each run.
- 🧵 **Tracked posts** — re-scrape specific post URLs, including their replies.
- 🖱️ **Manual capture** — select text on any X/Threads page and click **↓ Save**
  (or right-click → *Save post to scraper*) to grab that post + visible replies.
- 💾 **Local JSON export** — all results are deduped and stored locally; download
  them as a single `.json` file anytime.

## Install (load unpacked)

You don't need Node or any build step — a prebuilt `dist/` folder is included.

1. Download or clone this repo.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the **`dist/`** folder.
5. Pin the extension and open it from the toolbar.

## Usage

1. Click the extension icon.
2. Enter **search terms** (comma-separated) and tick **X / Twitter** and/or
   **Threads**.
3. Optionally add **tracked X profiles** (handles) and **tracked post URLs**.
4. Click **Run now** for a one-off pass, or flip **Enable auto-collect** to run
   on the chosen interval.
5. Open the popup anytime and click **Download JSON** to export everything
   collected so far. **Clear data** wipes the local store.

> Tip: keep a normal tab signed in to X / Threads. The extension opens
> background tabs to read results, so being logged in gives it access to the
> same content you'd see manually.

### Output format

`Download JSON` produces a file like:

```json
{
  "exportedAt": "2026-06-17T12:00:00.000Z",
  "count": 2,
  "runs": [ { "runId": "…", "ranAt": "…", "terms": ["…"], "saved": 2 } ],
  "items": [
    {
      "url": "https://x.com/user/status/123",
      "title": "first 200 chars…",
      "body": "full post text",
      "author": "@user",
      "publishedAt": "2026-06-17T11:58:00.000Z",
      "platform": "twitter",
      "subtype": "x_post",
      "externalId": "123",
      "parentExternalId": null,
      "rootExternalId": null,
      "collectedAt": "2026-06-17T12:00:00.000Z"
    }
  ]
}
```

`subtype` is one of `x_post`, `x_reply`, `threads_post`, `threads_reply`.

## Build from source (optional)

Only needed if you change the TypeScript.

```bash
npm install
npm run build      # compiles *.ts → dist/ with esbuild
```

Then reload the extension at `chrome://extensions`.

## Project layout

| File            | Role                                                            |
| --------------- | -------------------------------------------------------------- |
| `manifest.json` | MV3 manifest (X + Threads host permissions only)               |
| `background.ts` | Service worker: scheduling, scraping queue, local JSON store   |
| `collector.ts`  | DOM extractors run via `chrome.scripting` in background tabs   |
| `content.ts`    | In-page floating "Save" button + manual capture panel          |
| `popup.ts/html` | Configuration UI + JSON download                               |
| `build.sh`      | esbuild bundling step                                          |

## Notes & limitations

- Data is stored in `chrome.storage.local` and **stays on your device** until
  you download it.
- Selectors target X and Threads markup, which both change frequently. If a run
  returns nothing, the page structure has probably shifted and the extractors in
  `collector.ts` / `content.ts` need updating.
- This is a personal research tool. You are responsible for using it in line
  with each platform's terms and applicable law.

## License

[MIT](./LICENSE)
