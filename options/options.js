/* ── Options Page ── */

const SLOT_COUNT = 10;

let shortcuts = {}; // { slotId: { bookmarkId, type, title, url } }
let selectedBookmark = null; // { id, title, url, type }

document.addEventListener('DOMContentLoaded', async () => {
  // chrome:// links can't be opened via <a>, so copy to clipboard
  document.getElementById('chromeShortcutsLink').addEventListener('click', (e) => {
    e.preventDefault();
    navigator.clipboard.writeText('chrome://extensions/shortcuts').then(() => {
      alert('Copied "chrome://extensions/shortcuts" to clipboard.\nPaste it into the address bar to configure shortcut keys.');
    });
  });

  await loadShortcuts();
  renderTable();
  populateSlotSelect();
  buildBookmarkTree();

  document.getElementById('typeSelect').addEventListener('change', () => {
    selectedBookmark = null;
    updateSelectedInfo();
    buildBookmarkTree();
  });

  document.getElementById('saveBtn').addEventListener('click', saveSlot);
  document.getElementById('cancelBtn').addEventListener('click', resetForm);
});

// ─── Data ─────────────────────────────────────────────

async function loadShortcuts() {
  const data = await chrome.storage.sync.get('shortcuts');
  shortcuts = data.shortcuts || {};
}

async function persistShortcuts() {
  await chrome.storage.sync.set({ shortcuts });
}

// ─── Shortcut table ───────────────────────────────────

function renderTable() {
  const tbody = document.getElementById('shortcutsBody');
  tbody.innerHTML = '';

  for (let i = 1; i <= SLOT_COUNT; i++) {
    const tr = document.createElement('tr');
    const mapping = shortcuts[String(i)];

    const tdSlot = document.createElement('td');
    tdSlot.textContent = `Slot ${i}`;

    const tdKey = document.createElement('td');
    tdKey.textContent = i <= 3 ? `Alt+${i} (default)` : '(set in chrome://extensions/shortcuts)';
    tdKey.classList.add('muted');

    const tdTarget = document.createElement('td');
    if (mapping) {
      const icon = mapping.type === 'folder' ? '📁 ' : '🔗 ';
      tdTarget.textContent = icon + (mapping.title || mapping.url || mapping.bookmarkId);
    } else {
      tdTarget.textContent = '— not assigned —';
      tdTarget.classList.add('muted');
    }

    const tdActions = document.createElement('td');
    const editBtn = document.createElement('button');
    editBtn.textContent = 'Edit';
    editBtn.className = 'btn btn-sm';
    editBtn.addEventListener('click', () => startEdit(i));
    tdActions.appendChild(editBtn);

    if (mapping) {
      const delBtn = document.createElement('button');
      delBtn.textContent = 'Remove';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.addEventListener('click', () => removeSlot(i));
      tdActions.appendChild(delBtn);
    }

    tr.append(tdSlot, tdKey, tdTarget, tdActions);
    tbody.appendChild(tr);
  }
}

// ─── Assign form ──────────────────────────────────────

function populateSlotSelect() {
  const sel = document.getElementById('slotSelect');
  sel.innerHTML = '';
  for (let i = 1; i <= SLOT_COUNT; i++) {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `Slot ${i}`;
    sel.appendChild(opt);
  }
}

function startEdit(slot) {
  document.getElementById('slotSelect').value = slot;
  document.getElementById('assignSection').scrollIntoView({ behavior: 'smooth' });
  document.getElementById('assignTitle').textContent = `Assign Slot ${slot}`;
  selectedBookmark = null;
  updateSelectedInfo();
}

function resetForm() {
  selectedBookmark = null;
  updateSelectedInfo();
  document.getElementById('assignTitle').textContent = 'Assign Slot';
}

async function saveSlot() {
  if (!selectedBookmark) return;
  const slot = document.getElementById('slotSelect').value;
  shortcuts[slot] = {
    bookmarkId: selectedBookmark.id,
    type: selectedBookmark.type,
    title: selectedBookmark.title,
    url: selectedBookmark.url || null,
  };
  await persistShortcuts();
  renderTable();
  resetForm();
}

async function removeSlot(slot) {
  delete shortcuts[String(slot)];
  await persistShortcuts();
  renderTable();
}

// ─── Bookmark tree ────────────────────────────────────

async function buildBookmarkTree() {
  const container = document.getElementById('bookmarkTree');
  container.innerHTML = '';
  const tree = await chrome.bookmarks.getTree();
  const showType = document.getElementById('typeSelect').value; // 'bookmark' or 'folder'

  for (const root of tree) {
    if (root.children) {
      for (const child of root.children) {
        container.appendChild(buildNode(child, showType));
      }
    }
  }
}

function buildNode(node, showType) {
  const isFolder = !node.url;

  if (isFolder) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = '📁 ' + (node.title || '(untitled)');

    if (showType === 'folder') {
      const selectBtn = document.createElement('button');
      selectBtn.textContent = 'Select';
      selectBtn.className = 'btn btn-sm btn-tree-select';
      selectBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectBookmark({ id: node.id, title: node.title, url: null, type: 'folder' });
      });
      summary.appendChild(selectBtn);
    }

    details.appendChild(summary);
    if (node.children) {
      for (const child of node.children) {
        details.appendChild(buildNode(child, showType));
      }
    }
    return details;
  }

  // Leaf bookmark
  const div = document.createElement('div');
  div.className = 'tree-leaf';
  div.textContent = '🔗 ' + (node.title || node.url);
  div.title = node.url;

  if (showType === 'bookmark') {
    div.classList.add('selectable');
    div.addEventListener('click', () => {
      selectBookmark({ id: node.id, title: node.title, url: node.url, type: 'bookmark' });
    });
  }

  return div;
}

function selectBookmark(bm) {
  selectedBookmark = bm;
  updateSelectedInfo();
}

function updateSelectedInfo() {
  const info = document.getElementById('selectedInfo');
  const name = document.getElementById('selectedName');
  const saveBtn = document.getElementById('saveBtn');

  if (selectedBookmark) {
    info.hidden = false;
    const icon = selectedBookmark.type === 'folder' ? '📁 ' : '🔗 ';
    name.textContent = icon + (selectedBookmark.title || selectedBookmark.url || selectedBookmark.id);
    saveBtn.disabled = false;
  } else {
    info.hidden = true;
    name.textContent = '';
    saveBtn.disabled = true;
  }
}
