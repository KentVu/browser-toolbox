Chrome extension that helps navigating and organizing tabs, other utilities that I found useful for productivity.

# Audiences

Keyboard-heavy users, vim users. Aiding web browsing by maximizing keyboard usage.

# Activate

- Default shortcut: **Alt+O** (macOS suggested: **Command+B**)
- Or click the extension toolbar icon
- Remap anytime in `chrome://extensions/shortcuts`

# Terms

- **Instructions**: the action list opened with `?`, both in the popup and in Vim mode. The popup footer shows `? instructions`.
- **Legend**: the footer key for indicator icons such as the current tab and other windows.
- **Search shortcuts**: the inline keys shown while searching. They are not the instructions.

# Behaviors

## Tab list

- Shows open tabs from **all windows**, sorted by **most recently accessed** first
- `g` groups that list by hostname. Hosts are ordered by their newest tab, and tabs inside a host stay newest-first. A hostname heading is repeated when its group continues on the next page. Press `g` again to return to the single recency list.
- On open, selects the **previously visited** tab (not the current one)
- Each visible row shows:
  - Favicon (or a placeholder)
  - Title and hostname
  - A letter shortcut for that slot on the current page
  - Split-view badge (`🔗N`) when the tab is in a split view
  - Window badge (`🪟N`) when the tab is in another window
  - Duplicate badge (`⧉N`) when another tab shares the same URL (ignoring `#fragment`)
- Footer legend explains only the indicator icons currently visible on the page

## Pagination

- Tabs are shown **10 per page**
- Letter shortcuts are **slot-stable**: the same key maps to the same position on every page

## Search (vim-style)

- Press `/` to enter search mode; a `/query` indicator appears in the footer
- Settings can open Tab Management already in search mode. Escape leaves that prompt until Tab Management is opened again
- Typed characters build a **case-insensitive** title query; the first match is selected and the matched substring is highlighted with `<mark>`
- `Backspace` deletes the last query character; on an empty query it **exits** search mode
- `Enter` exits search mode without activating the tab
- After leaving search, `n` jumps to the **next** title match (wrapping) and highlights it
- Moving selection with another key (for example `j`/`k`) clears the highlight but **keeps** the last query so `n` still works

## Keyboard shortcuts (in the popup)

| Key | Action |
|---|---|
| Letter shortcut (`a`, `s`, `d`, …) | Select the tab in that slot on the current page |
| `g` | Group tabs by hostname, most recent host first. Press again to ungroup |
| `/` | Enter search mode |
| letters (in search mode) | Append to the search query |
| `Backspace` (in search mode) | Delete last query character; exit search when the query is empty |
| `Enter` (in search mode) | Exit search mode (do not activate) |
| `n` (after search) | Jump to the next title match and highlight it |
| `j` / `↓` | Move selection down; at the last item, go to the **next page** and select its first item |
| `k` / `↑` | Move selection up; at the first item, go to the **previous page** and select its last item |
| `J` / `PageDown` | Jump to the **last** item on the page; if already there, go to the **next page** |
| `K` / `PageUp` | Jump to the **first** item on the page; if already there, go to the **previous page** |
| `,` | Go to the **previous page** |
| `.` | Go to the **next page** |
| `Enter` | Activate the selected tab and close the popup |
| `Ctrl`+`w` | Close the selected tab, refresh the list, and keep the popup open |
| `Ctrl`+`c` | Copy the selected tab's URL |
| `Ctrl`+`v` | Paste a clipboard http(s) URL into the selected tab (keeps the popup open; shows a footer error if the clipboard is not a URL) |
| `]` | Move the selected tab to the **right** of the current tab, activate it, and close the popup |
| `[` | Move the selected tab to the **left** of the current tab, activate it, and close the popup |
| `}` (Shift-]) | Move the selected tab one position to the **right** without closing the popup |
| `{` (Shift-[) | Move the selected tab one position to the **left** without closing the popup |
| `!` (Shift-1) | Break the selected tab into a **new window** and close the popup |

Clicking a row selects that tab (does not activate it).

Press `?` for updated instructions.

## Vim mode

Vim mode adds a page overlay for keyboard scrolling and link hints. It starts collapsed, showing `Vim mode ON`. The expanded shortcut text is the **instructions**.

- `?` toggles the instructions. Press it again to collapse them.
- `?` does nothing in an editable field, or when Ctrl, Alt, or Meta is held.
- Hovering the overlay shows the instructions until the pointer leaves, unless they were opened with `?` or the expand button.
- Hint modes (`f` activate, `y` copy, `w` scroll target) stay open while `?` toggles the instructions.