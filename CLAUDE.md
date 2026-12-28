# elecxmail

Gmail の上に Wanderlust 風の端末画面を重ねる Chrome 拡張 (Manifest V3)。ビルドも依存パッケージもない公開リポジトリ。ファイルの役割は README.md の「しくみ」を見る。

返答、報告、質問は日本語で書く。

## テスト

- `EXM_JOBS=8 node tests/run.mjs [名前の一部]` で動かす。8 より多く並べると、負荷で時間切れになることがある。
- `tests/run.mjs`、`tests/serve.mjs`、`demo/run.mjs` を変えたら、`node --test tests/runner.test.mjs` も動かす。
- 不具合は、先に失敗するテストを足してから直す。直したら、似た不具合がほかにないかも調べる。
- 全テストの前に、コード全体を見直す。
- テストは `tests/fixture/cases.js` に `{ name, query, run }` の形で足す。英語の Gmail は `query: 'lang=en'` で試す。`state` を使わない部品は `loadParts()` で直接呼ぶ。
- `tests/fixture/gmail.js` は Gmail もどきで、実物ではない。`demo/` でも使う。Gmail の作りや動きについて実際の画面で確かめたことは `docs/*-design.md` にある。確かめていないことは、そう報告する。

## コードの置き場所

- `state`、`settings`、`ui` を使わない部品は、役割の合うファイル (`when.js`、`dom-util.js`、`mail-html.js`、`gmail-read.js`、`compose-dom.js`) に置く。使うものは `content.js` に置く。
- 印の実行、描画、キー処理、下書きは互いに強く結び付いているので、行数を減らすためだけには分けない。
- 新しいファイルは、`manifest.json` (読み込む順)、README.md と README.en.md の一覧、下の zip の一覧に足す。
- 文言は `_locales/` の ja と en の両方に足す。キーは `help-keys.js` のキーマップとキーの一覧の両方に足す。

## 踏みやすい罠

- Gmail は Trusted Types を強制する。Gmail のタブでは `innerHTML` や `DOMParser` を使わず、`h()` などで組み立てる。Gmail もどきは強制しないので、違反してもテストは通る。
- 拡張機能を更新すると、開いている Gmail のタブには古い `content.js` が残り、`chrome.*` が使えなくなる。後から呼ばれる処理では、先に `alive()` を確かめる。文言は `t()` で引く。
- Gmail のボタンは `press()` で押し、欄は `setField()` で書き、キーは `sendKey()` で送る (自分の `onKeydown` に止められないように)。
- Gmail の文言は画面の言語で変わる。`gmail-read.js` の `LABEL` に日本語と英語を足し、`isLabel()` などで比べる。
- 待つときは `sleep()` か `waitFor()` を使う。裏のタブでは `setTimeout` が遅れる。
- `waitFor()` は `C-g` で null を返す。Gmail で決めた後の確かめは `holdingCancel()` で包み、途中でやめないようにする。
- 待っている間に、一覧や対象のメールが変わることがある。操作の前に、同じ一覧の同じメールかを確かめ直す。

## してはいけないこと

- 権限、通信先、外部へ送る処理を、相談せずに増やさない。OAuth や Gmail API は使わない。
- ほかの拡張機能のコードを写さない。参考にするのは機能だけ。
- 実際のメールをスクリーンショット、テスト、文書に載せない。ダミーのデータを使う。

## 実際の Gmail での確認

- 頼まれたときだけ行う。送信、削除、移動、スヌーズ、既読やスターの変更は、実際のメールにはしない。必要なら、テスト用のメールで行ってよいかを先に聞く。
- 実際のメールの内容、宛先、ラベルの名前は出力しない。作った下書きは破棄し、開いたタブは閉じる。
- コードを変えたら、`chrome://extensions` での再読み込みと Gmail の再読み込みが要る。所有者に頼む。
- 下書きの専用ウィンドウと設定画面は、Claude のブラウザの道具では操作できない。所有者に確認を頼む。

## Git

- コミット、プッシュ、タグ、zip の作成は、頼まれたときだけ行う。
- コミットメッセージは `type(scope): English / 日本語`。本文も英語と日本語を ` / ` で併記する。角かっこ (`[` `]`) と絶対パスは書かない。
- 実験は worktree で行い、`main` を汚さない。

## リリース

1. `manifest.json` の版を上げ、README.md と README.en.md の変更履歴に書く。
2. 全テストを通し、`chore(release): X / X にする` でコミットして、`git tag -a vX -m "vX"` を付ける。
3. タグから zip を作る。`core.autocrlf=false` がないと、改行が CRLF になってタグの中身と変わる。

   ```sh
   git -c core.autocrlf=false archive --format=zip -o dist/elecxmail-for-gmail-X.zip vX LICENSE _locales background.js compose-dom.js content.js defaults.js dom-util.js draft-link.js draft-text.js draft.html draft.js edit-keys.js elecxmail.css gmail-read.js help-keys.js help.html help.js icons keymap.js mail-html.js manifest.json options.html options.js when.js
   ```

4. zip の中身をタグと比べる。`manifest.json` と各 HTML が読み込むファイルがすべて入っていることも確かめる (漏れると動かず、テストでは見つからない)。

Chrome ウェブストアの操作は所有者が行う。
