(() => {
  // popup.ts
  var DEFAULT_CONFIG = {
    terms: [],
    platforms: ["twitter", "threads"],
    intervalMinutes: 60,
    enabled: false,
    twitterProfiles: [],
    trackedUrls: []
  };
  var acTerms = document.getElementById("ac-terms");
  var acProfiles = document.getElementById("ac-profiles");
  var acUrls = document.getElementById("ac-urls");
  var acX = document.getElementById("ac-x");
  var acThreads = document.getElementById("ac-threads");
  var acInterval = document.getElementById("ac-interval");
  var acEnabled = document.getElementById("ac-enabled");
  var acStatus = document.getElementById("ac-status");
  var acError = document.getElementById("ac-error");
  var runNowBtn = document.getElementById("btn-run-now");
  var downloadBtn = document.getElementById("btn-download");
  var clearBtn = document.getElementById("btn-clear");
  var totalCount = document.getElementById("total-count");
  var todayCount = document.getElementById("today-count");
  var resultsStatus = document.getElementById("results-status");
  function splitList(raw) {
    return raw.split(",").map((t) => t.trim()).filter((t) => t.length > 0);
  }
  function readConfigForm() {
    const platforms = [];
    if (acX.checked)
      platforms.push("twitter");
    if (acThreads.checked)
      platforms.push("threads");
    return {
      terms: splitList(acTerms.value),
      platforms,
      intervalMinutes: parseInt(acInterval.value, 10),
      enabled: acEnabled.checked,
      twitterProfiles: splitList(acProfiles.value).map((h) => h.replace(/^@/, "")),
      trackedUrls: splitList(acUrls.value)
    };
  }
  async function saveConfig() {
    const config = readConfigForm();
    await chrome.storage.sync.set({ collectConfig: config });
    return config;
  }
  function formatRelativeTime(isoString) {
    const diff = Date.now() - new Date(isoString).getTime();
    const minutes = Math.floor(diff / 6e4);
    if (minutes < 1)
      return "just now";
    if (minutes === 1)
      return "1 min ago";
    if (minutes < 60)
      return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }
  async function loadState() {
    const syncData = await chrome.storage.sync.get(["collectConfig"]);
    const config = { ...DEFAULT_CONFIG, ...syncData.collectConfig ?? {} };
    acTerms.value = config.terms.join(", ");
    acProfiles.value = config.twitterProfiles.join(", ");
    acUrls.value = config.trackedUrls.join(", ");
    acX.checked = config.platforms.includes("twitter");
    acThreads.checked = config.platforms.includes("threads");
    acInterval.value = String(config.intervalMinutes);
    acEnabled.checked = config.enabled;
    const local = await chrome.storage.local.get(["collectedItems", "dailyCount", "lastRun", "lastSaved", "failureCount"]);
    const items = local.collectedItems ?? [];
    totalCount.textContent = String(items.length);
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    todayCount.textContent = String(local.dailyCount?.date === today ? local.dailyCount.count : 0);
    const failureCount = local.failureCount ?? 0;
    if (failureCount >= 3) {
      acError.textContent = "Auto-collect paused \u2014 3 consecutive errors. Re-enable to retry.";
      acError.style.display = "block";
    } else {
      acError.style.display = "none";
    }
    const statusParts = [];
    if (local.lastRun) {
      statusParts.push(`Last run: ${formatRelativeTime(local.lastRun)} \xB7 ${local.lastSaved ?? 0} new`);
    }
    if (config.enabled) {
      const alarm = await chrome.alarms.get("scraper-collect");
      if (alarm) {
        const minsUntil = Math.max(0, Math.round((alarm.scheduledTime - Date.now()) / 6e4));
        statusParts.push(`Next run: in ${minsUntil} min`);
      }
    }
    acStatus.textContent = statusParts.join(" \xB7 ");
    resultsStatus.textContent = items.length > 0 ? `${items.length} item${items.length === 1 ? "" : "s"} stored` : "No items collected yet";
  }
  for (const el of [acTerms, acProfiles, acUrls, acX, acThreads, acInterval]) {
    el.addEventListener("change", () => {
      saveConfig();
    });
  }
  acEnabled.addEventListener("change", async () => {
    const config = await saveConfig();
    if (config.enabled) {
      await chrome.storage.local.set({ failureCount: 0 });
      chrome.alarms.create("scraper-collect", { periodInMinutes: config.intervalMinutes });
    } else {
      chrome.alarms.clear("scraper-collect");
    }
    await loadState();
  });
  runNowBtn.addEventListener("click", async () => {
    await saveConfig();
    runNowBtn.disabled = true;
    runNowBtn.textContent = "Running\u2026";
    acStatus.textContent = "";
    const response = await chrome.runtime.sendMessage({ type: "RUN_COLLECT_NOW" });
    runNowBtn.disabled = false;
    runNowBtn.textContent = "Run now";
    if (!response.ok) {
      acError.textContent = response.error ?? "Collection failed.";
      acError.style.display = "block";
    } else {
      acError.style.display = "none";
      const parts = [];
      parts.push(`${response.saved ?? 0} new items (session 1)`);
      if ((response.pendingSessions ?? 0) > 0) {
        parts.push(`${response.pendingSessions} more session${response.pendingSessions === 1 ? "" : "s"} running`);
      }
      if (response.errors?.length) {
        parts.push(`${response.errors.length} error(s)`);
      }
      acStatus.textContent = parts.join(" \xB7 ");
      await loadState();
    }
  });
  downloadBtn.addEventListener("click", async () => {
    const local = await chrome.storage.local.get(["collectedItems", "runHistory"]);
    const items = local.collectedItems ?? [];
    if (items.length === 0) {
      resultsStatus.textContent = "Nothing to download yet.";
      return;
    }
    const payload = {
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      count: items.length,
      runs: local.runHistory ?? [],
      items
    };
    const json = JSON.stringify(payload, null, 2);
    const href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
    const a = document.createElement("a");
    a.href = href;
    a.download = `scrape-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    resultsStatus.textContent = `Downloaded ${items.length} items.`;
  });
  clearBtn.addEventListener("click", async () => {
    const local = await chrome.storage.local.get(["collectedItems"]);
    const count = (local.collectedItems ?? []).length;
    if (count === 0) {
      resultsStatus.textContent = "Already empty.";
      return;
    }
    if (!confirm(`Delete all ${count} stored items? Download a JSON first if you want to keep them.`))
      return;
    await chrome.storage.local.remove(["collectedItems", "runHistory", "dailyCount", "lastRun", "lastSaved", "lastCollected"]);
    await loadState();
    resultsStatus.textContent = "Cleared.";
  });
  loadState();
})();
