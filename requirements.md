# Bookmark Manager – Chrome Extension Requirements

## 1. Overview

A Chrome extension that lets users assign custom keyboard shortcuts to individual bookmarks or bookmark folders and provides a fuzzy-search overlay to quickly find and open any bookmark.

---

## 2. Features

### 2.1 Shortcut Assignment

- Users can assign a custom keyboard shortcut to any **single bookmark** or **bookmark folder**.
- Shortcuts are configured via the extension's options/settings page.
- Each shortcut must be unique; the UI prevents duplicate bindings and warns on conflicts with built-in Chrome shortcuts.

### 2.2 Shortcut Actions

When a registered shortcut is pressed:

#### 2.2.1 Single Bookmark (URL)

- If the URL is **already open** in a tab → switch to that tab (activate it).
- If the URL is **not open** → open it in a new tab and switch to it.

#### 2.2.2 Bookmark Folder

- Open the folder's native Chrome bookmark popup (the same dropdown that appears when clicking a bookmark folder on the bookmarks bar), allowing the user to browse and select an entry with the mouse.

### 2.3 Bookmark Search (Quick-Open)

- A dedicated shortcut (user-configurable) opens a **floating search overlay** on the current page.
- The overlay appears as a centered input field with a dropdown results list below it.
- Typing filters all bookmarks in real-time using **fuzzy matching** against both the bookmark **name** and **URL**.
- Results are ranked by match quality using a fuzzy scoring algorithm (e.g. Fuse.js-style scoring):
  - Exact prefix matches ranked highest.
  - Consecutive character matches ranked above scattered matches.
  - Shorter bookmarks with the same match quality ranked higher.
  - Recently/frequently used bookmarks may receive a small ranking boost.
- The result list shows each entry's **name** and **URL** (truncated if needed).
- Users can navigate results with **Arrow Up/Down** and open the selected entry with **Enter**.
- **Esc** or clicking outside the overlay dismisses it.

---

## 3. Extension Pages & UI

### 3.1 Options / Settings Page

- List of all configured shortcuts with their target (bookmark name + URL or folder name).
- "Add Shortcut" flow:
  1. Press the desired key combination (captured via a key-recording input).
  2. Pick a bookmark or bookmark folder from a tree browser that mirrors the Chrome bookmark hierarchy.
  3. Save.
- Edit and delete existing shortcuts.
- Configure the search overlay trigger shortcut.

### 3.2 Search Overlay (Content Script)

- Injected into the active tab when the search shortcut is pressed.
- Minimal, non-intrusive floating UI (semi-transparent backdrop, centered card).
- Input field auto-focused on open.
- Dropdown list appears below the input once results exist.

### 3.3 Popup (Browser Action) – Optional

- A small popup accessible via the extension icon showing a condensed version of the shortcut list and a quick search field.

---

## 4. Technical Constraints

| Area | Details |
|------|---------|
| Manifest | Manifest V3 |
| Permissions | `bookmarks`, `tabs`, `activeTab`, `commands`, `storage` |
| Background | Service worker (MV3) – listens for shortcut commands and coordinates actions. |
| Content Script | Injected on-demand to render the search overlay. |
| Storage | `chrome.storage.sync` for shortcut configs (synced across devices). |
| Fuzzy Search | Client-side; no external API calls. Use a lightweight fuzzy algorithm (e.g. Fuse.js or a custom scored approach). |

---

## 5. Non-Functional Requirements

- **Performance**: Search results must appear within **100 ms** of keystroke for up to 5 000 bookmarks.
- **Privacy**: All data stays local / synced via Chrome's built-in sync. No external network requests.
- **Browser Support**: Google Chrome (latest stable).
- **Accessibility**: Overlay is keyboard-navigable; focus trapping while open.

---

## 6. Out of Scope (v1)

- Firefox / Edge / Safari support.
- Bookmark management (create, edit, delete bookmarks).
- Syncing shortcuts across browsers that are not Chrome.
- Bookmark tagging or custom metadata.
