// 下書きの専用ウィンドウ (draft.html)。文の編集と Emacs の編集キーはここで行い、Gmail への書き写しや送信は、
// Port でつながった Gmail のタブ (content.js、draft-link.js) に頼む。設計は docs/draft-window-design.md
(() => {
  const params = new URLSearchParams(location.search);
  const tabId = Number(params.get('tab'));
  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs) || key;

  // ---------- 画面 ----------

  const el = (tag, cls, ...children) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...children);
    return e;
  };
  const ta = el('textarea', 'exm-draft');
  Object.assign(ta, { readOnly: true, spellcheck: false, autocomplete: 'off' });
  const listBuf = el('div', 'exm-buf exm-list-buf'); // *Completions*
  listBuf.hidden = true;
  const mode = el('div', 'exm-mode exm-active');
  const echoEl = el('div', 'exm-echo');
  echoEl.setAttribute('role', 'status');
  echoEl.setAttribute('aria-live', 'polite');
  const root = el('div', 'exm', el('section', 'exm-pane exm-draft-pane', listBuf, el('div', 'exm-buf exm-message-buf', ta), mode), echoEl);
  root.id = 'exm';
  document.documentElement.lang = t('htmlLang');
  document.body.append(root);

  let settings = EXM_DEFAULTS;
  function applySettings(s) {
    settings = s;
    root.dataset.theme = exmIsDark(s.theme) ? 'dark' : 'light';
    root.style.setProperty('--exm-size', `${s.fontSize}px`);
  }
  chrome.storage.sync.get(EXM_DEFAULTS, applySettings);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const next = { ...settings };
    for (const [k, { newValue }] of Object.entries(changes)) next[k] = newValue ?? EXM_DEFAULTS[k];
    applySettings(next);
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applySettings(settings));

  // ---------- 状態 ----------

  let phase = 'connecting'; // connecting | live | lost (Gmail のタブとのつながりが切れた)
  let dirty = false; // まだ Gmail に書き写していない文があるか
  // 頼んでいる操作 { id, front: タブを手前に出す操作か, fronted: 手前に出したか, went: 始めてよいと伝えたか, abort(): 待つのをやめる }
  let running = null;
  let tabLock = false; // タブが最新の文を受け取って書き写している (unlock か close まで打てない)
  let files = []; // 付いているファイル [{ id, name, size, tag, state, seen }] (Gmail のタブから)
  let plain = []; // タグに見えるだけの行 (draft-text.js)
  const placed = new Set(); // タグ行を入れたファイルの id
  const auto = exmDraft.autoTags();
  let mini = null; // ミニバッファで入力中のしるし

  // Emacs 風の編集: mark はマークの位置 (null はなし)、markActive はマークから point までを選んで見せているか、
  // last は直前のコマンド (続けて切り取ると 1 件にまとめる)、before はマークを編集に合わせて動かすための前の値、
  // yanked は C-y で入れた範囲 (M-y で入れ替える)、seq と uarg は続き待ちのキー (exmKeys.run)
  const d = { mark: null, markActive: false, last: null, before: '', yanked: null, seq: [], uarg: null };

  const locked = () => phase === 'connecting' || !!running || tabLock;
  // 続きを待つ間 (C-x h の h、C-u 3 の 3) も読み取り専用にして、日本語入力の変換を始めさせない
  function applyLock() {
    ta.readOnly = locked() || exmKeys.isPending(d);
    placeSoon(); // 打てない間に届いたファイルの行を入れる
  }

  function echo(text, kind = '') {
    if (mini) return;
    echoEl.replaceChildren(text);
    echoEl.className = `exm-echo ${kind}`;
  }
  const warn = (key, ...subs) => echo(t(key, ...subs), 'exm-warn');

  function renderMode() {
    const name = el('span', 'exm-modename', `  (Draft${phase === 'lost' ? `: ${t('draftDisconnected')}` : ''})`);
    const line = ta.value.slice(0, exmEdit.point(ta)).split('\n').length;
    mode.replaceChildren(`-:${dirty ? '**' : '--'}-  *draft*  ${exmDraft.parse(ta.value).subject}  L${line}${exmDraft.filesMark(t, files, ta.value)}`, name);
  }
  let modeFrame = 0;
  function renderModeSoon() {
    // 打つたび、カーソルを動かすたびではなく、描画のたびに 1 回だけ直す
    modeFrame ||= requestAnimationFrame(() => {
      modeFrame = 0;
      renderMode();
    });
  }

  const minibuffer = exmMinibuffer({ el: echoEl, t, echo, mini: () => mini, setMini: (v) => {
    mini = v;
    placeSoon();
  }, focus: () => ta.focus({ preventScroll: true }), draft: replaceTarget });

  // ---------- Gmail のタブとのやりとり ----------

  const waits = new Map(); // 待っている返事 (種類:ID → 受け取る関数)
  const cancelled = new Set(); // 返事を待つのをやめた操作
  let port = null;
  let opSeq = 0;

  // 返事を待つ。つながりが切れたら null
  function reply(type, id) {
    return new Promise((resolve) => {
      if (phase === 'lost') return resolve(null);
      waits.set(`${type}:${id}`, (m) => {
        waits.delete(`${type}:${id}`);
        resolve(m);
      });
    });
  }
  function post(m) {
    try {
      port.postMessage(m);
    } catch {
      // 切れている (onDisconnect が来る)
    }
  }
  const snapshot = () => ({ text: ta.value, pos: exmEdit.point(ta) });

  function connect() {
    try {
      port = chrome.tabs.connect(tabId, { name: 'exm-draft', frameId: 0 });
    } catch {
      return window.close(); // タブの ID がない (draft.html を直接開いた)
    }
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError; // 読まないと、Chrome が拡張機能のエラーとして記録する
      if (phase === 'connecting') return window.close(); // Gmail のタブがない (Chrome が復元したウィンドウなど)
      phase = 'lost';
      tabLock = false;
      for (const done of [...waits.values()]) done(null);
      applyLock();
      renderMode();
      if (!running) warn('draftLost');
    });
    post({ type: 'hello', key: params.get('key') });
  }

  function onMessage(m) {
    if (m.type === 'init') start(m);
    else if (m.type === 'reject') window.close();
    else if (m.type === 'ack' || m.type === 'result') {
      const done = waits.get(`${m.type}:${m.id}`);
      if (done) done(m);
      else if (cancelled.has(m.id)) post({ type: 'cancel', id: m.id });
    } else if (m.type === 'lock') {
      tabLock = true;
      applyLock();
      post({ type: 'locked', ...snapshot() });
    } else if (m.type === 'unlock') {
      tabLock = false;
      applyLock();
    } else if (m.type === 'files') {
      setFiles(m.files);
      renderMode();
      placeSoon();
    } else if (m.type === 'focus') frontSelf();
    else if (m.type === 'close') window.close();
  }

  function start(m) {
    ta.value = m.text;
    d.before = m.text;
    dirty = m.dirty;
    plain = m.plain || [];
    setFiles(m.files || []);
    phase = 'live';
    exmDraft.protect(ta, warn, () => plain);
    ta.addEventListener('compositionend', placeSoon);
    ta.addEventListener('input', onInput);
    applyLock();
    // 文を入れるとカーソルは末尾に移り、そのままフォーカスすると末尾まで下がる。宛先と件名が見えるように先頭から出し、
    // カーソルが収まらないとき (書きかけを開き直したとき) だけ下げる
    ta.setSelectionRange(m.pos, m.pos);
    ta.focus({ preventScroll: true });
    renderMode();
    if (m.note) warn(REASONS[m.note] || m.note);
    else echo(t('draftWindowHelp'));
    // エコー欄に文が出ると下書きの欄が縮むので、その後で合わせる
    ta.scrollTop = 0;
    exmEdit.reveal(ta);
  }

  let quiet = false; // 入れているのが、Gmail が足した添付のタグ行だけか (書き写す文は増えないので、「変更あり」にしない)
  function onInput(e) {
    dirty ||= !quiet;
    if (auto.changed(e.inputType, files, ta.value)) placeSoon();
    for (const id of auto.back) placed.delete(id);
    // マークは編集に合わせて動かす (Emacs のマーカーと同じ)。編集したらリージョンは見せない
    if (d.mark != null) d.mark = exmEdit.shift(d.before, ta.value, d.mark);
    d.before = ta.value;
    d.markActive = false;
    post({ type: 'text', ...snapshot(), quiet, back: [...auto.back] });
    renderModeSoon();
  }

  // カーソルを動かしただけのときも、位置をタブに伝えておく (閉じて開き直したときに、同じ場所から書けるように)
  let posTimer = 0;
  document.addEventListener('selectionchange', () => {
    renderModeSoon();
    clearTimeout(posTimer);
    posTimer = setTimeout(() => phase === 'live' && !locked() && post({ type: 'pos', pos: exmEdit.point(ta) }), 300);
  });

  const self = chrome.windows.getCurrent();
  const frontSelf = async () => chrome.windows.update((await self).id, { focused: true });
  const frontTab = async () => {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  };

  // Gmail のタブを手前に出してから行い、できたらこのウィンドウを閉じる操作 (ほかは裏のまま行い、続けて書く)
  const FRONT = new Set(['send', 'kill', 'saveExit', 'back']);
  const ACK_MS = 3000;

  // 操作を頼み、結果を返す。頼んでから終わるまでは打てない (打った文字が、閉じるときに消えないように)
  async function run(kind, extra = {}) {
    if (locked()) return { ok: false, reason: 'busy' };
    if (phase === 'lost') return { ok: false, reason: 'lost' };
    const op = (running = { id: ++opSeq, front: FRONT.has(kind), fronted: false, went: false });
    applyLock();
    const { front } = op;
    let r;
    try {
      const request = requestOp(op, kind, extra);
      // 裏のまま行う操作は、C-g で待つのをやめられる
      const aborted = new Promise((resolve) => (op.abort = () => resolve({ ok: false, reason: 'aborted' })));
      r = await (front ? request : Promise.race([request, aborted]));
    } catch {
      r = { ok: false, reason: 'noReply' }; // タブを手前に出せない (閉じられたなど)
    }
    if (phase === 'lost' && !r.ok && !r.pressed) r = { ok: false, reason: kind === 'send' ? (op.went ? 'maybeSent' : 'notSent') : 'lost' };
    // unreadable: 先に送ったファイルの中身を、タブに捨ててもらう
    if (['noReply', 'aborted', 'unreadable'].includes(r.reason)) {
      for (const type of ['ack', 'result']) waits.delete(`${type}:${op.id}`);
      cancelled.add(op.id);
      post({ type: 'cancel', id: op.id });
    }
    if (r.ok && front) return r; // 閉じるので、ロックしたまま
    running = null;
    applyLock();
    // 送信ボタンを押した後の失敗は、Gmail のダイアログが見えるように、タブを手前のままにする
    if (op.fronted && !r.pressed) await frontSelf().catch(() => {});
    if (!mini) ta.focus({ preventScroll: true });
    return r;
  }

  async function requestOp(op, kind, extra) {
    const { front } = op;
    const lost = { ok: false, reason: 'lost' };
    const ack = reply('ack', op.id);
    // 結果は、go を送る前から待つ (go が遅れたときの時間切れも届くように)
    const result = reply('result', op.id);
    const { files: list, ...rest } = extra;
    if (list) {
      const sent = await sendFiles(op, list);
      if (phase === 'lost') return lost;
      if (running !== op) return; // C-g でやめた
      if (!sent) return { ok: false, reason: 'unreadable' };
    }
    post({ type: 'op', id: op.id, kind, front, ...snapshot(), ...rest });
    // 大きいファイルの後は、受け取るのに時間がかかる
    const ackMs = ACK_MS + totalSize(list || []) / 5000;
    const ackSoon = () => Promise.race([ack, new Promise((resolve) => setTimeout(resolve, ackMs))]);
    let got = await ackSoon();
    if (!got && phase !== 'lost' && running === op) {
      // 省エネで止まったタブは、手前に出すと動きだす
      await frontTab();
      if (running !== op) {
        // 手前に出している間に C-g でやめた。このウィンドウを手前に戻す。
        // 次に頼んだ操作もタブを手前に出すものなら、そのままにして任せる (できなければ、その操作の終わりに戻す)
        if (!running?.front) return frontSelf();
        running.fronted = true;
        return;
      }
      op.fronted = true;
      got = await ackSoon();
    }
    if (!got) return { ok: false, reason: 'noReply' };
    if (got.busy) return { ok: false, reason: 'busy' };
    if (front) {
      if (!op.fronted) await frontTab();
      op.fronted = true;
      if (phase === 'lost') return lost;
      op.went = true;
      post({ type: 'go', id: op.id });
    }
    return (await result) || lost;
  }

  // ---------- 添付 ----------
  //  ファイルはこのウィンドウで選び、中身を分けて Gmail のタブに送る。付けるのはタブ (content.js の attachFiles)

  const totalSize = (list) => list.reduce((n, f) => n + f.size, 0);
  const CHUNK = 2 ** 20;
  const base64 = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });

  // ファイルの中身を送る。読めないファイルがあれば偽
  async function sendFiles(op, list) {
    try {
      for (const [index, f] of list.entries()) {
        let at = 0;
        do {
          const data = f.size ? await base64(f.slice(at, at + CHUNK)) : '';
          if (running !== op || phase === 'lost') return false;
          post({ type: 'file', id: op.id, index, name: f.name, mime: f.type, data });
          at += CHUNK;
        } while (at < f.size);
      }
      return true;
    } catch {
      return false; // 消された、開く権限がないなど
    }
  }

  function setFiles(list) {
    files = list.map((f) => ({ ...f, seen: (f.seen || placed.has(f.id)) && !auto.back.has(f.id) }));
  }
  // まだ行のないファイルのタグ行を入れる。pos: 付けたときのカーソルの位置 (なければ本文の終わりに足し、カーソルは動かさない)
  function placeTags(pos = null) {
    if (phase !== 'live' || ta.readOnly || mini || composing) return;
    const fresh = files.filter((f) => !f.seen && !auto.back.has(f.id));
    const lines = new Set(ta.value.split('\n'));
    for (const f of fresh) {
      placed.add(f.id);
      f.seen = true;
    }
    const add = fresh.filter((f) => !lines.has(f.tag));
    if (!add.length) return;
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = ta;
    const { markActive } = d;
    const { at, text, point } = exmDraft.tagPlace(ta.value, pos, add.map((f) => f.tag));
    quiet = pos == null;
    replaceText(at, at, text);
    quiet = false;
    if (pos == null || point < at) ta.scrollTop = scrollTop;
    if (pos == null) {
      auto.added(add);
      ta.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      d.markActive = markActive;
    } else gotoPoint(point);
  }
  let placeTimer = 0;
  function placeSoon() {
    placeTimer ||= setTimeout(() => {
      placeTimer = 0;
      placeTags();
    });
  }

  async function attach(list, folder = false) {
    if (mini) return;
    if (folder) return warn('attachUnreadable');
    if (!list.length) return;
    if (phase === 'lost') return warn('draftLost');
    if (locked()) return warn('draftBusy');
    if (totalSize(list) > exmDraft.MAX_ATTACH) return warn('attachTooBig');
    completer.close();
    dropKeys();
    echo(t('attaching'));
    const pos = exmEdit.point(ta);
    const r = await run('attach', { files: list });
    if (r.ok) placeTags(pos);
    if (r.ok) echo(t('attached', String(list.length)));
    else warn(REASONS[r.reason] || 'draftFailed');
  }
  exmDraft.onDropFiles(window, attach);

  // できなかったわけの文言
  const REASONS = {
    ...exmDraft.FAILED,
    busy: 'draftTabBusy',
    sendFailed: 'sendFailedWindow',
    timeout: 'draftNoReply',
    noReply: 'draftNoReply',
    lost: 'draftLost',
    notSent: 'draftNotSent',
    maybeSent: 'draftMaybeSent',
    aborted: 'quit',
  };

  // allow: 聞いて、進めてよいと答えたわけ ('changed'、'images')
  async function perform(kind, allow = []) {
    echo(t(kind === 'send' ? 'sending' : 'draftWorking'));
    const r = await run(kind, { allow });
    if (r.ok && FRONT.has(kind)) return window.close();
    if (r.ok) {
      dirty = false;
      renderMode();
      return echo(t('draftSaved'));
    }
    const question = exmDraft.question(t, r.reason, r.images);
    const no = () => warn(REASONS[r.reason]);
    if (question) return minibuffer.ask(question, () => perform(kind, [...allow, r.reason]), { onNo: no, onCancel: no });
    warn(REASONS[r.reason] || 'draftFailed', r.name || '');
  }

  function discard() {
    if (phase !== 'lost') return perform('kill');
    dirty = false; // 捨てると答えたので、閉じる前にもう一度は聞かない
    window.close();
  }

  function send() {
    // 添付のために送れないときも、タブを手前に出す前に断る (タブでも確かめる)
    const check = exmDraft.checkSend(ta.value, phase === 'lost' ? null : files, plain);
    if (check.error) return warn(...check.error);
    minibuffer.ask(`${t('askSend')} → ${check.to}${exmDraft.filesNote(t, files, ta.value)}`, () => perform('send'));
  }

  // つながりが切れた後は、書き写していない文はここにしかない。閉じる前に確かめる
  addEventListener('beforeunload', (e) => {
    if (phase === 'lost' && dirty) e.preventDefault();
  });

  // ---------- 補完 ----------

  const completer = exmDraft.completer({
    ta,
    replace: (s, e, text) => refused(s, e, text) || replaceText(s, e, text),
    async suggest(token) {
      const r = await run('complete', { token });
      if (r.ok) return r.cands;
      warn(REASONS[r.reason] || 'draftFailed');
      return null;
    },
    show(list) {
      listBuf.hidden = !list;
      if (!list) return;
      listBuf.replaceChildren(
        el('div', 'exm-line exm-dim', t('completionsTitle')),
        ...list.cands.map((c, i) => {
          const line = el('div', `exm-line${i === list.idx ? ' exm-cur' : ''}`, el('span', 'exm-num', `${String(i + 1).padStart(2)} `), c);
          line.dataset.ci = i;
          return line;
        }),
      );
      listBuf.querySelector('.exm-cur')?.scrollIntoView({ block: 'nearest' });
    },
    echo,
    t,
    alive: () => true,
  });
  // 押したときに下書きのフォーカスを失わないように
  listBuf.addEventListener('mousedown', (e) => e.preventDefault());
  listBuf.addEventListener('click', (e) => {
    const line = e.target.closest('[data-ci]');
    if (line && !locked()) completer.pick(Number(line.dataset.ci));
  });

  // ---------- Emacs 風の編集 (位置の計算は edit-keys.js) ----------
  //  マークは transient-mark-mode と同じ。C-SPC でマークを置くと、動かした範囲を選んで見せる (markActive)。
  //  C-g、文字の入力、切り取りや貼り付け、クリックで見せるのをやめる (マークの位置は残り、C-x C-x や C-w で使える)。
  //  切り取った文は kill ring (新しいものが先頭) に入れ、システムのクリップボードにも書く。
  //  kill ring はこのウィンドウを開いている間だけ持ち、保存しない (メールの文を残さない)

  const killRing = [];
  let yankAt = 0; // C-y で貼る kill ring の位置 (M-y で回す。新しく切り取ると先頭に戻る。Emacs の kill-ring-yank-pointer)
  const KILL_RING_MAX = 30;
  const KILL_COMMANDS = new Set(['kill-line', 'kill-region', 'kill-word', 'backward-kill-word']);

  // 選択を point に縮める
  function collapse() {
    const p = exmEdit.point(ta);
    ta.setSelectionRange(p, p);
  }
  // リージョンを見せるのをやめて、選択を point に縮める
  function deactivateMark() {
    if (!d.markActive) return;
    d.markActive = false;
    collapse();
  }

  // [s, e) を text に置き換える (空なら消す)。execCommand なら元に戻せる。使えないときも input を起こす
  // (「変更あり」、タブへの送信、マークの追従は input で動く)
  function replaceText(s, e, text) {
    // 空の範囲を消すことはない (execCommand('delete') は、選択が空だと前の 1 文字を消してしまう)
    if (s === e && !text) return;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(s, e);
    if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return;
    ta.setRangeText(text, s, e, 'end');
    ta.dispatchEvent(new Event('input'));
  }

  // M-x replace-string で変え、C-s で探す下書き (exmMinibuffer の draft)
  function replaceTarget() {
    const { mark } = d;
    // 置き換えた後は、リージョンを見せるのをやめて、カーソルを見える所に出す。
    // input でのマークの追従 (onInput) は、変わった範囲をひとまとめに見るので、置き換えた所の間にあるマークは置き直す
    const done = (move) => {
      if (mark != null) d.mark = move(mark);
      d.markActive = false;
      exmEdit.reveal(ta);
    };
    // 検索を終えたら、リージョンを見せていなければ、始めた所にマークを置く (Emacs と同じ)
    const go = (p) => {
      if (!d.markActive && p !== exmEdit.point(ta)) {
        d.mark = exmEdit.point(ta);
        echo(t('isearchMark'));
      }
      gotoPoint(p);
    };
    return { ta, plain, busy: locked(), put: replaceText, done, go, pass: onKey };
  }

  // point を p へ動かす。リージョンを見せていれば、マークから p までを選ぶ
  function gotoPoint(p) {
    exmEdit.select(ta, d.markActive ? d.mark : null, p);
    exmEdit.reveal(ta);
  }

  // 位置を計算して動かすコマンド。to(value, point, n) が行き先
  const moveBy = (to) => (arg) => gotoPoint(to(ta.value, exmEdit.point(ta), arg ?? 1));
  const times = (step) => (v, p, n) => {
    for (let i = 0; i < n; i++) p = step(v, p);
    return p;
  };

  // C-n / C-p。見た目の行で動かす (Chrome の getSelection().modify。続けて押す間の横の位置を Chrome が覚えている)
  const lineMove = (dir) => (arg) => {
    if (!d.markActive && ta.selectionStart !== ta.selectionEnd) collapse(); // マウスなどで選んだ範囲は縮める
    const sel = getSelection();
    for (let i = 0; i < (arg ?? 1); i++) sel.modify(d.markActive ? 'extend' : 'move', dir, 'line');
    exmEdit.reveal(ta);
  };

  // M-< / M->。リージョンを見せていなければ、もとの位置にマークを置く (Emacs と同じ)
  const bufferEdge = (end) => () => {
    if (!d.markActive) {
      d.mark = exmEdit.point(ta);
      echo(t('markSet'));
    }
    gotoPoint(end ? ta.value.length : 0);
  };

  // C-c C-f C-t など。項目の終わりへ。なければ足す
  const gotoField = (name) => () => {
    const { at, text, point } = exmDraft.fieldPlace(ta.value, name);
    if (text && edit(at, at, text) === false) return false;
    gotoPoint(point);
  };

  function setMark(arg) {
    // C-u C-SPC: マークへ戻る
    if (arg != null) return d.mark == null ? fail('noMark') : (deactivateMark(), gotoPoint(d.mark));
    // 続けて押したら、見せるのをやめる (マークは残す)
    if (d.markActive && d.last === 'set-mark') {
      deactivateMark();
      return echo(t('markDeactivated'));
    }
    d.mark = exmEdit.point(ta);
    d.markActive = true;
    collapse();
    echo(t('markSet'));
  }

  function exchangePointAndMark() {
    if (d.mark == null) return fail('noMark');
    const to = d.mark;
    d.mark = exmEdit.point(ta);
    d.markActive = true;
    gotoPoint(to);
  }

  function markWholeBuffer() {
    d.mark = ta.value.length;
    d.markActive = true;
    gotoPoint(0);
  }

  // リージョン [始まり, 終わり]。マウスなどで選んでいれば、その選択。なければマークから point まで (null はマークがない)
  function region() {
    const { selectionStart: s, selectionEnd: e } = ta;
    if (s !== e) return [s, e];
    if (d.mark == null) return null;
    return [Math.min(s, d.mark), Math.max(s, d.mark)];
  }

  // textarea は CRLF を LF にして入れるので、長さ (M-y で入れ替える範囲) が合うように先にそろえる
  const toLf = (text) => text.replace(/\r\n?/g, '\n');

  // kill ring に入れる。chain なら、いちばん新しいものにつなぐ (C-k を続けて押したとき)。
  // 前へ切り取るとき (M-DEL) は前に付ける
  function pushKill(text, chain = false, before = false) {
    yankAt = 0;
    if (chain && killRing.length) killRing[0] = before ? text + killRing[0] : killRing[0] + text;
    else {
      killRing.unshift(text);
      killRing.length = Math.min(killRing.length, KILL_RING_MAX);
    }
  }

  // システムのクリップボードに書く。いま選んでいる範囲の copy を起こし、その中で書く文を差し替える (同期で書けて、許可も要らない)。
  // 書けなかったときは Clipboard API で書く (書けなくても kill ring には残るので、知らせない)
  let ownCopy = null;
  function copyOut(text) {
    ownCopy = text;
    document.execCommand('copy');
    if (ownCopy != null) navigator.clipboard?.writeText(text).catch(() => {});
    ownCopy = null;
  }
  for (const type of ['copy', 'cut']) {
    document.addEventListener(type, (e) => {
      if (ownCopy != null) {
        // 自分の切り取り (copyOut) のときは、kill ring の 1 件をそのままクリップボードに書く
        e.clipboardData.setData('text/plain', ownCopy);
        e.preventDefault();
        ownCopy = null;
      } else if (e.target === ta && ta.selectionStart !== ta.selectionEnd) {
        // ふつうのコピー・切り取り (選んで Ctrl+C など) の文も C-y で貼れるように
        pushKill(ta.value.slice(ta.selectionStart, ta.selectionEnd));
      }
    });
  }

  // システムのクリップボードの文を読む (権限 clipboardRead。なければ読めず、null)。
  // paste イベントでは文を受け取るだけにして、入れるのは後にする (イベントの中で execCommand を重ねて呼べないため)
  let readingClipboard = false;
  let clipboardText = null;
  let clipboardAllowed = true;
  function readClipboard() {
    readingClipboard = true;
    clipboardText = null;
    clipboardAllowed = document.execCommand('paste');
    readingClipboard = false;
    return clipboardText;
  }
  // 貼り付け (C-v やメニュー) は、見せているリージョンを置き換えずに point に入れる。貼った文は kill ring にも入れる
  ta.addEventListener('paste', (e) => {
    const text = toLf(e.clipboardData?.getData('text/plain') || '');
    if (readingClipboard) {
      clipboardText = text;
      return e.preventDefault();
    }
    deactivateMark();
    addClipboard(text);
  });
  const addClipboard = (text) => text && text !== killRing[0] && pushKill(text);

  // 知らせて、コマンドが何もしなかったことにする (false を返すと、直前のコマンドとして覚えない。
  // 断られた切り取りのあとの切り取りは、前の 1 件につながない)
  const fail = (key) => {
    warn(key);
    return false;
  };

  // [s, e) を text に置き換えると区切り行や添付のタグ行が崩れるなら、知らせて真
  function refused(s, e, text) {
    const why = exmDraft.damage(ta.value, s, e, text, plain);
    if (why) warn(why);
    return !!why;
  }

  // [s, e) を切り取る。区切り行を壊すなら断る (Emacs の Text is read-only と同じく、何もしない)。
  // 直前のコマンド (d.last) も切り取りなら、kill ring の同じ 1 件につなぐ
  function killText(s, e, before = false) {
    const v = ta.value;
    if (s === e) return false;
    if (refused(s, e, '')) return false;
    pushKill(v.slice(s, e), KILL_COMMANDS.has(d.last), before);
    d.markActive = false;
    ta.setSelectionRange(s, e);
    copyOut(killRing[0]);
    replaceText(s, e, '');
    exmEdit.reveal(ta);
  }

  function killLine(arg) {
    deactivateMark();
    const v = ta.value;
    const p = exmEdit.point(ta);
    if (arg === 0) return killText(exmEdit.lineStart(v, p), p, true); // C-u 0 C-k: 行頭まで
    if (p >= v.length) return fail('endOfBuffer');
    return killText(p, exmEdit.killLineEnd(v, p, arg));
  }

  function killRegion() {
    const r = region();
    return r ? killText(...r, exmEdit.point(ta) === r[0]) : fail('noMark');
  }

  // C-c C-d: リージョンを [...] に置き換える (長い引用を縮める。Emacs の message-elide-region)。消した文は C-y で貼れる
  function elideRegion() {
    const r = region();
    if (!r) return fail('noMark');
    const [s, e] = r;
    if (s === e) return false;
    if (s < exmDraft.startPos(ta.value, 'reply')) return fail('elideBodyOnly');
    const text = ta.value.slice(s, e);
    const short = `[...]${text.endsWith('\n') ? '\n' : ''}`;
    if (refused(s, e, short)) return false;
    pushKill(text);
    d.markActive = false;
    ta.setSelectionRange(s, e);
    copyOut(text);
    replaceText(s, e, short);
    exmEdit.reveal(ta);
  }

  function killWord(arg) {
    deactivateMark();
    const p = exmEdit.point(ta);
    return killText(p, exmEdit.forwardWord(ta.value, p, arg ?? 1));
  }

  function backwardKillWord(arg) {
    deactivateMark();
    const p = exmEdit.point(ta);
    return killText(exmEdit.backwardWord(ta.value, p, arg ?? 1), p, true);
  }

  // M-w。消さずに kill ring とクリップボードに入れ、リージョンを見せるのをやめる
  function copyRegion() {
    const r = region();
    if (!r) return fail('noMark');
    const p = exmEdit.point(ta);
    const text = ta.value.slice(...r);
    d.markActive = false;
    if (text) {
      pushKill(text);
      ta.setSelectionRange(...r);
      copyOut(text);
    }
    ta.setSelectionRange(p, p);
    echo(t('regionCopied'));
  }

  // point に文を入れる (区切り行の中なら断る)。選んでいる範囲は置き換えない。断ったら false
  function insertAtPoint(text) {
    d.markActive = false;
    collapse();
    const p = ta.selectionStart;
    if (refused(p, p, text)) return false;
    replaceText(p, p, text);
    exmEdit.reveal(ta);
  }

  // C-y。ほかのアプリでコピーした文があれば、それを貼る。入れた文の始まりにマークを置く (見せない。Emacs と同じ)
  let toldClipboard = false; // 許可がなくてほかのアプリの文を貼れないことは、窓ごとに 1 回だけ知らせる
  function yank() {
    addClipboard(readClipboard());
    const text = killRing[yankAt];
    if (text == null) return fail(clipboardAllowed ? 'killRingEmpty' : 'killRingNoClipboard');
    const p = exmEdit.point(ta);
    if (insertAtPoint(text) === false) return false;
    d.mark = p;
    d.yanked = { s: p, e: p + text.length };
    if (!clipboardAllowed && !toldClipboard) {
      toldClipboard = true;
      echo(t('yankNoClipboard'));
    }
  }

  // M-y。C-y (か M-y) の直後だけ、入れた文を kill ring の 1 つ前のものに入れ替える (最後まで行ったら最初に戻る)。
  // 回した位置は覚えておき、次の C-y もそこから貼る (Emacs と同じ)
  function yankPop() {
    const y = d.yanked;
    if (!['yank', 'yank-pop'].includes(d.last) || !y) return fail('notYank');
    const idx = (yankAt + 1) % killRing.length;
    const text = killRing[idx];
    if (refused(y.s, y.e, text)) return false;
    replaceText(y.s, y.e, text);
    yankAt = idx;
    d.mark = y.s;
    d.yanked = { s: y.s, e: y.s + text.length };
    exmEdit.reveal(ta);
  }

  // [s, e) を text に置き換える (区切り行を壊すなら断る)。kill ring には入れない
  function edit(s, e, text) {
    if (refused(s, e, text)) return false;
    d.markActive = false;
    replaceText(s, e, text);
    exmEdit.reveal(ta);
  }

  // C-d / C-h。リージョンを見せていれば、それを消す。C-u で数を付けたら、リージョンではなくその数の文字を消す (Emacs と同じ)
  const deleteBy = (step, edge, key) => (arg) => {
    const { value: v, selectionStart: s, selectionEnd: e } = ta;
    if (arg == null && s !== e) return edit(s, e, '');
    deactivateMark();
    const p = exmEdit.point(ta);
    if (p === edge(v)) return fail(key);
    const to = times(step)(v, p, arg ?? 1);
    return edit(Math.min(p, to), Math.max(p, to), '');
  };

  // C-t。前後の文字を入れ替えて進む。行末では前の 2 文字
  function transposeChars() {
    deactivateMark();
    const v = ta.value;
    let p = exmEdit.point(ta);
    if (p === exmEdit.lineEnd(v, p)) p = exmEdit.prevChar(v, p);
    const s = exmEdit.prevChar(v, p);
    const e = exmEdit.nextChar(v, p);
    if (s === p || e === p) return false;
    return edit(s, e, v.slice(p, e) + v.slice(s, p));
  }

  // M-t。カーソルの前の単語 (単語の中なら、その単語) と次の単語を入れ替えて、その後ろへ進む
  function transposeWords() {
    deactivateMark();
    const v = ta.value;
    const pair = exmEdit.wordPair(v, exmEdit.point(ta));
    if (!pair) return fail('endOfBuffer');
    const [[s, a], [b, e]] = pair;
    return edit(s, e, v.slice(b, e) + v.slice(a, b) + v.slice(s, a));
  }

  // C-x C-o。続く空行を 1 行にまとめる。1 行だけなら消す。空行でない行では、すぐ下の空行を消す
  function deleteBlankLines() {
    deactivateMark();
    const p = exmEdit.point(ta);
    const { s, e, text } = exmEdit.blankLines(ta.value, p);
    if (s === e || edit(s, e, text) === false) return false;
    const to = Math.min(p, s);
    ta.setSelectionRange(to, to);
  }

  // M-\。前後の空白を消す
  function deleteSpace() {
    deactivateMark();
    const v = ta.value;
    const p = exmEdit.point(ta);
    const s = p - v.slice(0, p).match(/[ \t]*$/)[0].length;
    const e = p + v.slice(p).match(/^[ \t]*/)[0].length;
    return edit(s, e, '');
  }

  // M-^。前の行とつなぐ (間は空白 1 つ。どちらかが空なら入れない)
  function joinLine() {
    deactivateMark();
    const v = ta.value;
    const ls = exmEdit.lineStart(v, exmEdit.point(ta));
    if (!ls) return false;
    const s = ls - 1 - v.slice(0, ls - 1).match(/[ \t]*$/)[0].length;
    const e = ls + v.slice(ls).match(/^[ \t]*/)[0].length;
    const glue = s > exmEdit.lineStart(v, s) && e < exmEdit.lineEnd(v, e) ? ' ' : '';
    if (edit(s, e, glue) === false) return false;
    ta.setSelectionRange(s, s);
  }

  // M-u / M-l / M-c。単語の終わりまでの大文字・小文字を変えて進む
  const changeCase = (change) => (arg) => {
    deactivateMark();
    const v = ta.value;
    const p = exmEdit.point(ta);
    const e = exmEdit.forwardWord(v, p, arg ?? 1);
    const text = change(v.slice(p, e));
    // 変わらなければ進むだけ (「変更あり」にしない)
    return text === v.slice(p, e) ? gotoPoint(e) : edit(p, e, text);
  };
  const capitalize = (s) => s.toLowerCase().replace(/\p{L}[\p{L}\p{M}\p{N}'’]*/gu, (w) => w[0].toUpperCase() + w.slice(1));

  // C-o。改行を入れて、カーソルは前に残す
  function openLine(arg) {
    const p = exmEdit.point(ta);
    if (insertAtPoint('\n'.repeat(arg ?? 1)) === false) return false;
    ta.setSelectionRange(p, p);
  }

  const history = (cmd) => () => {
    deactivateMark();
    document.execCommand(cmd);
    exmEdit.reveal(ta);
  };

  // コマンド (引数は C-u の数か null)。false を返したら、何もしなかったことにする (fail)
  const COMMANDS = {
    'beginning-of-line': moveBy((v, p) => exmEdit.lineStart(v, p)),
    'end-of-line': moveBy((v, p) => exmEdit.lineEnd(v, p)),
    'forward-char': moveBy(times(exmEdit.nextChar)),
    'backward-char': moveBy(times(exmEdit.prevChar)),
    'forward-word': moveBy(exmEdit.forwardWord),
    'backward-word': moveBy(exmEdit.backwardWord),
    'next-line': lineMove('forward'),
    'previous-line': lineMove('backward'),
    'forward-paragraph': moveBy(times(exmEdit.forwardParagraph)),
    'backward-paragraph': moveBy(times(exmEdit.backwardParagraph)),
    'back-to-indentation': moveBy((v, p) => {
      const ls = exmEdit.lineStart(v, p);
      return ls + v.slice(ls).match(/^[ \t]*/)[0].length;
    }),
    recenter: () => exmEdit.reveal(ta, true),
    'isearch-forward': () => minibuffer.isearch(1),
    'isearch-backward': () => minibuffer.isearch(-1),
    'beginning-of-buffer': bufferEdge(false),
    'end-of-buffer': bufferEdge(true),
    'goto-to': gotoField('to'),
    'goto-cc': gotoField('cc'),
    'goto-bcc': gotoField('bcc'),
    'goto-subject': gotoField('subject'),
    'goto-body': moveBy((v) => Math.min(exmDraft.startPos(v, 'reply'), v.length)),
    'set-mark': setMark,
    'exchange-point-and-mark': exchangePointAndMark,
    'mark-whole-buffer': markWholeBuffer,
    'kill-line': killLine,
    'kill-region': killRegion,
    'elide-region': elideRegion,
    'kill-word': killWord,
    'backward-kill-word': backwardKillWord,
    'copy-region': copyRegion,
    yank,
    'yank-pop': yankPop,
    newline: (arg) => insertAtPoint('\n'.repeat(arg ?? 1)),
    'delete-char': deleteBy(exmEdit.nextChar, (v) => v.length, 'endOfBuffer'),
    'delete-backward-char': deleteBy(exmEdit.prevChar, () => 0, 'beginningOfBuffer'),
    'transpose-chars': transposeChars,
    'transpose-words': transposeWords,
    'delete-blank-lines': deleteBlankLines,
    'delete-horizontal-space': deleteSpace,
    'join-line': joinLine,
    'upcase-word': changeCase((s) => s.toUpperCase()),
    'downcase-word': changeCase((s) => s.toLowerCase()),
    'capitalize-word': changeCase(capitalize),
    'open-line': openLine,
    'undo-edit': history('undo'),
    'redo-edit': history('redo'),
    quit: () => {
      deactivateMark();
      echo(t('quit'));
    },
    complete: () => {
      deactivateMark();
      completer.complete();
    },
    send,
    kill: () => minibuffer.ask(t('askKill'), discard, { full: true }),
    attach: () => (phase === 'lost' ? warn('draftLost') : exmDraft.pickFiles(attach)),
    'save-exit': () => (exmDraft.filesHold(files, ta.value) === 'uploading' && phase !== 'lost' ? warn(REASONS.uploading) : perform('saveExit')),
    save: () => perform('save'),
    'back-to-gmail': () => perform('back'),
    'help-window': () => chrome.runtime.sendMessage({ type: 'exm-help-window' }).catch(() => {}),
    'execute-command': () => minibuffer.executeCommand(),
    ignore: () => {},
  };

  // ---------- キー ----------
  //  このウィンドウではブラウザがキーを先に取らない代わりに、ページが止めなかった C-w はウィンドウを閉じてしまう。
  //  どんなときも、(1) 渡すキーか決め、(2) 渡さない Ctrl のキーを止めてから、(3) コマンドを動かす。(3) で例外が起きても閉じない

  const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
  const CTRL_PASS = new Set([...NAV_KEYS, 'Backspace', 'Delete', 'Insert', 'v', 'V', '0', '+', '-', '=']);

  // ブラウザに渡すキーか。変換中の Process は、日本語入力が取ったキー
  function passes(e) {
    if (e.metaKey || (e.ctrlKey && e.altKey) || e.getModifierState?.('AltGraph')) return true; // Command と AltGr で打つ文字
    if (e.altKey && e.key === 'F4') return true;
    if (e.isComposing && e.key === 'Process') return true;
    if (!e.ctrlKey || exmKeys.isPending(d)) return false;
    const k = exmImeKey(e);
    if (CTRL_PASS.has(k)) return !(k === 'Delete' && e.shiftKey); // Ctrl+Shift+Delete は、閲覧履歴を消す画面
    // マウスや Shift+矢印で選んだときの Ctrl+C / Ctrl+X は、ふつうのコピー・切り取りにする。
    // C-SPC のマークで選んでいるときは、C-x C-s などの始まり (Emacs と同じ)
    return !e.shiftKey && /^[cx]$/i.test(k) && e.target === ta && !d.markActive && ta.selectionStart !== ta.selectionEnd;
  }
  // ウィンドウを閉じる、再読み込みする、前のページに戻るなどのキー
  const stops = (e) => e.ctrlKey || /^(F5|Browser.*)$/.test(e.key) || (e.altKey && /^Arrow(Left|Right)$/.test(e.key));

  addEventListener(
    'keydown',
    (e) => {
      if (exmKeys.isModifier(e)) return;
      if (passes(e)) {
        if (!e.isComposing) passed(e);
        return;
      }
      if (stops(e)) e.preventDefault();
      if (!e.isComposing && !mini) onKey(e); // ミニバッファのキーは、その入力欄が受ける (keymap.js)
    },
    true,
  );

  // 続き待ちのキー (C-x-、C-u-) を捨てて、また打てるようにする
  function dropKeys() {
    if (!exmKeys.reset(d)) return;
    applyLock();
    echo('');
  }

  // ブラウザに渡したキーの後始末
  function passed(e) {
    if (mini) return;
    d.last = null;
    dropKeys();
    completer.close();
    // ブラウザがカーソルを動かして選択を畳むので、リージョンを見せるのもやめる
    if (NAV_KEYS.has(e.key)) d.markActive = false;
  }

  // マークを見せている間と、C-u のあとの矢印 (Home / End は論理行の端)
  const ARROW_COMMANDS = {
    ArrowUp: 'previous-line',
    ArrowDown: 'next-line',
    ArrowLeft: 'backward-char',
    ArrowRight: 'forward-char',
    Home: 'beginning-of-line',
    End: 'end-of-line',
  };

  // C-u のあとの Enter など (C-u がなければブラウザに任せる)
  const COUNT_COMMANDS = { ...ARROW_COMMANDS, Enter: 'newline', Backspace: 'delete-backward-char', Delete: 'delete-char' };

  function exec(name, arg = null) {
    echo('');
    d.last = COMMANDS[name](arg) === false ? null : name;
  }

  function onKey(e) {
    const name = exmKeyName(e, { ime: true });
    if (locked()) {
      e.preventDefault();
      if (name !== 'C-g') return;
      // 保存と補完は、待つのをやめられる。送信などは Gmail の側で進んでいる
      if (running?.front) echo(t('draftCannotQuit'));
      else running?.abort?.();
      return;
    }
    ta.readOnly = false;
    try {
      handleKey(e, name);
    } finally {
      applyLock();
    }
  }

  function handleKey(e, name) {
    if (document.activeElement !== ta) ta.focus({ preventScroll: true });
    if (completer.key(e, name)) return;
    // C-u や C-x の途中の C-g も、見せているリージョンをやめ、切り取りや C-y の続きを切る
    if (name === 'C-g') {
      deactivateMark();
      d.last = null;
    }
    const plain = !e.ctrlKey && !e.altKey;
    // C-u 4 a のように、C-u のあとの文字は、その数だけ打つ (Emacs と同じ)
    if (d.uarg && !d.seq.length && plain && e.key.length === 1 && !(/^[0-9]$/.test(e.key) && d.uarg.digits != null)) {
      e.preventDefault();
      const { n } = d.uarg;
      exmKeys.reset(d);
      echo('');
      insertAtPoint(e.key.repeat(n));
      d.last = null;
      return;
    }
    // マークを見せている間は、矢印や Home / End でもリージョンを広げる (Shift 付きはブラウザのまま)
    const count = d.uarg && !d.seq.length;
    const command = plain && !e.shiftKey && (count ? COUNT_COMMANDS[e.key] : !exmKeys.isPending(d) && d.markActive && ARROW_COMMANDS[e.key]);
    if (command) {
      e.preventDefault();
      const n = d.uarg?.n;
      exmKeys.reset(d);
      return exec(command, n);
    }
    const used = exmKeys.run(e, EXM_KEYMAP.draftWindow, d, {
      name,
      echo,
      t,
      exec,
      block: stops,
      undefinedKey: (seq) => {
        d.last = null;
        warn('undefinedKey', seq);
      },
    });
    if (used) return;
    // キーマップにないキー (文字や Enter など) は、ふつうに入力させる。
    // マークを見せていれば、選択を置き換えないように point に縮めてから (Emacs の既定と同じ。Backspace / Delete はリージョンを消す)
    d.last = null;
    if (!d.markActive || ['Backspace', 'Delete'].includes(e.key)) return;
    if (e.key.length === 1 || ['Enter', 'Process', 'Dead'].includes(e.key) || e.keyCode === 229) deactivateMark();
    // PageDown などはブラウザがカーソルを動かして選択を畳むので、リージョンを見せるのもやめる
    else if (/^(Arrow|Page|Home|End)/.test(e.key)) d.markActive = false;
  }

  // キーで見分けられない入力 (絵文字のパネル、音声入力、メニューの「元に戻す」など) も、切り取りや C-y の続きを切り、
  // 見せているリージョンを置き換えない (コマンドが execCommand で入れたときは、exec がこの後で last を入れる)
  ta.addEventListener('beforeinput', (e) => {
    d.last = null;
    if (e.inputType.startsWith('insert')) deactivateMark();
  });

  // クリックでカーソルを動かしたら、リージョンは見せない (マークは残す)。切り取りの続きも、続き待ちのキーも切る
  ta.addEventListener('mousedown', () => {
    d.markActive = false;
    d.last = null;
    dropKeys();
    completer.close();
  });

  // ---------- ウィンドウの場所 ----------

  // 動かした場所と大きさを覚えて、次に開くときに使う (background.js)
  self.then(({ id }) =>
    chrome.windows.onBoundsChanged.addListener(({ id: moved, state, left, top, width, height }) => {
      if (moved !== id || state !== 'normal' || isNudged({ left, top, width, height })) return;
      chrome.storage.local.set({ draftWindowPlace: { left, top, width, height } });
    }),
  );

  // ---------- 真っ白なウィンドウを描かせる ----------

  // Windows の Chrome は、ほかのアプリの裏で開いたウィンドウを、手前に出しても隠れているとみなしたままにすることがある。
  // 中身は白いままで、ファイルを選ぶ画面も開かない。大きさを 1 ピクセル変えて戻すと、Chrome が見直す。
  // このとき、ページは「非表示なのにフォーカスがある」。手前に戻る瞬間 (0.03 秒ほど) にもそうなるので、続いたときだけ動かす。
  // 裏にある間も同じに見え、手前に出ても知らせは来ないので、直るまで続ける
  const STUCK_MS = 900;
  let stuckSince = 0;
  let composing = false; // 日本語入力の変換中か (placeTags でも見る)
  let nudging = false;
  let home = null; // 動かす前の場所と大きさ

  // 1 ピクセル動かした分か。画面の拡大率による丸めも含める
  const isNudged = (b) => !!home && ['left', 'top', 'width'].every((k) => b[k] === home[k]) && Math.abs(b.height - home.height) <= 2;

  async function nudge() {
    nudging = true;
    try {
      const { id } = await self;
      const { state, left, top, width, height } = await chrome.windows.get(id);
      if (state !== 'normal') return; // 最大化を解いてしまう
      if (!isNudged({ left, top, width, height })) home = { left, top, width, height }; // 丸めの誤差を積もらせない
      await chrome.windows.update(id, { height: home.height + 1 });
      await chrome.windows.update(id, { height: home.height });
    } catch {
      // 閉じるところか、まだ変えられない (次にまた試す)
    } finally {
      nudging = false;
    }
  }
  function checkStuck() {
    if (document.visibilityState !== 'hidden' || !document.hasFocus()) stuckSince = 0;
    else if (!stuckSince) stuckSince = performance.now();
    else if (performance.now() - stuckSince >= STUCK_MS && !composing && !nudging) nudge();
  }
  setInterval(checkStuck, 1000);
  document.addEventListener('visibilitychange', checkStuck);
  // 長く隠れたページのタイマーは 1 分に 1 回まで減るので、キーを打ったときにも見る
  for (const type of ['focus', 'blur', 'keydown']) addEventListener(type, checkStuck, true);
  addEventListener('compositionstart', () => (composing = true), true);
  addEventListener('compositionend', () => (composing = false), true);

  connect();
})();
