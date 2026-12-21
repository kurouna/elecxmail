// Gmail の上に、端末風 (等幅文字・キーボード操作) の画面を重ねる。
//  - 左にフォルダ、右上にサマリ (メールの一覧)、右下にメッセージ、いちばん下にエコー欄 (ミニバッファ)
//  - データは Gmail の画面から読み、操作は Gmail のボタンを押して行う (OAuth や API は使わない)
// Gmail は Trusted Types を強制しているため innerHTML は使わず、DOM API だけで組み立てる。
(() => {
  // Gmail の印刷用の画面や、別のウィンドウに出した作成画面 (?view=...) には重ねない
  if (document.contentType !== 'text/html' || window.top !== window || /[?&]view=/.test(location.search)) return;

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

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const c of children) if (c != null && c !== false) el.append(c);
    return el;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const firstShown = (sel, scope = document) => [...scope.querySelectorAll(sel)].find(shown) || null;

  // 単独で押されても何もしないキー
  const MODIFIERS = ['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'];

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

  // Gmail のボタンは mousedown / mouseup に反応するので、click() だけでなく一連のマウス操作を送る
  function press(el) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }));
    }
  }

  // 端末と同じく、全角文字は半角 2 文字ぶんの幅で数える
  function isWide(cp) {
    return (
      cp >= 0x1100 &&
      (cp <= 0x115f ||
        (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe30 && cp <= 0xfe4f) ||
        (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0xffe0 && cp <= 0xffe6) ||
        (cp >= 0x1f300 && cp <= 0x1faff) ||
        (cp >= 0x20000 && cp <= 0x3fffd))
    );
  }

  // 幅 w (半角の文字数) に切り詰めて、足りない分を空白で埋める
  function fit(s, w) {
    let out = '';
    let cw = 0;
    for (const ch of s) {
      const c = isWide(ch.codePointAt(0)) ? 2 : 1;
      if (cw + c > w) break;
      out += ch;
      cw += c;
    }
    return out + ' '.repeat(w - cw);
  }

  // 見た目の幅 (半角の文字数)
  const width = (s) => [...s].reduce((n, ch) => n + (isWide(ch.codePointAt(0)) ? 2 : 1), 0);

  const pad2 = (n) => String(n).padStart(2, '0');

  // ---------- Gmail の画面を読む ----------

  // Gmail の表示言語で変わる文言 (日本語と英語)
  const LABEL = {
    unread: ['未読にする', 'Mark as unread'],
    read: ['既読にする', 'Mark as read'],
    starred: ['スター付き', 'Starred'],
    expandAll: ['すべて展開', 'Expand all'],
    reply: ['返信', 'Reply'],
    replyAll: ['全員に返信', 'Reply all'],
    forward: ['転送', 'Forward'],
    archive: ['アーカイブ', 'Archive'],
    trash: ['削除', 'Delete'],
    snooze: ['スヌーズ', 'Snooze'],
    moveTo: ['移動', 'Move to'],
    more: ['その他', 'More'],
    labelAs: ['ラベルを付ける', 'Label as'],
    pickDate: ['日付と時間を選択', 'Pick date & time'],
    save: ['保存', 'Save'],
    cancel: ['キャンセル', 'Cancel'],
    create: ['作成', 'Create'],
  };
  const labelOf = (el) => (el.getAttribute('data-tooltip') || el.getAttribute('aria-label') || el.textContent || '').trim();
  const isLabel = (el, key) => LABEL[key].includes(labelOf(el));
  // 文言が前方一致するか (英語の Gmail では「More email options」のように長いことがある)
  const labelStarts = (el, key) => LABEL[key].some((s) => labelOf(el).startsWith(s));

  // URL の # 以降から、フォルダ・ページ・スレッドを取り出す
  // 例: #inbox / #inbox/p2 / #label/Work/FMfcg… / #search/foo / #all/19b2c…
  function parseHash(hash = location.hash) {
    const parts = hash.replace(/^#/, '').replace(/\?.*$/, '').split('/');
    const twoPart = ['label', 'category', 'search', 'advanced-search', 'settings'].includes(parts[0]);
    const folder = '#' + parts.slice(0, twoPart ? 2 : 1).join('/');
    const rest = parts.slice(twoPart ? 2 : 1);
    const pageSeg = rest.find((p) => /^p\d+$/.test(p));
    const page = pageSeg ? Number(pageSeg.slice(1)) : 1;
    const thread = rest.find((p) => p && !/^p\d+$/.test(p)) || '';
    return { folder: folder === '#' ? '#inbox' : folder, page, thread };
  }

  // フォルダの表示名。標準のフォルダは英語の ID、ラベルはその名前を % 付きで出す (Wanderlust の書き方)
  function folderName(hash) {
    const dec = (s) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    if (hash.startsWith('#label/')) return '%' + dec(hash.slice(7));
    if (hash.startsWith('#search/')) return '?' + dec(hash.slice(8));
    return '%' + dec(hash.slice(1));
  }

  function readFolders() {
    const seen = new Set();
    const out = [];
    for (const a of document.querySelectorAll('.aeN .TO a[href*="#"]')) {
      const hash = a.getAttribute('href').replace(/^[^#]*/, '');
      if (!hash || seen.has(hash) || hash.startsWith('#settings')) continue;
      seen.add(hash);
      const unread = Number((a.closest('.TO')?.querySelector('.bsU')?.textContent || '0').replace(/\D/g, '')) || 0;
      out.push({ hash, name: folderName(hash), group: hash.startsWith('#label/') ? 'labels' : 'gmail', unread });
    }
    return out;
  }

  // 一覧の日時 (title 属性) を Date に。日本語「2026年12月20日(土) 12:28」と英語「Sat, Dec 20, 2026, 12:28 PM」
  function parseDate(s) {
    if (!s) return null;
    const m = s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日.*?(\d{1,2}):(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const d = new Date(s.replace(/\u202f/g, ' ').replace(/ at /, ' '));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // メッセージの Date: の形 (メールのヘッダーと同じ RFC 5322 の書き方。曜日と月は言語によらず英語)。
  // 例: Sun, 20 Dec 2026 09:13 +0900。読めない日時は Gmail の文字のまま
  function headerDate(s) {
    const d = parseDate(s);
    if (!d) return s;
    const off = -d.getTimezoneOffset();
    const tz = `${off < 0 ? '-' : '+'}${pad2(Math.floor(Math.abs(off) / 60))}${pad2(Math.abs(off) % 60)}`;
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return `${wd}, ${d.getDate()} ${mon} ${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())} ${tz}`;
  }

  function formatDate(d) {
    // 日時のない行は、曜日の幅 (日本語は全角 1 文字、英語は 3 文字) に合わせた空白にして、桁をそろえる
    const wd = fit(t('weekdays').split(',')[d ? d.getDay() : 0] || '', 3).trimEnd();
    if (!d) return `  /  (${fit('', width(wd))})  :  `;
    return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}(${wd})${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // Gmail の「1–50 / 1,234 行」の数 (最後の行の番号と全数)。分からなければ 0
  function pagerNums() {
    const ts = firstShown('.Dj')?.querySelectorAll('.ts');
    const num = (i) => Number(ts?.[i]?.textContent.replace(/\D/g, '')) || 0;
    return { end: num(1), all: num(2) };
  }

  function listTotal() {
    return String(pagerNums().all || '*');
  }

  // 本体の一覧 (見えているもの)。分割表示でない Gmail でスレッドを開くと一覧は隠れるので、空になる
  function visibleRowEls() {
    return [...document.querySelectorAll('[role="main"] tr.zA')].filter(shown);
  }

  // 行の ID。スレッドの ID だけでは足りない: Gmail の「スレッド表示」をオフにしていると、同じスレッドのメールが
  // 別々の行になり、スレッドの ID が重なる。そこで「スレッドの ID / その行の最後のメールの ID」で見分ける
  function rowIds(el) {
    const e = el.querySelector('[data-legacy-thread-id]');
    const tid = e?.getAttribute('data-legacy-thread-id') || el.querySelector('[data-thread-id]')?.getAttribute('data-thread-id') || '';
    const mid = e?.getAttribute('data-legacy-last-non-draft-message-id') || e?.getAttribute('data-legacy-last-message-id') || '';
    return { id: mid ? `${tid}/${mid}` : tid, tid, mid };
  }

  function readRow(el) {
    const who = el.querySelector('.yW');
    const from = (who?.textContent || '').replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim();
    const star = el.querySelector('td.apU [role="button"], td.apU [aria-label]');
    return {
      ...rowIds(el), // id (行の ID)、tid (スレッドの ID)、mid (最後のメールの ID)
      from,
      subject: (el.querySelector('.bog')?.textContent || '').trim(),
      snippet: (el.querySelector('.y2')?.textContent || '').replace(/^\s*-\s*/, '').trim(),
      date: parseDate(el.querySelector('.xW span[title]')?.getAttribute('title')),
      count: (el.querySelector('.bx0')?.textContent || '').replace(/\D/g, ''),
      unread: el.classList.contains('zE'),
      starred: !!star && (star.classList.contains('T-KT-Jp') || isLabel(star, 'starred')),
      attach: !!el.querySelector('.brd, .yf img'),
    };
  }

  function findRowEl(id) {
    if (!id) return null;
    const hits = [...document.querySelectorAll('[role="main"] tr.zA')].filter((el) => rowIds(el).id === id);
    return hits.find(shown) || hits[0] || null;
  }

  // Gmail でいま開いているものが、この行のメールか。スレッドの ID が同じで、その行の最後のメールが表示されていること。
  // ID が取れなければ件名で比べる
  function threadIs(r) {
    const h2 = firstShown('h2.hP');
    if (!h2 || !r) return false;
    const tid = h2.getAttribute('data-legacy-thread-id');
    if (!tid) return h2.textContent.trim() === r.subject;
    if (tid !== r.tid) return false;
    const scope = h2.closest('[role="main"]') || document;
    return !r.mid || !!scope.querySelector(`[data-legacy-message-id="${CSS.escape(r.mid)}"]`);
  }

  // いま開いているスレッド。各メールの差出人・宛先・日時と、開いているメールの本文
  function readThread() {
    const h2 = firstShown('h2.hP');
    if (!h2) return null;
    const scope = h2.closest('[role="main"]') || document;
    const items = [...scope.querySelectorAll('.hx [role="listitem"]')].filter(shown);
    const messages = items.map((li) => {
      const from = li.querySelector('.gD[email]');
      const body = li.querySelector('.a3s');
      const to = [...li.querySelectorAll('.g2[email]')].map((e) => {
        const name = (e.getAttribute('name') || e.textContent || '').trim();
        const mail = e.getAttribute('email');
        return name && name !== mail ? `${name} <${mail}>` : mail;
      });
      // Gmail が長いメールを途中で切ったときの「メッセージ全体を表示」のリンク。全体を読み込んであれば、そちらを使う
      const open = !!body && shown(body);
      const iX = open ? li.querySelector('.iX') : null;
      const clip = fullUrl(iX?.querySelector('a[href]')?.href);
      const full = clip && state.full.get(clip);
      let text = open ? body.innerText.replace(/\n{3,}/g, '\n\n').trimEnd() : null;
      // 文字の表示では、Gmail の「[メッセージの一部が表示されています] メッセージ全体を表示」(押せない) を除く。代わりに案内を出す
      if (text && iX) text = text.replace(iX.innerText.trim(), '').trimEnd();
      return {
        clip,
        full: !!full,
        from: from ? `${from.getAttribute('name') || from.textContent.trim()} <${from.getAttribute('email')}>` : '',
        to: [...new Set(to)].join(', '),
        date: li.querySelector('.g3[title]')?.getAttribute('title') || '',
        body: text,
        el: open ? body : null, // HTML で表示するときに複製する本文の要素
        snippet: (li.querySelector('.iA.g6, .g6')?.textContent || '').trim(),
        ...(full && { body: full.text, el: full.el }),
      };
    });
    // スレッドのラベル (件名の横の .hN)。隠れた別のスレッドの画面のものは見ない。Gmail のフォルダ (受信トレイ、カテゴリ) は除く (F と揃える)
    const ha = h2.closest('.ha') || h2.parentElement;
    const labels = [...(ha?.querySelectorAll('.hN[role="button"]') || [])].filter(shown).map((e) => e.textContent.trim()).filter((n) => n && !systemName(n));
    return { subject: h2.textContent.trim(), tid: h2.getAttribute('data-legacy-thread-id') || '', messages, labels };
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
    threadKey: '',
    view: 'message', // message | help | draft
    format: null, // メッセージの表示: html | text。M で切り替える (null は設定の既定)
    htmlShown: false, // メッセージ欄に HTML のメールを出しているか (モード行に出す)
    draft: null, // 書きかけのメール { root, editor, ta, dirty, kind }
    killRing: [], // 下書きで切り取った文 (新しいものが先頭)。C-y で貼る
    yankAt: 0, // C-y で貼る kill ring の位置 (M-y で回す。新しく切り取ると先頭に戻る。Emacs の kill-ring-yank-pointer)
    mini: null, // ミニバッファで入力中なら、その入力のしるし
    pending: null, // 「…を開いています...」のように、終わったら「完了」を付ける表示 { text, done(), until }
    thread: null, // メッセージ欄に出しているスレッド (readThread の結果)
    full: new Map(), // 途中で切られたメールの全体 (「メッセージ全体を表示」のリンク → { el, text })
    opening: false, // 作成ウィンドウを開いている途中
    resizeRepeat: false, // 欄の大きさを変えた直後 ({ } ^ を続けて押せる)
    total: '*', // 一覧の全数 (Gmail の表示から)
    listPage: 1, // サマリに出している一覧のページ
    cancel: false, // C-g で、待っている操作をやめる (操作を始めるときと終えたときに戻す)
    holdCancel: false, // Gmail で決めた後の確かめの途中。C-g は heldCancel に取っておき、確かめが済んでから cancel にする
    heldCancel: false,
    switching: false, // 表示を切り替える途中 (下書きを書き写している)
    fullLoading: false, // 途中で切られたメールの全体を読み込んでいる途中
    busy: false, // 印を実行している途中
    marks: new Map(), // 一時的な印 (行の ID → { mark: d | o | *, dest })。Wanderlust と同じく x でまとめて実行する
    lastRefile: '', // 前回 o で答えた行き先 (次の o の既定。%trash は覚えない)
    lastLabel: '', // 前回 o か O で答えたラベル (次の O の既定)
    knownLabels: new Set(), // Gmail のメニューで見たラベルの名前 (小文字)。フォルダ欄に畳まれていても、あると分かったもの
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
      if (!line || state.busy) return;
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
      const c = state.draft?.comp;
      if (ci && c) {
        replaceRange(c.start, c.end, c.cands[Number(ci.dataset.ci)]);
        closeCompletions(false);
        return;
      }
      const line = e.target.closest('[data-i]');
      if (!line || state.busy) return;
      state.focus = 'summary';
      state.rowCur = Number(line.dataset.i);
      if (state.view === 'draft') return backToDraft();
      displayCurrent();
      // フォルダ欄から移ったときは、フォルダ欄のモード行を暗くする (サマリは displayCurrent が描く)
      if (ui.folder.mode.classList.contains('exm-active')) renderFolders();
    });
    // メッセージ欄のモード行の位置表示 (Top / 42% / Bot) を、マウスでのスクロールにも合わせる
    message.buf.addEventListener('scroll', () => renderMessageMode(), { passive: true });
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
    state.draft?.ta.focus({ preventScroll: true });
  }

  // ---------- 欄の幅と高さ ----------
  //  境目のドラッグと、Emacs の C-x } / C-x { / C-x ^ で変える。変えた値は設定に保存する

  const clampLayout = (key, v) => {
    const [min, max] = EXM_LIMITS[key];
    return Math.min(max, Math.max(min, Math.round(Number(v)) || EXM_DEFAULTS[key]));
  };

  let layoutTimer = 0;
  function setLayout(partial, report = false) {
    for (const [k, v] of Object.entries(partial)) settings[k] = clampLayout(k, v);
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
        state.draft?.ta.isConnected && state.view === 'draft' ? state.draft.ta.focus({ preventScroll: true }) : ui.root.focus({ preventScroll: true });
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
    if (!holder.resizeRepeat || MODIFIERS.includes(e.key)) return false;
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
      const grow = key === '}' ? 1 : -1;
      setLayout({ folderWidth: settings.folderWidth + (where === 'folder' ? grow : -grow) * W }, true);
    } else if (key === '^') {
      if (where === 'folder') return echo(t('cannotResize'), 'exm-warn');
      setLayout({ summaryHeight: settings.summaryHeight + (where === 'summary' ? H : -H) }, true);
    }
  }

  function applySettings() {
    if (!ui) return;
    const dark =
      settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    ui.root.dataset.theme = dark ? 'dark' : 'light';
    ui.pill.dataset.theme = ui.root.dataset.theme;
    if (helpWin && !helpWin.closed) helpWin.document.documentElement.dataset.theme = ui.root.dataset.theme;
    // 「Gmail を開いたら表示する」をオフにしたら、戻るためのボタンも出さない (` かツールバーのボタンで出せる)
    ui.pill.hidden = !settings.enabled;
    ui.root.style.setProperty('--exm-size', `${clampLayout('fontSize', settings.fontSize)}px`);
    ui.root.style.setProperty('--exm-folder', `${clampLayout('folderWidth', settings.folderWidth)}ch`);
    ui.root.style.setProperty('--exm-summary', `${clampLayout('summaryHeight', settings.summaryHeight)}%`);
  }

  // 2 つ以上のキーで 1 つの操作になるもの (m d、C-u a、C-x } など) の途中の状態を消す
  // 続きを待っているキー (C-x や m のあと)、C-u の引数、続けて { } ^ を押せる状態を捨てる。holder は state か下書き (state.draft)。
  // 続きを待っていたら true
  function resetKeys(holder) {
    const pending = holder.seq.length > 0 || holder.uarg != null;
    holder.seq = [];
    holder.uarg = null;
    holder.resizeRepeat = false;
    return pending;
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
    setOn(true);
  }

  async function setOn(on) {
    if (!ui) ui = buildUi();
    if (state.switching) return; // 下書きを書き写して閉じる途中 (ツールバーのボタンを続けて押したときなど)
    // 続き待ちを捨てたら、エコー欄の C-c- なども消す
    if ([state, state.draft].filter(Boolean).map(resetKeys).some(Boolean)) clearEcho();
    applySettings();
    // 書きかけの下書きは、Gmail の画面に戻る前に作成ウィンドウへ書き写す
    // 書き写せなかったときは Gmail の画面に戻らない (書きかけのまま Gmail から送ってしまわないように)
    if (!on && state.on && state.draft?.dirty) {
      // 書き写せないと伝えた後は、もう一度押せば Gmail の画面に戻る (Gmail の画面で確かめられるように)
      const leave = state.draft.leaveAnyway;
      state.switching = true;
      try {
        const result = await pushDraft();
        if (result === 'busy' || (result === 'mismatch' && !leave)) return pushed(result);
      } finally {
        state.switching = false;
      }
    }
    state.on = on;
    html.classList.toggle('exm-on', on);
    // 表示している間だけ、Gmail の画面の変化を見る
    if (on) observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    else observer.disconnect();
    if (on) {
      // Gmail の設定を開いたままなら、設定を開く前の一覧に戻る (設定の画面には、端末風の画面で見るものがない)
      state.backFromSettings = false;
      if (inSettings()) location.hash = state.beforeSettings || '#inbox';
      refresh(true);
      const d = state.draft;
      if (d) {
        // Gmail の画面で書き足したかもしれないので読み直す。送信・破棄済みなら閉じる
        if (d.editor.isConnected) {
          // Gmail の画面で書き換えたときだけ読み直す (バッファの「名前 <アドレス>」などの書き方を残すため)
          const now = readCompose(d.root, d.editor);
          if (now !== d.synced && !d.dirty) {
            d.ta.value = now;
            // 全体を入れ替えたので、マークは消す (前の値との差分で動かせない)
            Object.assign(d, { before: now, mark: null, markActive: false });
            d.synced = now;
            d.syncedBody = editorText(d.editor);
          }
          if (state.view === 'draft') return showDraft();
        } else if (d.dirty) {
          // 書き写せなかった文は捨てずに残す
          if (state.view === 'draft') showDraft();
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
    return () => state.listFolder === hash && (listIds() !== before || Date.now() - at > 1500);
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
      lines.push(
        lineEl(
          i,
          i === state.folderCur,
          `${f.unread ? 'exm-unread' : ''}${current ? ' exm-shown' : ''}`,
          '   ',
          span('exm-fname', f.name),
          // 全数は開いているフォルダだけ分かる。ほかは * (Wanderlust で数が分からないときと同じ)
          span('exm-count', `:0/${f.unread}/${current ? state.total : '*'}`),
        ),
      );
    });
    buf.replaceChildren(...lines);
    modeline(mode, 'Folder', `${state.folders.length} ${t('folders')}`, state.focus === 'folder');
    scrollCur(buf);
  }

  function renderSummary() {
    if (state.draft?.comp) return renderCompletions();
    const { buf, mode } = ui.summary;
    if (!state.rows.length) {
      // 一覧をまだ読んでいなければ「待っています」、読んで空なら「メールはありません」
      buf.replaceChildren(h('div', { class: 'exm-line exm-dim' }, state.folders.length && state.listFolder ? t('noMessages') : t('waiting')));
    } else {
      buf.replaceChildren(
        ...state.rows.map((r, i) => {
          const mk = markOf(r);
          return lineEl(
            i,
            i === state.rowCur,
            `${r.unread ? 'exm-unread' : ''}${r.id && r.id === state.shownId && state.view === 'message' ? ' exm-shown' : ''}${mk ? ` exm-m-${mk === '*' ? 't' : mk}` : ''}`,
            // Wanderlust の既定の書式 "%n%T%P%M/%D(%W)%h:%m %t%[%17(%c %f%) %] %s" に合わせる。
            // %T は一時的な印 (d o *)、%P は持続する印 ($ が U より優先)、%c はスレッドの残りの数 (+2:)
            span('exm-num', String(i + 1).padStart(5)),
            span('exm-tmark', mk || ' '),
            span('exm-mark', r.starred ? '$' : r.unread ? 'U' : ' '),
            span('exm-date', formatDate(r.date)),
            ' [',
            span('exm-from', fit(`${r.count > 1 ? `+${r.count - 1}: ` : ''}${r.from}`, 17)),
            '] ',
            r.attach ? span('exm-attach', '@') : '',
            span('exm-subj', r.subject || t('noSubject')),
          );
        }),
      );
    }
    // Wanderlust のサマリのモード行 "%f {%t}(%n/%u/%a)" に合わせる。
    //  {T} はスレッドで表示 (Gmail のスレッド表示)、{S} は 1 通ずつ。新着 (%n) は Gmail にないので 0。
    //  全数 (%a) は Gmail の「1–50 / 1,234」の件数。分からないときは *
    // 未読 (%u) はフォルダ全体の数。フォルダ欄にないフォルダ (検索など) は、見えている行から数える
    const unread = state.folders.find((f) => f.hash === state.listFolder)?.unread ?? state.rows.filter((r) => r.unread).length;
    const { page } = parseHash();
    const threaded = state.rows.some((r) => r.count > 1) ? 'T' : 'S';
    const where = state.rows.length ? `L${state.rowCur + 1}` : 'L0';
    modeline(
      mode,
      'Summary',
      `elecxmail: ${folderName(state.listFolder || '#inbox')} {${threaded}}(0/${unread}/${state.total})  ${where}${page > 1 ? `  p${page}` : ''}`,
      state.focus === 'summary',
    );
    scrollCur(buf);
  }

  function linkify(text) {
    const out = [];
    let last = 0;
    for (const m of text.matchAll(/https?:\/\/[^\s<>"'）」』]+/g)) {
      out.push(text.slice(last, m.index));
      out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
      last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  }

  function tidyBody(body) {
    const out = [];
    for (const raw of body.replace(/\r/g, '').split('\n')) {
      const line = raw.replace(/[ \t\u00a0]+$/, '');
      if (!line && (!out.length || out[out.length - 1] === '')) continue;
      out.push(line);
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  }

  // HTML で表示するか (M で切り替え。最初は設定の既定)
  const htmlMode = () => (state.format || settings.messageFormat) !== 'text';

  // 書式のあるメールか。文字だけのメール (Gmail では div と br だけになる) は、HTML の表示でも端末風の文字で出す
  const RICH = 'table, img, style, font, b, strong, i, em, u, h1, h2, h3, h4, ul, ol, hr, blockquote, [style], [bgcolor], [color]';
  // Gmail が足したもの (隠れた引用を開く「…」のボタンの画像など) は数えない
  const isRich = (el) => [...el.querySelectorAll(RICH)].some((x) => !x.closest('[role="button"], .ajR'));

  // Gmail が表示した本文の要素を複製して、メッセージ欄に置く (innerHTML は使わない)。
  // Gmail の操作に使う属性やボタンは外し、リンクは新しいタブで開く
  // メールの HTML から、動くもの・ページ全体に効くもの・Gmail の操作に使うものを除く (Gmail が消毒した後でも念のため)
  const SAFE_URL = /^(https?:|mailto:|tel:|cid:)/i;
  const SAFE_SRC = /^(https?:|data:image\/|cid:)/i;
  // srcset の候補の URL。候補は「URL 説明 (2x など)」をカンマで区切ったもので、URL の中にもカンマがありうる
  // (画像の CDN の width=600,quality=80 など)。HTML の決まりと同じく、URL は空白までの文字として読み、
  // 末尾がカンマなら説明のない候補、そうでなければ次のカンマまでを説明として飛ばす
  function srcsetUrls(v) {
    const urls = [];
    let i = 0;
    for (;;) {
      while (i < v.length && /[\s,]/.test(v[i])) i++;
      if (i >= v.length) return urls;
      const start = i;
      while (i < v.length && !/\s/.test(v[i])) i++;
      const url = v.slice(start, i);
      urls.push(url.replace(/,+$/, ''));
      if (url.endsWith(',')) continue;
      // 説明を飛ばす (かっこの中のカンマは区切りではない)
      for (let paren = false; i < v.length && (paren || v[i] !== ','); i++) {
        if (v[i] === '(') paren = true;
        else if (v[i] === ')') paren = false;
      }
    }
  }
  function cleanHtml(root) {
    const drop = 'script, iframe, frame, object, embed, applet, input, button, textarea, select, base, link, meta, style, svg animate, svg set, [role="button"]';
    for (const el of root.querySelectorAll(drop)) el.remove();
    // フォームで全体を包んだメール (アンケートなど) もあるので、form は消さずに中身だけ残す
    for (const f of root.querySelectorAll('form')) f.replaceWith(...f.childNodes);
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const a of [...el.attributes]) {
        const name = a.name.toLowerCase();
        const v = a.value.trim();
        if (/^(id|tabindex|contenteditable|role|aria-.*|js.*|on.*|formaction|action|srcdoc|ping|xlink:href)$/.test(name)) el.removeAttribute(a.name);
        // 画像などは http(s) と data: の画像だけ (srcset は候補の URL をひとつずつ)
        else if (/^(src|poster|background)$/.test(name) && !SAFE_SRC.test(v)) el.removeAttribute(a.name);
        else if (name === 'srcset' && !srcsetUrls(v).every((u) => SAFE_SRC.test(u))) el.removeAttribute(a.name);
        // リンク (SVG の画像や use の href も) は http(s) / mailto / tel だけ
        else if (name === 'href' && !SAFE_URL.test(v)) el.removeAttribute(a.name);
      }
    }
    return root;
  }

  function htmlBody(src) {
    const clone = cleanHtml(src.cloneNode(true));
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

  // 本文の要素を文字にする (読み込んだだけの文書の要素は innerText で改行が取れないので、自分で改行を入れる)
  const BLOCK = /^(P|DIV|TR|TABLE|TBODY|UL|OL|LI|H[1-6]|BLOCKQUOTE|PRE|HR|SECTION|ARTICLE|HEADER|FOOTER|CENTER)$/;
  function htmlToText(root) {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        out += n.parentElement?.closest('pre') ? n.data : n.data.replace(/\s+/g, ' ');
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE || /^(STYLE|SCRIPT|HEAD|TITLE)$/.test(n.tagName)) return;
      if (n.tagName === 'BR') out += '\n';
      const block = BLOCK.test(n.tagName);
      if (block) out += '\n';
      for (const c of n.childNodes) walk(c);
      if (block) out += '\n';
      else if (n.tagName === 'TD') out += ' ';
    };
    walk(root);
    return out
      .split('\n')
      .map((l) => l.replace(/^ +| +$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // 「メッセージ全体を表示」のリンクか確かめる (Gmail と同じサイトの view=lg のページだけ。ほかのリンクには Cookie 付きで行かない)
  function fullUrl(href) {
    if (!href) return '';
    try {
      const u = new URL(href, location.href);
      return u.origin === location.origin && u.searchParams.get('view') === 'lg' ? u.href : '';
    } catch {
      return '';
    }
  }

  // 途中で切られたメールの全体を読み込む。Gmail の「メッセージ全体を表示」のページ (印刷用の画面) を取ってきて、
  // その本文を使う。XHR の document で読むので、innerHTML や DOMParser (Trusted Types で止められる) は使わない
  function loadFull(href) {
    return new Promise((resolve) => {
      const x = new XMLHttpRequest();
      x.open('GET', href);
      x.responseType = 'document';
      x.timeout = 20000;
      x.onload = () => {
        const doc = x.status === 200 ? x.response : null;
        // 印刷用の画面は table.message の最後の行が本文 (前の行は差出人と宛先)
        const src = doc?.querySelector('table.message > tbody > tr:last-child > td');
        if (!src) return resolve(false);
        const el = cleanHtml(document.importNode(src, true));
        // 読み込んだ全体は、新しいものから 10 通だけ覚えておく
        state.full.set(href, { el, text: htmlToText(el) });
        while (state.full.size > 10) state.full.delete(state.full.keys().next().value);
        resolve(true);
      };
      x.onerror = x.ontimeout = x.onabort = () => resolve(false);
      x.send();
    });
  }

  // .: 途中で切られたメールの全体を表示する
  async function showFull() {
    if (state.fullLoading) return;
    const clips = (readThread()?.messages || []).filter((m) => m.clip && !m.full).map((m) => m.clip);
    if (!clips.length) return echo(t('notClipped'));
    state.fullLoading = true;
    echo(t('loadingFull'));
    try {
      const ok = (await Promise.all(clips.map(loadFull))).every(Boolean);
      // 読み込んでいる間に下書きを始めていたら、下書きのまま (メールは次に表示したときに全体で出る)
      if (state.view !== 'draft') state.view = 'message';
      state.threadKey = '';
      refresh();
      echo(ok ? t('loadingFull') + t('done') : t('loadFullFailed'), ok ? '' : 'exm-warn');
    } finally {
      state.fullLoading = false;
    }
  }

  function renderThread(th, keepScroll = false) {
    const { buf } = ui.message;
    const top = buf.scrollTop;
    const lines = [];
    state.htmlShown = false;
    const header = (k, v) => v && lines.push(h('div', { class: 'exm-hdr' }, span('exm-hk', `${k}: `), span('exm-hv', v)));
    th.messages.forEach((m, i) => {
      if (i) lines.push(h('div', { class: 'exm-sep' }, '─'.repeat(60)));
      header('From', m.from);
      header('To', m.to);
      header('Subject', th.subject);
      header('Date', headerDate(m.date));
      if (!i && th.labels?.length) header('X-Gmail-Labels', th.labels.join(', '));
      if (m.body == null) {
        lines.push(h('div', { class: 'exm-dim' }, `  ${m.snippet}  ${t('collapsed')}`));
        return;
      }
      // Wanderlust と同じく、ヘッダーと本文の間は空行 1 行。
      // Gmail の HTML メールを文字にすると空行が続くので、本文の先頭と末尾の空行は除き、続く空行は 1 行にまとめる
      lines.push(h('div', { class: 'exm-blank' }, ' '));
      if (htmlMode() && m.el && isRich(m.el)) {
        lines.push(htmlBody(m.el));
        state.htmlShown = true;
      } else {
        for (const line of tidyBody(m.body)) {
          lines.push(h('div', { class: /^\s*[>|＞]/.test(line) ? 'exm-quote' : 'exm-text' }, ...linkify(line || ' ')));
        }
      }
      if (m.clip && !m.full) lines.push(h('div', { class: 'exm-dim' }, t('clippedHint')));
    });
    buf.replaceChildren(...lines);
    // 同じスレッドを描き直すとき (本文の読み込みが進んだときなど) は、読んでいる位置を変えない
    buf.scrollTop = keepScroll ? top : 0;
  }

  // M: HTML と文字の表示を切り替える (Wanderlust の M と同じく、表示のしかたを変えて出し直す)
  function toggleFormat() {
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
      ...EXM_HELP.map(([k, keys]) =>
        keys == null
          ? h('div', { class: 'exm-hdr exm-help-sec' }, span('exm-hk', t(k)))
          : h('div', { class: 'exm-text' }, h('span', { class: 'exm-key exm-help-key' }, ...exmKeyChips(document, exmHelpKeys(keys))), t(k)),
      ),
      h('div', { class: 'exm-blank' }, ' '),
      h('div', { class: 'exm-dim' }, t('helpNote')),
    );
    ui.message.buf.scrollTop = 0;
    state.view = 'help';
    state.threadKey = '';
    modeline(ui.message.mode, 'Help', '*help*', false);
    renderSummary(); // 表示中の行の色を消す (メッセージ欄はキーの一覧)
  }

  // ---------- 専用ウィンドウ (C-c w) ----------
  //  Windows / Linux の Chrome のふつうのタブでは、Ctrl+N と Ctrl+W をブラウザが先に取り、ページに届かない。
  //  拡張機能が開くポップアップのウィンドウはアプリのウィンドウ扱いで、ブラウザが先に取るキーがないので、
  //  background.js にタブごと移してもらう (書きかけの下書きも消えない)。専用ウィンドウでもう一度押すと、ふつうのウィンドウへ戻す
  async function ownWindow() {
    if (!alive()) return;
    const to = await chrome.runtime.sendMessage({ type: 'exm-own-window' }).catch(() => null);
    if (to !== 'popup' && to !== 'normal') return echo(t('ownWindowFailed'), 'exm-warn');
    echo(t(to === 'popup' ? 'ownWindowOn' : 'ownWindowOff'));
    // 移ったウィンドウでも、そのまま続けて打てるようにする
    if (state.view === 'draft' && state.draft?.ta.isConnected) state.draft.ta.focus({ preventScroll: true });
  }

  // ---------- キーの一覧の別ウィンドウ (C-?) ----------
  //  Document Picture-in-Picture のウィンドウ (ほかのウィンドウより手前に出続ける) に一覧を出し、見ながら操作できるようにする。
  //  開けないとき (古い Chrome など) は、拡張機能のページを別ウィンドウで開く (background.js)。もう一度押すと閉じる
  let helpWin = null;
  async function helpWindow() {
    if (helpWin && !helpWin.closed) {
      helpWin.close();
      helpWin = null;
      return echo(t('helpWindowClosed'));
    }
    try {
      const w = await window.documentPictureInPicture.requestWindow({ width: 480, height: 680 });
      exmHelpDoc(w.document, t);
      helpWin = w;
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
    if (MODIFIERS.includes(e.key)) return;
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
    modeline(ui.message.mode, state.htmlShown ? 'Message HTML' : 'Message', th ? `${th.subject}  ${pos}` : '', false);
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
    if (rowEls.length) state.total = listTotal();
    const hash = parseHash();
    const { folder } = hash;
    const fkey = folders.map((f) => f.hash + f.unread).join('|') + folder + state.total;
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

    const threadOpen = !!firstShown('h2.hP');
    // 一覧が見えていないとき (分割表示でない Gmail でスレッドを開いている間) は、前の一覧をそのまま使う
    if (rowEls.length || !threadOpen) {
      const rows = rowEls.map(readRow);
      const key = folder + hash.page + state.total + rows.map((r) => r.id + (r.unread ? 'U' : '') + (r.starred ? '$' : '') + r.subject).join('|');
      if (force || key !== state.rowsKey) {
        rowsChanged = true;
        const curId = state.rows[state.rowCur]?.id;
        if (folder !== state.listFolder) state.rowCur = 0;
        state.rows = rows;
        state.rowsKey = key;
        const sameList = folder === state.listFolder;
        state.listFolder = folder;
        // スレッドを開いた # にはページが入らないので、そのときは前のページのままにする
        if (!hash.thread || !sameList) state.listPage = hash.page;
        remapMarks(rows);
        // 同じ行を探す。スレッドに新しいメールが届くと行の ID が変わるので、見つからなければ同じスレッドの行
        let keep = rows.findIndex((r) => r.id === curId);
        if (keep < 0 && curId) keep = rows.findIndex((r) => r.tid === curId.split('/')[0]);
        if (keep >= 0) state.rowCur = keep;
        state.rowCur = Math.min(state.rowCur, Math.max(0, rows.length - 1));
      }
    }

    const th = state.view === 'message' ? readThread() : null;
    const tkey = th ? th.subject + th.messages.map((m) => m.from + m.date + (m.body == null ? 'c' : m.body.length)).join('|') + `#${th.labels.join(',')}` : '';
    // メッセージ欄は、中身が変わったときだけ描き直す (描き直す側の操作は threadKey を空にする)。
    // 描き直すと HTML の複製や選んでいる文字が消えるので、欄の切り替えなどでは描き直さない
    if (state.view === 'message' && tkey !== state.threadKey) {
      const prev = state.thread;
      const same = !!th && !!prev && th.tid === prev.tid && th.subject === prev.subject && th.messages.length === prev.messages.length;
      state.threadKey = tkey;
      state.thread = th;
      if (th) renderThread(th, same);
      else ui.message.buf.replaceChildren(h('div', { class: 'exm-dim' }, t('noThread')));
    }

    // 変わったときだけ描き直す (描き直すと、選んでいる文字やマウスでのスクロールの位置が消える)
    if (foldersChanged) renderFolders();
    // 一覧が空のままフォルダ欄が読み込まれたら、「読み込みを待っています」を「メールはありません」に描き直す
    if (rowsChanged || (foldersChanged && !state.rows.length)) renderSummary();
    renderMessageMode();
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
    state.view = 'message';
    state.shownId = r.id;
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

  // Space: まだ出していなければ出す。出していればスクロールし、最後まで読んだら次のメールへ
  function space() {
    if (state.view === 'help' && scrollMessage(1)) return;
    if (!isShown()) return displayCurrent();
    if (!scrollMessage(1)) nextMessage(1, false);
  }

  // ---------- 印 (Wanderlust の一時的な印) ----------
  //  d: 廃棄 (Gmail のゴミ箱へ)、o: refile (行き先は %all = アーカイブ、%trash、ラベル)、O: copy (ラベルを付ける)、*: target。
  //  x でまとめて実行し、u で外す。印を付けるとカーソルは次の行へ進む (Wanderlust と同じ)。
  //  d と o と O と z (スヌーズ) の付いた行には、外すまでほかの印を付けられない

  const RESERVED = ['d', 'o', 'O', 'z'];

  // o の行き先 (dest): '#all'、'#trash'、ラベルは 'label:名前' (名前はそのまま持ち、Gmail のメニューの項目の title と比べる)
  const isLabelDest = (dest) => !!dest?.startsWith('label:');
  const destLabel = (dest) => dest.slice(6);
  const destName = (dest) => (isLabelDest(dest) ? `%${destLabel(dest)}` : folderName(dest));
  // 今見ているラベルの名前 (ラベルの一覧でなければ '')
  const viewLabel = () => (state.listFolder.startsWith('#label/') ? folderName(state.listFolder).slice(1) : '');
  // 行き先にできない Gmail のフォルダ (迷惑メールへの移動は迷惑メールの報告になる。受信トレイやカテゴリへの移動はまだ作っていない)。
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
  // 補完の候補 c に共通する先頭 (大文字・小文字は区別しない。綴りは最初の候補のもの)
  function commonPrefix(c) {
    let p = c[0];
    for (const n of c) while (!n.toLowerCase().startsWith(p.toLowerCase())) p = p.slice(0, -1);
    return p;
  }
  // refile 先の候補 (Tab の補完): %all、%trash と、フォルダ欄のラベル
  const refileNames = () => ['%all', '%trash', ...state.folders.filter((f) => f.group === 'labels').map((f) => f.name)];
  // 答えを行き先にする。% は付けなくてもよい (%%foo は % で始まるラベル %foo)。行き先にできなければ ''
  // 大文字・小文字は区別しない (%ALL は %all、フォルダ欄の Work を work と打ってもよい)。Gmail のラベルの名前は大文字・小文字だけでは分けられない
  function parseDest(v) {
    const name = (v.startsWith('%') ? v : `%${v}`).slice(1).trim();
    const lc = name.toLowerCase();
    if (lc === 'all' || lc === 'trash') return `#${lc}`;
    if (!name || systemName(name) || lc.startsWith('category/')) return '';
    if (state.folders.some((f) => f.group === 'gmail' && f.name.toLowerCase() === `%${lc}`)) return '';
    const labels = state.folders.filter((f) => f.group === 'labels');
    const listed = labels.find((f) => f.name === `%${name}`) || labels.find((f) => f.name.toLowerCase() === `%${lc}`);
    return `label:${listed ? listed.name.slice(1) : name}`;
  }
  // o / O の印を付けたときのエコー欄
  function refileEcho(dest, mark = 'o') {
    if (dest === '#all' && viewLabel()) return echo(t('unlabelTo', `%${viewLabel()}`));
    // フォルダ欄は畳まれたラベルなどを読めないので、ないラベルでも印は付け、x の時に Gmail のメニューで確かめる
    if (isLabelDest(dest) && !knownLabel(destLabel(dest))) return echo(t('labelNotListed', destName(dest)), 'exm-warn');
    echo(t(mark === 'O' ? 'copyTo' : 'refileTo', destName(dest)));
  }
  // 空で答えたときの行き先: o は前回の行き先 (この一覧で使えなければ %all)、O は前回のラベル (なければ '' で、空の答えは断る)
  const destDefault = (mark) =>
    mark === 'O'
      ? state.lastLabel && !markRefused('O', state.lastLabel) ? state.lastLabel : ''
      : state.lastRefile && !markRefused('o', state.lastRefile) ? state.lastRefile : '#all';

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

  // d / o の印を付けられる一覧か。ゴミ箱・迷惑メール・下書きでは、行の削除ボタンが「完全に削除」や「下書きを破棄」になることがあるので付けない。
  // アーカイブ (%all への refile)、ラベルへの refile、スヌーズ (z) は受信トレイだけ (ほかの一覧では行が消えず、実行できたか分からない)。
  // ただしラベルの一覧の %all への refile は、そのラベルを外す (行が消える)
  function markRefused(mark, dest) {
    if (mark === '*') return '';
    // 受信トレイでだけ使えるもの (アーカイブとスヌーズ) は、そう伝える (ゴミ箱などでも「d や o は付けられない」より分かりやすい)
    const inbox = state.listFolder === '#inbox' || state.listFolder.startsWith('#category/');
    if (mark === 'o' && dest === '#all' && !inbox && !viewLabel()) return t('archiveInboxOnly');
    // ラベルへの refile は、受信トレイとラベルの一覧で (Gmail の「移動」で行が消える)。今見ているラベルへは移さない
    const sameAsView = typeof dest === 'string' && isLabelDest(dest) && !!viewLabel() && destLabel(dest).toLowerCase() === viewLabel().toLowerCase();
    if (mark === 'o' && isLabelDest(dest) && !inbox && !viewLabel()) return t('labelRefileInboxOnly');
    if (mark === 'o' && sameAsView) return t('refileSameLabel', `%${viewLabel()}`);
    // O (ラベルを付ける) は行が消えないので、どの一覧でも使える。行き先はラベルだけで、今見ているラベルには付けない (もう付いている)
    if (mark === 'O' && dest != null && !isLabelDest(dest)) return t('cannotCopy', destName(dest));
    if (mark === 'O' && sameAsView) return t('copySameLabel', `%${viewLabel()}`);
    if (mark === 'z' && !inbox) return t('snoozeInboxOnly');
    // 検索は # を文字に戻して (?from:bob in:trash の形) 見る。in: の前が英数字なら別の語 (login: など)
    if (['#trash', '#spam', '#drafts'].includes(state.listFolder) || /^\?(?:.*[^\w])?in:(trash|spam|drafts?|anywhere)\b/i.test(folderName(state.listFolder)))
      return t('cannotMarkHere', folderName(state.listFolder));
    return '';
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
    state.rowCur = Math.min(state.rowCur + 1, state.rows.length - 1);
    renderSummary();
  }

  // o: refile の行き先をミニバッファで聞く。行き先は %all (アーカイブ)、%trash、ラベル。空なら前回の行き先。
  // O (mark が 'O'): 付けるラベルを聞く。空なら前回のラベル
  function askRefile(done, { here = true, mark = 'o' } = {}) {
    if (here) {
      if (!markable()) return echo(t('noTarget'), 'exm-warn');
      const cur = markOf(state.rows[state.rowCur]);
      if (RESERVED.includes(cur)) return echo(t('alreadyMarked', cur), 'exm-warn');
    }
    // O は行き先を聞く前に、この一覧で付けられるかを見る (ゴミ箱など)
    const refusedHere = mark === 'O' && markRefused('O');
    if (refusedHere) return echo(refusedHere, 'exm-warn');
    const copy = mark === 'O';
    const names = copy ? refileNames().slice(2) : refileNames();
    const withPct = (v) => (v.startsWith('%') ? v : `%${v}`);
    const def = destDefault(mark);
    prompt(copy ? (def ? t('promptCopy', destName(def)) : t('promptCopyNoDefault')) : t('promptRefile', destName(def)), {
      complete(v) {
        // g と同じく、大文字・小文字は区別しない (綴りは候補のものにする)
        const c = names.filter((n) => n.toLowerCase().startsWith(withPct(v).toLowerCase()));
        if (!c.length) return { value: v, hint: '' };
        const p = commonPrefix(c);
        return { value: p.length >= withPct(v).length ? p : v, hint: c.slice(0, 8).join('  ') };
      },
      onDone(v) {
        // %all と %trash は、前の方を 2 文字以上打った (%tr、%al など) ときも、ひとつに決まればそれにする。
        // ただし同じ名前のラベルがフォルダ欄にあれば、そのラベル (ラベル a や tr を %all や %trash にしない)。
        // ラベルは打ったとおりに使う (フォルダ欄に出ていないラベルを、出ている別のラベルと取り違えないように。補完は Tab で)
        const s = withPct(v);
        const ls = s.toLowerCase();
        const hits = copy || names.some((n) => n.toLowerCase() === ls) || s.length < 3 ? [] : ['%all', '%trash'].filter((n) => n.startsWith(ls));
        if (copy && !v && !def) return echo(t('copyNoLabel'), 'exm-warn');
        const dest = !v ? def : parseDest(hits.length === 1 ? hits[0] : s);
        if (copy && !isLabelDest(dest)) return echo(t('cannotCopy', s), 'exm-warn');
        if (!dest) return echo(t(categoryName(s.slice(1)) ? 'cannotRefileCategory' : 'cannotRefile', s), 'exm-warn');
        const finish = (create) => {
          if (!markRefused(mark, dest)) {
            if (!copy && dest !== '#trash') state.lastRefile = dest;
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
    const dest = mark === 'O' ? state.lastLabel : state.lastRefile;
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
  // 印の付いた ID が一覧から消えたら、同じスレッドの行がひとつだけならそちらへ印を移す
  function remapMarks(rows) {
    // 一覧がいっとき空に見えることがある (Gmail が描き直している途中) ので、空のときは何もしない
    if (!state.marks.size || !rows.length || state.marksFolder !== markScope()) return;
    const ids = new Set(rows.map((r) => r.id));
    for (const [id, m] of [...state.marks]) {
      if (ids.has(id)) continue;
      const same = rows.filter((r) => r.tid === m.tid);
      if (same.length === 1 && !state.marks.has(same[0].id)) state.marks.set(same[0].id, m);
      state.marks.delete(id);
    }
  }

  // 一覧の行を、カーソルを乗せると出るボタンで操作し、行が一覧から消えるのを待つ
  async function actOnRow(id, kind) {
    const el = findRowEl(id);
    if (!el || !shown(el)) return false;
    // ボタンは class で探し、「削除」「アーカイブ」であることを文言でも確かめる。
    // ゴミ箱などでは同じ場所が「完全に削除」になるので、文言が違えば押さない
    const cand =
      (kind === 'trash'
        ? el.querySelector('td.bq4 li.bru') || [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'trash'))
        : el.querySelector('td.bq4 li.brq') || [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'archive')));
    const btn = cand && isLabel(cand, kind) ? cand : null;
    if (!btn) return false;
    press(btn);
    gmailOps++;
    if (state.shownId === id) state.shownId = '';
    // 押した後は、C-g でも行が消えるのを待つ (消えた行を失敗に数えないように)
    return !!(await holdingCancel(() => waitFor(() => !el.isConnected || !shown(el), 3000)));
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

  // 「1 行ずつやり直す」の印 (ラベルの付いた行と付いていない行が混ざっていた)
  const MIXED = Symbol('mixed');
  // labelItem で「新規作成」から作って付けた (setLabel で、付いたことを確かめる)
  const CREATED = Symbol('created');

  // 行 ids にチェックを入れて act() で操作し、行が一覧から消えるのを待つ。act() はできたら true、C-g なら null、だめなら理由の文言を返す。
  //  1. Gmail でチェックの入っている行は、利用者が入れたものも外す (ツールバーはチェックの入った行すべてに効くため。戻さない)
  //  2. 対象の行にチェックを入れ、チェックの入った行が対象とちょうど同じか確かめる (違えば何も押さない)
  //  stay: 行が消えない操作 (ラベルを付ける)。act() が true なら、行が消えるのを待たずにできたことにする。
  //  終わったらメニューを閉じ、自分で入れたチェックを外す (行が消える操作でできたときは、行と一緒に消える)。
  //  返すのは { done: できた行の ID, reason, cancelled }
  //  行は要素ではなく ID でそのつど探す (Gmail が一覧を描き直すと、行の要素が入れ替わるため)。
  //  Gmail で操作する前にやめたときは、どの行もできていない (行が見えなかっただけで、できたことにしない)
  async function onChecked(ids, act, { stay = false } = {}) {
    const visible = (id) => {
      const el = findRowEl(id);
      return !!el && shown(el);
    };
    const gone = () => new Set(ids.filter((id) => !visible(id)));
    const idSet = new Set(ids);
    const mineChecked = () => visibleRowEls().filter((el) => isChecked(el) && idSet.has(rowIds(el).id));
    let acted = false;
    // reason: '' はできた、null は C-g、MIXED は 1 行ずつやり直す、文字はできなかった理由。
    // できたときもメニューが残っていれば閉じる (一覧が空になると、Gmail の「移動」のメニューが開いたまま残る)
    const end = async (reason) => {
      await closeMenu();
      if (reason !== '' || stay) {
        for (const el of mineChecked()) press(rowBox(el));
        // チェックが外れたと見えるまで待つ (見えるのが遅れると、次の操作の始めにもう一度押して、チェックを入れ直してしまう)
        for (let i = 0; i < 20 && mineChecked().length; i++) await sleep(50);
      }
      ui.root.focus({ preventScroll: true });
      const done = !acted ? new Set() : stay ? new Set(reason === '' ? ids : []) : gone();
      // 一覧から消えた行は、メッセージ欄に出しているものでなくなる (actOnRow と同じ)
      if (!stay && done.has(state.shownId)) state.shownId = '';
      return { done, reason: reason || '', cancelled: reason === null };
    };
    const els = ids.map(findRowEl);
    if (els.some((el) => !el || !shown(el) || !rowBox(el))) return end(t('noTarget'));
    for (const el of visibleRowEls()) if (isChecked(el)) press(rowBox(el));
    for (const el of els) press(rowBox(el));
    const want = [...ids].sort().join('\n');
    if (!(await waitFor(() => checkedIds().sort().join('\n') === want, 2000))) return end(state.cancel ? null : t('checkMismatch'));
    const res = await act();
    if (res !== true) return end(res);
    acted = true;
    if (stay) return end('');
    ui.root.focus({ preventScroll: true });
    // Gmail で決めた後は、C-g でも行が消えるのを待つ (消えた行の印を残さないように)
    for (let i = 0; i < 40 && gone().size < ids.length; i++) await sleep(100);
    return end(gone().size === ids.length ? '' : state.cancel ? null : t('notGone'));
  }

  // 「移動」のメニューで、ラベル name へ移す。絞り込み欄に名前を入れ、title がちょうど同じ項目が選ばれているときだけ Enter を送る
  // (項目のクリックは効かないことがある。合う項目がないと「"…" (新規作成)」が選ばれるので、そのときは送らない)
  async function moveTo(name, create = false) {
    if (systemName(name)) return t('cannotRefile', `%${name}`);
    await closeMenu(); // 前に開いたまま残ったメニューは、先に閉じておく
    const btn = firstShown('.G-atb [role="button"].ns');
    if (!btn || !labelStarts(btn, 'moveTo')) return t('noButton');
    const before = new Set(openMenus());
    press(btn);
    // Gmail は「移動」のメニューの要素を使い回す。前に決めた後のメニューは画面に残ることがあり (ボタンの aria-expanded は false、
    // 絞り込み欄に前の名前が残る)、Escape では閉じない。ボタンを押すと、その要素が開き直る (aria-expanded が true、絞り込み欄が空)
    const reopened = (m) => btn.getAttribute('aria-expanded') === 'true' && m.querySelector('input.bqf').value === '';
    const menu = await waitFor(() => openMenus().find((m) => hasFilter(m) && (!before.has(m) || reopened(m))), 3000);
    if (!menu) return state.cancel ? null : t('noMenu');
    const items = () => [...menu.querySelectorAll('[role="menuitem"].J-N:not(.J-JK)')].filter(shown);
    const input = await filterMenu(menu, name, items);
    const exact = () => pickItem(items(), name);
    if (state.cancel) return null;
    learnLabels(items().map(itemName));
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

  // 「その他」→「ラベルを付ける」のサブメニューを開いて返す。開けなければ理由の文言、C-g なら null
  async function openLabelMenu() {
    const more = firstShown('.G-atb [role="button"].nf');
    if (!more || !labelStarts(more, 'more')) return t('noButton');
    const labelAs = (m) => [...m.querySelectorAll('[role="menuitem"].J-Ph')].find((i) => shown(i) && labelStarts(i, 'labelAs'));
    // 前に開いたまま残ったメニューは、先に閉じておく。「その他」のメニューが Escape で閉じずに残っていれば、それを使う
    // (もう一度「その他」を押すと、開いている「その他」のメニューは閉じてしまう)
    await closeMenu();
    let moreMenu = openMenus().find(labelAs);
    if (moreMenu) {
      // 残った「その他」では、同じ「ラベルを付ける」にカーソルを乗せ直してもサブメニューが開かない (実際の Gmail)。
      // いったんほかの項目に乗せてから乗せる
      const other = [...moreMenu.querySelectorAll('[role="menuitem"]')].find((i) => shown(i) && !labelStarts(i, 'labelAs'));
      other?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, view: window }));
    } else {
      const before = new Set(openMenus());
      press(more);
      // 「その他」のメニューが開いて、「ラベルを付ける」を探す (詳細なツールバーでは、ここにないことがある)
      moreMenu = await waitFor(() => newMenu(before), 3000);
    }
    if (!moreMenu) return state.cancel ? null : t('noLabelMenu');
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

  // ラベルの一覧で、ツールバーの「ラベル「…」を削除」を押す (ボタンの名前に今のラベルの名前が入っていることを確かめる)
  function removeViewLabel() {
    const name = viewLabel();
    const quoted = quotedNames(name);
    const btn = [...document.querySelectorAll('.G-atb [role="button"].nv')].find((b) => shown(b) && quoted.some((q) => (b.getAttribute('aria-label') || '').includes(q)));
    if (!btn) return t('noButton');
    press(btn);
    gmailOps++;
    return true;
  }

  // 分割表示でない Gmail でスレッドを開いていると一覧が見えない。行のボタンを押す前に一覧に戻る
  async function showList() {
    if (!visibleRowEls().length && parseHash().thread) {
      location.hash = listHash();
      await waitFor(() => visibleRowEls().length, 5000);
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
    // ツールバーでまとめて行う印: ラベルへの refile、ラベルの一覧の %all への refile (ラベルを外す)、O (ラベルを付ける)
    const viaToolbar = (mark, m) => mark === 'O' || (mark === 'o' && (isLabelDest(m.dest) || (m.dest === '#all' && viewLabel())));
    const toolbarAct = (mark, dest, rows, create) => () =>
      mark === 'O' ? copyTo(destLabel(dest), rows, create) : isLabelDest(dest) ? moveTo(destLabel(dest), create) : removeViewLabel();
    try {
      await showList();
      for (const mark of ['d', 'o', 'O', 'z']) {
        const list = todo.filter(([, m]) => m.mark === mark);
        if (!list.length) continue;
        label = t({ d: 'disposing', o: 'refiling', O: 'copying', z: 'snoozing' }[mark]);
        echo(label);
        // 行き先ごとにまとめる
        const groups = new Map();
        const creates = new Set(); // なければ作る行き先 (まとまりのどれかの印が「作る」なら作る)
        for (const [id, m] of list) {
          if (!viaToolbar(mark, m)) continue;
          if (parseHash().folder !== state.listFolder || markRefused(mark, m.dest)) failed++;
          else {
            groups.set(m.dest, [...(groups.get(m.dest) || []), id]);
            if (m.create) creates.add(m.dest);
          }
        }
        for (const [dest, ids] of groups) {
          if ((cancelled = state.cancel)) break;
          const stay = mark === 'O';
          let res = await onChecked(ids, toolbarAct(mark, dest, ids.length, creates.has(dest)), { stay });
          batched = true;
          // ラベルの付いた行と付いていない行が混ざっていたら、1 行ずつやり直す
          if (res.reason === MIXED) {
            const done = new Set();
            let why = '';
            for (const id of ids) {
              if ((cancelled = state.cancel)) break;
              const one = await onChecked([id], toolbarAct(mark, dest, 1, creates.has(dest)), { stay });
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
        for (const [id, m] of list) {
          if (viaToolbar(mark, m)) continue;
          if ((cancelled = state.cancel)) break;
          const kind = mark === 'd' || m.dest === '#trash' ? 'trash' : 'archive';
          // Gmail の画面が別の一覧に変わっていたり、ここでは付けられない印だったりしたら実行しない
          if (parseHash().folder !== state.listFolder || markRefused(mark, m.dest)) failed++;
          else if (mark === 'z') {
            const res = await snoozeRow(id, m.dest);
            if (res === true) state.marks.delete(id);
            else if (res == null) cancelled = true;
            else {
              failed++;
              reason = res;
            }
            if (cancelled) break;
          } else if (await actOnRow(id, kind)) state.marks.delete(id);
          else failed++;
        }
        if (cancelled) break;
      }
    } finally {
      setBusy(false);
      state.cancel = false;
    }
    refresh();
    renderSummary();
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

  // 覚えておいた行 { id, tid } の、今の ID。新しいメールで ID が変わっていたら、同じスレッドの行が 1 つだけのときにその行
  function targetId({ id, tid }) {
    const el = findRowEl(id);
    if (el && shown(el)) return id;
    const same = visibleRowEls().filter((e) => rowIds(e).tid === tid);
    return same.length === 1 ? rowIds(same[0]).id : '';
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
    const target = { id: r.id, tid: r.tid };
    const folder = state.listFolder;
    const back = parseHash().thread ? location.hash : '';
    const got = {};
    let res;
    setBusy(true);
    state.cancel = false;
    echo(t('readingLabels'));
    try {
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
        const p = commonPrefix(c);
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
    if (got.kept.length) showHint(t('commaLabelKept', got.kept.join(', ')));
  }

  // 足すもの add を先に、外すもの del を後に、1 つずつ反映する。今見ているラベルを外すのは最後に、e と同じボタンで (行が一覧から消える)
  async function applyLabels(target, folder, back, add, del, creates = []) {
    if (state.busy) return echo(t('marksBusy'), 'exm-warn');
    setBusy(true);
    state.cancel = false;
    echo(t('changingLabels'));
    const ops0 = gmailOps;
    const view = viewLabel().toLowerCase();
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
      const rowShown = () => {
        const el = findRowEl(id);
        return !!el && shown(el);
      };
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
              if (r === true || (!rowShown() && gmailOps > ops)) done.push(s);
              if (!rowShown()) {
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
          id = targetId(target);
          const res = id ? await onChecked([id], removeViewLabel) : { done: new Set(), reason: t('noTarget') };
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

  // 日時の書き方を読む。読めなければ null
  //   9:00 / 09:00 / 0900 / 900  次のその時刻 (今日のその時刻が過ぎていれば明日)
  //   12/24 9:00 / 12/24 0900    その日のその時刻 (年を書かずに今日より前の日なら来年)
  //   2027/1/5 9:00 / 12/24      年も書ける。時刻を書かなければ、Gmail の欄の時刻 (8:00) のまま
  //   全角の数字や「：」「／」も使える
  function parseWhen(text, now = new Date()) {
    const m = text
      .normalize('NFKC')
      .trim()
      // 日付と時刻の間には空白が要る (12/240900 は読まない)
      .match(/^(?:(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2}))?(?:(?:^|\s+)(\d{1,2}):?(\d{2}))?$/);
    if (!m || (!m[3] && !m[5])) return null;
    const time = m[5] ? { h: Number(m[4]), m: Number(m[5]) } : null;
    if (time && (time.h > 23 || time.m > 59)) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!m[3]) {
      const date = new Date(today);
      // 時刻は Date で組み立てて比べる (サマータイムの切り替わる日も、ずれないように)
      if (new Date(now.getFullYear(), now.getMonth(), now.getDate(), time.h, time.m) <= now) date.setDate(date.getDate() + 1);
      return { date, time };
    }
    const [mo, d] = [Number(m[2]) - 1, Number(m[3])];
    // 2/30 のような日は Date が次の月にずらすので、ずれたら読めない日
    const day = (y) => {
      const date = new Date(y, mo, d);
      return date.getMonth() === mo && date.getDate() === d ? date : null;
    };
    let date = day(m[1] ? Number(m[1]) : now.getFullYear());
    if (date && !m[1] && date < today) date = day(now.getFullYear() + 1);
    return date ? { date, time } : null;
  }

  // 日時を見せる形 (12/24(木) 9:00)
  function whenText({ date, time }) {
    const wd = t('weekdays').split(',')[date.getDay()];
    const hm = time ? ` ${time.h}:${String(time.m).padStart(2, '0')}` : '';
    return `${date.getMonth() + 1}/${date.getDate()}(${wd})${hm}`;
  }

  // Gmail の日付・時刻の欄と同じ書き方で書く。欄に最初から入っている値 (sample) と同じになる書き方を、
  // Intl の書き方から探す (日本語なら 2026/12/24 と 9:00、英語なら Dec 24, 2026 と 9:00 AM など)。見つからなければ 2026/12/24 と 9:00
  function sameFormat(sample, probes, target, optionSets) {
    const norm = (s) => s.replace(/[\u202f\u00a0]/g, ' ').trim();
    const locales = [...new Set([document.documentElement.lang, navigator.language, 'ja-JP', 'en-US', 'en-GB'].filter(Boolean))];
    for (const loc of locales) {
      for (const o of optionSets) {
        let f;
        try {
          f = new Intl.DateTimeFormat(loc, o);
        } catch {
          continue;
        }
        if (probes.some((p) => norm(f.format(p)) === norm(sample))) return norm(f.format(target));
      }
    }
    return null;
  }
  // 日付の欄には、最初は今日か、その近くの日付が入っている (夜遅くは明日になることがある)
  const nearDays = () => Array.from({ length: 10 }, (_, i) => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + i - 2);
  });
  const gmailDateText = (sample, date) =>
    sameFormat(sample, nearDays(), date, [
      { year: 'numeric', month: '2-digit', day: '2-digit' },
      { year: 'numeric', month: 'numeric', day: 'numeric' },
      { year: 'numeric', month: 'short', day: 'numeric' },
      { year: 'numeric', month: 'long', day: 'numeric' },
    ]) ?? `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;
  // 時刻の欄には、最初は 8:00 などが入っている (何時かは決めずに、0 時から 23 時まで試す)
  function gmailTimeText(sample, { h, m }) {
    const at = (hh, mm) => new Date(2000, 0, 1, hh, mm);
    const mm = Number(sample.match(/:(\d{2})/)?.[1] ?? 0);
    const probes = Array.from({ length: 24 }, (_, hh) => at(hh, mm));
    return (
      sameFormat(sample, probes, at(h, m), [
        { hour: 'numeric', minute: '2-digit' },
        { hour: 'numeric', minute: '2-digit', hour12: false },
        { hour: 'numeric', minute: '2-digit', hour12: true },
        { hour: '2-digit', minute: '2-digit', hour12: false },
      ]) ?? `${h}:${String(m).padStart(2, '0')}`
    );
  }

  // 欄に書き込んで、Gmail に読ませる (欄を離れたときに Gmail が値を確かめる)
  function setField(input, value) {
    input.focus();
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
  }

  // 中の文字のある要素の文字 (見えていない要素のものも含む)
  const leafTexts = (root) =>
    [...root.querySelectorAll('*')].filter((e) => !e.children.length).map((e) => e.textContent.trim()).filter(Boolean);

  // Gmail の「日付と時間を選択」の画面 (文字の欄が 2 つあるダイアログ。作成ウィンドウと端末風の画面は除く)
  const snoozeDialog = () =>
    [...document.querySelectorAll('[role="dialog"]')].find(
      (d) => !ui.root.contains(d) && shown(d) && !d.querySelector('input[name="subjectbox"]') && d.querySelectorAll('input[type="text"]').length >= 2,
    );

  // 行をスヌーズする。できたら true、C-g で止めたら null、できなければ理由の文言
  async function snoozeRow(id, when) {
    const el = findRowEl(id);
    if (!el || !shown(el)) return t('noTarget');
    const cand = el.querySelector('td.bq4 li.brv') || [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'snooze'));
    if (!cand || !isLabel(cand, 'snooze')) return t('noButton');
    press(cand);
    const menu = await waitFor(
      () => [...document.querySelectorAll('[role="menu"]')].find((m) => !ui.root.contains(m) && shown(m) && m.querySelector('[role="menuitem"]')),
      2000,
    );
    if (!menu) return state.cancel ? null : t('snoozeNoMenu');
    // 「日付と時間を選択」(文言で探し、見つからなければメニューの最後の項目)
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    press(items.find((i) => isLabel(i, 'pickDate')) || items.at(-1));
    const dlg = await waitFor(snoozeDialog, 3000);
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
      if (state.shownId === id) state.shownId = '';
      return (await waitFor(() => !el.isConnected || !shown(el), 3000)) ? true : t('snoozeNotGone');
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
    const r = state.rows[state.rowCur];
    askSnooze(async (when) => {
      if (state.busy) return echo(t('marksBusy'), 'exm-warn');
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

  // 一覧の行のボタン (カーソルを乗せると出るもの) で、そのスレッドを操作する
  function rowAction(kind) {
    const r = state.rows[state.rowCur];
    const el = r && findRowEl(r.id);
    if (!el) return echo(t('noTarget'), 'exm-warn');
    let btn = null;
    if (kind === 'star') btn = el.querySelector('td.apU [role="button"], td.apU span');
    else if (kind === 'toggleUnread')
      btn = [...el.querySelectorAll('td.bq4 li')].find((li) => isLabel(li, 'unread') || isLabel(li, 'read'));
    if (!btn) return echo(t('noButton'), 'exm-warn');
    press(btn);
    setTimeout(() => refresh(), 300);
  }

  // ---------- 下書き (Gmail の作成ウィンドウを、端末風の下書きバッファで書く) ----------
  //  Gmail の作成ウィンドウは端末風の画面の裏に置いたまま、宛先・件名・本文をこちらのバッファと行き来させる。
  //  送信や破棄は、作成ウィンドウのボタンを押して行う。

  const DRAFT_SEP = '--text follows this line--';
  const editors = () => [...document.querySelectorAll('div.Am[role="textbox"]')];

  // 本文の入力欄から親をたどって、同じ作成ウィンドウのボタンを探す。
  // ほかの作成ウィンドウまで含む高さに来たら止める (別のメールのボタンを押さないように)
  function findUp(from, sel) {
    for (let el = from.parentElement; el; el = el.parentElement) {
      if (el.querySelectorAll('div.Am[role="textbox"]').length > 1) return null;
      const hit = el.querySelector(sel);
      if (hit) return hit;
    }
    return null;
  }

  // 本文の入力欄から、宛先や件名の欄も含む作成ウィンドウ全体をたどる
  function composeRoot(editor) {
    let el = editor;
    while (el && !el.querySelector?.('input[name="subjectbox"]')) el = el.parentElement;
    return el || editor.closest('[role="dialog"]') || editor.parentElement;
  }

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
        const popped = await waitFor(() => editors().find((e) => e !== inline && !before.includes(e) && e.closest('[role="dialog"]')), 3000);
        if (popped) ed = popped;
      }
    }
    return ed;
  }

  const chipAddrs = (root, name) =>
    [...root.querySelectorAll(`div[name="${name}"] [data-hovercard-id]`)].map((c) => c.getAttribute('data-hovercard-id'));

  function readCompose(root, editor) {
    const field = (name) => {
      const typed = root.querySelector(`div[name="${name}"] input`)?.value.trim();
      return [...chipAddrs(root, name), ...(typed ? [typed] : [])].join(', ');
    };
    const headers = [`To: ${field('to')}`, `Cc: ${field('cc')}`];
    const bcc = field('bcc');
    if (bcc) headers.push(`Bcc: ${bcc}`);
    headers.push(`Subject: ${root.querySelector('input[name="subjectbox"]')?.value || ''}`);
    const body = editorText(editor);
    return `${headers.join('\n')}\n${DRAFT_SEP}\n${body}\n`;
  }

  // 引用 (blockquote) の中の各行に "> " を付ける。入れ子の引用は ">> " のように重ねる
  // text の中の引用の文字を、後ろから順に "> " 付きのものに置き換える (引用は本文の後ろにあるので、
  // 自分で書いた文に同じ文があっても引用の方を置き換える)
  function quoteInside(text, quotes) {
    let end = text.length;
    for (const bq of [...quotes].reverse()) {
      const q = bq.innerText.replace(/\n+$/, '');
      if (!q) continue;
      const at = text.lastIndexOf(q, end - q.length);
      if (at < 0) continue;
      text = text.slice(0, at) + quoteText(bq) + text.slice(at + q.length);
      end = at;
    }
    return text;
  }

  function quoteText(bq) {
    const text = quoteInside(bq.innerText.replace(/\n+$/, ''), topQuotes(bq));
    return text
      .split('\n')
      .map((l) => (l.startsWith('>') ? `>${l}` : l.trim() ? `> ${l}` : '>'))
      .join('\n');
  }
  // el の中の、いちばん外側の引用
  const topQuotes = (el) =>
    [...el.querySelectorAll('blockquote')].filter((b) => {
      const outer = b.parentElement.closest('blockquote');
      return !outer || outer === el || !el.contains(outer);
    });

  // 本文の入力欄の文字。空のときに出る案内 (「/ を押して文書作成サポートを利用する」など) は除く。
  // 引用は、Wanderlust の引用と同じく行の頭に "> " を付けて見せる
  function editorText(editor) {
    let text = editor.innerText;
    for (const el of editor.querySelectorAll('[contenteditable="false"], [aria-hidden="true"], [data-placeholder]')) {
      const s = el.innerText?.trim();
      if (s) text = text.replace(s, '');
    }
    text = quoteInside(text, topQuotes(editor));
    if (!editor.textContent.trim()) text = '';
    return text.replace(/\n+$/, '');
  }

  // 宛先をカンマ (、) で区切る。"Doe, John" <john@example.com> のような引用符の中のカンマでは区切らない
  function splitAddrs(v) {
    const out = [];
    let cur = '';
    let q = false;
    for (const ch of v) {
      if (ch === '"') q = !q;
      if (!q && (ch === ',' || ch === '、')) {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out;
  }

  function parseDraft(text) {
    const lines = text.split('\n');
    let sep = lines.indexOf(DRAFT_SEP);
    if (sep < 0) sep = lines.findIndex((l) => l === '');
    if (sep < 0) sep = lines.length;
    const hd = { to: '', cc: '', bcc: '', subject: '' };
    let last = '';
    for (const line of lines.slice(0, sep)) {
      const m = line.match(/^([A-Za-z-]+):\s?(.*)$/);
      if (m && Object.hasOwn(hd, m[1].toLowerCase())) {
        last = m[1].toLowerCase();
        hd[last] = m[2];
      } else if (last && /^\s/.test(line)) hd[last] += ' ' + line.trim(); // 折り返した行
    }
    const addrs = (v) => {
      const seen = new Set();
      return splitAddrs(v)
        .map((a) => a.trim())
        .filter(Boolean)
        .map((a) => (a.match(/<([^>]+)>/)?.[1] || a).trim())
        .filter((a) => !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase()));
    };
    return { to: addrs(hd.to), cc: addrs(hd.cc), bcc: addrs(hd.bcc), subject: hd.subject.trim(), body: lines.slice(sep + 1).join('\n') };
  }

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
    for (const a of want) {
      if (have.includes(a.toLowerCase())) continue;
      input.focus();
      input.value = a;
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await sleep(60);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      await sleep(120);
    }
  }

  // 本文を貼り付けで置き換える。リッチテキストの返信で隠れている引用 (「…」の部分) は残す
  function setBody(editor, text) {
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    // 畳まれたままの引用は残す (開いた引用は、"> " 付きの文として書き直す)
    const quote = [...editor.querySelectorAll('.gmail_quote, .adL')].find((q) => !shown(q));
    if (quote) {
      let top = quote;
      while (top.parentElement !== editor) top = top.parentElement;
      range.setEndBefore(top);
    }
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }

  // 空白の違い (改行の数、末尾の空白など) を無視して比べるための形
  const squash = (s) => s.replace(/[\s\u00a0]+/g, '');
  // 本文を変えたかどうかは、改行や空行の違いも変更として見る (行末の空白と末尾の改行だけはそろえる)
  const near = (s) => s.replace(/\u00a0/g, ' ').replace(/[ \t]+$/gm, '').replace(/\n+$/, '');
  const addrKey = (list) => list.map((a) => a.toLowerCase()).sort().join(',');

  // 作成ウィンドウに書き写せたか確かめる。宛先は @ を含むものはアドレスで、名前だけのものは数で比べる
  function draftMismatch(d, v, bodyPushed) {
    for (const name of ADDRESS_FIELDS) {
      const typed = d.root.querySelector(`div[name="${name}"] input`)?.value.trim();
      const have = [...chipAddrs(d.root, name), ...(typed ? [typed] : [])];
      const want = v[name];
      const same = want.every((a) => a.includes('@')) ? addrKey(have) === addrKey(want) : have.length === want.length;
      if (!same) return name;
    }
    const subj = d.root.querySelector('input[name="subjectbox"]');
    if (subj && subj.value !== v.subject) return 'subject';
    if (bodyPushed && squash(editorText(d.editor)) !== squash(v.body)) return 'body';
    return '';
  }

  // バッファの内容を Gmail の作成ウィンドウに書き写す。
  // 戻り値: '' 書き写せた / 'gone' 作成ウィンドウがない / 'busy' 書き写している途中 / 'mismatch' 書き写せなかった
  //  本文は変えたときだけ書き写す (書き写すと書式なしの文字になるので、署名や転送の書式を残すため)
  async function pushDraft() {
    const d = state.draft;
    if (!d || !d.editor.isConnected) return 'gone';
    if (d.busy || d.completing) return 'busy'; // completing: 宛先の補完で Gmail の宛先欄を使っている
    const value = d.ta.value;
    const v = parseDraft(value);
    const body = v.body.replace(/\n+$/, '');
    const bodyPushed = near(body) !== near(d.syncedBody);
    d.busy = true;
    d.ta.readOnly = true; // 書き写しの途中は打てない (日本語の変換や貼り付けも)
    try {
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
      await sleep(150);
      if (!d.editor.isConnected) return 'gone';
      if (draftMismatch(d, v, bodyPushed)) return 'mismatch';
      d.syncedBody = editorText(d.editor);
      d.synced = readCompose(d.root, d.editor);
      d.dirty = d.ta.value !== value;
      d.leaveAnyway = false;
      return '';
    } finally {
      d.busy = false;
      d.ta.readOnly = d.sending;
      if (state.view === 'draft' && state.draft === d) {
        d.ta.focus({ preventScroll: true });
        renderDraftMode();
      }
    }
  }

  // pushDraft の結果をエコー欄に出す。書き写せたら真
  function pushed(result) {
    if (!result) return true;
    if (result === 'busy') echo(t('draftBusy'), 'exm-warn');
    else echo(t(result === 'gone' ? 'composeGone' : 'pushMismatch'), 'exm-warn');
    // 書き写せなかったと伝えたので、次に Gmail の画面に戻る操作 (` / C-c `) は止めない
    if (result === 'mismatch' && state.draft) state.draft.leaveAnyway = true;
    return false;
  }

  function renderDraftMode() {
    const d = state.draft;
    if (!d) return;
    const subj = parseDraft(d.ta.value).subject;
    modeline(ui.message.mode, 'Draft', `*draft*  ${subj}`, true, d.dirty ? '**' : '--');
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
    state.draft = null; // 補完の一覧も一緒に消える
    html.classList.remove('exm-drafting');
    state.view = 'message';
    state.threadKey = '';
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
      return echo(t('noButton'), 'exm-warn');
    }
    // 引用付きの返信 (A): Gmail が「…」に畳んでいる元のメールを開いて、本文に入れる
    if (kind === 'cite') await openTrimmed(editor);
    // Gmail が宛先や署名を入れ終わるのを待つ (中身が 0.4 秒変わらなくなるまで、長くても 3 秒)
    for (let last = '', same = 0, end = Date.now() + 3000; same < 4 && Date.now() < end && !state.cancel; ) {
      await sleep(100);
      const now = editor.innerText + composeRoot(editor).querySelectorAll('[data-hovercard-id]').length;
      same = now === last ? same + 1 : 0;
      last = now;
    }
    if (state.cancel) return quit();
    const root = composeRoot(editor);
    const ta = h('textarea', { class: 'exm-draft', spellcheck: 'false', autocomplete: 'off' });
    ta.value = readCompose(root, editor);
    const d = { root, editor, ta, dirty: false, seq: [], uarg: null, busy: false, sending: false };
    // Emacs 風の編集 (editCommands): mark はマークの位置 (null はなし)、markActive はマークから point までを選んで見せているか、
    // last は直前のコマンド (続けて切り取ると 1 件にまとめる)、before はマークを編集に合わせて動かすための前の値
    Object.assign(d, { mark: null, markActive: false, last: null, before: ta.value });
    d.synced = ta.value;
    d.syncedBody = editorText(editor);
    state.draft = d;
    protectSeparator(ta);
    let modeFrame = 0;
    ta.addEventListener('input', () => {
      d.dirty = true;
      d.leaveAnyway = false; // 書き直したので、書き写せないときはもう一度知らせてから戻る
      // モード行 (** と件名) は、打つたびではなく描画のたびに 1 回だけ直す
      if (!modeFrame) modeFrame = requestAnimationFrame(() => {
        modeFrame = 0;
        if (state.draft === d && state.view === 'draft') renderDraftMode();
      });
    });
    ta.addEventListener('input', () => {
      // マークは編集に合わせて動かす (Emacs のマーカーと同じ)。編集したらリージョンは見せない
      if (d.mark != null) d.mark = exmEdit.shift(d.before, ta.value, d.mark);
      d.before = ta.value;
      d.markActive = false;
    });
    // クリックでカーソルを動かしたら、リージョンは見せない (マークは残す)。切り取りの続きも切る
    ta.addEventListener('mousedown', () => {
      d.markActive = false;
      d.last = null;
    });
    // 貼り付け (C-v やメニュー) は、見せているリージョンを置き換えずに point に入れる。貼った文は kill ring にも入れる
    ta.addEventListener('paste', (e) => {
      deactivateMark(d);
      const text = e.clipboardData?.getData('text/plain')?.replace(/\r\n?/g, '\n');
      if (text && text !== state.killRing[0]) pushKill(text, false);
    });
    ta.addEventListener('keydown', draftKey);
    for (const type of ['keypress', 'keyup']) ta.addEventListener(type, (e) => e.stopPropagation());
    showDraft();
    // 新しいメールと転送は To: の行末、返信は本文の先頭にカーソルを置く
    const pos = kind === 'new' || kind === 'forward' ? ta.value.indexOf('\n') : ta.value.indexOf(DRAFT_SEP) + DRAFT_SEP.length + 1;
    ta.setSelectionRange(pos, pos);
    ta.scrollTop = 0;
    echo(t('draftHelp'));
  }

  // ---------- 下書きでの補完 (TAB) ----------
  //  Wanderlust と同じく、To / Cc / Bcc の行では宛先を、行頭では項目名を補完する。
  //  候補が 1 つならそのまま入れ、複数なら右上の欄に *Completions* を出す。続けて TAB で候補を順に入れ、Enter で決める。
  //  宛先の候補は、裏に置いた Gmail の作成ウィンドウの宛先欄に文字を送り、Gmail が出す候補 (連絡先) を読む。

  const FIELD_NAMES = ['To: ', 'Cc: ', 'Bcc: ', 'Subject: '];
  const ADDRESS_FIELDS = ['to', 'cc', 'bcc'];

  function renderCompletions() {
    const c = state.draft.comp;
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

  function closeCompletions(revert = false) {
    const d = state.draft;
    const c = d?.comp;
    if (!c) return;
    if (revert) replaceRange(c.start, c.end, c.token);
    d.comp = null;
    renderSummary();
  }

  // 下書きの start..end を text に置き換える (元に戻す (Ctrl+Z) の履歴にも残るように、入力として入れる)
  function replaceRange(start, end, text) {
    const ta = state.draft.ta;
    ta.focus({ preventScroll: true });
    replaceText(ta, start, end, text);
    const c = state.draft.comp;
    if (c) c.end = start + text.length;
  }

  // カーソルのある行が、どの項目の続きか (折り返した行は前の行の項目)
  function fieldAt(value, pos) {
    let ls = value.lastIndexOf('\n', pos - 1) + 1;
    while (ls > 0 && /^[ \t]/.test(value.slice(ls))) ls = value.lastIndexOf('\n', ls - 2) + 1;
    const m = value.slice(ls).match(/^([A-Za-z-]+):/);
    return m ? m[1].toLowerCase() : '';
  }

  // Gmail に宛先の候補を聞く
  async function gmailSuggest(token) {
    const root = state.draft.root;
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
    const key = (type, k) => input.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true }));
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

  const formatAddr = ({ name, email }) => {
    if (!name || name === email) return email;
    const n = /[",<>@;:()[\]\\]/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name;
    return `${n} <${email}>`;
  };

  async function draftTab() {
    const d = state.draft;
    const ta = d.ta;
    const v = ta.value;
    const pos = ta.selectionStart;
    const all = v.split('\n');
    const sep = all.indexOf(DRAFT_SEP);
    const sepAt = all.slice(0, sep).join('\n').length + (sep > 0 ? 1 : 0);
    // 本文では字下げ (タブ文字を入れる)
    if (sep < 0 || pos >= sepAt || ta.selectionStart !== ta.selectionEnd) return replaceRange(pos, ta.selectionEnd, '\t');
    const ls = v.lastIndexOf('\n', pos - 1) + 1;
    const head = v.slice(ls, pos);
    let token;
    let start;
    let cands;
    if (!head.includes(':') && !/^[ \t]/.test(head)) {
      // 行頭: 項目名を補完する
      token = head;
      start = ls;
      cands = FIELD_NAMES.filter((f) => f.toLowerCase().startsWith(head.toLowerCase()));
    } else {
      if (!ADDRESS_FIELDS.includes(fieldAt(v, pos))) return;
      const cut = Math.max(head.lastIndexOf(','), head.lastIndexOf('、'), head.indexOf(':'));
      start = ls + cut + 1;
      while (start < pos && /[ \t]/.test(v[start])) start++;
      token = v.slice(start, pos);
      if (!token) return echo(t('noMatch'), 'exm-warn');
      echo(t('completing'));
      let got;
      d.completing = true;
      try {
        got = await gmailSuggest(token);
      } finally {
        d.completing = false;
      }
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(pos, pos);
      if (state.draft !== d || ta.value !== v) return; // 待っている間に書き換えられた
      if (!got) return echo(t('noButton'), 'exm-warn');
      cands = [...new Set(got.map(formatAddr))];
    }
    if (!cands.length) return echo(t('noMatch'), 'exm-warn');
    if (cands.length === 1) {
      replaceRange(start, pos, cands[0]);
      return echo(t('soleCompletion'));
    }
    d.comp = { start, end: pos, token, cands, idx: -1 };
    renderCompletions();
    echo(t('completionsHelp'));
  }

  // *Completions* を出している間のキー。TAB / Shift+TAB で候補を入れ替え、Enter で決め、C-g / Esc で取り消す
  function completionKey(e) {
    const d = state.draft;
    const c = d.comp;
    if (MODIFIERS.includes(e.key)) return true;
    if (e.key === 'Tab') {
      e.preventDefault();
      const n = c.cands.length;
      c.idx = e.shiftKey ? (c.idx <= 0 ? n - 1 : c.idx - 1) : (c.idx + 1) % n;
      replaceRange(c.start, c.end, c.cands[c.idx]);
      renderCompletions();
      return true;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      closeCompletions(false);
      clearEcho();
      return true;
    }
    if (e.key === 'Escape' || exmKeyName(e) === 'C-g') {
      e.preventDefault();
      closeCompletions(true);
      echo(t('quit'));
      return true;
    }
    closeCompletions(false); // ほかのキーは、選んだ候補のまま一覧を閉じて、ふつうに入力する
    return false;
  }

  // 下書きバッファの Emacs 風のキー: C-c C-c 送信、C-c C-k 破棄、C-c C-z 保存して閉じる、C-x C-s 保存
  function draftKey(e) {
    e.stopPropagation();
    if (e.isComposing) return;
    const d = state.draft;
    const k = e.key.toLowerCase();
    // 書き写しや送信の途中は打てないようにする (打った文字が裏の Gmail の欄に入ったり、書き写した内容とずれたりしないように)
    if (d.busy || d.sending) {
      if (!MODIFIERS.includes(e.key)) e.preventDefault();
      return;
    }
    if (d.comp && completionKey(e)) return;
    if (repeatResize(e, 'message', d)) return e.preventDefault();
    if (MODIFIERS.includes(e.key)) return;
    // マウスや Shift+矢印で選んだときの Ctrl+C / Ctrl+X は、ふつうのコピー・切り取りにする。
    // C-SPC のマークで選んでいるときは、C-x C-s などの始まり (Emacs と同じ)
    const name = exmKeyName(e);
    if (!d.seq.length && (name === 'C-c' || name === 'C-x') && d.ta.selectionStart !== d.ta.selectionEnd && !d.markActive) {
      d.last = null;
      return;
    }
    // C-u や C-x の途中の C-g も、見せているリージョンをやめる
    if (name === 'C-g') deactivateMark(d);
    // C-u 4 a のように、C-u のあとの文字は、その数だけ打つ (Emacs と同じ)
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (d.uarg && !d.seq.length && plain && e.key.length === 1 && !(/^[0-9]$/.test(e.key) && d.uarg.digits != null)) {
      e.preventDefault();
      const n = d.uarg.n;
      d.uarg = null;
      clearEcho();
      insertAtPoint(d, e.key.repeat(n));
      d.last = null;
      return;
    }
    // マークを見せている間は、矢印や Home / End でもリージョンを広げる (Shift 付きはブラウザのまま)
    const arrow = plain && !e.shiftKey && !d.seq.length && d.uarg == null && d.markActive && ARROW_COMMANDS[e.key];
    if (arrow) {
      e.preventDefault();
      COMMANDS[arrow]({ arg: null });
      d.last = arrow;
      return;
    }
    if (runKeymap(e, EXM_KEYMAP.draft, d, { where: 'message' })) return;
    // キーマップにないキー (文字や Enter など) は、ふつうに入力させる。
    // マークを見せていれば、選択を置き換えないように point に縮めてから (Emacs の既定と同じ。Backspace / Delete はリージョンを消す)
    d.last = null;
    if (!d.markActive || ['Backspace', 'Delete'].includes(e.key)) return;
    if (e.key.length === 1 || ['Enter', 'Process'].includes(e.key) || e.keyCode === 229) deactivateMark(d);
    // Ctrl+矢印や PageDown などはブラウザがカーソルを動かして選択を畳むので、リージョンを見せるのもやめる
    else if (/^(Arrow|Page|Home|End)/.test(e.key)) d.markActive = false;
  }

  // マークを見せている間の矢印 (Home / End は論理行の端)
  const ARROW_COMMANDS = {
    ArrowUp: 'previous-line',
    ArrowDown: 'next-line',
    ArrowLeft: 'backward-char',
    ArrowRight: 'forward-char',
    Home: 'beginning-of-line',
    End: 'end-of-line',
  };

  // ---------- 下書きバッファの Emacs 風の編集 (位置の計算は edit-keys.js) ----------
  //  マークは transient-mark-mode と同じ。C-SPC でマークを置くと、動かした範囲を選んで見せる (markActive)。
  //  C-g、文字の入力、切り取りや貼り付け、クリックで見せるのをやめる (マークの位置は残り、C-x C-x や C-w で使える)。
  //  切り取った文は kill ring (state.killRing。新しいものが先頭) に入れ、システムのクリップボードにも書く。
  //  kill ring はページを開いている間だけ持ち、保存しない (メールの文を残さない)

  const KILL_RING_MAX = 30;
  const KILL_COMMANDS = new Set(['kill-line', 'kill-region', 'kill-word', 'backward-kill-word']);

  // 選択を point に縮める
  function collapse(d) {
    const p = exmEdit.point(d.ta);
    d.ta.setSelectionRange(p, p);
  }
  // リージョンを見せるのをやめて、選択を point に縮める
  function deactivateMark(d) {
    if (!d.markActive) return;
    d.markActive = false;
    collapse(d);
  }

  // [s, e) を text に置き換える (空なら消す)。execCommand なら元に戻せる。使えないときも input を起こす
  // (下書きの「変更あり」とマークの追従は input で動く)
  function replaceText(ta, s, e, text) {
    // 空の範囲を消すことはない (execCommand('delete') は、選択が空だと前の 1 文字を消してしまう)
    if (s === e && !text) return;
    ta.setSelectionRange(s, e);
    if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return;
    ta.setRangeText(text, s, e, 'end');
    ta.dispatchEvent(new Event('input'));
  }

  // point を p へ動かす。リージョンを見せていれば、マークから p までを選ぶ
  function gotoPoint(d, p) {
    exmEdit.select(d.ta, d.markActive ? d.mark : null, p);
    exmEdit.reveal(d.ta);
  }

  // 位置を計算して動かすコマンド。to(value, point, n) が行き先
  const moveBy = (to) => ({ arg }) => {
    const d = state.draft;
    gotoPoint(d, to(d.ta.value, exmEdit.point(d.ta), arg ?? 1));
  };
  const times = (step) => (v, p, n) => {
    for (let i = 0; i < n; i++) p = step(v, p);
    return p;
  };

  // C-n / C-p。見た目の行で動かす (Chrome の getSelection().modify。続けて押す間の横の位置を Chrome が覚えている)
  const lineMove = (dir) => ({ arg }) => {
    const d = state.draft;
    if (!d.markActive && d.ta.selectionStart !== d.ta.selectionEnd) collapse(d); // マウスなどで選んだ範囲は縮める
    const sel = getSelection();
    for (let i = 0; i < (arg ?? 1); i++) sel.modify(d.markActive ? 'extend' : 'move', dir, 'line');
    exmEdit.reveal(d.ta);
  };

  // M-< / M->。リージョンを見せていなければ、もとの位置にマークを置く (Emacs と同じ)
  const bufferEdge = (end) => () => {
    const d = state.draft;
    if (!d.markActive) {
      d.mark = exmEdit.point(d.ta);
      echo(t('markSet'));
    }
    gotoPoint(d, end ? d.ta.value.length : 0);
  };

  function setEditMark() {
    const d = state.draft;
    // 続けて押したら、見せるのをやめる (マークは残す)
    if (d.markActive && d.last === 'set-mark') {
      deactivateMark(d);
      return echo(t('markDeactivated'));
    }
    const p = exmEdit.point(d.ta);
    d.mark = p;
    d.markActive = true;
    d.ta.setSelectionRange(p, p);
    echo(t('markSet'));
  }

  function exchangePointAndMark() {
    const d = state.draft;
    if (d.mark == null) return echo(t('noMark'), 'exm-warn');
    const p = exmEdit.point(d.ta);
    const to = d.mark;
    d.mark = p;
    d.markActive = true;
    gotoPoint(d, to);
  }

  function markWholeBuffer() {
    const d = state.draft;
    d.mark = d.ta.value.length;
    d.markActive = true;
    gotoPoint(d, 0);
  }

  // リージョン [始まり, 終わり]。マウスなどで選んでいれば、その選択。なければマークから point まで (null はマークがない)
  function region(d) {
    const ta = d.ta;
    if (ta.selectionStart !== ta.selectionEnd) return [ta.selectionStart, ta.selectionEnd];
    if (d.mark == null) return null;
    const p = ta.selectionStart;
    return [Math.min(p, d.mark), Math.max(p, d.mark)];
  }

  // kill ring に入れる。chain なら、いちばん新しいものにつなぐ (C-k を続けて押したとき)。
  // 前へ切り取るとき (M-DEL) は前に付ける
  function pushKill(text, chain, before = false) {
    const ring = state.killRing;
    state.yankAt = 0;
    // textarea は CRLF を LF にして入れるので、長さ (M-y で入れ替える範囲) が合うように先にそろえる
    text = text.replace(/\r\n?/g, '\n');
    if (chain && ring.length) ring[0] = before ? text + ring[0] : ring[0] + text;
    else {
      ring.unshift(text);
      ring.length = Math.min(ring.length, KILL_RING_MAX);
    }
  }

  // システムのクリップボードに書く。いま選んでいる範囲の copy を起こし、その中で書く文を差し替える (同期で書けて、許可も要らない)。
  // 書けなかったときは Clipboard API で書く (書けなくても kill ring には残るので、知らせない)
  let ownCopy = null;
  function copyOut(text) {
    ownCopy = text;
    let done = false;
    try {
      done = document.execCommand('copy') && ownCopy == null;
    } catch {
      // 書けない
    }
    ownCopy = null;
    if (!done) navigator.clipboard?.writeText(text).catch(() => {});
  }

  // 知らせて、コマンドが何もしなかったことにする (false を返すと、runKeymap は直前のコマンドを覚えない。
  // 断られた切り取りのあとの切り取りは、前の 1 件につながない)
  const fail = (key) => {
    echo(t(key), 'exm-warn');
    return false;
  };

  // [s, e) を切り取る。区切り行を壊すなら断る (Emacs の Text is read-only と同じく、何もしない)。
  // 直前のコマンド (d.last。runKeymap はコマンドを呼んだ後で入れ替えるので、ここでは前のもの) も切り取りなら、
  // kill ring の同じ 1 件につなぐ。切り取れたら真
  function killText(d, s, e, before = false) {
    const v = d.ta.value;
    if (s === e) return false;
    if (!sepIntact(v.slice(0, s) + v.slice(e))) return fail('readOnly');
    pushKill(v.slice(s, e), KILL_COMMANDS.has(d.last), before);
    d.markActive = false;
    d.ta.setSelectionRange(s, e);
    copyOut(state.killRing[0]);
    replaceText(d.ta, s, e, '');
    exmEdit.reveal(d.ta);
    return true;
  }

  function killLine({ arg }) {
    const d = state.draft;
    deactivateMark(d);
    const v = d.ta.value;
    const p = exmEdit.point(d.ta);
    if (arg != null && arg <= 0) return false;
    if (p >= v.length) return fail('endOfBuffer');
    return killText(d, p, exmEdit.killLineEnd(v, p, arg));
  }

  function killRegion() {
    const d = state.draft;
    const r = region(d);
    if (!r) return fail('noMark');
    return killText(d, r[0], r[1]);
  }

  function killWord({ arg }) {
    const d = state.draft;
    deactivateMark(d);
    const p = exmEdit.point(d.ta);
    return killText(d, p, exmEdit.forwardWord(d.ta.value, p, arg ?? 1));
  }

  function backwardKillWord({ arg }) {
    const d = state.draft;
    deactivateMark(d);
    const p = exmEdit.point(d.ta);
    return killText(d, exmEdit.backwardWord(d.ta.value, p, arg ?? 1), p, true);
  }

  // M-w。消さずに kill ring とクリップボードに入れ、リージョンを見せるのをやめる
  function copyRegion() {
    const d = state.draft;
    const r = region(d);
    if (!r) return fail('noMark');
    const p = exmEdit.point(d.ta);
    const text = d.ta.value.slice(r[0], r[1]);
    d.markActive = false;
    if (text) {
      pushKill(text, false);
      d.ta.setSelectionRange(r[0], r[1]);
      copyOut(text);
    }
    d.ta.setSelectionRange(p, p);
  }

  // point に文を入れる (区切り行の中なら断る)。選んでいる範囲は置き換えない。入れたら真
  function insertAtPoint(d, text) {
    d.markActive = false;
    collapse(d);
    const ta = d.ta;
    const p = ta.selectionStart;
    const v = ta.value;
    if (!sepIntact(v.slice(0, p) + text + v.slice(p))) return fail('readOnly');
    replaceText(ta, p, p, text);
    exmEdit.reveal(ta);
    return true;
  }

  // C-y。入れた文の始まりにマークを置く (見せない。Emacs と同じ)。M-y で入れ替える範囲を d.yank に覚える
  function yank() {
    const d = state.draft;
    const text = state.killRing[state.yankAt];
    if (text == null) return fail('killRingEmpty');
    const p = exmEdit.point(d.ta);
    if (!insertAtPoint(d, text)) return false;
    d.mark = p;
    d.yank = { s: p, e: p + text.length };
    return true;
  }

  // M-y。C-y (か M-y) の直後だけ、入れた文を kill ring の 1 つ前のものに入れ替える (最後まで行ったら最初に戻る)。
  // 回した位置は覚えておき、次の C-y もそこから貼る (Emacs と同じ)
  function yankPop() {
    const d = state.draft;
    const y = d.yank;
    if (!['yank', 'yank-pop'].includes(d.last) || !y) return fail('notYank');
    const ring = state.killRing;
    const idx = (state.yankAt + 1) % ring.length;
    const text = ring[idx];
    const v = d.ta.value;
    if (!sepIntact(v.slice(0, y.s) + text + v.slice(y.e))) return fail('readOnly');
    replaceText(d.ta, y.s, y.e, text);
    state.yankAt = idx;
    d.mark = y.s;
    d.yank = { s: y.s, e: y.s + text.length };
    exmEdit.reveal(d.ta);
    return true;
  }

  // C-d。リージョンを見せていれば、それを消す。kill ring には入れない
  function deleteChar({ arg }) {
    const d = state.draft;
    const ta = d.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    let e = ta.selectionEnd;
    if (s === e) {
      if (s >= v.length) return fail('endOfBuffer');
      e = times(exmEdit.nextChar)(v, s, arg ?? 1);
    }
    if (!sepIntact(v.slice(0, s) + v.slice(e))) return fail('readOnly');
    d.markActive = false;
    replaceText(ta, s, e, '');
    exmEdit.reveal(ta);
    return true;
  }

  // C-o。改行を入れて、カーソルは前に残す
  function openLine({ arg }) {
    const d = state.draft;
    const p = exmEdit.point(d.ta);
    if (!insertAtPoint(d, '\n'.repeat(arg ?? 1))) return false;
    d.ta.setSelectionRange(p, p);
    return true;
  }

  function undoEdit() {
    const d = state.draft;
    deactivateMark(d);
    document.execCommand('undo');
    exmEdit.reveal(d.ta);
  }

  const editCommands = {
    'beginning-of-line': moveBy((v, p) => exmEdit.lineStart(v, p)),
    'end-of-line': moveBy((v, p) => exmEdit.lineEnd(v, p)),
    'forward-char': moveBy(times(exmEdit.nextChar)),
    'backward-char': moveBy(times(exmEdit.prevChar)),
    'forward-word': moveBy((v, p, n) => exmEdit.forwardWord(v, p, n)),
    'backward-word': moveBy((v, p, n) => exmEdit.backwardWord(v, p, n)),
    'next-line': lineMove('forward'),
    'previous-line': lineMove('backward'),
    'beginning-of-buffer': bufferEdge(false),
    'end-of-buffer': bufferEdge(true),
    'set-mark': setEditMark,
    'exchange-point-and-mark': exchangePointAndMark,
    'mark-whole-buffer': markWholeBuffer,
    'kill-line': killLine,
    'kill-region': killRegion,
    'kill-word': killWord,
    'backward-kill-word': backwardKillWord,
    'copy-region': copyRegion,
    yank,
    'yank-pop': yankPop,
    newline: ({ arg }) => insertAtPoint(state.draft, '\n'.repeat(arg ?? 1)),
    'delete-char': deleteChar,
    'open-line': openLine,
    'undo-edit': undoEdit,
  };

  // ページの中でコピー・切り取りした文 (メッセージ欄で選んで Ctrl+C など) も kill ring に入れる。C-y で返信に貼れる
  for (const type of ['copy', 'cut']) {
    document.addEventListener(
      type,
      (e) => {
        if (ownCopy != null) {
          // 自分の切り取り (copyOut) のときは、kill ring の 1 件をそのままクリップボードに書く
          e.clipboardData?.setData('text/plain', ownCopy);
          e.preventDefault();
          ownCopy = null;
          return;
        }
        if (!state.on || !alive()) return;
        const el = e.target;
        if (isElement(el) && el.type === 'password') return;
        const field = isElement(el) && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT');
        const text = field ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0) : String(getSelection() || '');
        if (text) pushKill(text, false);
      },
      true,
    );
  }

  // 区切り行 (--text follows this line--) は Emacs の読み取り専用の文字のように、変えたり消したりできなくする。
  //  入力の前に、入力後の内容を計算して区切り行が崩れるなら止める。計算できない入力 (日本語の変換など) は、
  //  入力の後で確かめて元に戻す
  const sepIntact = (v) => v.split('\n').includes(DRAFT_SEP);
  function protectSeparator(ta) {
    let good = { value: ta.value, start: 0, end: 0 };
    const deny = () => echo(t('readOnly'), 'exm-warn');
    ta.addEventListener('beforeinput', (e) => {
      const v = ta.value;
      let s = ta.selectionStart;
      let en = ta.selectionEnd;
      good = { value: v, start: s, end: en };
      const type = e.inputType;
      let ins = '';
      if (type.startsWith('insert')) {
        if (type === 'insertLineBreak' || type === 'insertParagraph') ins = '\n';
        else if (e.data != null) ins = e.data;
        else if (e.dataTransfer) ins = e.dataTransfer.getData('text/plain');
        else return; // 内容が分からない入力は、入力の後で確かめる
      } else if (type.startsWith('delete') && s === en) {
        const back = type.includes('Backward');
        const lineStart = v.lastIndexOf('\n', s - 1) + 1;
        let lineEnd = v.indexOf('\n', s);
        if (lineEnd < 0) lineEnd = v.length;
        if (type === 'deleteContentBackward') s = Math.max(0, s - 1);
        else if (type === 'deleteContentForward') en = Math.min(v.length, en + 1);
        else if (back) s = s === lineStart ? Math.max(0, s - 1) : lineStart; // 単語・行の削除は、多めに見積もる
        else en = en === lineEnd ? Math.min(v.length, en + 1) : lineEnd;
      } else if (!type.startsWith('delete')) return;
      if (!sepIntact(v.slice(0, s) + ins + v.slice(en))) {
        e.preventDefault();
        deny();
      }
    });
    ta.addEventListener('input', (e) => {
      // 内容の分からない入力 (日本語の変換など) の後も、戻す先を新しくしておく
      if (sepIntact(ta.value)) {
        good = { value: ta.value, start: ta.selectionStart, end: ta.selectionEnd };
        return;
      }
      e.stopImmediatePropagation();
      ta.value = good.value;
      ta.setSelectionRange(good.start, good.end);
      deny();
    });
  }

  // y / n で確かめる
  // Emacs と同じ 2 種類の確認。
  //  y-or-n-p: y か n を 1 文字押すだけ (送信)
  //  yes-or-no-p: yes か no を入力して Enter (下書きの破棄。Wanderlust の C-c C-k と同じ)
  function ask(question, yes, { full = false, onNo = null, onCancel = null } = {}) {
    const back = () => {
      if (state.view === 'draft' && state.draft?.ta.isConnected) state.draft.ta.focus({ preventScroll: true });
      onCancel?.();
    };
    const no = () => {
      if (onNo) return onNo();
      echo(t('quit'));
      back();
    };
    if (!full) {
      return prompt(`${question} (y or n) `, {
        single: (key) => (/^[yY]$/.test(key) ? true : /^[nN]$/.test(key) ? false : null),
        onDone: (v) => (v ? yes() : no()),
        onCancel: back,
      });
    }
    prompt(`${question} (yes or no) `, {
      onDone: (v) => {
        const a = v.toLowerCase();
        if (a === 'yes') yes();
        else if (a === 'no') no();
        else {
          // yes / no 以外は、Emacs と同じく聞き直す
          ask(question, yes, { full, onNo });
          showHint(t('answerYesNo'));
        }
      },
      onCancel: back,
    });
  }

  function draftSend() {
    const d = state.draft;
    if (d.sending) return echo(t('draftBusy'), 'exm-warn');
    const v = parseDraft(d.ta.value);
    const all = [...v.to, ...v.cc, ...v.bcc];
    // 名前だけの宛先は、Gmail が候補のどれかに決めてしまうことがあるので送らない
    const bare = all.find((a) => !a.includes('@'));
    if (bare) return echo(t('needAddress', bare), 'exm-warn');
    if (!all.length) return echo(t('noRecipient'), 'exm-warn');
    const list = all.join(', ');
    ask(`${t('askSend')} → ${list.length > 60 ? `${list.slice(0, 59)}…` : list}`, async () => {
      if (state.draft !== d || d.sending) return;
      state.cancel = false;
      d.sending = true;
      d.ta.readOnly = true;
      echo(t('sending'));
      try {
        if (!pushed(await pushDraft())) return;
        await sleep(300);
        const btn = findUp(d.editor, '.T-I.aoO[role="button"]');
        if (!btn) return echo(t('noButton'), 'exm-warn');
        press(btn);
        const gone = await waitFor(() => !d.editor.isConnected || !shown(d.editor), 10000);
        if (gone) {
          if (state.draft === d) closeDraft();
          echo(t('sending') + t('done'));
        } else {
          // 宛先の誤りなどで送れなかった (Gmail のダイアログが出ている)
          echo(t('sendFailed'), 'exm-warn');
        }
      } finally {
        d.sending = false;
        d.ta.readOnly = false;
        if (state.draft === d && state.view === 'draft') d.ta.focus({ preventScroll: true });
      }
    });
  }

  function draftKill() {
    ask(t('askKill'), () => {
      const d = state.draft;
      const btn = d && findUp(d.editor, '.oh[role="button"]');
      if (d?.editor.isConnected && !btn) return echo(t('noButton'), 'exm-warn');
      if (btn) press(btn);
      closeDraft();
      echo(t('draftKilled'));
    }, { full: true });
  }

  async function draftSave() {
    if (pushed(await pushDraft())) echo(t('draftSaved'));
  }

  async function draftSaveExit() {
    const d = state.draft;
    if (d.sending) return echo(t('draftBusy'), 'exm-warn');
    d.sending = true; // 閉じるまで打てない (送信の途中と同じ扱い)
    d.ta.readOnly = true;
    try {
      if (!pushed(await pushDraft())) return;
      await sleep(300);
      const close = d.root.closest('[role="dialog"]')?.querySelector('.Ha');
      if (close) press(close);
      if (state.draft === d) closeDraft();
      echo(t('draftSaved'));
    } finally {
      d.sending = false;
      if (d.ta.isConnected) d.ta.readOnly = false;
    }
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

  function sync() {
    const btn = firstShown('.G-atb .T-I.nu');
    if (btn) {
      press(btn);
      progress(t('syncing'), listReady(state.listFolder));
    } else refresh(true);
  }

  function undo() {
    const link = document.getElementById('link_undo');
    if (link && shown(link)) {
      press(link);
      echo(t('undone'));
    } else echo(t('nothingToUndo'));
  }

  function expandAll() {
    const btn = [...document.querySelectorAll('[role="main"] [aria-label], [role="main"] [data-tooltip]')].find(
      (e) => shown(e) && isLabel(e, 'expandAll'),
    );
    if (btn) press(btn);
    else echo(t('noButton'), 'exm-warn');
  }

  // 一覧の最後のページを見ているか (Gmail の「1–50 / 1,234 行」で、50 と 1,234 が同じ)
  function lastPage() {
    const { end, all } = pagerNums();
    return !!end && !!all && end >= all;
  }

  function page(delta) {
    const folder = state.listFolder;
    const p = state.listPage;
    const next = Math.max(1, p + delta);
    if (next === p) return echo(t('firstPage'));
    if (delta > 0 && lastPage()) return echo(t('lastPage'));
    // 印は、表示しているページの行に付けたもの。ページを移る前に実行するか捨てる
    leaveFolder(() => {
      state.rowCur = 0;
      state.shownId = '';
      location.hash = next === 1 ? folder : `${folder}/p${next}`;
    });
  }

  // ---------- ミニバッファ (エコー欄での入力) ----------

  // ミニバッファの入力欄の右に、補完の候補や案内を出す
  function showHint(text) {
    let el = ui.echo.querySelector('.exm-hint');
    if (!el) ui.echo.append((el = span('exm-hint', '')));
    el.textContent = text ? `  [${text}]` : '';
  }

  function prompt(label, { complete, onDone, onCancel, single, initial = '' }) {
    const input = h('input', { class: 'exm-input', type: 'text', spellcheck: 'false', autocomplete: 'off' });
    input.value = initial;
    // 1 文字で答える確認では、日本語入力が始まらないように読み取り専用にする (キーは届く)
    if (single) input.readOnly = true;
    state.mini = {}; // 入力中のしるし (どの入力かは、このオブジェクトで見分ける)
    ui.echo.className = 'exm-echo';
    ui.echo.replaceChildren(span('exm-prompt', label), input);
    const finish = (value) => {
      state.mini = null;
      ui.echo.replaceChildren();
      ui.root.focus({ preventScroll: true });
      if (value != null) onDone(value);
      else onCancel?.();
    };
    const quitKey = (e) => e.key === 'Escape' || (e.ctrlKey && (e.key.toLowerCase() === 'g' || (e.key === 'Process' && e.code === 'KeyG')));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      // y-or-n-p: 1 文字で答える。入力欄には何も入れず、Enter でも決めない。
      // 日本語入力がオンでも答えられるように、文字ではなくキーの位置 (KeyY / KeyN) で見る
      if (single) {
        e.preventDefault();
        if (quitKey(e)) {
          finish(null);
          echo(t('quit'));
          return;
        }
        if (MODIFIERS.includes(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
        // ふだんは押した文字で見る (配列が違っても y は y)。日本語入力中 (Process) や全角の文字のときだけ、キーの位置で見る
        let k = e.key;
        if (!/^[\x21-\x7e]$/.test(k)) k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : k.normalize('NFKC');
        const v = single(k);
        if (v == null) showHint(t('answerYN'));
        else finish(v);
        return;
      }
      if (e.isComposing) return;
      if (miniEditKey(e, input)) return;
      if (e.key === 'Enter') finish(input.value.trim());
      else if (quitKey(e)) {
        e.preventDefault();
        finish(null);
        echo(t('quit'));
      } else if (e.key === 'Tab' && complete) {
        e.preventDefault();
        const { value, hint } = complete(input.value);
        input.value = value;
        showHint(hint || '');
      }
    });
    input.addEventListener('keypress', (e) => e.stopPropagation());
    // 欄からフォーカスが外れたら取り消す (すぐ後に別の入力が始まっていたら、そちらは取り消さない)
    input.addEventListener('blur', () => {
      const mine = state.mini;
      if (mine) setTimeout(() => state.mini === mine && finish(null), 0);
    });
    input.focus();
    // 初期値があれば、カーソルは末尾に (そのまま書き足せるように)
    if (initial) input.setSelectionRange(initial.length, initial.length);
  }

  // ミニバッファの入力欄での Emacs の編集キー (1 行なので、行の移動とマークはない)。
  // ブラウザの画面を開く Ctrl キー (専用ウィンドウの C-w / C-n など) は、割り当てがなくても止める。キーを使ったら真
  const MINI_MOVE = {
    'C-a': () => 0,
    'C-e': (v) => v.length,
    'C-f': exmEdit.nextChar,
    'C-b': exmEdit.prevChar,
    'M-f': (v, p) => exmEdit.forwardWord(v, p),
    'M-b': (v, p) => exmEdit.backwardWord(v, p),
  };
  function miniEditKey(e, input) {
    const name = exmKeyName(e);
    const v = input.value;
    const p = input.selectionStart;
    if (MINI_MOVE[name]) {
      const to = MINI_MOVE[name](v, p);
      input.setSelectionRange(to, to);
    } else if (name === 'C-k') {
      if (p < v.length) pushKill(v.slice(p), false);
      replaceText(input, p, v.length, '');
    } else if (name === 'C-d') replaceText(input, p, input.selectionEnd > p ? input.selectionEnd : exmEdit.nextChar(v, p), '');
    else if (name === 'C-y') {
      const text = state.killRing[state.yankAt];
      if (text != null) replaceText(input, p, input.selectionEnd, text.replace(/\n/g, ' '));
    } else if (!browserCtrl(e)) return false;
    e.preventDefault();
    return true;
  }

  function gotoFolder() {
    const names = state.folders.map((f) => f.name);
    prompt(t('promptFolder'), {
      complete(v) {
        const c = names.filter((n) => n.toLowerCase().startsWith(v.toLowerCase()));
        if (!c.length) return { value: v };
        const p = commonPrefix(c);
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
    next: () => (state.focus === 'folder' ? moveCursor(1) : nextMessage(1, false)),
    prev: () => (state.focus === 'folder' ? moveCursor(-1) : nextMessage(-1, false)),
    'next-unread': () => (state.focus === 'folder' ? moveCursor(1) : nextMessage(1, true)),
    'prev-unread': () => (state.focus === 'folder' ? moveCursor(-1) : nextMessage(-1, true)),
    space: () => (state.focus === 'folder' ? openFolder() : space()),
    enter: () => (state.focus === 'folder' ? openFolder() : isShown() ? ui.message.buf.scrollBy({ top: lineHeight() }) : displayCurrent()),
    scroll: () => scrollMessage(1),
    'scroll-back': () => scrollMessage(-1),
    top: () => (ui.message.buf.scrollTop = 0),
    bottom: () => (ui.message.buf.scrollTop = ui.message.buf.scrollHeight),
    'other-pane': () => {
      state.focus = state.focus === 'folder' ? 'summary' : 'folder';
      refresh(true);
    },
    folders: () => {
      state.focus = 'folder';
      if (parseHash().thread) location.hash = listHash(); // 分割表示でない Gmail ではスレッドを閉じて一覧に戻る (同じページへ)
      refresh(true);
    },
    'goto-folder': gotoFolder,
    search,
    'prev-page': () => page(-1),
    'next-page': () => page(1),
    sync,
    write: compose,
    // C-u a は全員に返信 (Wanderlust と同じ)
    reply: ({ arg }) => replyAction(arg == null ? 'reply' : 'replyAll'),
    'reply-cite': () => replyAction('reply', true),
    forward: () => replyAction('forward'),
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
    'target-refile': () => hasTargets() && askRefile((dest, o) => markTargets('o', dest, o), { here: false }),
    'target-copy': () => hasTargets() && askRefile((dest, o) => markTargets('O', dest, o), { here: false, mark: 'O' }),
    'target-snooze': () => {
      const refused = markRefused('z');
      if (refused) return echo(refused, 'exm-warn');
      if (hasTargets()) askSnooze((when) => markTargets('z', when), { here: false });
    },
    'target-clear': clearMarks,
    'target-all': targetAll,
    'toggle-unread': () => rowAction('toggleUnread'),
    star: () => rowAction('star'),
    expand: expandAll,
    format: toggleFormat,
    full: showFull,
    undo,
    help: renderHelp,
    'help-window': helpWindow,
    options: () => alive() && chrome.runtime.sendMessage({ type: 'exm-options' }).catch(() => {}),
    'gmail-settings': gmailSettings,
    hide: () => setOn(false),
    widen: resizeCommand('}'),
    narrow: resizeCommand('{'),
    taller: resizeCommand('^'),
    quit: () => {
      // 下書きでは、見せているリージョンもやめる (Emacs の keyboard-quit と同じ)
      if (state.view === 'draft' && state.draft) deactivateMark(state.draft);
      echo(t('quit'));
    },
    'own-window': ownWindow,
    // 下書きバッファ
    ...editCommands,
    complete: () => {
      deactivateMark(state.draft);
      draftTab();
    },
    send: () => draftSend(),
    kill: () => draftKill(),
    'save-exit': () => draftSaveExit(),
    save: () => draftSave(),
    'back-to-gmail': () => setOn(false), // 下書きを書き写して Gmail の画面に戻る
    ignore: () => {},
  };

  // サマリの行 (カーソルのメールや印) に使うコマンド。フォルダ欄では使わない (m の続きも)
  const SUMMARY_ONLY = new Set([
    ...['reply', 'reply-cite', 'forward', 'exec', 'unmark', 'unmark-all', 'toggle-unread', 'star', 'snooze'],
    ...['mark-delete', 'mark-refile', 'mark-copy', 'mark-archive', 'mark-target', 'mark-snooze', 'label-edit', 'mark-refile-prev', 'mark-copy-prev'],
  ]);
  const summaryOnly = (entry) =>
    state.focus === 'folder' && (entry === EXM_KEYMAP.summary.m || SUMMARY_ONLY.has(entry)) ? t('summaryOnly') : '';

  // Emacs の癖で押しがちな Ctrl キーのうち、ブラウザが別の画面を開くもの (C-u ソースの表示、C-s 保存、C-p 印刷、
  // C-o ファイルを開く、C-d ブックマーク、C-h 履歴、C-j ダウンロード、C-w と C-n は専用ウィンドウで、ウィンドウを閉じる・開く)。
  // 割り当てがなくてもブラウザには渡さない
  const BROWSER_CTRL = new Set(['u', 's', 'p', 'o', 'd', 'h', 'j', 'w', 'n']);
  const browserCtrl = (e) => e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && BROWSER_CTRL.has(e.key.toLowerCase());

  // キーマップ map を、押したキーでたどる (Emacs と同じ)。続きのキーマップに来たら次のキーを待ち (エコー欄に C-x- のように出す)、
  // コマンドに来たら実行する。途中の C-g はやめる。holder は待っているキー (seq) と C-u の引数 (uarg) を覚えておくところ。
  // C-u は引数 4 (続けて押すと 16、64…)、C-u のあとの数字はその数 (C-u 3 j)。refuse(entry) が文言を返したら、そのキーは使わない。
  // キーを使ったら true (ブラウザや Gmail には渡さない)
  const ARG_MAX = 9999;
  function runKeymap(e, map, holder, { where, refuse } = {}) {
    if (MODIFIERS.includes(e.key)) return false;
    const name = exmKeyName(e);
    const pending = holder.seq.length > 0 || holder.uarg != null;
    const typed = () => [holder.uarg?.text, ...holder.seq].filter(Boolean).join(' ');
    const reset = () => {
      holder.seq = [];
      holder.uarg = null;
    };
    const node = holder.seq.reduce((m, k) => m[k], map);
    const entry = Object.hasOwn(node, name) ? node[name] : undefined;
    if (!entry && !pending) {
      if (!browserCtrl(e)) return false;
      e.preventDefault();
      holder.last = null;
      echo(t('undefinedKey', name), 'exm-warn');
      return true;
    }
    e.preventDefault();
    // C-u の引数 { text: エコー欄に出す文字, n: 数, digits: 打った数字 ('' はまだ。null は数の終わり) }。
    // 数字のあとの C-u は数の終わりで、そのあとの数字はふつうのキー (Emacs と同じ)。大きすぎる数は ARG_MAX にする
    const u = holder.uarg;
    if (entry === 'universal-argument') {
      if (!u) holder.uarg = { text: 'C-u', n: 4, digits: '' };
      else if (u.digits === '') holder.uarg = { text: `${u.text} C-u`, n: Math.min(u.n * 4, ARG_MAX), digits: '' };
      else holder.uarg = { ...u, text: `${u.text} C-u`, digits: null };
      echo(`${typed()}-`);
      return true;
    }
    if (u && u.digits != null && !holder.seq.length && /^[0-9]$/.test(name)) {
      const digits = u.digits + name;
      holder.uarg = { text: `${u.text} ${name}`, n: Math.min(Number(digits), ARG_MAX), digits };
      echo(`${typed()}-`);
      return true;
    }
    if (name === 'C-g' && pending) {
      reset();
      echo(t('quit'));
      return true;
    }
    if (!entry) {
      const keys = `${typed()} ${name}`;
      reset();
      holder.last = null;
      echo(t('undefinedKey', keys), 'exm-warn');
      return true;
    }
    const refused = refuse?.(entry);
    if (refused) {
      reset();
      echo(refused, 'exm-warn');
      return true;
    }
    if (typeof entry === 'object') {
      holder.seq.push(name);
      echo(`${typed()}-`);
      return true;
    }
    reset();
    clearEcho();
    // 直前のコマンド (下書きの C-k を続けたときや M-y で使う)。何もしなかったコマンド (false を返したもの) は覚えない
    holder.last = COMMANDS[entry]({ arg: u ? u.n : null, where, holder }) === false ? null : entry;
    return true;
  }

  // 要素か。キーの一覧の別ウィンドウの要素は別のウィンドウの Element なので、instanceof Element では見分けられない
  const isElement = (el) => el?.nodeType === Node.ELEMENT_NODE;

  // Gmail 自身のダイアログの中か (作成ウィンドウと、端末風の画面の中は除く)
  const gmailDialog = (el) =>
    isElement(el) &&
    !ui?.root.contains(el) &&
    !!el.closest('[role="dialog"]:not(:has(input[name="subjectbox"])), [role="alertdialog"]');

  const editing = (el) => isElement(el) && !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

  function onKeydown(e) {
    // 拡張機能を更新・再読み込みしたあとに残った古いスクリプトは、画面を片づけて何もしない
    if (ownKeys.has(e)) return; // Gmail のメニューへ自分で送ったキー
    if (!alive()) {
      const cleanUp = () => {
        ui?.root.remove();
        ui?.pill.remove();
        helpWin?.close();
        html.classList.remove('exm-on', 'exm-drafting', 'exm-driving');
        state.on = false;
      };
      // 書きかけの下書きは、片づける前に Gmail の作成ウィンドウへ書き写す
      if (state.draft?.dirty) pushDraft().finally(cleanUp);
      else cleanUp();
      return;
    }
    // 印を実行している途中は、ほかの操作をしない (C-g で残りをやめる)。
    // Gmail のメニューを開くとフォーカスがその絞り込み欄へ移るので、入力欄を見るより前に止める
    if (state.on && state.busy) {
      if (MODIFIERS.includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.ctrlKey && (e.key.toLowerCase() === 'g' || (e.key === 'Process' && e.code === 'KeyG'))) {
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
    if (state.on && (state.draft?.busy || state.draft?.sending || state.opening) && !MODIFIERS.includes(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      // 作成ウィンドウを開くのを待っている間は、C-g でやめられる
      if (state.opening && e.ctrlKey && e.key.toLowerCase() === 'g') {
        state.cancel = true;
        echo(t('quit'));
      }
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
    if (e.altKey && !MODIFIERS.includes(e.key)) {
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
    if (MODIFIERS.includes(e.key)) return;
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

  // 書き写していない下書きがあるときは、タブやウィンドウを閉じる前に確かめる (C-w の押し間違いなどで消えないように)
  addEventListener('beforeunload', (e) => {
    if (alive() && state.draft?.dirty) e.preventDefault();
  });

  for (const type of ['keypress', 'keyup']) {
    addEventListener(
      type,
      (e) => {
        if (ownKeys.has(e)) return; // Gmail のメニューへ自分で送ったキー
        // 印を実行している途中は、Gmail のメニューの絞り込み欄にも渡さない (keydown と同じ)
        if (state.on && state.busy && !MODIFIERS.includes(e.key)) {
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
    if (!state.on || refreshTimer) return;
    if (records.every((r) => ours(r.target))) return;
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
    // メッセージの表示の設定を変えたら、表示中のメールを描き直す
    if (('messageFormat' in changes || 'htmlDark' in changes) && state.on) {
      if ('messageFormat' in changes) state.format = null;
      state.threadKey = '';
      refresh(true);
    }
  });
})();
