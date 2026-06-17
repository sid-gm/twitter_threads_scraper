interface CollectConfig {
  terms: string[];
  platforms: Array<"twitter" | "threads">;
  intervalMinutes: number;
  enabled: boolean;
  twitterProfiles: string[];
  trackedUrls: string[];
}

interface StoredItem {
  url: string;
  title: string;
  body: string | null;
  author: string;
  publishedAt: string | null;
  platform: string;
  subtype: string;
  externalId: string | null;
  parentExternalId?: string | null;
  rootExternalId?: string | null;
  collectedAt?: string;
}

const DEFAULT_CONFIG: CollectConfig = {
  terms: [],
  platforms: ["twitter", "threads"],
  intervalMinutes: 60,
  enabled: false,
  twitterProfiles: [],
  trackedUrls: [],
};

// Elements
const acTerms = document.getElementById("ac-terms") as HTMLInputElement;
const acProfiles = document.getElementById("ac-profiles") as HTMLInputElement;
const acUrls = document.getElementById("ac-urls") as HTMLInputElement;
const acX = document.getElementById("ac-x") as HTMLInputElement;
const acThreads = document.getElementById("ac-threads") as HTMLInputElement;
const acInterval = document.getElementById("ac-interval") as HTMLSelectElement;
const acEnabled = document.getElementById("ac-enabled") as HTMLInputElement;
const acStatus = document.getElementById("ac-status")!;
const acError = document.getElementById("ac-error")!;
const runNowBtn = document.getElementById("btn-run-now") as HTMLButtonElement;
const downloadBtn = document.getElementById("btn-download") as HTMLButtonElement;
const clearBtn = document.getElementById("btn-clear") as HTMLButtonElement;
const totalCount = document.getElementById("total-count")!;
const todayCount = document.getElementById("today-count")!;
const resultsStatus = document.getElementById("results-status")!;

function splitList(raw: string): string[] {
  return raw.split(",").map((t) => t.trim()).filter((t) => t.length > 0);
}

function readConfigForm(): CollectConfig {
  const platforms: Array<"twitter" | "threads"> = [];
  if (acX.checked) platforms.push("twitter");
  if (acThreads.checked) platforms.push("threads");
  return {
    terms: splitList(acTerms.value),
    platforms,
    intervalMinutes: parseInt(acInterval.value, 10),
    enabled: acEnabled.checked,
    twitterProfiles: splitList(acProfiles.value).map((h) => h.replace(/^@/, "")),
    trackedUrls: splitList(acUrls.value),
  };
}

async function saveConfig(): Promise<CollectConfig> {
  const config = readConfigForm();
  await chrome.storage.sync.set({ collectConfig: config });
  return config;
}

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes === 1) return "1 min ago";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
}

async function loadState() {
  const syncData = await chrome.storage.sync.get(["collectConfig"]) as { collectConfig?: Partial<CollectConfig> };
  const config: CollectConfig = { ...DEFAULT_CONFIG, ...(syncData.collectConfig ?? {}) };

  acTerms.value = config.terms.join(", ");
  acProfiles.value = config.twitterProfiles.join(", ");
  acUrls.value = config.trackedUrls.join(", ");
  acX.checked = config.platforms.includes("twitter");
  acThreads.checked = config.platforms.includes("threads");
  acInterval.value = String(config.intervalMinutes);
  acEnabled.checked = config.enabled;

  const local = await chrome.storage.local.get(["collectedItems", "dailyCount", "lastRun", "lastSaved", "failureCount"]) as {
    collectedItems?: StoredItem[];
    dailyCount?: { date: string; count: number };
    lastRun?: string;
    lastSaved?: number;
    failureCount?: number;
  };

  const items = local.collectedItems ?? [];
  totalCount.textContent = String(items.length);
  const today = new Date().toISOString().slice(0, 10);
  todayCount.textContent = String(local.dailyCount?.date === today ? local.dailyCount.count : 0);

  const failureCount = local.failureCount ?? 0;
  if (failureCount >= 3) {
    acError.textContent = "Auto-collect paused — 3 consecutive errors. Re-enable to retry.";
    acError.style.display = "block";
  } else {
    acError.style.display = "none";
  }

  const statusParts: string[] = [];
  if (local.lastRun) {
    statusParts.push(`Last run: ${formatRelativeTime(local.lastRun)} · ${local.lastSaved ?? 0} new`);
  }
  if (config.enabled) {
    const alarm = await chrome.alarms.get("scraper-collect");
    if (alarm) {
      const minsUntil = Math.max(0, Math.round((alarm.scheduledTime - Date.now()) / 60000));
      statusParts.push(`Next run: in ${minsUntil} min`);
    }
  }
  acStatus.textContent = statusParts.join(" · ");

  resultsStatus.textContent = items.length > 0
    ? `${items.length} item${items.length === 1 ? "" : "s"} stored`
    : "No items collected yet";
}

// Persist config on any field change.
for (const el of [acTerms, acProfiles, acUrls, acX, acThreads, acInterval]) {
  el.addEventListener("change", () => { saveConfig(); });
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
  runNowBtn.textContent = "Running…";
  acStatus.textContent = "";

  const response = await chrome.runtime.sendMessage({ type: "RUN_COLLECT_NOW" }) as {
    ok: boolean;
    collected?: number;
    saved?: number;
    errors?: string[];
    error?: string;
    pendingSessions?: number;
  };

  runNowBtn.disabled = false;
  runNowBtn.textContent = "Run now";

  if (!response.ok) {
    acError.textContent = response.error ?? "Collection failed.";
    acError.style.display = "block";
  } else {
    acError.style.display = "none";
    const parts: string[] = [];
    parts.push(`${response.saved ?? 0} new items (session 1)`);
    if ((response.pendingSessions ?? 0) > 0) {
      parts.push(`${response.pendingSessions} more session${response.pendingSessions === 1 ? "" : "s"} running`);
    }
    if (response.errors?.length) {
      parts.push(`${response.errors.length} error(s)`);
    }
    acStatus.textContent = parts.join(" · ");
    await loadState();
  }
});

downloadBtn.addEventListener("click", async () => {
  const local = await chrome.storage.local.get(["collectedItems", "runHistory"]) as {
    collectedItems?: StoredItem[];
    runHistory?: unknown[];
  };
  const items = local.collectedItems ?? [];
  if (items.length === 0) {
    resultsStatus.textContent = "Nothing to download yet.";
    return;
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    count: items.length,
    runs: local.runHistory ?? [],
    items,
  };

  // Data URL avoids depending on the popup staying open (a blob URL can be
  // revoked when the popup closes mid-download).
  const json = JSON.stringify(payload, null, 2);
  const href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
  const a = document.createElement("a");
  a.href = href;
  a.download = `scrape-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  resultsStatus.textContent = `Downloaded ${items.length} items.`;
});

clearBtn.addEventListener("click", async () => {
  const local = await chrome.storage.local.get(["collectedItems"]) as { collectedItems?: StoredItem[] };
  const count = (local.collectedItems ?? []).length;
  if (count === 0) {
    resultsStatus.textContent = "Already empty.";
    return;
  }
  if (!confirm(`Delete all ${count} stored items? Download a JSON first if you want to keep them.`)) return;
  await chrome.storage.local.remove(["collectedItems", "runHistory", "dailyCount", "lastRun", "lastSaved", "lastCollected"]);
  await loadState();
  resultsStatus.textContent = "Cleared.";
});

loadState();
