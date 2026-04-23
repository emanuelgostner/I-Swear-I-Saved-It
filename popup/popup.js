/* ── Popup ── */

let bookmarks = [];
let usageCounts = {};
let selectedIndex = 0;
let results = [];
let debounceTimer = null;

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('optionsLink').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  // Load bookmarks and usage counts in parallel
  const [bm, shortcuts, counts] = await Promise.all([
    new Promise((resolve) => chrome.runtime.sendMessage({ type: 'GET_BOOKMARKS' }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ type: 'GET_SHORTCUTS' }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ type: 'GET_USAGE_COUNTS' }, resolve)),
  ]);

  bookmarks = bm;
  usageCounts = counts || {};

  renderShortcuts(shortcuts);

  const input = document.getElementById('searchInput');
  const list = document.getElementById('resultsList');

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const query = input.value.trim();
      results = fuzzySearch(bookmarks, query, 15, usageCounts);
      selectedIndex = 0;
      renderResults(list, query);
    }, 80);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, results.length - 1);
      renderResults(list, input.value.trim());
      scrollSelectedIntoView(list);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, 0);
      renderResults(list, input.value.trim());
      scrollSelectedIntoView(list);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[selectedIndex]) {
        const url = results[selectedIndex].bookmark.url;
        if (url) {
          chrome.runtime.sendMessage({ type: 'OPEN_URL', url });
          window.close();
        }
      }
    }
  });

  input.focus();
});

/** Build a span with highlighted matched characters. */
function highlightText(text, indices) {
  if (!indices || indices.length === 0) {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  }

  const container = document.createDocumentFragment();
  const indexSet = new Set(indices);
  let i = 0;
  while (i < text.length) {
    if (indexSet.has(i)) {
      const mark = document.createElement('mark');
      mark.className = 'hl';
      // Group consecutive highlighted chars
      let end = i;
      while (end < text.length && indexSet.has(end)) end++;
      mark.textContent = text.slice(i, end);
      container.appendChild(mark);
      i = end;
    } else {
      let end = i;
      while (end < text.length && !indexSet.has(end)) end++;
      container.appendChild(document.createTextNode(text.slice(i, end)));
      i = end;
    }
  }
  return container;
}

function scrollSelectedIntoView(list) {
  const selected = list.querySelector('.result-item.selected');
  if (selected) selected.scrollIntoView({ block: 'nearest' });
}

function renderResults(list, query) {
  list.innerHTML = '';

  if (query && results.length === 0) {
    const li = document.createElement('li');
    li.className = 'no-results';
    li.textContent = 'No matching bookmarks found.';
    list.appendChild(li);
    return;
  }

  results.forEach((r, i) => {
    const li = document.createElement('li');
    li.className = 'result-item' + (i === selectedIndex ? ' selected' : '');

    const title = document.createElement('span');
    title.className = 'result-title';
    title.appendChild(highlightText(r.bookmark.title || '(no title)', r.titleIndices));

    const url = document.createElement('span');
    url.className = 'result-url';
    const urlText = (r.bookmark.url || '').slice(0, 60);
    url.appendChild(highlightText(urlText, r.urlIndices));

    li.appendChild(title);

    // Show breadcrumb of folder location
    const pathStr = r.bookmark.folderPath || r.bookmark.parentTitle || '';
    const parts = pathStr.split(' / ').filter(Boolean);
    if (parts.length > 0) {
      const crumb = document.createElement('span');
      crumb.className = 'result-breadcrumb';
      crumb.textContent = parts.join(' › ');
      li.appendChild(crumb);
    }

    li.appendChild(url);

    li.addEventListener('click', () => {
      if (r.bookmark.url) {
        chrome.runtime.sendMessage({ type: 'OPEN_URL', url: r.bookmark.url });
        window.close();
      }
    });

    list.appendChild(li);
  });
}

function renderShortcuts(shortcuts) {
  const container = document.getElementById('shortcutsList');
  container.innerHTML = '';

  const entries = Object.entries(shortcuts || {});
  if (entries.length === 0) {
    container.innerHTML = '<p class="muted">No shortcuts configured.</p>';
    return;
  }

  const heading = document.createElement('h2');
  heading.textContent = 'Shortcuts';
  container.appendChild(heading);

  for (const [slot, mapping] of entries) {
    const div = document.createElement('div');
    div.className = 'shortcut-row';
    const icon = mapping.type === 'folder' ? '📁' : '🔗';
    div.textContent = `Slot ${slot}: ${icon} ${mapping.title || mapping.bookmarkId}`;
    container.appendChild(div);
  }
}
