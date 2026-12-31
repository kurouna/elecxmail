# 下書きバッファの Emacs 風の編集キー 設計

> 編集キーは専用ウィンドウの中だけで使う形に変えた (`C-c w` でタブごと移す方法と、エコー欄やサマリの編集キーは外した)。[draft-window-design.md](draft-window-design.md) を参照。

状態: 実装済み。Opus 5.5 と Fable 5.2 の設計レビュー、Fable 5.2・Opus 5.5・Sonnet 5.5 のコードレビューを反映した。

## 1. 目的と範囲

新規作成・返信・転送で使う **下書きバッファ** (`textarea.exm-draft`) の中で、Emacs の基本の編集キーを使えるようにする。
キーはブラウザや Gmail には渡さず、拡張機能が自分でカーソル移動や削除を行う。

| 対象 | 扱い |
| --- | --- |
| 下書きバッファ (`settings.draftBuffer` が on。既定) | **対象** |
| Gmail の作成ウィンドウ (`draftBuffer` が off のとき) | 対象外。リッチテキスト (contenteditable) で、Gmail 自身のキー (C-b 太字、C-k リンクなど) とぶつかる。Gmail の画面をそのまま使う設定なので、Gmail のキーのままにする |
| ミニバッファ (検索、`o` の行き先など) | 1 行の編集だけ: C-a C-e C-f C-b M-f M-b C-k C-d C-y。ブラウザの画面を開く Ctrl キー (専用ウィンドウの C-w / C-n を含む) は止める |

設定の切り替えは足さない。下書きバッファは Emacs 風の画面と分かって使うもので、逃げ道は `draftBuffer` を off にすること。全選択には C-x h を使う。

## 2. 可否

### 2.1 ヘッドレス Chrome で確かめたこと

textarea にフォーカスがあるとき:

- **`getSelection().modify`** が textarea の中のカーソルに効く。
  - `line` は見た目の行 (折り返した行) で動く。
  - `paragraphboundary` は論理行の端に動く。
  - `documentboundary` で全体の先頭と末尾に動く。
  - `extend` では、選択の向き (`selectionDirection`) が残る。
- **`execCommand('delete' / 'insertText' / 'undo')`** が効き、元に戻せる。
  - `input` は起きるが、`beforeinput` は起きない。
  - だから区切り行を壊す操作は、実行する前に自分で調べて断る (`protectSeparator` は `input` の後で値を戻すので、元に戻す履歴が消える)。
- **スクロール**: `setSelectionRange` も `modify` も、ページにフォーカスがないとスクロールしない。だからカーソルが見えるように自分でスクロールする (`exmEdit.reveal`)。

### 2.2 C-n と C-w (Chromium のソースで確認)

Windows / Linux の Chrome では、ふつうのタブだと **Ctrl+N / Ctrl+W / Ctrl+T をブラウザが先に取る**。ページには届かない。

- `chrome/browser/ui/browser_command_controller.cc` の `IsReservedCommandOrKey`:
  - **アプリのウィンドウ (`TYPE_APP` / `TYPE_APP_POPUP`) では、どのキーも予約しない** (「In Apps mode, no keys are reserved.」)。
  - 全画面 (F11) では、全画面の解除と終了のほかは、すべてのキーをページに渡す。
- `chrome/browser/extensions/api/tabs/windows_api.cc` の `WindowsCreateFunction::Run`:
  - 拡張機能が `chrome.windows.create({ type: 'popup' })` で開くウィンドウは、デスクトップでは **`TYPE_APP_POPUP`**。
  - `tabId` を渡せば、今のタブをそのウィンドウへ移せる (`allow_other_window_types` が true)。
- `chrome.commands` は、ブラウザのショートカットより後なので使えない。

そこで **`C-c w` (own-window)** で、Gmail のタブを **elecxmail の専用ウィンドウ** (タブとアドレスバーのないポップアップ) へ移す。

- background.js の `toggleOwnWindow`。
  - 移す: `windows.create({ tabId, type: 'popup' })`。位置と大きさは元のウィンドウと同じにする。最大化・全画面なら、あとで `windows.update` で戻す。
  - 移すときに、もとのウィンドウと位置を `storage.session` に覚える。
  - 戻す: `tabs.move` はふつうのウィンドウ同士しか移せないので、いったん `windows.create({ tabId, type: 'normal' })` で新しいウィンドウにしてから、覚えたウィンドウへ `tabs.move` する (空になったウィンドウは閉じる)。もとのウィンドウがなければ、新しいウィンドウのまま。
  - アプリとして開いたウィンドウ (`type: 'app'`) では何もしない (もとから予約キーがない)。
  - シークレットウィンドウのタブは `incognito` を合わせて移す。
- タブごと移すので、書きかけの下書きは消えない。移したあと、下書きにフォーカスを戻す。
- 追加の権限は要らない。
- 専用ウィンドウでは C-w / C-n がページに届く。下書き以外の場所で押してもウィンドウを閉じないように、`BROWSER_CTRL` に `w` と `n` を足す。
  - サマリでは C-n / C-p を上下の移動に割り当てた。
- ほかの方法: Chrome の「ページをアプリとしてインストール」、F11 の全画面。

ふつうのタブでの代わり:

- C-n → ↓。
- C-w → Shift+Delete (ブラウザが切り取る。その `cut` を kill ring に入れる)。

キーの一覧の `C-c w` の行に、このことを書く。

### 2.3 そのほかのぶつかり

- C-a (全選択)、C-e、C-k (アドレスバー検索)、C-f (ページ内検索)、C-p (印刷)、C-y (やり直し) は、ページで止められる。
- 書き写していない下書き (`d.dirty`) があるときは、`beforeunload` で閉じる前に確かめる。C-w の押し間違いや × ボタンで消えないようにする。
- macOS の既定では、C-SPC は入力ソースの切り替え。だから **C-@** も同じコマンドにする。

## 3. キー

`EXM_KEYMAP.draft`:

| キー | コマンド | 動き |
| --- | --- | --- |
| C-a / C-e | beginning-of-line / end-of-line | 論理行の端 (Emacs と同じ) |
| C-f / C-b | forward-char / backward-char | 1 文字 (サロゲートペアは 1 文字) |
| C-n / C-p | next-line / previous-line | 見た目の行 (Emacs の line-move-visual と同じ)。`modify` で動かすので、横の位置を Chrome が覚える |
| M-f / M-b | forward-word / backward-word | 単語の終わり / 始まり。`Intl.Segmenter` で区切るので、日本語も漢字・かなのまとまりで動く |
| M-< / M-> | beginning-of-buffer / end-of-buffer | リージョンを見せていなければ、元の位置にマークを置く |
| C-SPC / C-@ | set-mark | マークを置き、リージョンを見せる。続けて押すと見せるのをやめる |
| C-x C-x | exchange-point-and-mark | |
| C-x h | mark-whole-buffer | |
| C-k | kill-line | 行末まで。行の残りが空白だけなら改行まで。C-u n で n 行 |
| M-d | kill-word | |
| M-DEL | backward-kill-word | 続けると前に付ける |
| C-w | kill-region | |
| M-w | copy-region | |
| C-y | yank | 入れた文の始まりにマークを置く (見せない) |
| M-y | yank-pop | C-y (か M-y) の直後だけ、入れた文を kill ring の 1 つ前のものに入れ替える。回した位置 (`state.yankAt`) は次の C-y でも使い、新しく切り取ると先頭に戻る (Emacs の kill-ring-yank-pointer) |
| C-d | delete-char | リージョンを見せていれば、それを消す (kill ring には入れない) |
| C-o | open-line | |
| C-j | newline | |
| C-/ / C-_ / C-x u | undo-edit | `execCommand('undo')`。サマリの `undo` (Gmail の取り消し) とは別の名前 |
| C-s / C-r | isearch-forward / isearch-backward | 下の「検索」 |
| C-u | universal-argument | 移動・C-k・C-d・C-o は n 回。C-u のあとの文字は n 個打つ (C-u 4 a) |
| C-c w | own-window | 2.2 |
| C-g | quit | 見せているリージョンもやめる |

`M-x` の置き換え (`replace-string`、`replace-string-buffer`、`replace-string-region`) は、画面内の下書きでも使う (`exmDraft.replace`)。

- 大文字を含まない文字は、大文字・小文字を区別せずに探す (Emacs の case-fold-search)。入れる文字は書いたとおり (case-replace はしない)。
- 区切り行、添付のタグ、ヘッダーの項目名と折り返した行の頭の空白は変えない。`to` を置き換えて `To:` が消えると、宛先のないまま送れてしまうため。
- マークは、置き換えた所の間にあっても同じ文字の所に残す (`replaceIn` の `move`)。
- 1 回で元に戻せるように、最初の所から最後の所までを 1 回の `insertText` で入れる。Chrome の `insertText` は行の数の 2 乗に近い時間がかかる (1000 行で 0.8 秒、2026-12-31 に測った)。`insertHTML` は速いが、Gmail のタブでは Trusted Types に止められるので使わない。

見送ったもの:

- C-v / M-v (C-v は貼り付けのまま)。
- C-t (予約キー)。

検索 (`C-s`、`C-r`、`M-x isearch-forward`、`M-x isearch-backward`) は、ミニバッファ (`keymap.js` の `isearch`) で動かし、画面内の下書きでも `M-x` で使う。

- `C-s` と `C-r` で始められるのは専用ウィンドウだけ。Gmail のタブの `C-r` は、ブラウザの再読み込みのままにする。検索の間は、どちらでも `C-s` と `C-r` で次や前へ移る。
- 日本語入力を使えるように、キーを横取りするのではなく、入力欄に打つ。変換中は探さず、確定したときに探す。
- 入力欄にフォーカスがある間、Chrome は textarea の選択を見せない。裏に同じ文 (文字は透明) を置いて、見つけた所だけに色を付ける (`highlighter`)。
- `C-w` は続きの単語を足す (Emacs と同じ)。ふつうのタブでは Chrome がタブを閉じるので届かないが、届いたときにタブが閉じないように、画面内の下書きでも同じように扱う。`C-k` などのほかの編集のキーは、検索を終えてから働く。
  - `C-y`、`M-y`、`C-i`、`C-j`、Tab は何もしない。終えてから働かせると、探すつもりで下書きを変えてしまうため。貼り付けは `C-v`。
- 正規表現の検索 (`C-M-s`) と、ほかの一致の色付けは入れていない。

キーの名前 (`exmKeyName`) の直し:

- Mac の Option+Shift+, / . は `e.key` が `¯` などになる。`e.code` から `<` / `>` にする。
- Mac の位置から決めるのは、`e.key` が ASCII の記号でないときだけ (`<` が別のキーの配列で、Alt+Shift+, を M-< にしない)。
- 日本語入力がオンのときの Ctrl+キーは、`e.key` が `Process` になる。`e.code` の `KeyX`、`Space`、`Slash` から決める。
  - 補完の一覧の C-g も、`exmKeyName` で見る。

## 4. マーク (transient-mark-mode)

下書きごとに、次を持つ。

| 名前 | 中身 |
| --- | --- |
| `d.mark` | マークの位置 (null はなし) |
| `d.markActive` | マークから point までを選んで見せているか |
| `d.last` | 直前のコマンド |
| `d.before` | 前の値 |

- **point** は選択の動く側の端 (`selectionDirection`)。
- 見せている間の移動は、マークから行き先までを選ぶ。
  - 計算で求めるコマンドは `setSelectionRange`。
  - C-n / C-p は `modify('extend')`。
- **見せるのをやめるとき** (マークの位置は残す):
  - C-g、C-SPC を 2 回。
  - 切り取り、コピー、C-y。
  - クリック (`mousedown`)。
  - すべての編集 (`input`)。
- **文字を打つとき** (キーマップにないキー、日本語入力の始まりの `Process` / keyCode 229、Enter、C-u のあとの文字、Tab、貼り付け):
  - 先に選択を point に縮めてから入れる。
  - リージョンは置き換えない (Emacs の既定と同じ。置き換えると本文が黙って消えるため)。
  - Backspace / Delete はリージョンを消す (`delete-active-region` と同じ)。
- **見せている間の矢印**: ↑ ↓ ← → と Home / End も、同じ移動コマンドとしてリージョンを広げる。Shift 付きはブラウザのまま。
- **C-c / C-x**:
  - マークで見せているときは、C-x C-s などの始まりのキーにする。
  - マウスや Shift+矢印で選んだときは、今までどおりブラウザのコピー・切り取りにする。
- **マークの位置は編集に合わせて動かす** (Emacs のマーカーと同じ)。`input` のたびに、前の値と後の値で同じ先頭と末尾の長さから、変わった範囲を求める (`exmEdit.shift`)。

## 5. リージョンと kill ring

- **リージョン**: 空でない選択があれば、それ (マウスで選んだ範囲を優先する)。なければ、マークから point まで。マークもなければ「マークが設定されていません」。
- **kill ring**: `state.killRing` に、新しいものを先頭にして最大 30 件。
  - 下書きをまたいで使う。ページを開いている間だけ持ち、保存しない (メールの文を storage に残さない)。
- **続けて切り取ると、1 件にまとめる** (C-k C-k)。
  - 直前のコマンドは、`runKeymap` がコマンドを呼んだ後に `holder.last` に入れる。
  - キーマップにないキー、割り当てのないキー、クリックで切れる。
  - 断られた切り取り (区切り行、末尾) のあとはつながない (コマンドが false を返すと、`runKeymap` は直前のコマンドを覚えない)。
- **切り取りの手順** (C-k、M-d、C-w):
  1. 範囲を決める。
  2. 消したあとに区切り行が残るかを調べる。残らなければ `readOnly` を出して何もしない (kill ring にも入れない)。
  3. kill ring に入れる。
  4. 範囲を選んで、クリップボードに書く。
  5. `execCommand('delete')` で消す (元に戻せる。`input` で `d.dirty` も立つ)。
- **C-y**: 区切り行の中では断る。
- **末尾で C-k / C-d**: 「バッファの末尾です」と出し、kill ring には何も入れない。

### クリップボード

- **書く**: 範囲を選んだまま `execCommand('copy')` を起こし、`copy` イベントの中で kill ring の 1 件 (つないだ全文) に差し替える。
  - キーを押した中で同期して書け、許可も要らない。
  - 書けなかったときは `navigator.clipboard.writeText` (失敗しても知らせない)。
- **読む**: 読まない。`clipboardRead` の権限が要るので足さない。ほかのアプリの文は C-v で貼る (キーの一覧に書く)。
- **拾う**:
  - ページの `copy` / `cut` (メッセージ欄で選んで Ctrl+C、Shift+Delete など) の文を、kill ring に入れる。テキスト欄の中は `value.slice` で取る。
  - 下書きへの `paste` の文も入れる。
  - パスワードの欄の文は入れない。
  - これで、メールの本文をコピーして C-y で返信に貼れる。

## 6. 作り

- **`edit-keys.js`** (`content_scripts` の `content.js` の前) に、DOM を使わない位置の計算と、textarea の小さな部品を置く。
  - 位置の計算: `lineStart`、`lineEnd`、`killLineEnd`、`nextChar`、`prevChar`、`forwardWord`、`backwardWord`、`shift`。
  - textarea の部品: `point`、`anchor`、`select`、`reveal`。
  - `reveal` は、同じ幅・同じ書式の見えない要素で point の行の高さを測ってスクロールする。
    - 測る要素は毎回作り、ページの外で中身を整えてから textarea の隣に置いて、すぐ外す。ページの中の要素を書き換えると、Gmail の画面の変化として読み直し (`refresh`) が走るため。
- **`content.js`** に、マークと kill ring の状態、コマンド (`editCommands`)、`draftKey` の前処理を置く。
- **`background.js`** に、`toggleOwnWindow` を置く。

## 7. テスト (tests/fixture/cases.js の `edit:`)

- **移動**:
  - C-a / C-e (折り返した長い行でも論理行)。
  - C-f / C-b (絵文字)。
  - C-n / C-p。
  - M-< / M-> とマーク。
  - Mac の Option+Shift+,。
  - 日本語入力がオンの C-e。
  - M-> のスクロール。
- **マーク**:
  - C-SPC と移動でリージョンが広がる。
  - C-g。
  - 文字と日本語入力の始まりで縮める。
  - C-SPC を 2 回。
  - 矢印と End。
  - 編集に合わせてマークが動く。
  - マウスの選択を優先する。
- **切り取りと貼り付け**:
  - C-k (改行、空白だけの行、続けたときにまとめる、末尾)。
  - C-u 2 C-k。
  - C-u 3 C-f。
  - C-u 4 a。
  - C-w、M-w (マークがないとき)。
  - C-y がリージョンを置き換えない。
- **区切り行**: C-k、C-w、C-y、C-d を断る。
- **そのほか**:
  - M-f / M-b / M-d (日本語)。
  - C-d、C-o、C-/。
  - C-x h のあとの C-x は始まりのキー。マウスの選択の C-x は切り取り。
  - ページのコピーが kill ring に入る。
  - C-c w (成功と失敗)。
  - `beforeunload`。
- **既存のテストの更新**:
  - 予約キーの一覧に C-w / C-n を足した。
  - 割り当てたキーは、そのコマンドになる。

## 8. 実機で確かめること

1. Windows の Chrome の専用ウィンドウ (C-c w) で、C-n / C-w が下書きに届くこと。
   - 合成したキーはブラウザのショートカットを通らないので、テストでは確かめられない。
   - 戻す (もう一度 C-c w) と、もとのウィンドウにタブが戻ること。
2. 日本語入力がオンのときの Ctrl+文字。変換中の C-n などが IME のものになること。
3. 長い本文での C-n / C-p のスクロール。
4. クリップボード: 切り取った文を、ほかのアプリで貼れること。
5. Windows で入力言語が複数あるとき、M-< (Alt+Shift+,) が入力言語の切り替えとぶつからないこと。
