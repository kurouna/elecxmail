// Gmail の上に、端末風 (等幅文字・キーボード操作) の画面を重ねる。
//  - 左にフォルダ、右上にサマリ (メールの一覧)、右下にメッセージ、いちばん下にエコー欄 (ミニバッファ)
//  - データは Gmail の画面から読み、操作は Gmail のボタンを押して行う (OAuth や API は使わない)
// Gmail は Trusted Types を強制しているため innerHTML は使わず、DOM API だけで組み立てる。
(() => {
  // Gmail の印刷用の画面や、別のウィンドウに出した作成画面 (?view=...) には重ねない
  if (document.contentType !== 'text/html' || window.top !== window || /[?&]view=/.test(location.search)) return;

  // 画面の状態を使わない部品 (それぞれのファイルにある)
  const { WEEKDAYS, parseUntil, parseWhen, whenText, gmailDateText, gmailTimeText } = exmWhen;
  const { h, shown, firstShown, press, pressAt, setField, fit, pad2, leafTexts, textOf } = exmDom;
  const { linkify, tidyBody, isRich, cleanHtml, htmlToText, fullUrl, rawStart, rawText, parseHeaders, decodeWords } = exmHtml;
  const { LABEL, labelOf, isLabel, labelStarts, parseHash, folderName, seenTotals, readFolders, headerDate, pagerNums, visibleRowEls, rowIds, bodyText, snoozeText, readRow, findRowEl, rowShown, movedRow, threadIs, receivedFiles, threadItems, messageId, permId, originalUrl, recipientEls, mailOf, readRecipients } = exmGmail;
  const { editors, findUp, composeRoot, chipAddrs, chipsOf, attachedSize, chipName, chipSize, readCompose, editorText, lostImages, setBody, near, draftMismatch } = exmCompose;

  const html = document.documentElement;
  let settings = { ...EXM_DEFAULTS };

  // 拡張機能を更新・再読み込みすると、このスクリプトは残ったまま chrome.* が使えなくなる
  const alive = () => !!chrome.runtime?.id;
  const t = (key, ...subs) => {
    try {
      return chrome.i18n.getMessage(key, subs) || key;
    } catch {
      return key;
    }
  };

  // ---------- 小さな道具 ----------

  // Chrome は隠れたタブのタイマーを 1 秒や 1 分に 1 回まで遅くする。専用ウィンドウの下書きを裏のタブで扱う間は、
  // background.js にも待ってもらい (メッセージは遅くならない)、先に来た方で進む
  const sleep = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
      if (!state.draft?.link || !document.hidden || !alive()) return;
      try {
        chrome.runtime.sendMessage({ type: 'exm-sleep', ms }).then((ok) => ok && resolve(), () => {});
      } catch {
        // 自分のタイマーで進む
      }
    });

  // 待っている間に C-g を押したら (state.cancel)、待つのをやめる
  async function waitFor(fn, ms = 8000) {
    const end = Date.now() + ms;
    for (;;) {
      if (state.cancel) return null;
      const v = fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(100);
    }
  }

  // Gmail で行った操作の数 (ボタンを押したり、メニューで決めたりした回数)。x の後に「C-/ で戻せるのは最後だけ」と出すかに使う
  let gmailOps = 0;

  // Gmail の欄に送るキー (メニューの Enter など)。自分で送ったキーは、onKeydown で止めない
  const ownKeys = new WeakSet();
  function sendKey(el, key, keyCode) {
    for (const type of ['keydown', 'keypress', 'keyup']) {
      const e = new KeyboardEvent(type, { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true, view: window });
      ownKeys.add(e);
      el.dispatchEvent(e);
    }
  }

  // ---------- Gmail の画面を読む ----------

  function formatDate(d) {
    if (!d) return '  /  (   )  :  '; // 日時のない行も、桁をそろえる
    return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}(${WEEKDAYS[d.getDay()]})${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // フォルダやページを移ると # はすぐ変わるが、Gmail が一覧を入れ替えるまで (0.3〜2 秒) は前の一覧と件数が残っている。
  // Gmail は一覧 (フォルダとページ) ごとに別の [role=main] を使い、入れ替わると要素も替わる (実際の Gmail で確かめた)。
  // そこで、どの一覧のものかを要素ごとに覚えておき、前の一覧の要素が出ている間は「まだ」とみなす。
  // 検索では、新しい要素が空のまま先に出るので、行か空の一覧の文 (td.TC) が出るまでも「まだ」とみなす
  const LIST_WAIT = 8000; // 要素が替わらなくても、これだけ待てば出す
  const listMains = new Map(); // 一覧 (フォルダとページ) → [role=main] の要素
  let listWait = null; // 待っている一覧 { pos, until }
  let listTimer = 0;
  function endListWait() {
    listWait = null;
    clearTimeout(listTimer);
  }
  const listPos = ({ folder, page }) => `${folder}/p${page}`;
  function listLoading(hash, rowEls) {
    const pos = listPos(hash);
    const main = firstShown('[role="main"]');
    // スレッドを開いた # にはページが入らないので、フォルダだけを比べる
    const same = (p) => (hash.thread ? p.startsWith(`${hash.folder}/p`) : p === pos);
    const old = !main || [...listMains].some(([p, m]) => m === main && !same(p));
    const blank = !old && !hash.thread && listMains.get(pos) !== main && !rowEls.length && !main.querySelector('td.TC');
    if (old || blank) {
      if (listWait?.pos !== pos) listWait = { pos, until: Date.now() + LIST_WAIT };
      if (Date.now() < listWait.until) {
        // 要素の表示が替わるだけでは observer に届かないことがあるので、入れ替わるまで見に行く
        clearTimeout(listTimer);
        listTimer = setTimeout(() => {
          if (listWait && alive()) refresh();
        }, 100);
        return true;
      }
    }
    endListWait();
    if (hash.thread && !old) return false; // どのページか分からないので覚えない
    for (const [p, m] of [...listMains]) if (m === main || !m.isConnected) listMains.delete(p);
    if (main) listMains.set(pos, main);
    return false;
  }

  // 聞いている間に一覧が変わっても取り違えないように、行 r を覚える (targetId と backToRow で、今の行を探す)
  const rowRef = (r) => ({ id: r.id, tid: r.tid, known: new Set(state.rows.map((x) => x.id)) });

  // To と Cc と Bcc の区別は「詳細を表示」の表にしかないので、宛先が 2 人以上のメールでは、開いて読み、すぐ閉じる。
  // うまくいかなければ null を覚え、今までどおり全員を To に出す (同じメールでは押し直さない)。
  // 開閉には 1 秒ほどかかり、その間は画面が止まる (実際の Gmail で測った)。そこで本文を先に出し、キー操作が止まってから 1 通ずつ読む
  const recipients = new Map(); // メールの ID → { to, cc, bcc } か null
  const DETAILS_IDLE = 300; // キー操作が止まってから読むまでの時間
  const DETAILS_WAIT = 500; // すぐに開かなかったとき、もう一度だけ見るまでの時間
  let detailsTimer = 0;
  let lastKeyAt = 0;
  const hasDetails = (li) => !!li.querySelector('tr.ajv');
  const detailsShown = (li) => [...li.querySelectorAll('tr.ajv')].some(shown);
  // click だけを送る。表が出ているときの mousedown は表を閉じ、続く click でまた開いてしまう (実際の Gmail で確かめた)。フォーカスが移ったら戻す
  function toggleDetails(button) {
    const before = document.activeElement;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, button: 0 }));
    const now = document.activeElement;
    if (now === before) return;
    if (!before || before === document.body) now?.blur();
    else before.focus({ preventScroll: true });
  }
  function readDetails(li) {
    try {
      return readRecipients(li);
    } catch {
      return null; // Gmail の作りが変わったとき。分けずに出す
    }
  }
  // 開いた表を読んで閉じる。閉じなければ使わない
  function takeDetails(li, button) {
    const found = readDetails(li);
    toggleDetails(button);
    return detailsShown(li) ? null : found;
  }
  // まだ読んでいないメール (宛先が 2 人以上) の要素
  function unreadDetails() {
    const h2 = firstShown('h2.hP');
    // 畳んだメールは、押すと開いてしまうことがあるので、開いたときに読む
    return h2 && threadItems(h2).find((li) => messageId(li) && !recipients.has(messageId(li)) && [...li.querySelectorAll('.ajy')].some(shown) && [...li.querySelectorAll('.a3s')].some(shown) && new Set(recipientEls(li).map(mailOf)).size > 1);
  }
  function planDetails() {
    if (!detailsTimer && unreadDetails()) detailsTimer = setTimeout(learnDetails, DETAILS_IDLE);
  }
  function learnDetails() {
    detailsTimer = 0;
    if (!alive() || !state.on || state.view !== 'message') return;
    // 次のメールを開いている途中 (loadingId) は、前のメールが残っている
    if (tabBusy() || state.loadingId || Date.now() - lastKeyAt < DETAILS_IDLE) return planDetails();
    const li = unreadDetails();
    if (!li) return;
    const id = messageId(li);
    const button = [...li.querySelectorAll('.ajy')].find(shown);
    recipients.set(id, null);
    // 前に開いた表が残っていれば、押さずに読む (Gmail の画面で開いてあるものは、閉じない)
    if (hasDetails(li)) recipients.set(id, readDetails(li));
    else {
      toggleDetails(button);
      if (hasDetails(li)) recipients.set(id, takeDetails(li, button));
      else {
        const late = () => {
          if (!alive() || !li.isConnected || !detailsShown(li)) return;
          // Gmail の画面に戻っていれば、利用者が見ている表には触らない (また表示したときに読む)
          if (!state.on) return void recipients.delete(id);
          // 入力中などは、フォーカスを動かさないように、終わってから閉じる
          if (tabBusy() || state.view !== 'message') return void setTimeout(late, DETAILS_WAIT);
          recipients.set(id, takeDetails(li, button));
          refresh();
        };
        setTimeout(late, DETAILS_WAIT);
      }
    }
    refresh(); // 次のメールがあれば、続けて読む
  }

  // いま開いているスレッド。各メールの差出人・宛先・日時と、開いているメールの本文
  function readThread() {
    const h2 = firstShown('h2.hP');
    if (!h2) return null;
    const messages = threadItems(h2).map((li) => {
      const from = li.querySelector('.gD[email]');
      const body = li.querySelector('.a3s');
      const id = messageId(li);
      const people = recipientEls(li);
      const known = recipients.get(id);
      const addrs = (only) => {
        const list = people.filter((e) => !only || only.has(mailOf(e))).map((e) => {
          const name = (e.getAttribute('name') || e.textContent || '').trim();
          const mail = e.getAttribute('email');
          return name && name !== mail ? `${name} <${mail}>` : mail;
        });
        return [...new Set(list)].join(', ');
      };
      // 前のメールと中身が同じメールは、開いていても Gmail が本文を隠し、「…」のボタン (.ajR) だけを出す。折りたたみではないので、隠れた本文を読む
      const trimmed = !!body && !shown(body) && [...(body.closest('.ii')?.parentElement.querySelectorAll(':scope > .ajV .ajR') || [])].some(shown);
      const read = trimmed ? htmlToText : bodyText; // 隠れた要素の innerText には改行が入らない
      const open = trimmed || (!!body && shown(body));
      // Gmail が長いメールを途中で切ったときの「メッセージ全体を表示」のリンク。全体を読み込んであれば、そちらを使う
      const iX = open ? li.querySelector('.iX') : null;
      const clip = fullUrl(iX?.querySelector('a[href]')?.href);
      const full = clip && state.full.get(clip);
      let text = open ? read(body).replace(/\n{3,}/g, '\n\n').trimEnd() : null;
      // 文字の表示では、Gmail の「[メッセージの一部が表示されています] メッセージ全体を表示」(押せない) を除く。代わりに案内を出す
      if (text && iX) text = text.replace(read(iX).trim(), '').trimEnd();
      return {
        id,
        perm: permId(li), // 原文を読むための ID
        clip,
        full: !!full,
        from: from ? `${from.getAttribute('name') || from.textContent.trim()} <${from.getAttribute('email')}>` : '',
        to: addrs(known?.to),
        cc: known ? addrs(known.cc) : '',
        bcc: known ? addrs(known.bcc) : '',
        date: li.querySelector('.g3[title]')?.getAttribute('title') || '',
        body: text,
        el: open ? body : null, // HTML で表示するときに複製する本文の要素
        trimmed,
        snippet: textOf(li.querySelector('.iA.g6, .g6')).trim(),
        files: open ? receivedFiles(li) : [],
        ...(full && { body: full.text, el: full.el }),
      };
    });
    // スレッドのラベル (件名の横の .hN)。隠れた別のスレッドの画面のものは見ない。Gmail のフォルダ (受信トレイ、カテゴリ) は除く (F と揃える)
    const ha = h2.closest('.ha') || h2.parentElement;
    const labels = [...(ha?.querySelectorAll('.hN[role="button"]') || [])].filter(shown).map((e) => e.textContent.trim()).filter((n) => n && !systemName(n));
    return { subject: textOf(h2).trim(), tid: h2.getAttribute('data-legacy-thread-id') || '', messages, labels };
  }

  // ! で未読にすると、Gmail はそのスレッドを閉じる (開き直すとまた既読になる)。
  // 選んでいる行は変わらないので、別のメールを出すかフォルダを移るまで、閉じる前に読んだ内容を出しておく
  function holdThread() {
    const th = readThread();
    // 本文の要素は、Gmail が片づけても M で描き直せるように複製しておく
    state.held = th && { id: state.shownId, list: listHash(), th: { ...th, messages: th.messages.map((m) => ({ ...m, el: m.el?.cloneNode(true) || null })) } };
  }
  // 出しているメールを Gmail が開いていれば取っておく (! や、一覧に戻って行う操作の間も読めて、読んでいる位置も変わらないように)
  function holdOpen() {
    if (state.shownId && threadIs(state.rows.find((r) => r.id === state.shownId))) holdThread();
  }
  function heldThread() {
    const k = state.held;
    if (!k || k.id !== state.shownId || k.list !== listHash()) return null;
    const messages = k.th.messages.map((m) => {
      const full = m.clip && state.full.get(m.clip); // . で読み込んだ全体
      return full ? { ...m, full: true, body: full.text, el: full.el } : m;
    });
    return { ...k.th, messages };
  }
  // メッセージ欄に出すスレッド
  function paneThread() {
    const th = readThread();
    const held = heldThread();
    // 別のメールやページに移ったか、開き直したので、前の内容は要らない (残すと、後で古い内容が出てしまう)
    if (!held || (th && state.held.closed)) state.held = null;
    else if (!th) state.held.closed = true;
    return th || held;
  }

  // ---------- 画面 ----------

  const state = {
    on: false,
    focus: 'summary', // folder | summary
    folders: [],
    folderCur: 0,
    folderKey: '',
    rows: [],
    rowCur: 0,
    rowsKey: '',
    listFolder: '', // サマリに出している一覧のフォルダ
    shownId: '', // メッセージ欄に出しているスレッド
    threadKey: null, // メッセージ欄に出しているものの目印 (スレッドがなければ ''、まだ何も出していなければ null)
    held: null, // ! で Gmail が閉じた後も出しておくスレッド (holdThread)
    view: 'message', // message | help | draft
    format: null, // メッセージの表示: html | text。M で切り替える (null は設定の既定)
    htmlShown: false, // メッセージ欄に HTML のメールを出しているか (モード行に出す)
    // 書きかけのメール。root, editor: Gmail の作成ウィンドウと本文の欄、dirty: まだ書き写していない文があるか、
    // synced, syncedBody: 最後に書き写した (読んだ) 全文と本文、
    // seenBody: 作成ウィンドウで最後に見た本文 (書き写しに失敗したときも覚える)、busy: 書き写している途中、sending: 送信や C-c C-z の途中。
    // 文は、画面内の下書きでは ta (textarea)、専用ウィンドウの下書きでは text (link でつながる。openDraftWindow)
    // files: 付いているファイル (scanFiles)、plain: タグに見えるだけの行 (draft-text.js)
    draft: null,
    mini: null, // ミニバッファで入力中なら、その入力のしるし
    pending: null, // 「…を開いています...」のように、終わったら「完了」を付ける表示 { text, done(), until }
    thread: null, // メッセージ欄に出しているスレッド (readThread の結果)
    source: null, // H と , の表示 { key: 出しているスレッド (sourceKey), headers: 全ヘッダを出すか, raw: 原文 { id, no: 何通目か, text, cut, top } か null }
    full: new Map(), // 途中で切られたメールの全体 (「メッセージ全体を表示」のリンク → { el, text })
    opening: false, // 作成ウィンドウを開いている途中
    resizeRepeat: false, // 欄の大きさを変えた直後 ({ } ^ を続けて押せる)
    total: '*', // 一覧の全数 (Gmail の表示から)
    lastPage: false, // 一覧の最後のページか
    first: 1, // 最初の行の番号 (2 ページ目なら 51 など)
    returning: false, // スレッドから一覧に戻っている途中か (showList)
    unread: 0, // 一覧のフォルダの未読の数 (listUnread)
    listPage: 1, // サマリに出している一覧のページ
    cancel: false, // C-g で、待っている操作をやめる (操作を始めるときと終えたときに戻す)
    holdCancel: false, // Gmail で決めた後の確かめの途中。C-g は heldCancel に取っておき、確かめが済んでから cancel にする
    heldCancel: false,
    switching: false, // 表示を切り替える途中 (下書きを書き写している)
    fullLoading: new Map(), // 途中で切られたメールの全体を読み込んでいるスレッド (sourceKey → AbortController)
    busy: false, // 印を実行している途中
    marks: new Map(), // 一時的な印 (行の ID → { mark: d | o | *, dest })。Wanderlust と同じく x でまとめて実行する
    lastRefile: '', // 前回 o で答えた行き先 (次の o の既定。%trash は覚えない)
    lastLabel: '', // 前回 o か O で答えたラベル (次の O の既定)
    knownLabels: new Set(), // Gmail のメニューで見たラベルの名前 (小文字)。フォルダ欄に畳まれていても、あると分かったもの
    loadingId: '', // メッセージ欄に出そうとして、Gmail が開くのを待っている行の ID
    marksFolder: '', // 印を付けた一覧 (フォルダとページ。markScope() の形)
    seq: [], // 続きを待っているキー (C-x や m を押した直後。runKeymap)
    uarg: null, // C-u で付けた引数 (runKeymap)
  };

  let ui = null;
  let observer = null; // Gmail の画面の変化を見る (起動のところで作る)

  function buildUi() {
    const pane = (name) => {
      // フォルダとサマリは行を選ぶリスト、メッセージ欄は読む文書
      const buf = h('div', { class: `exm-buf exm-${name}-buf`, role: name === 'message' ? 'document' : 'listbox' });
      const mode = h('div', { class: 'exm-mode' });
      return { el: h('section', { class: `exm-pane exm-${name}` }, buf, mode), buf, mode };
    };
    const folder = pane('folder');
    const summary = pane('summary');
    const message = pane('message');
    const echo = h('div', { class: 'exm-echo', role: 'status', 'aria-live': 'polite' });
    const right = h('div', { class: 'exm-right' }, summary.el, message.el);
    const frame = h('div', { class: 'exm-frame' }, folder.el, right);
    const root = h('div', { id: 'exm', class: 'exm', tabindex: '-1', 'aria-label': t('appName') }, frame, echo);
    const splitV = h('div', { class: 'exm-split exm-split-v', title: t('splitTitle') });
    const splitH = h('div', { class: 'exm-split exm-split-h', title: t('splitTitle') });
    folder.el.append(splitV);
    summary.el.append(splitH);
    dragSplit(splitV, 'v');
    dragSplit(splitH, 'h');
    const pill = h(
      'button',
      { type: 'button', class: 'exm-pill', title: t('pillTitle'), onclick: () => setOn(true) },
      '[elecxmail]',
    );
    folder.buf.addEventListener('click', (e) => {
      const line = e.target.closest('[data-i]');
      if (!line || state.busy || state.opening || windowRunning()) return;
      state.focus = 'folder';
      state.folderCur = Number(line.dataset.i);
      // 下書きを書いている間は、カーソルを動かすだけ (下書きバッファは閉じない)
      if (state.view === 'draft') return backToDraft();
      openFolder();
      // 印を聞いている間 (フォルダはまだ開いていない) も、カーソルとモード行を合わせる
      if (state.focus === 'folder') renderPanes();
    });
    summary.buf.addEventListener('click', (e) => {
      const ci = e.target.closest('[data-ci]');
      if (ci && state.draft?.list) return state.draft.comp.pick(Number(ci.dataset.ci));
      const line = e.target.closest('[data-i]');
      if (!line || state.busy || state.opening || windowRunning()) return;
      state.focus = 'summary';
      state.rowCur = Number(line.dataset.i);
      if (state.view === 'draft') return backToDraft();
      displayCurrent();
      // フォルダ欄から移ったときは、フォルダ欄のモード行を暗くする (サマリは displayCurrent が描く)
      if (ui.folder.mode.classList.contains('exm-active')) renderFolders();
    });
    // メッセージ欄のモード行の位置表示 (Top / 42% / Bot) を、マウスでのスクロールにも合わせる
    message.buf.addEventListener('scroll', () => renderMessageMode(), { passive: true });
    // クリックしたら、続き待ちのキー (C-x- や m-) は捨てる
    root.addEventListener('mousedown', dropKeys);
    document.body.append(root, pill);
    return { root, pill, folder, summary, message, echo, frame, right };
  }

  // クリックで欄を移ったとき、両方の欄を描き直す (カーソルと、どちらのモード行が明るいか)
  function renderPanes() {
    renderFolders();
    renderSummary();
  }

  // 下書きを書いている間に別の欄をクリックしたとき: 欄を描き直して、入力は下書きに戻す
  function backToDraft() {
    renderPanes();
    state.draft?.ta?.focus({ preventScroll: true });
  }

  // ---------- 欄の幅と高さ ----------
  //  境目のドラッグと、Emacs の C-x } / C-x { / C-x ^ で変える。変えた値は設定に保存する

  let layoutTimer = 0;
  function setLayout(partial, report = false) {
    for (const [k, v] of Object.entries(partial)) settings[k] = exmClamp(k, v);
    applySettings();
    if (report) echo(t('layoutSize', String(settings.folderWidth), String(settings.summaryHeight)));
    // 保存はまとめて (ドラッグ中に何度も書き込まない)
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      if (alive()) chrome.storage.sync.set({ folderWidth: settings.folderWidth, summaryHeight: settings.summaryHeight }).catch(() => {});
    }, 400);
  }

  // メッセージ欄の 1 行の高さ (px)
  const lineHeight = () => parseFloat(getComputedStyle(ui.message.buf).lineHeight) || 20;

  // 半角 1 文字の幅 (px)
  function charWidth() {
    const probe = h('span', { class: 'exm-probe', style: 'position:absolute;visibility:hidden;white-space:pre' }, '0'.repeat(20));
    ui.root.append(probe);
    const w = probe.getBoundingClientRect().width / 20;
    probe.remove();
    return w || 8;
  }

  function dragSplit(handle, dir) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('exm-active-split');
      html.classList.add('exm-dragging', `exm-drag-${dir}`);
      const cw = charWidth();
      const move = (ev) => {
        if (dir === 'v') setLayout({ folderWidth: (ev.clientX - ui.frame.getBoundingClientRect().left) / cw }, true);
        else {
          const r = ui.right.getBoundingClientRect();
          setLayout({ summaryHeight: ((ev.clientY - r.top) / r.height) * 100 }, true);
        }
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        handle.classList.remove('exm-active-split');
        html.classList.remove('exm-dragging', `exm-drag-${dir}`);
        focusHome();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    // ダブルクリックで既定の大きさに戻す
    handle.addEventListener('dblclick', () =>
      setLayout(dir === 'v' ? { folderWidth: EXM_DEFAULTS.folderWidth } : { summaryHeight: EXM_DEFAULTS.summaryHeight }, true),
    );
  }

  // 大きさを変えた直後は、C-x なしで { } ^ を続けて押せる (Emacs の repeat-mode と同じ)。続けて押したら真。
  //  holder: その状態を持つもの (ふだんは state、下書きでは下書き。下書きのキーより先に state の分は消されるため)
  function repeatResize(e, where, holder = state) {
    if (!holder.resizeRepeat || exmKeys.isModifier(e)) return false;
    holder.resizeRepeat = false;
    if (!['{', '}', '^'].includes(e.key) || e.ctrlKey) return false;
    holder.resizeRepeat = true;
    resizePane(e.key, where);
    return true;
  }

  // Emacs の enlarge-window と同じ考え方で、いまいる欄を大きく / 小さくする。
  //  where: folder | summary | message (下書きを書いている間は message)
  function resizePane(key, where) {
    const W = 2; // 横は 2 文字ずつ
    const H = 3; // 縦は 3% ずつ
    if (key === '}' || key === '{') {
      showFolders(true);
      const grow = key === '}' ? 1 : -1;
      setLayout({ folderWidth: settings.folderWidth + (where === 'folder' ? grow : -grow) * W }, true);
    } else if (key === '^') {
      if (where === 'folder') return echo(t('cannotResize'), 'exm-warn');
      setLayout({ summaryHeight: settings.summaryHeight + (where === 'summary' ? H : -H) }, true);
    }
  }

  function applySettings() {
    if (!ui) return;
    ui.root.dataset.theme = exmIsDark(settings.theme) ? 'dark' : 'light';
    ui.pill.dataset.theme = ui.root.dataset.theme;
    if (helpWin && !helpWin.closed) helpWin.document.documentElement.dataset.theme = ui.root.dataset.theme;
    // 「Gmail を開いたら表示する」をオフにしたら、戻るためのボタンも出さない (` かツールバーのボタンで出せる)
    ui.pill.hidden = !settings.enabled;
    ui.root.style.setProperty('--exm-size', `${exmClamp('fontSize', settings.fontSize)}px`);
    ui.root.style.setProperty('--exm-folder-width', `${exmClamp('folderWidth', settings.folderWidth)}ch`);
    ui.root.style.setProperty('--exm-summary', `${exmClamp('summaryHeight', settings.summaryHeight)}%`);
  }

  // 2 つ以上のキーで 1 つの操作になるもの (m d、C-u a、C-x } など) の途中の状態を消す
  // 続きを待っているキー (C-x や m のあと)、C-u の引数、続けて { } ^ を押せる状態を捨てる。holder は state か下書き (state.draft)。
  // 続きを待っていたら true
  function resetKeys(holder) {
    holder.resizeRepeat = false;
    return exmKeys.reset(holder);
  }
  // 画面と下書きの両方の、続き待ちのキーを捨てる
  function dropKeys() {
    if ([state, state.draft].filter(Boolean).map(resetKeys).some(Boolean)) clearEcho();
  }

  // C-O: 端末風の画面を閉じて、Gmail の設定を開く (書きかけの下書きを書き写せず、閉じなかったときは開かない)。
  // 設定から出たら (「キャンセル」や保存の後など)、また端末風の画面を出す
  const inSettings = () => location.hash.startsWith('#settings');
  async function gmailSettings() {
    const back = location.hash;
    await setOn(false);
    if (state.on) return;
    if (!back.startsWith('#settings')) state.beforeSettings = back;
    state.backFromSettings = true;
    location.hash = '#settings/general';
  }
  // 設定から一覧などへ移ったら、端末風の画面に戻る (設定のタブを移っている間は戻らない)
  function leftSettings() {
    if (state.on || !state.backFromSettings || inSettings()) return;
    state.backFromSettings = false;
    state.beforeSettings = ''; // 次に Gmail の側で設定を開いたときに、この一覧へ戻らないように
    setOn(true);
  }

  async function setOn(on) {
    if (!ui) {
      ui = buildUi();
      minibuffer = exmMinibuffer({ el: ui.echo, t, echo, mini: () => state.mini, setMini, focus: focusHome, ready: alive, draft: paneDraft });
    }
    if (state.switching) return; // 下書きを書き写して閉じる途中 (ツールバーのボタンを続けて押したときなど)
    // 続き待ちを捨てたら、エコー欄の C-c- なども消す
    dropKeys();
    applySettings();
    // 書きかけの下書きは、Gmail の画面に戻る前に作成ウィンドウへ書き写す
    // 書き写せなかったときは Gmail の画面に戻らない (書きかけのまま Gmail から送ってしまわないように)
    if (!on && state.on && state.draft?.link) {
      state.switching = true;
      try {
        if (!(await leaveWindowDraft(state.draft))) return;
      } finally {
        state.switching = false;
      }
    } else if (!on && state.on && state.draft && unsaved(state.draft)) {
      // 書き写せないと伝えた後は、もう一度押せば Gmail の画面に戻る (Gmail の画面で確かめられるように)
      const leave = state.draft.leaveAnyway;
      state.switching = true;
      try {
        const result = await pushDraft();
        if (result === 'busy' || (result !== 'gone' && LEAVE_ANYWAY.includes(result) && !leave)) return pushed(result);
      } finally {
        state.switching = false;
      }
    }
    switchScreen(on);
  }

  // 端末風の画面と Gmail の画面を切り替える
  function switchScreen(on) {
    state.on = on;
    html.classList.toggle('exm-on', on);
    // 表示している間だけ、Gmail の画面の変化を見る
    if (on) observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributeFilter: ['download_url'] });
    else observer.disconnect();
    if (on) {
      // Gmail の設定を開いたままなら、設定を開く前の一覧に戻る (設定の画面には、端末風の画面で見るものがない)
      state.backFromSettings = false;
      if (inSettings()) location.hash = state.beforeSettings || '#inbox';
      state.beforeSettings = '';
      if (state.draft?.editor.isConnected) forgetGone(state.draft); // Gmail の画面で付け直したファイルがあるかもしれない
      refresh(true);
      const d = state.draft;
      if (d) {
        // Gmail の画面で書き足したかもしれないので読み直す。送信・破棄済みなら閉じる
        if (d.editor.isConnected) {
          // Gmail の画面で書き換えたときだけ読み直す (バッファの「名前 <アドレス>」などの書き方を残すため)
          const now = readCompose(d.root, d.editor);
          const reread = now !== d.synced && !d.dirty;
          if (reread) d.plain = exmDraft.plainTags(now);
          // Gmail の画面で外したファイルのタグ行を消し、足したファイルの行を入れる
          const text = syncTags(d, reread ? now : draftText(d), reread);
          if (text !== draftText(d)) {
            if (d.link) d.text = text;
            else d.ta.value = text;
          }
          if (reread) {
            d.synced = now;
            d.syncedBody = d.seenBody = editorText(d.editor);
          }
          if (state.view === 'draft') return showDraft();
        } else if (d.dirty) {
          // 書き写せなかった文は捨てずに残す
          if (state.view === 'draft') showDraft();
          else ui.root.focus({ preventScroll: true });
          return echo(t('composeGone'), 'exm-warn');
        } else closeDraft();
      }
      ui.root.focus({ preventScroll: true });
    }
  }

  // エコー欄。Emacs と同じく、次にキーを押すと消える
  function echo(text, kind = '') {
    if (!ui || state.mini) return;
    ui.echo.replaceChildren(text);
    ui.echo.className = `exm-echo ${kind}`;
  }

  // Gmail を操作している間 (印の実行、F、z)。html の exm-driving で、操作するメニューとダイアログを見えなくする (elecxmail.css)
  function setBusy(on) {
    state.busy = on;
    html.classList.toggle('exm-driving', on);
  }

  // エコー欄に text が残っていれば消す (終わらせた操作の「…しています」が残り続けないように)
  const unsay = (text) => ui.echo.textContent === text && echo('');

  function clearEcho() {
    state.pending = null;
    echo('');
  }

  // 時間のかかる操作の表示。done() が真になるか、時間切れで「完了」を付ける
  let pendingTimer = 0;
  function progress(text, done, ms = 8000) {
    echo(text);
    state.pending = { text, done, until: Date.now() + ms };
    // Gmail の画面が変わらないときも確かめられるように、終わるまで定期的に見る
    clearInterval(pendingTimer);
    pendingTimer = setInterval(() => {
      if (!state.pending) clearInterval(pendingTimer);
      else checkPending();
    }, 250);
  }

  const listIds = () => state.rows.map((r) => r.id).join('|');

  // フォルダや検索結果が表示し終わったか。一覧の中身が入れ替わったか、少し待っても変わらなければ (同じ中身・空のフォルダ) 終わりとみなす
  function listReady(hash) {
    const before = listIds();
    const at = Date.now();
    return () => state.listFolder === hash && !listWait && (listIds() !== before || Date.now() - at > 1500);
  }

  function checkPending() {
    const p = state.pending;
    if (!p) return;
    let ok = false;
    try {
      ok = p.done();
    } catch {
      ok = false;
    }
    if (ok || Date.now() > p.until) {
      state.pending = null;
      echo(p.text + t('done'));
    }
  }

  function lineEl(i, cur, cls, ...parts) {
    return h('div', { class: `exm-line ${cls}${cur ? ' exm-cur' : ''}`, 'data-i': String(i), role: 'option', 'aria-selected': String(cur) }, ...parts);
  }

  const span = (cls, text) => h('span', { class: cls }, text);

  // サマリに出しているフォルダの未読の数。Gmail が未読の数を出さないフォルダ (すべてのメールなど) や、
  // フォルダ欄にないフォルダ (検索など) もあるので、少なくとも見えている未読の行の数にする
  const listUnread = () => Math.max(state.folders.find((f) => f.hash === state.listFolder)?.unread ?? 0, state.rows.filter((r) => r.unread).length);

  const unreadOf = (f) => (f.hash === state.listFolder ? listUnread() : f.unread);

  function renderFolders() {
    const { buf, mode } = ui.folder;
    const lines = [];
    let group = '';
    state.folders.forEach((f, i) => {
      if (f.group !== group) {
        group = f.group;
        // Wanderlust のフォルダ欄と同じく「新着/未読/全数」。グループの全数は分からないので 0 (Wanderlust と同じ)
        const total = state.folders.filter((x) => x.group === group).reduce((n, x) => n + x.unread, 0);
        lines.push(h('div', { class: 'exm-line exm-group' }, `[-]${group === 'gmail' ? 'Gmail' : t('labels')}:0/${total}/0`));
      }
      const current = f.hash === state.listFolder;
      const unread = unreadOf(f);
      lines.push(
        lineEl(
          i,
          i === state.folderCur,
          `${unread ? 'exm-unread' : ''}${current ? ' exm-shown' : ''}`,
          '   ',
          span('exm-fname', f.name),
          // 全数は、開いているフォルダと、Gmail が全数を出すフォルダ (下書きなど) だけ分かる。ほかは最後に開いたときの数、
          // まだ開いていなければ * (Wanderlust で数が分からないときと同じ)
          span('exm-count', `:0/${unread}/${current ? state.total : f.all}`),
        ),
      );
    });
    buf.replaceChildren(...lines);
    modeline(mode, 'Folder', `${state.folders.length} ${t('folders')}`, state.focus === 'folder');
    scrollCur(buf);
  }

  function renderSummary() {
    if (state.holdList) return; // x の途中。終わったら execMarks が描く
    if (state.draft?.list) return renderCompletions(state.draft.list);
    const { buf } = ui.summary;
    if (!state.rows.length) {
      // 一覧をまだ読んでいなければ「待っています」、読んで空なら「メールはありません」
      buf.replaceChildren(h('div', { class: 'exm-line exm-dim' }, state.folders.length && state.rowsKey && !listWait ? t('noMessages') : t('waiting')));
    } else {
      buf.replaceChildren(
        ...state.rows.map((r, i) => {
          const mk = markOf(r);
          const arg = markArg(r);
          const parts = [
            // Wanderlust の既定の書式 "%n%T%P%M/%D(%W)%h:%m %t%[%17(%c %f%) %] %s" に合わせる。
            // %T は一時的な印 (d o *)、%P は持続する印 ($ が U より優先)、%c はスレッドの残りの数 (+2:)
            span('exm-num', String(state.first + i).padStart(5)),
            span('exm-tmark', mk || ' '),
            span('exm-mark', r.starred ? '$' : r.unread ? 'U' : ' '),
            span('exm-date', formatDate(r.date)),
            ' [',
            span('exm-from', fit(`${r.count > 1 ? `+${r.count - 1}: ` : ''}${r.from}`, 17)),
            '] ',
            r.attach ? span('exm-attach', '@') : '',
            span('exm-subj', r.subject || t('noSubject')),
          ];
          return lineEl(
            i,
            i === state.rowCur,
            `${r.unread ? 'exm-unread' : ''}${r.id && r.id === state.shownId && state.view === 'message' ? ' exm-shown' : ''}${mk ? ` exm-m-${mk === '*' ? 't' : mk}` : ''}`,
            ...(arg ? [h('span', { class: 'exm-main' }, ...parts), arg] : parts),
          );
        }),
      );
    }
    renderSummaryMode();
    scrollCur(buf);
  }

  function renderSummaryMode() {
    if (state.holdList) return;
    // Wanderlust のサマリのモード行 "%f {%t}(%n/%u/%a)" に合わせる。
    //  {T} はスレッドで表示 (Gmail のスレッド表示)、{S} は 1 通ずつ。新着 (%n) は Gmail にないので 0。
    //  全数 (%a) は Gmail の「1–50 / 1,234」の件数。分からないときは *
    const { page } = parseHash();
    const threaded = state.rows.some((r) => r.count > 1) ? 'T' : 'S';
    const where = state.rows.length ? `L${state.first + state.rowCur}` : 'L0';
    modeline(
      ui.summary.mode,
      'Summary',
      `elecxmail: ${folderName(state.listFolder || '#inbox')} {${threaded}}(0/${listUnread()}/${state.total})  ${where}${page > 1 ? `  p${page}` : ''}`,
      state.focus === 'summary',
    );
  }

  // HTML で表示するか (M で切り替え。最初は設定の既定)
  const htmlMode = () => (state.format || settings.messageFormat) !== 'text';

  // Gmail が表示した本文の要素を複製して、メッセージ欄に置く (innerHTML は使わない)。
  // Gmail の操作に使う属性やボタンは外し、リンクは新しいタブで開く
  function htmlBody(src, trimmed) {
    const clone = cleanHtml(src.cloneNode(true));
    // Gmail が隠した本文 (readThread の trimmed) は、Gmail の CSS (.h5 を隠す) が複製にもかからないようにする
    if (trimmed) for (const e of clone.querySelectorAll('.h5')) e.classList.remove('h5');
    // Gmail の本文の枠の class (.a3s など) は外す。Gmail の CSS (小さい文字、はみ出しを隠す) がかからないように
    clone.removeAttribute('class');
    // リンクは新しいタブで開く (http(s) / mailto / tel 以外のリンクは cleanHtml で外してある)
    for (const a of clone.querySelectorAll('a[href], area[href]')) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
    // 「メッセージ全体を表示」のリンクは、新しいタブを開かずにここで全体を読み込む
    for (const a of clone.querySelectorAll('.iX a')) {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        showFull();
      });
    }
    const box = h('div', { class: 'exm-html' }, clone);
    if (settings.htmlDark) box.dataset.invert = '';
    return box;
  }

  // 途中で切られたメールの全体を読み込む。Gmail の「メッセージ全体を表示」のページ (印刷用の画面) を取ってきて、
  // その本文を使う。XHR の document で読むので、innerHTML や DOMParser (Trusted Types で止められる) は使わない
  function loadFull(href, keep, signal) {
    return new Promise((resolve) => {
      const x = new XMLHttpRequest();
      signal.addEventListener('abort', () => x.abort());
      x.open('GET', href);
      x.responseType = 'document';
      x.timeout = 20000;
      x.onload = () => {
        const doc = x.status === 200 ? x.response : null;
        // 印刷用の画面は table.message の最後の行が本文 (前の行は差出人と宛先)
        const src = doc?.querySelector('table.message > tbody > tr:last-child > td');
        if (!src) return resolve(false);
        const el = cleanHtml(document.importNode(src, true));
        // 読み込んだ全体は、新しいものから 10 通だけ覚えておく (出しているスレッドのもの keep は、10 通を超えても残す)
        state.full.set(href, { el, text: htmlToText(el) });
        for (const k of [...state.full.keys()]) if (state.full.size > 10 && !keep.has(k)) state.full.delete(k);
        resolve(true);
      };
      x.onerror = x.ontimeout = x.onabort = () => resolve(false);
      x.send();
    });
  }

  // .: 途中で切られたメールの全体を表示する
  async function showFull() {
    const th = paneThread();
    const key = th && sourceKey(th);
    const clipped = (th?.messages || []).filter((m) => m.clip);
    const keep = new Set(clipped.map((m) => m.clip));
    const clips = clipped.filter((m) => !m.full).map((m) => m.clip);
    if (!clips.length) return echo(t('notClipped'));
    // 原文やキーの一覧を出したままだと、全体を読み込んでも見えない
    leaveRaw();
    if (state.view === 'help') leaveHelp();
    const said = t('loadingFull');
    echo(said);
    if (state.fullLoading.has(key)) return;
    const ctl = new AbortController();
    state.fullLoading.set(key, ctl);
    try {
      const ok = (await Promise.all(clips.map((c) => loadFull(c, keep, ctl.signal)))).every(Boolean);
      // ほかのメールへ移っていたら、知らせない (読み込んだものは覚えてあるので、戻れば全体で出る)
      const now = paneThread();
      if (ctl.signal.aborted || !alive()) return;
      if (!now || sourceKey(now) !== key) return void (state.fullLoading.has(now && sourceKey(now)) || unsay(said)); // 移った先でも読み込んでいる途中なら、残す
      // 読み込んでいる間に下書きやキーの一覧を出していたら、そのまま (メールは次に表示したときに全体で出る)
      state.threadKey = '';
      refresh();
      echo(ok ? t('loadingFull') + t('done') : t('loadFullFailed'), ok ? '' : 'exm-warn');
    } finally {
      if (state.fullLoading.get(key) === ctl) state.fullLoading.delete(key);
    }
  }

  function renderThread(th, keepScroll = false) {
    const { buf } = ui.message;
    const top = buf.scrollTop;
    const lines = [];
    state.htmlShown = false;
    const raw = state.source?.raw;
    if (raw) {
      buf.replaceChildren(h('div', { class: 'exm-raw' }, raw.text), ...(raw.cut ? [h('div', { class: 'exm-dim' }, t('rawCut'))] : []));
      buf.scrollTop = keepScroll ? top : 0;
      return;
    }
    let part = 0; // 添付の番号は、スレッド全体で通しにする (y と v で選ぶ)
    const header = (k, v) => v && lines.push(h('div', { class: 'exm-hdr' }, span('exm-hk', `${k}: `), span('exm-hv', v)));
    th.messages.forEach((m, i) => {
      if (i) lines.push(h('div', { class: 'exm-sep' }, '─'.repeat(60)));
      const all = state.source?.headers && m.body != null && fullHeaders.get(headersId(m));
      if (all) all.forEach(([k, v]) => header(k, v));
      else {
        header('From', m.from);
        header('To', m.to);
        header('Cc', m.cc);
        header('Bcc', m.bcc);
        header('Subject', th.subject);
        header('Date', headerDate(m.date));
      }
      if (!i && th.labels?.length) header('X-Gmail-Labels', th.labels.join(', '));
      if (m.files.length) header('X-Gmail-Attachments', String(m.files.length));
      if (m.body == null) {
        lines.push(h('div', { class: 'exm-dim' }, `  ${m.snippet}  ${t('collapsed')}`));
        return;
      }
      // Wanderlust と同じく、ヘッダーと本文の間は空行 1 行。
      // Gmail の HTML メールを文字にすると空行が続くので、本文の先頭と末尾の空行は除き、続く空行は 1 行にまとめる
      lines.push(h('div', { class: 'exm-blank' }, ' '));
      if (htmlMode() && m.el && isRich(m.el)) {
        lines.push(htmlBody(m.el, m.trimmed));
        state.htmlShown = true;
      } else {
        for (const line of tidyBody(m.body)) {
          lines.push(h('div', { class: /^\s*[>|＞]/.test(line) ? 'exm-quote' : 'exm-text' }, ...linkify(line || ' ')));
        }
      }
      if (m.clip && !m.full) lines.push(h('div', { class: 'exm-dim' }, t('clippedHint')));
      // 添付は、Wanderlust (SEMI) のパートのボタンと同じ形で、本文の後ろに並べる
      if (m.files.length) lines.push(h('div', { class: 'exm-blank' }, ' '));
      for (const f of m.files) {
        const text = `[${++part} ${f.name}${f.type && ` <${f.type}>`}${f.size && ` ${f.size}`}]`;
        lines.push(h('div', { class: 'exm-part', title: t('partHint') }, f.open ? h('a', { href: f.open, target: '_blank', rel: 'noopener noreferrer' }, text) : text));
      }
    });
    buf.replaceChildren(...lines);
    // 同じスレッドを描き直すとき (本文の読み込みが進んだときなど) は、読んでいる位置を変えない
    buf.scrollTop = keepScroll ? top : 0;
  }

  // ---------- 受信した添付 (y: 保存する、v: 開く) ----------

  // メッセージ欄に出しているメール。メールを出していないときと、次のメールを開いている途中 (前のメールが残っている) は null
  const readyThread = () => (alive() && state.view === 'message' && !state.loadingId && paneThread()) || null;
  const sourceKey = (th) => [state.shownId, listHash(), th.tid, th.messages[0]?.id].join('\n');
  // 新しいタブで開く (キーを押してすぐに呼ぶ。待つと、ブラウザがポップアップとして止める)
  const openTab = (href) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }).click();

  // 番号 arg (なければ、1 つだけならそれ、いくつもあれば聞く) の添付で act(ファイルの配列) を行う。all: 「a」ですべてを選べる。
  // 番号は、聞き始めたときのもの。聞いている間にほかのメールへ移ったら、何もしない
  function withPart(arg, act, { need, label, all = false }) {
    const th = readyThread();
    if (!th) return echo(t('threadNotOpen'), 'exm-warn');
    const files = th.messages.flatMap((m) => m.files);
    if (!files.length) return echo(t('noParts'), 'exm-warn');
    const pick = (v) => {
      const got = all && v === 'a' ? files : /^\d+$/.test(v) && files[v - 1] ? [files[v - 1]] : [];
      if (!got.length) return echo(t('noSuchPart', v), 'exm-warn');
      const bad = got.filter((f) => !f[need]);
      const why = bad.length ? t('noPartUrl', bad.map((f) => f.name).join(', ')) : '';
      if (bad.length === got.length) return echo(why, 'exm-warn');
      act(got.filter((f) => f[need]), why); // why: 残りのファイルができない理由
    };
    if (arg != null) return pick(String(arg));
    if (files.length === 1) return pick('1');
    const key = sourceKey(th);
    prompt(t(label, String(files.length)), {
      onDone(v) {
        const now = readyThread();
        if (!now || sourceKey(now) !== key) return echo(t('threadNotOpen'), 'exm-warn');
        if (v) pick(v.normalize('NFKC').toLowerCase());
      },
    });
  }

  // 保存は、保存の URL を隠した iframe で開く。Gmail のダウンロードのボタンも同じことをするが、1 つの iframe を使い回すので、
  // 続けて押すと、始まる前の保存が消える (実際の Gmail で確かめた)。そこで、ファイルごとに別の iframe を使う。
  // 保存が始まれば load は来ない。来たら、ファイルの代わりにページ (エラーやログインの画面) が返っている
  function download(f) {
    const frame = h('iframe', { src: f.save, style: 'display:none' });
    let timer = 0;
    const end = () => {
      clearTimeout(timer);
      frame.remove();
    };
    frame.addEventListener('load', () => {
      end();
      if (alive()) echo(t('saveFailed', f.name), 'exm-warn');
    });
    document.body.append(frame);
    timer = setTimeout(end, 600000); // Chrome が複数のダウンロードの許可を聞いている間は、消すと保存されない
  }
  // いくつもあるときは間を空ける。保存できたかは分からないので、始めたことだけを知らせる。途中で C-g を押したら、残りはやめる
  let saving = null; // いくつもの添付を続けて保存している途中なら、そのしるし (C-g で null にすると止まる)
  async function saveParts(files, why = '') {
    const many = files.length > 1;
    if (many && saving) return echo(t('stillSaving'), 'exm-warn');
    echo(t('savingParts', String(files.length), files.map((f) => f.name).join(', ')) + (why && `  ${why}`), why ? 'exm-warn' : '');
    const run = {};
    if (many) saving = run;
    try {
      for (const [i, f] of files.entries()) {
        if (i) await sleep(500);
        if (!alive() || (many && saving !== run)) return;
        download(f);
      }
    } finally {
      if (saving === run) saving = null;
    }
  }
  const savePart = (arg) => withPart(arg, saveParts, { need: 'save', label: 'promptSavePart', all: true });
  const viewPart = (arg) => withPart(arg, ([f]) => openTab(f.open), { need: 'open', label: 'promptViewPart' });

  // ---------- 全ヘッダ (H) と原文 (,) ----------
  //  Gmail の「原文を表示」のページを、キーを押したときだけ読む。設計は docs/received-mail-design.md

  const RAW_MAX = 1000000; // 原文を出す長さ
  const headersId = (m) => m.id || m.perm;
  const fullHeaders = new Map(); // メールの ID (headersId) → [[名前, 値], ...] (復号したもの)
  let sourceLoad = null; // 読み込んでいる途中なら、その AbortController (C-g で止める)。key は sourceKey、what は読んでいるもの (HEADERS か、原文の番号)
  const HEADERS = 'headers';

  // 原文を、headOnly ならヘッダの終わりまで、そうでなければ RAW_MAX まで読む。大きな添付があっても、残りは読まずに切る。
  // 返すのは { text, cut }。読めなければ null
  async function loadOriginal(url, ctl, headOnly) {
    const stop = new AbortController(); // この 1 通だけを切る
    const signal = AbortSignal.any([ctl.signal, stop.signal]);
    try {
      const res = await fetch(url, { signal });
      if (!res.ok || !res.body) return null;
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let page = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (value) page += value;
        const at = rawStart(page);
        const body = at < 0 ? '' : page.slice(at);
        const ended = done || body.includes('</pre>');
        const enough = page.length > RAW_MAX * 2 || body.length > RAW_MAX || (headOnly && /\n\r?\n/.test(body)); // 欄がないページも、読み続けない
        if (!ended && !enough) continue;
        const text = rawText(page);
        return text && { text: text.slice(0, RAW_MAX), cut: !ended || text.length > RAW_MAX };
      }
    } catch {
      return null;
    } finally {
      stop.abort();
    }
  }

  // 読み込んでいる途中なら、やめる (知らせずに終わる)
  function quitLoad() {
    if (!sourceLoad) return;
    sourceLoad.quit = true;
    sourceLoad.abort();
    sourceLoad = null;
  }
  // 原文を出すための読み込みだけをやめる (全ヘッダの読み込みは続ける)
  const quitRawLoad = () => sourceLoad && sourceLoad.what !== HEADERS && quitLoad();

  // 出しているメールの原文を読む間、二重に始めないようにし、済んだときに同じメールを出していれば show(結果) を呼ぶ。
  // what: 読むもの。同じメールでもほかのものを読んでいる途中なら、後から頼まれた方だけを読む
  async function withOriginal(th, what, load, show) {
    const key = sourceKey(th);
    if (sourceLoad?.key === key && sourceLoad.what === what) return echo(t('loadingOriginal'));
    quitLoad(); // 前に頼まれた分は、もう要らない
    const ctl = (sourceLoad = new AbortController());
    Object.assign(ctl, { key, what });
    const timer = setTimeout(() => ctl.abort(), 20000);
    echo(t('loadingOriginal'));
    let got = null;
    try {
      got = await load(ctl);
    } finally {
      clearTimeout(timer);
      if (sourceLoad === ctl) sourceLoad = null;
    }
    if (ctl.quit || !alive() || !state.on) return;
    const now = readyThread();
    if (!now || sourceKey(now) !== key) return unsay(t('loadingOriginal'));
    if (!got) return echo(t('originalFailed'), 'exm-warn');
    show(got, key);
    echo(t('loadingOriginal') + t('done'));
  }

  // 表示を変えて描き直す (読む位置は top)
  function showSource(source, top = 0) {
    state.source = source?.headers || source?.raw ? source : null;
    state.threadKey = '';
    refresh();
    ui.message.buf.scrollTop = top;
    renderMessageMode();
  }

  // H: 開いているメールの全ヘッダと、いつものヘッダを切り替える (Wanderlust と同じ)。ほかのメールへ移ると戻る
  async function toggleAllHeaders() {
    const th = readyThread();
    if (!th) return echo(t('threadNotOpen'), 'exm-warn');
    leaveRaw();
    if (state.source?.headers) {
      showSource(null);
      return echo(t('headersShort'));
    }
    const open = th.messages.filter((m) => m.body != null);
    if (!open.length) return echo(t('allFolded'), 'exm-warn');
    const todo = open.filter((m) => !fullHeaders.has(headersId(m)));
    const show = () => showSource({ key: sourceKey(th), headers: true, raw: null });
    if (!todo.length) {
      show();
      return echo(t('headersAll'));
    }
    if (todo.some((m) => !originalUrl(m.perm))) return echo(t('noOriginal'), 'exm-warn');
    await withOriginal(
      th,
      HEADERS,
      async (ctl) => {
        let ok = true;
        const queue = [...todo];
        const work = async () => {
          for (let m; ok && (m = queue.shift()); ) {
            const got = await loadOriginal(originalUrl(m.perm), ctl, true);
            const list = got ? parseHeaders(got.text) : [];
            if (list.length) fullHeaders.set(headersId(m), list.map(([k, v]) => [k, decodeWords(v)]));
            else ok = false;
          }
        };
        await Promise.all([work(), work(), work()]);
        // 覚えるのは 100 通まで (出しているスレッドのものは残す)
        const keep = new Set(open.map(headersId));
        for (const id of [...fullHeaders.keys()]) if (fullHeaders.size > 100 && !keep.has(id)) fullHeaders.delete(id);
        return ok;
      },
      show,
    );
  }

  // ,: 開いているメールのうち最後のもの (C-u 2 , なら上から 2 通目) の原文を出す。もう一度押すか q で、読んでいた位置に戻る。
  // 原文を出していても、別のメールの番号なら、そのメールの原文に替える
  async function toggleRaw(arg) {
    if (arg == null && closeRaw()) return;
    const th = readyThread();
    if (!th) return echo(t('threadNotOpen'), 'exm-warn');
    const m = arg == null ? th.messages.findLast((x) => x.body != null) || th.messages.at(-1) : th.messages[arg - 1];
    if (!m) return echo(t('noSuchMail', String(arg ?? '')), 'exm-warn');
    const no = th.messages.indexOf(m) + 1;
    if (state.source?.raw?.n === no && closeRaw()) return;
    const url = originalUrl(m.perm);
    if (!url) return echo(t('noOriginal'), 'exm-warn');
    await withOriginal(
      th,
      no,
      (ctl) => loadOriginal(url, ctl, false),
      (got, key) => showSource({ key, headers: !!state.source?.headers, raw: { n: no, no: th.messages.length > 1 ? ` ${no}/${th.messages.length}` : '', ...got, top: state.source?.raw?.top ?? ui.message.buf.scrollTop } }),
    );
  }

  // 原文を出していれば、メールに戻して真を返す
  function closeRaw() {
    const src = state.source;
    if (state.view !== 'message' || !src?.raw) return false;
    quitRawLoad(); // 別のメールの原文を読んでいる途中 (C-u 1 ,) なら、後から出さない
    showSource({ ...src, raw: null }, src.raw.top);
    return true;
  }

  // メールの表示を変える操作 (H M . E) の前に、原文を閉じる。まだ読み込んでいる途中なら、後から出さない
  function leaveRaw() {
    quitRawLoad();
    const src = state.source;
    if (!closeRaw() && src?.raw) state.source = src.headers ? { ...src, raw: null } : null; // キーの一覧を重ねている間は、描き直さずに捨てる
  }

  // C-g: 原文やメール全体の読み込みと、添付の残りの保存を止める
  function quitCommand() {
    saving = null;
    quitLoad();
    for (const ctl of state.fullLoading.values()) ctl.abort();
    state.fullLoading.clear();
    echo(t('quit'));
  }

  // M: HTML と文字の表示を切り替える (Wanderlust の M と同じく、表示のしかたを変えて出し直す)
  function toggleFormat() {
    leaveRaw(); // 原文を出したままだと、切り替えても見えない
    state.format = htmlMode() ? 'text' : 'html';
    if (state.view === 'message' && state.thread) {
      state.threadKey = '';
      state.thread = null; // 高さが変わるので、読む位置は先頭に戻す
      refresh(true);
    }
    echo(t(htmlMode() ? 'formatHtml' : 'formatText'));
  }

  function renderHelp() {
    ui.message.buf.replaceChildren(
      h('div', { class: 'exm-hdr' }, span('exm-hk', t('appName')), span('exm-hv', `  ${t('helpTitle')}`)),
      h('div', { class: 'exm-blank' }, ' '),
      // 一覧は help-keys.js (C-? の別ウィンドウと同じもの)。見出しの行はキーなし
      ...exmHelpRows(exmUsesDraftWindow(settings)).map(([k, keys]) =>
        keys == null
          ? h('div', { class: 'exm-hdr exm-help-sec' }, span('exm-hk', t(k)))
          : h('div', { class: 'exm-text' }, h('span', { class: 'exm-key exm-help-key' }, ...exmKeyChips(document, keys)), t(k)),
      ),
      h('div', { class: 'exm-blank' }, ' '),
      h('div', { class: 'exm-dim' }, t('helpNote')),
    );
    ui.message.buf.scrollTop = 0;
    state.view = 'help';
    state.threadKey = '';
    state.thread = null; // メールに戻ったら先頭から出す (一覧のスクロールの位置を引き継がない)
    modeline(ui.message.mode, 'Help', '*help*', false);
    renderSummary(); // 表示中の行の色を消す (メッセージ欄はキーの一覧)
  }

  // ---------- キーの一覧の別ウィンドウ (C-?) ----------
  //  Document Picture-in-Picture のウィンドウ (ほかのウィンドウより手前に出続ける) に一覧を出し、見ながら操作できるようにする。
  //  開けないとき (古い Chrome など) は、拡張機能のページを別ウィンドウで開く (background.js)。もう一度押すと閉じる
  let helpWin = null;
  const renderHelpWindow = () => helpWin && !helpWin.closed && exmHelpDoc(helpWin.document, t, exmUsesDraftWindow(settings), helpToGmail);
  // 絞り込みの欄から抜けたら、Gmail のタブに戻る (書きかけの下書きがあれば、その続きを書ける)
  function helpToGmail() {
    window.focus();
    focusHome();
  }
  async function helpWindow() {
    if (helpWin && !helpWin.closed) {
      helpWin.close();
      helpWin = null;
      return echo(t('helpWindowClosed'));
    }
    try {
      const w = await window.documentPictureInPicture.requestWindow({ width: 480, height: 680 });
      helpWin = w;
      renderHelpWindow().focus(); // 開いたらすぐ絞り込みの文字を打てるように (欄から抜けるキーは exmHelpDoc)
      applySettings();
      w.addEventListener('pagehide', () => helpWin === w && (helpWin = null));
      // 別ウィンドウにフォーカスがあるときに押したキーも、端末風の画面の操作にする (下書きを書いている間は除く)
      w.addEventListener('keydown', (e) => helpWindowKeydown(e), true);
      echo(t('helpWindowOpened'));
    } catch {
      // Picture-in-Picture のウィンドウを開けない
      if (alive()) chrome.runtime.sendMessage({ type: 'exm-help-window' }).catch(() => {});
    }
  }
  // 別ウィンドウにフォーカスがあるときのキー。Gmail のタブにフォーカスを戻してから、端末風の画面の操作にする
  // (ミニバッファの入力欄などに文字を打てるように)。
  // 下書きを書いている間は C-? だけ (文字は下書きに入らないので、ほかのキーは別ウィンドウのスクロールなどに使う)。
  // 絞り込みの欄に打っている間も C-? だけ (ほかのキーは欄に入れる)
  function helpWindowKeydown(e) {
    if (exmKeys.isModifier(e)) return;
    // C-? はどこで押しても閉じる (絞り込みの欄の中では onKeydown が入力中として何もしないので、ここで閉じる)
    if (exmHelpWindowKey(e)) {
      e.preventDefault();
      window.focus();
      return helpWindow();
    }
    const filtering = isElement(e.target) && e.target.matches('input');
    if (filtering || state.view === 'draft') return;
    window.focus();
    onKeydown(e);
  }

  function renderMessageMode() {
    if (state.view === 'draft') return renderDraftMode();
    if (state.view === 'help') return;
    const buf = ui.message.buf;
    const max = buf.scrollHeight - buf.clientHeight;
    const pos = max <= 0 ? 'All' : buf.scrollTop <= 0 ? 'Top' : buf.scrollTop >= max - 2 ? 'Bot' : `${Math.round((buf.scrollTop / max) * 100)}%`;
    const th = state.thread;
    // 専用ウィンドウの下書きは、メッセージ欄には出ないので、ここで知らせる
    const link = state.draft?.link;
    const note = link ? `  [${t(link.connected ? 'draftWindowMode' : 'draftWindowKept')}]` : '';
    modeline(ui.message.mode, state.source?.raw ? `Message Raw${state.source.raw.no}` : state.htmlShown ? 'Message HTML' : 'Message', (th ? `${th.subject}  ${pos}` : '') + note, false);
  }

  function modeline(el, mode, text, active, flag = '%%') {
    el.classList.toggle('exm-active', active);
    el.replaceChildren(`-:${flag}-  ${text}`, span('exm-modename', `  (${mode})`));
  }

  function scrollCur(buf) {
    buf.querySelector('.exm-cur')?.scrollIntoView({ block: 'nearest' });
  }

  // Gmail の画面が変わったら読み直す。変わっていない部分は描き直さない
  function refresh(force = false) {
    if (!ui || !state.on) return;
    const folders = readFolders();
    const rowEls = visibleRowEls();
    const hash = parseHash();
    const { folder } = hash;
    const threadOpen = !!firstShown('h2.hP');
    // 分割表示でない Gmail で、スレッドを開いている (開く途中、一覧に戻る途中も) ので一覧が見えないか。前の一覧をそのまま使う
    // 別の一覧へ移るところなら、スレッドがまだ残っていても、前の一覧は使わない
    const leaving = !hash.thread && (folder !== state.listFolder || hash.page !== state.listPage || listWait?.pos === listPos(hash));
    const hidden = !rowEls.length && !leaving && (threadOpen || ((state.returning || !!hash.thread) && folder === state.listFolder));
    // Gmail がまだ前の一覧を出しているか。同じ一覧に戻る途中なら、出している行と件数は正しいのでそのまま使う
    if (hidden) endListWait();
    // メールの URL を直接開いたときは、一覧を一度も読んでいない。戻る先やモード行が受信トレイにならないように、フォルダだけ覚える
    if (hidden && !state.listFolder) state.listFolder = folder;
    const loading = !hidden && listLoading(hash, rowEls);
    const keep = loading && folder === state.listFolder && (!!hash.thread || hash.page === state.listPage);
    // スレッドを開いて一覧が見えていないときは、件数の表示もスレッドのもの (何番目 / 全数) になるので、前の数のままにする
    if (keep) {
      // そのまま
    } else if (loading) {
      state.total = folders.find((f) => f.hash === folder)?.all || '*';
      state.lastPage = false;
      state.first = 1;
    } else if (rowEls.length) {
      const { start, end, all } = pagerNums();
      state.total = String(all || '*');
      state.lastPage = !!end && !!all && end >= all;
      state.first = start && start <= end ? start : 1;
    } else if (!hidden) {
      // 空の一覧では、Gmail は件数を出さない。2 ページ目より後なら、前のページの数は分からない。スレッドを開くところなら、一覧が空かも分からない
      state.total = hash.page > 1 || hash.thread ? '*' : '0';
      state.lastPage = true;
      state.first = 1;
    }
    if (!loading && !hidden && folders.some((f) => f.hash === folder)) {
      if (state.total !== '*') seenTotals.set(folder, state.total);
      else if (rowEls.length) seenTotals.delete(folder); // Gmail が「多数」としか出さない
    }
    const fkey = folders.map((f) => `${f.hash}:${f.unread}/${f.all}`).join('|') + folder + state.total;
    const foldersChanged = force || fkey !== state.folderKey;
    let rowsChanged = force;
    if (foldersChanged) {
      state.folders = folders;
      state.folderKey = fkey;
      if (state.focus !== 'folder') {
        const idx = folders.findIndex((f) => f.hash === folder);
        if (idx >= 0) state.folderCur = idx;
      }
    }

    if (hidden) {
      // 開いたメールは既読になるが、見えない一覧からは分からない (一覧が見えたら、必ず読み直す)
      const r = state.rows.find((x) => x.unread && threadIs(x));
      if (r) {
        r.unread = false;
        state.rowsKey = '';
        rowsChanged = true;
      }
    } else if (!keep) {
      const rows = loading ? [] : rowEls.map(readRow);
      const key = (loading ? '...' : '') + folder + `${hash.page}/${state.first}/${state.total}` + rows.map((r) => r.id + (r.unread ? 'U' : '') + (r.starred ? '$' : '') + (r.snooze && `z${r.snooze}/`) + r.subject).join('|');
      if (force || key !== state.rowsKey) {
        rowsChanged = true;
        const cursor = state.rows[state.rowCur];
        const known = new Set(state.rows.map((r) => r.id));
        if (folder !== state.listFolder) state.rowCur = 0;
        state.rows = rows;
        state.rowsKey = key;
        const sameList = folder === state.listFolder;
        state.listFolder = folder;
        // スレッドを開いた # にはページが入らないので、そのときは前のページのままにする
        if (!hash.thread || !sameList) state.listPage = hash.page;
        remapMarks(rows);
        // 同じ行を探す。スレッドに新しいメールが届くと行の ID が変わるので、見つからなければ同じスレッドの行
        let cur = rows.findIndex((r) => r.id === cursor?.id);
        if (cur < 0 && cursor) cur = rows.indexOf(movedRow(rows, cursor.tid, known));
        if (cur >= 0) state.rowCur = cur;
        state.rowCur = Math.min(state.rowCur, Math.max(0, rows.length - 1));
      }
    }

    if (state.loadingId && threadIs(state.rows.find((r) => r.id === state.loadingId))) state.loadingId = '';
    if (state.view === 'message') planDetails();
    const th = state.view === 'message' ? paneThread() : null;
    if (state.view === 'message' && state.source && (!th || state.source.key !== sourceKey(th))) state.source = null; // ほかのメールへ移った
    const src = state.source;
    const tkey = th ? (src ? `${src.headers}/${src.raw?.n}|` : '') + th.subject + th.messages.map((m) => m.id + m.from + `${m.to}/${m.cc}/${m.bcc}` + m.date + (m.body == null ? 'c' : m.body.length) + m.files.map((f) => `/${f.name}${f.type}${f.size}${f.open}${f.save}`).join('')).join('|') + `#${th.labels.join(',')}` : '';
    // メッセージ欄は、中身が変わったときだけ描き直す (描き直す側の操作は threadKey を空にする)。
    // 描き直すと HTML の複製や選んでいる文字が消えるので、欄の切り替えなどでは描き直さない
    if (state.view === 'message' && tkey !== state.threadKey) {
      const prev = state.thread;
      const same = !!th && !!prev && th.tid === prev.tid && th.subject === prev.subject && th.messages.length === prev.messages.length && th.messages[0]?.id === prev.messages[0]?.id;
      state.threadKey = tkey;
      state.thread = th;
      if (th) renderThread(th, same);
      else ui.message.buf.replaceChildren(h('div', { class: 'exm-dim' }, t('noThread')));
    }

    // 変わったときだけ描き直す (描き直すと、選んでいる文字やマウスでのスクロールの位置が消える)
    const unread = listUnread();
    if (foldersChanged || unread !== state.unread) renderFolders();
    // 一覧が空のままフォルダ欄が読み込まれたら、「読み込みを待っています」を「メールはありません」に描き直す
    if (rowsChanged || (foldersChanged && !state.rows.length)) renderSummary();
    else if ((foldersChanged || unread !== state.unread) && !state.draft?.list) renderSummaryMode(); // 行が同じでも、件数は変わる
    state.unread = unread;
    renderMessageMode();
    tellFiles();
    mirrorToast();
    checkPending();
  }

  // Gmail の通知 (「スレッドをゴミ箱に移動しました」など) をエコー欄に写す
  // 通知が消えたら、写した文も消す (「読み込んでいます...」が残り続けないように)
  let lastToast = '';
  let mirrored = '';
  function mirrorToast() {
    const el = firstShown('.bAq');
    const text = el ? el.textContent.trim() : '';
    if (state.pending) return; // 「…しています」の表示中は写さない (終わってから写す)
    if (text && text !== lastToast) {
      // 「デスクトップ通知を有効にしてください」には、有効にする手順を添える (Gmail の通知だけでは、どこで有効にするか分からない)
      const notify = /デスクトップ通知|desktop notification/i.test(text) ? `  ${t('desktopNotifyHint')}` : '';
      mirrored = text + (document.getElementById('link_undo') ? `  ${t('undoHint')}` : '') + notify;
      echo(mirrored);
    } else if (!text && mirrored && ui.echo.textContent === mirrored) {
      echo('');
      mirrored = '';
    }
    lastToast = text;
  }

  // ---------- 操作 ----------

  function moveCursor(delta) {
    if (state.focus === 'folder') {
      state.folderCur = Math.max(0, Math.min(state.folderCur + delta, state.folders.length - 1));
      renderFolders();
    } else {
      state.rowCur = Math.max(0, Math.min(state.rowCur + delta, state.rows.length - 1));
      renderSummary();
    }
  }

  // サマリに出している一覧 (フォルダとページ) の #
  const listHash = () => state.listFolder + (state.listPage > 1 ? `/p${state.listPage}` : '');

  function openFolder(f = state.folders[state.folderCur]) {
    if (!f) return;
    if (f.hash === state.listFolder && (state.listPage || 1) === 1) return openFolderNow(f);
    leaveFolder(() => openFolderNow(f));
  }

  function openFolderNow(f) {
    state.focus = 'summary';
    state.rowCur = 0;
    state.shownId = '';
    location.hash = f.hash;
    progress(t('opening', f.name), listReady(f.hash));
    refresh(true);
  }

  // カーソルのスレッドをメッセージ欄に出す (Gmail でそのスレッドを開く)
  function displayCurrent() {
    const r = state.rows[state.rowCur];
    if (!r) return;
    if (state.view === 'help') ui.message.buf.replaceChildren(); // メールが開くまで、キーの一覧を残さない
    state.view = 'message';
    state.shownId = r.id;
    state.loadingId = r.id;
    const el = findRowEl(r.id);
    if (el && shown(el)) press(el.querySelector('td.xY') || el);
    else location.hash = `${listHash()}/${r.mid || r.tid}`;
    // すでに開いているスレッドなら Gmail の画面は変わらないので、ここで描き直す (ヘルプから戻ったときなど)
    state.threadKey = '';
    refresh();
    renderSummary();
  }

  function nextMessage(delta, unreadOnly) {
    for (let i = state.rowCur + delta; i >= 0 && i < state.rows.length; i += delta) {
      // d の印を付けた行は飛ばす (Wanderlust の wl-summary-skip-mark-list と同じ)
      if (markOf(state.rows[i]) === 'd') continue;
      if (!unreadOnly || state.rows[i].unread) {
        state.rowCur = i;
        displayCurrent();
        return true;
      }
    }
    echo(t(unreadOnly ? 'noMoreUnread' : 'noMore'));
    return false;
  }

  function scrollMessage(dir) {
    const buf = ui.message.buf;
    const max = buf.scrollHeight - buf.clientHeight;
    if (dir > 0 && buf.scrollTop >= max - 2) return false;
    if (dir < 0 && buf.scrollTop <= 0) return false;
    buf.scrollBy({ top: dir * buf.clientHeight * 0.9 });
    return true;
  }

  // カーソルの行のメールを、メッセージ欄に出していて、Gmail でも開いているか
  const isShown = () => {
    const r = state.rows[state.rowCur];
    return state.view === 'message' && !!state.shownId && state.shownId === r?.id && threadIs(r);
  };

  // カーソルの行のメールを、メッセージ欄で読めるか (! で Gmail が閉じた後も、出してあれば読める)
  const isHeld = () => !readThread() && state.rows[state.rowCur]?.id === state.shownId && !!heldThread();
  const isReadable = () => isShown() || (state.view === 'message' && isHeld());

  // カーソルの行のメールを出す。キーの一覧から、! の後も出しておいたメールに戻るときは、開き直さない (既読になるため)
  function showCurrent() {
    if (state.view !== 'help' || !isHeld()) return displayCurrent();
    leaveHelp();
  }

  // キーの一覧から、Gmail を操作せずに、出していたメールへ戻る
  function leaveHelp() {
    state.view = 'message';
    state.threadKey = '';
    refresh();
    renderSummary();
  }

  // - / M-Enter: Enter の逆に、メールを 1 行戻す (まだ出していなければ出す。Wanderlust と同じ)
  function lineBack(n = 1) {
    if (state.focus === 'folder' || state.view === 'help' || isReadable()) ui.message.buf.scrollBy({ top: -lineHeight() * n });
    else showCurrent();
  }

  // フォルダ欄の N / P: 未読のあるフォルダへ
  function nextUnreadFolder(delta) {
    for (let i = state.folderCur + delta; state.folders[i]; i += delta) {
      if (unreadOf(state.folders[i])) return moveCursor(i - state.folderCur);
    }
    echo(t('noMoreUnreadFolder'));
  }

  // フォルダ欄の f: 最初の未読のあるフォルダへ
  function firstUnreadFolder() {
    const i = state.folders.findIndex(unreadOf);
    if (i < 0) echo(t('noUnreadFolder'));
    else moveCursor(i - state.folderCur);
  }

  // l: フォルダ欄を隠す / 出す。隠している間も、フォルダ欄へ移る (q、Tab) か幅を変えると出る。設定には残さない
  function showFolders(on) {
    state.noFolders = !on;
    ui.root.classList.toggle('exm-nofolders', !on);
  }
  function toggleFolders() {
    const on = !!state.noFolders;
    if (!on) state.focus = 'summary';
    showFolders(on);
    refresh(true);
  }

  // Space: まだ出していなければ出す。出していればスクロールし、最後まで読んだら次のメールへ
  function space() {
    if (state.view === 'help' && scrollMessage(1)) return;
    if (!isReadable()) return showCurrent();
    if (!scrollMessage(1)) nextMessage(1, false);
  }

  // ---------- 印 (Wanderlust の一時的な印) ----------
  //  d: 廃棄 (Gmail のゴミ箱へ)、o: refile (行き先は %all = アーカイブ、%trash、ラベル)、O: copy (ラベルを付ける)、*: target。
  //  x でまとめて実行し、u で外す。印を付けるとカーソルは次の行へ進み、メールを出していれば次のメールを出す (Wanderlust と同じ)。
  //  d と o と O と z (スヌーズ) の付いた行には、外すまでほかの印を付けられない

  const RESERVED = ['d', 'o', 'O', 'z'];

  // o の行き先 (dest): '#all'、'#trash'、'#inbox' (受信トレイに戻す)、ラベルは 'label:名前' (名前はそのまま持ち、Gmail のメニューの項目の title と比べる)
  const isLabelDest = (dest) => !!dest?.startsWith('label:');
  const destLabel = (dest) => dest.slice(6);
  const destName = (dest) => (isLabelDest(dest) ? `%${destLabel(dest)}` : folderName(dest));
  // 今見ているラベルの名前 (ラベルの一覧でなければ '')
  const viewLabel = () => (state.listFolder.startsWith('#label/') ? folderName(state.listFolder).slice(1) : '');
  // 行き先にできない Gmail のフォルダ (迷惑メールへの移動は迷惑メールの報告になる。カテゴリへの移動はまだ作っていない。受信トレイは parseDest で別に扱う)。
  // # の ID のほか、「移動」や「ラベルを付ける」のメニューに出る日本語と英語の名前も断る (o 迷惑メール で迷惑メールの報告にならないように)
  // カテゴリ (o で断るときに理由を出す。Gmail ではカテゴリへの移動がアーカイブにもなる)
  const CATEGORY_NAMES = ['social', 'updates', 'forums', 'promotions', 'primary', 'ソーシャル', '新着', 'フォーラム', 'プロモーション', 'メイン'];
  const NOT_DEST = [
    ...['inbox', 'starred', 'snoozed', 'sent', 'drafts', 'spam', 'imp', 'important', 'scheduled', 'chats', 'trash', 'bin', 'all mail'],
    ...['受信トレイ', 'スター付き', 'スヌーズ中', '送信済み', '下書き', '迷惑メール', '重要', '予定送信', 'チャット', 'ゴミ箱', 'すべてのメール'],
    ...CATEGORY_NAMES,
  ];
  const systemName = (name) => NOT_DEST.includes(name.toLowerCase());
  const categoryName = (name) => CATEGORY_NAMES.includes(name.toLowerCase()) || name.toLowerCase().startsWith('category/');
  // ラベル name があると分かっているか (フォルダ欄にあるか、Gmail のメニューで見た。大文字・小文字は区別しない)
  const knownLabel = (name) =>
    state.knownLabels.has(name.toLowerCase()) || state.folders.some((f) => f.group === 'labels' && f.name.toLowerCase() === `%${name}`.toLowerCase());
  // 新しく作ってよい名前か (カンマを含む名前は F で扱えないので作らない。Gmail のフォルダの名前とカテゴリも作らない)
  const creatable = (name) =>
    !!name &&
    !name.includes(',') &&
    !systemName(name) &&
    !categoryName(name) &&
    !['all', 'trash'].includes(name.toLowerCase()) &&
    !state.folders.some((f) => f.group === 'gmail' && f.name.toLowerCase() === `%${name}`.toLowerCase());
  // メニューになかったラベルは、知っているものから外す (Gmail で消されたラベルを、次の o / O では作るか聞く)
  const missing = (name, key) => {
    state.knownLabels.delete(name.toLowerCase());
    return t(key, `%${name}`);
  };
  const learnLabels = (names) => {
    for (const n of names) if (n) state.knownLabels.add(n.toLowerCase());
  };
  const inTrash = () => state.listFolder === '#trash';
  // 削除が「完全に削除」や「下書きを破棄」になることがある一覧。行の削除ボタンの文言は、ゴミ箱や迷惑メールの一覧でも「削除」のことがあり
  // (実際の Gmail で確かめた)、押す前の文言の確かめでは止まらないので、一覧で見分ける。
  // 検索は # を文字に戻して (?from:bob in:trash の形) 見る。in: の前が英数字なら別の語 (login: など)、- なら除く条件 (-in:trash) なので当たらない。
  // 「検索オプション」から開いた検索 (#advanced-search) は、ゴミ箱を含むか見分け方を確かめていないので、含むとみなす
  const DELETED = /^\?(?:.*[^\w-])?(?:in|is|label):(?:[({][^)}]*?(?<!\w))?"?(?:trash|bin|spam|drafts?|anywhere|ゴミ箱|迷惑メール|下書き)(?!\w)/i;
  const advanced = () => state.listFolder.startsWith('#advanced-search');
  const mayDeleteForever = () => ['#spam', '#drafts'].includes(state.listFolder) || advanced() || DELETED.test(folderName(state.listFolder));
  const cannotMarkHere = () => t('cannotMarkHere', advanced() ? '%advanced-search' : folderName(state.listFolder));
  // 一覧の種類。Gmail でできる操作と、操作した後に行が消えるかどうかが違う (docs/label-design.md)。
  // stay: アーカイブしても受信トレイに戻しても行が残り、「移動」がない一覧。'' は、確かめていないか、操作できない一覧
  function listKind() {
    const f = state.listFolder;
    if (f === '#inbox' || f.startsWith('#category/')) return 'inbox';
    if (viewLabel()) return 'label';
    if (['#snoozed', '#trash', '#spam'].includes(f)) return f.slice(1);
    return ['#all', '#sent', '#starred', '#imp'].includes(f) || (f.startsWith('#search/') && !mayDeleteForever()) ? 'stay' : '';
  }
  // 一覧の種類ごとの、o の行き先 (label はラベル)。並びは、行き先を聞く文と補完に出す順
  const REFILE = {
    inbox: ['#all', '#trash', 'label'],
    label: ['#all', '#trash', '#inbox', 'label'],
    snoozed: ['#inbox', '#all', '#trash', 'label'],
    trash: ['#inbox', 'label'],
    spam: ['#inbox'], // 「迷惑メールではない」
    stay: ['#all', '#trash', '#inbox'],
    '': ['#trash'],
  };
  const canRefile = (dest) => REFILE[listKind()].includes(isLabelDest(dest) ? 'label' : dest);
  // 操作しても行が消えない行き先か (行のラベルが変わったことで、できたか確かめる)
  const rowsStay = (dest, kind = listKind()) =>
    dest === '#all' ? kind === 'stay' : dest === '#inbox' ? kind === 'stay' || kind === 'label' : isLabelDest(dest) && kind === 'snoozed';
  // 空の答えと M-o の行き先が %inbox になる一覧 (受信トレイに戻すことが多い)
  const inboxFirst = () => ['snoozed', 'trash', 'spam'].includes(listKind());
  const isInbox = (name) => LABEL.inbox.some((n) => n.toLowerCase() === name.toLowerCase());
  // o の行き先の候補 (Tab の補完): この一覧で使える %all、%trash、%inbox と、フォルダ欄のラベル
  const labelNames = () => state.folders.filter((f) => f.group === 'labels').map((f) => f.name);
  const fixedNames = () => REFILE[listKind()].filter((d) => d !== 'label').map(destName);
  const refileNames = () => [...fixedNames(), ...(canRefile('label:') ? labelNames() : [])];
  // 答えを行き先にする。% は付けなくてもよい (%%foo は % で始まるラベル %foo)。行き先にできなければ ''
  // 大文字・小文字は区別しない (%ALL は %all、フォルダ欄の Work を work と打ってもよい)。Gmail のラベルの名前は大文字・小文字だけでは分けられない
  function parseDest(v) {
    const name = (v.startsWith('%') ? v : `%${v}`).slice(1).trim();
    const lc = name.toLowerCase();
    if (lc === 'all' || lc === 'trash') return `#${lc}`;
    // 受信トレイは、戻せる一覧でだけ行き先にできる (Gmail の画面の名前で打ってもよい)
    if (canRefile('#inbox') && isInbox(lc)) return '#inbox';
    if (!name || systemName(name) || lc.startsWith('category/')) return '';
    if (state.folders.some((f) => f.group === 'gmail' && f.name.toLowerCase() === `%${lc}`)) return '';
    const labels = state.folders.filter((f) => f.group === 'labels');
    const listed = labels.find((f) => f.name === `%${name}`) || labels.find((f) => f.name.toLowerCase() === `%${lc}`);
    return `label:${listed ? listed.name.slice(1) : name}`;
  }
  // o / O の印を付けたときのエコー欄
  function refileEcho(dest, mark = 'o') {
    if (dest === '#all' && viewLabel()) return echo(t('unlabelTo', `%${viewLabel()}`));
    if (dest === '#inbox' && listKind() === 'spam') return echo(t('notSpamTo'));
    // フォルダ欄は畳まれたラベルなどを読めないので、ないラベルでも印は付け、x の時に Gmail のメニューで確かめる
    if (isLabelDest(dest) && !knownLabel(destLabel(dest))) return echo(t('labelNotListed', destName(dest)), 'exm-warn');
    echo(t(mark === 'O' ? 'copyTo' : 'refileTo', destName(dest)));
  }
  // 空で答えたときの行き先: o は前回の行き先 (この一覧で使えなければ %all。それも使えなければ '')、O は前回のラベル (なければ '')。'' なら空の答えは断る
  // ゴミ箱、スヌーズ中、迷惑メールでの o は %inbox
  function destDefault(mark) {
    if (mark === 'O') return state.lastLabel && !markRefused('O', state.lastLabel) ? state.lastLabel : '';
    if (inboxFirst()) return '#inbox';
    return [state.lastRefile, '#all'].find((d) => d && !markRefused('o', d)) || '';
  }

  // 印は、いま見ている一覧 (フォルダとページ) の行に付ける。ほかのページに移ったら効かない
  const markScope = () => `${state.listFolder}/p${state.listPage || 1}`;
  const marksHere = () => state.marksFolder === markScope();
  // ほかの一覧で付けた印は捨てて、いまの一覧に付けられるようにする
  function ensureMarkScope() {
    if (marksHere()) return;
    state.marks.clear();
    state.marksFolder = markScope();
  }
  // 印を付けた行がない (行の ID が取れない) ときや、フォルダ欄にいるときは付けない
  const markable = () => state.focus === 'summary' && !!state.rows[state.rowCur]?.id;
  const markOf = (r) => (marksHere() && state.marks.get(r.id)?.mark) || '';

  // スヌーズの期限。Gmail は、今日の期限なら時刻だけ、ほかの日なら日付だけを出す。読めない書き方なら、Gmail の文字のまま
  function untilArg(text) {
    const when = parseUntil(text, document.documentElement.lang);
    const s = when ? whenText(when) : text;
    return h('span', { class: 'exm-arg exm-until', title: t('snoozeLimit', s) }, s);
  }

  // 印の行の右端に出す、行き先や日時 (Wanderlust と同じく、x の前に一覧で見渡せるように)。
  // 行き先や日時のない行では、スヌーズ中ならその期限。出すものがなければ null。
  // 今の一覧の印だけを見る (markOf)。別の一覧へ移った直後は、前の一覧の印がまだ残っている
  function markArg(r) {
    const mark = markOf(r);
    if (!['o', 'O', 'z'].includes(mark)) return r.snooze ? untilArg(r.snooze) : null;
    const { dest, create } = state.marks.get(r.id);
    if (mark === 'z') return span('exm-arg', whenText(dest));
    // ラベルの一覧の %all は、アーカイブではなくそのラベルを外す
    const off = dest === '#all' && viewLabel();
    const name = off ? `%${off}` : destName(dest);
    const before = off ? '-' : '';
    const after = create ? ` ${t('markNew')}` : '';
    // 長い名前は先頭を省く (exm-arg-name)。- と (新規) は省かれないように外に置く
    return h('span', { class: 'exm-arg', title: before + name + after }, before, h('span', { class: 'exm-arg-name' }, h('bdi', { dir: 'ltr' }, name)), after);
  }

  // この一覧で印を付けられない理由 (付けられれば '')。Gmail でできることは、できるだけ同じようにできるようにする。
  // 断るのは、取り返しのつかないことになりうるもの (mayDeleteForever)、
  // Gmail にボタンがないもの (stay の一覧の「移動」)、意味のないもの (今見ているラベルへの移動)、実際の動きを確かめていないもの。
  // ラベルの一覧の %all への refile は、アーカイブではなく、そのラベルを外す
  function markRefused(mark, dest) {
    if (mark === '*') return '';
    const kind = listKind();
    if (mark === 'z') return ['inbox', 'label', 'snoozed', 'stay'].includes(kind) ? '' : t('snoozeNotHere');
    const sameAsView = typeof dest === 'string' && isLabelDest(dest) && !!viewLabel() && destLabel(dest).toLowerCase() === viewLabel().toLowerCase();
    // O (ラベルを付ける) は「ラベルを付ける」のメニューを使い、削除ボタンは押さない。行き先はラベルだけ
    if (mark === 'O') {
      if (state.listFolder === '#drafts') return t('copyNotHere');
      if (dest != null && !isLabelDest(dest)) return t('cannotCopy', destName(dest));
      return sameAsView ? t('copySameLabel', `%${viewLabel()}`) : '';
    }
    // ここから d と o。ゴミ箱と迷惑メールでは、決まった行き先への o だけ
    if (kind === 'trash' || kind === 'spam') return mark === 'o' && canRefile(dest) ? '' : t(kind === 'trash' ? 'trashMarks' : 'spamMarks');
    // Gmail の「削除」にするもの
    if (mark === 'd' || dest === '#trash') return mayDeleteForever() ? cannotMarkHere() : '';
    if (sameAsView) return t('refileSameLabel', `%${viewLabel()}`);
    if (canRefile(dest)) return '';
    if (dest === '#inbox') return t('inboxNotHere');
    if (dest === '#all') return t('archiveNotHere');
    return t(kind === 'stay' ? 'labelRefileNotHere' : 'labelRefileRefused');
  }

  function setMark(mark, dest = '', { create = false } = {}) {
    if (!markable()) return echo(t('noTarget'), 'exm-warn');
    const refused = markRefused(mark, dest);
    if (refused) return echo(refused, 'exm-warn');
    const r = state.rows[state.rowCur];
    ensureMarkScope();
    const cur = markOf(r);
    if (RESERVED.includes(cur)) return echo(t('alreadyMarked', cur), 'exm-warn');
    state.marks.set(r.id, { mark, dest, tid: r.tid, ...(create && { create: true }) });
    if (create) echo(t('createOnExec', destName(dest)));
    else if (mark === 'o' || mark === 'O') refileEcho(dest, mark);
    if (mark === 'z') echo(t('snoozeMark', whenText(dest)));
    nextAfterMark();
  }

  // 印を付けた後、次の行へ進む (d の印の行は飛ばす。先になければ動かない)。
  // 印を付けたメールをメッセージ欄に出していたら (Gmail が開くのを待つ間も)、次のメールを出す。
  // 出していなければカーソルだけ動かす (開くと既読になるため)
  function nextAfterMark() {
    const r = state.rows[state.rowCur];
    const showing = isReadable() || (state.view === 'message' && state.shownId === r.id && state.loadingId === r.id);
    const next = state.rows.findIndex((x, i) => i > state.rowCur && markOf(x) !== 'd');
    if (next < 0) return renderSummary();
    state.rowCur = next;
    if (showing) displayCurrent();
    else renderSummary();
  }

  // カーソルの行について聞いて、答えてから done を呼ぶとき: 聞いている間にその行が一覧から消えたり、
  // 別の一覧へ移ったりしていたら (移った先に同じメールがあっても)、呼ばずに知らせる
  // (カーソルは同じ番号の行に残るので、そのまま続けると、繰り上がった別のメールが対象になる)
  function onSameRow(done) {
    const ref = rowRef(state.rows[state.rowCur]);
    const folder = state.listFolder;
    return (...args) => {
      const r = parseHash().folder === folder && state.listFolder === folder && (state.rows.find((x) => x.id === ref.id) || movedRow(state.rows, ref.tid, ref.known));
      if (!r) return echo(t('noTarget'), 'exm-warn');
      state.rowCur = state.rows.indexOf(r);
      return done(...args);
    };
  }

  // o: refile の行き先をミニバッファで聞く。行き先は %all (アーカイブ)、%trash、ラベル。空なら前回の行き先。
  // O (mark が 'O'): 付けるラベルを聞く。空なら前回のラベル
  function askRefile(done, { here = true, mark = 'o' } = {}) {
    if (here) {
      if (!markable()) return echo(t('noTarget'), 'exm-warn');
      done = onSameRow(done);
      const cur = markOf(state.rows[state.rowCur]);
      if (RESERVED.includes(cur)) return echo(t('alreadyMarked', cur), 'exm-warn');
    }
    // O は行き先を聞く前に、この一覧で付けられるかを見る (ゴミ箱など)
    const refusedHere = mark === 'O' && markRefused('O');
    if (refusedHere) return echo(refusedHere, 'exm-warn');
    // 行き先がどれも断られる一覧 (下書きなど) では、聞かない
    if (mark === 'o' && !listKind() && mayDeleteForever()) return echo(cannotMarkHere(), 'exm-warn');
    const copy = mark === 'O';
    const names = copy ? labelNames() : refileNames();
    const withPct = (v) => (v.startsWith('%') ? v : `%${v}`);
    const def = destDefault(mark);
    const dests = [...fixedNames(), ...(canRefile('label:') ? [t('aLabel')] : [])].join(t('listSep'));
    const text = copy ? (def ? t('promptCopy', destName(def)) : t('promptCopyNoDefault')) : def ? t('promptRefile', dests, destName(def)) : t('promptRefileNoDefault', dests);
    prompt(text, {
      complete(v) {
        // g と同じく、大文字・小文字は区別しない (綴りは候補のものにする)
        const c = names.filter((n) => n.toLowerCase().startsWith(withPct(v).toLowerCase()));
        if (!c.length) return { value: v, hint: '' };
        const p = exmCommonPrefix(c);
        return { value: p.length >= withPct(v).length ? p : v, hint: c.slice(0, 8).join('  ') };
      },
      onDone(v) {
        // %all と %trash は、前の方を 2 文字以上打った (%tr、%al など) ときも、ひとつに決まればそれにする。
        // ただし同じ名前のラベルがフォルダ欄にあれば、そのラベル (ラベル a や tr を %all や %trash にしない)。
        // ラベルは打ったとおりに使う (フォルダ欄に出ていないラベルを、出ている別のラベルと取り違えないように。補完は Tab で)
        const s = withPct(v);
        const ls = s.toLowerCase();
        const hits = copy || names.some((n) => n.toLowerCase() === ls) || s.length < 3 ? [] : fixedNames().filter((n) => n.startsWith(ls));
        if (!v && !def) return echo(t(copy ? 'copyNoLabel' : 'refileNoDest'), 'exm-warn');
        const dest = !v ? def : parseDest(hits.length === 1 ? hits[0] : s);
        if (copy && !isLabelDest(dest)) return echo(t('cannotCopy', s), 'exm-warn');
        if (!dest && inTrash()) return echo(t('trashMarks'), 'exm-warn');
        if (!dest && listKind() === 'spam') return echo(t('spamMarks'), 'exm-warn');
        const typed = s.slice(1).trim();
        if (!dest && isInbox(typed)) return echo(t('inboxNotHere'), 'exm-warn');
        if (!dest) return echo(t(categoryName(typed) ? 'cannotRefileCategory' : 'cannotRefile', s), 'exm-warn');
        const finish = (create) => {
          if (!markRefused(mark, dest)) {
            if (!copy && dest !== '#trash' && dest !== '#inbox') state.lastRefile = dest;
            if (isLabelDest(dest)) state.lastLabel = dest;
          }
          done(dest, { create });
        };
        // 名前を打ったラベルが、フォルダ欄にもメニューで見た名前にもなければ、x の時になければ作るか聞く (既定は作らない)。
        // 空の Enter (前回の行き先) では聞かない (聞かずにラベルができないように)
        if (v && isLabelDest(dest) && !knownLabel(destLabel(dest)) && creatable(destLabel(dest)) && !markRefused(mark, dest))
          return ask(t('askCreate', destName(dest)), () => finish(true), { onNo: () => finish(false) });
        finish(false);
      },
    });
  }

  // M-o / M-O: 聞かずに、前回の行き先 (o) か前回のラベル (O) で印を付ける (Wanderlust の wl-summary-refile-prev-destination)。
  // ラベルは作らない
  function markPrev(mark) {
    const dest = mark === 'O' ? state.lastLabel : inboxFirst() ? '#inbox' : state.lastRefile;
    if (!dest) return echo(t('noPrevDest'), 'exm-warn');
    setMark(mark, dest);
  }

  function unmark() {
    if (state.focus !== 'summary') return;
    const r = state.rows[state.rowCur];
    if (r && marksHere()) state.marks.delete(r.id);
    renderSummary();
  }

  // U: 指定した印 (d o * を並べて入力) の付いた行から、印をすべて外す
  function unmarkAll() {
    ensureMarkScope();
    prompt(t('promptUnmark'), {
      onDone(v) {
        for (const [id, m] of state.marks) if (v.includes(m.mark)) state.marks.delete(id);
        renderSummary();
      },
    });
  }

  // m u: 一時的な印をすべて外す
  function clearMarks() {
    state.marks.clear();
    state.marksFolder = markScope();
    echo(t('unmarking') + t('done'));
    renderSummary();
  }

  // m a: すべての行に target の印 (*) を付ける (d や o の付いた行はそのまま)
  function targetAll() {
    ensureMarkScope();
    for (const r of state.rows) if (r.id && !RESERVED.includes(markOf(r))) state.marks.set(r.id, { mark: '*', dest: '', tid: r.tid });
    renderSummary();
  }

  // m ?: 差出人か件名に、入力した語 (空白で区切ればそのすべて) を含む行に * を付ける。大文字・小文字、全角・半角は区別しない
  function targetMatch() {
    const fold = (s) => s.normalize('NFKC').toLowerCase();
    prompt(t('promptTargetMatch'), {
      onDone(v) {
        const words = fold(v).split(/\s+/).filter(Boolean);
        if (!words.length) return;
        ensureMarkScope();
        let n = 0;
        for (const r of state.rows) {
          const text = fold(`${r.from}\n${r.subject}`);
          if (!r.id || RESERVED.includes(markOf(r)) || !words.every((w) => text.includes(w))) continue;
          state.marks.set(r.id, { mark: '*', dest: '', tid: r.tid });
          n++;
        }
        echo(n ? t('targetMatched', String(n)) : t('noTargetMatch'));
        renderSummary();
      },
    });
  }

  // * の印の付いた行があるか (なければエコー欄に出す)。m o / m O / m z で、行き先や日時を聞く前に見る
  function hasTargets() {
    ensureMarkScope();
    if ([...state.marks.values()].some((m) => m.mark === '*')) return true;
    echo(t('noTargets'));
    return false;
  }

  // m d / m o / m z: target の印 (*) の付いた行に、d や o や z の印を付け直す (dest は o の行き先か、z の日時)
  function markTargets(mark, dest = '', { create = false } = {}) {
    const refused = markRefused(mark, dest);
    if (refused) return echo(refused, 'exm-warn');
    ensureMarkScope();
    let n = 0;
    for (const [id, m] of state.marks) {
      if (m.mark === '*') {
        state.marks.set(id, { mark, dest, tid: m.tid, ...(create && { create: true }) });
        n++;
      }
    }
    if (!n) echo(t('noTargets'));
    else if (create) echo(t('createOnExec', destName(dest)));
    else if (mark === 'o' || mark === 'O') refileEcho(dest, mark);
    renderSummary();
  }

  // スレッドに新しいメールが届くと行の ID (スレッドの ID / 最後のメールの ID) が変わる。
  // 印の付いた ID が一覧から消えたら、同じスレッドの新しい行がひとつだけならそちらへ印を移す。
  // 前からあった行には移さない (スレッド表示がオフだと、消したメールの印が、同じスレッドの別のメールに付いてしまう)
  let lastIds = new Set(); // 前の一覧の行の ID (空の一覧は除く)
  function remapMarks(rows) {
    // 一覧がいっとき空に見えることがある (Gmail が描き直している途中) ので、空のときは何もしない
    if (!rows.length) return;
    const ids = new Set(rows.map((r) => r.id));
    const known = lastIds;
    lastIds = ids;
    if (!state.marks.size || state.marksFolder !== markScope()) return;
    for (const [id, m] of [...state.marks]) {
      if (ids.has(id)) continue;
      const to = movedRow(rows, m.tid, known);
      if (to && !state.marks.has(to.id)) state.marks.set(to.id, m);
      state.marks.delete(id);
    }
  }

  // 一覧の行を、カーソルを乗せると出るボタンで操作し、行が一覧から消えるのを待つ。できたら true、だめなら理由の文言を返す
  async function actOnRow(id, kind) {
    const el = findRowEl(id);
    if (!el || !shown(el)) return t('noTarget');
    // ボタンは class で探し、「削除」「アーカイブ」であることを文言でも確かめる。
    // 文言が違えば押さない (ゴミ箱などでは「完全に削除」のことがある。「削除」のままのこともあるので、一覧でも断る。mayDeleteForever)
    const cand =
      (kind === 'trash'
        ? el.querySelector('td.bq4 li.bru') || [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'trash'))
        : el.querySelector('td.bq4 li.brq') || [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'archive')));
    const btn = cand && isLabel(cand, kind) ? cand : null;
    if (!btn) return t('noButton');
    press(btn);
    gmailOps++;
    if (state.shownId === id) state.shownId = '';
    // 押した後は、C-g でも行が消えるのを待つ (消えた行を失敗に数えないように)
    return (await holdingCancel(() => waitFor(() => !el.isConnected || !shown(el), 3000))) ? true : t('notGone');
  }

  // ---------- ラベル (チェックした行を、Gmail のツールバーで操作する) ----------
  //  ラベルへの refile は「移動」のメニュー、ラベルの一覧の %all への refile は「ラベル「…」を削除」のボタン。
  //  ツールバーはチェックの入った行すべてに効くので、チェックを入れ直してから押す

  const rowBox = (el) => el.querySelector('td.oZ-x3 [role="checkbox"]');
  const isChecked = (el) => rowBox(el)?.getAttribute('aria-checked') === 'true';
  const checkedIds = () => visibleRowEls().filter(isChecked).map((el) => rowIds(el).id);
  // Gmail のメニューの項目から、名前 name の項目を選ぶ。title (なければ文字) がちょうど同じものか、
  // なければ大文字・小文字だけが違うものがひとつだけのとき、それ (フォルダ欄に出ていないラベルを違う大きさで打ったとき)
  const itemName = (i) => i.getAttribute('title') || i.textContent.trim();
  // Gmail が名前を囲む引用符 (日本語と英語の画面)
  const quotedNames = (name) => [`「${name}」`, `"${name}"`, `“${name}”`];
  const pickItem = (items, name) => pickBy(items, name, itemName);
  // list から、名前 (nameOf) が name のものを選ぶ。ちょうど同じものか、なければ大文字・小文字だけが違うものがひとつだけのとき、それ
  function pickBy(list, name, nameOf = (x) => x) {
    const exact = list.find((x) => nameOf(x) === name);
    if (exact) return exact;
    const ci = list.filter((x) => nameOf(x).toLowerCase() === name.toLowerCase());
    return ci.length === 1 ? ci[0] : null;
  }

  // Gmail のメニューの絞り込み欄に name を入れて、絞り込みが済むのを待つ (出ている項目がどれも名前を含む)。
  // 合う項目がなく 0 件になったときも、0 件のままなのを確かめたら待たずに済ませる (描き直しの途中の 0 件と取り違えないように 3 回見る)
  async function filterMenu(menu, name, items) {
    const n0 = items().length;
    const input = menu.querySelector('input.bqf');
    input.value = name;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const lc = name.toLowerCase();
    let zero = 0;
    await waitFor(() => {
      const it = items();
      if (!it.length) return n0 > 0 && ++zero >= 3;
      zero = 0;
      return it.every((i) => i.textContent.toLowerCase().includes(lc));
    }, 1500);
    return input;
  }

  // fn を、C-g を後に回して最後まで行う (Gmail で決めた後の確かめ)。押された C-g は、済んでから効かせる
  // 入れ子にできる (いちばん外が終わったときに C-g を効かせる)。
  // 入る前に C-g が効いていても、取っておく (作った後の確かめなど、Gmail で決めた後に続けて呼ぶとき、確かめ終えるまで待つ)
  let holdDepth = 0;
  async function holdingCancel(fn) {
    if (state.cancel) {
      state.cancel = false;
      state.heldCancel = true;
    }
    state.holdCancel = true;
    holdDepth++;
    try {
      return await fn();
    } finally {
      if (--holdDepth === 0) {
        state.holdCancel = false;
        if (state.heldCancel) {
          state.heldCancel = false;
          state.cancel = true;
        }
      }
    }
  }

  // 開いている Gmail のメニュー
  const openMenus = () => [...document.querySelectorAll('.J-M[role="menu"]')].filter((m) => !ui.root.contains(m) && shown(m));
  // ボタンを押す前に開いていたもの (before) を除いた、新しく開いたメニュー。閉じずに残ったメニューと取り違えないように
  const newMenu = (before, test = () => true) => openMenus().find((m) => !before.has(m) && test(m));
  const hasFilter = (m) => !!m.querySelector('input.bqf');

  // 開いているメニュー (「その他」とそのサブメニューのように、重なっていることもある) を Escape で閉じて、閉じるまで待つ。
  // フォーカスのあるもの、絞り込み欄のあるもの (サブメニュー) から順に、どれにも 1 回ずつ送る。
  // C-g の後でも待つので waitFor は使わない。Escape で閉じないメニュー (一覧が空になった後の「移動」) は、そのままにする
  async function closeMenu() {
    const tried = new Set();
    for (;;) {
      const open = openMenus().filter((m) => !tried.has(m));
      if (!open.length) return;
      const m = open.find((x) => x.contains(document.activeElement)) || open.find(hasFilter) || open.at(-1);
      tried.add(m);
      sendKey(m.querySelector('input.bqf') || m, 'Escape', 27);
      for (let i = 0; i < 20 && m.isConnected && shown(m); i++) await sleep(50);
    }
  }

  // 行 ids だけにチェックを入れて、そうなるのを待つ。ならなければ null
  const sameChecked = (ids) => checkedIds().sort().join('\n') === [...ids].sort().join('\n');
  async function checkOnly(ids) {
    for (const el of visibleRowEls()) if (isChecked(el)) press(rowBox(el));
    const boxes = ids.map(findRowEl).map((el) => el && rowBox(el));
    if (boxes.some((b) => !b)) return null; // 待つ間に片付けられた
    for (const b of boxes) press(b);
    return waitFor(() => sameChecked(ids), 2000);
  }

  // 「1 行ずつやり直す」の印 (ラベルの付いた行と付いていない行が混ざっていた)
  const MIXED = Symbol('mixed');
  // labelItem で「新規作成」から作って付けた (setLabel で、付いたことを確かめる)
  const CREATED = Symbol('created');

  // 行 ids にチェックを入れて act() で操作し、行が一覧から消えるのを待つ。act() はできたら true、C-g なら null、だめなら理由の文言を返す。
  //  1. Gmail でチェックの入っている行は、利用者が入れたものも外す (ツールバーはチェックの入った行すべてに効くため。戻さない)
  //  2. 対象の行にチェックを入れ、チェックの入った行が対象とちょうど同じか確かめる (違えば何も押さない)
  //  act() が BY_ROW を返したときや、押す前にやめたときは acted が偽 (1 行ずつやり直してよい)。
  //  stay: 行が消えない操作 (ラベルを付けるなど)。act() が true なら、行が消えるのを待たずにできたことにする。
  //  一部の行だけできたときは、act() が { done: できた行の ID, reason } を返す。
  //  終わったらメニューを閉じ、自分で入れたチェックを外す (行が消える操作でできたときは、行と一緒に消える)。
  //  返すのは { done: できた行の ID, reason, cancelled, acted: Gmail で操作したか }
  //  行は要素ではなく ID でそのつど探す (Gmail が一覧を描き直すと、行の要素が入れ替わるため)。
  //  Gmail で操作する前にやめたときは、どの行もできていない (行が見えなかっただけで、できたことにしない)
  async function onChecked(ids, act, { stay = false } = {}) {
    const gone = () => new Set(ids.filter((id) => !rowShown(id)));
    const idSet = new Set(ids);
    const mineChecked = () => visibleRowEls().filter((el) => isChecked(el) && idSet.has(rowIds(el).id));
    let acted = false;
    // reason: '' はできた、null は C-g、MIXED は 1 行ずつやり直す、文字はできなかった理由。
    // できたときもメニューが残っていれば閉じる (一覧が空になると、Gmail の「移動」のメニューが開いたまま残る)
    const end = async (reason, part) => {
      const inDialog = () => (gmailDialog(document.activeElement) && shown(document.activeElement) ? document.activeElement : null); // Gmail が断ったときのダイアログ
      const dialog = inDialog();
      await closeMenu();
      if (reason !== '' || stay) {
        for (const el of mineChecked()) press(rowBox(el));
        // チェックが外れたと見えるまで待つ (見えるのが遅れると、次の操作の始めにもう一度押して、チェックを入れ直してしまう)
        for (let i = 0; i < 20 && mineChecked().length; i++) await sleep(50);
      }
      // ダイアログが出ていれば、Enter などで閉じられるように、フォーカスはそこに置く (待っている間にフォーカスを取ることもある)
      if (!inDialog()) (dialog?.isConnected && shown(dialog) ? dialog : ui.root).focus({ preventScroll: true });
      const done = part ? part : !acted ? new Set() : stay ? new Set(reason === '' ? ids : []) : gone();
      // 一覧から消えた行は、メッセージ欄に出しているものでなくなる (actOnRow と同じ)
      if (!stay && done.has(state.shownId)) state.shownId = '';
      return { done, reason: reason || '', cancelled: reason === null, acted };
    };
    const els = ids.map(findRowEl);
    if (els.some((el) => !el || !shown(el) || !rowBox(el))) return end(t('noTarget'));
    if (!(await checkOnly(ids))) return end(state.cancel ? null : t('checkMismatch'));
    const res = await act();
    if (res?.done) {
      acted = true;
      return end(res.reason, res.done);
    }
    if (res !== true) return end(res);
    acted = true;
    if (stay) return end('');
    ui.root.focus({ preventScroll: true });
    // Gmail で決めた後は、C-g でも行が消えるのを待つ (消えた行の印を残さないように)
    // (ゴミ箱から戻すときは、実際の Gmail で 3 秒を超えることがあった)
    for (let i = 0; i < 100 && gone().size < ids.length; i++) await sleep(100);
    return end(gone().size === ids.length ? '' : state.cancel ? null : t('notGone'));
  }

  // 一覧のツールバーのボタン (class が cls) をすべて返す。分割表示のメールの欄や、Gmail が残した前の一覧のものと取り違えないように、行のある一覧の中から探す
  const barButtons = (cls) => {
    const main = visibleRowEls()[0]?.closest('[role="main"]');
    return [...(main || document).querySelectorAll(`.G-atb [role="button"].${cls}`)];
  };
  // 見えているもののうち、文言が key で始まるもの
  const barButton = (cls, key) => barButtons(cls).find((b) => shown(b) && labelStarts(b, key)) || null;

  // チェックした行 ids を、ツールバーのボタンでまとめて操作する。押せなければ BY_ROW (何もしていない)。
  // ボタンは、行にチェックを入れるまで隠れている。隠れたままでも押せば効くが、チェックがないと開いているスレッドに効くので、
  // 押す直前にもチェックを確かめる。文言も、「完全に削除」などでないことを確かめる。
  // 「アーカイブ」は、チェックを入れてから数十 ms の間は aria-disabled で、押しても何も起きない (実際の Gmail で確かめた)
  const BY_ROW = Symbol('by row');
  const BAR = { trash: 'nX', archive: 'lR', toInbox: 'aFj', notSpam: 'aFk' };
  const pressable = (kind) => {
    const all = barButtons(BAR[kind]).filter((b) => isLabel(b, kind));
    return all.find(shown) || (all.length === 1 ? all[0] : null);
  };
  async function pressBar(ids, kind) {
    if (!pressable(kind)) return BY_ROW;
    const btn = await waitFor(() => {
      const b = pressable(kind);
      return b && b.getAttribute('aria-disabled') !== 'true' ? b : null;
    }, 2000);
    if (state.cancel) return null;
    if (!btn || !sameChecked(ids)) return BY_ROW;
    press(btn);
    gmailOps++;
    return true;
  }
  // 1 行ずつのボタンでは代わりができない操作。押せなければ理由の文言
  const pressBarOnly = async (ids, kind) => {
    const res = await pressBar(ids, kind);
    return res === BY_ROW ? t('noButton') : res;
  };

  // 行のラベル (受信トレイも)
  const chipNames = (el) => [...el.querySelectorAll('.ar .at')].map(itemName);
  const inInbox = (el) => chipNames(el).some((n) => LABEL.inbox.includes(n));
  // Gmail で決めた後に、行 ids がすべて test(行の要素, ID) を満たすか、一覧から消えるのを待つ。
  // すべてなら true。時間切れなら、満たした行だけをできたことにして、why を理由にする
  async function waitRows(ids, test, why) {
    const ok = (id) => {
      const el = findRowEl(id);
      return !el || !shown(el) || test(el, id);
    };
    if (await holdingCancel(() => waitFor(() => ids.every(ok), 3000))) return true;
    return { done: new Set(ids.filter(ok)), reason: why };
  }

  // 行が残る一覧でのアーカイブ。行の「受信トレイ」が消えた (受信トレイになかったものは、スヌーズの目印が変わった) ことで確かめる。
  // もう受信トレイになくスヌーズ中でもない行だけなら、Gmail の「アーカイブ」は押せないままなので、できたことにする
  async function archiveStaying(ids) {
    const els = ids.map(findRowEl);
    if (els.some((el) => !el)) return t('noTarget'); // 待つ間に片付けられた
    const before = new Map(els.map((el, i) => [ids[i], { inbox: inInbox(el), snooze: snoozeText(el) }]));
    const idle = [...before.values()].every((b) => !b.inbox && !b.snooze);
    const res = await pressBar(ids, 'archive');
    if (res === BY_ROW) return idle && pressable('archive')?.getAttribute('aria-disabled') === 'true' && sameChecked(ids) ? true : t('noButton');
    if (res !== true) return res;
    const done = (el, id) => !inInbox(el) && (before.get(id).inbox || !before.get(id).snooze || snoozeText(el) !== before.get(id).snooze);
    return waitRows(ids, done, t('notArchived'));
  }

  // 行が残る一覧から受信トレイに戻す。ラベルの一覧では「移動」、ほかでは「受信トレイに移動」のボタン。行に「受信トレイ」が出たことで確かめる
  async function inboxStaying(ids) {
    const res = await (viewLabel() ? moveTo('', false, { inbox: true }) : pressBarOnly(ids, 'toInbox'));
    if (res !== true) return res;
    return waitRows(ids, inInbox, t('notInInbox'));
  }

  // スヌーズ中の一覧からラベルへ移す (ラベルが付くだけで、スヌーズは続く)。行にラベルが出たことで確かめる。
  // 一覧に出さない設定のラベルもあるので、出なければ「ラベルを付ける」のメニューで確かめる
  async function labelStaying(ids, name, create) {
    const res = await moveTo(name, create);
    if (res !== true) return res;
    const lc = name.toLowerCase();
    const fail = t('copyNotApplied', `%${name}`);
    const seen = await waitRows(ids, (el) => chipNames(el).some((n) => n.toLowerCase() === lc), fail);
    if (seen === true) return true;
    // メニューは、2 行以上では一部の行にだけ付いていても true になるので、1 行ずつチェックを入れ直して見る (もう移したので、移し直さない)。
    // 行が多いと長くなるので、C-g ならそこでやめる (見ていない行の印は残る)。1 行だけなら、C-g でも確かめ終える (済んだ行の印を残さないように)
    for (const id of ids.filter((x) => !seen.done.has(x))) {
      if (state.cancel && ids.length > 1) return { done: seen.done, reason: null };
      // 待つ間に一覧から消えた行は、waitRows と同じく、できたことにする
      if (!rowShown(id)) {
        seen.done.add(id);
        continue;
      }
      const item = await holdingCancel(async () => {
        await closeMenu();
        // 移した後にチェックが外れていても、入れ直して見る
        return sameChecked([id]) || (await checkOnly([id])) ? labelItem(name) : fail;
      });
      if (typeof item === 'string') return { done: seen.done, reason: item || fail };
      if (item?.getAttribute?.('aria-checked') === 'true') seen.done.add(id);
      if (state.cancel) return { done: seen.done, reason: null };
    }
    return seen.done.size === ids.length ? true : seen;
  }

  // 「移動」のメニューで、ラベル name へ移す。絞り込み欄に名前を入れ、title がちょうど同じ項目が選ばれているときだけ Enter を送る
  // (項目のクリックは効かないことがある。合う項目がないと「"…" (新規作成)」が選ばれるので、そのときは送らない)
  // inbox: 受信トレイに戻す (name は使わず、Gmail の言語での受信トレイの名前を選ぶ。作らない)
  async function moveTo(name, create = false, { inbox = false } = {}) {
    if (!inbox && systemName(name)) return t('cannotRefile', `%${name}`);
    await closeMenu(); // 前に開いたまま残ったメニューは、先に閉じておく
    const btn = barButton('ns', 'moveTo');
    if (!btn) return t('noButton');
    if (inbox) name = LABEL.inbox[LABEL.moveTo.findIndex((s) => labelOf(btn).startsWith(s))];
    const before = new Set(openMenus());
    press(btn);
    // Gmail は「移動」のメニューの要素を使い回す。前に決めた後のメニューは画面に残ることがあり (ボタンの aria-expanded は false、
    // 絞り込み欄に前の名前が残る)、Escape では閉じない。ボタンを押すと、その要素が開き直る (aria-expanded が true、絞り込み欄が空)
    const reopened = (m) => btn.getAttribute('aria-expanded') === 'true' && m.querySelector('input.bqf').value === '';
    const menu = await waitFor(() => openMenus().find((m) => hasFilter(m) && (!before.has(m) || reopened(m))), 3000);
    if (!menu) return state.cancel ? null : t('noMenu');
    const items = () => [...menu.querySelectorAll('[role="menuitem"].J-N:not(.J-JK)')].filter(shown);
    // ゴミ箱のメニューは、受信トレイのない項目で開き、少し後に受信トレイを加えて並べ直す (絞り込みも消える)。加わるのを待ってから絞り込む
    if (inbox && !(await waitFor(() => items().some((i) => itemName(i) === name), 3000))) return state.cancel ? null : t('inboxMissing');
    const input = await filterMenu(menu, name, items);
    const exact = () => pickItem(items(), name);
    if (state.cancel) return null;
    learnLabels(items().map(itemName));
    // 受信トレイと同じ名前のラベルもあれば、どちらか分からないので移さない
    if (inbox && items().filter((i) => itemName(i) === name).length !== 1) return t('inboxMissing');
    if (!exact()) {
      // なければ作る印なら、新規作成の項目を ↓ で選んで Enter (大文字・小文字だけが違うラベルがあれば作らない)
      if (!create || !creatable(name) || items().some((i) => itemName(i).toLowerCase() === name.toLowerCase())) return missing(name, 'labelMissing');
      if (!createItem(menu, name)) return t('noCreateItem', `%${name}`);
      const all = () => [...menu.querySelectorAll('[role="menuitem"]')].filter(shown);
      for (let i = all().length + 1; i > 0 && !createItem(menu, name)?.classList.contains('J-JK-JT'); i--) {
        sendKey(input, 'ArrowDown', 40);
        await sleep(50);
      }
      if (state.cancel) return null;
      // 「ラベルの管理」(これも J-JK) が選ばれたまま Enter を送らないように、選ばれているのが新規作成の項目か確かめる
      if (input.value !== name || !createItem(menu, name)?.classList.contains('J-JK-JT')) return t('labelNotSelected', `%${name}`);
      return createLabel(name, () => sendKey(input, 'Enter', 13));
    }
    // 仕事 と 仕事/報告 のように、ちょうど同じ項目が選ばれていなければ ↓ で選び直す
    for (let i = items().length; i > 0 && !exact()?.classList.contains('J-N-JT'); i--) {
      sendKey(input, 'ArrowDown', 40);
      await sleep(50);
    }
    if (state.cancel) return null;
    if (input.value !== name || !exact()?.classList.contains('J-N-JT')) return t('labelNotSelected', `%${name}`);
    sendKey(input, 'Enter', 13);
    gmailOps++;
    return true;
  }

  // ツールバーの「その他」のメニューを開いて { menu, old } を返す。開けなければ理由の文言、C-g なら null。
  // 前に開いたまま残ったメニューは、先に閉じておく。「その他」のメニュー (has が真のもの) が Escape で閉じずに残っていれば、それを使う (old)。
  // もう一度「その他」を押すと、開いている「その他」のメニューは閉じてしまう
  async function openMoreMenu(has) {
    const more = barButton('nf', 'more');
    if (!more) return t('noButton');
    await closeMenu();
    const old = openMenus().find(has);
    if (old) return { menu: old, old: true };
    const before = new Set(openMenus());
    press(more);
    const menu = await waitFor(() => newMenu(before), 3000);
    return menu ? { menu, old: false } : state.cancel ? null : '';
  }

  // 「その他」→「ラベルを付ける」のサブメニューを開いて返す。開けなければ理由の文言、C-g なら null
  async function openLabelMenu() {
    const labelAs = (m) => [...m.querySelectorAll('[role="menuitem"].J-Ph')].find((i) => shown(i) && labelStarts(i, 'labelAs'));
    // 「その他」のメニューが開いて、「ラベルを付ける」を探す (詳細なツールバーでは、ここにないことがある)
    const got = await openMoreMenu(labelAs);
    if (!got) return got === null ? null : t('noLabelMenu');
    if (typeof got === 'string') return got;
    const moreMenu = got.menu;
    if (got.old) {
      // 残った「その他」では、同じ「ラベルを付ける」にカーソルを乗せ直してもサブメニューが開かない (実際の Gmail)。
      // いったんほかの項目に乗せてから乗せる
      const other = [...moreMenu.querySelectorAll('[role="menuitem"]')].find((i) => shown(i) && !labelStarts(i, 'labelAs'));
      other?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, view: window }));
    }
    const opener = await waitFor(() => labelAs(moreMenu), 1000);
    if (!opener) return state.cancel ? null : t('noLabelMenu');
    // サブメニューは、カーソルを乗せると開く
    const before2 = new Set(openMenus());
    opener.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, view: window }));
    opener.dispatchEvent(new MouseEvent('mouseenter', { view: window }));
    const menu = await waitFor(() => newMenu(before2, hasFilter), 3000);
    return menu || (state.cancel ? null : t('noLabelMenu'));
  }
  // サブメニューのラベルの項目 (「適用」「新規作成」「ラベルの管理」は menuitem なので入らない)
  const labelItems = (menu) => [...menu.querySelectorAll('[role="menuitemcheckbox"]')].filter(shown);

  // サブメニューを開き、絞り込み欄に名前を入れて、ラベル name の項目 (チェックの項目) を返す。見つからなければ理由の文言、C-g なら null
  // create なら、なければ新規作成で作り、作れたら CREATED を返す (大文字・小文字だけが違うラベルがあれば作らない)
  async function labelItem(name, create = false) {
    if (systemName(name)) return t('cannotCopy', `%${name}`);
    const menu = await openLabelMenu();
    if (typeof menu !== 'object' || !menu) return menu;
    const items = () => labelItems(menu);
    await filterMenu(menu, name, items);
    if (state.cancel) return null;
    learnLabels(items().map(itemName));
    const hit = pickItem(items(), name);
    if (hit || !create || !creatable(name) || items().some((i) => itemName(i).toLowerCase() === name.toLowerCase())) return hit || missing(name, 'copyMissing');
    const item = createItem(menu, name);
    if (!item) return t('noCreateItem', `%${name}`);
    const r = await createLabel(name, () => press(item));
    return r === true ? CREATED : r;
  }

  // メニューの「"name" (新規作成)」の項目 (「移動」でも「ラベルを付ける」でも [role=menuitem].J-JK。「ラベルの管理」も J-JK なので、
  // 引用符で囲んだ名前で見分ける。閉じる引用符まで比べて、名前を含む別の名前の項目と取り違えない)
  const createItem = (menu, name) =>
    [...menu.querySelectorAll('[role="menuitem"].J-JK')].find((i) => shown(i) && quotedNames(name).some((q) => i.textContent.trim().startsWith(q)));

  // Gmail のダイアログ (端末風の画面は除く)
  const shownDialogs = () => [...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].filter((d) => shown(d) && !ui.root.contains(d));
  // ダイアログを「キャンセル」で閉じ、閉じたのを待つ (なければ Escape)。閉じたら true
  const cancelDialog = (d) => closeDialog(d, (b) => isLabel(b, 'cancel'));
  // ダイアログを、pick で選んだボタンで閉じ、閉じたのを待つ (閉じなければ Escape)。閉じたら true
  async function closeDialog(d, pick) {
    const btn = [...d.querySelectorAll('button, [role="button"]')].find((b) => shown(b) && pick(b));
    if (btn) press(btn);
    for (let i = 0; i < 40 && d.isConnected && shown(d); i++) await sleep(50);
    if (d.isConnected && shown(d)) {
      sendKey(d.querySelector('input') || d, 'Escape', 27);
      for (let i = 0; i < 20 && d.isConnected && shown(d); i++) await sleep(50);
    }
    return !d.isConnected || !shown(d);
  }

  // 新規作成の項目を選ぶ (open) と開く「新しいラベル」のダイアログで、名前が name のラベルを作る。作れたら true。
  // 名前の欄が name と違ったり、ネストのチェックが入っていたりしたら、作らずに閉じる。
  // 選んでから「作成」を押すまでの C-g では作らずに閉じ、押した後の C-g は結果を確かめ終えてから効かせる。
  // どの道でも、自分が開いたダイアログを残さない (残ると、キーが裏のダイアログへ通ってしまう)
  async function createLabel(name, open) {
    const before = new Set(shownDialogs());
    return holdingCancel(async () => {
      open();
      const dlg = await waitFor(() => shownDialogs().find((d) => !before.has(d) && d.querySelector('input[type="text"]')), 3000);
      if (!dlg) return t('noCreateDialog');
      let leave = false; // できた、または時間切れ (できたか分からないので、キャンセルは押さない)
      try {
        if (state.heldCancel) return null;
        const input = dlg.querySelector('input[type="text"]');
        if (input.value.trim() !== name || dlg.querySelector('input[type="checkbox"]')?.checked) return t('createMismatch', `%${name}`);
        const ok = [...dlg.querySelectorAll('button, [role="button"]')].find((b) => shown(b) && isLabel(b, 'create'));
        if (!ok) return t('noCreateDialog');
        const before2 = new Set(shownDialogs());
        press(ok);
        gmailOps++;
        // 閉じればできた。新しいダイアログ (エラー) が出たら、その文字を出して閉じる。時間切れは、できたか分からない
        const r = await waitFor(() => (!dlg.isConnected || !shown(dlg) ? 'closed' : shownDialogs().find((d) => !before2.has(d) && d !== dlg) || null), 15000);
        if (r === 'closed') {
          learnLabels([name]); // フォルダ欄にすぐ出なくても、次の o で「作りますか」と聞かないように
          return (leave = true);
        }
        if (!r) {
          leave = true;
          return t('createUnknown', `%${name}`);
        }
        const msg = [...r.querySelectorAll('*')]
          .filter((e) => !e.children.length && shown(e) && !e.closest('button, [role="button"]'))
          .map((e) => e.textContent.trim())
          .filter(Boolean)
          .join(' ');
        await closeDialog(r, (b) => shown(b));
        return t('createFailed', msg || name);
      } finally {
        if (!leave && dlg.isConnected && shown(dlg)) await cancelDialog(dlg);
      }
    });
  }

  // チェックした行の、ラベル name を付ける (want が true) か外す (false)。項目は押すとすぐ反映され、もう一度押すと元に戻るので、
  // aria-checked が今と逆のときだけ押す。押した後、メニューを開き直して変わったことを確かめる。
  // 付けるとき: 2 行以上なら、true でも信じずに MIXED を返して 1 行ずつやり直す (混ざっていても true になる。実際の Gmail で確かめた)。
  // 外すのは 1 行のときだけ (混ざっていても true になるので、付いていない行のラベルを付けてしまう)
  async function setLabel(name, want, rows, create = false) {
    if (!want && rows !== 1) return t('checkMismatch');
    const item = await labelItem(name, want && create);
    const fail = t(want ? 'copyNotApplied' : 'unlabelNotApplied', `%${name}`);
    // 押した (作った) 後は、メニューを開き直して変わったことを確かめる。C-g は確かめ終えてから効かせる
    // (moveTo の Enter の後と同じく、済んだ行の印を残さないように)
    const verify = (wait) =>
      holdingCancel(async () => {
        await wait?.();
        await closeMenu();
        const again = await labelItem(name);
        if (typeof again !== 'object' || !again) return again || fail;
        return again.getAttribute('aria-checked') === String(want) ? true : fail;
      });
    if (item === CREATED) return verify();
    if (typeof item !== 'object' || !item) return item;
    const st = item.getAttribute('aria-checked');
    if (st === String(want) && rows === 1) return true;
    if (want && st !== 'false') return MIXED;
    if (!want && st !== 'true') return t('labelsUnreadable');
    press(item);
    gmailOps++;
    return verify(() => waitFor(() => !item.isConnected || !shown(item), 2000));
  }
  const copyTo = (name, rows, create) => setLabel(name, true, rows, create);

  // F の初期値: サブメニューを絞り込まずに開き、ラベルの項目をすべて読む (out に入れる)。
  // Gmail のフォルダの名前 (カテゴリなど) は読まない。カンマを含む名前は扱えないので、付いていれば out.kept に入れて残す
  async function readLabelMenu(out) {
    const menu = await openLabelMenu();
    if (typeof menu !== 'object' || !menu) return menu;
    const input = menu.querySelector('input.bqf');
    // 前の絞り込みが残っていれば消す。項目の数が落ち着くまで待つ
    if (input.value !== '') {
      input.value = '';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
    let last = -1;
    let same = 0;
    await waitFor(() => {
      const n = labelItems(menu).length;
      same = n === last ? same + 1 : 0;
      last = n;
      return n > 0 && same >= 2;
    }, 2000);
    if (state.cancel) return null;
    const all = labelItems(menu);
    if (input.value !== '' || !all.length) return t('labelsUnreadable');
    if (all.some((i) => !['true', 'false'].includes(i.getAttribute('aria-checked')))) return t('labelsUnreadable');
    learnLabels(all.map(itemName));
    Object.assign(out, { names: [], current: [], kept: [] });
    for (const i of all) {
      const n = itemName(i);
      const on = i.getAttribute('aria-checked') === 'true';
      if (!n || systemName(n)) continue;
      if (n.includes(',')) {
        if (on) out.kept.push(n);
        continue;
      }
      out.names.push(n);
      if (on) out.current.push(n);
    }
    return true;
  }

  // ラベル name の一覧で、ツールバーの「ラベル「…」を削除」を押す (ボタンの名前にラベルの名前が入っていることを確かめる)。
  // 待っている間に別のラベルの一覧へ移っていたら、押さない (移った先のラベルが外れてしまう)
  function removeViewLabel(name) {
    if (viewLabel() !== name) return t('noTarget');
    const quoted = quotedNames(name);
    const btn = barButtons('nv').find((b) => shown(b) && quoted.some((q) => (b.getAttribute('aria-label') || '').includes(q)));
    if (!btn) return t('noButton');
    press(btn);
    gmailOps++;
    return true;
  }

  // 分割表示でない Gmail でスレッドを開いていると一覧が見えない。行のボタンを押す前に一覧に戻る
  async function showList() {
    if (!visibleRowEls().length && parseHash().thread) {
      state.returning = true; // 一覧が出るまで、空の一覧と取り違えない (refresh)
      try {
        location.hash = listHash();
        await waitFor(() => visibleRowEls().length, 5000);
      } finally {
        state.returning = false;
      }
    }
  }

  // x: 印をまとめて実行する (d → o → O → z の順。d → o は Wanderlust の印の実行の順と同じ)
  async function execMarks() {
    if (state.busy) return false;
    state.cancel = false;
    refresh(); // 行を読み直して、ID の変わった行へ印を移しておく
    ensureMarkScope();
    const todo = [...state.marks].filter(([, m]) => m.mark !== '*');
    if (!todo.length) {
      echo(t('noMarks'));
      return true;
    }
    setBusy(true);
    let failed = 0;
    let label = '';
    let cancelled = false;
    let reason = ''; // できなかった理由 (Gmail のエラーなど)
    const ops0 = gmailOps; // Gmail で行った操作の数を数え始める (C-/ で戻せるのは最後の 1 つだけ)
    let batched = false;
    state.holdList = true; // 一覧は 1 通ずつ減らさず、終わってから一度に描き直す
    // Gmail の「削除」にする印 (d と o %trash)。まとめて 1 回で済むように、o のものも d と一緒に行う
    const trashed = (m) => m.mark === 'd' || (m.mark === 'o' && m.dest === '#trash');
    // ツールバーでまとめて行う印: ラベルへの refile、受信トレイに戻す refile、ラベルの一覧の %all への refile (ラベルを外す)、行が残る一覧のアーカイブ、O (ラベルを付ける)
    const kind0 = listKind();
    const viaToolbar = (mark, m) => mark === 'O' || (mark === 'o' && (isLabelDest(m.dest) || m.dest === '#inbox' || (m.dest === '#all' && ['label', 'stay'].includes(kind0))));
    const toolbarAct = (mark, dest, ids, create) => () => {
      const name = isLabelDest(dest) ? destLabel(dest) : '';
      const stays = rowsStay(dest, kind0);
      if (mark === 'O') return copyTo(name, ids.length, create);
      if (dest === '#all') return stays ? archiveStaying(ids) : removeViewLabel(view);
      if (dest === '#inbox') {
        if (stays) return inboxStaying(ids);
        return kind0 === 'spam' ? pressBarOnly(ids, 'notSpam') : moveTo('', false, { inbox: true });
      }
      return stays ? labelStaying(ids, name, create) : moveTo(name, create);
    };
    // Gmail の画面が別の一覧に変わっていたり、ここでは付けられない印だったりしたら実行しない。その理由 (実行してよければ空)。
    // 途中で移ると state.listFolder も変わるので、始めの一覧と比べる (移った先にも同じメールがあると、e でラベルが外れたりする)
    const from = state.listFolder;
    const view = viewLabel();
    const refused = (m) => (parseHash().folder !== from ? t('noTarget') : markRefused(m.mark, m.dest));
    try {
      await showList();
      for (const mark of ['d', 'o', 'O', 'z']) {
        const list = todo.filter(([, m]) => (trashed(m) ? 'd' : m.mark) === mark);
        if (!list.length) continue;
        label = t({ d: 'disposing', o: 'refiling', O: 'copying', z: 'snoozing' }[mark]);
        echo(label);
        // 行き先ごとにまとめる
        const groups = new Map();
        const creates = new Set(); // なければ作る行き先 (まとまりのどれかの印が「作る」なら作る)
        for (const [id, m] of list) {
          if (!viaToolbar(mark, m)) continue;
          const why = refused(m);
          if (why) {
            failed++;
            reason = why;
          } else {
            groups.set(m.dest, [...(groups.get(m.dest) || []), id]);
            if (m.create) creates.add(m.dest);
          }
        }
        for (const [dest, all] of groups) {
          if ((cancelled = state.cancel)) break;
          // 前の操作を待つ間に、ほかの端末などで片付けられた行もある。その行のために、残りの行をまとめて行えなくならないように除く
          const ids = parseHash().folder === from ? all.filter(rowShown) : [];
          if (ids.length < all.length) {
            failed += all.length - ids.length;
            reason = t('noTarget');
          }
          if (!ids.length) continue;
          const stay = mark === 'O' || rowsStay(dest, kind0);
          let res = await onChecked(ids, toolbarAct(mark, dest, ids, creates.has(dest)), { stay });
          batched = true;
          // ラベルの付いた行と付いていない行が混ざっていたら、1 行ずつやり直す
          if (res.reason === MIXED) {
            const done = new Set();
            let why = '';
            for (const id of ids) {
              if ((cancelled = state.cancel)) break;
              const one = await onChecked([id], toolbarAct(mark, dest, [id], creates.has(dest)), { stay });
              for (const x of one.done) done.add(x);
              if ((cancelled = one.cancelled)) break;
              if (one.reason) why = one.reason === MIXED ? t('copyNotApplied', destName(dest)) : one.reason;
            }
            res = { done, reason: why, cancelled };
          }
          for (const id of res.done) state.marks.delete(id);
          if ((cancelled = res.cancelled)) break;
          failed += ids.length - res.done.size;
          if (res.reason) reason = res.reason;
        }
        if (cancelled) break;
        const kind = mark === 'd' ? 'trash' : 'archive';
        let rest = list.filter(([, m]) => !viaToolbar(mark, m));
        // 削除とアーカイブは、2 行以上ならツールバーでまとめて行う。ツールバーが使えなければ、下で 1 行ずつ行う
        const ids = mark === 'z' ? [] : rest.filter(([id, m]) => rowShown(id) && !refused(m)).map(([id]) => id);
        if (ids.length > 1 && !state.cancel) {
          const res = await onChecked(ids, () => pressBar(ids, kind));
          if (res.acted) {
            batched = true;
            for (const id of res.done) state.marks.delete(id);
            failed += ids.length - res.done.size;
            if (res.reason) reason = res.reason;
            rest = rest.filter(([id]) => !ids.includes(id));
          }
          if ((cancelled = res.cancelled)) break;
        }
        for (const [id, m] of rest) {
          if ((cancelled = state.cancel)) break;
          const res = refused(m) || (await (mark === 'z' ? snoozeRow(id, m.dest) : actOnRow(id, kind)));
          if ((cancelled = res === null)) break;
          if (res === true) state.marks.delete(id);
          else {
            failed++;
            reason = res;
          }
        }
        if (cancelled) break;
      }
    } finally {
      setBusy(false);
      state.cancel = false;
      // 最後の行の変化まで読んでから、一度だけ描く
      try {
        refresh();
      } finally {
        state.holdList = false;
        renderSummary();
      }
    }
    // C-g で止めたときは、残りの印を残したまま失敗として返す (印を聞いてからフォルダを移るときも、移らない)
    // まとめて Gmail で 2 つ以上操作したときは、途中で止めたり失敗したりしても、C-/ で戻せるのは最後だけと伝える
    const undo = batched && gmailOps - ops0 > 1 ? `  ${t('undoLastOnly')}` : '';
    if (cancelled) {
      echo(t('quit') + undo);
      return false;
    }
    if (failed) echo(t('execFailed', String(failed)) + (reason ? ` (${reason})` : '') + undo, 'exm-warn');
    else echo(label + t('done') + undo);
    return !failed;
  }

  // ---------- F: カーソルの行のラベルを編集する ----------
  //  「ラベルを付ける」のメニューから今のラベルを読み、ミニバッファにカンマ区切りで出して編集させ、違う分を 1 つずつ反映する。
  //  印は使わず、すぐ反映する (Wanderlust の F と同じ)。読む間と反映する間は busy にする (x と重ならないように)

  // 覚えておいた行 (rowRef) の、今の ID。新しいメールで ID が変わっていたら、同じスレッドの新しい行が 1 つだけのときにその行
  function targetId({ id, tid, known }) {
    return rowShown(id) ? id : movedRow(visibleRowEls().map(rowIds), tid, known)?.id || '';
  }
  // 分割表示でない Gmail でスレッドを開いていたときは、その # に戻す
  function backTo(hash) {
    if (hash && location.hash !== hash) location.hash = hash;
  }
  const signed = (s) => `${s.want ? '+' : '-'}%${s.n}`;
  // o / O と同じく、先頭の % をひとつ外して読む (%%foo は %foo というラベル)
  const bare = (n) => (n.startsWith('%') ? n.slice(1) : n);

  async function labelEdit() {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    if (!markable()) return echo(t('noTarget'), 'exm-warn');
    const refused = markRefused('O');
    if (refused) return echo(refused, 'exm-warn');
    const r = state.rows[state.rowCur];
    const target = rowRef(r);
    const folder = state.listFolder;
    const back = parseHash().thread ? location.hash : '';
    const got = {};
    let res;
    setBusy(true);
    state.cancel = false;
    echo(t('readingLabels'));
    try {
      if (back) holdOpen();
      await showList();
      const id = parseHash().folder === folder ? targetId(target) : '';
      res = id ? await onChecked([id], () => readLabelMenu(got), { stay: true }) : { reason: t('noTarget') };
    } finally {
      setBusy(false);
      state.cancel = false;
    }
    if (res.cancelled || res.reason) {
      backTo(back);
      return res.cancelled ? echo(t('quit')) : echo(res.reason, 'exm-warn');
    }
    prompt(t('promptLabels'), {
      initial: got.current.join(', '),
      // Tab は、最後の , の後を補完する (大文字・小文字は区別しない)
      complete(v) {
        const i = v.lastIndexOf(',');
        const head = i < 0 ? '' : `${v.slice(0, i).trimEnd()}, `;
        const part = bare(v.slice(i + 1).trimStart());
        const c = got.names.filter((n) => n.toLowerCase().startsWith(part.toLowerCase()));
        if (!c.length) return { value: v, hint: '' };
        const p = exmCommonPrefix(c);
        return { value: head + (p.length >= part.length ? p : part), hint: c.slice(0, 8).join('  ') };
      },
      onDone(v) {
        const want = [];
        const creates = []; // 候補にない名前 (聞いてから作る)
        for (const raw of v.split(',')) {
          const n = bare(raw.trim());
          if (!n) continue;
          const lc = n.toLowerCase();
          const hit = !systemName(n) && !categoryName(n) && pickBy(got.names, n);
          if (!hit && creatable(n) && !got.names.some((x) => x.toLowerCase() === lc)) {
            if (!creates.some((x) => x.toLowerCase() === lc)) creates.push(n);
            continue;
          }
          if (!hit) {
            backTo(back);
            return echo(t('noSuchLabel', `%${n}`), 'exm-warn');
          }
          if (!want.includes(hit)) want.push(hit);
        }
        // 作るものを先に足す
        want.unshift(...creates);
        const add = want.filter((n) => !got.current.includes(n));
        const del = got.current.filter((n) => !want.includes(n));
        if (!add.length && !del.length) {
          backTo(back);
          return echo(t('labelsUnchanged'));
        }
        const go = () => applyLabels(target, folder, back, add, del, creates);
        if (creates.length)
          return ask(t('askCreateMany', creates.map((n) => `%${n}`).join(' ')), go, { onNo: () => (backTo(back), echo(t('quit'))), onCancel: () => backTo(back) });
        // すべて外すときだけ聞く (初期値を消して Enter しただけで、すべて外れないように)
        if (!want.length) return ask(t('confirmRemoveAll', del.map((n) => `-%${n}`).join(' ')), go, { onNo: () => (backTo(back), echo(t('quit'))), onCancel: () => backTo(back) });
        go();
      },
      onCancel: () => backTo(back),
    });
    if (got.kept.length) minibuffer.hint(t('commaLabelKept', got.kept.join(', ')));
  }

  // 足すもの add を先に、外すもの del を後に、1 つずつ反映する。今見ているラベルを外すのは最後に、e と同じボタンで (行が一覧から消える)
  async function applyLabels(target, folder, back, add, del, creates = []) {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    setBusy(true);
    state.cancel = false;
    echo(t('changingLabels'));
    const ops0 = gmailOps;
    const viewed = viewLabel();
    const view = viewed.toLowerCase();
    const steps = [...add.map((n) => ({ n, want: true, create: creates.includes(n) })), ...del.filter((n) => n.toLowerCase() !== view).map((n) => ({ n, want: false }))];
    const viewStep = del.filter((n) => n.toLowerCase() === view).map((n) => ({ n, want: false }))[0];
    const done = [];
    let failed = null;
    let reason = '';
    let cancelled = false;
    let gone = false;
    try {
      await showList();
      let id = parseHash().folder === folder ? targetId(target) : '';
      if (!id) reason = t('noTarget');
      if (id && steps.length) {
        const res = await onChecked(
          [id],
          async () => {
            for (const s of steps) {
              if (state.cancel) return null;
              const ops = gmailOps;
              const r = await setLabel(s.n, s.want, 1, s.create);
              // 押した後に行が一覧から消えたら (検索の一覧で、検索の条件のラベルを外したときなど)、その操作はできたことにして止める。
              // 押す前に消えていたら、その操作はしていない
              if (r === true || (!rowShown(id) && gmailOps > ops)) done.push(s);
              if (!rowShown(id)) {
                gone = true;
                return true;
              }
              if (r === true) continue;
              failed = s;
              return r === MIXED ? t('labelsUnreadable') : r;
            }
            return true;
          },
          { stay: true },
        );
        cancelled = res.cancelled;
        reason = res.reason;
        if (cancelled) failed = null;
      }
      if (id && viewStep && !failed && !reason && !cancelled && !gone) {
        if (state.cancel) cancelled = true;
        else {
          id = parseHash().folder === folder ? targetId(target) : '';
          const res = id ? await onChecked([id], () => removeViewLabel(viewed)) : { done: new Set(), reason: t('noTarget') };
          if (res.done.size) done.push(viewStep);
          else if (res.cancelled) cancelled = true;
          else {
            failed = viewStep;
            reason = res.reason;
          }
        }
      }
    } finally {
      setBusy(false);
      state.cancel = false;
    }
    // 行が一覧から消えたら、開いていたスレッドには戻らない (e や d で消したときと同じく、一覧のまま)
    if (!gone && !done.includes(viewStep)) backTo(back);
    else state.held = null; // 一覧からなくなったメールは、出しておかない
    refresh();
    const all = [...steps, ...(viewStep ? [viewStep] : [])];
    const rest = all.filter((s) => !done.includes(s) && s !== failed);
    const parts = [];
    if (done.length) parts.push(t('labelsChanged', done.map(signed).join(' ')));
    if (failed) parts.push(t('labelFailed', signed(failed), reason));
    else if (reason) parts.push(reason);
    if (cancelled && !done.length) parts.unshift(t('quit'));
    if (rest.length) parts.push(t('labelsRest', rest.map(signed).join(' ')));
    if (gmailOps - ops0 > 1) parts.push(t('undoLastOnly'));
    echo(parts.join('  '), failed || reason ? 'exm-warn' : '');
  }

  // ---------- スヌーズ ----------
  //  z: カーソルの行を、聞いた日時まですぐスヌーズする。Z: スヌーズの印 z を付けて、x でまとめて実行する。
  //  Gmail の「日付と時間を選択」の画面に日時を書き込んで保存する。過去の日時などは Gmail の画面のエラーをそのまま見せる

  // Gmail の「日付と時間を選択」の画面 (文字の欄が 2 つあるダイアログ。作成ウィンドウと端末風の画面は除く)
  const snoozeDialogs = () =>
    [...document.querySelectorAll('[role="dialog"]')].filter(
      (d) => !ui.root.contains(d) && shown(d) && !d.querySelector('input[name="subjectbox"]') && d.querySelectorAll('input[type="text"]').length >= 2,
    );

  // 行をスヌーズする。できたら true、C-g で止めたら null、できなければ理由の文言
  async function snoozeRow(id, when) {
    const el = findRowEl(id);
    if (!el || !shown(el)) return t('noTarget');
    const cand = el.querySelector('td.bq4 li.brv') || [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'snooze'));
    if (!cand || !isLabel(cand, 'snooze')) return t('noButton');
    const leaves = listKind() === 'inbox'; // スヌーズした行が一覧から消えるか
    // メニューも画面も、押す前から開いていたもの (閉じずに残った「移動」のメニューなど) と取り違えない。
    // 押した後は、C-g でも出るのを待って閉じる (後から出て残ると、次の行のものと取り違える)
    const menus = () => [...document.querySelectorAll('[role="menu"]')].filter((m) => !ui.root.contains(m) && shown(m) && m.querySelector('[role="menuitem"]'));
    const oldMenus = new Set(menus());
    press(cand);
    const menu = await holdingCancel(() => waitFor(() => menus().find((m) => !oldMenus.has(m)), 2000));
    if (!menu) return state.cancel ? null : t('snoozeNoMenu');
    // スヌーズのメニューは Escape では閉じず、外 (一覧) を押すと閉じる (実際の Gmail で確かめた)
    const leaveMenu = async (why) => {
      await closeMenu();
      if (menu.isConnected && shown(menu)) press(el.closest('[role="main"]') || document.body);
      // 閉じるまで待つ (x で次の行に進んだときに、閉じかけのメニューと重ならないように)
      for (let i = 0; i < 20 && menu.isConnected && shown(menu); i++) await sleep(50);
      ui.root.focus({ preventScroll: true });
      return why;
    };
    if (state.cancel) return leaveMenu(null);
    // 「日付と時間を選択」は、文言で探す。スヌーズ中のメールでは最後の項目が「スヌーズを解除」なので、見つからなければ何も押さない
    const pick = [...menu.querySelectorAll('[role="menuitem"]')].find((i) => isLabel(i, 'pickDate'));
    if (!pick) return leaveMenu(t('snoozeNoDialog'));
    const oldDialogs = new Set(snoozeDialogs());
    press(pick);
    const dlg = await holdingCancel(() => waitFor(() => snoozeDialogs().find((d) => !oldDialogs.has(d)), 5000));
    if (!dlg) return state.cancel ? null : t('snoozeNoDialog');
    const button = (key) => [...dlg.querySelectorAll('button, [role="button"]')].find((b) => isLabel(b, key));
    // やめるときは「キャンセル」を押して、画面が閉じるまで待つ (x で次の行をスヌーズするときに、閉じかけの画面を使わないように。
    // C-g の後でも待つので waitFor は使わない)
    const giveUp = async (why) => {
      const c = button('cancel');
      if (c) {
        press(c);
        for (let i = 0; i < 60 && dlg.isConnected && shown(dlg); i++) await sleep(50);
      }
      ui.root.focus({ preventScroll: true });
      return why;
    };
    if (state.cancel) return giveUp(null);
    const [dateIn, timeIn] = dlg.querySelectorAll('input[type="text"]');
    const before = new Set(leafTexts(dlg));
    setField(dateIn, gmailDateText(dateIn.value, when.date));
    if (when.time) setField(timeIn, gmailTimeText(timeIn.value, when.time));
    ui.root.focus({ preventScroll: true });
    // 受け付けないかどうかは、欄の aria-invalid と [role="alert"] で見る。
    // 文言は、[role="alert"] の文字と、書き込む前になかった数字のない文字 (カレンダーの日などは除く) から取る。受け付けないときだけ使う
    const alerts = () => [...dlg.querySelectorAll('[role="alert"]')].filter(shown).map((e) => e.textContent.trim()).filter(Boolean);
    const errors = () => [...new Set([...alerts(), ...leafTexts(dlg).filter((s) => !before.has(s) && !/\d/.test(s))])].join(' ');
    const invalid = () => [dateIn, timeIn].some((i) => i.getAttribute('aria-invalid') === 'true') || alerts().length > 0;
    await sleep(300);
    if (state.cancel) return giveUp(null);
    if (invalid()) return giveUp(errors() || t('snoozeRejected'));
    const save = button('save');
    if (!save) return giveUp(t('noButton'));
    press(save);
    gmailOps++;
    // 保存を押した後は、C-g でも閉じるのを待つ (保存が済んだ後に「キャンセル」を押したり、スヌーズした行の印を残したりしないように)
    return holdingCancel(async () => {
      if (!(await waitFor(() => !dlg.isConnected || !shown(dlg), 3000))) return giveUp(errors() || t('snoozeRejected'));
      if (leaves && state.shownId === id) state.shownId = '';
      // 受信トレイの外では行が残るので、行にスヌーズの目印が出たことで確かめる
      // (もうスヌーズ中の行では、画面がエラーなしで閉じたことだけで見る。目印は日付だけのことがあり、同じ日の別の時刻では変わらない)
      const done = leaves ? await waitFor(() => !el.isConnected || !shown(el), 3000) : (await waitRows([id], snoozeText)) === true;
      return done ? true : t('snoozeNotGone');
    });
  }

  // スヌーズする日時をミニバッファで聞く。Tab で、どう読んだかを見せる
  // reserved: 印を付けるとき (Z)。d / o / z の付いた行なら、日時を聞く前に断る
  function askSnooze(done, { here = true, reserved = false } = {}) {
    if (here) {
      if (!markable()) return echo(t('noTarget'), 'exm-warn');
      const cur = reserved ? markOf(state.rows[state.rowCur]) : '';
      if (RESERVED.includes(cur)) return echo(t('alreadyMarked', cur), 'exm-warn');
      const refused = markRefused('z');
      if (refused) return echo(refused, 'exm-warn');
      done = onSameRow(done);
    }
    prompt(t('promptSnooze'), {
      complete(v) {
        const w = parseWhen(v);
        return { value: v, hint: w ? whenText(w) : t('snoozeFormats') };
      },
      onDone(v) {
        const w = parseWhen(v);
        if (!w) return echo(t('snoozeBadTime', v), 'exm-warn');
        done(w);
      },
    });
  }

  // z: カーソルの行を、聞いた日時まですぐスヌーズする
  function snoozeNow() {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    askSnooze(async (when) => {
      if (state.busy) return echo(t('marksBusy'), 'exm-warn');
      const r = state.rows[state.rowCur];
      setBusy(true);
      state.cancel = false;
      let res;
      try {
        echo(t('snoozing'));
        await showList();
        res = await snoozeRow(r.id, when);
      } finally {
        setBusy(false);
        state.cancel = false;
      }
      if (res === true) state.marks.delete(r.id);
      refresh();
      renderSummary();
      if (res === true) echo(t('snoozedUntil', whenText(when)));
      else if (res == null) echo(t('quit'));
      else echo(t('snoozeFailed', res), 'exm-warn');
    });
  }

  // Z: スヌーズの印 z を付ける (日時を聞いてから)
  const markSnooze = () => askSnooze((when) => setMark('z', when), { reserved: true });

  // フォルダやページを移る前に、まだ実行していない印を聞く (Wanderlust と同じく n なら印を捨てる)
  function leaveFolder(next) {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    const pending = marksHere() && [...state.marks.values()].some((m) => m.mark !== '*');
    if (!pending) {
      state.marks.clear();
      return next();
    }
    ask(
      t('askExecMarks', folderName(state.listFolder)),
      async () => {
        if (await execMarks()) next();
      },
      {
        onNo: () => {
          state.marks.clear();
          echo('');
          next();
        },
      },
    );
  }

  const starButton = (el) => el.querySelector('td.apU [role="button"], td.apU span');
  const readButton = (el) => [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'unread') || isLabel(li, 'read'));

  // 行を、切り替えではなく決めた状態にするもの (R、c、m !、m R、m $)。is: もうその状態か、button: 押すボタン
  const FLAGS = {
    read: { is: (r) => !r.unread, button: readButton, label: 'markingRead' },
    unread: { is: (r) => r.unread, button: readButton, label: 'markingUnread' },
    star: { is: (r) => r.starred, button: starButton, label: 'starring' },
    unstar: { is: (r) => !r.starred, button: starButton, label: 'unstarring' },
  };

  // 行 (ids) を 1 つずつ、もうその状態ならそのままにし、違えばボタンを押して変わったのを確かめる。
  // C-g で残りをやめる。済んだ行の * は外す (Wanderlust と同じ)。
  // 分割表示でない Gmail でスレッドを開いていたら、一覧に戻って行い、スレッドに戻る。folder: ids を選んだ一覧
  async function flagRows(ids, flag, folder = state.listFolder) {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    const { is, button, label } = FLAGS[flag];
    const now = (id) => {
      const el = findRowEl(id);
      return el && readRow(el);
    };
    let failed = 0;
    let cancelled = false;
    let back = parseHash().thread ? location.hash : '';
    setBusy(true);
    state.cancel = false;
    echo(t(label));
    try {
      // 開いているメールを未読にすると Gmail が閉じる。開き直すと既読になるので、戻らない (キーの一覧を出しているときも)
      const unreadOpen = flag === 'unread' && state.rows.some((r) => ids.includes(r.id) && threadIs(r));
      if (unreadOpen) back = '';
      if (unreadOpen || back) holdOpen();
      await showList();
      for (const id of ids) {
        if ((cancelled = state.cancel)) break;
        const r = now(id);
        // Gmail の画面が別の一覧に変わっていたら押さない (途中で移ると state.listFolder も変わるので、始めの一覧と比べる)
        const btn = r && parseHash().folder === folder && button(findRowEl(id));
        if (btn && !is(r)) {
          press(btn);
          await waitFor(() => is(now(id) || r), 3000);
        }
        const after = btn && now(id);
        if (after && is(after)) {
          if (markOf(after) === '*') state.marks.delete(id);
        } else if (state.cancel) cancelled = true;
        else failed++;
      }
    } finally {
      setBusy(false);
      state.cancel = false;
    }
    refresh(); // 一覧が見えているうちに読み直す
    renderSummary();
    backTo(back);
    if (cancelled) echo(t('quit'));
    else if (failed) echo(t('execFailed', String(failed)), 'exm-warn');
    else echo(t(label) + t('done'));
  }

  // R: カーソルの行を既読にする
  function markRead() {
    const r = state.rows[state.rowCur];
    if (!r) return echo(t('noTarget'), 'exm-warn');
    if (!r.unread) return echo(t('alreadyRead'));
    flagRows([r.id], 'read');
  }

  // c: 表示しているページの行を、すべて既読にする
  function readAll() {
    const ids = state.rows.filter((r) => r.unread).map((r) => r.id);
    if (!ids.length) return echo(t('noUnread'));
    const folder = state.listFolder;
    ask(t('askReadAll', String(ids.length)), () => flagRows(ids, 'read', folder));
  }

  // m ! / m R / m $: * の行をまとめて
  function flagTargets(flag) {
    if (hasTargets()) flagRows(state.rows.filter((r) => markOf(r) === '*').map((r) => r.id), flag);
  }

  // 一覧の行のボタン (カーソルを乗せると出るもの) で、そのスレッドを操作する
  function rowAction(kind) {
    const r = state.rows[state.rowCur];
    // 分割表示でない Gmail でスレッドを開いていると、一覧が見えない。開いているメールは、一覧で未読のままでも既読になっている
    if (r && !visibleRowEls().length && parseHash().thread)
      return flagRows([r.id], kind === 'star' ? (r.starred ? 'unstar' : 'star') : r.unread && !threadIs(r) ? 'read' : 'unread');
    const el = r && findRowEl(r.id);
    if (!el) return echo(t('noTarget'), 'exm-warn');
    const btn = kind === 'star' ? starButton(el) : readButton(el);
    if (!btn) return echo(t('noButton'), 'exm-warn');
    if (kind === 'toggleUnread' && !r.unread && threadIs(r)) holdOpen();
    press(btn);
    setTimeout(() => refresh(), 300);
  }

  // ---------- 下書き (Gmail の作成ウィンドウを、端末風の下書きバッファで書く) ----------
  //  Gmail の作成ウィンドウは端末風の画面の裏に置いたまま、宛先・件名・本文をこちらのバッファと行き来させる。
  //  送信や破棄は、作成ウィンドウのボタンを押して行う。

  // C-g でやめたり待ちきれなかったりした、作成ウィンドウへの移動 { inline, before, end }。後から出てくることがある
  let popping = null;
  const popped = ({ inline, before }) => editors().find((e) => e !== inline && !before.includes(e) && e.closest('[role="dialog"]'));

  // 新しく開いた本文の入力欄を待つ。インラインの返信なら作成ウィンドウに移す (失敗したらインラインのまま使う)
  async function waitEditor(before) {
    let ed = await waitFor(() => editors().find((e) => !before.includes(e)), 8000);
    if (!ed) return null;
    if (!ed.closest('[role="dialog"]')) {
      const sb = findUp(ed, '.SB[role="button"]');
      if (sb) {
        const inline = ed;
        press(sb);
        // 前から開いていた作成ウィンドウ (別のメールの下書き) を掴まないように、新しく出たものだけを見る
        // 添付のある転送では、移り終わるまで 6 秒ほどかかる。その間に、インラインの入力欄は先に消える (消えた欄には書き写せない)
        const pop = (popping = { inline, before, end: Date.now() + 15000 });
        const moved = await waitFor(() => popped(pop), 15000);
        if (moved) popping = null;
        ed = moved || (inline.isConnected ? inline : null);
      }
    }
    return ed;
  }

  // 添付 (.dL) の中にあるもの: アップロードの途中のバーと、止めたわけの文
  const UPLOADING = '[role="progressbar"]';
  const BLOCKED = '.azq';

  // ファイルを Gmail の作成ウィンドウに付ける (Gmail のファイルを選ぶ欄に入れて、選んだと知らせる)。
  // 付いたら '' (アップロードは続いている)、できなければわけ
  const FILE_INPUT = 'input[type="file"][name="Filedata"]';
  async function attachFiles(d, files) {
    if (!d.editor.isConnected) return 'gone';
    if (!findUp(d.editor, FILE_INPUT)) return 'noButton'; // 付けられないのに、下で外さない
    forgetGone(d);
    const total = (chips) => files.reduce((n, f) => n + f.size, attachedSize(chips));
    const over = (chips) => total(chips) > exmDraft.MAX_ATTACH;
    if (over(chipsOf(d.root))) {
      // 行を消したファイルを先に外せば入るなら、外す
      const cut = cutFiles(d).map((f) => f.chip);
      if (!cut.length || over(chipsOf(d.root).filter((c) => !cut.includes(c)))) return 'tooBig';
      const reason = await detachCut(d);
      if (reason) return reason;
    }
    const input = findUp(d.editor, FILE_INPUT); // 外すと作り直されることがあるので、ここで探し直す
    if (!input) return 'noButton';
    const count = () => d.root.querySelectorAll('.dL').length;
    const before = count();
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    state.cancel = false;
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return (await waitFor(() => count() >= before + files.length, 15000)) ? '' : 'notAttached';
  }

  // ---------- 付いているファイルと、本文のタグ行 ----------
  //  d.files: [{ id, chip: Gmail の要素, name, size, tag, state: '' | 'uploading' | 'blocked', seen: タグ行を文に出したか }]
  //  一度文に出した行が消されていたら、書き写すときに外す (pushDraft)。それまでは undo などで取り消せる

  let fileSeq = 0;
  const draftText = (d) => (d.link || !d.ta ? d.text : d.ta.value);

  function markSeen(d) {
    const lines = new Set(draftText(d).split('\n'));
    for (const f of d.files) f.seen ||= lines.has(f.tag);
  }

  // Gmail から消えて、行もないものは忘れる。これから付ける (付け直した) 同じ名前のファイルを、行を消したものと取り違えないように
  function forgetGone(d) {
    const lines = new Set(draftText(d).split('\n'));
    d.files = d.files.filter((f) => f.chip.isConnected || !f.seen || lines.has(f.tag));
  }

  // Gmail に付いているものを読み直して、d.files をそろえる。作成ウィンドウにあるものだけを返す。
  // 消えたものも d.files に残す: Gmail はアップロードが終わると要素を作り直すので、行が消されていたことを、新しい要素に引き継ぐ
  function scanFiles(d) {
    if (!d.root.isConnected) return [];
    markSeen(d);
    const lines = new Set(draftText(d).split('\n'));
    for (const chip of chipsOf(d.root)) {
      const name = chipName(chip);
      if (!name) continue;
      const size = chipSize(chip);
      let f = d.files.find((x) => x.chip === chip);
      if (!f) {
        // 消えたものと同じ名前と大きさなら、その続き。行が残っていれば (付け直したとき)、大きさは違ってもよい
        const gone = d.files.filter((x) => !x.chip.isConnected && x.name === name);
        f = gone.find((x) => x.size === size) || gone.find((x) => !x.seen || lines.has(x.tag));
        if (f) f.chip = chip;
        else {
          const tag = exmDraft.makeTag(name, (x) => d.plain.some((l) => l.includes(x)) || d.files.some((y) => y.tag === x));
          d.files.push((f = { id: ++fileSeq, chip, name, tag, seen: lines.has(tag) }));
        }
      }
      f.size = size;
      f.state = chip.querySelector(UPLOADING) ? 'uploading' : chip.querySelector(BLOCKED) ? 'blocked' : '';
    }
    return d.files.filter((f) => f.chip.isConnected);
  }

  // 行が消されていて、これから外すもの
  const cutFiles = (d) => exmDraft.sortFiles(scanFiles(d), draftText(d)).cut;
  // 書き写すものがあるか。保存した後で Gmail が要素を作り直して、消したファイルが残っていることもある
  const unsaved = (d) => d.dirty || cutFiles(d).length > 0;

  // 行が消されたファイルを、Gmail の「×」を押して外す。外れたら ''
  async function detachCut(d) {
    // 押すのと同時にアップロードが終わると、外れずに要素が作り直されるので、残っていればやり直す
    for (let i = 0; i < 3; i++) {
      for (const { chip } of cutFiles(d)) {
        const x = chip.querySelector('.vq');
        if (!x) return 'notDetached';
        state.cancel = false;
        press(x);
        if (!(await waitFor(() => !chip.isConnected, 5000))) return 'notDetached';
      }
      if (!cutFiles(d).length) return '';
    }
    return 'notDetached';
  }

  // Gmail の今の添付に、文のタグ行を合わせる: 消えたファイルの行を除き、まだ行のないファイルを本文の終わりに足す。
  // all: 文を読み直したので、すべての行を足す
  function syncTags(d, text, all = false) {
    const files = scanFiles(d);
    if (!d.root.isConnected) return text;
    const gone = d.files.filter((f) => !files.includes(f)).map((f) => f.tag);
    d.files = files;
    if (gone.length) text = text.split('\n').filter((l) => !gone.includes(l)).join('\n');
    const add = files.filter((f) => all || !f.seen);
    for (const f of add) f.seen = true;
    return add.length ? text + exmDraft.tagPlace(text, null, add.map((f) => f.tag)).text : text;
  }

  // 画面内の下書きに、まだ行のないファイルのタグ行を入れる。pos: 付けたときのカーソルの位置 (なければ本文の終わりに足し、カーソルは動かさない)
  function placeTags(d, pos = null) {
    const { ta } = d;
    if (d.link || !ta?.isConnected || ta.readOnly || d.busy || d.sending || d.completing || d.composing || state.mini || !state.on || state.view !== 'draft') return;
    const add = scanFiles(d).filter((f) => !f.seen && !d.auto.back.has(f.id));
    if (!add.length) return;
    for (const f of add) f.seen = true;
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = ta;
    const { at, text, point } = exmDraft.tagPlace(ta.value, pos, add.map((f) => f.tag));
    const { activeElement } = document;
    const { dirty } = d;
    replaceRange(at, at, text);
    if (pos == null) {
      d.dirty = dirty; // Gmail にもうあるものなので、書き写す文は増えない
      d.auto.added(add);
      ta.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    } else ta.setSelectionRange(point, point);
    if (pos == null || point < at) ta.scrollTop = scrollTop;
    if (activeElement !== ta && ui.root.contains(activeElement)) activeElement.focus({ preventScroll: true });
  }

  // 専用ウィンドウに伝える一覧。作成ウィンドウがなくなったら、最後のもの (タグ行のせいではなく、なくなったせいで送れないと知らせるため)
  const publicFiles = (d) =>
    (d.root.isConnected ? scanFiles(d) : d.files).map(({ id, name, size, tag, state: s, seen }) => ({ id, name, size, tag, state: d.root.isConnected ? s : '', seen }));

  // 宛先の欄を、バッファに書いたとおりにそろえる
  async function setRecipients(root, name, want) {
    const box = root.querySelector(`div[name="${name}"]`);
    if (!box) return;
    let input = box.querySelector('input');
    if ((want.length || chipAddrs(root, name).length) && !shown(input)) {
      // 返信では宛先がまとめて 1 行で表示されている。押すと入力欄が開く。Cc / Bcc は欄を出すボタンを押す
      const opener =
        name === 'to'
          ? root.querySelector('.aoD.hl')
          : root.querySelector(name === 'cc' ? 'span.aB.gQ.pE' : 'span.aB.gQ.pB') || root.querySelector('.aoD.hl');
      if (opener) {
        press(opener);
        await sleep(200);
      }
      input = box.querySelector('input');
    }
    const lc = want.map((a) => a.toLowerCase());
    for (const chip of box.querySelectorAll('[data-hovercard-id]')) {
      if (!lc.includes(chip.getAttribute('data-hovercard-id').toLowerCase())) {
        const x = chip.querySelector('.afX');
        if (x) press(x);
        await sleep(50);
      }
    }
    if (!input) return;
    const have = chipAddrs(root, name).map((a) => a.toLowerCase());
    input.value = '';
    const add = want.filter((a) => !have.includes(a.toLowerCase()));
    for (const a of add) {
      input.focus();
      input.value = a;
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await sleep(60);
      const enter = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true });
      // 続きがあるときだけ、Enter を Gmail に渡して決める (渡さないと、次の宛先で上書きしてしまう)。
      // 最後の 1 件は入力欄に残し、Gmail が送るときに決める
      if (a !== add.at(-1)) ownKeys.add(enter);
      input.dispatchEvent(enter);
      await sleep(120);
    }
  }

  // バッファの内容を Gmail の作成ウィンドウに書き写す。
  // 戻り値: '' 書き写せた / 'gone' 作成ウィンドウがない / 'busy' 書き写している途中 / 'mismatch' 書き写せなかった /
  //  'changed' Gmail の作成ウィンドウの本文が、知らないうちに変わっている /
  //  'images' 書き写すと、本文の中の画像が消える
  //  allow: 聞いて、進めてよいと答えたわけ ('changed'、'images')
  //  本文は変えたときだけ書き写す (書き写すと書式なしの文字になるので、署名や転送の書式を残すため)
  async function pushDraft(allow = []) {
    const d = state.draft;
    if (!d || !d.editor.isConnected) return 'gone';
    if (d.busy || d.completing) return 'busy'; // completing: 宛先の補完で Gmail の宛先欄を使っている
    // 書きかけのまま Gmail の画面に戻って、そこで書き足していることがある
    const changed = near(editorText(d.editor)) !== near(d.seenBody ?? d.syncedBody);
    if (changed && !allow.includes('changed')) return 'changed';
    const value = d.link ? d.text : d.ta.value;
    const v = exmDraft.parse(value, d.plain);
    const body = v.body.replace(/\n+$/, '');
    const bodyPushed = changed || near(body) !== near(d.syncedBody);
    if (bodyPushed && !allow.includes('images')) {
      d.images = lostImages(d.editor);
      if (d.images) return 'images';
    }
    d.busy = true;
    if (d.ta) d.ta.readOnly = true; // 書き写しの途中は打てない (日本語の変換や貼り付けも)
    try {
      const stuck = await detachCut(d);
      if (stuck) return stuck;
      await setRecipients(d.root, 'to', v.to);
      await setRecipients(d.root, 'cc', v.cc);
      await setRecipients(d.root, 'bcc', v.bcc);
      const subj = d.root.querySelector('input[name="subjectbox"]');
      if (subj && subj.value !== v.subject) {
        subj.value = v.subject;
        subj.dispatchEvent(new InputEvent('input', { bubbles: true }));
        subj.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (bodyPushed) setBody(d.editor, body);
      // Gmail が自動で保存するのは、本文が変わったと知ったとき。件名や宛先だけでも保存されるように、本文の欄で知らせる
      else d.editor.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await sleep(150);
      if (!d.editor.isConnected) return 'gone';
      d.seenBody = editorText(d.editor); // 宛先などを書き写せなくても、本文は自分で入れたもの
      if (draftMismatch(d, v, bodyPushed)) return 'mismatch';
      d.syncedBody = d.seenBody;
      d.synced = readCompose(d.root, d.editor);
      d.dirty = (d.link ? d.text : d.ta.value) !== value;
      d.leaveAnyway = false;
      return '';
    } finally {
      d.busy = false;
      if (d.link) releaseFocus(d);
      else d.ta.readOnly = d.sending;
      if (state.view === 'draft' && state.draft === d) {
        d.ta.focus({ preventScroll: true });
        renderDraftMode();
      }
    }
  }

  // 書き写せなくても、もう一度押せば Gmail の画面に戻れるもの
  const LEAVE_ANYWAY = ['mismatch', 'changed', 'gone', 'images', 'notDetached'];

  // できなかったわけをエコー欄に出す。わけが空 (できた) なら真
  function pushed(reason, name = '') {
    if (!reason) return true;
    // 専用ウィンドウの下書きなら、Gmail のタブがもう手前にある
    const key = reason === 'sendFailed' && state.draft?.link ? 'sendFailedWindow' : exmDraft.FAILED[reason];
    echo(t(key || 'draftFailed', name), 'exm-warn'); // name: タグ行のファイルの名前 ('stray')
    // 書き写せなかったと伝えたので、次に Gmail の画面に戻る操作 (` / C-c `) は止めない
    if (LEAVE_ANYWAY.includes(reason) && state.draft) state.draft.leaveAnyway = true;
    return false;
  }

  function renderDraftMode() {
    const d = state.draft;
    if (!d) return;
    const subj = exmDraft.parse(d.ta.value).subject;
    modeline(ui.message.mode, 'Draft', `*draft*  ${subj}${exmDraft.filesMark(t, scanFiles(d), d.ta.value)}`, true, d.dirty ? '**' : '--');
  }

  function showDraft() {
    const d = state.draft;
    state.view = 'draft';
    state.threadKey = '';
    html.classList.add('exm-drafting');
    ui.message.buf.replaceChildren(d.ta);
    renderDraftMode();
    renderSummary(); // 表示中の行の色を消す (メッセージ欄は下書き)
    d.ta.focus({ preventScroll: true });
  }

  function closeDraft() {
    const windowed = !!state.draft?.link;
    state.draft = null; // 補完の一覧も一緒に消える
    html.classList.remove('exm-drafting');
    if (windowed) {
      // 専用ウィンドウの下書きでは、メッセージ欄は読んでいるメールのまま
      watchWindowDraft(false);
      renderMessageMode();
      return ui.root.focus({ preventScroll: true });
    }
    state.view = 'message';
    state.threadKey = null; // 読んでいるスレッドがなければ、案内を出す
    ui.message.buf.replaceChildren();
    refresh(true);
    ui.root.focus({ preventScroll: true });
  }

  // Gmail が「…」に畳んでいる引用を開く
  async function openTrimmed(editor) {
    const toggle = await waitFor(() => [...composeRoot(editor).querySelectorAll('.ajR[role="button"]')].find(shown), 2000);
    if (!toggle) return;
    const was = editor.innerText;
    press(toggle);
    await waitFor(() => editor.innerText !== was, 2000);
  }

  async function openDraft(start, kind) {
    if (state.draft?.link && !(await resumeWindowDraft(state.draft, kind))) return;
    if (!settings.draftBuffer) {
      if (state.opening) return;
      state.opening = true;
      state.cancel = false;
      try {
        // 下書きバッファを使わないときも、引用付きの返信 (A) では畳まれた引用を開く
        const before = editors();
        if ((await start()) === false || kind !== 'cite') return;
        const editor = await waitFor(() => editors().find((e) => !before.includes(e)), 5000);
        if (editor) await openTrimmed(editor);
      } finally {
        state.opening = false;
        state.cancel = false;
      }
      return;
    }
    if (state.draft?.editor.isConnected) {
      showDraft();
      return echo(t('draftResumed'));
    }
    // 作成ウィンドウが閉じられて、書き写せなかった文が残っている。黙って捨てずに見せる
    if (state.draft?.dirty) {
      showDraft();
      return echo(t('draftOrphan'), 'exm-warn');
    }
    if (state.opening) return;
    state.opening = true;
    state.cancel = false;
    try {
      await openDraftNow(start, kind);
    } finally {
      state.opening = false;
      state.cancel = false;
      // 途中で失敗したときに、作成ウィンドウを裏に隠したままにしない
      if (!state.draft) html.classList.remove('exm-drafting');
    }
  }

  async function openDraftNow(start, kind) {
    // 前にやめた転送などの作成ウィンドウが、まだ出ていない。先に始めると、後から出たそれを新しい下書きと取り違える
    if (popping) {
      echo(t('draftOpening'));
      await waitFor(() => popped(popping) || Date.now() > popping.end, 15000);
      if (state.cancel) return echo(t('quit'));
      popping = null;
    }
    const before = editors();
    html.classList.add('exm-drafting'); // 開いた作成ウィンドウを、最初から端末風の画面の裏に置く
    if ((await start()) === false) return html.classList.remove('exm-drafting');
    echo(t('draftOpening'));
    const editor = await waitEditor(before);
    // C-g でやめたら、開いた作成ウィンドウは Gmail の画面にそのまま残す (下書きバッファは作らない)
    const quit = () => {
      html.classList.remove('exm-drafting');
      echo(t('quit'));
    };
    if (state.cancel) return quit();
    if (!editor) {
      html.classList.remove('exm-drafting');
      return echo(t('composeNotOpened'), 'exm-warn');
    }
    // 引用付きの返信 (A): Gmail が「…」に畳んでいる元のメールを開いて、本文に入れる
    if (kind === 'cite') await openTrimmed(editor);
    // Gmail が宛先や署名を入れ終わるのを待つ (中身が 0.4 秒変わらなくなるまで、長くても 3 秒)
    for (let last = '', same = 0, end = Date.now() + 3000; same < 4 && Date.now() < end && !state.cancel; ) {
      await sleep(100);
      const now = editor.innerText + composeRoot(editor).querySelectorAll('[data-hovercard-id]').length + chipsOf(composeRoot(editor)).map((c) => c.textContent).join();
      same = now === last ? same + 1 : 0;
      last = now;
    }
    if (state.cancel) return quit();
    const root = composeRoot(editor);
    const read = readCompose(root, editor);
    const d = { root, editor, text: read, files: [], plain: exmDraft.plainTags(read), auto: exmDraft.autoTags(), seq: [], uarg: null, dirty: false, busy: false, sending: false, synced: read, syncedBody: editorText(editor), pos: exmDraft.startPos(read, kind) };
    d.text = d.first = syncTags(d, read);
    state.draft = d;
    leftoverText = t('draftLeftover');
    if (canUseWindow(editor)) return openDraftWindow(d, { fresh: true });
    openDraftPane(d);
    echo(t('draftHelp'));
  }

  // 下書きバッファをメッセージ欄に出す (画面内の下書き)
  function openDraftPane(d) {
    const ta = h('textarea', { class: 'exm-draft', spellcheck: 'false', autocomplete: 'off' });
    ta.value = d.text;
    Object.assign(d, { ta, link: null });
    exmDraft.protect(ta, (why) => echo(t(why), 'exm-warn'), () => d.plain);
    ta.addEventListener('compositionstart', () => (d.composing = true));
    ta.addEventListener('compositionend', () => {
      d.composing = false;
      setTimeout(tellFiles);
    });
    let modeFrame = 0;
    ta.addEventListener('input', (e) => {
      d.dirty = true;
      if (d.auto.changed(e.inputType, d.files, ta.value)) setTimeout(tellFiles);
      markSeen(d);
      d.leaveAnyway = false; // 書き直したので、書き写せないときはもう一度知らせてから戻る
      // モード行 (** と件名) は、打つたびではなく描画のたびに 1 回だけ直す
      if (!modeFrame) modeFrame = requestAnimationFrame(() => {
        modeFrame = 0;
        if (state.draft === d && state.view === 'draft') renderDraftMode();
      });
    });
    d.comp = draftCompleter(d);
    ta.addEventListener('keydown', draftKey);
    exmDraft.onDropFiles(ta, (files, folder) => (folder ? pushed('unreadable') : draftAttach(d, files)));
    for (const type of ['keypress', 'keyup']) ta.addEventListener(type, (e) => e.stopPropagation());
    showDraft();
    ta.setSelectionRange(d.pos, d.pos);
    ta.scrollTop = 0;
  }

  // ---------- 下書きの専用ウィンドウ (設定 draftWindow) ----------
  //  文は拡張機能のウィンドウ (draft.html) で書き、書き写しや送信はこのタブがする。つなぎは draft-link.js。
  //  その間もこのタブでは一覧やメールを見られるので、画面内の下書きと違い state.view は変えない。設計は docs/draft-window-design.md

  // インラインのままの返信は、別のメールへ移ると入力欄が消えるので、専用ウィンドウでは書かない。
  // シークレットウィンドウでは、拡張機能のページを開けない
  const canUseWindow = (editor) => exmUsesDraftWindow(settings) && !!editor.closest('[role="dialog"]') && !chrome.extension?.inIncognitoContext;

  // Gmail の作成ウィンドウを操作している途中か (キーとクリックを止める)
  const windowRunning = () => !!state.draft?.link && (state.draft.busy || state.draft.closing || state.draft.link.phase === 'running');

  // このタブがほかのことをしている途中か
  const tabBusy = () => state.busy || state.opening || state.switching || !!state.mini || !!state.draft?.busy || !!state.draft?.closing || !!state.draft?.completing;

  // 書き写しでフォーカスが裏の作成ウィンドウに移ったままだと、次に打った n や d がメールの本文に入る。端末風の画面へ戻す。
  // Gmail のエラーのダイアログにあるときは触らない (Enter で OK を押せるように)
  function releaseFocus(d) {
    const el = document.activeElement;
    if (state.on && (!el || el === document.body || d.root.contains(el))) ui.root.focus({ preventScroll: true });
  }

  function setMini(v) {
    state.mini = v;
    if (!v) setTimeout(tellFiles); // 聞いている間に付いたファイルの行を入れる
  }

  // 開いた後で添付が増えたり減ったり、アップロードが終わったりしたら、専用ウィンドウに伝える (画面内の下書きには、タグ行を入れる)
  const filesKey = (files) => JSON.stringify(files.map(({ seen, ...f }) => f)); // seen は、文を受け取るだけでも変わる
  function tellFiles() {
    const d = state.draft;
    if (!d) return;
    if (!d.link) return placeTags(d);
    if (!d.link.connected) return;
    const files = publicFiles(d);
    const key = filesKey(files);
    if (key === d.told) return;
    d.told = key;
    d.link.files(files);
  }

  const draftLink = (d) =>
    exmDraftLink({
      sleep,
      until: waitFor,
      busy: () => tabBusy() || !state.on || state.draft !== d,
      init: () => {
        const { note } = d;
        d.note = '';
        d.text = syncTags(d, d.text);
        const files = publicFiles(d);
        d.told = filesKey(files);
        return { text: d.text, pos: d.pos, dirty: d.dirty, files, plain: d.plain, note: d.editor.isConnected ? note : 'composeGone' };
      },
      onText: (text, pos, quiet, back = []) => {
        d.pos = pos;
        if (text === d.text) return;
        d.text = text;
        for (const f of d.files) if (back.includes(f.id)) f.seen = false; // undo で行が消えただけなので、外さない
        markSeen(d);
        if (quiet) return; // 添付のタグ行を足しただけ
        d.dirty = true;
        d.leaveAnyway = false;
      },
      onPos: (pos) => (d.pos = pos),
      run: (op) => windowOp(d, op),
      onLost: (kind, result) => {
        if (state.draft !== d) return;
        renderMessageMode();
        // 送信などができないまま閉じられた。文は残っている
        if (result && !result.ok && !['save', 'complete', 'attach'].includes(kind)) return pushed(result.reason, result.name);
        keepWindowDraft(d);
      },
    });

  // 専用ウィンドウを開いてつながるのを待つ。開けなければ、画面内の下書きにする。fresh: 書き始めたばかりの下書き
  async function openDraftWindow(d, { fresh = false } = {}) {
    d.link ??= draftLink(d);
    watchWindowDraft(true);
    releaseFocus(d);
    echo(t('draftWindowOpening'));
    // つながったらすぐ進む (「開いている途中」のままだと、すぐに頼まれた操作を断ってしまう)
    await Promise.race([d.link.open(), waitFor(() => d.link.phase !== 'opening', 3000)]);
    if (d.link.connected) {
      renderMessageMode();
      return echo(t('draftWindowOpened'));
    }
    d.link.drop();
    if (state.cancel) {
      // C-g でやめた。書き始めたばかりなら、作成ウィンドウは Gmail の画面に残す (画面内の下書きと同じ)
      if (fresh) closeDraft();
      return echo(t('quit'));
    }
    watchWindowDraft(false);
    openDraftPane(d);
    echo(t(d.editor.isConnected ? 'draftWindowFailed' : 'composeGone'), 'exm-warn');
  }

  // 書きかけがあるときの w / a / A / f。ウィンドウが開いていれば手前に出す。閉じていれば、w は続きの文で開き直し、
  // 返信と転送は Gmail の「下書き」に保存してから始める (保存できなければ開き直して、わけを知らせる)。
  // 続ける下書きがなければ真 (新しく書き始めてよい)
  async function resumeWindowDraft(d, kind) {
    if (d.link.connected) {
      d.link.focus();
      echo(t('draftWindowFocused'));
      return false;
    }
    if (d.link.phase === 'opening' || tabBusy()) return false;
    if (!d.editor.isConnected && !d.dirty) {
      closeDraft();
      return true;
    }
    if (kind !== 'new') {
      if (!state.rows[state.rowCur]) return false; // 返信するメールがないのに、書きかけを片づけない
      const reason = await stashWindowDraft(d);
      if (!reason) return true;
      if (state.draft !== d || !state.on) return false;
      d.note = reason;
    }
    state.opening = true;
    state.cancel = false;
    try {
      await openDraftWindow(d);
    } finally {
      state.opening = false;
      state.cancel = false;
    }
    return false;
  }

  // 専用ウィンドウから頼まれた操作 (draft-link.js から、1 つずつ)
  async function windowOp(d, op) {
    state.cancel = false;
    // 拡張機能を入れ直した後などで、専用ウィンドウの方が新しい
    const known = ['attach', 'complete', 'save', 'back', 'send', 'kill', 'saveExit'];
    if (!known.includes(op.kind)) return { ok: false, reason: 'outdated' };
    const outcome = async () => {
      if (op.kind === 'complete') {
        const cands = await gmailSuggest(d.root, op.token);
        releaseFocus(d);
        return cands ? { ok: true, cands } : { ok: false, reason: 'noButton' };
      }
      if (op.kind === 'attach') {
        const reason = await attachFiles(d, op.files);
        releaseFocus(d);
        return { ok: !reason, reason };
      }
      if (op.kind === 'save') {
        const reason = await pushDraft(op.allow);
        return { ok: !reason, reason, images: d.images };
      }
      if (op.kind === 'back') {
        const reason = await writeBeforeLeaving(d, op.allow);
        return reason ? { ok: false, reason, images: d.images } : { ok: true, after: () => switchScreen(false) };
      }
      if (op.kind === 'send') echo(t('sending'));
      const said = t(DRAFT_DONE[op.kind]) + (op.kind === 'send' ? t('done') : ''); // 途中で更新されると引けない
      const r = await { send: sendDraft, kill: killDraft, saveExit: saveExitDraft }[op.kind](d, op.allow);
      if (r.ok) echo(said);
      return { ...r, images: d.images };
    };
    const r = await outcome();
    if (state.draft === d) tellFiles(); // 結果より先に届ける (付けたファイルの行を、打てるようになる前に入れられるように)
    // 送信ボタンを押した後の失敗は、手前にあるこのタブで知らせる。ほかの失敗は専用ウィンドウが知らせる
    if (r.pressed) pushed(r.reason);
    else if (!r.ok) {
      if (LEAVE_ANYWAY.includes(r.reason)) d.leaveAnyway = true;
      if (state.draft === d) echo('');
    }
    return r;
  }

  // Gmail の画面に戻る前に書き写す。戻ってよければ ''。書き写せないと伝えた後の 2 度目は、書き写せなくても戻る (文は残す)
  async function writeBeforeLeaving(d, allow = []) {
    const leave = d.leaveAnyway && !allow.length; // 進めてよいと答えた後の失敗は、初めての失敗
    const reason = unsaved(d) ? await pushDraft(allow) : '';
    return leave && LEAVE_ANYWAY.includes(reason) ? '' : reason;
  }

  // タブの側から Gmail の画面に戻る (`、Q、ツールバーのボタンなど)。同じメールを 2 か所で書かないように、
  // 専用ウィンドウを読み取り専用にして最新の文を受け取り、書き写してから閉じる。戻ってよければ真
  async function leaveWindowDraft(d) {
    const { link } = d;
    if (d.closing || !['attached', 'closed'].includes(link.phase)) return pushed('busy');
    const open = link.connected;
    if (open) await link.lock();
    const reason = await writeBeforeLeaving(d).catch((e) => {
      console.error('elecxmail:', e);
      return 'error';
    });
    if (reason) {
      if (open) link.unlock();
      return pushed(reason);
    }
    if (open) link.close();
    return true;
  }

  // 専用ウィンドウのない下書きを、Gmail の「下書き」に保存して片づける。できたら ''。できなければ文を残して、わけを返す
  async function stashWindowDraft(d) {
    d.closing = true; // 終わるまで、キーとクリックを止める
    try {
      const reason = unsaved(d) ? await pushDraft() : '';
      if (reason) return reason;
      return await closeCompose(d);
    } catch (e) {
      console.error('elecxmail:', e);
      return 'error';
    } finally {
      d.closing = false;
    }
  }

  // 専用ウィンドウが閉じられた。手が空いたら、C-c C-z と同じく保存して閉じる (次の w や a を新しく始められるように)
  async function keepWindowDraft(d) {
    const mine = () => state.draft === d && d.link?.phase === 'closed' && state.on && alive();
    while (mine() && (tabBusy() || notReady(d) === 'uploading')) await sleep(500);
    if (!mine()) return;
    // 何も書いていなければ、黙って片づける (途中で拡張機能が更新されると t() で引けないので、文言は先に取っておく)
    const said = d.text !== d.first && d.editor.isConnected ? t('draftWindowClosed') : '';
    const reason = await stashWindowDraft(d);
    if (!reason) return echo(said);
    if (!mine()) return;
    pushed(reason);
    d.note = reason; // 次に開いたときにも知らせる
  }

  // 専用ウィンドウの下書きがある間だけ見張る: 書き写していない文があるのにタブを閉じる、拡張機能が更新される
  // (更新すると専用ウィンドウは閉じるが、Port の切断は届かない)
  let watching = 0;
  let leftoverText = ''; // 更新された後は t() で文言を引けないので、先に取っておく
  const askLeave = (e) => state.draft?.dirty && e.preventDefault();
  const endWatch = () => {
    if (alive()) chrome.runtime.sendMessage({ type: 'exm-draft-end' }).catch(() => {});
  };
  function watchWindowDraft(on) {
    if (on === !!watching) return;
    clearInterval(watching);
    watching = 0;
    for (const [type, fn] of [['beforeunload', askLeave], ['pagehide', endWatch]]) (on ? addEventListener : removeEventListener)(type, fn);
    if (!on) return endWatch();
    watching = setInterval(() => {
      // 隠れている間はタイマーが遅く、書き写しに時間がかかるので、見えるまで待つ
      if (!alive() && !document.hidden) retire();
    }, 1000);
  }

  const showLeftover = (on) => {
    state.on = on;
    html.classList.toggle('exm-on', on);
  };

  // 拡張機能が更新・再読み込みされた。書きかけの下書きを Gmail の作成ウィンドウへ書き写してから、画面を片づける
  let retired = false;
  let leftover = false; // 書き写せなかった文を出しているか
  async function retire() {
    const d = state.draft;
    // Gmail の作成ウィンドウを使っている途中なら、終わるのを待つ (見張りがまた呼ぶ)
    if (retired || (d && (tabBusy() || d.sending || windowRunning()))) return;
    retired = true;
    clearInterval(watching);
    // Gmail の画面では、利用者が作成ウィンドウを直しているかもしれないので、書き写さずに文を見せる
    const reason = !d?.dirty ? '' : !state.on ? 'gmail' : await pushDraft().catch(() => 'error');
    if (reason) {
      // 書き写せなかった文は、ほかのどこにも残っていない。コピーできるように出しておく
      const ta = h('textarea', { class: 'exm-draft', readonly: '' });
      ta.value = d.link ? d.text : d.ta.value;
      ui.message.buf.replaceChildren(ta);
      d.ta = ta;
      addEventListener('beforeunload', askLeave);
      state.view = 'draft';
      leftover = true;
      showLeftover(true);
      echo(leftoverText, 'exm-warn');
      ta.setSelectionRange(0, 0); // 末尾ではなく先頭から見せる
      return ta.focus();
    }
    removeEventListener('beforeunload', askLeave);
    observer.disconnect();
    endListWait();
    ui?.root.remove();
    ui?.pill.remove();
    helpWin?.close();
    html.classList.remove('exm-on', 'exm-drafting', 'exm-driving');
    state.on = false;
  }

  // ---------- 下書きでの補完 (TAB) ----------
  //  Wanderlust と同じく、To / Cc / Bcc の行では宛先を、行頭では項目名を補完する。
  //  候補が 1 つならそのまま入れ、複数なら右上の欄に *Completions* を出す。続けて TAB で候補を順に入れ、Enter で決める。
  //  宛先の候補は、裏に置いた Gmail の作成ウィンドウの宛先欄に文字を送り、Gmail が出す候補 (連絡先) を読む。

  // 右上の欄に候補の一覧を出す (completer の show)
  function renderCompletions(c) {
    const { buf, mode } = ui.summary;
    buf.replaceChildren(
      h('div', { class: 'exm-line exm-dim' }, t('completionsTitle')),
      ...c.cands.map((x, i) =>
        h('div', { class: `exm-line${i === c.idx ? ' exm-cur' : ''}`, 'data-ci': i }, span('exm-num', `${String(i + 1).padStart(2)} `), x),
      ),
    );
    scrollCur(buf);
    modeline(mode, 'Completion List', '*Completions*', false);
  }

  // 下書きの start..end を text に置き換える (元に戻す (Ctrl+Z) の履歴にも残るように、入力として入れる)
  function replaceRange(start, end, text) {
    // 空の範囲を消すことはない (execCommand('delete') は、選択が空だと前の 1 文字を消してしまう)
    if (start === end && !text) return;
    const ta = state.draft.ta;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return;
    ta.setRangeText(text, start, end, 'end');
    ta.dispatchEvent(new Event('input'));
  }

  // 画面内で書いている下書き (exmMinibuffer の draft)。専用ウィンドウの下書きは、そのウィンドウの M-x で変える
  function paneDraft() {
    const d = state.view === 'draft' && state.draft;
    if (!d || d.link || !d.ta?.isConnected) return null;
    const { ta } = d;
    const go = (p) => {
      ta.setSelectionRange(p, p);
      exmEdit.reveal(ta);
    };
    return { ta, plain: d.plain, busy: ta.readOnly || d.busy || d.sending || d.completing, put: replaceRange, go };
  }

  // Gmail に宛先の候補を聞く
  async function gmailSuggest(root, token) {
    let input = root.querySelector('div[name="to"] input');
    if (input && !shown(input)) {
      const opener = root.querySelector('.aoD.hl');
      if (opener) {
        press(opener);
        await sleep(200);
      }
      input = root.querySelector('div[name="to"] input');
    }
    const lb = input && document.getElementById(input.getAttribute('aria-controls') || '');
    if (!lb) return null;
    const read = () =>
      [...lb.querySelectorAll('[role="option"]')].map((o) => ({
        name: o.querySelector('.aL8')?.textContent.trim() || '',
        email: o.querySelector('.agM')?.textContent.trim() || '',
      }));
    const sig = () => read().map((x) => x.email).join('|');
    const before = input.getAttribute('aria-expanded') === 'true' ? sig() : '';
    const key = (type, k) => {
      const e = new KeyboardEvent(type, { key: k, bubbles: true });
      ownKeys.add(e);
      input.dispatchEvent(e);
    };
    const last = token.slice(-1);
    input.value = token;
    key('keydown', last);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: last }));
    key('keyup', last);
    // 候補が出て、0.3 秒変わらなくなるまで待つ (長くても 2.5 秒)
    let got = [];
    for (let prev = '', same = 0, end = Date.now() + 2500; Date.now() < end; ) {
      await sleep(100);
      const now = input.getAttribute('aria-expanded') === 'true' ? sig() : '';
      if (now && now !== before && now === prev) {
        if (++same >= 3) break;
      } else same = 0;
      prev = now;
    }
    if (input.getAttribute('aria-expanded') === 'true') got = read().filter((x) => x.email.includes('@'));
    // 宛先欄に打った文字は消す (宛先として残さない)。空にすると候補も閉じる。
    // Esc は送らない (Gmail では作成ウィンドウが閉じてしまう)
    input.value = '';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    return got;
  }

  // 下書きの補完。候補の一覧は d.list に覚えておき、サマリを描き直すときも一覧のままにする
  const draftCompleter = (d) =>
    exmDraft.completer({
      ta: d.ta,
      replace: (s, e, text) => {
        const why = exmDraft.damage(d.ta.value, s, e, text, d.plain);
        if (why) echo(t(why), 'exm-warn');
        else replaceRange(s, e, text);
      },
      suggest: async (token) => {
        d.completing = true;
        try {
          const got = await gmailSuggest(d.root, token);
          if (!got) echo(t('noButton'), 'exm-warn');
          return got;
        } finally {
          d.completing = false;
        }
      },
      show: (list) => {
        d.list = list;
        renderSummary();
      },
      echo,
      t,
      alive: () => state.draft === d,
      asking: () => !!state.mini,
    });

  // 下書きバッファの Emacs 風のキー: C-c C-c 送信、C-c C-k 破棄、C-c C-z 保存して閉じる、C-x C-s 保存
  function draftKey(e) {
    e.stopPropagation();
    if (e.isComposing) return;
    const d = state.draft;
    // 書き写しや送信の途中は打てないようにする (打った文字が裏の Gmail の欄に入ったり、書き写した内容とずれたりしないように)
    if (d.busy || d.sending) {
      if (!exmKeys.isModifier(e)) e.preventDefault();
      return;
    }
    const name = exmKeyName(e);
    if (d.comp.key(e, name)) return;
    if (repeatResize(e, 'message', d)) return e.preventDefault();
    // テキストを選んでいるときの Ctrl+C / Ctrl+X は、ふつうのコピー・切り取りにする
    if (!d.seq.length && (name === 'C-c' || name === 'C-x') && d.ta.selectionStart !== d.ta.selectionEnd) return;
    runKeymap(e, EXM_KEYMAP.draft, d, { where: 'message' });
  }

  // キーを受けるところにフォーカスを戻す。画面内の下書きを書いていれば下書き、ほかは端末風の画面。
  // ミニバッファの入力が終わったときにも使う (y / n のどちらで答えても、その後にできないことがあっても、続けて書けるように)
  function focusHome() {
    if (state.mini) return; // 聞いている途中 (欄の境目をドラッグしたとき)。フォーカスを移すと取り消しになる
    const ta = state.view === 'draft' && state.draft?.ta;
    (ta?.isConnected ? ta : ui.root).focus({ preventScroll: true });
  }

  // y / n で確かめる (exmMinibuffer)
  const ask = (question, yes, opts) => minibuffer.ask(question, yes, opts);

  function draftSend() {
    const d = state.draft;
    if (d.sending) return echo(t('draftBusy'), 'exm-warn');
    const files = publicFiles(d);
    const check = exmDraft.checkSend(d.ta.value, files, d.plain);
    if (check.error) return echo(t(...check.error), 'exm-warn');
    if (!pushed(notReady(d))) return; // 名前のまだ読めない添付は files にないので、Gmail の画面でも確かめる
    const go = async (allow) => {
      if (state.draft !== d || d.sending) return;
      state.cancel = false;
      d.sending = true;
      d.ta.readOnly = true;
      echo(t('sending'));
      const said = t('sending') + t('done'); // 途中で拡張機能が更新されると引けない
      let r;
      try {
        r = await sendDraft(d, allow);
      } finally {
        d.sending = false;
        d.ta.readOnly = false;
        if (state.draft === d && state.view === 'draft') d.ta.focus({ preventScroll: true });
      }
      if (pushedOrAsk(d, r.reason, go, allow, r.name)) echo(said);
    };
    ask(`${t('askSend')} → ${check.to}${exmDraft.filesNote(t, files, d.ta.value)}`, () => go());
  }

  // pushed と同じ。ただし、聞いてから進めてよいものは聞いて、y なら again(進めてよいわけ) でやり直す
  function pushedOrAsk(d, reason, again, allow = [], name = '') {
    const question = exmDraft.question(t, reason, d.images);
    if (!question) return pushed(reason, name);
    const no = () => pushed(reason);
    ask(question, () => again([...allow, reason]), { onNo: no, onCancel: no });
    return false;
  }

  // 画面内の下書きにファイルを付ける
  async function draftAttach(d, files) {
    if (!files.length || state.draft !== d || state.mini) return;
    if (d.busy || d.sending) return pushed('busy');
    d.busy = true; // 付くまで打てない (Gmail が、作成ウィンドウにフォーカスを移すことがある)
    d.ta.readOnly = true;
    d.comp.close();
    dropKeys();
    echo(t('attaching'));
    const said = t('attached', String(files.length)); // 途中で拡張機能が更新されると引けない
    const pos = d.ta.selectionStart;
    let reason = 'error';
    try {
      reason = await attachFiles(d, files);
    } finally {
      d.busy = false;
      d.ta.readOnly = false;
      if (state.draft === d && state.view === 'draft') {
        d.ta.focus({ preventScroll: true });
        placeTags(d, reason ? null : pos);
        renderDraftMode();
      }
    }
    if (pushed(reason)) echo(said);
  }

  function draftKill() {
    ask(t('askKill'), () => {
      if (state.draft && pushed(killDraft(state.draft).reason)) echo(t('draftKilled'));
    }, { full: true });
  }

  async function draftSave(allow) {
    const d = state.draft;
    if (pushedOrAsk(d, await pushDraft(allow), draftSave, allow)) echo(t('draftSaved'));
  }

  async function draftSaveExit(allow) {
    const d = state.draft;
    if (d.sending) return echo(t('draftBusy'), 'exm-warn');
    d.sending = true; // 閉じるまで打てない (送信の途中と同じ扱い)
    d.ta.readOnly = true;
    const said = t('draftSaved'); // 途中で拡張機能が更新されると引けない
    let r;
    try {
      r = await saveExitDraft(d, allow);
    } finally {
      d.sending = false;
      if (d.ta.isConnected) d.ta.readOnly = false;
    }
    if (pushedOrAsk(d, r.reason, draftSaveExit, allow)) echo(said);
  }

  // 送信・破棄・保存して閉じる。画面内の下書きと専用ウィンドウの下書きで同じ。
  // { ok, reason: できなかったわけ (exmDraft.FAILED), pressed: 送信ボタンを押した後か } を返し、できたら下書きを閉じる
  const DRAFT_DONE = { send: 'sending', kill: 'draftKilled', saveExit: 'draftSaved' };

  // 添付のために、まだ送れないわけ。なければ ''。これから外すものは数えない
  function notReady(d) {
    if (!d.root.isConnected) return '';
    const cut = cutFiles(d).map((f) => f.chip);
    const has = (sel) => chipsOf(d.root).some((c) => !cut.includes(c) && c.querySelector(sel));
    return has(UPLOADING) ? 'uploading' : has(BLOCKED) ? 'blocked' : '';
  }

  async function sendDraft(d, allow) {
    const bad = d.root.isConnected && exmDraft.tagTrouble(draftText(d), scanFiles(d), d.plain);
    if (bad) return { ok: false, ...bad };
    const reason = notReady(d) || (await pushDraft(allow));
    if (reason) return { ok: false, reason };
    await sleep(300);
    if (cutFiles(d).length) return { ok: false, reason: 'notDetached' }; // 外したはずのファイルを送らない
    const btn = findUp(d.editor, '.T-I.aoO[role="button"]');
    if (!btn) return { ok: false, reason: 'noButton' };
    press(btn);
    const gone = await waitFor(() => !d.editor.isConnected || !shown(d.editor), 10000);
    // 宛先の誤りなどで送れなかった (Gmail のダイアログが出ている)
    if (!gone) return { ok: false, reason: 'sendFailed', pressed: true };
    if (state.draft === d) closeDraft();
    return { ok: true };
  }

  function killDraft(d) {
    const btn = findUp(d.editor, '.oh[role="button"]');
    if (d.editor.isConnected && !btn) return { ok: false, reason: 'noButton' };
    if (btn) press(btn);
    closeDraft();
    return { ok: true };
  }

  async function saveExitDraft(d, allow) {
    const reason = (await pushDraft(allow)) || (await closeCompose(d));
    return { ok: !reason, reason };
  }

  // 書き写した作成ウィンドウを閉じて (Gmail の「下書き」に残る)、下書きを片づける。できたら ''
  async function closeCompose(d) {
    const dialog = d.editor.isConnected && d.root.closest('[role="dialog"]'); // インラインの返信には閉じるボタンがない。Gmail が保存する
    if (notReady(d) === 'uploading') return 'uploading'; // 途中で閉じると、付かないことがある
    if (dialog) {
      state.cancel = false; // 前の C-g で、閉じ終わるのを待たずに進まないように
      await sleep(300);
      const close = dialog.querySelector('.Ha');
      if (!close) return 'noButton';
      press(close);
      await waitFor(() => !d.editor.isConnected || !shown(d.editor), 3000);
    }
    if (state.draft === d) closeDraft();
    return '';
  }

  // 返信・全員に返信・転送。スレッドを開いてから、下の返信ボタンを押す
  // kind: reply | replyAll | forward。cite が真なら引用付きの返信 (Gmail の返信ボタンを押して、畳まれた引用を開く)
  function replyAction(kind, cite = false) {
    openDraft(async () => {
      const r = state.rows[state.rowCur];
      if (!r) return false;
      if (!isShown()) displayCurrent();
      // 前に開いていたスレッドの返信ボタンを押さないように、この行のスレッドが開くのを待つ
      if (!(await waitFor(() => threadIs(r)))) {
        echo(t('threadNotOpen'), 'exm-warn');
        return false;
      }
      const btn = await waitFor(() => {
        const scope = firstShown('h2.hP')?.closest('[role="main"]');
        if (!threadIs(r)) return null;
        const buttons = [...(scope || document).querySelectorAll('.ams')].filter(shown);
        // 返信のボタンが並んでいるのに目当てのもの (宛先が 1 人のときの「全員に返信」など) がなければ、待たずにあきらめる
        return buttons.find((e) => isLabel(e, kind)) || (buttons.length ? 'missing' : null);
      });
      if (!btn || btn === 'missing') {
        echo(t('noButton'), 'exm-warn');
        return false;
      }
      press(btn);
      if (!settings.draftBuffer) popout();
    }, cite ? 'cite' : kind);
  }

  // インラインの入力欄を作成ウィンドウに移す (Gmail の「返信をポップアウト」を押す)
  async function popout() {
    const sb = await waitFor(() => [...document.querySelectorAll('td.I5 .SB[role="button"]')].find((b) => b.offsetWidth));
    if (sb) press(sb);
  }

  // m f: * の行をまとめて 1 通で転送する (Wanderlust と同じ)。チェックを入れて、ツールバーの「その他」→「添付ファイルとして転送」を選ぶ。
  // メールは 1 行ごとに .eml で付く。分割表示でない Gmail では、一覧に戻って行い、下書きを開き終えてから元のメールに戻る
  async function forwardTargets() {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    if (!hasTargets()) return;
    const stars = () => state.rows.filter((r) => markOf(r) === '*').map((r) => r.id);
    const count = [...state.marks.values()].filter((m) => m.mark === '*').length;
    const back = parseHash().thread ? location.hash : '';
    let editor = null;
    await openDraft(async () => {
      refresh(); // 行の ID が変わっていれば、印を移しておく
      const folder = state.listFolder;
      const ids = stars();
      const fail = (why) => {
        echo(why, 'exm-warn');
        return false;
      };
      // 一覧からなくなった行を、黙って抜かない (その印は refresh で消えるので、もう一度押せば残りを転送できる)
      if (ids.length < count) return fail(ids.length ? t('targetsHidden', String(count - ids.length)) : t('targetsGone'));
      echo(t('forwarding', String(ids.length)));
      let res;
      setBusy(true);
      try {
        if (back) holdOpen();
        await showList();
        res = parseHash().folder === folder ? await onChecked(ids, async () => ((editor = await forwardChecked(ids)), typeof editor === 'object' && editor ? true : editor), { stay: true }) : { reason: t('noTarget') };
      } finally {
        setBusy(false); // state.cancel は残す (openDraftNow が見て、下書きを開かずにやめる)
      }
      if (res.cancelled) {
        echo(t('quit'));
        return false;
      }
      if (res.reason) return fail(res.reason);
      for (const id of ids) if (state.marks.get(id)?.mark === '*') state.marks.delete(id);
      refresh();
      renderSummary();
      if (!settings.draftBuffer) clearEcho(); // 下書きバッファを使うときは、openDraftNow が知らせる
    }, 'forward');
    backTo(back);
    // 下書きバッファを使わないときは、Gmail の作成ウィンドウで書く。フォーカスを端末風の画面から戻す
    if (!settings.draftBuffer && editor?.isConnected) editor.focus();
  }

  // チェックした行を「添付ファイルとして転送」して、開いた作成ウィンドウの本文の欄を返す。C-g なら null、だめなら理由の文言。
  // 待ちきれなくても、C-g でやめても、作成ウィンドウは後から出ることがある。popping に残して、次の下書きと取り違えないようにする
  async function forwardChecked(ids) {
    const item = (m) => [...m.querySelectorAll('[role="menuitem"]')].find((i) => shown(i) && isLabel(i, 'forwardAttached') && i.getAttribute('aria-disabled') !== 'true');
    const got = await openMoreMenu(item);
    if (!got || typeof got === 'string') return got === null ? null : got || t('noForwardItem');
    const hit = await waitFor(() => item(got.menu), 1000);
    if (!hit) return state.cancel ? null : t('noForwardItem');
    if (!sameChecked(ids)) return t('checkMismatch');
    const alerts = () => shownDialogs().filter((d) => d.getAttribute('role') === 'alertdialog');
    const before = new Set(alerts());
    const ms = Math.min(30000, 10000 + ids.length * 1000);
    const pop = (popping = { inline: null, before: editors(), end: Date.now() + ms });
    pressAt(hit);
    // Gmail が断ったとき (大きすぎるなど) は、待たずに見せる
    const alert = () => alerts().find((d) => !before.has(d));
    await waitFor(() => popped(pop) || alert(), ms);
    const editor = popped(pop);
    if (editor && !state.cancel) {
      popping = null;
      return editor;
    }
    if (!alert()) pop.end = Date.now() + 15000; // 後から出るものを、次の下書きを始めるときに待つ
    if (state.cancel) return null;
    if (!alert()) return t('composeNotOpened');
    popping = null;
    return alert().textContent.trim().slice(0, 200) || t('composeNotOpened');
  }

  function compose() {
    openDraft(() => {
      const btn = firstShown('.T-I.T-I-KE') || document.querySelector('.T-I.T-I-KE');
      if (btn) press(btn);
      else {
        echo(t('noButton'), 'exm-warn');
        return false;
      }
    }, 'new');
  }

  // E: 「下書き」の一覧では、保存した下書きの続きを書く (Wanderlust の E と同じ)。ほかの一覧では、スレッドを展開する。
  // 行を押すと Gmail が作成ウィンドウで開く。返信の下書きはスレッドの中に入力欄が出るので、返信と同じく作成ウィンドウに移す
  function expandOrReedit() {
    if (state.listFolder !== '#drafts') return expandAll();
    if (state.focus === 'folder') return echo(t('summaryOnly'), 'exm-warn');
    openDraft(async () => {
      const r = state.rows[state.rowCur];
      await showList();
      if (state.cancel) {
        echo(t('quit'));
        return false;
      }
      const el = r && findRowEl(r.id);
      if (!el || !shown(el)) {
        echo(t('noTarget'), 'exm-warn');
        return false;
      }
      press(el.querySelector('td.xY') || el);
    }, 'reedit');
  }

  // s: Gmail の「更新」を押す。メールを開いている間は、分割表示でもツールバーがメール用に替わってボタンが隠れるが、
  // 隠れたボタンを押しても Gmail は更新し、メールは開いたまま (実際の Gmail で確かめた)。
  // フォルダを移ると、前の一覧のボタンも隠れて残る。それを押しても更新しない (これも確かめた) ので、今の一覧のものだけを押す。
  // ボタンがなければ、今のフォルダのリンクを押す (これも更新になる)。ただし、2 ページ目からの一覧は 1 ページ目に戻るので押さない
  function sync() {
    const hash = parseHash();
    if (hash.thread && !visibleRowEls().length) return syncFromMail();
    const btns = [...document.querySelectorAll('.G-atb .T-I.nu')];
    const main = firstShown('[role="main"]');
    const link = () =>
      state.listPage > 1 || hash.thread
        ? null
        : [...document.querySelectorAll('.aeN .TO a[href*="#"]')].find((a) => a.getAttribute('href').replace(/^[^#]*/, '') === state.listFolder);
    const el = btns.find(shown) || btns.find((b) => shown(b.closest('.G-atb'))) || btns.find((b) => main?.contains(b)) || link();
    refresh(true); // 端末風の画面も、今の Gmail の画面から読み直す
    if (el) {
      press(el);
      progress(t('syncing'), listReady(state.listFolder));
    } else echo(t('syncFailed'), 'exm-warn');
  }

  // 分割表示でない Gmail でメールを開いていると、一覧は隠れて、そのボタンは効かない。一覧に戻って更新し、メールに戻る (flagRows と同じ)
  async function syncFromMail() {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    const back = location.hash;
    let btn = null;
    let cancelled = false;
    setBusy(true);
    state.cancel = false;
    echo(t('syncing'));
    try {
      holdOpen();
      await showList();
      btn = !state.cancel && parseHash().folder === state.listFolder && firstShown('.G-atb .T-I.nu');
      if (btn) {
        const ids = () => visibleRowEls().map((el) => rowIds(el).id).join('|');
        const before = ids();
        const at = Date.now();
        press(btn);
        await waitFor(() => ids() !== before || Date.now() - at > 1500, 3000);
      }
      cancelled = state.cancel;
    } finally {
      setBusy(false);
      state.cancel = false;
    }
    refresh(true); // 一覧が見えているうちに読み直す
    backTo(back);
    if (cancelled) echo(t('quit'));
    else if (btn) echo(t('syncing') + t('done'));
    else echo(t('syncFailed'), 'exm-warn');
  }

  function undo() {
    const link = document.getElementById('link_undo');
    if (link && shown(link)) {
      press(link);
      echo(t('undone'));
    } else echo(t('nothingToUndo'));
  }

  // E: スレッドのメールをすべて展開する。もうすべて展開してあれば、折りたたむ
  // (Gmail のボタンは「すべて展開」と「すべて折りたたむ」が入れ替わる。折りたたんでも、最後の 1 通は開いたまま。1 通だけならどちらもない)
  function expandAll() {
    const button = (key) => [...document.querySelectorAll('[role="main"] [aria-label], [role="main"] [data-tooltip]')].find((e) => shown(e) && isLabel(e, key));
    const raw = !!state.source?.raw;
    leaveRaw(); // 原文を出したままだと、展開しても見えない
    const btn = button('expandAll') || (!raw && button('collapseAll')); // 原文からは、メールに戻るだけで折りたたまない
    if (btn) {
      clearEcho();
      return press(btn);
    }
    if (raw) return;
    const th = readThread();
    if (!th) return echo(t('noThread'), 'exm-warn');
    if (th.messages.some((m) => m.body == null)) return echo(t('noButton'), 'exm-warn');
    echo(t(th.messages.length > 1 ? 'allExpanded' : 'oneMessage'));
  }

  function page(delta) {
    const folder = state.listFolder;
    const p = state.listPage;
    const next = Math.max(1, p + delta);
    if (next === p) return echo(t('firstPage'));
    if (delta > 0 && state.lastPage) return echo(t('lastPage'));
    // 印は、表示しているページの行に付けたもの。ページを移る前に実行するか捨てる
    leaveFolder(() => {
      state.rowCur = 0;
      state.shownId = '';
      location.hash = next === 1 ? folder : `${folder}/p${next}`;
    });
  }

  // ---------- ミニバッファ (エコー欄での入力) ----------

  let minibuffer = null; // 入力と確認 (keymap.js の exmMinibuffer)。エコー欄ができたら作る (setOn)
  const prompt = (label, opts) => minibuffer.prompt(label, opts);

  function gotoFolder() {
    const names = state.folders.map((f) => f.name);
    prompt(t('promptFolder'), {
      complete(v) {
        const c = names.filter((n) => n.toLowerCase().startsWith(v.toLowerCase()));
        if (!c.length) return { value: v };
        const p = exmCommonPrefix(c);
        return { value: p.length > v.length ? p : v, hint: c.slice(0, 8).join('  ') };
      },
      onDone(v) {
        if (!v) return;
        const lc = v.toLowerCase();
        const f =
          state.folders.find((x) => x.name.toLowerCase() === lc) ||
          state.folders.find((x) => x.name.toLowerCase().startsWith(lc)) ||
          state.folders.find((x) => x.name.toLowerCase().includes(lc));
        if (f) {
          state.folderCur = state.folders.indexOf(f);
          openFolder(f);
        } else echo(t('noFolder', v), 'exm-warn');
      },
    });
  }

  function search() {
    prompt(t('promptSearch'), {
      onDone(v) {
        if (!v) return;
        leaveFolder(() => {
          state.focus = 'summary';
          state.rowCur = 0;
          state.shownId = '';
          location.hash = `#search/${encodeURIComponent(v)}`;
          progress(t('searching', v), listReady(parseHash().folder));
        });
      },
    });
  }

  // ---------- キー操作 ----------
  //  キーとコマンドの対応は help-keys.js の EXM_KEYMAP (Emacs のキーマップと同じ木)。ここはコマンドの中身。
  //  コマンドは { arg (C-u の引数。なければ null), where (いまいる欄), holder (キーの状態を覚えているところ) } を受け取る

  // 欄の大きさを変えて、続けて { } ^ だけで変えられるようにする (C-x } } } のように)
  const resizeCommand =
    (key) =>
    ({ where, holder }) => {
      holder.resizeRepeat = true;
      resizePane(key, where);
    };

  const COMMANDS = {
    down: ({ arg }) => moveCursor(arg ?? 1),
    up: ({ arg }) => moveCursor(-(arg ?? 1)),
    // M-< / M->: 一覧 (サマリでは今のページ) の端の行へ。メールは開かない
    'first-line': () => moveCursor(-Infinity),
    'last-line': () => moveCursor(Infinity),
    next: () => (state.focus === 'folder' ? moveCursor(1) : nextMessage(1, false)),
    prev: () => (state.focus === 'folder' ? moveCursor(-1) : nextMessage(-1, false)),
    'next-unread': () => (state.focus === 'folder' ? nextUnreadFolder(1) : nextMessage(1, true)),
    'prev-unread': () => (state.focus === 'folder' ? nextUnreadFolder(-1) : nextMessage(-1, true)),
    space: () => (state.focus === 'folder' ? openFolder() : space()),
    enter: ({ arg }) => (state.focus === 'folder' ? openFolder() : isReadable() ? ui.message.buf.scrollBy({ top: lineHeight() * (arg ?? 1) }) : showCurrent()),
    scroll: () => scrollMessage(1),
    'scroll-back': () => scrollMessage(-1),
    'line-back': ({ arg }) => lineBack(arg ?? 1),
    top: () => (ui.message.buf.scrollTop = 0),
    bottom: () => (ui.message.buf.scrollTop = ui.message.buf.scrollHeight),
    'other-pane': () => {
      state.focus = state.focus === 'folder' ? 'summary' : 'folder';
      showFolders(state.focus === 'folder' || !state.noFolders);
      refresh(true);
    },
    folders: () => {
      if (closeRaw()) return; // 原文を閉じる (Wanderlust と同じ)
      quitRawLoad(); // フォルダ欄へ移った後から、原文を出さない
      state.focus = 'folder';
      showFolders(true);
      if (!visibleRowEls().length) showList(); // 分割表示でない Gmail ではスレッドを閉じて一覧に戻る (同じページへ)
      else if (parseHash().thread) location.hash = listHash();
      refresh(true);
    },
    'goto-folder': gotoFolder,
    'toggle-folders': toggleFolders,
    search,
    'prev-page': () => page(-1),
    'next-page': () => page(1),
    sync,
    write: compose,
    // C-u a / C-u A は全員に返信 (Wanderlust と同じ)
    reply: ({ arg }) => replyAction(arg == null ? 'reply' : 'replyAll'),
    'reply-cite': ({ arg }) => replyAction(arg == null ? 'reply' : 'replyAll', true),
    forward: () => (state.focus === 'folder' ? firstUnreadFolder() : replyAction('forward')),
    'mark-delete': () => setMark('d'),
    'mark-archive': () => setMark('o', '#all'),
    'mark-refile': () => askRefile((dest, o) => setMark('o', dest, o)),
    'mark-copy': () => askRefile((dest, o) => setMark('O', dest, o), { mark: 'O' }),
    'mark-refile-prev': () => markPrev('o'),
    'mark-copy-prev': () => markPrev('O'),
    'label-edit': labelEdit,
    'mark-target': () => setMark('*'),
    snooze: snoozeNow,
    'mark-snooze': markSnooze,
    exec: execMarks,
    unmark,
    'unmark-all': unmarkAll,
    'target-delete': () => markTargets('d'),
    'target-archive': () => markTargets('o', '#all'),
    'target-refile': () => hasTargets() && askRefile((dest, o) => markTargets('o', dest, o), { here: false }),
    'target-copy': () => hasTargets() && askRefile((dest, o) => markTargets('O', dest, o), { here: false, mark: 'O' }),
    'target-snooze': () => {
      const refused = markRefused('z');
      if (refused) return echo(refused, 'exm-warn');
      if (hasTargets()) askSnooze((when) => markTargets('z', when), { here: false });
    },
    'target-unread': () => flagTargets('unread'),
    'target-read': () => flagTargets('read'),
    'target-star': ({ arg }) => flagTargets(arg == null ? 'star' : 'unstar'),
    'target-forward': forwardTargets,
    'target-clear': clearMarks,
    'target-all': targetAll,
    'target-match': targetMatch,
    'toggle-unread': () => rowAction('toggleUnread'),
    'mark-read': markRead,
    'read-all': readAll,
    star: () => rowAction('star'),
    expand: expandOrReedit,
    format: toggleFormat,
    full: showFull,
    'save-part': ({ arg }) => savePart(arg),
    'view-part': ({ arg }) => viewPart(arg),
    'toggle-all-headers': toggleAllHeaders,
    raw: ({ arg }) => toggleRaw(arg),
    undo,
    help: renderHelp,
    'execute-command': () => minibuffer.executeCommand(),
    'help-window': helpWindow,
    options: () => alive() && chrome.runtime.sendMessage({ type: 'exm-options' }).catch(() => {}),
    'gmail-settings': gmailSettings,
    hide: () => setOn(false),
    widen: resizeCommand('}'),
    narrow: resizeCommand('{'),
    taller: resizeCommand('^'),
    quit: quitCommand,
    // 下書きバッファ
    send: () => draftSend(),
    attach: () => {
      const d = state.draft;
      exmDraft.pickFiles((files) => draftAttach(d, files));
    },
    kill: () => draftKill(),
    'save-exit': () => draftSaveExit(),
    save: () => draftSave(),
    'back-to-gmail': () => setOn(false), // 下書きを書き写して Gmail の画面に戻る
    complete: () => state.draft.comp.complete(),
    ignore: () => {},
  };

  // サマリの行 (カーソルのメールや印) に使うコマンド。フォルダ欄では使わない (m の続きも)
  const SUMMARY_ONLY = new Set([
    ...['reply', 'reply-cite', 'exec', 'unmark', 'unmark-all', 'toggle-unread', 'mark-read', 'read-all', 'star', 'snooze'],
    ...['mark-delete', 'mark-refile', 'mark-copy', 'mark-archive', 'mark-target', 'mark-snooze', 'label-edit', 'mark-refile-prev', 'mark-copy-prev'],
  ]);
  const summaryOnly = (entry) =>
    state.focus === 'folder' && (entry === EXM_KEYMAP.summary.m || SUMMARY_ONLY.has(entry)) ? t('summaryOnly') : '';

  // Emacs の癖で押しがちな Ctrl キーのうち、ブラウザが別の画面を開くもの (C-u ソースの表示、C-s 保存、C-p 印刷、
  // C-o ファイルを開く、C-d ブックマーク、C-h 履歴、C-j ダウンロード)。割り当てがなくてもブラウザには渡さない
  const BROWSER_CTRL = new Set(['u', 's', 'p', 'o', 'd', 'h', 'j']);
  const browserCtrl = (e) => e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && BROWSER_CTRL.has(e.key.toLowerCase());

  // キーマップ map を、押したキーでたどってコマンドを動かす (keymap.js)。holder は state か下書き。refuse(entry) が文言を返したら、そのキーは使わない
  const runKeymap = (e, map, holder, { where, refuse } = {}) =>
    exmKeys.run(e, map, holder, {
      name: exmKeyName(e),
      echo,
      t,
      refuse,
      block: browserCtrl,
      undefinedKey: (seq) => echo(t('undefinedKey', seq), 'exm-warn'),
      exec: (cmd, arg) => {
        clearEcho();
        COMMANDS[cmd]({ arg, where, holder });
      },
    });

  // 要素か。キーの一覧の別ウィンドウの要素は別のウィンドウの Element なので、instanceof Element では見分けられない
  const isElement = (el) => el?.nodeType === Node.ELEMENT_NODE;

  // Gmail 自身のダイアログの中か (作成ウィンドウと、端末風の画面の中は除く)
  const gmailDialog = (el) =>
    isElement(el) &&
    !ui?.root.contains(el) &&
    !!el.closest('[role="dialog"]:not(:has(input[name="subjectbox"])), [role="alertdialog"]');

  const editing = (el) => isElement(el) && !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

  function onKeydown(e) {
    lastKeyAt = Date.now();
    // 拡張機能を更新・再読み込みしたあとに残った古いスクリプトは、画面を片づけて何もしない
    if (ownKeys.has(e)) return; // Gmail のメニューへ自分で送ったキー
    if (!alive()) {
      const wasLeft = leftover;
      retire();
      if (state.on && state.draft && !leftover && !state.mini) {
        // 書き写している途中。フォーカスは作成ウィンドウにあるので、打った文字がメールに入らないようにする
        if (!exmKeys.isModifier(e)) e.preventDefault();
        e.stopImmediatePropagation();
      } else if (wasLeft && e.key === '`' && (!editing(e.target) || ui.root.contains(e.target))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showLeftover(!state.on);
        // 残した文はコピーできればよいので、ほかのキーは Gmail のショートカットに渡さないだけ
      } else if (leftover && state.on) e.stopImmediatePropagation();
      return;
    }
    // 印を実行している途中は、ほかの操作をしない (C-g で残りをやめる)。
    // Gmail のメニューを開くとフォーカスがその絞り込み欄へ移るので、入力欄を見るより前に止める
    if (state.on && state.busy) {
      if (exmKeys.isModifier(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (exmIsQuit(e)) {
        if (state.holdCancel) state.heldCancel = true;
        else state.cancel = true;
      }
      return;
    }
    // m や C-u や C-x の続きは、次のキーが入力欄などへ行ったら取り消す。
    // 下書きバッファの続き (C-c など) は下書きの分なので、ここでは捨てない (下書きに打つキーもここを通る)
    if ((state.mini || e.isComposing || editing(e.target)) && resetKeys(state)) clearEcho();
    if (state.mini || e.isComposing) return;
    // Gmail 自身のダイアログ (「送信できません」など) は、Gmail のキー操作のまま使えるようにする
    if (gmailDialog(e.target)) return;
    // 書き写しの途中は、裏の Gmail の欄にフォーカスがあっても打てないようにする
    if (state.on && (state.draft?.busy || state.draft?.sending || windowRunning() || state.opening) && !exmKeys.isModifier(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (windowRunning()) echo(t('draftBusy'), 'exm-warn');
      // 作成ウィンドウを開くのを待っている間は、C-g でやめられる
      if (state.opening && exmIsQuit(e)) {
        state.cancel = true;
        echo(t('quit'));
      }
      return;
    }
    // 専用ウィンドウの下書きの作成ウィンドウは裏にある。フォーカスが残っていたら、メールの本文に入れずに端末風の画面へ戻す
    if (state.on && state.draft?.link && isElement(e.target) && state.draft.root.contains(e.target) && !exmKeys.isModifier(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      ui.root.focus({ preventScroll: true });
      return;
    }
    if (editing(e.target)) return;
    if (!state.on) {
      if (e.key === '`' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOn(true);
      }
      return;
    }
    // Command と AltGr (Ctrl と Alt が同時) のキーはブラウザに渡す。Alt のキーは、キーマップにある M- のキーだけ取る
    // (Alt+D などのブラウザの操作を奪わない。m や C-u の続きの途中なら、続きを取り消して渡す)
    if (e.metaKey || (e.altKey && (e.ctrlKey || e.getModifierState?.('AltGraph')))) return;
    if (e.altKey && !exmKeys.isModifier(e)) {
      if (resetKeys(state)) return clearEcho();
      if (!Object.hasOwn(EXM_KEYMAP.summary, exmKeyName(e))) return;
      // 下書きを書いている間にフォーカスが下書きの外にあれば、印は付けずに下書きに戻す (下の文字のキーと同じ)
      if (state.view === 'draft' && state.draft?.ta.isConnected) {
        e.preventDefault();
        e.stopImmediatePropagation();
        state.draft.ta.focus({ preventScroll: true });
        return;
      }
      if (runKeymap(e, EXM_KEYMAP.summary, state, { where: state.focus, refuse: summaryOnly })) e.stopImmediatePropagation();
      return;
    }
    if (exmKeys.isModifier(e)) return;
    // 下書きを書いている間に、フォーカスが下書きの外 (モード行のクリックなど) にあるとき。
    // サマリのキーでメッセージ欄を描き換えると下書きが消えるので、キーは捨てて下書きに戻す (C-? だけは使える)
    if (state.view === 'draft' && state.draft?.ta.isConnected && !exmHelpWindowKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      state.draft.ta.focus({ preventScroll: true });
      return;
    }
    if (repeatResize(e, state.focus)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // C-c は、文字を選んでいればブラウザのコピーに使う (Emacs の cua-mode と同じ)。選んでいなければ C-c o などの始まり
    // (選んでいる文字が端末風の画面の中にあるときだけ。裏の Gmail の画面に残った選択では C-c o を止めない)
    const sel = getSelection();
    if (exmKeyName(e) === 'C-c' && !state.seq.length && state.uarg == null && String(sel || '') && ui.root.contains(sel.anchorNode)) return;
    if (runKeymap(e, EXM_KEYMAP.summary, state, { where: state.focus, refuse: summaryOnly })) {
      e.stopImmediatePropagation();
      return;
    }
    // 割り当てのない文字キーも Gmail のショートカットに渡さない (誤操作を防ぐ)
    if (!e.ctrlKey && (e.key.length === 1 || ['Enter', 'Tab', 'Backspace', 'Delete', 'Escape'].includes(e.key))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
  addEventListener('keydown', onKeydown, true);

  for (const type of ['keypress', 'keyup']) {
    addEventListener(
      type,
      (e) => {
        if (ownKeys.has(e)) return; // Gmail のメニューへ自分で送ったキー
        // 印を実行している途中は、Gmail のメニューの絞り込み欄にも渡さない (keydown と同じ)
        if (state.on && state.busy && !exmKeys.isModifier(e)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        if (!state.on || state.mini || editing(e.target) || gmailDialog(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
        e.stopImmediatePropagation();
      },
      true,
    );
  }

  // ---------- 起動 ----------

  let refreshTimer = 0;
  // Gmail の画面が変わり続けている間も 120ms ごとには読み直す (変化が止むのを待つと後回しになり続ける)
  // 自分の画面 (#exm、モード表示の丸) を描き直したときの変化は無視する。拾うと描き直しが止まらなくなる
  const ours = (n) => !!ui && (ui.root.contains(n) || ui.pill.contains(n));
  // 表示している間だけ見る (setOn で observe / disconnect する)
  observer = new MutationObserver((records) => {
    if (!state.on || records.every((r) => ours(r.target))) return;
    tellFiles(); // 裏のタブでは下のタイマーが 1 分ほど遅れることがあり、その間は送れないと思わせてしまうので、待たずに伝える
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = 0;
      if (alive()) refresh();
    }, 120);
  });

  addEventListener('hashchange', () => {
    if (state.on) setTimeout(() => refresh(true), 50);
    else leftSettings();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'exm-toggle') {
      setOn(!state.on);
      sendResponse({ ok: true }); // 届いたことを返す (返さないと、設定画面まで開くことがある)
    }
    return false;
  });

  // 専用ウィンドウの下書き (draft.html) がつなぎに来た。いまの下書きのウィンドウでなければ断る
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'exm-draft') return;
    const hello = (m) => {
      port.onMessage.removeListener(hello);
      if (!state.draft?.link?.accept(port, m.key)) port.postMessage({ type: 'reject' });
    };
    port.onMessage.addListener(hello);
  });

  chrome.storage.sync.get(EXM_DEFAULTS, (s) => {
    settings = { ...EXM_DEFAULTS, ...s };
    if (!settings.enabled) return;
    // Gmail の設定を開いたまま読み込まれた (設定を保存した後の再読み込みなど) ときは、設定から出るまで待つ
    if (inSettings()) {
      state.backFromSettings = true;
      return;
    }
    setOn(true);
    echo(t('welcome'));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !alive()) return;
    for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue ?? EXM_DEFAULTS[k];
    applySettings();
    if ('enabled' in changes && !changes.enabled.newValue && state.on) setOn(false);
    // 出しているキーの一覧 (? の画面と C-? のウィンドウ) の、編集のキーの行を合わせる
    if ('draftBuffer' in changes || 'draftWindow' in changes) {
      renderHelpWindow();
      if (state.view === 'help') {
        const top = ui.message.buf.scrollTop;
        renderHelp();
        ui.message.buf.scrollTop = top;
      }
    }
    // メッセージの表示の設定を変えたら、表示中のメールを描き直す
    if (('messageFormat' in changes || 'htmlDark' in changes) && state.on) {
      if ('messageFormat' in changes) state.format = null;
      state.threadKey = '';
      refresh(true);
    }
  });
})();
