/* ── Background Service Worker ── */

// ─── Helpers ──────────────────────────────────────────

/** Flatten the bookmark tree into a flat list of { id, title, url, parentTitle }. */
/** Build a favicon URL from the bookmark's own domain. */
function faviconUrl(pageUrl) {
  if (!pageUrl) return '';
  try {
    const u = new URL(pageUrl);
    return u.origin + '/favicon.ico';
  } catch {
    return '';
  }
}

function flattenBookmarks(nodes, folderPath = '') {
  const list = [];
  for (const node of nodes) {
    if (node.url) {
      list.push({
        id: node.id,
        title: node.title || '',
        url: node.url,
        favicon: faviconUrl(node.url),
        parentTitle: folderPath,
        folderPath,
      });
    }
    if (node.children) {
      const name = node.title || '';
      const childPath = folderPath
        ? (name ? folderPath + ' / ' + name : folderPath)
        : name;
      list.push(...flattenBookmarks(node.children, childPath));
    }
  }
  return list;
}

/** Get all bookmarks flattened. */
async function getAllBookmarks() {
  const tree = await chrome.bookmarks.getTree();
  return flattenBookmarks(tree);
}

/** Get the shortcut config map from storage. */
async function getShortcuts() {
  const { shortcuts = {} } = await chrome.storage.sync.get('shortcuts');
  return shortcuts;
}

/** Retrieve children of a bookmark folder by id (recursive tree). */
async function getFolderTree(folderId) {
  const children = await chrome.bookmarks.getChildren(folderId);
  const items = [];
  for (const child of children) {
    if (child.url) {
      items.push({ id: child.id, title: child.title, url: child.url, favicon: faviconUrl(child.url) });
    } else {
      const subItems = await getFolderTree(child.id);
      items.push({ id: child.id, title: child.title, url: null, favicon: '', children: subItems });
    }
  }
  return items;
}

/** Check if we can inject into a tab. */
function canInject(tab) {
  if (!tab?.url) return false;
  return /^https?:\/\/|^file:\/\//.test(tab.url);
}

/** Get active tab. */
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Inject overlay CSS (idempotent). */
async function injectCSS(tabId) {
  await chrome.scripting.insertCSS({
    target: { tabId },
    files: ['content/overlay.css'],
  });
}

// ─── Command handling ─────────────────────────────────

chrome.commands.onCommand.addListener(async (command) => {
  console.log('[BM] Command:', command);
  try {
    if (command === 'open-search-overlay') {
      await openSearchOverlay();
      return;
    }
    const m = command.match(/^trigger-shortcut-(\d+)$/);
    if (m) await handleShortcutSlot(m[1]);
  } catch (err) {
    console.error('[BM] Error:', err);
  }
});

// ─── Shortcut slot execution ──────────────────────────

async function handleShortcutSlot(slotId) {
  const shortcuts = await getShortcuts();
  const mapping = shortcuts[slotId];
  if (!mapping) {
    console.warn('[BM] Slot', slotId, 'not configured');
    return;
  }
  console.log('[BM] Slot', slotId, '→', mapping.type, mapping.bookmarkId);

  if (mapping.type === 'folder') {
    await openBookmarkFolder(mapping.bookmarkId);
  } else {
    await openOrSwitchToBookmark(mapping.bookmarkId);
  }
}

/** Open or switch to a bookmark URL. */
async function openOrSwitchToBookmark(bookmarkId) {
  const [node] = await chrome.bookmarks.get(bookmarkId);
  if (!node?.url) return;

  const url = node.url;
  try {
    const tabs = await chrome.tabs.query({ url: matchPatternForUrl(url) });
    if (tabs.length > 0) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      await chrome.windows.update(tabs[0].windowId, { focused: true });
      return;
    }
  } catch (_) {
    // tabs.query can fail on certain URL patterns; fall through to create
  }
  await chrome.tabs.create({ url, active: true });
}

function matchPatternForUrl(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname + u.search;
  } catch {
    return url;
  }
}

// ─── Folder overlay ───────────────────────────────────

async function openBookmarkFolder(folderId) {
  const folderItems = await getFolderTree(folderId);
  let tab = await getActiveTab();
  if (!tab) return;

  if (!canInject(tab)) {
    // Fallback: open a new tab, then inject once it loads
    tab = await chrome.tabs.create({ url: 'about:blank', active: true });
    // Wait for the tab to become ready
    await new Promise((resolve) => {
      function listener(tabId, info) {
        if (tabId === tab.id && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  await injectCSS(tab.id);

  // Inject a self-executing function with the data baked in — no message passing
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: showFolderOverlay,
    args: [folderItems],
  });
}

/**
 * This function runs IN the page context.
 * It receives folder items as an argument directly — no message listener needed.
 */
function showFolderOverlay(items) {
  // Remove any existing overlay
  const old = document.getElementById('__bm_overlay');
  if (old) old.remove();

  // Blur whatever element currently has focus so keys we handle (arrows,
  // enter, escape) don't also get delivered to a focused page field.
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }

  const overlay = document.createElement('div');
  overlay.id = '__bm_overlay';
  overlay.className = 'bm-overlay';

  const backdrop = document.createElement('div');
  backdrop.className = 'bm-backdrop';
  backdrop.addEventListener('click', () => overlay.remove());

  const card = document.createElement('div');
  card.className = 'bm-card bm-card-folder';

  const header = document.createElement('div');
  header.className = 'bm-folder-title';
  header.textContent = 'Bookmarks';

  const listEl = document.createElement('ul');
  listEl.className = 'bm-list';

  let selectedIdx = 0;

  function defaultFavicon() {
    const span = document.createElement('span');
    span.className = 'bm-item-favicon bm-item-favicon-default';
    span.textContent = '🌐';
    return span;
  }

  function renderItems(itemList, container) {
    for (const item of itemList) {
      const li = document.createElement('li');
      li.className = 'bm-item';

      if (item.url) {
        // Bookmark link
        const icon = document.createElement('img');
        icon.className = 'bm-item-favicon';
        icon.src = item.favicon || '';
        icon.width = 16;
        icon.height = 16;
        icon.alt = '';
        icon.onerror = function () { this.replaceWith(defaultFavicon()); };

        const title = document.createElement('span');
        title.className = 'bm-item-title';
        title.textContent = item.title || '(no title)';

        const url = document.createElement('span');
        url.className = 'bm-item-url';
        url.textContent = item.url.length > 60 ? item.url.slice(0, 60) + '…' : item.url;

        li.appendChild(icon);
        const textWrap = document.createElement('div');
        textWrap.className = 'bm-item-text';
        textWrap.appendChild(title);
        textWrap.appendChild(url);
        li.appendChild(textWrap);

        li.addEventListener('click', () => {
          chrome.runtime.sendMessage({ type: 'OPEN_URL', url: item.url });
          overlay.remove();
        });
      } else {
        // Sub-folder
        const icon = document.createElement('span');
        icon.className = 'bm-item-favicon bm-item-folder-icon';
        icon.textContent = '📁';

        const title = document.createElement('span');
        title.className = 'bm-item-title';
        title.textContent = item.title || '(folder)';

        const arrow = document.createElement('span');
        arrow.className = 'bm-folder-arrow';
        arrow.textContent = '▸';

        li.appendChild(icon);
        li.appendChild(title);
        li.appendChild(arrow);

        // Sub-menu
        if (item.children && item.children.length > 0) {
          const subList = document.createElement('ul');
          subList.className = 'bm-submenu';
          renderItems(item.children, subList);
          li.appendChild(subList);
          li.classList.add('bm-has-submenu');
        }
      }

      container.appendChild(li);
    }
  }

  renderItems(items, listEl);

  // Keyboard navigation
  function updateSelection() {
    const all = listEl.querySelectorAll(':scope > .bm-item');
    all.forEach((el, i) => {
      el.classList.toggle('bm-selected', i === selectedIdx);
    });
    const sel = all[selectedIdx];
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  function onKeyDown(e) {
    const all = listEl.querySelectorAll(':scope > .bm-item');
    if (e.key === 'Escape') {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIdx = Math.min(selectedIdx + 1, all.length - 1);
      updateSelection();
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIdx = Math.max(selectedIdx - 1, 0);
      updateSelection();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const sel = all[selectedIdx];
      if (sel) sel.click();
    }
  }
  document.addEventListener('keydown', onKeyDown);

  card.appendChild(header);
  card.appendChild(listEl);
  overlay.appendChild(backdrop);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  updateSelection();
}

// ─── Search overlay ──────────────────────────────────

async function openSearchOverlay() {
  let tab = await getActiveTab();
  if (!tab) return;

  if (!canInject(tab)) {
    // Fallback: open a new tab, then inject once it loads
    tab = await chrome.tabs.create({ url: 'about:blank', active: true });
    await new Promise((resolve) => {
      function listener(tabId, info) {
        if (tabId === tab.id && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  const bookmarks = await getAllBookmarks();

  await injectCSS(tab.id);

  // Inject fuzzy search lib first
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['lib/fuzzy.js'],
  });

  // Then inject the overlay function with bookmark data
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: showSearchOverlay,
    args: [bookmarks],
  });
}

/**
 * Runs IN the page. Receives bookmarks array directly.
 */
function showSearchOverlay(bookmarks) {
  // Remove any existing overlay
  const old = document.getElementById('__bm_overlay');
  if (old) old.remove();

  // Blur whatever element currently has focus on the page (e.g. a login
  // field with WebAuthn/passkey autofill) so keystrokes can't leak into it
  // during the brief window before our own input steals focus.
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }

  let selectedIndex = 0;
  let results = [];

  const overlay = document.createElement('div');
  overlay.id = '__bm_overlay';
  overlay.className = 'bm-overlay';

  const backdrop = document.createElement('div');
  backdrop.className = 'bm-backdrop';
  backdrop.addEventListener('click', close);

  const card = document.createElement('div');
  card.className = 'bm-card';

  const input = document.createElement('input');
  input.className = 'bm-input';
  input.type = 'text';
  input.placeholder = 'Search bookmarks…';
  input.autocomplete = 'off';
  input.spellcheck = false;

  const list = document.createElement('ul');
  list.className = 'bm-list';

  function close() {
    overlay.remove();
  }

  function defaultFavicon() {
    const span = document.createElement('span');
    span.className = 'bm-item-favicon bm-item-favicon-default';
    span.textContent = '🌐';
    return span;
  }

  function render() {
    list.innerHTML = '';
    results.forEach((r, i) => {
      const li = document.createElement('li');
      li.className = 'bm-item' + (i === selectedIndex ? ' bm-selected' : '');

      // Favicon
      const fav = document.createElement('img');
      fav.className = 'bm-item-favicon';
      fav.src = r.bookmark.favicon || '';
      fav.width = 16;
      fav.height = 16;
      fav.alt = '';
      fav.onerror = function () { this.replaceWith(defaultFavicon()); };

      const titleSpan = document.createElement('span');
      titleSpan.className = 'bm-item-title';

      const urlSpan = document.createElement('span');
      urlSpan.className = 'bm-item-url';

      const bTitle = r.bookmark.title || '(no title)';
      const bUrl = r.bookmark.url || '';
      const truncUrl = bUrl.length > 80 ? bUrl.slice(0, 80) + '…' : bUrl;

      // Highlight matched chars
      if (r.titleIndices && r.titleIndices.length > 0) {
        titleSpan.innerHTML = hlChars(bTitle, r.titleIndices);
      } else {
        titleSpan.textContent = bTitle;
      }

      if (r.urlIndices && r.urlIndices.length > 0) {
        urlSpan.innerHTML = hlChars(truncUrl, r.urlIndices);
      } else {
        urlSpan.textContent = truncUrl;
      }

      li.appendChild(fav);
      const textWrap = document.createElement('div');
      textWrap.className = 'bm-item-text';
      textWrap.appendChild(titleSpan);

      // Breadcrumb
      const pathStr = r.bookmark.folderPath || r.bookmark.parentTitle || '';
      const pathParts = pathStr.split(' / ').filter(Boolean);
      if (pathParts.length > 0) {
        const crumb = document.createElement('span');
        crumb.className = 'bm-item-breadcrumb';
        crumb.textContent = pathParts.join(' › ');
        textWrap.appendChild(crumb);
      }

      textWrap.appendChild(urlSpan);
      li.appendChild(textWrap);
      li.addEventListener('click', () => {
        if (bUrl) {
          chrome.runtime.sendMessage({ type: 'OPEN_URL', url: bUrl });
          close();
        }
      });
      li.addEventListener('mouseenter', () => {
        selectedIndex = i;
        updateSelection();
      });
      list.appendChild(li);
    });

    const sel = list.querySelector('.bm-selected');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  function updateSelection() {
    const items = list.querySelectorAll('.bm-item');
    items.forEach((el, idx) => {
      el.classList.toggle('bm-selected', idx === selectedIndex);
    });
  }

  function hlChars(text, indices) {
    const set = new Set(indices);
    let html = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      html += set.has(i) ? '<mark class="bm-hl">' + ch + '</mark>' : ch;
    }
    return html;
  }

  input.addEventListener('input', () => {
    const q = input.value.trim();
    // fuzzySearch is available in the page from the previously injected lib/fuzzy.js
    results = typeof fuzzySearch === 'function' ? fuzzySearch(bookmarks, q, 30) : [];
    selectedIndex = 0;
    render();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, results.length - 1);
      updateSelection();
      const sel = list.querySelector('.bm-selected');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, 0);
      updateSelection();
      const sel = list.querySelector('.bm-selected');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (results[selectedIndex]?.bookmark?.url) {
        chrome.runtime.sendMessage({ type: 'OPEN_URL', url: results[selectedIndex].bookmark.url });
        close();
      }
    }
  });

  // Initial render: show all bookmarks
  results = typeof fuzzySearch === 'function' ? fuzzySearch(bookmarks, '', 30) : [];
  render();

  card.appendChild(input);
  card.appendChild(list);
  overlay.appendChild(backdrop);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  // Focus synchronously so no keystroke can slip through to the page.
  input.focus();
  // Fallback in case something on the page steals focus back during layout.
  requestAnimationFrame(() => input.focus());
}

// ─── Messages from content script / popup ─────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'OPEN_URL') {
    openOrSwitchByUrl(msg.url);
    trackUsage(msg.url);
  }
  if (msg.type === 'OPEN_FOLDER_ITEM') {
    openOrSwitchByUrl(msg.url);
  }
  if (msg.type === 'GET_BOOKMARKS') {
    getAllBookmarks().then((bm) => sendResponse(bm));
    return true;
  }
  if (msg.type === 'GET_SHORTCUTS') {
    getShortcuts().then((s) => sendResponse(s));
    return true;
  }
  if (msg.type === 'GET_USAGE_COUNTS') {
    chrome.storage.local.get('usageCounts').then((d) => sendResponse(d.usageCounts || {}));
    return true;
  }
});

/** Track how often a URL is opened for frecency boosting. */
async function trackUsage(url) {
  if (!url) return;
  const { usageCounts = {} } = await chrome.storage.local.get('usageCounts');
  usageCounts[url] = (usageCounts[url] || 0) + 1;
  await chrome.storage.local.set({ usageCounts });
}

async function openOrSwitchByUrl(url) {
  if (!url) return;
  try {
    const tabs = await chrome.tabs.query({ url: matchPatternForUrl(url) });
    if (tabs.length > 0) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      await chrome.windows.update(tabs[0].windowId, { focused: true });
      return;
    }
  } catch (_) { }
  await chrome.tabs.create({ url, active: true });
}
