# Chrome ウェブストア登録用の文面

Chrome ウェブストアのデベロッパー ダッシュボードに入力する内容です。説明文はストアでは書式なしのテキストとして表示されるので、コードブロックの中身をそのまま貼り付けてください。

パッケージには英語 (`_locales/en`、既定) と日本語 (`_locales/ja`) の言語ファイルが入っています。ダッシュボードの「ストアの掲載情報」で言語を切り替えて、日本語と英語の説明文とスクリーンショットをそれぞれ入力できます。

## ストアの掲載情報

### 名前

```
elecxmail for Gmail
```

(言語ファイルの `appName` が使われます。日本語・英語とも同じ名前です)

### 概要 (132 文字以内)

言語ファイルの `appDescription` が使われるので、ダッシュボードでの入力は不要です。

日本語:

```
Gmail を Wanderlust 風の端末画面で、キーボードだけで読み書きできます。下書きは専用ウィンドウで開き、Emacs 風のキーで編集できます。
```

英語:

```
Read and write Gmail from the keyboard in a Wanderlust-style terminal screen, with a draft window for Emacs-style editing.
```

### カテゴリ

仕事効率化 (Productivity) › コミュニケーション (Communication)

### 説明 (日本語)

```
ブラウザ版 Gmail を、Emacs のメールソフト Wanderlust 風の端末画面で使える拡張機能です。フォルダ、メールの一覧 (サマリ)、メッセージの 3 つの欄を等幅文字で表示し、キーボードだけでメールを読み、書き、送れます。

下書きは専用ウィンドウで開き、Emacs 風のキーで文を編集できます。ふつうのタブではブラウザに取られてしまう C-n (次の行) や C-w (切り取り) も使えます。

Gmail の画面の上に重ねて表示するだけなので、Gmail の機能はそのまま使えます。` (バッククォート) を押せば、いつでも Gmail 本来の画面に戻れます。

■ 主な機能

・3 つの欄の端末風の画面
左にフォルダ、右上にサマリ、右下にメッセージを表示します。全角文字は半角 2 文字ぶんの幅でそろえます。

・キーボードだけで操作
n / p で次と前のメール、Space で読み進め、a で返信、d と x で印を付けてまとめてゴミ箱へ、g でフォルダへ移動、/ で検索。? でキーの一覧を表示し、Ctrl+Shift+/ なら一覧を別ウィンドウに出したまま操作できます (開いてすぐ文字を打つと絞り込めます)。Ctrl+Shift+O で Gmail の設定を開けます。

・Emacs 風のキーで書ける専用ウィンドウ
新規作成・返信・転送の下書きを、タブのない専用ウィンドウで開きます。
移動: C-a / C-e / C-f / C-b / C-n / C-p / M-f / M-b
切り取りと貼り付け: C-SPC でマーク、C-w / M-w / C-k / M-d、C-y で貼り付け、続けて M-y で前に切り取った文に入れ替え
そのほか: C-/ で元に戻す、C-t、M-u / M-l / M-c、C-u で回数の指定など
書いている間も、Gmail のタブで一覧やほかのメールを読めます。設定でオフにすれば、画面の中で書くこともできます。Emacs のすべてのコマンドに対応しているわけではありません。

・スヌーズ
z を押して 9:00 や 12/24 0900 のように日時を入力すると、そのメールをすぐスヌーズします。Z で印を付けて x でまとめてスヌーズすることもできます。過去の日時などは Gmail のエラーをそのまま表示します。

・HTML メールも表示
書式のあるメールは HTML のまま表示し、M キーで文字だけの表示と切り替えられます。HTML は明るい背景の上に出すので、暗いテーマでも読めます。

・受信した添付
y で保存、v で新しいタブに表示します。

・まとめて転送
* で印を付けたメールを、m f でまとめて 1 通の下書きに添付 (.eml) して転送できます。

・全ヘッダと原文
H ですべてのヘッダを、, (カンマ) でメールの原文を表示します。

・端末風の下書き
新規作成・返信・転送は、ヘッダーと本文をテキストとして書く下書きバッファで書きます。C-c C-c で送信、C-c C-k で破棄、C-c C-z で保存して閉じます。宛先は TAB で補完できます。

・ミニバッファ
フォルダの移動や検索は、いちばん下のエコー欄で入力します。フォルダ名は Tab で補完できます。

・欄の大きさを変えられる
境目のドラッグか、C-x } / C-x { / C-x ^ で、欄の幅と高さを変えられます。

・テーマ
暗い (Emacs 風)、明るい、OS の設定に合わせる、から選べます。

■ プライバシー

メールの内容を含め、いかなる情報も開発者や第三者のサーバーに送信しません。メールは開いている Gmail の画面から読みます。全ヘッダ (H)、原文 (,)、途中で切られた長いメールの全体 (.) を表示するときだけ、Gmail のページをブラウザ内で読み込みます。パスワード、OAuth、Gmail API は使いません。広告やアクセス解析もありません。

■ ご注意

・Google Chrome 125 以降が必要です。
・Gmail の表示言語は日本語か英語を推奨します。Gmail の「分割表示」もおすすめです。
・拡張機能の画面は日本語と英語に対応しています (ブラウザの表示言語に合わせて切り替わります)。
・Gmail の画面の作りに依存しているため、Gmail 側の更新で一部の操作が効かなくなることがあります。
・Gmail は Google LLC の商標です。この拡張機能は Google とも Wanderlust の開発者とも関係のない非公式のツールです。

ソースコード: https://github.com/kurouna/elecxmail
```

### 説明 (English)

```
elecxmail for Gmail lets you use the Gmail web app in a terminal-style screen inspired by Wanderlust, the Emacs mail client. Folders, the message list (summary) and the message are shown in three monospace panes, and you can read, write and send mail using only the keyboard.

Drafts open in their own window, where you can edit with Emacs-style keys, including C-n (next line) and C-w (cut), which the browser keeps for itself in a normal tab.

It is drawn on top of Gmail, so every Gmail feature keeps working. Press ` (backquote) to go back to Gmail's own screen at any time.

FEATURES

- Three-pane terminal screen: folders on the left, the summary at the top right and the message at the bottom right. Full-width (CJK) characters take two columns so the columns line up.
- Keyboard only: n / p for the next and previous message, Space to read on, a to reply, d then x to mark and trash in a batch (as in Wanderlust), g to go to a folder, / to search. ? shows all keys, and Ctrl+Shift+/ keeps them open in a separate window while you work, ready for you to type and filter them. Ctrl+Shift+O opens the Gmail settings.
- Draft window with Emacs-style keys: new mail, replies and forwards open in a window without tabs. Move with C-a / C-e / C-f / C-b / C-n / C-p / M-f / M-b; set the mark with C-SPC, cut and copy with C-w / M-w / C-k / M-d, yank with C-y and M-y; undo with C-/, plus C-t, M-u / M-l / M-c, C-u counts and more. You can keep reading other mail in the Gmail tab while you write. Turn it off in the options to write on the same screen instead. It covers the common editing commands, not all of Emacs.
- Snooze: press z and type a time like 9:00 or 12/24 0900 to snooze the mail at once, or mark lines with Z and snooze them together with x. Gmail's own error is shown for a time in the past.
- HTML mail too: formatted mail is shown as HTML, and M switches to plain text and back. HTML is shown on a light background, so it stays readable in the dark theme.
- Received files: y saves them and v shows them in a new tab.
- Forward together: mark mails with * and press m f to forward them all in one draft, attached as .eml files.
- All headers and the original: H shows every header, and , (comma) shows the raw message.
- Terminal-style drafts: new mail, replies and forwards are written as plain-text headers and body in a draft buffer. C-c C-c sends, C-c C-k discards, C-c C-z saves and closes. TAB completes addresses.
- Minibuffer: type folder names and searches in the echo area at the bottom. Tab completes folder names.
- Resizable panes: drag the borders, or use C-x } / C-x { / C-x ^.
- Themes: dark (Emacs-like), light, or follow the system.

PRIVACY

The extension sends no information, including the content of your mail, to the developer or to any third party. Mail is read from the Gmail page you have open. Only to show all headers (H), the original (,) or the whole of a clipped long message (.) does it load a Gmail page, inside your browser. No passwords, no OAuth, no Gmail API, no ads and no analytics.

NOTES

- Requires Google Chrome 125 or later.
- Gmail displayed in Japanese or English is recommended, as is Gmail's split pane view. The extension's own interface follows your browser language (Japanese or English).
- It depends on how the Gmail page is built, so a Gmail update may break some actions.
- Gmail is a trademark of Google LLC. This is an unofficial extension and is not affiliated with Google or the Wanderlust developers.

Source code: https://github.com/kurouna/elecxmail
```

### 画像

| 種類 | サイズ | 用意するもの |
|---|---|---|
| ストアのアイコン | 128×128 | `docs/store-icon.png` (`icons/128.png` と同じ。元は `docs/store-icon.svg`。elec シリーズ共通の「E」バッジ入り) |
| スクリーンショット | 1280×800 (1〜5 枚) | 日本語 `docs/screenshot-main.png` (読む)、`docs/screenshot-html.png` (HTML メール)、`docs/screenshot-draft.png` (下書きと補完)、`docs/screenshot-draft-window.png` (専用ウィンドウの下書き。ウィンドウの枠は描き足したもの)、`docs/screenshot-help.png` (キーの一覧)。英語は同じ名前の末尾に `-en` を付けたもの。どれもダミーのデータで撮ったもの |
| プロモーション用タイル (小) | 440×280 | 日本語 `docs/promo/small-ja.png`、英語 `docs/promo/small-en.png` |
| マーキー プロモーション タイル | 1400×560 | 日本語 `docs/promo/marquee-ja.png`、英語 `docs/promo/marquee-en.png` |

## プライバシーへの取り組み (Privacy practices タブ)

### 単一用途の説明

```
Gmail のウェブ版を、キーボードで操作する端末風の画面で表示し、メールを読み書きできるようにします。
```

```
Shows the Gmail web app in a keyboard-driven, terminal-style screen for reading and writing mail.
```

### 権限が必要な理由

| 権限 | 理由 (日本語) | Justification (English) |
|---|---|---|
| `storage` | 設定 (テーマ、文字の大きさ、欄の幅と高さ、メッセージの表示のしかたなど) を保存するために使います。 | Used to store the settings (theme, font size, pane sizes, message view and so on). |
| `clipboardRead` (任意の権限) | 設定画面で利用者が許可のボタンを押すか、下書きの専用ウィンドウの設定をオンにしたときにだけ、許可を求めます。Emacs の C-y (貼り付け) を押したときにだけクリップボードの文を読み、下書きに貼るために使います。 | Optional. Requested only when the user presses the allow button in the options, or turns on the draft window there. The clipboard is read only when the user presses C-y (the Emacs paste key), to insert its text into the draft. |
| ホスト権限 `https://mail.google.com/*` (content script) | Gmail の画面の上に端末風の画面を表示し、開いている Gmail の画面からフォルダ、メールの一覧、本文を読み取って表示するため、利用者がキーを押したときに Gmail の「原文を表示」などのページを読んで表示するため、および返信や送信などで Gmail のボタンを押すために使います。Gmail 以外のサイトにはアクセスしません。 | Used to draw the terminal-style screen over Gmail, to read the folders, message list and message bodies from the open Gmail page to display them, to load Gmail pages such as "Show original" when the user presses the key for them, and to press Gmail's own buttons for actions such as reply and send. No other site is accessed. |

### リモートコード

「いいえ、リモートコードを使用していません」を選びます。すべてのスクリプトは拡張機能のパッケージに含まれています。

### データの使用

収集するデータの種類として、次にチェックを入れます (ブラウザ内で表示するだけで外部には送りませんが、ストアの定義では拡張機能が扱うデータとして申告が必要です)。

- **個人的なコミュニケーション** (Personal communications): メールの差出人、件名、本文を Gmail の画面から読み取って表示し、下書きの内容を Gmail の作成ウィンドウに書き写すため
- **ウェブサイトのコンテンツ** (Website content): Gmail の画面のフォルダ名やラベル名を読み取って表示するため

次の 3 つの宣言すべてにチェックを入れます。

- 承認されている用途以外で、ユーザーデータを第三者に販売または転送しません
- 拡張機能の単一用途と関係のない目的で、ユーザーデータを使用または転送しません
- 信用力の判断や融資の目的で、ユーザーデータを使用または転送しません

### プライバシー ポリシーの URL

```
https://github.com/kurouna/elecxmail/blob/main/PRIVACY.md
```
