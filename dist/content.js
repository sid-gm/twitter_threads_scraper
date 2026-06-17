(() => {
  // content.ts
  function extractTweetFromArticle(article, fallbackText = "") {
    const body = article.querySelector('[data-testid="tweetText"]')?.textContent ?? fallbackText;
    const authorEl = article.querySelector('[data-testid="User-Name"] a');
    const author = authorEl?.textContent?.replace(/^@/, "") ?? void 0;
    const timeEl = article.querySelector("time");
    const publishedAt = timeEl?.getAttribute("datetime") ?? void 0;
    const statusLink = article.querySelector('a[href*="/status/"]');
    const canonicalUrl = statusLink ? `https://x.com${new URL(statusLink.href).pathname}` : window.location.href;
    const externalId = canonicalUrl.match(/\/status\/(\d+)/)?.[1];
    return { url: canonicalUrl, title: body.slice(0, 200), body, author, platform: "twitter", subtype: "x_post", externalId, publishedAt };
  }
  function extractTweet(selectedText) {
    const url = window.location.href;
    try {
      const anchor = window.getSelection()?.anchorNode;
      let article = null;
      if (anchor) {
        let node = anchor instanceof Element ? anchor : anchor.parentElement;
        while (node && node !== document.body) {
          if (node instanceof Element && node.matches('article[data-testid="tweet"]')) {
            article = node;
            break;
          }
          node = node.parentElement;
        }
      }
      if (!article)
        article = document.querySelector('article[data-testid="tweet"]');
      if (!article)
        return { url, title: selectedText.slice(0, 200), body: selectedText, platform: "twitter", subtype: "x_post" };
      return extractTweetFromArticle(article, selectedText);
    } catch {
      return { url, title: selectedText.slice(0, 200), body: selectedText, platform: "twitter", subtype: "x_post" };
    }
  }
  function extractVisibleReplies(mainExternalId) {
    const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
    const replies = [];
    for (const article of articles) {
      const statusLink = article.querySelector('a[href*="/status/"]');
      const articleId = statusLink ? new URL(statusLink.href).pathname.match(/\/status\/(\d+)/)?.[1] : void 0;
      if (!articleId || articleId === mainExternalId)
        continue;
      const item = extractTweetFromArticle(article);
      item.subtype = "x_reply";
      replies.push(item);
    }
    return replies;
  }
  function extractThreadsPost(selectedText) {
    const url = window.location.href;
    try {
      const anchor = window.getSelection()?.anchorNode;
      let article = null;
      if (anchor) {
        let node = anchor instanceof Element ? anchor : anchor.parentElement;
        while (node && node !== document.body) {
          if (node instanceof Element && (node.matches("article") || node.matches('div[role="article"]'))) {
            article = node;
            break;
          }
          node = node.parentElement;
        }
      }
      if (!article)
        article = document.querySelector('article, div[role="article"]');
      const authorEl = article?.querySelector('a[href^="/@"]');
      const author = authorEl?.getAttribute("href")?.replace("/@", "") ?? void 0;
      const body = article?.querySelector("[data-pressable-container]")?.textContent ?? selectedText;
      const externalId = url.match(/\/post\/([A-Za-z0-9_-]+)/)?.[1];
      return { url, title: body.slice(0, 200), body, author, platform: "threads", subtype: "threads_post", externalId };
    } catch {
      return { url, title: selectedText.slice(0, 200), body: selectedText, platform: "threads", subtype: "threads_post" };
    }
  }
  function extractItem(selectedText) {
    const url = window.location.href;
    if (/x\.com|twitter\.com/.test(url))
      return extractTweet(selectedText);
    if (/threads\.(net|com)/.test(url))
      return extractThreadsPost(selectedText);
    return { url, title: selectedText.slice(0, 200), body: selectedText, platform: "manual" };
  }
  function showToast(text, type) {
    const el = document.createElement("div");
    el.textContent = text;
    el.style.cssText = `
    position:fixed;bottom:24px;right:24px;z-index:2147483647;
    background:${type === "success" ? "#16a34a" : "#dc2626"};
    color:#fff;padding:10px 16px;border-radius:8px;
    font-family:system-ui,sans-serif;font-size:13px;
    box-shadow:0 4px 12px rgba(0,0,0,0.15);pointer-events:none;
  `;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }
  var pickerEl = null;
  function removePickerPanel() {
    pickerEl?.remove();
    pickerEl = null;
  }
  function showPickerPanel(item, anchorRect, replies) {
    removePickerPanel();
    const panel = document.createElement("div");
    panel.style.cssText = `
    position:fixed;
    top:${Math.max(8, anchorRect.top - 130)}px;
    left:${Math.min(window.innerWidth - 224, anchorRect.left + anchorRect.width / 2 - 110)}px;
    z-index:2147483647;
    width:220px;
    background:#fff;
    border:1px solid #d4cfc6;
    border-radius:10px;
    box-shadow:0 8px 24px rgba(0,0,0,0.15);
    font-family:system-ui,sans-serif;
    font-size:13px;
    overflow:hidden;
  `;
    const header = document.createElement("div");
    header.style.cssText = `
    padding:9px 12px 8px;
    border-bottom:1px solid #e8e4dc;
    display:flex;align-items:center;justify-content:space-between;
  `;
    const title = document.createElement("span");
    title.style.cssText = "font-weight:600;font-size:12px;color:#1a1a1a;";
    title.textContent = "Save post";
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "\u2715";
    closeBtn.style.cssText = `
    background:none;border:none;cursor:pointer;color:#888;
    font-size:12px;padding:0;line-height:1;
  `;
    closeBtn.addEventListener("click", removePickerPanel);
    header.appendChild(title);
    header.appendChild(closeBtn);
    const body = document.createElement("div");
    body.style.cssText = "padding:10px 12px;";
    const preview = document.createElement("div");
    preview.style.cssText = `
    font-size:11px;color:#888;margin-bottom:10px;
    padding:5px 7px;background:#faf9f6;border-radius:4px;
    border:1px solid #e8e4dc;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  `;
    preview.textContent = item.title ?? item.body ?? item.url;
    preview.title = item.title ?? item.body ?? item.url;
    let includeRepliesCheckbox = null;
    if (replies && replies.length > 0) {
      const repliesRow = document.createElement("label");
      repliesRow.style.cssText = `
      display:flex;align-items:center;gap:6px;
      margin-bottom:10px;cursor:pointer;
      font-size:12px;color:#444;
    `;
      includeRepliesCheckbox = document.createElement("input");
      includeRepliesCheckbox.type = "checkbox";
      includeRepliesCheckbox.checked = true;
      includeRepliesCheckbox.style.cssText = "cursor:pointer;accent-color:#1a1a1a;";
      const repliesLabel = document.createElement("span");
      repliesLabel.textContent = `Include ${replies.length} repl${replies.length === 1 ? "y" : "ies"}`;
      repliesRow.appendChild(includeRepliesCheckbox);
      repliesRow.appendChild(repliesLabel);
      body.appendChild(repliesRow);
    }
    const sendBtn = document.createElement("button");
    sendBtn.textContent = "Save";
    sendBtn.style.cssText = `
    width:100%;padding:7px;border:none;border-radius:6px;
    background:#1a1a1a;color:#faf9f6;
    font-size:13px;font-weight:500;cursor:pointer;
  `;
    sendBtn.addEventListener("click", async () => {
      const replyItems = includeRepliesCheckbox?.checked && replies?.length ? replies : void 0;
      sendBtn.textContent = "Saving\u2026";
      sendBtn.style.opacity = "0.6";
      sendBtn.style.cursor = "not-allowed";
      chrome.runtime.sendMessage({ type: "SEND_ITEM", payload: item, replies: replyItems }, (response) => {
        removePickerPanel();
        if (chrome.runtime.lastError || !response?.ok) {
          showToast("Failed to save", "error");
        } else {
          const total = 1 + (replyItems?.length ?? 0);
          showToast(total > 1 ? `\u2713 Saved ${total} items` : "\u2713 Saved", "success");
        }
      });
    });
    body.appendChild(preview);
    body.appendChild(sendBtn);
    panel.appendChild(header);
    panel.appendChild(body);
    document.body.appendChild(panel);
    pickerEl = panel;
    setTimeout(() => {
      document.addEventListener("mousedown", onOutsideClick, { once: false });
    }, 50);
  }
  function onOutsideClick(e) {
    if (pickerEl && !pickerEl.contains(e.target)) {
      removePickerPanel();
      document.removeEventListener("mousedown", onOutsideClick);
    }
  }
  function initiateCapture(selectedText, anchorRect) {
    const item = extractItem(selectedText);
    const isTwitterThread = /x\.com|twitter\.com/.test(window.location.href) && /\/status\/\d+/.test(window.location.href);
    const replies = isTwitterThread ? extractVisibleReplies(item.externalId) : void 0;
    showPickerPanel(item, anchorRect, replies);
  }
  var floatingBtn = null;
  var hideTimeout = null;
  function removeFloatingBtn() {
    floatingBtn?.remove();
    floatingBtn = null;
    if (hideTimeout)
      clearTimeout(hideTimeout);
  }
  function showFloatingBtn(selection) {
    removeFloatingBtn();
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height)
      return;
    const btn = document.createElement("button");
    btn.textContent = "\u2193 Save";
    btn.style.cssText = `
    position:fixed;
    top:${rect.top - 36}px;
    left:${rect.left + rect.width / 2}px;
    transform:translateX(-50%);
    z-index:2147483646;
    background:#1a1a1a;color:#faf9f6;
    border:none;border-radius:20px;padding:5px 12px;
    font-family:system-ui,sans-serif;font-size:12px;font-weight:500;
    cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.25);white-space:nowrap;
  `;
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = selection.toString().trim();
      const rect2 = range.getBoundingClientRect();
      removeFloatingBtn();
      initiateCapture(text, rect2);
    });
    document.body.appendChild(btn);
    floatingBtn = btn;
    hideTimeout = setTimeout(removeFloatingBtn, 3e3);
  }
  document.addEventListener("mouseup", (e) => {
    if (floatingBtn && floatingBtn.contains(e.target))
      return;
    if (pickerEl && pickerEl.contains(e.target))
      return;
    const selection = window.getSelection();
    if (!selection || selection.toString().trim().length < 20) {
      removeFloatingBtn();
      return;
    }
    showFloatingBtn(selection);
  });
  document.addEventListener("scroll", () => {
    removeFloatingBtn();
    removePickerPanel();
  }, { passive: true });
  window.__scraperSendSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.toString().trim().length === 0) {
      showToast("No text selected", "error");
      return;
    }
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    initiateCapture(selection.toString().trim(), rect);
  };
})();
