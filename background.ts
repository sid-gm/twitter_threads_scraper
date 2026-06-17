import {
  collectX,
  collectThreads,
  collectXThread,
  collectThreadsThread,
  collectXProfile,
  dedupeByExternalId,
  waitForTabLoad,
  ExtensionItem,
} from "./collector";

interface TrackedThread {
  url: string;
  platform: "twitter" | "threads";
  externalId?: string | null;
}

// All configuration lives locally in chrome.storage.sync — there is no server,
// account, or API key. The user fills this in from the popup.
interface CollectConfig {
  terms: string[];
  platforms: Array<"twitter" | "threads">;
  intervalMinutes: number;
  enabled: boolean;
  twitterProfiles: string[]; // handles without the leading @
  trackedUrls: string[];     // full post/status URLs to re-scrape each run
}

const DEFAULT_CONFIG: CollectConfig = {
  terms: [],
  platforms: ["twitter", "threads"],
  intervalMinutes: 60,
  enabled: false,
  twitterProfiles: [],
  trackedUrls: [],
};

// ---------------------------------------------------------------------------
// Queue types — persisted in chrome.storage.local between SW invocations
// ---------------------------------------------------------------------------

type QueueEntry =
  | { type: "keyword"; term: string; platforms?: Array<"twitter" | "threads"> }
  | { type: "tracked" };            // processes all tracked URLs + Twitter profiles

interface ActiveRunState {
  runId: string;
  ranAt: string;
  triggeredBy: "auto" | "manual";
  platforms: Array<"twitter" | "threads">;
  terms: string[];
  totalCollected: number;
  totalSaved: number;
  errors: string[];
}

interface StoredQueue {
  entries: QueueEntry[];
  state: ActiveRunState;
}

const QUEUE_KEY = "scraperQueue";
const ITEMS_KEY = "collectedItems";
const RUN_HISTORY_KEY = "runHistory";
const MAX_THREAD_DRILLS = 5;
const MAX_RUN_HISTORY = 50;

// ---------------------------------------------------------------------------
// Config + local store helpers
// ---------------------------------------------------------------------------

async function getConfig(): Promise<CollectConfig> {
  const data = await chrome.storage.sync.get(["collectConfig"]) as {
    collectConfig?: Partial<CollectConfig>;
  };
  return { ...DEFAULT_CONFIG, ...(data.collectConfig ?? {}) };
}

function itemKey(i: ExtensionItem): string {
  return i.externalId ? `${i.platform}:${i.externalId}` : `${i.platform}:${i.url}`;
}

// Merge a freshly-scraped batch into the local store, deduped against everything
// already collected. Returns how many genuinely NEW items were added.
async function saveItems(items: ExtensionItem[]): Promise<{ saved: number }> {
  if (items.length === 0) return { saved: 0 };
  const incoming = dedupeByExternalId(items);
  const data = await chrome.storage.local.get([ITEMS_KEY]) as { [k: string]: ExtensionItem[] };
  const existing = data[ITEMS_KEY] ?? [];
  const seen = new Set(existing.map(itemKey));
  const now = new Date().toISOString();
  let saved = 0;
  for (const item of incoming) {
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    existing.push({ ...item, collectedAt: now });
    saved++;
  }
  if (saved > 0) await chrome.storage.local.set({ [ITEMS_KEY]: existing });
  return { saved };
}

async function recordRunLocal(entry: {
  runId: string;
  ranAt: string;
  triggeredBy: "auto" | "manual";
  terms: string[];
  platforms: Array<"twitter" | "threads">;
  collected: number;
  saved: number;
}): Promise<void> {
  const data = await chrome.storage.local.get([RUN_HISTORY_KEY]) as { [k: string]: any[] };
  const history = data[RUN_HISTORY_KEY] ?? [];
  history.unshift(entry);
  await chrome.storage.local.set({ [RUN_HISTORY_KEY]: history.slice(0, MAX_RUN_HISTORY) });
}

async function incrementDaily(n: number): Promise<void> {
  if (n <= 0) return;
  const today = new Date().toISOString().slice(0, 10);
  const { dailyCount } = await chrome.storage.local.get(["dailyCount"]) as {
    dailyCount?: { date: string; count: number };
  };
  const next =
    dailyCount?.date === today
      ? { date: today, count: dailyCount.count + n }
      : { date: today, count: n };
  await chrome.storage.local.set({ dailyCount: next });
}

// Turn a user-entered post URL into a tracked-thread descriptor.
function parseTrackedUrl(url: string): TrackedThread | null {
  if (/x\.com|twitter\.com/.test(url) && /\/status\/\d+/.test(url)) {
    return { url, platform: "twitter", externalId: url.match(/\/status\/(\d+)/)?.[1] ?? null };
  }
  if (/threads\.(net|com)/.test(url) && /\/post\//.test(url)) {
    return { url, platform: "threads", externalId: url.match(/\/post\/([A-Za-z0-9_-]+)/)?.[1] ?? null };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Per-entry processors
// ---------------------------------------------------------------------------

interface SessionResult {
  collected: number;
  saved: number;
  errors: string[];
}

async function processKeywordEntry(
  term: string,
  state: ActiveRunState,
  platformsOverride?: Array<"twitter" | "threads">,
): Promise<SessionResult> {
  let collected = 0;
  let saved = 0;
  const errors: string[] = [];

  for (const platform of (platformsOverride ?? state.platforms)) {
    let tabId: number | null = null;
    let searchItems: ExtensionItem[] = [];
    try {
      const searchUrl =
        platform === "twitter"
          ? `https://x.com/search?q=${encodeURIComponent(term)}&f=live`
          : `https://www.threads.com/search?q=${encodeURIComponent(term)}&serp_type=default&filter=recent`;

      console.log(`[Scraper] opening tab: ${searchUrl}`);
      const tab = await chrome.tabs.create({ url: searchUrl, active: false });
      tabId = tab.id!;
      await waitForTabLoad(tabId, 8000);

      searchItems =
        platform === "twitter"
          ? await collectX(term, tabId)
          : await collectThreads(term, tabId);

      console.log(`[Scraper] ${platform}/${term}: ${searchItems.length} items`);
      await chrome.tabs.remove(tabId);
      tabId = null;
    } catch (err) {
      const msg = `${platform}/${term}: ${String(err)}`;
      console.error(`[Scraper] ${msg}`);
      errors.push(msg);
      if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
      searchItems = [];
    }

    if (searchItems.length > 0) {
      collected += searchItems.length;
      saved += (await saveItems(searchItems)).saved;
    }

    // Drill into individual thread pages (capped to keep this session short).
    if (platform === "twitter" || platform === "threads") {
      const postUrls = searchItems
        .filter((i) => i.subtype === "x_post" || i.subtype === "threads_post")
        .map((i) => ({ url: i.url, externalId: i.externalId }))
        .filter((v, idx, arr) => arr.findIndex((x) => x.url === v.url) === idx)
        .slice(0, MAX_THREAD_DRILLS);

      for (const post of postUrls) {
        let threadTabId: number | null = null;
        try {
          console.log(`[Scraper] drilling into thread: ${post.url}`);
          const threadTab = await chrome.tabs.create({ url: post.url, active: false });
          threadTabId = threadTab.id!;
          await waitForTabLoad(threadTabId, 8000);
          const threadItems = platform === "twitter"
            ? await collectXThread(post.url, threadTabId, post.externalId ?? undefined)
            : await collectThreadsThread(post.url, threadTabId);
          console.log(`[Scraper] thread ${post.url}: ${threadItems.length} items`);
          await chrome.tabs.remove(threadTabId);
          threadTabId = null;

          if (threadItems.length > 0) {
            collected += threadItems.length;
            saved += (await saveItems(threadItems)).saved;
          }
        } catch (err) {
          const msg = `${platform} thread ${post.url}: ${String(err)}`;
          console.error(`[Scraper] ${msg}`);
          errors.push(msg);
          if (threadTabId !== null) chrome.tabs.remove(threadTabId).catch(() => {});
        }
      }
    }
  }

  return { collected, saved, errors };
}

async function processTrackedEntry(config: CollectConfig): Promise<SessionResult> {
  let collected = 0;
  let saved = 0;
  const errors: string[] = [];

  const trackedThreads = config.trackedUrls
    .map(parseTrackedUrl)
    .filter((t): t is TrackedThread => t !== null);

  for (const thread of trackedThreads) {
    let tabId: number | null = null;
    try {
      console.log(`[Scraper] tracked thread: ${thread.url}`);
      const tab = await chrome.tabs.create({ url: thread.url, active: false });
      tabId = tab.id!;
      await waitForTabLoad(tabId, 8000);
      const threadItems = thread.platform === "twitter"
        ? await collectXThread(thread.url, tabId, thread.externalId ?? undefined)
        : await collectThreadsThread(thread.url, tabId);
      console.log(`[Scraper] tracked thread ${thread.url}: ${threadItems.length} items`);
      await chrome.tabs.remove(tabId);
      tabId = null;

      if (threadItems.length > 0) {
        collected += threadItems.length;
        saved += (await saveItems(threadItems)).saved;
      }
    } catch (err) {
      const msg = `tracked thread ${thread.url}: ${String(err)}`;
      console.error(`[Scraper] ${msg}`);
      errors.push(msg);
      if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
    }
  }

  for (const handle of config.twitterProfiles) {
    let tabId: number | null = null;
    try {
      const profileUrl = `https://x.com/${handle}`;
      console.log(`[Scraper] twitter profile: @${handle}`);
      const tab = await chrome.tabs.create({ url: profileUrl, active: false });
      tabId = tab.id!;
      await waitForTabLoad(tabId, 8000);
      const profileItems = await collectXProfile(handle, tabId);
      console.log(`[Scraper] @${handle}: ${profileItems.length} items`);
      await chrome.tabs.remove(tabId);
      tabId = null;

      if (profileItems.length > 0) {
        collected += profileItems.length;
        saved += (await saveItems(profileItems)).saved;
      }
    } catch (err) {
      const msg = `twitter profile @${handle}: ${String(err)}`;
      console.error(`[Scraper] ${msg}`);
      errors.push(msg);
      if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
    }
  }

  return { collected, saved, errors };
}

// ---------------------------------------------------------------------------
// Queue engine
// ---------------------------------------------------------------------------

// Kick off a new run. Writes the full queue to storage, then processes the
// first entry immediately in the current SW invocation.
async function startCollectRun(
  config: CollectConfig,
  triggeredBy: "auto" | "manual",
): Promise<SessionResult> {
  const keywordPlatforms = config.platforms.filter(
    (p): p is "twitter" | "threads" => p === "twitter" || p === "threads",
  );

  const entries: QueueEntry[] = [];
  if (keywordPlatforms.length > 0) {
    for (const term of config.terms) {
      entries.push({ type: "keyword", term, platforms: keywordPlatforms });
    }
  }
  if (config.trackedUrls.length > 0 || config.twitterProfiles.length > 0) {
    entries.push({ type: "tracked" });
  }

  if (entries.length === 0) {
    return { collected: 0, saved: 0, errors: ["Nothing to collect — add search terms, tracked URLs, or profiles."] };
  }

  const state: ActiveRunState = {
    runId: crypto.randomUUID(),
    ranAt: new Date().toISOString(),
    triggeredBy,
    platforms: keywordPlatforms,
    terms: config.terms,
    totalCollected: 0,
    totalSaved: 0,
    errors: [],
  };

  // Write the full queue (minus the first entry, which we're about to process).
  const [first, ...remaining] = entries;
  await chrome.storage.local.set({ [QUEUE_KEY]: { entries: remaining, state } as StoredQueue });

  // Process the first entry now, in this SW invocation.
  return processEntry(first, state, config, remaining);
}

// Process one queue entry, then either schedule the next alarm or finalise.
async function processEntry(
  entry: QueueEntry,
  state: ActiveRunState,
  config: CollectConfig,
  remaining: QueueEntry[],
): Promise<SessionResult> {
  const result = entry.type === "keyword"
    ? await processKeywordEntry(entry.term, state, entry.platforms)
    : await processTrackedEntry(config);

  const updatedState: ActiveRunState = {
    ...state,
    totalCollected: state.totalCollected + result.collected,
    totalSaved: state.totalSaved + result.saved,
    errors: [...state.errors, ...result.errors],
  };

  if (remaining.length > 0) {
    // Persist updated state + remaining queue, then hand off to the next alarm.
    await chrome.storage.local.set({ [QUEUE_KEY]: { entries: remaining, state: updatedState } as StoredQueue });
    const label = remaining[0].type === "keyword"
      ? `"${remaining[0].term}"`
      : "tracked threads";
    console.log(`[Scraper] session done — scheduling next session (${label}) in 30s`);
    // Chrome clamps delayInMinutes to a minimum of 0.5 (30 seconds).
    chrome.alarms.create("scraper-collect-next", { delayInMinutes: 0.5 });
  } else {
    // All sessions complete — finalise.
    await chrome.storage.local.remove([QUEUE_KEY]);
    await finaliseRun(updatedState);
  }

  return result;
}

// Called when the "scraper-collect-next" alarm fires to continue the queue.
async function continueQueue(): Promise<void> {
  const data = await chrome.storage.local.get([QUEUE_KEY]) as { [key: string]: StoredQueue };
  const queued = data[QUEUE_KEY];

  if (!queued || queued.entries.length === 0) {
    await chrome.storage.local.remove([QUEUE_KEY]);
    return;
  }

  const config = await getConfig();
  const [current, ...remaining] = queued.entries;
  await processEntry(current, queued.state, config, remaining);
}

async function finaliseRun(state: ActiveRunState): Promise<void> {
  console.log(`[Scraper] run complete — ${state.totalSaved} new items saved`);

  await chrome.storage.local.set({
    lastRun: new Date().toISOString(),
    lastSaved: state.totalSaved,
    lastCollected: state.totalCollected,
    failureCount: 0,
  });
  await incrementDaily(state.totalSaved);

  if (state.totalSaved > 0) {
    chrome.action.setBadgeText({ text: String(state.totalSaved) });
    chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 30000);
  }

  await recordRunLocal({
    runId: state.runId,
    ranAt: state.ranAt,
    triggeredBy: state.triggeredBy,
    terms: state.terms,
    platforms: state.platforms,
    collected: state.totalCollected,
    saved: state.totalSaved,
  });
}

// ---------------------------------------------------------------------------
// Chrome event listeners
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "save-post",
    title: "Save post to scraper",
    contexts: ["selection"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "save-post" || !tab?.id) return;
  chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => (window as any).__scraperSendSelection?.(),
  });
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  // Scheduled periodic collect — starts a fresh run for the full config.
  if (alarm.name === "scraper-collect") {
    const config = await getConfig();
    if (!config.enabled) return;
    if (!config.terms.length && !config.trackedUrls.length && !config.twitterProfiles.length) return;

    try {
      await startCollectRun(config, "auto");
    } catch (err) {
      console.error("[Scraper] run failed:", err);
      const localData = await chrome.storage.local.get(["failureCount"]) as { failureCount?: number };
      const newCount = (localData.failureCount ?? 0) + 1;
      await chrome.storage.local.set({ failureCount: newCount });
      if (newCount >= 3) {
        await chrome.alarms.clear("scraper-collect");
        await chrome.storage.sync.set({ collectConfig: { ...config, enabled: false } });
      }
    }
    return;
  }

  // Inter-session alarm — continues an in-progress queue.
  if (alarm.name === "scraper-collect-next") {
    try {
      await continueQueue();
    } catch (err) {
      console.error("[Scraper] session failed:", err);
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "RUN_COLLECT_NOW") {
    (async () => {
      const config = await getConfig();
      if (!config.terms.length && !config.trackedUrls.length && !config.twitterProfiles.length) {
        sendResponse({ ok: false, error: "Add search terms, tracked URLs, or profiles first." });
        return;
      }
      try {
        // Process first entry now, remaining sessions continue via alarms.
        const keywordCount = config.platforms.length > 0 ? config.terms.length : 0;
        const trackedCount = (config.trackedUrls.length > 0 || config.twitterProfiles.length > 0) ? 1 : 0;
        const totalSessions = keywordCount + trackedCount;
        const firstResult = await startCollectRun(config, "manual");
        sendResponse({
          ok: true,
          collected: firstResult.collected,
          saved: firstResult.saved,
          errors: firstResult.errors,
          pendingSessions: Math.max(0, totalSessions - 1),
        });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  // Manual capture from the content script always has somewhere to go — there is
  // no account to configure, so this is always "ready".
  if (msg.type === "GET_CONTEXT") {
    sendResponse({ ok: true, entities: [] });
    return false;
  }

  if (msg.type === "SEND_ITEM") {
    (async () => {
      const allItems = [msg.payload, ...(msg.replies ?? [])] as ExtensionItem[];
      try {
        const { saved } = await saveItems(allItems);
        await incrementDaily(saved);
        sendResponse({ ok: true, saved });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }
});
