(() => {
  // collector.ts
  var delay = (ms) => new Promise((r) => setTimeout(r, ms));
  async function scrollPage(tabId, steps = 3, delayMs = 1500) {
    for (let i = 0; i < steps; i++) {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          window.scrollBy(0, 700);
        },
        args: []
      });
      await delay(delayMs);
    }
  }
  async function collectX(term, tabId) {
    await scrollPage(tabId);
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (searchTerm) => {
        const articles = document.querySelectorAll('article[data-testid="tweet"]');
        return Array.from(articles).slice(0, 20).map((a) => {
          const body = a.querySelector('[data-testid="tweetText"]')?.textContent ?? "";
          const authorEl = a.querySelector('[data-testid="User-Name"] a[href*="/"]');
          const author = authorEl?.getAttribute("href")?.replace("/", "") ?? "";
          const timeEl = a.querySelector("time");
          const publishedAt = timeEl?.getAttribute("datetime") ?? null;
          const statusLink = a.querySelector('a[href*="/status/"]');
          const url = statusLink ? `https://x.com${statusLink.getAttribute("href")}` : window.location.href;
          const externalIdMatch = url.match(/\/status\/(\d+)/);
          return {
            url,
            title: body.slice(0, 200),
            body,
            author: `@${author}`,
            publishedAt,
            platform: "twitter",
            subtype: "x_post",
            externalId: externalIdMatch ? externalIdMatch[1] : null
          };
        }).filter((i) => i.body.length > 0);
      },
      args: [term]
    });
    return results[0]?.result ?? [];
  }
  async function collectThreads(term, tabId) {
    await scrollPage(tabId);
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        let posts = document.querySelectorAll('div[role="article"], article');
        if (posts.length === 0) {
          posts = Array.from(document.querySelectorAll('div[data-pressable-container="true"]')).filter((el) => !el.parentElement?.closest('div[data-pressable-container="true"]'));
        }
        return Array.from(posts).slice(0, 20).map((p) => {
          const body = p.textContent?.trim() ?? "";
          const authorEl = p.querySelector('a[href^="/@"]');
          const author = authorEl?.getAttribute("href")?.replace("/@", "") ?? "";
          const postLinkEl = p.querySelector('a[href*="/post/"]');
          const postUrl = postLinkEl ? `https://www.threads.net${postLinkEl.getAttribute("href")}` : window.location.href;
          const externalIdMatch = postUrl.match(/\/post\/([A-Za-z0-9_-]+)/);
          return {
            url: postUrl,
            title: body.slice(0, 200),
            body,
            author,
            publishedAt: null,
            platform: "threads",
            subtype: "threads_post",
            externalId: externalIdMatch ? externalIdMatch[1] : null
          };
        }).filter((i) => i.body.length > 20);
      },
      args: []
    });
    return results[0]?.result ?? [];
  }
  async function collectXThread(postUrl, tabId, postExternalId) {
    await scrollPage(tabId, 3, 1500);
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (pageUrl, rootId) => {
        const urlRootId = rootId ?? pageUrl.match(/\/status\/(\d+)/)?.[1] ?? null;
        const articles = document.querySelectorAll('article[data-testid="tweet"]');
        return Array.from(articles).map((a) => {
          const body = a.querySelector('[data-testid="tweetText"]')?.textContent ?? "";
          if (!body)
            return null;
          const authorEl = a.querySelector('[data-testid="User-Name"] a[href*="/"]');
          const author = authorEl?.getAttribute("href")?.replace("/", "") ?? "";
          const timeEl = a.querySelector("time");
          const publishedAt = timeEl?.getAttribute("datetime") ?? null;
          const statusLink = a.querySelector('a[href*="/status/"]');
          const articleUrl = statusLink ? `https://x.com${new URL(statusLink.href).pathname}` : pageUrl;
          const articleId = articleUrl.match(/\/status\/(\d+)/)?.[1] ?? null;
          const isRoot = articleId === urlRootId;
          return {
            url: articleUrl,
            title: body.slice(0, 200),
            body,
            author: `@${author}`,
            publishedAt,
            platform: "twitter",
            subtype: isRoot ? "x_post" : "x_reply",
            externalId: articleId,
            parentExternalId: isRoot ? null : urlRootId,
            rootExternalId: urlRootId
          };
        }).filter(Boolean);
      },
      args: [postUrl, postExternalId ?? null]
    });
    return results[0]?.result ?? [];
  }
  async function collectThreadsThread(postUrl, tabId) {
    await scrollPage(tabId, 3, 1500);
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (pageUrl) => {
        const rootExternalId = pageUrl.match(/\/post\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
        let articles = Array.from(document.querySelectorAll('div[role="article"], article'));
        if (articles.length === 0) {
          articles = Array.from(document.querySelectorAll('div[data-pressable-container="true"]')).filter((el) => !el.parentElement?.closest('div[data-pressable-container="true"]'));
        }
        const items = [];
        let rootFound = false;
        for (const el of articles) {
          const bodyEl = el.querySelector("[data-pressable-container]");
          const body = (bodyEl?.textContent ?? el.textContent ?? "").trim();
          if (body.length < 5)
            continue;
          const authorEl = el.querySelector('a[href^="/@"]');
          const author = authorEl?.getAttribute("href")?.replace("/@", "") ?? "";
          const postLinkEl = el.querySelector('a[href*="/post/"]');
          const rawHref = postLinkEl?.getAttribute("href") ?? "";
          const articleUrl = rawHref ? `https://www.threads.net${rawHref}` : pageUrl;
          const externalId = articleUrl.match(/\/post\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
          const isRoot = !rootFound && (externalId === rootExternalId || !rootFound);
          if (isRoot)
            rootFound = true;
          items.push({
            url: articleUrl,
            title: body.slice(0, 200),
            body,
            author,
            publishedAt: null,
            platform: "threads",
            subtype: isRoot ? "threads_post" : "threads_reply",
            externalId,
            parentExternalId: isRoot ? null : rootExternalId,
            rootExternalId
          });
        }
        return items;
      },
      args: [postUrl]
    });
    return results[0]?.result ?? [];
  }
  async function collectXProfile(handle, tabId) {
    await scrollPage(tabId);
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const articles = document.querySelectorAll('article[data-testid="tweet"]');
        return Array.from(articles).map((a) => {
          const body = a.querySelector('[data-testid="tweetText"]')?.textContent ?? "";
          if (!body)
            return null;
          const authorEl = a.querySelector('[data-testid="User-Name"] a[href*="/"]');
          const author = authorEl?.getAttribute("href")?.replace("/", "") ?? "";
          const timeEl = a.querySelector("time");
          const publishedAt = timeEl?.getAttribute("datetime") ?? null;
          const statusLink = a.querySelector('a[href*="/status/"]');
          const url = statusLink ? `https://x.com${new URL(statusLink.href).pathname}` : window.location.href;
          const externalIdMatch = url.match(/\/status\/(\d+)/);
          return {
            url,
            title: body.slice(0, 200),
            body,
            author: `@${author}`,
            publishedAt,
            platform: "twitter",
            subtype: "x_post",
            externalId: externalIdMatch ? externalIdMatch[1] : null
          };
        }).filter(Boolean);
      },
      args: []
    });
    return results[0]?.result ?? [];
  }
  function dedupeByExternalId(items) {
    const seen = /* @__PURE__ */ new Set();
    return items.filter((i) => {
      const key = i.externalId ? `${i.platform}:${i.externalId}` : `${i.platform}:${i.url}`;
      if (seen.has(key))
        return false;
      seen.add(key);
      return true;
    });
  }
  function waitForTabLoad(tabId, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      function finish() {
        if (done)
          return;
        done = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
      const timer = setTimeout(finish, timeoutMs);
      function onUpdated(id, info) {
        if (id === tabId && info.status === "complete") {
          clearTimeout(timer);
          setTimeout(finish, 2e3);
        }
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  }

  // background.ts
  var DEFAULT_CONFIG = {
    terms: [],
    platforms: ["twitter", "threads"],
    intervalMinutes: 60,
    enabled: false,
    twitterProfiles: [],
    trackedUrls: []
  };
  var QUEUE_KEY = "scraperQueue";
  var ITEMS_KEY = "collectedItems";
  var RUN_HISTORY_KEY = "runHistory";
  var MAX_THREAD_DRILLS = 5;
  var MAX_RUN_HISTORY = 50;
  async function getConfig() {
    const data = await chrome.storage.sync.get(["collectConfig"]);
    return { ...DEFAULT_CONFIG, ...data.collectConfig ?? {} };
  }
  function itemKey(i) {
    return i.externalId ? `${i.platform}:${i.externalId}` : `${i.platform}:${i.url}`;
  }
  async function saveItems(items) {
    if (items.length === 0)
      return { saved: 0 };
    const incoming = dedupeByExternalId(items);
    const data = await chrome.storage.local.get([ITEMS_KEY]);
    const existing = data[ITEMS_KEY] ?? [];
    const seen = new Set(existing.map(itemKey));
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let saved = 0;
    for (const item of incoming) {
      const key = itemKey(item);
      if (seen.has(key))
        continue;
      seen.add(key);
      existing.push({ ...item, collectedAt: now });
      saved++;
    }
    if (saved > 0)
      await chrome.storage.local.set({ [ITEMS_KEY]: existing });
    return { saved };
  }
  async function recordRunLocal(entry) {
    const data = await chrome.storage.local.get([RUN_HISTORY_KEY]);
    const history = data[RUN_HISTORY_KEY] ?? [];
    history.unshift(entry);
    await chrome.storage.local.set({ [RUN_HISTORY_KEY]: history.slice(0, MAX_RUN_HISTORY) });
  }
  async function incrementDaily(n) {
    if (n <= 0)
      return;
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const { dailyCount } = await chrome.storage.local.get(["dailyCount"]);
    const next = dailyCount?.date === today ? { date: today, count: dailyCount.count + n } : { date: today, count: n };
    await chrome.storage.local.set({ dailyCount: next });
  }
  function parseTrackedUrl(url) {
    if (/x\.com|twitter\.com/.test(url) && /\/status\/\d+/.test(url)) {
      return { url, platform: "twitter", externalId: url.match(/\/status\/(\d+)/)?.[1] ?? null };
    }
    if (/threads\.(net|com)/.test(url) && /\/post\//.test(url)) {
      return { url, platform: "threads", externalId: url.match(/\/post\/([A-Za-z0-9_-]+)/)?.[1] ?? null };
    }
    return null;
  }
  async function processKeywordEntry(term, state, platformsOverride) {
    let collected = 0;
    let saved = 0;
    const errors = [];
    for (const platform of platformsOverride ?? state.platforms) {
      let tabId = null;
      let searchItems = [];
      try {
        const searchUrl = platform === "twitter" ? `https://x.com/search?q=${encodeURIComponent(term)}&f=live` : `https://www.threads.com/search?q=${encodeURIComponent(term)}&serp_type=default&filter=recent`;
        console.log(`[Scraper] opening tab: ${searchUrl}`);
        const tab = await chrome.tabs.create({ url: searchUrl, active: false });
        tabId = tab.id;
        await waitForTabLoad(tabId, 8e3);
        searchItems = platform === "twitter" ? await collectX(term, tabId) : await collectThreads(term, tabId);
        console.log(`[Scraper] ${platform}/${term}: ${searchItems.length} items`);
        await chrome.tabs.remove(tabId);
        tabId = null;
      } catch (err) {
        const msg = `${platform}/${term}: ${String(err)}`;
        console.error(`[Scraper] ${msg}`);
        errors.push(msg);
        if (tabId !== null)
          chrome.tabs.remove(tabId).catch(() => {
          });
        searchItems = [];
      }
      if (searchItems.length > 0) {
        collected += searchItems.length;
        saved += (await saveItems(searchItems)).saved;
      }
      if (platform === "twitter" || platform === "threads") {
        const postUrls = searchItems.filter((i) => i.subtype === "x_post" || i.subtype === "threads_post").map((i) => ({ url: i.url, externalId: i.externalId })).filter((v, idx, arr) => arr.findIndex((x) => x.url === v.url) === idx).slice(0, MAX_THREAD_DRILLS);
        for (const post of postUrls) {
          let threadTabId = null;
          try {
            console.log(`[Scraper] drilling into thread: ${post.url}`);
            const threadTab = await chrome.tabs.create({ url: post.url, active: false });
            threadTabId = threadTab.id;
            await waitForTabLoad(threadTabId, 8e3);
            const threadItems = platform === "twitter" ? await collectXThread(post.url, threadTabId, post.externalId ?? void 0) : await collectThreadsThread(post.url, threadTabId);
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
            if (threadTabId !== null)
              chrome.tabs.remove(threadTabId).catch(() => {
              });
          }
        }
      }
    }
    return { collected, saved, errors };
  }
  async function processTrackedEntry(config) {
    let collected = 0;
    let saved = 0;
    const errors = [];
    const trackedThreads = config.trackedUrls.map(parseTrackedUrl).filter((t) => t !== null);
    for (const thread of trackedThreads) {
      let tabId = null;
      try {
        console.log(`[Scraper] tracked thread: ${thread.url}`);
        const tab = await chrome.tabs.create({ url: thread.url, active: false });
        tabId = tab.id;
        await waitForTabLoad(tabId, 8e3);
        const threadItems = thread.platform === "twitter" ? await collectXThread(thread.url, tabId, thread.externalId ?? void 0) : await collectThreadsThread(thread.url, tabId);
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
        if (tabId !== null)
          chrome.tabs.remove(tabId).catch(() => {
          });
      }
    }
    for (const handle of config.twitterProfiles) {
      let tabId = null;
      try {
        const profileUrl = `https://x.com/${handle}`;
        console.log(`[Scraper] twitter profile: @${handle}`);
        const tab = await chrome.tabs.create({ url: profileUrl, active: false });
        tabId = tab.id;
        await waitForTabLoad(tabId, 8e3);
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
        if (tabId !== null)
          chrome.tabs.remove(tabId).catch(() => {
          });
      }
    }
    return { collected, saved, errors };
  }
  async function startCollectRun(config, triggeredBy) {
    const keywordPlatforms = config.platforms.filter(
      (p) => p === "twitter" || p === "threads"
    );
    const entries = [];
    if (keywordPlatforms.length > 0) {
      for (const term of config.terms) {
        entries.push({ type: "keyword", term, platforms: keywordPlatforms });
      }
    }
    if (config.trackedUrls.length > 0 || config.twitterProfiles.length > 0) {
      entries.push({ type: "tracked" });
    }
    if (entries.length === 0) {
      return { collected: 0, saved: 0, errors: ["Nothing to collect \u2014 add search terms, tracked URLs, or profiles."] };
    }
    const state = {
      runId: crypto.randomUUID(),
      ranAt: (/* @__PURE__ */ new Date()).toISOString(),
      triggeredBy,
      platforms: keywordPlatforms,
      terms: config.terms,
      totalCollected: 0,
      totalSaved: 0,
      errors: []
    };
    const [first, ...remaining] = entries;
    await chrome.storage.local.set({ [QUEUE_KEY]: { entries: remaining, state } });
    return processEntry(first, state, config, remaining);
  }
  async function processEntry(entry, state, config, remaining) {
    const result = entry.type === "keyword" ? await processKeywordEntry(entry.term, state, entry.platforms) : await processTrackedEntry(config);
    const updatedState = {
      ...state,
      totalCollected: state.totalCollected + result.collected,
      totalSaved: state.totalSaved + result.saved,
      errors: [...state.errors, ...result.errors]
    };
    if (remaining.length > 0) {
      await chrome.storage.local.set({ [QUEUE_KEY]: { entries: remaining, state: updatedState } });
      const label = remaining[0].type === "keyword" ? `"${remaining[0].term}"` : "tracked threads";
      console.log(`[Scraper] session done \u2014 scheduling next session (${label}) in 30s`);
      chrome.alarms.create("scraper-collect-next", { delayInMinutes: 0.5 });
    } else {
      await chrome.storage.local.remove([QUEUE_KEY]);
      await finaliseRun(updatedState);
    }
    return result;
  }
  async function continueQueue() {
    const data = await chrome.storage.local.get([QUEUE_KEY]);
    const queued = data[QUEUE_KEY];
    if (!queued || queued.entries.length === 0) {
      await chrome.storage.local.remove([QUEUE_KEY]);
      return;
    }
    const config = await getConfig();
    const [current, ...remaining] = queued.entries;
    await processEntry(current, queued.state, config, remaining);
  }
  async function finaliseRun(state) {
    console.log(`[Scraper] run complete \u2014 ${state.totalSaved} new items saved`);
    await chrome.storage.local.set({
      lastRun: (/* @__PURE__ */ new Date()).toISOString(),
      lastSaved: state.totalSaved,
      lastCollected: state.totalCollected,
      failureCount: 0
    });
    await incrementDaily(state.totalSaved);
    if (state.totalSaved > 0) {
      chrome.action.setBadgeText({ text: String(state.totalSaved) });
      chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
      setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3e4);
    }
    await recordRunLocal({
      runId: state.runId,
      ranAt: state.ranAt,
      triggeredBy: state.triggeredBy,
      terms: state.terms,
      platforms: state.platforms,
      collected: state.totalCollected,
      saved: state.totalSaved
    });
  }
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
      id: "save-post",
      title: "Save post to scraper",
      contexts: ["selection"]
    });
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== "save-post" || !tab?.id)
      return;
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__scraperSendSelection?.()
    });
  });
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === "scraper-collect") {
      const config = await getConfig();
      if (!config.enabled)
        return;
      if (!config.terms.length && !config.trackedUrls.length && !config.twitterProfiles.length)
        return;
      try {
        await startCollectRun(config, "auto");
      } catch (err) {
        console.error("[Scraper] run failed:", err);
        const localData = await chrome.storage.local.get(["failureCount"]);
        const newCount = (localData.failureCount ?? 0) + 1;
        await chrome.storage.local.set({ failureCount: newCount });
        if (newCount >= 3) {
          await chrome.alarms.clear("scraper-collect");
          await chrome.storage.sync.set({ collectConfig: { ...config, enabled: false } });
        }
      }
      return;
    }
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
          const keywordCount = config.platforms.length > 0 ? config.terms.length : 0;
          const trackedCount = config.trackedUrls.length > 0 || config.twitterProfiles.length > 0 ? 1 : 0;
          const totalSessions = keywordCount + trackedCount;
          const firstResult = await startCollectRun(config, "manual");
          sendResponse({
            ok: true,
            collected: firstResult.collected,
            saved: firstResult.saved,
            errors: firstResult.errors,
            pendingSessions: Math.max(0, totalSessions - 1)
          });
        } catch (err) {
          sendResponse({ ok: false, error: String(err) });
        }
      })();
      return true;
    }
    if (msg.type === "GET_CONTEXT") {
      sendResponse({ ok: true, entities: [] });
      return false;
    }
    if (msg.type === "SEND_ITEM") {
      (async () => {
        const allItems = [msg.payload, ...msg.replies ?? []];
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
})();
