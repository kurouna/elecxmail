# プライバシーポリシー / Privacy Policy

[日本語](#日本語) | [English](#english)

---

## 日本語

最終更新日: 2026 年 12 月 28 日

Chrome 拡張機能「elecxmail for Gmail」(以下「本拡張機能」) が扱う情報と、その取り扱いについて説明します。

### 要点

- 本拡張機能は、メールの内容を含むいかなる情報も、開発者や第三者のサーバーに送信しません。
- 開発者は、利用者の情報を収集・保存・閲覧できません。
- 広告、トラッキング、アクセス解析は一切使用していません。

### 本拡張機能が扱う情報

#### 1. Gmail の画面

本拡張機能は、`https://mail.google.com/` で開いた Gmail の画面から、フォルダ (ラベル) の名前と未読数、メール一覧の差出人・件名・日時、開いているメールの差出人・宛先・本文・添付ファイルの名前と種類と大きさを、ブラウザ内で読み取ります。読み取った情報は、本拡張機能の端末風の画面に表示するためだけに使います。

メールの既読・スター・ゴミ箱への移動などの操作は、Gmail の画面のボタンを押すことで行います。パスワードや OAuth のトークンは扱いません。

Gmail が長いメールを途中で切ったときに、利用者が `.` キーを押すか「メッセージ全体を表示」をクリックした場合だけ、本拡張機能はそのリンク先 (Gmail の印刷用の画面、mail.google.com) をブラウザ内で読み込み、メールの全体を表示します。また、利用者が `H` (全ヘッダ) か `,` (原文) のキーを押した場合だけ、Gmail の「原文を表示」のページ (mail.google.com) をブラウザ内で読み込み、メールのヘッダや原文を表示します。読み込んだものは、そのタブを開いている間だけ覚えます。どちらも Gmail の画面のリンクを開くのと同じ通信で、読み込む先は Gmail だけです。それ以外に、本拡張機能が Google のサーバーと直接通信することはありません。

受信したメールの添付は、利用者が保存のキー (`y`) か開くキー (`v`) を押すか、添付の行をクリックした場合だけ、Gmail の添付のリンクを、保存なら画面に出さない枠で、表示なら新しいタブで開きます。ダウンロードや表示はブラウザが行い、本拡張機能は添付の中身を読みません。

下書きを専用ウィンドウで書くとき (既定。設定でオフにできます) は、下書きの内容を、Gmail のタブと本拡張機能のウィンドウの間でブラウザ内だけで受け渡します。切り取った文は、そのウィンドウを開いている間だけ覚えます。切り取り・コピーのキーを使うと、その文は OS のクリップボードにも入ります (ふつうの切り取り・コピーと同じです)。

下書きに添付するファイルは、利用者がファイルの選択画面で選ぶか、下書きにドラッグ＆ドロップしたものだけを読み取ります。中身はブラウザ内だけで受け渡し、Gmail の作成画面に付けます (Gmail へのアップロードは、Gmail の画面が行います)。本拡張機能がファイルを保存したり、ほかへ送ったりすることはありません。

これらの処理はすべて利用者のブラウザの中で行われ、情報を保存したり外部に送信したりすることはありません。

#### 2. ブラウザ内に保存する情報

本拡張機能の設定 (表示のオン・オフ、テーマ、文字の大きさなど) を `chrome.storage.sync` に保存します。Chrome の同期をオンにしている場合、この設定は Google アカウントを通じて利用者の他の端末の Chrome と同期されます。メールの内容は保存しません。

下書きの専用ウィンドウの位置と大きさを `chrome.storage.local` に保存します。

### 権限

- `storage`: 設定を保存するために使います。
- `clipboardRead` (任意): 設定画面で許可のボタンを押すか、下書きの専用ウィンドウの設定をオンにしたときだけ、許可を求めます。利用者が `C-y` を押したときにだけクリップボードの文を読み、下書きに貼るために使います。許可しなくても使えます。
- `https://mail.google.com/*` (コンテンツ スクリプト): Gmail の画面に端末風の画面を重ねるために使います。

### お問い合わせ

GitHub の [Issues](https://github.com/kurouna/elecxmail/issues) からご連絡ください。

---

## English

Last updated: December 28, 2026

This policy explains what information the Chrome extension "elecxmail for Gmail" (the "extension") handles and how.

### Summary

- The extension does not send any information, including mail content, to the developer or any third-party server.
- The developer cannot collect, store or view your information.
- No ads, tracking or analytics are used.

### Information the extension handles

#### 1. The Gmail page

On Gmail opened at `https://mail.google.com/`, the extension reads, inside your browser, folder (label) names and unread counts, the sender, subject and date of each conversation in the list, and the sender, recipients, body and attachments (name, type and size) of the open message. This information is used only to show it on the extension's terminal-style screen.

Actions such as marking as read, starring and moving to trash are done by pressing buttons on the Gmail page. It handles no passwords or OAuth tokens.

Only when Gmail clips a long message and the user presses `.` or clicks "View entire message" does the extension load that link (Gmail's print view on mail.google.com) in the browser to show the whole message. Likewise, only when the user presses `H` (all headers) or `,` (raw message) does the extension load Gmail's "Show original" page (on mail.google.com) in the browser to show the headers or the raw message. What was loaded is remembered only while that tab is open. Both are the same requests as opening the links in Gmail, and they only go to Gmail. Otherwise the extension never talks to Google's servers directly.

Attachments of received mail are saved or opened only when the user presses the save key (`y`) or the open key (`v`), or clicks the line of the attachment. The extension then opens Gmail's attachment link, in a hidden frame to save it or in a new tab to show it. The browser does the download or the display; the extension does not read the contents of the attachment.

When drafts are written in their own window (the default; you can turn it off in the settings), the draft is passed between the Gmail tab and the extension's window, inside your browser only. Killed text is remembered only while that window is open. The cut and copy keys also put the text on the system clipboard, as an ordinary cut or copy does.

The extension reads only the files that you choose in the file dialog or drop on the draft to attach them. Their contents are passed inside your browser only and attached to the message in Gmail's compose window (the Gmail page uploads them to Gmail). The extension does not store the files or send them anywhere else.

All of this happens inside your browser. Nothing is stored or sent anywhere.

#### 2. Data stored in the browser

The extension's settings (on/off, theme, font size and so on) are stored in `chrome.storage.sync`. If Chrome sync is on, these settings are synced to Chrome on your other devices through your Google account. Mail content is not stored.

The position and size of the draft window are stored in `chrome.storage.local`.

### Permissions

- `storage`: to save the settings.
- `clipboardRead` (optional): asked for only when you press the allow button in the settings or turn on the draft window there. The clipboard is read only when you press `C-y`, to insert its text into the draft. The extension works without it.
- `https://mail.google.com/*` (content script): to draw the terminal-style screen over the Gmail page.

### Contact

Please use GitHub [Issues](https://github.com/kurouna/elecxmail/issues).
