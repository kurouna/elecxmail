# elecxmail for Gmail

[日本語](README.md) | English

[![X](https://img.shields.io/badge/X-elecxzy-black)](https://x.com/elecxzy)

A Chrome extension (Manifest V3) that lets you read and write Gmail in the browser from a terminal-style screen, like an Emacs mail client, using only the keyboard.

Inspired by the feel of [Wanderlust](https://github.com/wanderlust/wanderlust), the Emacs mail client. It uses no Wanderlust code and is not affiliated with the Wanderlust developers.

**[Get it on the Chrome Web Store](https://chromewebstore.google.com/detail/elecxmail-for-gmail/ildbdccfaeegpnbocjllikgfekohiadj)**

![Reading mail on the terminal-style screen](docs/screenshot-main-en.png)

![HTML mail (M switches the view)](docs/screenshot-html-en.png)

![A draft with address completion (draft on the screen)](docs/screenshot-draft-en.png)

<sub>All names and messages in the screenshots are made up.</sub>

## Features

- **Three-pane terminal screen**: folders on the left, the summary (message list) at the top right and the message at the bottom right, all in a monospace font. Full-width (CJK) characters take two columns so the columns line up.
- **Keyboard only**: `n` / `p` for the next and previous message, `Space` to read on, `a` to reply, `A` to reply with citation, `g` to go to a folder, `/` to search and more. `?` shows all keys, and `C-?` (Ctrl+Shift+/) keeps them open in a separate window, with a filter box, while you work. `C-O` (Ctrl+Shift+O) opens the Gmail settings.
- **HTML mail too**: formatted mail is shown as HTML inside the message pane. `M` switches to plain text and back. HTML is shown on a light background, so it stays readable in the dark theme. Long messages that Gmail clipped are shown whole with `.`.
- **Minibuffer**: type folder names and searches in the echo area at the bottom. `Tab` completes folder names.
- **Terminal-style drafts**: new mail, replies and forwards are written as plain text, headers and body, in a draft buffer. `C-c C-c` sends.
- **Emacs editing keys**: drafts open in their own window, where Emacs keys such as `C-n` `C-p` `C-w` `C-y` `M-f` edit the text ([all supported keys](#draft-window-and-emacs-editing-keys)).
- **Gmail stays Gmail**: data is read from the Gmail page you have open, and actions press Gmail's own buttons. Drafts are copied into Gmail's compose window, kept behind the screen, and sent from there.
- **Wanderlust-style marks**: `d` (trash) and `e` (archive) only put a mark on the line, and `x` executes all marks. `z` snoozes until a time you type, like `9:00` or `12/24 0900`. Summary lines and mode lines follow Wanderlust's format too.
- **Back to Gmail any time**: `` ` `` (backquote) hides the terminal screen and shows it again. The toolbar button toggles it too.
- **Themes**: dark (Emacs-like), light, or follow the system.
- **Japanese and English**: the interface follows your browser language (Japanese, otherwise English).

## Keys

These are the keys for the mail list and messages. For drafts, see [Drafts](#drafts) and the [Emacs editing keys](#draft-window-and-emacs-editing-keys).

| Key | Action |
|---|---|
| `j` `k` / `↓` `↑` | Move the cursor |
| `M-<` `M->` | First / last line of the list (this page only; does not open the message) |
| `n` `p` | Show the next / previous message (moves the cursor in the folder pane) |
| `N` `P` | Show the next / previous unread message (goes to a folder with unread mail in the folder pane) |
| `Space` | Show the message; if shown, scroll, and go to the next one at the end |
| `Backspace` / `Shift+Space` | Scroll up |
| `C-v` | Scroll down one screen |
| `C-g` | Quit the input or action (stops the rest of `x`) |
| `Enter` | Open the folder / show the message (scrolls one line if shown) |
| `-` / `M-Enter` | Scroll the message back by one line |
| `<` `>` | Top / bottom of the message |
| `q` | Back to the folder pane |
| `Tab` `S-Tab` | Switch between the folder and summary panes |
| `g` | Go to a folder (`Tab` completes) |
| `f` (folder pane) | Go to the first folder with unread mail |
| `l` | Hide / show the folder pane (moving to it with `q` or `Tab` shows it again) |
| `/` | Search (Gmail search syntax) |
| `[` `]` | Previous / next page |
| `w` | Write a new message |
| `a` `A` `C-u a` `C-u A` `f` | Reply / reply with citation / reply to all / reply to all with citation / forward |
| `d` | Put the dispose mark `d` (trash) |
| `o` | Put the refile mark `o` (to `%all` = archive, `%trash`, `%inbox` = back to the inbox, or a label, depending on the list; Enter on an empty answer uses the last destination, or `%inbox` in the trash, `%snoozed` and `%spam`) |
| `O` | Put the label mark `O` (copy; the mail stays in this list. Enter on an empty answer uses the last label) |
| `F` | Edit the cursor line's labels, comma-separated, and apply them at once |
| `M-o` / `M-O` | Put the mark `o` / `O` with the previous destination without asking (`M-` is Alt; Option on a Mac) |
| `e` | Put the archive mark (an `o` to `%all`; in a label view it removes that label) |
| `*` | Put the target mark `*` |
| `z` | Snooze (asks until when, and snoozes at once) |
| `Z` | Put the snooze mark `z` (asks until when; `x` executes) |
| `x` | Execute the marks |
| `u` / `U` | Unmark this line / unmark lines by mark |
| `m d` `m o` `m O` `m e` `m z` | Turn `*` lines into `d` / `o` / `O` / `e` / `z` |
| `m !` / `m R` / `m $` | Mark `*` lines as unread / as read / star them right away (`C-u m $` removes the stars) |
| `m ?` | Mark lines with `*` whose sender or subject has the words you type (this page only; all words must match) |
| `m f` | Forward the `*` lines in one message (Gmail's "Forward as attachment"; one `.eml` for each line, with only the latest message of a conversation) |
| `m a` / `m u` | Mark all lines with `*` / remove all marks |
| `!` | Toggle read / unread (the mail on the screen stays readable) |
| `R` | Mark as read |
| `c` | Mark all mail on this page as read (asks y or n) |
| `$` | Toggle star |
| `C-/` (`C-_`) | Undo the last action (Gmail's Undo) |
| `E` | Expand all messages in the thread; press it again to fold all but the last one (in `%drafts`, go on writing the saved draft) |
| `M` | Switch between HTML and plain text |
| `.` | Show the whole of a long message that Gmail clipped |
| `H` | Toggle all headers and the usual ones. Moving to another mail goes back to the usual ones |
| `,` | Show the raw message; `q` or `,` goes back. In a thread, the last open mail (`C-u 2 ,` is the second from the top) |
| `y` / `v` | Save an attachment / open it in a new tab. With two or more, it asks for the number (`a` saves all with `y`; `C-u 2 y` takes the second without asking) |
| `s` | Refresh |
| `C-u` | Give the next command an argument (`C-u a` / `C-u A` reply to all, `C-u 3 j` moves down 3 lines, `C-u 5 Enter` scrolls the message 5 lines; `C-u` alone is 4) |
| `?` | Show the keys |
| `C-?` | Keep the keys open in a separate window (press again to close) |
| `` ` `` / `Q` | Hide the terminal screen (`` ` `` shows it again) |
| `M-x` | Run a command by name (`Tab` completes). `M-x version` (`M-x wl-version`) shows the elecxmail version. Works in drafts too (`M-x replace-string` [replaces text](#replacing-text) and `M-x isearch-forward` [searches](#searching) in drafts) |
| `C-c o` | Open the options (`C-c` copies when text is selected) |
| `C-O` | Hide the terminal screen and open the Gmail settings (Ctrl+Shift+O; leaving the settings, with Cancel for example, brings the terminal screen back. Chrome also uses this key for the Bookmark Manager; while the terminal screen is shown, `C-O` wins) |
| `C-x }` `C-x {` | Make the current pane wider / narrower |
| `C-x ^` | Make the current pane taller |

### Marks

As in Wanderlust, trash and archive do not run at once: you put a mark at the left of the line and execute all marks with `x`. Putting a mark moves the cursor to the next line, skipping lines marked `d` (as `n` / `p` do). If the marked mail was shown in the message pane, the next mail is shown (and becomes read, as with `n`); otherwise only the cursor moves. A line marked `d`, `o`, `O` or `z` refuses other marks until you remove it with `u`. The destination of `o` / `O` and the time of `z` are shown at the right end of the line (in a label view, a refile to `%all` shows the label it removes, like `-%Work`, and a label that `x` creates if it does not exist shows `(new)`). If you leave the folder or page with marks, you are asked `Execute marks in %inbox?` (`n` discards them).

`o` refiles to `%all` (archive), `%trash` or a Gmail label (written as `%Work` or `%Work/Reports`; `Tab` completes the labels in the folder pane). Enter on an empty answer uses the last destination (never `%trash`). Refiling to a label works like Gmail's Move to: it removes the mail from the inbox and adds the label. The table below shows the lists where it works. In a label view (`%Work` and so on) it removes that label and adds the new one (mail that is also in the inbox stays there). You cannot refile to the label you are viewing. If you type a label that is not in the folder pane (a collapsed one, for example), you are asked whether to create it at `x` if it does not exist. With `y`, if Gmail's Move to menu does not have the label at `x`, it is created with Gmail's create-new item and the mail is moved there (`O` creates it from Label as and adds it). With `n`, nothing is created, and the mark stays when the menu does not have the label. An empty answer (the last destination) and `M-o` / `M-O` never create labels. If a label differs only in case, it is used instead. `C-/` does not remove a created label. Labels once seen in Gmail's menus are not asked about again while the page is open. Moving to a category is not supported, because Gmail also archives the mail. Names of Gmail folders and categories (Inbox, Spam, Trash, Social, Updates and so on) cannot be destinations even as label names (except that `%inbox` means the inbox of Gmail in lists where mail can go back to it), so they are never confused with the folders.

To put mail in the trash back in the inbox, press `o` in `%trash`, answer `%inbox` (or just Enter; `M-o` does not ask), and execute the marks with `x`. For several mails, mark them with `*` and press `m o`. It picks the inbox in Gmail's Move to menu, so mail that was archived before it was trashed also goes to the inbox. It does not work in `in:trash` search results.

To cancel a snooze, do the same in `%snoozed`: press `o`, answer `%inbox`, and execute the marks with `x`. The mail goes back to the inbox at once. `e` in `%snoozed` cancels the snooze and archives. Refiling to a label there only adds the label, as in Gmail, and the snooze goes on.

To take mail that is not spam out of `%spam`, press `o`, answer `%inbox`, and press `x`. It presses Not spam in Gmail, so it is reported to Gmail, and later mail from that sender goes to the inbox.

What works in which list follows Gmail:

| List | `d` | `e` / `o %all` | `o %inbox` | `o` to a label | `O` `F` | `z` |
| --- | --- | --- | --- | --- | --- | --- |
| `%inbox` and its category tabs | yes | yes | - | yes | yes | yes |
| `%snoozed` | yes | yes | yes | yes | yes | yes (new time) |
| `%all` `%sent` `%starred` `%imp` and searches | yes | yes | yes | - | yes | yes |
| Labels | yes | yes (removes the label) | yes | yes | yes | yes |
| `%trash` | - | - | yes | yes | yes | - |
| `%spam` | - | - | yes | - | yes | - |
| Searches with `in:trash` and the like | - | - | - | - | yes | - |
| `%drafts` | - | - | - | - | - | - |

In results opened from the search options of Gmail and in `%scheduled`, `e`, `o %inbox`, `z` and `o` to a label are refused, because they have not been checked there. `d` and `o %trash` are also refused in results opened from the search options: they may include mail in the trash, which could be deleted forever (`d` works in searches made with `?`).

`O` adds a label without removing the mail from the list, like copy in Wanderlust. It takes labels only and works in any list except drafts. It uses Gmail's More, then Label as, so the detailed toolbar (where More has no Label as) is not supported yet. Rows that already have the label are left alone (pressing it would remove the label), and after adding, the menu is opened again to confirm the label is on.

`F` shows the cursor line's labels in the minibuffer, comma-separated (like `Work, Travel`). Edit them and press Enter: each difference is added or removed one at a time and confirmed (no mark is used; the change is applied at once). `Tab` completes the name after the last comma from all labels, collapsed ones included. As with `o`, a name may start with `%` (`%Travel`). For a name that is not a label, you are asked whether to create it (undo does not remove a created label). If creating fails, `F` stops there and removes nothing. Only removing every label asks first. Categories (Social, Updates and so on) are neither shown nor changed. Labels whose names contain a comma cannot be edited and are kept. Removing the label you are viewing takes the line out of the list (Gmail stays on the list even if the thread was open). When a change fails or `C-g` stops it, the echo area lists what was done and what was not.

The message header shows `From:`, `To:`, `Cc:`, `Subject:` and `Date:`. For mail with two or more recipients, `Cc:` (and `Bcc:`) is read from Gmail's "Show details", which is opened behind the screen and closed at once when you pause typing (until then everyone is in `To:`). If it cannot be read, everyone is shown in `To:`.

The thread's labels are shown as `X-Gmail-Labels: Work, Travel` (the inbox and categories are left out).

`x` deletes (`d` and `o %trash`) and archives two or more mails with one operation each, so `C-/` brings them back together. The summary is updated once, when everything is done.

Deleting and archiving several mails, refiling to a label, `o %inbox`, `e` outside `%inbox` and `%snoozed`, `O`, `F` and `m f` check the rows in Gmail and use the toolbar. Rows you had checked in Gmail before `x` are unchecked.

In `%all`, `%sent` and searches, the row stays in the list after archiving, moving to the inbox or snoozing; the Inbox label or the snooze time on the row changing shows that it worked. In a label view (`%Work` and so on) `e` removes that label, like refiling from `%Work` to `%all` in Wanderlust. Refiling to a label is refused in `%all`, `%sent` and searches because Gmail has no Move to button there; `O` and then `e` does the same. In `%trash`, `%spam`, `%drafts` and searches with `in:trash`, `in:anywhere` and the like (but not `-in:trash`), the row's delete button may delete forever, so `d` and `o` marks are refused there (except `o` from `%trash` to the inbox or a label, and from `%spam` to the inbox). `x` also checks that the button it presses says Delete or Archive. `C-g` stops the rest of `x`.

### Snooze

`z` asks in the minibuffer until when, and snoozes the line at once. To snooze several lines together, put the mark `z` with `Z` and execute with `x` (`m z` for `*` lines). `x` runs `d`, then `o`, then `O`, then `z`.

| Input | Until |
| --- | --- |
| `9:00` `09:00` `0900` `900` | The next 9:00 (tomorrow if 9:00 today has passed) |
| `12/24 9:00` `12/24 0900` | December 24 at 9:00 (next year if that day is before today and no year is given) |
| `2027/1/5 9:00` | With a year |
| `12/24` | December 24 (at Gmail's default time, 8:00 AM) |

Full-width digits work too. `Tab` shows how the input is read (like `12/24(Thu) 9:00`, or `2027/12/24(Fri) 9:00` when it is not this year). The date and time are typed into Gmail's own "Pick date & time" dialog and saved, so when Gmail refuses them (a time in the past, for example) its error (like "Invalid time") is shown in the echo area and nothing is snoozed. Snooze works in most lists, but not in `%trash`, `%spam` or `%drafts` (see the table under Marks). Snoozed mail is in `%snoozed`; refiling it to `%inbox` with `o` cancels the snooze.

Snoozed mail shows until when at the right end of its line, in a quiet color (in `%snoozed`, and also in `%all`, `%sent`, labels and searches). It shows only what Gmail's list has: with the time, like `12/24(Thu) 18:00`, when it is today, and only the day, like `12/24(Thu)`, otherwise. A line marked with `Z` or `o` shows the time or the destination of the mark instead.

### Display

- Summary lines follow Wanderlust's default format (`%n%T%P%M/%D(%W)%h:%m [%17(%c %f%)] %s`). After the number come the temporary mark (`d` `o` `*`) and the persistent mark (`$` starred, `U` unread). A thread with several messages shows the rest as `+2:` before the sender.
- The summary mode line looks like `elecxmail: %inbox {T}(0/3/1284)`. `{T}` means threads and `{S}` single messages. The numbers are new/unread/all; Gmail has no "new", so the first is 0.
- Folder lines also show `%inbox:0/3/1284` (new/unread/all). The total is known only for the open folder and for drafts and scheduled mail, where Gmail shows it. Other folders keep the number from when you last opened them, until you open them again, and show `*` if you have not opened them yet (reloading Gmail brings `*` back).
- Mail with attachments has `@` in the summary. When you open it, the header shows the count as `X-Gmail-Attachments: 2`, and each file is listed after the body with its name, type and size, like `[1 report.pdf <application/pdf> 120 KB]`. Click the line or press `v` to open a file, and press `y` to save it. Types the browser cannot show are downloaded with `v` too. When you save several with `a`, Chrome may ask to allow multiple downloads. Until you allow it, only the first one is saved. The files of a collapsed message are not listed until you open it.

Right after `C-x }` and friends, `}` `{` `^` repeat without `C-x` (like Emacs repeat-mode). You can also drag the border lines between panes, and double-click a border to reset it. The sizes are saved in the options.

Keys are ignored while you type in a text box. Ctrl keys such as `C-v` work with `CapsLock` on.

`a` `A` `C-u a` `C-u A` `d` `e` `o` `z` `Z` `*` `u` `U` `m` `x` `!` `$` `R` `c` act on summary lines, so they do nothing in the folder pane (press `Tab` to move to the summary first).

### Key list window

`C-?` (Ctrl+Shift+/) opens the key list in a small separate window. It stays on top of other windows (Chrome's Picture-in-Picture), so you can keep it in view while you work in the Gmail tab. Use it as a cheat sheet until the keys become second nature.

- The box at the top has the focus when the window opens. Type to show only lines whose key or description contains the text (like `C-c` or `snooze`; words separated by spaces must all match). `Escape` clears it.
- `Enter` keeps the filter and goes back to the Gmail tab (to the draft, if you are writing one in the message pane). `C-g` works like `Escape`; when the box is empty, both work like `Enter`.
- Keys pressed while that window has focus still drive the terminal screen (except while typing in the filter box).
- Press `C-?` again or close the window to hide it. It also closes when the Gmail tab is closed or reloaded (the normal window described below stays; close it yourself).
- `C-?` works in the draft buffer too.
- If a Picture-in-Picture window cannot be opened, a normal window is used instead (it goes behind Gmail when you click the Gmail window). `C-?` in the draft window also opens a normal window. There, `Enter` only leaves the box.

## Drafts

`w` / `a` / `A` / `C-u a` / `C-u A` / `f` open a draft buffer in its own window (or in the message pane, when that is turned off in the options).

```
To: alice@example.com, Bob <bob@example.com>
Cc:
Subject: Re: Lunch next week?
--text follows this line--
Sounds good. See you on Tuesday!
```

| Key | Action |
|---|---|
| `C-c C-c` | Send (answer with a single `y` or `n`) |
| `C-c C-k` | Discard the draft (type `yes` or `no` and Enter) |
| `C-c C-x TAB` (`C-c C-x C-i`) | Attach files (a file chooser opens; you can choose several. Dropping files on the draft works too) |
| `C-c C-z` | Save the draft and close it (go on with `E` in `%drafts`) |
| `C-x }` `C-x {` `C-x ^` | Make the draft pane wider / narrower / taller |
| `C-x C-s` | Save the draft |
| `` C-c ` `` | Copy the draft into the compose window and go back to Gmail |
| `C-?` | Show the keys in a separate window |
| `TAB` (also `C-i` in the draft window) | Complete addresses on To / Cc / Bcc lines and field names at the start of a line. Inserts a tab in the body |
| `C-g` | Cancel a key prefix or a completion |

- Separate recipients with commas. You can also write several `To:` or `Cc:` lines; the mail goes to all of them. With several `Subject:` lines, the last one that is not empty is used. Add a `Bcc:` line for Bcc.
- Address completion uses Gmail's own suggestions (your contacts and people you have mailed, up to 8). A sole match is inserted as `Name <address>`. With several, `*Completions*` appears above the draft (in the top-right pane for the in-page draft): press `TAB` again (`Shift+TAB` backwards) to cycle and `Enter` to choose.
- The `--text follows this line--` line is read-only.
- `Ctrl+C` / `Ctrl+X` with text selected copy and cut as usual.
- `a` (`C-u a`) replies carry the quote Gmail adds by itself (the part folded as "…" in the compose window), still folded.
- `A` (`C-u A`; reply with citation) unfolds that quote and shows it in the draft buffer as lines starting with `> ` (`>>` for nested quotes). If you edit the body, the quote is sent as plain `> ` text.
- Like in Wanderlust, each attached file is shown in the body as a tag line such as `--[[application/pdf; name="report.pdf"][base64]]`. It is put on the line where the cursor was (files that are there from the start, as in a forwarded mail, go to the end of the body). Tag lines are only for display and are not sent as text. The files arrive as normal attachments, wherever the lines are.
- **To take a file off, delete its whole tag line** (`C-a C-k` in the draft window; in the draft buffer on the screen, select the line and press `Delete`). The file is really taken off the next time you send, save or go back to Gmail, or when you attach a file that fits in the 25 MB only without it. Until then you can undo it. A tag line cannot be changed in part. If a tag line comes back after its file was taken off, or a tag line is there twice, is in the headers or is joined to other text, the draft is not sent and you are told.
- The mode line shows the number of files, like `[Attached 2]`. The question before sending shows `[Attached 2: report.pdf (120K), memo.txt (2K)]`, and the files about to be taken off, like `Taking off: old.pdf`. In the mode line, `uploading` means a file is still uploading, and `blocked` means Gmail blocked a file for security (`.exe`, for example); the draft is not sent while there is either (delete the tag line to send without the file). Attachments can be 25 MB in total.
- If you changed a body that contains images or file links (Google Drive) (when forwarding or replying with `A`, for example), copying it to Gmail would remove them, so you are asked before it is sent or saved. A body you did not change keeps its images and formatting. Images in your own signature are removed without asking.
- If you went back to Gmail with an unfinished draft and changed the body there, you are asked before the draft overwrites it.
- The body is copied as plain text. Set Gmail's compose to "Plain text mode" to send exactly what you see.
- Going back to Gmail with `` C-c ` `` (`` ` `` outside the draft buffer) first copies your draft into the compose window. If that fails, it stops and tells you; press it again to go back anyway and check the recipients and body in the compose window. Gmail's own keyboard shortcuts are blocked while the terminal screen is shown.

### Replacing text

Type `M-x` and the name of a command (`Tab` completes), then answer with the text to look for and the text to put in its place. It works in both the draft window and the draft on the page.

| Command | Where it replaces |
|---|---|
| `M-x replace-string` | From the cursor to the end, or only in the selection if there is one |
| `M-x replace-string-buffer` | The whole draft, including the addresses and the subject, wherever the cursor or the selection is |
| `M-x replace-string-region` | Only in the selection |

- Everything is replaced at once without asking, and the number is shown (also how many were in the headers). One undo brings all of it back.
- Press `Enter` with nothing typed as the new text to delete the matches.
- Text in small letters matches capital letters too. Text with a capital letter matches only as typed. Spaces at either end count. Line breaks cannot be searched for.
- Header names such as `To:`, the `--text follows this line--` line and the tag lines of attachments are never changed.

### Searching

As in Emacs, the draft is searched while you type. Start with `C-s` / `C-r` in the draft window, or with `M-x` in the draft on the page (there, `C-r` still reloads the page).

| Key | Action |
|---|---|
| `C-s` (`M-x isearch-forward`) | Search down from the cursor |
| `C-r` (`M-x isearch-backward`) | Search up from the cursor |

While searching, these keys work in both the draft window and the draft on the page.

| Key | Action |
|---|---|
| `C-s` / `C-r` | Next / previous match. When nothing more is found, press it again to go on from the other end. With nothing typed, the last search is used again |
| `Enter` | Stop at the match (in the draft window, the mark is left where you started, so `C-x C-x` goes back) |
| `C-g` | Quit and go back to where you started. If the text is not found, it first goes back to the last match |
| `Backspace` | Take back one `C-s` / `C-r`, or delete a letter if there is none |
| `C-w` | Add the rest of the word to the search (not for the draft on the page in a normal tab, where Chrome closes the tab with `C-w`) |

- In the draft window, any other editing key such as `C-a` or `C-k` ends the search at the match and does its work.
- Capital and small letters are treated as in replacing text. Line breaks cannot be searched for. With an input method, the search runs when the text is committed.

### Draft window and Emacs editing keys

Drafts open in a window without tabs, where these keys work. Turn off "Open drafts in their own window, with the Emacs editing keys" in the [options](#options) (`C-c o`) to keep drafts on the screen and edit them with the usual browser keys (in a normal tab, Chrome keeps `C-n` and `C-w` for itself).

![Writing a reply in the draft window (the window frame is an illustration)](docs/screenshot-draft-window-en.png)

| Key | Action |
|---|---|
| `C-a` `C-e` `C-f` `C-b` `C-n` `C-p` | Start / end of line, forward / back a character, next / previous line |
| `M-f` `M-b` | Forward / back a word |
| `M-{` `M-}` `M-m` | Paragraph back / forward / first non-blank character |
| `M-<` `M->` | Start / end of the draft |
| `C-c C-f C-t` / `C-c C-f C-c` / `C-c C-f C-b` / `C-c C-f C-s` | Go to `To:` / `Cc:` / `Bcc:` / `Subject:` (the line is added if missing) |
| `C-c C-t` | Start of the body |
| `C-l` | Scroll the cursor line to the middle |
| `C-s` `C-r` | [Search](#searching) down / up |
| `C-SPC` (`C-@`) `C-x C-x` `C-x h` | Set the mark / swap cursor and mark / select all |
| `C-w` `C-k` `M-d` `M-DEL` | Kill the region / to the end of the line / a word / the word before (kills in a row join into one) |
| `M-w` | Copy the region |
| `C-c C-d` | Replace the region with `[...]` to shorten a long quote (body only; select with `C-SPC`; `C-y` yanks the removed text) |
| `C-y` `M-y` | Yank / right after, replace it with the kill before |
| `C-d` `C-h` `C-o` `C-j` (`C-m`) | Delete a character / the one before / open a line / newline |
| `C-t` `M-t` | Swap the characters / words around the cursor |
| `M-\` `M-^` `C-x C-o` | Delete the spaces around the cursor / join with the line before / delete blank lines |
| `M-u` `M-l` `M-c` | Make the word upper case / lower case / capitalized |
| `C-/` (`C-_` `C-x u` `C-z`) `C-S-z` | Undo / redo |
| `C-u` | Give the next command a number (`C-u 2 C-k`) |
| `C-g` | Quit |

- The draft keys such as `C-c C-c` (send) and `Tab` completion of addresses work the same way (except `C-x }` `C-x {` `C-x ^`, which resize panes). `C-c C-c` brings the Gmail tab to the front to send.
- While the window is open you can read the list and other mail in the Gmail tab. `w` brings the draft window to the front.
- When saving or completing an address takes long, `C-g` stops waiting.
- The key list (`?` and `C-?`) shows these editing keys too, unless this setting is off.
- Closing the window saves the text to Drafts in Gmail (same as `C-c C-z`). The next `w` or `a` starts a new mail or reply. To go on writing the saved one, press `E` on its line in `%drafts`.
- After going back to Gmail with `` ` `` or `` C-c ` ``, return to the terminal screen and press `w` to go on writing. `a` or `f` saves the unfinished draft first, then starts the reply or forward.
- If the draft cannot be saved, the text is kept and you are told. `w` opens it again.
- To yank text copied in other apps with `C-y`, press "Allow reading the clipboard" in the options (`C-v` pastes without it). Without it, `C-y` still yanks what you killed in the draft. Killed text also goes to the system clipboard, so you can paste it in other apps.
- Replies that stay inline and incognito windows use the draft on the screen.
- Closing or reloading the Gmail tab cuts the connection. Your text stays in the window; copy it with `C-x h` `M-w`.
- When the extension is updated, the draft window closes and your text is copied to the Gmail draft. If it cannot be copied, it is shown in the Gmail tab.

## Requirements

- Google Chrome 125 or later
- Gmail displayed in Japanese or English is recommended (some buttons are found by their text)
- Gmail's split pane (list and message side by side or stacked) is recommended. Without it the extension still works, but Gmail hides its list while a message is open, so the summary keeps the list from before you opened it

## Installation

Most people should install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/elecxmail-for-gmail/ildbdccfaeegpnbocjllikgfekohiadj). Updates arrive automatically.

### From source

1. Download or clone this repository.

   ```sh
   git clone https://github.com/kurouna/elecxmail.git
   ```

2. Open `chrome://extensions` in Chrome and turn on "Developer mode" at the top right.
3. Click "Load unpacked" and choose this folder.
4. Open Gmail (reload it if it is already open) and the terminal screen appears.

## Options

Click the toolbar button on a non-Gmail tab, or press `C-c o` on the terminal screen, to open the options.

![The options page](docs/screenshot-options-en.png)

| Option | Default | Description |
|---|---|---|
| Show the terminal view when Gmail opens | On | When off, `` ` `` or the toolbar button still shows it |
| Theme | Dark | Dark / light / follow the system |
| Font size | 14px | 10–24px |
| Folder pane width | 28 | In half-width characters, 16–60 |
| Summary pane height | 38% | Share of the right side, 15–85% |
| Write mail in the terminal-style draft buffer | On | When off, Gmail's compose window comes to the front and you write there |
| Open drafts in their own window, with the Emacs editing keys | On | See "Draft window and Emacs editing keys" above. Applies from the next mail you write |
| Message view | HTML | HTML / plain text. Press `M` to switch at any time |
| Darken HTML mail in the dark theme | Off | When on, HTML mail is shown with inverted colors (photos and images keep their colors) |

## How it works

| File | Purpose |
|---|---|
| `manifest.json` | Extension definition (Manifest V3) |
| `content.js` | Draws the terminal screen over Gmail, reads the Gmail page and turns keys into Gmail actions |
| `gmail-read.js` | Parts that read the Gmail page (folders, the list, the open mail) |
| `mail-html.js` | Parts that make the HTML of a mail safe, or turn it into text |
| `compose-dom.js` | Reading Gmail's compose window and pasting the body |
| `when.js` | Reading and writing snooze dates and times |
| `dom-util.js` | Small tools for elements and text (shared by the parts above and `content.js`) |
| `elecxmail.css` | Styles of the terminal screen |
| `background.js` | Toolbar button, and opening the options, the key list window and the draft window |
| `defaults.js` | Default settings and the ranges of numeric settings |
| `help-keys.js` | Keymaps (key sequences kept as a tree, like Emacs) and the key list built from them (shared by the `?` screen and the `C-?` window) |
| `keymap.js` | Reading key sequences (`C-x` and so on, `C-u` numbers) and the minibuffer (the `M-x` commands and the search) |
| `draft-text.js` | Reading and writing the draft text, protecting the separator, `Tab` completion |
| `draft.html` / `draft.js` | The draft window and the Emacs editing keys |
| `edit-keys.js` | Positions and scrolling in the draft, and showing the match of a search |
| `draft-link.js` | The link between the draft window and the Gmail tab (the tab's side) |
| `help.html` / `help.js` | Key list window (when Picture-in-Picture cannot be used) |
| `tests/` | Tests (see below) |
| `demo/` | Demo for an introduction video (see below) |
| `options.html` / `options.js` | Options page |
| `_locales/` | Interface text, plus the name and summary shown in the store (Japanese and English) |

- The only required permission is `storage` (settings). The optional `clipboardRead` (for `C-y`) is requested only when you press the allow button in the options or turn on the draft window setting there. No OAuth or Gmail API is used, and no mail content is sent anywhere. See the [privacy policy](PRIVACY.md).

## Tests

The tests load the extension into a page that mimics the Gmail page (dummy data) and drive it with keys in headless Chrome. They need Node.js 22 or later and Google Chrome, and no other packages.

```sh
node tests/run.mjs           # all tests
node tests/run.mjs draft     # only tests with "draft" in the name
```

Set `CHROME` to point at another Chrome. Set `EXM_SHOTS` to a folder to save a PNG of the screen at the end of each test. Set `EXM_JOBS` to change how many Chromes run side by side (4 by default).

## Demo (for recording a video)

On the same Gmail look-alike with dummy data as the tests, the demo presses keys in a fixed order to show the main features, with captions at the bottom and the pressed keys at the bottom right. No real Gmail or mail is used.

```sh
node demo/run.mjs               # Japanese demo in a separate Chrome window (1280x720)
node demo/run.mjs en            # English demo
node demo/run.mjs --speed=1.5   # change the speed
node demo/run.mjs --size=1920x1080
node demo/run.mjs --no-open     # print the URL without opening Chrome
```

Start your screen recording, then click the window to start (about 70 seconds). Closing the Chrome window ends it. It opens with a separate Chrome profile, so your installed extensions do not run.

## Notes

- The extension depends on how the Gmail page is built (class names and so on), so a Gmail update may break some actions.
- HTML mail is a copy of the body Gmail displays. Gmail's buttons inside the body (such as "…" to show trimmed quotes) do not work there; press `` ` `` to use them in Gmail.
- Gmail clips long messages and shows a "View entire message" link. Press `.` or click that link to load the linked page (Gmail's print view) and show the whole message. `H` and `,` load Gmail's "Show original" page. These three keys are the only times the extension loads a page from Gmail (mail.google.com).
- Mail without formatting is shown as terminal text even in the HTML view.
- The summary lists only the page Gmail shows (usually 50 conversations). Press `]` for the next page. Line numbers count from the top of the whole list, so the second page starts at 51.

## Changelog

- **1.6.0** (2026-12-31):
  - Drafts can now be [searched](#searching) as you type, with `C-s` / `C-r` in the draft window, or `M-x isearch-forward` / `M-x isearch-backward` in the draft on the page.
  - Text in drafts can now be [replaced](#replacing-text) with `M-x replace-string` (from the cursor on), `M-x replace-string-buffer` (everywhere) and `M-x replace-string-region` (in the selection).
  - Lines of snoozed mail now show at the right end until when it is snoozed.
  - Fixed mail that has come back from snooze being taken for snoozed mail: `z` could report success too early, and `e` could fail.
- **1.5.1** (2026-12-30):
  - Line numbers in the summary now run through all the pages, so the second page starts at 51.
  - Mails whose text Gmail hides because it repeats the previous mail now show their text instead of being marked as folded.
  - Pressing `E` again on an expanded thread now folds it.
  - Weekdays in dates are now always in English (such as `Wed`), also when the screen is in Japanese.
- **1.5.0** (2026-12-29):
  - Marked lines now show the destination of `o` and `O` or the time of `z` at the right end. The year is added when it is not this year.
  - `e`, `o` and `z` now work in `%snoozed`. `o %inbox` and `e` unsnooze the mail.
  - `e`, `o %inbox` and `z` now work in `%all`, `%sent`, `%starred`, `%imp` and searches.
  - `o %inbox` and `z` now work in label views, `o` to a label in `%trash`, and `o %inbox` ("Not spam") in `%spam`. `O` and `F` also work in `%trash` and `%spam`.
  - `d` and `o` are now refused in results opened from the search options and in searches such as `in:bin` or `in:(inbox OR trash)`, because they could delete mail forever.
  - Fixed pressing another item of the snooze menu when "Pick date & time" was not found.
  - The message after setting a mark no longer says "x executes".
- **1.4.2** (2026-12-29):
  - Fixed the lines of received files sticking out to the left of the text. Long names are now folded.
- **1.4.1** (2026-12-28):
  - Fixed the scripts that run the tests and the demo. The extension works the same as 1.4.0.
- **1.4.0** (2026-12-28):
  - Received files: `y` saves them and `v` shows them in a new tab.
  - `m f`: forwards all the mails marked with `*` in one draft, attached as `.eml` files.
  - `H` shows all headers and `,` shows the original. Gmail's "Show original" page is loaded only when you press the key.
  - To, Cc and Bcc of a received mail are now shown on separate lines.
  - The `C-?` key list opens ready for you to type in its filter box. `Enter` goes back to the Gmail tab.
  - `M-x version` shows the version of elecxmail.
  - `C-g` now stops loading a whole mail with `.`. Fixed the key list disappearing when it was opened during that loading.
  - Fixed an answer in the minibuffer still being carried out in an old tab after the extension was updated.
- **1.3.1** (2026-12-25):
  - Fixed a draft with several `To:`, `Cc:` or `Bcc:` lines going only to the recipients of the last one. It now goes to all of them.
  - Fixed the subject being lost when an empty `Subject:` line was left below it. The last one that is not empty is used.
- **1.3.0** (2026-12-25):
  - Attachments: each file attached to a draft is now shown as a line in the body (a tag line). Delete the line to take the file off at the next save or send.
  - `x`: two or more deletes or archives are now done in one operation each, so `C-/` brings them back together. When one fails, it now says why.
  - With Gmail's conversation view off, fixed marks such as `d`, and the target of `F`, sometimes moving to another mail of the same thread.
  - Running marks, marking as read and so on, and the questions for a destination or a time now stop when you go to another list or the mail goes away.
  - Snooze: fixed taking an old menu or a late dialog for its own.
  - Drafts: fixed `C-x C-o` and `TAB` hanging with blank lines at the top, and a line break appearing after answering `no`.
  - The options page now shows the range and the default of each number. Also fixed the folder name color, the smallest pane width and more.
- **1.2.2** (2026-12-24):
  - `s` (refresh): fixed it doing nothing, without a message, while a mail was open. It now tells you when it cannot refresh.
  - Fixed the list and the numbers of the folder before showing for a moment after you move to another folder or page. The summary now says it is waiting for Gmail until the list has loaded.
  - The total in the folder pane now stays at the number from when you last opened the folder.
  - Without Gmail's split view, fixed the mode line showing `%inbox`, and `q` and other keys going to the inbox, after opening or reloading Gmail on a mail's URL.
- **1.2.1** (2026-12-23): Fixed the draft window sometimes staying blank white, with the file picker for attachments not opening, after it went behind another app right as it opened (seen on Windows).
- **1.2.0** (2026-12-23):
  - Attachments: attach files to a draft with `C-c C-x TAB` or by dropping them. The files of a received mail are listed after its body, and those of a draft in the mode line and in the question before sending. Forwarding mail with attachments, which failed before, now works.
  - List keys: `M-<` / `M->` (first / last line), `-` / `M-Enter` (back one line), `l` (hide the folder pane), `R` / `c` (mark as read / all as read), `m ?` (mark by words), `m e` (archive mark), `m !` / `m R` / `m $` (unread / read / star the `*` lines), and `N` / `P` / `f` in the folder pane (folders with unread mail).
  - Draft keys: `C-c C-f C-t` and so on (go to the recipients or the subject), `C-c C-t` (go to the body), `C-c C-d` (shorten a quote), and `E` in `%drafts` (go on writing a saved draft).
  - Fixes: the unread and total numbers, the keys and the reading position in Gmail without the split view, and emoji. You are asked first when images, or text changed in Gmail, would be lost.
- **1.1.1** (2026-12-23): answering `o` with the name Gmail shows for the inbox outside the trash now also says that `o %inbox` works only in the trash.
- **1.1.0** (2026-12-23): `o %inbox` in the trash, then `x`, puts mail back in the inbox.
- **1.0.1** (2026-12-23): marking the shown mail with `d`, `e` and so on now shows the next mail; before, only the cursor moved and the message pane kept the marked mail. After a mark, the cursor skips lines marked `d`.
- **1.0.0** (2026-12-23): drafts open in their own window with the Emacs editing keys (turn it off in the options to write on the screen as before), and `C-u A` to reply to all with citation. Two or more new recipients are now copied to Gmail correctly, and a click drops a pending `C-x` or `m`. Marking a mail unread with `!` no longer clears it from the screen. A draft is now saved also when only its subject changed, and no extra blank lines appear around the signature.
- **0.10.0** (2026-12-22): Labels: `o` refiles to a label, `O` adds a label, `F` edits labels, `e` in a label view removes that label, `M-o` / `M-O` reuse the previous destination, missing labels are created after a y/n question, and messages show `X-Gmail-Labels:`. Gmail menus and dialogs stay hidden while elecxmail drives them.
- **0.9.0** (2026-12-21): First public version: the three-pane terminal screen, Wanderlust-style marks, `z` / `Z` snooze, terminal-style drafts, the `C-?` key list window with a filter box, `C-O` for the Gmail settings, and the tests.

## Trademarks

Gmail is a trademark of Google LLC. This extension is an unofficial tool and is not affiliated with Google.

## License

[Apache License 2.0](LICENSE)
