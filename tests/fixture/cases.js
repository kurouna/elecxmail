// elecxmail のテスト。1 つのテストごとに test.html を開き直して動かす (run.mjs から)。
// 各テストは { name, query, run } で、run の中で失敗したら例外を投げる。
(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const html = document.documentElement;

  // キーを 1 つ送る。opts に ctrlKey などを入れる
  function key(k, opts = {}, target = window) {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
    target.dispatchEvent(e);
    return e;
  }
  // 文字を 1 つずつ送る ("d d x" のように空白で区切る。C-x は Ctrl+x)
  function keys(seq, target = window) {
    for (const k of seq.split(' ')) {
      if (k.startsWith('C-') && k.length > 2) key(k.slice(2), { ctrlKey: true }, target);
      else key(k === 'SPC' ? ' ' : k, {}, target);
    }
  }
  // content_scripts のファイルを、Chrome と同じく manifest.json の順に 1 つずつ別のスクリプトとして、空の枠に読み込む。
  // 枠の中なので content.js は動き出さない (端末風の画面は出ない)。const の部品は、返す window の eval で取り出す
  async function loadParts() {
    const frame = document.createElement('iframe');
    frame.src = '/print.html';
    document.body.append(frame);
    await new Promise((r) => frame.addEventListener('load', r, { once: true }));
    const w = frame.contentWindow;
    const errors = [];
    w.addEventListener('error', (e) => errors.push(e.message || 'not found'));
    const { js } = (await (await fetch('/ext/manifest.json', { cache: 'no-store' })).json()).content_scripts[0];
    for (const src of js) {
      const el = w.document.createElement('script');
      el.src = `/ext/${src}`;
      await new Promise((resolve, reject) => {
        el.onload = resolve;
        el.onerror = () => reject(new Error(`cannot load ${src}`));
        w.document.head.append(el);
      });
      if (errors.length) throw new Error(`${src}: ${errors.join(' / ')}`);
    }
    return w;
  }
  async function until(fn, ms = 3000, label = 'condition') {
    const end = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`timed out waiting for ${typeof label === "function" ? label() : label}`);
      await sleep(20);
    }
  }
  const echo = () => $('.exm-echo')?.textContent || '';
  const t = (k, ...subs) => window.FX.t(k, ...subs);
  const ta = () => $('.exm-draft');
  const lines = () => $$('.exm-summary-buf [data-i]');
  const eq = (a, b, label = '') => {
    if (a !== b) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  };
  const ok = (v, label) => {
    if (!v) throw new Error(label);
  };
  // 見た目の幅 (半角 1、全角 2)
  const width = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(c) ? 2 : 1), 0);

  // 新しいメールの下書きを開いて、To と本文を入れる
  async function newDraft(to = 'alice@example.com') {
    keys('w');
    await until(() => ta(), 3000, 'draft');
    const v = ta().value.split('\n');
    v[0] = `To: ${to}`;
    ta().value = v.join('\n');
    ta().dispatchEvent(new Event('input'));
    return ta();
  }
  // y / n で答える
  const answer = (k) => key(k, { code: `Key${k.toUpperCase()}` }, $('.exm-echo input'));

  // スヌーズ: Gmail もどきの日付の欄の書き方と、次の h:m
  const gmailDate = (d) => window.FX.fmtDate(d);
  function nextAt(h, m) {
    const now = new Date();
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    if (at <= now) at.setDate(at.getDate() + 1);
    return at;
  }
  async function snoozeAnswer(text) {
    const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
    input.value = text;
    key('Enter', {}, input);
  }
  // キーの一覧で、説明が t(k) の行のキー (1 つずつ枠で囲んだもの) を | でつなぐ
  function chipsOf(doc, k) {
    const row = [...doc.querySelectorAll('tr, .exm-text')].find((r) => r.textContent.endsWith(t(k)) && r.querySelector('.exm-kc'));
    return row ? [...row.querySelectorAll('.exm-kc')].map((e) => e.textContent).join('|') : '(no row)';
  }
  const draftMode = () => $$('.exm-mode').map((e) => e.textContent).find((x) => x.includes('*draft*'));
  const tmarks = () => $$('.exm-summary-buf .exm-tmark').map((e) => e.textContent);
  // 印の行の右端に出る、行き先や日時 (なければ '')
  const margs = () => lines().map((e) => $('.exm-arg:not(.exm-until)', e)?.textContent || '');
  // 右端に出るスヌーズの期限
  const untils = () => lines().map((e) => $('.exm-until', e)?.textContent || '');
  // このページの今の日時を at にする (時計は進む)
  const RealDate = Date;
  function setNow(at) {
    const off = at - RealDate.now();
    window.Date = class extends RealDate {
      constructor(...a) {
        if (a.length) super(...a);
        else super(RealDate.now() + off);
      }
      static now() {
        return RealDate.now() + off;
      }
    };
  }

  // ---- 下書きの専用ウィンドウ (dw=1。ページの中の iframe) ----
  const W = () => window.FX.win;
  // 専用ウィンドウの「非表示か」「フォーカスがあるか」を差し替える
  const fakeLook = () => {
    let hidden = false;
    let focused = true;
    const doc = W().document;
    Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    doc.hasFocus = () => focused;
    return {
      set(h, f) {
        [hidden, focused] = [h, f];
        doc.dispatchEvent(new (W().Event)('visibilitychange'));
      },
    };
  };
  const w$ = (s) => W()?.document.querySelector(s);
  const wta = () => w$('.exm-draft');
  const wecho = () => w$('.exm-echo')?.textContent || '';
  // カーソルの行の、Gmail の一覧での状態
  const shownRow = () => {
    const tr = $$('[role=main] tr.zA')[$$('.exm-summary-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'))];
    return { unread: tr.classList.contains('zE') };
  };
  // カーソルの行のメールを出してから、! で未読にして、Gmail がスレッドを閉じるのを待つ
  async function showThenUnread() {
    keys('SPC');
    await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'shown');
    await sleep(300);
    keys('!');
    await until(() => !$('.thread h2'), 2000, 'closed by Gmail');
    await sleep(500);
    ok(shownRow().unread, 'unread');
  }
  const winReady = () => until(() => wta() && !wta().readOnly && wta(), 5000, () => `draft window (${echo()})`);
  // 新しいメールを専用ウィンドウで開いて、To を入れる
  async function winDraft(to = 'alice@example.com', open = 'w') {
    keys(open);
    const area = await winReady();
    setLine(area, 0, `To: ${to}`);
    return area;
  }
  function setLine(area, i, text) {
    const v = area.value.split('\n');
    v[i] = text;
    setText(area, v.join('\n'));
  }
  function setText(area, text) {
    area.value = text;
    area.dispatchEvent(new Event('input'));
  }
  const cc = (k, area = wta()) => {
    key('c', { ctrlKey: true, code: 'KeyC' }, area);
    k === '`' ? key(k, {}, area) : key(k, { ctrlKey: true, code: `Key${k.toUpperCase()}` }, area);
  };
  const wprompt = () => until(() => w$('.exm-echo input'), 2000, () => `window prompt (${wecho()})`);
  const wanswer = async (k) => key(k, { code: `Key${k.toUpperCase()}` }, await wprompt());
  // 作成ウィンドウの宛先。最後の 1 件は、決めずに入力欄に残る (Gmail が送るときに決める)
  const recipients = () => [...$$('.compose [name=to] [data-hovercard-id]').map((c) => c.getAttribute('data-hovercard-id')), $('.compose [name=to] input').value].filter(Boolean);
  const composeBody = () => $('.compose .Am');
  const winClosed = (f = window.FX.wins.at(-1)) => until(() => f.closed, 6000, () => `window closed (${wecho()})`);

  // background.js を偽の chrome で読み込む。send は返事を待つ
  async function background() {
    const f = window.FX.el('iframe', { src: '/bgpage.html' });
    document.body.append(f);
    const bg = await until(() => f.contentWindow?.__bg?.onMessage && f.contentWindow.__bg, 3000, 'background');
    return { bg, c: f.contentWindow.chrome, send: (m, sender) => new Promise((r) => bg.onMessage(m, sender, r) || r()) };
  }
  // 設定画面 (options.html) を偽の chrome で読み込む。log は許可を求めた順と保存した順
  //  failSet: 保存に失敗する、slow: 許可があるかの返事にかかる時間、o.change: 設定がよそで変わった
  async function optionsPage(stored, { grant, failSet, slow = 0 }) {
    const o = { log: [], saved: {}, grant };
    const src = await (await fetch('/ext/options.html')).text();
    const f = window.FX.el('iframe', {});
    document.body.append(f);
    o.doc = f.contentDocument;
    o.changeListeners = [];
    o.change = (changes, area = 'sync') => o.changeListeners.forEach((fn) => fn(changes, area));
    window.__optionsChrome = {
      i18n: { getMessage: (k, subs) => t(k, ...[subs || []].flat()) },
      storage: {
        sync: { get: (d, cb) => void Promise.resolve().then(() => cb({ ...d, ...stored })), set: async (v) => {
          o.log.push('set');
          await sleep(failSet ? 50 : 0);
          if (failSet) throw new Error('MAX_WRITE_OPERATIONS_PER_MINUTE');
          Object.assign(o.saved, v);
        } },
        onChanged: { addListener: (fn) => (o.changeListeners.push(fn)) },
      },
      permissions: { contains: async () => (await sleep(slow), o.grant), request: async () => (o.log.push('request'), o.grant), remove: async () => void o.log.push('remove') },
    };
    o.doc.open();
    o.doc.write(src.replace('<head>', '<head><base href="/ext/"><script>window.chrome = parent.__optionsChrome;</script>'));
    o.doc.close();
    await until(() => o.doc.readyState === 'complete' && o.doc.getElementById('fontSize')?.value, 3000, 'options page');
    return o;
  }

  // 下書きの Emacs 風の編集: 中身を text にして、| の位置にカーソルを置く
  const SEP = '--text follows this line--';
  const HEAD = `To: a@example.com\nSubject: hi\n${SEP}\n`;
  async function editDraft(text) {
    const area = await winDraft();
    const pos = text.indexOf('|');
    area.value = text.replace('|', '');
    area.dispatchEvent(new Event('input'));
    area.focus();
    area.setSelectionRange(pos, pos);
    return area;
  }
  const keyCode = (k) => (/^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : undefined);
  const C = (k, area, o = {}) => key(k, { ctrlKey: true, code: keyCode(k), ...o }, area);
  const M = (k, area, o = {}) => key(k, { altKey: true, code: keyCode(k), ...o }, area);
  const at = (area) => JSON.stringify([area.selectionStart, area.selectionEnd]);
  const b0 = (area) => area.value.indexOf(SEP) + SEP.length + 1; // 本文の先頭
  // 選んでいる範囲を text にする (ふつうの入力と同じく input が起きる)
  const replaceAll = (area, text) => W().document.execCommand(text ? 'insertText' : 'delete', false, text);

  // ラベル: Gmail もどきのラベルの名前 (仕事、仕事/報告、旅行)
  const LB = () => (window.FX.lang === 'ja' ? { work: '仕事', reports: '仕事/報告', travel: '旅行', tr: '旅', family: '家族' } : { work: 'Work', reports: 'Work/Reports', travel: 'Travel', tr: 'Tr', family: 'Family' });
  // o で refile 先を答える (空なら既定の行き先)
  async function refile(v, k = 'o') {
    keys(k);
    await snoozeAnswer(v);
  }
  const checks = () => $$('[role=main] [role=checkbox][aria-checked=true]').length;
  const rowGone = (id) => !$(`[role=main] tr.zA[data-id="${id}"]`);
  const moveMenu = () => $('.mock-move');
  // 知らないラベルへの o / O で「なければ作りますか」に n と答える (今までどおりの印)
  async function refileNo(v, k = 'o') {
    await refile(v, k);
    const input = await until(() => $('.exm-echo input'), 1000, 'ask create');
    key('n', {}, input);
  }
  // F のプロンプトを待つ (ラベルを読み終えると出る)
  async function labelsPrompt() {
    keys('F');
    return until(() => $('.exm-echo input') && $('.exm-echo .exm-prompt')?.textContent === t('promptLabels') && $('.exm-echo input'), 4000, 'labels prompt');
  }
  async function editLabels(v) {
    const input = await labelsPrompt();
    input.value = v;
    key('Enter', {}, input);
  }
  const changedEcho = () => echo().startsWith(t('labelsChanged', '').split('(')[0]);
  const labelsOf = (id) => [...window.FX.labels.get(id)].sort().join(',');
  const anyMenu = () => !!$('.mock-more, .mock-label');
  const hdr = (k) => $$('.exm-message-buf .exm-hdr').map((e) => e.textContent).find((s) => s.startsWith(`${k}: `));
  const curAt = () => lines().findIndex((e) => e.classList.contains('exm-cur'));
  const cursorTo = (i) => {
    for (let n = curAt(); n !== i; n += n < i ? 1 : -1) keys(n < i ? 'j' : 'k');
  };
  // カーソルが i 行目 (0 から) にあり、その行のメールを Gmail でもメッセージ欄でも開いているか
  const shownAt = (i) =>
    until(
      () => {
        const subject = hdr('Subject')?.slice(9).trim();
        return curAt() === i && lines()[i].classList.contains('exm-shown') && !!subject && $('.thread h2')?.textContent === subject && lines()[i].textContent.includes(subject);
      },
      3000,
      () => `line ${i} shown (cursor ${curAt()}, pane ${hdr('Subject')})`,
    );
  // o の行き先を聞く文。names はその一覧で使える行き先、label はラベルへも移せるか
  const refilePrompt = (def, names = ['%all', '%trash'], label = true) => t('promptRefile', [...names, ...(label ? [t('aLabel')] : [])].join(t('listSep')), def);
  const openList = async (hash) => {
    location.hash = hash;
    const name = hash.startsWith('#search/') ? `?${decodeURIComponent(hash.slice(8))}` : `%${hash.slice(1)}`;
    await until(() => $('.exm-summary .exm-mode').textContent.includes(name) && lines().length, 2000, name);
  };
  // 一覧の行に出ているラベル (受信トレイも) と、スヌーズ中の目印
  const chips = (id) => $$(`[role=main] tr.zA[data-id="${id}"] .at`).map((e) => e.title).join();
  const zmark = (id) => !!$(`[role=main] tr.zA[data-id="${id}"] .by1`);
  const inboxName = () => (window.FX.lang === 'ja' ? '受信トレイ' : 'Inbox');
  const openTrash = async () => {
    location.hash = '#trash';
    await until(() => $('.exm-summary .exm-mode').textContent.includes('%trash'), 2000, 'trash');
  };
  const openSnoozed = async () => {
    location.hash = '#snoozed';
    await until(() => $('.exm-summary .exm-mode').textContent.includes('%snoozed') && lines().length, 2000, 'snoozed');
  };
  const labelView = async (name) => {
    location.hash = `#label/${encodeURIComponent(name)}`;
    await until(() => $('.exm-summary .exm-mode').textContent.includes(`%${name}`), 2000, 'label view');
  };

  const cases = [
    // ---------- 指摘 1: C-g のあとに state.cancel が残り、送信が失敗と表示される ----------
    {
      name: 'cancel: C-g during x does not break a later send',
      query: 'slow=400',
      async run() {
        const area = await newDraft(); // 下書きを開いたまま、サマリで x を C-g で止める
        keys('d d x');
        await sleep(50);
        key('g', { ctrlKey: true });
        await sleep(1500);
        area.focus();
        key('c', { ctrlKey: true }, area);
        key('c', { ctrlKey: true }, area);
        await until(() => $('.exm-echo input'), 2000, 'send prompt');
        answer('y');
        await until(() => echo().includes(t('sending') + t('done')) || echo().includes(t('sendFailed')), 5000, 'send result');
        eq(echo(), t('sending') + t('done'), 'send result');
      },
    },
    {
      name: 'cancel: C-g while a compose is opening stops waiting for it',
      async run() {
        keys('w');
        await sleep(30);
        key('g', { ctrlKey: true }); // 署名などを待っている途中で C-g
        await sleep(1500);
        ok(!ta(), 'no draft buffer');
        ok(!html.classList.contains('exm-drafting'), 'not drafting');
      },
    },

    // ---------- 指摘 2: 下書きの中から Gmail の画面に戻れない ----------
    {
      name: 'draft: C-c ` hides the overlay from the draft buffer',
      async run() {
        const area = await newDraft();
        area.focus();
        key('c', { ctrlKey: true }, area);
        key('`', {}, area);
        await until(() => !html.classList.contains('exm-on'), 3000, 'overlay hidden');
      },
    },
    {
      name: 'draft: error messages name a key that works in the draft',
      async run() {
        for (const lang of ['ja', 'en']) {
          for (const k of ['pushMismatch', 'sendFailed']) {
            const m = window.FX.locales[lang][k].message;
            ok(m.includes('C-c `'), `${lang}.${k} should mention C-c \``);
          }
        }
      },
    },

    {
      name: 'draft: after a copy failure, C-c ` still goes back to Gmail',
      async run() {
        const area = await newDraft();
        // 件名の欄が書き換わらない (書き写しに失敗する) ようにする
        Object.defineProperty($('input[name="subjectbox"]'), 'value', { get: () => 'stuck', set() {} });
        area.value = area.value.replace(/^Subject: .*$/m, 'Subject: hello');
        area.dispatchEvent(new Event('input'));
        area.focus();
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => echo().includes(t('pushMismatch')), 3000, 'mismatch');
        key('c', { ctrlKey: true }, area);
        key('`', {}, area);
        await until(() => !html.classList.contains('exm-on'), 3000, 'overlay hidden');
      },
    },
    {
      name: 'toggle: a second ` leaves after a copy failure',
      async run() {
        const area = await newDraft();
        Object.defineProperty($('input[name="subjectbox"]'), 'value', { get: () => 'stuck', set() {} });
        area.value = area.value.replace(/^Subject: .*$/m, 'Subject: hello');
        area.dispatchEvent(new Event('input'));
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => echo().includes(t('pushMismatch')), 3000, 'mismatch');
        ok(html.classList.contains('exm-on'), 'first press stays');
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => !html.classList.contains('exm-on'), 3000, 'second press leaves');
      },
    },

    // ---------- 指摘 3: 取り消しの案内が古いキー (u) のまま ----------
    {
      name: 'locale: undo hint names C-/',
      async run() {
        for (const lang of ['ja', 'en']) ok(window.FX.locales[lang].undoHint.message.includes('C-/'), `${lang}.undoHint`);
      },
    },

    // ---------- 指摘 4: 下書きの間にサマリをクリックすると状態が崩れる ----------
    {
      name: 'draft: clicking the summary keeps the draft buffer',
      async run() {
        await newDraft();
        lines()[2].click();
        await sleep(100);
        ok(ta()?.isConnected, 'draft textarea should stay');
        ok(html.classList.contains('exm-drafting'), 'still drafting');
        ok(!$('.exm-message .exm-mode').textContent.includes('(Message)'), 'mode line should stay Draft');
      },
    },
    {
      name: 'draft: clicking a folder keeps the draft buffer',
      async run() {
        await newDraft();
        $$('.exm-folder-buf [data-i]')[3].click();
        await sleep(100);
        ok(ta()?.isConnected, 'draft textarea should stay');
        eq(location.hash, '', 'hash');
      },
    },

    // ---------- 指摘 5: フォルダ欄でもサマリ用のキーが効いてしまう ----------
    {
      name: 'focus: summary keys do nothing in the folder pane',
      async run() {
        keys('d'); // サマリで印を 1 つ
        keys('Tab'); // フォルダ欄へ
        await sleep(50);
        const before = $$('[role="dialog"]').length;
        keys('a A f x ! $ U');
        await sleep(300);
        eq($$('[role="dialog"]').length, before, 'no compose opened');
        eq(window.FX.acted.length, 0, 'no row action');
        ok(!$('.exm-echo input'), 'no prompt opened');
        keys('m');
        keys('u');
        await sleep(50);
        ok($('.exm-tmark')?.textContent === 'd', 'mark should remain after m u in the folder pane');
      },
    },
    {
      name: 'focus: N moves the cursor in the folder pane, not in the summary',
      async run() {
        keys('Tab');
        const cur = () => $('.exm-folder-buf .exm-cur')?.dataset.i;
        const a = cur();
        keys('N');
        ok(cur() !== a, 'N should move the folder cursor');
        ok(lines()[0].classList.contains('exm-cur'), 'the summary stays');
      },
    },

    // ---------- 指摘 6: CapsLock がオンだと C-v / C-g / C-u が効かない ----------
    {
      name: 'keys: Ctrl keys work with CapsLock on',
      async run() {
        keys('SPC');
        await sleep(300);
        key('U', { ctrlKey: true });
        eq(echo(), 'C-u-', 'C-U');
        key('G', { ctrlKey: true });
        eq(echo(), t('quit'), 'C-G');
      },
    },

    // ---------- 指摘 7: 宛先の全消しと、同じ宛先の重なり ----------
    {
      name: 'draft: clearing all Cc in a reply removes the chip',
      query: 'cc=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('a');
        await until(() => ta(), 4000, 'reply draft');
        const v = ta().value;
        ok(/^Cc: .*cc@example.com/m.test(v), 'Cc should be read');
        ta().value = v.replace(/^Cc: .*$/m, 'Cc: ');
        ta().dispatchEvent(new Event('input'));
        ta().focus();
        key('x', { ctrlKey: true }, ta());
        key('s', { ctrlKey: true }, ta());
        await until(() => echo().includes(t('draftSaved')) || echo().includes(t('pushMismatch')), 5000, 'save');
        eq(echo(), t('draftSaved'), 'save result');
      },
    },
    {
      name: 'draft: the same address twice does not block saving',
      async run() {
        await newDraft('alice@example.com, Alice <alice@example.com>');
        ta().focus();
        key('x', { ctrlKey: true }, ta());
        key('s', { ctrlKey: true }, ta());
        await until(() => echo().includes(t('draftSaved')) || echo().includes(t('pushMismatch')), 5000, 'save');
        eq(echo(), t('draftSaved'), 'save result');
      },
    },

    // ---------- 指摘 8: picture の中の img が二重に反転する ----------
    {
      name: 'css: img inside picture is not inverted twice',
      query: 'theme=dark&htmlDark=1&evil=1',
      async run() {
        for (let i = 0; i < 14; i++) keys('j');
        keys('SPC');
        const img = await until(() => $('.exm-html img[src*="c.png"]'), 3000, 'picture img');
        eq(getComputedStyle(img).filter, 'none', 'img filter');
        ok(getComputedStyle(img.closest('picture')).filter !== 'none', 'picture should be re-inverted');
      },
    },

    // ---------- 指摘 9: 非同期の途中で打てる・二重に動く ----------
    {
      name: 'draft: C-c C-z keeps the buffer read-only until it closes',
      async run() {
        const area = await newDraft();
        area.focus();
        key('c', { ctrlKey: true }, area);
        key('z', { ctrlKey: true }, area);
        let wasLocked = false;
        let reopened = false;
        while (area.isConnected) {
          if (area.readOnly) wasLocked = true;
          else if (wasLocked) reopened = true;
          await sleep(10);
        }
        ok(wasLocked, 'should lock while saving');
        ok(!reopened, 'should not unlock before closing');
      },
    },
    {
      name: 'toggle: hiding twice while a draft is pushed does not warn',
      async run() {
        const area = await newDraft();
        area.value += 'more text';
        area.dispatchEvent(new Event('input'));
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        let warned = false;
        for (let i = 0; i < 150; i++) {
          if (echo().includes(t('draftBusy'))) warned = true;
          await sleep(10);
        }
        ok(!warned, 'no busy warning');
        ok(!html.classList.contains('exm-on'), 'overlay hidden once');
      },
    },

    // ---------- 指摘 10: 状態の取りこぼし ----------
    {
      name: 'page: moving to another page clears the shown mark',
      async run() {
        keys('SPC');
        await until(() => $('.exm-summary-buf .exm-shown'), 2000, 'shown row');
        keys(']');
        await sleep(300);
        ok(!$('.exm-summary-buf .exm-shown'), 'no row should be marked as shown on the new page');
      },
    },
    {
      name: 'draft: separator protection keeps the latest good text',
      async run() {
        const area = await newDraft();
        const good = area.value + 'typed without beforeinput';
        area.value = good;
        area.dispatchEvent(new Event('input'));
        area.value = area.value.replace('--text follows this line--', '');
        area.dispatchEvent(new Event('input'));
        eq(area.value, good, 'restored text');
      },
    },
    {
      name: 'html: srcset and svg href with javascript: are removed',
      query: 'evil=1',
      async run() {
        for (let i = 0; i < 14; i++) keys('j');
        keys('SPC');
        const box = await until(() => $('.exm-html'), 3000, 'html view');
        ok(box.textContent.includes('EVIL-MAIL'), 'evil mail shown');
        ok(!box.innerHTML.includes('javascript:'), `no javascript: left: ${box.innerHTML.match(/.{40}javascript:.{20}/)?.[0]}`);
      },
    },

    // ---------- UX ----------
    {
      name: 'help: Space scrolls the help before closing it',
      query: 'fontSize=24',
      async run() {
        keys('?');
        await sleep(100);
        const buf = $('.exm-message-buf');
        ok(buf.scrollHeight > buf.clientHeight, 'help should be taller than the pane');
        keys('SPC');
        await sleep(100);
        ok($('.exm-message .exm-mode').textContent.includes('Help'), 'still help');
        ok(buf.scrollTop > 0, 'scrolled');
      },
    },
    ...['', 'lang=en'].map((query) => ({
      name: `summary: the day of the week is in English, like Date: in the mail${query ? ' (en)' : ''}`,
      query,
      async run() {
        const dates = $$('.exm-summary-buf .exm-date').map((e) => e.textContent);
        ok(dates.length > 1, 'rows');
        for (const d of dates) ok(/^\d\d\/\d\d\((Sun|Mon|Tue|Wed|Thu|Fri|Sat)\)\d\d:\d\d$/.test(d), d);
        const day = dates[0].slice(6, 9);
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'the mail');
        const head = $$('.exm-message-buf .exm-hdr').map((e) => e.textContent).filter((s) => s.startsWith('Date:'));
        ok(head.some((s) => s.includes(` ${day}, `)), `${day}: ${head}`);
      },
    })),
    ...['多数', '1,284'].map((total) => ({
      name: `summary: the numbers go on from the page before (of ${total})`,
      async run() {
        const nums = () => $$('.exm-summary-buf .exm-num').map((e) => e.textContent);
        const mode = () => $('.exm-summary .exm-mode').textContent;
        const n = nums().length;
        const from = (first) => Array.from({ length: n }, (_, i) => String(first + i).padStart(5)).join();
        eq(nums().join(), from(1), 'the first page');
        ok(mode().includes('  L1  '), mode());
        location.hash = '#inbox/p2';
        await until(() => mode().includes('p2') && nums().length === n, 3000, 'page 2');
        // 件数の表示だけが後から変わっても、番号を描き直す
        window.FX.setPager('51', '–', String(50 + n), ' / ', total);
        await until(() => nums().join() === from(51), 2000, () => nums().join());
        ok(mode().includes('  L51  p2'), mode());
        keys('n');
        ok(mode().includes('  L52  p2'), mode());
        // 読めないときは 1 から
        window.FX.setPager('多数');
        await until(() => nums().join() === from(1), 2000, () => nums().join());
        window.FX.setPager('1,001', '–', String(1000 + n), ' / ', total);
        await until(() => nums().join() === from(1001), 2000, () => nums().join());
        location.hash = '#all';
        await until(() => mode().includes('%all') && nums().length === n, 3000, 'another list');
        window.FX.setPager('1', '–', String(n), ' / ', total);
        await until(() => nums().join() === from(1), 2000, () => nums().join());
      },
    })),
    ...[1, 51].map((first) => ({
      name: `summary: without the split view, the numbers stay while a mail is open (from ${first})`,
      query: 'nosplit=1',
      async run() {
        const nums = () => $$('.exm-summary-buf .exm-num').map((e) => e.textContent.trim());
        const mode = () => $('.exm-summary .exm-mode').textContent;
        const n = nums().length;
        if (first > 1) {
          location.hash = '#inbox/p2';
          await until(() => mode().includes('p2') && nums().length === n, 3000, 'page 2');
          window.FX.setPager(String(first), '–', String(first + n - 1), ' / ', '1,284');
          await until(() => nums()[0] === String(first), 2000, () => nums().join());
        }
        const before = nums().join();
        const unread = () => $('.exm-summary-buf .exm-cur').classList.contains('exm-unread');
        // 未読のメールを開くと、既読になって一覧を描き直す
        let row = 0;
        for (; !unread() && row < n; row++) keys('n');
        ok(unread(), 'an unread mail');
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr') && !unread(), 3000, 'open');
        await sleep(300);
        eq($('.Dj').textContent, '3 / 1,284', 'the pager of the mail');
        eq(nums().join(), before, 'is not used');
        ok(mode().includes(`  L${first + row}`), mode());
      },
    })),
    {
      name: 'summary: a row without a date keeps the columns aligned (ja)',
      query: 'nodate=1',
      async run() {
        const d = $$('.exm-summary-buf .exm-date').map((e) => width(e.textContent));
        eq(d[1], d[0], 'date width');
      },
    },
    {
      name: 'summary: a row without a date keeps the columns aligned (en)',
      query: 'nodate=1&lang=en',
      async run() {
        const d = $$('.exm-summary-buf .exm-date').map((e) => width(e.textContent));
        eq(d[1], d[0], 'date width');
      },
    },
    {
      name: 'aria: message pane is not a listbox and the cursor line is selected',
      async run() {
        ok($('.exm-message-buf').getAttribute('role') !== 'listbox', 'message role');
        eq($('.exm-summary-buf .exm-cur')?.getAttribute('aria-selected'), 'true', 'summary aria-selected');
        eq($('.exm-folder-buf .exm-cur')?.getAttribute('aria-selected'), 'true', 'folder aria-selected');
      },
    },
    {
      name: 'page: ] on the last page stays',
      query: 'total=14',
      async run() {
        keys(']');
        await sleep(200);
        eq(location.hash, '', 'hash');
        eq(echo(), t('lastPage'), 'echo');
      },
    },
    // ---------- 件数 (新着/未読/全数) ----------
    ...(() => {
      const mode = () => $('.exm-summary .exm-mode').textContent.match(/\((\S+\/\S+\/\S+)\)/)?.[1];
      const line = (name) => $$('.exm-folder-buf [data-i]').find((e) => e.querySelector('.exm-fname').textContent === name)?.querySelector('.exm-count').textContent;
      const isUnread = (name) => $$('.exm-folder-buf [data-i]').find((e) => e.querySelector('.exm-fname').textContent === name).classList.contains('exm-unread');
      const groups = () => $$('.exm-folder-buf .exm-group').map((e) => e.textContent.match(/:(\S+)$/)[1]);
      const go = async (hash, name) => {
        location.hash = hash;
        await until(() => $('.exm-summary .exm-mode').textContent.includes(name), 3000, name);
        await sleep(300);
      };
      const rowsUnread = () => $$('[role=main] tr.zE').length;
      return [
        {
          name: 'count: an empty folder has 0 in all, not the number of the folder before',
          query: `empty=${encodeURIComponent('#trash')}`,
          async run() {
            eq(mode(), '0/4/1284', 'inbox');
            eq(line('%trash'), ':0/0/*', 'not open yet');
            await go('#trash', '%trash');
            eq(mode(), '0/0/0', 'mode line');
            eq(line('%trash'), ':0/0/0', 'folder line');
            eq(line('%inbox'), ':0/4/1284', 'the folder before keeps the number last seen');
            await go('#inbox', '%inbox');
            eq(mode(), '0/4/1284', 'back');
            eq(line('%inbox'), ':0/4/1284', 'back, folder line');
          },
        },
        // フォルダを移っても、Gmail が一覧を入れ替えるまで前のフォルダの一覧が残る。それを新しいフォルダのものとして出さない
        ...['g', 'hash'].map((how) => ({
          name: `count: the list and the number of the folder before are not shown as the new folder's (${how})`,
          query: `swapdelay=600&hash=${encodeURIComponent('#all')}&empty=${encodeURIComponent('#inbox')}`,
          async run() {
            await until(() => mode()?.endsWith('/1284') && lines().length, 3000, () => mode());
            const seen = new Set();
            const look = () => {
              if ($('.exm-summary .exm-mode').textContent.includes('%inbox')) seen.add(`${line('%inbox').split('/').pop()} ${mode().split('/').pop()} ${lines().length} ${$('.exm-summary-buf').textContent}`);
            };
            const mo = new MutationObserver(look);
            mo.observe($('.exm'), { childList: true, subtree: true, characterData: true });
            if (how === 'hash') location.hash = '#inbox';
            else {
              keys('g');
              const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
              input.value = '%inbox';
              key('Enter', {}, input);
              look();
              eq(lines().length, 0, 'no line to work on');
              keys('d');
              await sleep(200);
              ok(echo().startsWith(t('opening', '%inbox')) || !echo().includes(t('done')), 'not done yet');
            }
            await until(() => mode() === '0/4/0' || mode() === '0/0/0', 3000, () => mode());
            mo.disconnect();
            for (const s of seen) ok(s.startsWith('* * 0 ' + t('waiting')) || s.startsWith('0 0 0 ' + t('noMessages')), s);
            ok([...seen].some((s) => s.startsWith('*')), 'waited');
          },
        })),
        {
          name: 'count: a folder keeps the number last seen until it is opened again',
          query: 'swapdelay=400',
          async run() {
            const { setPager } = window.FX;
            eq(line('%all'), ':0/0/*', 'never opened');
            await go('#all', '%all');
            await until(() => mode().endsWith('/1284'), 3000, () => mode());
            await go('#inbox', '%inbox');
            await until(() => lines().length, 3000, 'inbox');
            eq(line('%all'), ':0/0/1284', 'left');
            setPager('1', '–', '14', ' / ', '77');
            await until(() => line('%inbox').endsWith('/77'), 2000, () => line('%inbox'));
            eq(line('%all'), ':0/0/1284', 'only the open folder changes');
            location.hash = '#all';
            await until(() => !lines().length, 2000, 'waiting');
            eq(line('%all').split('/').pop(), '1284', 'the last number while it loads');
            eq(mode().split('/').pop(), '1284', 'mode line while it loads');
            await until(() => line('%all').endsWith('/77'), 3000, () => line('%all'));
            eq(line('%inbox').split('/').pop(), '77', 'inbox');
          },
        },
        {
          name: 'count: the number seen with a mail in the URL is kept too',
          async run() {
            location.hash = '#inbox/t01';
            await sleep(200);
            window.FX.setPager('1', '–', '14', ' / ', '77');
            await until(() => line('%inbox').endsWith('/77'), 2000, () => line('%inbox'));
            await go('#all', '%all');
            eq(line('%inbox').split('/').pop(), '77', 'left');
          },
        },
        {
          name: 'count: a number that is no longer known is forgotten',
          async run() {
            await go('#all', '%all');
            window.FX.setPager('1', '–', '14', ' / ', '多数');
            await until(() => line('%all').endsWith('/*'), 2000, () => line('%all'));
            await go('#inbox', '%inbox');
            ok(line('%all').endsWith('/*'), line('%all'));
          },
        },
        {
          name: 'count: going to a mail of another folder does not show the lines of the folder before',
          query: `swapdelay=600&hash=${encodeURIComponent('#all')}`,
          async run() {
            await until(() => lines().length, 3000, 'list');
            const n = lines().length;
            location.hash = '#inbox/t01';
            await until(() => $('.exm-summary .exm-mode').textContent.includes('%inbox'), 2000, 'inbox');
            for (let i = 0; i < 6; i++) {
              eq(lines().length, 0, 'lines');
              await sleep(50);
            }
            await until(() => lines().length === n, 2000, 'list');
          },
        },
        ...['#all', '#inbox/p2'].map((to) => ({
          name: `count: without the split view, the list before goes at once when leaving an open mail (${to})`,
          query: 'nosplit=1&closedelay=700&swapdelay=700',
          async run() {
            const n = lines().length;
            keys('SPC');
            await until(() => location.hash.includes('/t01') && $('.exm-message-buf .exm-hdr'), 3000, 'open');
            await sleep(200);
            location.hash = to;
            const title = to === '#all' ? '%all' : 'p2';
            await until(() => $('.exm-summary .exm-mode').textContent.includes(title) && !lines().length, 400, 'waiting');
            await sleep(250);
            eq($('.exm-summary-buf').textContent, t('waiting'), 'text');
            await until(() => lines().length === n, 3000, 'list');
          },
        })),
        {
          name: 'count: a search shows that it is loading, not that there is no mail',
          query: 'filldelay=700',
          async run() {
            location.hash = '#search/foo';
            await until(() => $('.exm-summary .exm-mode').textContent.includes('?foo'), 2000, 'search');
            for (let i = 0; i < 8; i++) {
              eq($('.exm-summary-buf').textContent, t('waiting'), 'text');
              await sleep(50);
            }
            await until(() => lines().length === 14, 2000, 'lines');
          },
        },
        {
          name: 'count: a search that finds nothing says so at once',
          query: `empty=${encodeURIComponent('#search')}`,
          async run() {
            location.hash = '#search/zzz';
            await until(() => $('.exm-summary-buf').textContent === t('noMessages'), 1000, 'no mail');
            eq(mode(), '0/0/0', 'number');
          },
        },
        {
          name: 'count: a number Gmail shows itself wins over the one last seen, and is not kept when it goes',
          async run() {
            const { setCount } = window.FX;
            await go('#snoozed', '%snoozed');
            await go('#inbox', '%inbox');
            eq(line('%snoozed'), ':0/0/1284', 'last seen');
            setCount('#snoozed', 6);
            await until(() => line('%snoozed') === ':0/0/6', 2000, () => line('%snoozed'));
            setCount('#snoozed', 0);
            await until(() => line('%snoozed') === ':0/0/*', 2000, () => line('%snoozed'));
          },
        },
        {
          name: 'count: from an empty folder, the next one is not shown as empty while it loads',
          query: `swapdelay=600&filldelay=400&hash=${encodeURIComponent('#trash')}&empty=${encodeURIComponent('#trash')}`,
          async run() {
            await until(() => mode() === '0/0/0', 3000, () => mode());
            location.hash = '#all';
            await until(() => $('.exm-summary .exm-mode').textContent.includes('%all'), 2000, 'all');
            while (!lines().length) {
              eq(mode(), '0/0/*', 'number');
              eq($('.exm-summary-buf').textContent, t('waiting'), 'text');
              await sleep(50);
            }
            await until(() => mode().endsWith('/1284'), 2000, () => mode());
          },
        },
        {
          name: 'count: going back before the list changes shows the first folder at once',
          query: 'swapdelay=800',
          async run() {
            const n = lines().length;
            location.hash = '#sent';
            await until(() => !lines().length, 2000, 'waiting');
            location.hash = '#inbox';
            await until(() => lines().length === n && mode() === '0/4/1284', 500, () => mode());
          },
        },
        {
          name: 'count: the next page is not shown with the lines of the page before',
          query: 'swapdelay=600',
          async run() {
            const n = lines().length;
            keys(']');
            await until(() => !lines().length, 400, 'waiting');
            await until(() => lines().length === n, 2000, 'page 2');
          },
        },
        {
          name: 'count: a list Gmail does not replace is shown in the end',
          query: 'swapdelay=60000',
          async run() {
            const n = lines().length;
            location.hash = '#sent';
            await until(() => !lines().length, 2000, 'waiting');
            await until(() => lines().length === n, 10000, 'shown');
          },
        },
        {
          name: 'count: a folder that is empty from the start, and a page past the end',
          query: `empty=${encodeURIComponent('#trash')}&hash=${encodeURIComponent('#trash')}`,
          async run() {
            await sleep(300);
            eq(mode(), '0/0/0', 'empty');
            keys(']');
            eq(echo(), t('lastPage'), 'there is no next page');
            eq(location.hash, '#trash', 'stays');
            await go('#trash/p2', '%trash');
            eq(mode(), '0/0/*', 'the number is not known on another page');
          },
        },
        {
          name: 'count: a list that becomes empty shows 0',
          async run() {
            for (const tr of $$('[role=main] tr.zA')) tr.remove();
            $('.Dj').style.display = 'none';
            await until(() => mode()?.endsWith('/0'), 2000, () => mode());
            eq(line('%inbox').split('/').pop(), '0', 'folder line');
          },
        },
        {
          name: 'count: drafts, scheduled and snoozed numbers are all, not unread',
          async run() {
            const { setCount } = window.FX;
            eq(line('%drafts'), ':0/0/1', 'drafts');
            ok(!isUnread('%drafts'), 'not shown as unread');
            eq(groups()[0], '0/4/0', 'not in the sum');
            setCount('#snoozed', 6);
            setCount('#drafts', 0);
            setCount('#spam', 2);
            await until(() => line('%snoozed') === ':0/0/6', 2000, () => line('%snoozed'));
            eq(line('%drafts'), ':0/0/*', 'no number');
            eq(line('%spam'), ':0/2/*', 'spam counts unread mail');
            eq(groups()[0], '0/6/0', 'sum');
            await go('#snoozed', '%snoozed');
            eq(line('%snoozed').split('/').pop(), '1284', "the open folder uses the list's number");
          },
        },
        {
          name: 'count: a folder without a number in Gmail counts the unread lines',
          async run() {
            const n = rowsUnread();
            ok(n > 0, 'unread lines');
            await go('#all', '%all');
            eq(mode(), `0/${n}/1284`, 'mode line');
            eq(line('%all'), `:0/${n}/1284`, 'folder line');
            keys('R');
            await until(() => rowsUnread() === n - 1, 3000, 'read');
            await until(() => mode() === `0/${n - 1}/1284`, 2000, () => mode());
            eq(line('%all'), `:0/${n - 1}/1284`, 'folder line follows');
            await go('#search/foo', '?foo');
            eq(mode(), `0/${n - 1}/1284`, 'search');
          },
        },
        {
          name: 'count: the mode line follows a number that changes without the lines',
          async run() {
            window.FX.setCount('#inbox', '1,234');
            await until(() => line('%inbox') === ':0/1234/1284', 2000, () => line('%inbox'));
            eq(mode(), '0/1234/1284', 'mode line');
            window.FX.setPager('1', '–', '14', ' / ', '1,300');
            await until(() => line('%inbox') === ':0/1234/1300', 2000, () => line('%inbox'));
            eq(mode(), '0/1234/1300', 'mode line, all');
            window.FX.setPager('1', '–', '14', ' / ', '多数');
            await until(() => line('%inbox') === ':0/1234/*', 2000, () => line('%inbox'));
            eq(mode(), '0/1234/*', 'mode line, unknown');
          },
        },
        {
          name: 'count: a changed number keeps the completions of a draft on the screen',
          async run() {
            keys('w');
            const area = await until(() => $('.exm-draft'), 4000, 'draft');
            setLine(area, 0, 'To: 佐');
            const end = area.value.indexOf('\n');
            area.setSelectionRange(end, end);
            key('Tab', {}, area);
            const items = () => $$('.exm-summary-buf [data-ci]').length;
            await until(() => items() > 1, 4000, () => `candidates (${echo()})`);
            const title = $('.exm-summary .exm-mode').textContent;
            window.FX.setCount('#inbox', 9);
            await until(() => line('%inbox') === ':0/9/1284', 2000, () => line('%inbox'));
            ok(items() > 1, 'the candidates stay');
            eq($('.exm-summary .exm-mode').textContent, title, 'and their mode line');
          },
        },
        ...['', '&detach=1'].map((q) => ({
          name: `count: a mail open without the split view keeps the numbers, and ] still knows the last page (${q})`,
          query: `nosplit=1&total=14${q}`,
          async run() {
            eq(mode(), '0/4/14', 'list');
            keys('SPC');
            await until(() => location.hash.includes('/t01') && $('.exm-message-buf .exm-hdr'), 3000, 'open');
            await sleep(400);
            eq(mode(), '0/4/14', 'mode line');
            eq(line('%inbox'), ':0/4/14', 'folder line');
            keys(']');
            eq(echo(), t('lastPage'), 'last page');
            ok(location.hash.includes('/t01'), 'the mail stays open');
          },
        })),
      ];
    })(),

    // ---------- s: 更新。メールを開いている間は Gmail の「更新」ボタンが隠れていて、何も出さずに終わっていた ----------
    ...(() => {
      const nu = () => $('.G-atb .nu');
      const nuShown = () => nu().getClientRects().length > 0;
      const openMail = async () => {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr') && !nuShown(), 3000, 'mail open, button hidden');
      };
      const link = (hash) => {
        const n = { clicks: 0 };
        $(`.aeN .TO a[href="${hash}"]`).addEventListener('click', () => n.clicks++);
        return n;
      };
      const syncDone = () => until(() => echo() === t('syncing') + t('done'), 4000, () => `done, got ${echo()}`);
      return [
        {
          name: 'sync: s presses the button in the list, twice in a row',
          async run() {
            keys('s');
            eq(echo(), t('syncing'), 'echo');
            keys('s');
            eq(window.FX.syncs, 2, 'presses');
            await syncDone();
          },
        },
        ...['nosplit=1', 'nosplit=1&detach=1', 'nosplit=1&listdelay=250'].map((query) => ({
          name: `sync: without the split view, s goes back to the list, refreshes and opens the mail again (${query})`,
          query,
          async run() {
            await openMail();
            const text = $('.exm-message-buf').textContent;
            const opened = window.FX.opened;
            keys('s');
            eq(echo(), t('syncing'), 'echo');
            await syncDone();
            eq(window.FX.syncs, 1, 'presses');
            eq(window.FX.deadSyncs, 0, 'the button of the hidden list does nothing');
            await until(() => location.hash.includes('/t01') && $('.thread h2'), 3000, 'back');
            await sleep(200);
            eq($('.exm-message-buf').textContent, text, 'the same mail');
            eq(lines().length, 14, 'lines');
            ok(window.FX.opened <= opened + 1, 'opened again at most once');
          },
        })),
        {
          name: 'sync: C-g while s goes back to the list quits and opens the mail again',
          query: 'nosplit=1&listdelay=600',
          async run() {
            await openMail();
            keys('s');
            await sleep(100);
            key('g', { ctrlKey: true });
            await until(() => echo() === t('quit'), 3000, () => echo());
            eq(window.FX.syncs, 0, 'not refreshed');
            await until(() => location.hash.includes('/t01'), 2000, 'back');
          },
        },
        {
          name: 'sync: the button left by the folder before is never pressed',
          async run() {
            await openMail();
            const old = $('.G-atb').cloneNode(true);
            old.style.display = 'none';
            let wrong = 0;
            old.querySelector('.nu').addEventListener('click', () => wrong++);
            nu().remove();
            document.body.prepend(old);
            const inbox = link('#inbox');
            keys('s');
            eq(wrong, 0, 'old button');
            eq(inbox.clicks, 1, 'the link instead');
          },
        },
        {
          name: 'sync: on the second page the link would go back to the first, so s says it cannot refresh',
          async run() {
            location.hash = '#inbox/p2';
            await until(() => $('.exm-summary .exm-mode').textContent.includes('p2') && lines().length, 3000, 'page 2');
            nu().remove();
            const inbox = link('#inbox');
            keys('s');
            eq(inbox.clicks, 0, 'link');
            eq(echo(), t('syncFailed'), 'echo');
          },
        },
        // メールの URL を直接開いた (メールを出したまま再読み込みした) ときは、一覧をまだ一度も読んでいない
        ...['#all', '#label/Work', '#search/foo'].map((folder) => ({
          name: `sync: with a mail opened from its URL, s refreshes its folder and goes back to the mail (${folder})`,
          query: `nosplit=1&hash=${encodeURIComponent(`${folder}/t01`)}`,
          async run() {
            await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'mail');
            const mode = () => $('.exm-summary .exm-mode').textContent;
            const name = folder === '#all' ? '%all' : folder === '#search/foo' ? '?foo' : '%Work';
            ok(mode().includes(name), `mode line: ${mode()}`);
            eq($('.exm-summary-buf').textContent, t('waiting'), 'the list is not read yet');
            const went = [];
            addEventListener('hashchange', () => went.push(location.hash));
            keys('s');
            await syncDone();
            await until(() => location.hash === `${folder}/t01` && $('.thread h2'), 3000, () => location.hash);
            eq(window.FX.syncs, 1, 'presses');
            eq(went[0], folder, 'the list it went to');
            ok(mode().includes(name), `mode line: ${mode()}`);
            eq(lines().length, 14, 'the lines are read');
          },
        })),
        {
          name: 'sync: with a mail opened from its URL, q goes to the list of its folder',
          query: `nosplit=1&hash=${encodeURIComponent('#all/t01')}`,
          async run() {
            await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'mail');
            keys('q');
            await until(() => lines().length === 14, 3000, () => location.hash);
            eq(location.hash, '#all', 'hash');
          },
        },
        {
          name: 'sync: s refreshes with a mail open, and the mail stays',
          async run() {
            await openMail();
            const hash = location.hash;
            const inbox = link('#inbox');
            keys('s');
            eq(echo(), t('syncing'), 'echo');
            eq(window.FX.syncs, 1, 'presses');
            await syncDone();
            eq(location.hash, hash, 'hash');
            eq(inbox.clicks, 0, 'the folder link is not needed');
            ok($('.exm-message-buf .exm-hdr'), 'the mail stays');
          },
        },
        {
          name: 'sync: mail that arrives by s with a mail open is listed',
          async run() {
            await openMail();
            const n = lines().length;
            window.FX.onSync = () => {
              const row = $('tr.zA');
              const copy = row.cloneNode(true);
              for (const x of [copy, ...copy.querySelectorAll('*')]) for (const a of [...x.attributes]) if (a.value.includes('t01')) x.setAttribute(a.name, a.value.replaceAll('t01', 'new1'));
              row.before(copy);
            };
            keys('s');
            await until(() => lines().length === n + 1, 3000, 'new line');
          },
        },
        {
          name: 'sync: a toolbar left hidden by another view is not the one pressed',
          async run() {
            await openMail();
            const old = $('.G-atb').cloneNode(true);
            old.style.display = 'none';
            let wrong = 0;
            old.querySelector('.nu').addEventListener('click', () => wrong++);
            $('.G-atb').before(old);
            keys('s');
            eq(wrong, 0, 'old button');
            eq(window.FX.syncs, 1, 'presses');
          },
        },
        {
          name: 'sync: without the button, s presses the link of the open folder',
          async run() {
            await openMail();
            nu().remove();
            const inbox = link('#inbox');
            keys('s');
            eq(inbox.clicks, 1, 'link');
            await syncDone();
            ok($('.exm-message-buf .exm-hdr'), 'the mail stays');
          },
        },
        {
          name: 'sync: without the split view the link would close the mail, so s says it cannot refresh',
          query: 'nosplit=1',
          async run() {
            await openMail();
            await until(() => location.hash.includes('/t01'), 2000, 'thread hash');
            nu().remove();
            const inbox = link('#inbox');
            keys('s');
            await until(() => echo() === t('syncFailed'), 3000, () => echo());
            eq(inbox.clicks, 0, 'link');
          },
        },
        {
          name: 'sync: with neither the button nor a link, s says it cannot refresh',
          async run() {
            nu().remove();
            location.hash = '#search/zzz';
            await until(() => $('.exm-summary .exm-mode').textContent.includes('zzz'), 2000, 'search');
            keys('s');
            eq(echo(), t('syncFailed'), 'echo');
          },
        },
      ];
    })(),

    {
      name: 'css: the cursor line of the inactive pane is dimmer',
      async run() {
        const bg = (s) => getComputedStyle($(s)).backgroundColor;
        ok(bg('.exm-folder-buf .exm-cur') !== bg('.exm-summary-buf .exm-cur'), 'inactive cursor should differ');
      },
    },

    // ---------- 保存の失敗 ----------
    {
      name: 'storage: a failed layout save is not an unhandled rejection',
      query: 'rejectSet=1',
      async run() {
        key('x', { ctrlKey: true });
        keys('}');
        await sleep(800);
        ok(window.FX.setCalls.length > 0, 'saved');
        eq(window.FX.unhandled.length, 0, `unhandled: ${window.FX.unhandled}`);
      },
    },

    // ---------- キーの一覧の別ウィンドウ (C-?) ----------
    ...['ja', 'en'].map((lang) => ({
      name: `helpwin: C-? opens every help row in a separate window (${lang})`,
      query: `pip=1&lang=${lang}`,
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        await sleep(50);
        const doc = f.contentDocument;
        const text = doc.body.textContent;
        for (const [k, keys] of window.EXM_HELP_ROWS) {
          ok(text.includes(t(k)), `missing ${k}`);
          if (keys) eq(chipsOf(doc, k), keys.join('|'), `keys of ${k}`);
        }
        eq(doc.documentElement.dataset.theme, 'dark', 'theme');
        eq(doc.documentElement.lang, lang, 'lang');
        ok(doc.adoptedStyleSheets.length === 1, 'style');
        eq(echo(), t('helpWindowOpened'), 'echo');
        // 別ウィンドウにフォーカスがあっても、キーは端末風の画面に届く
        const before = $('.exm-summary-buf .exm-cur').dataset.i;
        f.contentWindow.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
        ok($('.exm-summary-buf .exm-cur').dataset.i !== before, 'j from the window moves the cursor');
        // もう一度で閉じる
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        ok(!$('iframe.fake-pip'), 'closed');
        eq(echo(), t('helpWindowClosed'), 'echo closed');
      },
    })),
    {
      name: 'helpwin: the key layout that reports / for Ctrl+Shift+/ also works',
      query: 'pip=1',
      async run() {
        key('/', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        await until(() => $('iframe.fake-pip'), 2000, 'window');
      },
    },
    {
      name: 'helpwin: C-? works in the draft buffer',
      query: 'pip=1',
      async run() {
        const area = await newDraft();
        area.focus();
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' }, area);
        await until(() => $('iframe.fake-pip'), 2000, 'window');
        ok(ta()?.isConnected, 'draft stays');
      },
    },
    {
      name: 'helpwin: without Picture-in-Picture, asks the background for a window',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        await until(() => window.FX.messages.some((m) => m.type === 'exm-help-window'), 2000, 'message');
      },
    },
    {
      name: 'helpwin: theme changes reach the window',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        for (const fn of window.FX.changeListeners) fn({ theme: { newValue: 'light' } }, 'sync');
        eq(f.contentDocument.documentElement.dataset.theme, 'light', 'theme');
      },
    },
    {
      name: 'helpwin: the fallback page (help.html) lists every row',
      async run() {
        const f = window.FX.el('iframe', { src: '/helppage.html' });
        document.body.append(f);
        await until(() => f.contentDocument?.querySelector('table'), 3000, 'page');
        const doc = f.contentDocument;
        for (const [k] of window.EXM_HELP_ROWS) ok(doc.body.textContent.includes(t(k)), `missing ${k}`);
        eq(doc.documentElement.dataset.theme, 'light', 'theme');
        eq(doc.title, `${t('appName')} - ${t('helpTitle')}`, 'title');
      },
    },
    {
      name: 'helpwin: C-? closes the fallback page',
      async run() {
        const f = window.FX.el('iframe', { src: '/helppage.html' });
        document.body.append(f);
        await until(() => f.contentDocument?.querySelector('table'), 3000, 'page');
        const e = new f.contentWindow.KeyboardEvent('keydown', { key: '?', ctrlKey: true, shiftKey: true, code: 'Slash', bubbles: true, cancelable: true });
        f.contentWindow.dispatchEvent(e);
        ok(f.contentWindow.__closed, 'window.close called');
        ok(e.defaultPrevented, 'default prevented');
      },
    },
    {
      name: 'helpwin: the fallback page follows the OS theme when the theme is auto',
      async run() {
        const f = window.FX.el('iframe', { src: '/helppage.html?theme=auto' });
        document.body.append(f);
        await until(() => f.contentDocument?.querySelector('table'), 3000, 'page');
        eq(f.contentDocument.documentElement.dataset.theme, 'light', 'before');
        f.contentWindow.__setDark(true);
        eq(f.contentDocument.documentElement.dataset.theme, 'dark', 'after');
      },
    },
    {
      name: 'helpwin: the fallback window stays next to Gmail on a monitor left of the main one',
      async run() {
        const f = window.FX.el('iframe', { src: '/bgpage.html' });
        document.body.append(f);
        const bg = await until(() => f.contentWindow?.__bg?.onMessage && f.contentWindow.__bg, 3000, 'background');
        bg.base = { left: -1920, top: -200, width: 1920, height: 1080 };
        bg.onMessage({ type: 'exm-help-window' }, { tab: { windowId: 1 } });
        await until(() => bg.created.length, 2000, 'created');
        eq(bg.created[0].left, -1920 + 1920 - 480 - 24, 'left');
        eq(bg.created[0].top, -200 + 96, 'top');
        bg.onMessage({ type: 'exm-help-window' }, { tab: { windowId: 1 } }); // もう一度で閉じる
        await until(() => bg.closed.length, 2000, 'closed');
      },
    },
    {
      name: 'helpwin: keys typed in a text box inside the window are not commands',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        const input = f.contentDocument.createElement('input');
        f.contentDocument.body.append(input);
        const before = $('.exm-summary-buf .exm-cur').dataset.i;
        input.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
        eq($('.exm-summary-buf .exm-cur').dataset.i, before, 'cursor');
      },
    },
    {
      name: 'helpwin: a key in the window gives focus back to the Gmail tab',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        let focused = 0;
        const orig = window.focus;
        window.focus = () => focused++;
        try {
          f.contentWindow.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }));
        } finally {
          window.focus = orig;
        }
        ok(focused > 0, 'window.focus called');
        ok($('.exm-echo input'), 'minibuffer opened');
      },
    },
    {
      name: 'helpwin: while drafting, scroll keys in the window stay in the window',
      query: 'pip=1',
      async run() {
        await newDraft();
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' }, ta());
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        let focused = 0;
        const orig = window.focus;
        window.focus = () => focused++;
        try {
          for (const k of ['ArrowDown', 'PageDown', ' ']) {
            const e = new f.contentWindow.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
            f.contentWindow.dispatchEvent(e);
            ok(!e.defaultPrevented, `${k} not prevented`);
          }
        } finally {
          window.focus = orig;
        }
        eq(focused, 0, 'focus not taken');
      },
    },
    {
      name: 'helpwin: C-? in the window while drafting is not passed to the page',
      query: 'pip=1',
      async run() {
        await newDraft();
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' }, ta());
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        const e = new f.contentWindow.KeyboardEvent('keydown', { key: '?', ctrlKey: true, shiftKey: true, code: 'Slash', bubbles: true, cancelable: true });
        f.contentWindow.dispatchEvent(e);
        ok(e.defaultPrevented, 'default prevented');
        ok(!$('iframe.fake-pip'), 'closed');
      },
    },
    {
      name: 'helpwin: the window closes when an old script cleans up after a reload',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        await until(() => $('iframe.fake-pip'), 2000, 'window');
        window.FX.chrome.runtime.id = undefined; // 拡張機能を再読み込みした後の古いスクリプト
        keys('j');
        ok(!$('iframe.fake-pip'), 'closed');
        ok(!$('#exm'), 'overlay gone');
      },
    },
    {
      name: 'html: a srcset whose URL contains commas is kept',
      query: 'evil=1',
      async run() {
        for (let i = 0; i < 14; i++) keys('j');
        keys('SPC');
        const img = await until(() => $('.exm-html img[src*="d.png"]'), 3000, 'image');
        ok(img.getAttribute('srcset')?.includes('width=600,quality=80'), `srcset: ${img.getAttribute('srcset')}`);
      },
    },
    {
      name: 'draft: clicking a folder makes only the folder mode line active',
      async run() {
        await newDraft();
        $$('.exm-folder-buf [data-i]')[3].click();
        await sleep(50);
        ok($('.exm-folder .exm-mode').classList.contains('exm-active'), 'folder active');
        ok(!$('.exm-summary .exm-mode').classList.contains('exm-active'), 'summary inactive');
      },
    },
    {
      name: 'focus: clicking a summary row from the folder pane moves the active mode line',
      async run() {
        keys('Tab');
        ok($('.exm-folder .exm-mode').classList.contains('exm-active'), 'folder active first');
        lines()[2].click();
        await sleep(50);
        ok(!$('.exm-folder .exm-mode').classList.contains('exm-active'), 'folder inactive');
        ok($('.exm-summary .exm-mode').classList.contains('exm-active'), 'summary active');
      },
    },
    {
      name: 'focus: clicking a folder and quitting the mark question keeps one active mode line',
      async run() {
        keys('d');
        $$('.exm-folder-buf [data-i]')[3].click();
        const input = await until(() => $('.exm-echo input'), 2000, 'question');
        key('g', { ctrlKey: true, code: 'KeyG' }, input);
        await sleep(50);
        eq($$('.exm-mode.exm-active').length, 1, 'active mode lines');
        ok($('.exm-folder .exm-mode').classList.contains('exm-active'), 'folder active');
      },
    },
    {
      name: 'focus: mark keys in the folder pane say they work in the summary',
      async run() {
        keys('Tab');
        for (const k of ['d', 'e', 'o', '*', 'u']) {
          keys(k);
          eq(echo(), t('summaryOnly'), k);
          ok(!$('.exm-echo input'), `${k}: no prompt`);
        }
      },
    },
    {
      name: 'draft: editing after a copy failure warns again before leaving',
      async run() {
        const area = await newDraft();
        Object.defineProperty($('input[name="subjectbox"]'), 'value', { get: () => 'stuck', set() {} });
        area.value = area.value.replace(/^Subject: .*$/m, 'Subject: hello');
        area.dispatchEvent(new Event('input'));
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => echo().includes(t('pushMismatch')), 3000, 'first warning');
        area.value += 'more';
        area.dispatchEvent(new Event('input')); // 書き直したので、もう一度知らせる
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await sleep(800);
        ok(html.classList.contains('exm-on'), 'stays after editing');
      },
    },
    {
      name: 'help: ? lists the same rows, with C-?',
      async run() {
        keys('?');
        const text = $('.exm-message-buf').textContent;
        for (const [k, keys] of window.EXM_HELP_ROWS) {
          ok(text.includes(t(k)), `missing ${k}`);
          if (keys) eq(chipsOf(document, k), keys.join('|'), `keys of ${k}`);
        }
        ok(text.includes('C-?'), 'C-? row');
      },
    },

    // ---------- 3 回目のレビュー ----------
    {
      name: 'marks: C-g during x from the leave-folder question stays in the folder',
      query: 'slow=500',
      async run() {
        keys('d d e'); // d は 2 通まとめて消える。残るのは e
        $$('.exm-folder-buf [data-i]')[3].click();
        await until(() => $('.exm-echo input'), 2000, 'question');
        answer('y');
        await sleep(100);
        key('g', { ctrlKey: true });
        await sleep(1500);
        eq(location.hash, '', 'hash');
        eq(echo(), t('quit'), 'echo');
        ok($$('.exm-summary-buf .exm-tmark').some((e) => e.textContent === 'o'), 'remaining mark kept');
      },
    },
    {
      name: 'marks: the leave-folder question n drops the marks and moves',
      async run() {
        keys('d');
        $$('.exm-folder-buf [data-i]')[3].click();
        await until(() => $('.exm-echo input'), 2000, 'question');
        answer('n');
        await until(() => location.hash === '#sent', 2000, 'moved');
        eq(window.FX.acted.length, 0, 'nothing done');
      },
    },
    {
      name: 'marks: the leave-folder question y runs the marks then moves',
      async run() {
        keys('d');
        $$('.exm-folder-buf [data-i]')[3].click();
        await until(() => $('.exm-echo input'), 2000, 'question');
        answer('y');
        await until(() => location.hash === '#sent', 4000, 'moved');
        eq(window.FX.acted.join(','), 'bru:t01', 'acted');
      },
    },
    ...[['#trash', 'trash'], ['#search/from%3Abob%20in%3Atrash', 'search with in:trash'], ['#search/foo%20in%3Aanywhere', 'search with in:anywhere']].map(([hash, label]) => ({
      name: `marks: d is refused in ${label}`,
      async run() {
        location.hash = hash;
        await until(() => $('.exm-summary .exm-mode').textContent.includes(hash === '#trash' ? '%trash' : '?'), 2000, 'list');
        keys('d');
        ok($('.exm-echo').classList.contains('exm-warn'), `echo: ${echo()}`);
        ok(!$$('.exm-summary-buf .exm-tmark').some((e) => e.textContent === 'd'), 'no mark');
      },
    })),
    {
      name: 'marks: archive is refused in %spam and %drafts',
      async run() {
        for (const hash of ['#spam', '#drafts']) {
          await openList(hash);
          keys('e');
          eq(echo(), hash === '#spam' ? t('spamMarks') : t('archiveNotHere'), hash);
        }
      },
    },
    {
      name: 'marks: o asks the destination with completion',
      async run() {
        keys('o');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = '%tr';
        key('Tab', {}, input);
        eq(input.value, '%trash', 'completed');
        key('Enter', {}, input);
        eq($$('.exm-summary-buf .exm-tmark')[0].textContent, 'o', 'mark');
      },
    },
    {
      name: 'marks: m a then m d turns every row into d',
      async run() {
        keys('m a');
        keys('m d');
        ok($$('.exm-summary-buf .exm-tmark').every((e) => e.textContent === 'd'), 'all d');
      },
    },
    ...['', 'lang=en'].map((query) => ({
      name: `unread: ! keeps the message on the screen, and it stays unread${query ? ` (${query})` : ''}`,
      query,
      async run() {
        await showThenUnread();
        const buf = $('.exm-message-buf');
        ok(!buf.textContent.includes(t('noThread')), 'no guide text');
        ok($('.exm-message .exm-mode').textContent.includes('Re: ') || $('.exm-message .exm-mode').textContent.length > 20, 'mode line');
        ok($('.exm-summary-buf .exm-cur').classList.contains('exm-shown'), 'the row is still the shown one');
        keys('!');
        await until(() => !shownRow().unread, 2000, 'read again');
        await sleep(500);
        ok(!buf.textContent.includes(t('noThread')), 'still there after ! again');
        eq(window.FX.opened, 1, 'the thread was not opened again');
      },
    })),
    {
      name: 'unread: after !, the text and the reading position do not move, and Space reads on without opening it',
      async run() {
        const buf = $('.exm-message-buf');
        buf.style.maxHeight = '60px';
        buf.style.overflow = 'auto';
        keys('SPC');
        await until(() => buf.querySelector('.exm-text'), 3000, 'shown');
        await sleep(300);
        buf.scrollTop = 10;
        const first = buf.firstChild;
        keys('!');
        await until(() => !document.querySelector('.thread h2'), 2000, 'closed by Gmail');
        await sleep(500);
        eq(buf.firstChild, first, 'not drawn again');
        eq(buf.scrollTop, 10, 'same position');
        keys('SPC');
        await sleep(400);
        ok(buf.scrollTop > 10, 'scrolled');
        eq(window.FX.opened, 1, 'not opened again');
        ok(shownRow().unread, 'still unread');
      },
    },
    {
      name: 'unread: after !, M still switches the format',
      async run() {
        await showThenUnread();
        const buf = $('.exm-message-buf');
        for (let i = 0; i < 2; i++) {
          keys('M');
          await sleep(200);
          ok(!buf.textContent.includes(t('noThread')) && buf.querySelector('.exm-hdr'), `M ${i}`);
        }
      },
    },
    {
      name: 'unread: after !, a opens the thread and starts the reply',
      async run() {
        await showThenUnread();
        keys('a');
        await until(() => ta(), 8000, () => `draft (${echo()})`);
        ok(ta().value.includes('Subject: Re: '), 'reply');
      },
    },
    {
      name: 'unread: after !, another mail replaces the kept text, and leaving the folder clears it',
      async run() {
        const buf = $('.exm-message-buf');
        await showThenUnread();
        const was = buf.textContent;
        keys('j');
        keys('SPC');
        await until(() => buf.textContent !== was && !buf.textContent.includes(t('noThread')), 3000, 'the other mail');
        keys('!');
        await sleep(600);
        ok(!buf.textContent.includes(t('noThread')), 'kept');
        location.hash = '#starred';
        await until(() => buf.textContent.includes(t('noThread')), 3000, 'cleared in another folder');
      },
    },
    ...[
      ['z', async () => {
        keys('z');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        const day = new Date(Date.now() + 864e5); // 過ぎた日時は断られるので、明日にする
        input.value = `${day.getMonth() + 1}/${day.getDate()} 9:00`;
        key('Enter', {}, input);
      }],
      ['the next page', () => keys(']')],
      ['a page opened by the browser', () => (location.hash = '#inbox/p2')],
    ].map(([what, act]) => ({
      name: `unread: after !, the kept text goes away with ${what}`,
      async run() {
        const buf = $('.exm-message-buf');
        await showThenUnread();
        await act();
        await until(() => buf.textContent.includes(t('noThread')), 8000, () => `cleared (${echo()})`);
      },
    })),
    // ---------- 印を付けた後のメッセージ欄 (1.0.1) ----------
    {
      name: 'unread: after !, d or e on the last line and x clears the kept text',
      async run() {
        const buf = $('.exm-message-buf');
        for (const k of ['d', 'e']) {
          cursorTo(lines().length - 1);
          await showThenUnread();
          keys(k);
          ok(!buf.textContent.includes(t('noThread')), `${k}: kept until x`);
          keys('x');
          await until(() => buf.textContent.includes(t('noThread')), 8000, () => `${k}: cleared (${echo()})`);
          await until(() => echo().includes(t('done')), 4000, 'exec done');
        }
      },
    },
    ...[
      ['d', 'd', () => keys('d')],
      ['e', 'o', () => keys('e')],
      ['o', 'o', () => refile('%all')],
      ['M-o', 'o', async () => {
        await refile('%all'); // 前回の行き先を覚えさせてから、先頭の行に戻す
        cursorTo(0);
        keys('u SPC');
        await shownAt(0);
        key('o', { altKey: true, code: 'KeyO' });
      }],
      ['O', 'O', async () => {
        keys('O');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = `%${LB().work}`;
        key('Enter', {}, input);
      }],
      ['Z', 'z', async () => {
        keys('Z');
        await snoozeAnswer('0900');
      }],
      ['*', '*', () => keys('*')],
    ].map(([k, mark, put]) => ({
      name: `mark pane: ${k} on the shown mail shows the next mail`,
      async run() {
        keys('SPC');
        await shownAt(0);
        await put();
        await shownAt(1);
        eq(tmarks()[0], mark, 'mark');
        eq(tmarks()[1].trim(), '', 'next line has no mark');
      },
    })),
    ...['d', 'e', '*'].map((k) => ({
      name: `mark pane: ${k} opens nothing when no mail is shown`,
      async run() {
        keys(k);
        await sleep(300);
        eq(curAt(), 1, 'cursor');
        eq(window.FX.opened || 0, 0, 'opened');
      },
    })),
    {
      name: 'mark pane: a mark on another line than the shown mail leaves the pane alone',
      async run() {
        keys('SPC');
        await shownAt(0);
        const was = $('.exm-message-buf').textContent;
        keys('j j d');
        await sleep(300);
        eq(curAt(), 3, 'cursor');
        eq($('.exm-message-buf').textContent, was, 'same mail');
        eq(window.FX.opened, 1, 'opened');
      },
    },
    {
      name: 'mark pane: d d d faster than Gmail opens the mails ends on the fourth mail',
      query: 'opendelay=300',
      async run() {
        keys('SPC d d d');
        await shownAt(3);
        await sleep(300);
        await shownAt(3);
        eq(tmarks().slice(0, 4).map((m) => m.trim()).join(), 'd,d,d,', 'marks');
      },
    },
    {
      name: 'mark pane: marks skip the lines marked d, with and without a shown mail',
      async run() {
        cursorTo(1);
        keys('d d');
        cursorTo(0);
        keys('*');
        eq(curAt(), 3, 'cursor only');
        cursorTo(0);
        keys('u SPC');
        await shownAt(0);
        keys('e');
        await shownAt(3);
      },
    },
    {
      name: 'mark pane: marks do not skip the lines with other marks',
      async run() {
        cursorTo(1);
        keys('e');
        cursorTo(0);
        keys('d');
        eq(curAt(), 1, 'cursor');
      },
    },
    {
      name: 'mark pane: d on the last line keeps the cursor and the mail',
      async run() {
        const last = lines().length - 1;
        cursorTo(last);
        keys('SPC');
        await shownAt(last);
        keys('d');
        await sleep(300);
        await shownAt(last);
        eq(tmarks()[last], 'd', 'mark');
        eq(window.FX.opened, 1, 'not opened again');
        keys('d');
        eq(echo(), t('alreadyMarked', 'd'), 'second d');
        eq(curAt(), last, 'cursor');
      },
    },
    {
      name: 'mark pane: when only lines marked d follow, a mark stays on its line',
      async run() {
        const last = lines().length - 1;
        cursorTo(last);
        keys('d');
        cursorTo(last - 1);
        keys('SPC');
        await shownAt(last - 1);
        keys('d');
        await sleep(300);
        await shownAt(last - 1);
        eq(window.FX.opened, 1, 'not opened again');
      },
    },
    {
      name: 'mark pane: after !, d shows the next mail and leaves the first one unread',
      async run() {
        await showThenUnread();
        keys('d');
        await shownAt(1);
        ok($$('[role=main] tr.zA')[0].classList.contains('zE'), 'still unread');
      },
    },
    {
      name: 'mark pane: d under the key list moves only the cursor',
      async run() {
        keys('SPC');
        await shownAt(0);
        keys('?');
        keys('d');
        await sleep(300);
        eq(curAt(), 1, 'cursor');
        ok($('.exm-message .exm-mode').textContent.includes('Help'), 'still help');
        eq(window.FX.opened, 1, 'opened');
      },
    },
    {
      name: 'mark pane: d opens nothing after Gmail closed the mail',
      async run() {
        keys('SPC');
        await shownAt(0);
        await sleep(300);
        $('.thread').replaceChildren();
        await until(() => $('.exm-message-buf').textContent.includes(t('noThread')), 3000, 'closed');
        keys('d');
        await sleep(300);
        eq(curAt(), 1, 'cursor');
        eq(window.FX.opened, 1, 'opened');
      },
    },
    {
      name: 'mark pane: d shows the next mail without the split view, and x runs the marks',
      query: 'nosplit=1',
      async run() {
        keys('SPC');
        await shownAt(0);
        keys('d');
        await shownAt(1);
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.acted.join(), 'bru:t01', 'acted');
      },
    },
    {
      name: 'mark pane: u, m d and m a keep the cursor and the mail',
      async run() {
        keys('SPC');
        await shownAt(0);
        for (const k of ['m a', 'm d', 'u']) {
          keys(k);
          await sleep(100);
          await shownAt(0);
        }
        eq(window.FX.opened, 1, 'opened');
      },
    },
    // ---------- 印の行き先と日時を、行の右端に出す ----------
    ...['', 'lang=en'].map((query) => ({
      name: `arg: marks show their destination or time at the right end${query ? ' (en)' : ''}`,
      query,
      async run() {
        setNow(new Date(2026, 11, 29, 10, 0));
        const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        await refile(`%${LB().work}`);
        await refile(`%${LB().travel}`, 'O');
        keys('e Z');
        await snoozeAnswer('12/31 9:00');
        keys('Z');
        await snoozeAnswer('2027/12/24');
        await refile('%trash');
        keys('d *');
        const want = [`%${LB().work}`, `%${LB().travel}`, '%all', `12/31(${wd[4]}) 9:00`, `2027/12/24(${wd[5]})`, '%trash', '', ''];
        eq(tmarks().slice(0, 8).join(''), 'oOozzod*', 'marks');
        eq(margs().slice(0, 8).join('|'), want.join('|'), 'right ends');
        await refile(`%${LB().travel}`);
        key('o', { altKey: true, code: 'KeyO' });
        key('O', { altKey: true, shiftKey: true, code: 'KeyO' });
        eq(margs().slice(9, 11).join('|'), `%${LB().travel}|%${LB().travel}`, 'M-o and M-O');
        cursorTo(0);
        keys('u');
        eq(margs()[0], '', 'u');
        keys('m u');
        eq(margs().join(''), '', 'm u');
      },
    })),
    {
      name: 'arg: m o and m z show it on every target line, and x clears it',
      async run() {
        keys('* * m o');
        await snoozeAnswer(`%${LB().work}`);
        eq(margs().slice(0, 3).join('|'), `%${LB().work}|%${LB().work}|`, 'm o');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, 'done');
        eq(margs().join(''), '', 'gone after x');
        cursorTo(0);
        keys('* * m z');
        await snoozeAnswer('9:00');
        ok(margs()[0].endsWith(' 9:00') && margs()[0] === margs()[1] && !margs()[2], 'm z');
      },
    },
    {
      name: 'arg: in a label view %all shows the label it removes, and the trash shows %inbox',
      async run() {
        await labelView(LB().work);
        keys('e');
        eq(margs()[0], `-%${LB().work}`, 'the label');
        keys('m u');
        cursorTo(0);
        await openTrash();
        await refile('%inbox');
        eq(margs()[0], '%inbox', 'the trash');
      },
    },
    {
      name: 'arg: a label that x creates is told apart, and a mark that failed keeps it',
      async run() {
        await refile('%新規');
        key('y', {}, await until(() => $('.exm-echo input'), 1000, 'ask'));
        eq(margs()[0], `%新規 ${t('markNew')}`, 'new');
        await refileNo('%nolabel');
        eq(margs()[1], '%nolabel', 'not created');
        cursorTo(0);
        keys('u x');
        await until(() => echo().includes(t('execFailed', '1')), 8000, () => `failed (${echo()})`);
        eq(margs().join(''), '%nolabel', 'kept');
      },
    },
    {
      name: 'arg: nothing is left in another list, and it follows a thread that gets new mail',
      async run() {
        await refile('%all');
        for (const a of ['data-legacy-last-message-id', 'data-legacy-last-non-draft-message-id']) window.FX.rowEl('t01').querySelector(`[${a}]`).setAttribute(a, 't01m2');
        window.FX.rowEl('t01').querySelector('.bog').textContent = 'new mail';
        await until(() => lines()[0].textContent.includes('new mail'), 2000, 'read again');
        eq(margs()[0], '%all', 'the same thread');
        location.hash = '#all';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%all') && lines().length, 3000, 'all');
        eq(margs().join(''), '', 'another list');
      },
    },
    {
      name: 'arg: long subjects and labels keep the columns, the end of the label and the pane width',
      async run() {
        const long = `%${'とても長い親ラベル/'.repeat(12)}報告`;
        window.FX.rowEl('t02').querySelector('.bog').textContent = '長い件名'.repeat(60);
        await until(() => lines()[1].textContent.includes('長い件名長い'), 2000, 'subject');
        await refileNo(long);
        await refileNo(long);
        cursorTo(3);
        setNow(new Date(2026, 11, 29, 10, 0));
        keys('Z');
        await snoozeAnswer('2027/12/24 19:00');
        const left = (e, sel) => Math.round($(sel, e).getBoundingClientRect().left);
        const buf = $('.exm-summary-buf');
        for (const w of ['', '420px']) {
          $('.exm-summary').style.width = w;
          const row = lines();
          for (const i of [0, 1, 3]) {
            const [r, a] = [row[i].getBoundingClientRect(), $('.exm-arg', row[i]).getBoundingClientRect()];
            ok(a.right <= r.right + 0.5 && a.left > r.left && a.width > 20, `inside ${i} ${w}`);
            eq(Math.round(r.height), Math.round(row[2].getBoundingClientRect().height), 'height');
            for (const c of ['.exm-date', '.exm-from']) eq(left(row[i], c), left(row[4], c), `${c} ${i}`);
          }
          const name = $('.exm-arg-name', row[0]);
          ok(name.scrollWidth > name.clientWidth, 'the label is cut');
          // 末尾は見えていて、先頭は切れている
          const text = $('bdi', name).firstChild;
          const box = name.getBoundingClientRect();
          const pos = (from, to) => {
            const range = document.createRange();
            range.setStart(text, from);
            range.setEnd(text, to);
            return range.getBoundingClientRect();
          };
          const tail = pos(long.length - 2, long.length);
          ok(tail.right <= box.right + 1 && tail.left >= box.left, 'the end is shown');
          ok(pos(0, 1).left < box.left, 'the head is cut');
          const z = $('.exm-arg', row[3]);
          ok(z.scrollWidth <= z.clientWidth + 1, 'the time is not cut');
          ok(buf.scrollWidth <= buf.clientWidth, 'no sideways scroll');
        }
      },
    },
    {
      name: 'arg: not bold on an unread line, and not in the color of the subject',
      async run() {
        await refile('%all');
        const row = lines()[0];
        ok(row.classList.contains('exm-unread'), 'unread');
        const a = getComputedStyle($('.exm-arg', row));
        eq(a.fontWeight, '400', 'weight');
        ok(a.color !== getComputedStyle($('.exm-subj', row)).color, 'color');
        eq(a.color, getComputedStyle($('.exm-tmark', row)).color, 'the color of the mark');
      },
    },
    ...['', 'lang=en'].map((query) => ({
      name: `arg: a snooze marked before the new year keeps its year when x runs after it${query ? ' (en)' : ''}`,
      query,
      async run() {
        const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const typed = [];
        document.addEventListener('change', (e) => e.target.closest('[role=dialog]') && typed.push(e.target.value), true);
        setNow(new Date(2026, 11, 29, 10, 0));
        keys('Z');
        await snoozeAnswer('12/31 9:00');
        keys('Z');
        await snoozeAnswer('1/5 9:00');
        eq(margs().slice(0, 2).join('|'), `12/31(${wd[4]}) 9:00|2027/1/5(${wd[2]}) 9:00`, 'this year');
        setNow(new Date(2027, 0, 2, 10, 0));
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 9000, () => `done (${echo()})`);
        eq(typed[0], gmailDate(new Date(2026, 11, 31)), 'the year that was marked');
        ok(echo().includes(window.FX.lang === 'ja' ? '日付が無効です' : 'Invalid date'), `the error of Gmail (${echo()})`);
        eq(window.FX.snoozed.map((x) => `${x.id} ${x.date}`).join(), `t02 ${gmailDate(new Date(2027, 0, 5))}`, 'only the date to come');
        eq(margs()[0], `2026/12/31(${wd[4]}) 9:00`, 'the past year is shown on the mark that is left');
      },
    })),
    // ---------- スヌーズの期限を、行の右端に出す ----------
    {
      name: 'until: parts: the words on the row are read as a day or a time',
      async run() {
        const { parseUntil } = (await loadParts()).eval('exmWhen');
        const now = new Date(2026, 11, 20, 13, 0);
        const read = (s, lang) => {
          const w = parseUntil(s, lang, now);
          return w && `${w.date.getFullYear()}-${w.date.getMonth() + 1}-${w.date.getDate()}${w.time ? ` ${w.time.h}:${w.time.m}` : ''}`;
        };
        const cases = [
          ['6:00\u202fPM', 'en', '2026-12-20 18:0'],
          ['12:05 AM', 'en', '2026-12-20 0:5'],
          ['12:30 PM', 'en', '2026-12-20 12:30'],
          ['18:00', 'ja', '2026-12-20 18:0'],
          ['1/2/27', 'en', '2027-1-2'],
          ['1/2/27', 'en-US', '2027-1-2'],
          ['02/01/2027', 'en-GB', '2027-1-2'],
          ['2027/01/02', 'ja', '2027-1-2'],
          ['Dec 24', 'en', '2026-12-24'],
          ['24 Dec', 'en-GB', '2026-12-24'],
          ['12月24日', 'ja', '2026-12-24'],
          ['Jan 5', 'en', '2027-1-5'],
          // 分からないものは読まない (月と日の順を取り違えない)
          ['02/01/2027', 'en', null],
          ['13:00 PM', 'en', null],
          ['25:00', 'ja', null],
          ['Tomorrow', 'en', null],
          ['', 'en', null],
          ['1/2/27', '', null],
          ['1/2/27', 'no such language', null],
        ];
        for (const [s, lang, want] of cases) eq(read(s, lang), want, `${lang}: ${s}`);
        const t0 = performance.now();
        for (let i = 0; i < 50; i++) parseUntil(`${i}/40/27`, 'en', now);
        ok(performance.now() - t0 < 300, `fast enough: ${performance.now() - t0}`);
      },
    },
    ...['', 'lang=en'].map((query) => ({
      name: `until: snoozed mail shows until when at the right end${query ? ' (en)' : ''}`,
      query,
      async run() {
        const en = window.FX.lang === 'en';
        setNow(new Date(2026, 11, 20, 13, 0));
        eq(untils().join(''), '', 'nothing in the inbox');
        await openSnoozed();
        const set = [['t01', en ? '6:00\u202fPM' : '18:00'], ['t02', en ? '1/2/27' : '2027/01/02'], ['t03', en ? 'Dec 24' : '12月24日'], ['t04', 'someday']];
        for (const [id, text] of set) window.FX.snoozeUntil(id, text);
        // 期限だけが変わっても描き直す
        await until(() => untils()[3] === 'someday', 2000, () => `drawn: ${untils().slice(0, 4)}`);
        eq(untils().slice(0, 4).join('|'), '12/20(Sun) 18:00|2027/1/2(Sat)|12/24(Thu)|someday', 'the dates');
        const e = $('.exm-until', lines()[1]);
        eq(e.title, t('snoozeLimit', '2027/1/2(Sat)'), 'title');
        ok(getComputedStyle(e).color !== getComputedStyle($('.exm-tmark', lines()[1])).color, 'not in the color of a mark');
        // 印の行では、印の日時や行き先を出す
        cursorTo(0);
        keys('Z');
        await snoozeAnswer('12/31 9:00');
        await refile(`%${LB().work}`);
        keys('*');
        eq(margs().slice(0, 3).join('|'), `12/31(Thu) 9:00|%${LB().work}|`, 'marks');
        eq(untils().slice(0, 3).join('|'), '||12/24(Thu)', 'with marks');
        keys('m u');
        cursorTo(0);
        keys('u');
        eq(untils()[0], '12/20(Sun) 18:00', 'back after u');
      },
    })),
    {
      name: 'until: other lists show it too, and not on mail that has come back',
      async run() {
        await openList('#all');
        window.FX.snoozeUntil('t02', '2030/01/05');
        window.FX.wake('t03');
        await until(() => untils()[1], 2000, 'drawn');
        eq(untils().map((s) => !!s).slice(0, 4).join(), 'false,true,false,false', 'only t02');
        ok(untils()[1].startsWith('2030/'), untils()[1]);
      },
    },
    {
      name: 'until: changing the time of a snoozed mail changes what is shown',
      async run() {
        setNow(new Date(2026, 11, 20, 13, 0));
        await openSnoozed();
        cursorTo(0);
        ok(untils()[0], 'before');
        keys('z');
        await snoozeAnswer('12/24 9:00');
        await until(() => untils()[0] === '12/24(Thu)', 5000, () => `after: ${untils()[0]} (${echo()})`);
      },
    },
    // 目印の作りが違っても、スヌーズ中かどうかの判定 (z の完了、e) は変わらない
    ...['span', 'whole'].map((form) => ({
      name: `until: z and e work when the marker is built in another way (${form})`,
      query: `zform=${form}`,
      async run() {
        setNow(new Date(2026, 11, 20, 13, 0));
        await openList('#all');
        cursorTo(0);
        keys('z');
        await snoozeAnswer('12/24 9:00');
        await until(() => /12\/24\(Thu\) 9:00/.test(echo()) || echo().includes(t('snoozeNotGone')), 9000, () => `z (${echo()})`);
        eq(echo(), t('snoozedUntil', '12/24(Thu) 9:00'), 'snoozed');
        await until(() => untils()[0], 2000, 'shown');
        eq(untils()[0], form === 'span' ? '12/24(Thu)' : 'スヌーズ期間 12月24日', 'until when');
        cursorTo(0);
        keys('e x');
        await until(() => echo().includes(t('done')), 9000, () => `e (${echo()})`);
        eq(window.FX.bulk.join(' '), 'archive:t01', 'archived');
        await until(() => !untils()[0], 2000, 'not snoozed any more');
      },
    })),
    {
      name: 'until: long words stay inside the pane',
      async run() {
        await openSnoozed();
        window.FX.snoozeUntil('t01', 'a very long way to write a date '.repeat(6).trim());
        await until(() => untils()[0].startsWith('a very'), 2000, 'drawn');
        const [row, e] = [lines()[0], $('.exm-until', lines()[0])];
        ok(e.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1, 'inside');
        ok(e.getBoundingClientRect().width <= row.getBoundingClientRect().width * 0.41, 'at most 40%');
        eq($('.exm-from', row).getBoundingClientRect().left, $('.exm-from', lines()[1]).getBoundingClientRect().left, 'columns');
      },
    },
    {
      name: 'until: snoozing mail that has come back is not done before Gmail shows it',
      query: 'nozmark=1',
      async run() {
        await openList('#all');
        window.FX.wake('t01');
        cursorTo(0);
        keys('z');
        await snoozeAnswer('0900');
        await until(() => echo().includes(t('snoozeNotGone')), 9000, () => `told (${echo()})`);
      },
    },
    {
      name: 'until: e on mail that has come back and is archived has nothing to do',
      async run() {
        await openList('#all');
        window.FX.wake('t01', false);
        cursorTo(0);
        keys('e x');
        await until(() => echo().includes(t('done')), 9000, () => `done (${echo()})`);
        ok(!tmarks()[0].trim(), 'no mark left');
      },
    },
    // ---------- ゴミ箱から受信トレイに戻す (o %inbox。1.1.0) ----------
    ...['', 'lang=en', 'menustay=1', 'inboxlabel=1', 'inboxlabel=1&lang=en'].map((query) => ({
      name: `restore: o %inbox in the trash and x move the mails to the inbox${query ? ` (${query})` : ''}`,
      query,
      async run() {
        await openTrash();
        await refile('%inbox');
        eq(echo(), t('refileTo', '%inbox'), 'echo');
        await refile('inbox');
        eq(tmarks().slice(0, 3).map((m) => m.trim()).join(), 'o,o,', 'marks');
        eq(window.FX.moved.length, 0, 'nothing before x');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(' '), `${inboxName()}:t01,t02`, 'moved');
        eq(window.FX.acted.length, 0, 'no row button');
        eq(window.FX.created.length, 0, 'no label created');
        ok(rowGone('t01') && rowGone('t02'), 'rows gone');
        ok(!tmarks().includes('o'), 'no marks left');
        eq(checks(), 0, 'no checks left');
      },
    })),
    {
      name: 'restore: the prompt in the trash defaults to %inbox, completes it, and keeps the last destination',
      async run() {
        await refile(`%${LB().work}`);
        keys('u k u');
        await openTrash();
        keys('o');
        let input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt('%inbox', ['%inbox']), 'prompt');
        input.value = 'i';
        key('Tab', {}, input);
        eq(input.value, '%inbox', 'completed');
        input.value = '';
        key('Enter', {}, input);
        eq(echo(), t('refileTo', '%inbox'), 'empty is %inbox');
        eq(tmarks()[0], 'o', 'mark');
        keys('m u');
        location.hash = '#inbox';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%inbox'), 2000, 'inbox');
        keys('o');
        input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt(`%${LB().work}`), 'last destination');
      },
    },
    {
      name: 'restore: m o in the trash restores the target lines',
      async run() {
        await openTrash();
        keys('* *');
        await refile('%in', 'm o');
        eq(tmarks().slice(0, 3).map((m) => m.trim()).join(), 'o,o,', 'marks');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(' '), `${inboxName()}:t01,t02`, 'moved');
      },
    },
    {
      name: 'restore: other marks and destinations are still refused in the trash',
      async run() {
        await openTrash();
        keys('d');
        eq(echo(), t('trashMarks'), 'd');
        for (const v of ['%trash', '%all', '%spam', '%category/social']) {
          await refile(v);
          eq(echo(), t('trashMarks'), v);
          ok(!$('.exm-echo input'), `${v}: no question`);
        }
        ok(tmarks().every((m) => !m.trim()), 'no marks');
      },
    },
    // %snoozed でも、受信トレイへ移すとスヌーズが解除されて行が消える (2026-12-29 に実際の Gmail で確かめた)
    ...['', 'lang=en', 'menustay=1'].map((query) => ({
      name: `unsnooze: o %inbox in %snoozed and x move the mails to the inbox${query ? ` (${query})` : ''}`,
      query,
      async run() {
        await openSnoozed();
        await refile('%inbox');
        eq(echo(), t('refileTo', '%inbox'), 'echo');
        eq(margs()[0], '%inbox', 'right end');
        await refile('');
        key('o', { altKey: true, code: 'KeyO' });
        ok(!$('.exm-echo input'), 'M-o does not ask');
        keys('* * m o');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt('%inbox', ['%inbox', '%all', '%trash']), 'prompt');
        input.value = 'i';
        key('Tab', {}, input);
        eq(input.value, '%inbox', 'completed');
        key('Enter', {}, input);
        eq(margs().join('|').replace(/\|+$/, ''), Array(5).fill('%inbox').join('|'), 'five marks');
        eq(window.FX.moved.length, 0, 'nothing before x');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(' '), `${inboxName()}:t01,t02,t03,t04,t05`, 'moved at once');
        eq(window.FX.acted.length + window.FX.created.length, 0, 'nothing else');
        ok(rowGone('t01') && rowGone('t05') && !margs().join(''), 'rows and marks gone');
        eq(checks(), 0, 'no checks left');
      },
    })),
    {
      name: 'unsnooze: in %snoozed the other marks work too, and the last destination is kept',
      async run() {
        await refile(`%${LB().work}`);
        keys('m u');
        await openSnoozed();
        cursorTo(0);
        await refile('%tr');
        await refile(LB().work, 'O');
        keys('d');
        await refile('受信トレイ');
        eq(tmarks().slice(0, 4).join(''), 'oOdo', 'marks');
        eq(margs().slice(0, 4).join('|'), `%trash|%${LB().work}||%inbox`, 'right ends');
        keys('m u O');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        input.value = LB().work.slice(0, 1);
        key('Tab', {}, input);
        eq(input.value, `%${LB().work}`, 'O completes labels');
        key('g', { ctrlKey: true }, input);
        location.hash = '#inbox';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%inbox'), 2000, 'inbox');
        keys('o');
        await until(() => $('.exm-echo input'), 1000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt(`%${LB().work}`), 'last destination');
      },
    },
    ...['#inbox', '#scheduled'].map((hash) => ({
      name: `restore: o %inbox is refused where it means nothing or is not known to work (${hash})`,
      async run() {
        location.hash = hash;
        await sleep(400);
        for (const v of ['%inbox', '受信トレイ', 'Inbox']) {
          await refile(v);
          eq(echo(), t('inboxNotHere'), v);
        }
        ok(tmarks().every((m) => !m.trim()), 'no marks');
      },
    })),
    // ---------- 一覧ごとの操作 (2026-12-29 に実際の Gmail で確かめた動きに合わせる) ----------
    // すべてのメール、送信済み、検索などでは、アーカイブやスヌーズをしても行が残る。行の「受信トレイ」とスヌーズの目印で、できたか確かめる
    ...['#all', '#sent', '#starred', '#imp', '#search/foo', '#search/foo -in%3Atrash', '#all&lang=en', '#all&checkdelay=200&bardelay=300'].map((v) => {
      const [hash, ...rest] = v.split('&');
      return {
        name: `folder: e, o %inbox, Z and d work in ${v}, where the rows stay`,
        query: ['archived=t02', ...rest].join('&'),
        async run() {
          await openList(hash);
          cursorTo(0);
          await until(() => chips('t01') === inboxName() && chips('t02') === '', 1000, 'labels on the rows');
          keys('e');
          eq(echo(), t('refileTo', '%all'), 'e');
          await refile('%inbox');
          eq(echo(), t('refileTo', '%inbox'), 'o %inbox');
          keys('Z');
          await snoozeAnswer('0900');
          keys('d');
          eq(tmarks().slice(0, 4).join(''), 'oozd', 'marks');
          eq(margs().slice(0, 2).join('|'), '%all|%inbox', 'right ends');
          keys('x');
          await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
          eq(window.FX.bulk.join(' '), 'archive:t01', 'archived with the toolbar');
          eq(window.FX.inboxed.join(' '), 't02', 'back in the inbox');
          eq(window.FX.snoozed.map((s) => s.id).join(), 't03', 'snoozed');
          ok(window.FX.acted.includes('bru:t04') && rowGone('t04'), 'trashed');
          ok(!rowGone('t01') && !rowGone('t02') && !rowGone('t03'), 'the rows stay');
          eq([chips('t01'), chips('t02'), zmark('t03')].join('|'), `|${inboxName()}|true`, 'the state');
          ok(tmarks().every((m) => !m.trim()) && !margs().join(''), 'no marks left');
          eq(checks(), 0, 'no checks left');
        },
      };
    }),
    {
      name: 'folder: in %all several lines go at once, and an archived line is done without pressing',
      query: 'archived=t02',
      async run() {
        await openList('#all');
        cursorTo(0);
        keys('e e e x');
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        eq(window.FX.bulk.join(' '), 'archive:t01,t02,t03', 'at once');
        cursorTo(1);
        keys('e x');
        await until(() => !tmarks().includes('o') && echo().includes(t('done')), 9000, () => `again (${echo()})`);
        eq(window.FX.bulk.length, 1, 'nothing to press');
        cursorTo(0);
        keys('* *');
        await refile('%inbox', 'm o');
        keys('x');
        await until(() => window.FX.inboxed.length, 5000, 'inbox');
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        eq(window.FX.inboxed.join(' '), 't01,t02', 'both at once');
      },
    },
    {
      name: 'folder: in %all a snoozed line is unsnoozed by e and by o %inbox',
      async run() {
        await openList('#all');
        cursorTo(0);
        for (const k of ['e', 'o']) {
          cursorTo(0);
          keys('z');
          await snoozeAnswer('0900');
          await until(() => zmark('t01') && echo().includes(t('snoozedUntil', '').trim().slice(-6)), 5000, () => `snoozed (${echo()})`);
          if (k === 'e') keys('e');
          else await refile('%inbox');
          keys('x');
          await until(() => echo().includes(t('done')), 9000, () => `exec ${k} (${echo()})`);
          eq(zmark('t01'), false, k);
          eq(chips('t01'), k === 'e' ? '' : inboxName(), `${k}: the inbox`);
        }
      },
    },
    {
      name: 'folder: where the rows stay, what did not happen is a failure and keeps the marks',
      query: 'bardead=1&nozmark=1&archived=t02',
      async run() {
        await openList('#all');
        cursorTo(0);
        keys('e');
        await refile('%inbox');
        keys('Z');
        await snoozeAnswer('0900');
        keys('x');
        await until(() => echo().includes(t('execFailed', '3')), 20000, () => `failed (${echo()})`);
        eq(tmarks().slice(0, 3).join(''), 'ooz', 'marks stay');
        eq(checks(), 0, 'no checks left');
      },
    },
    {
      name: 'folder: in %all, e without the Archive button is a failure even if the line is not in the inbox',
      query: 'nobar=1&archived=t01',
      async run() {
        await openList('#all');
        cursorTo(0);
        keys('e x');
        await until(() => echo().includes(t('execFailed', '1')), 9000, () => `failed (${echo()})`);
        eq(tmarks()[0], 'o', 'the mark stays');
      },
    },
    {
      name: 'folder: in %all z keeps the shown mail',
      async run() {
        await openList('#all');
        cursorTo(0);
        key(' ');
        await until(() => lines()[0].classList.contains('exm-shown'), 4000, 'shown');
        keys('z');
        await snoozeAnswer('0900');
        await until(() => zmark('t01') && !$('.exm-echo input') && window.FX.snoozed.length, 5000, 'snoozed');
        await sleep(500);
        ok(lines()[0].classList.contains('exm-shown'), 'still shown');
      },
    },
    {
      name: 'folder: in %snoozed, several lines to a label that is not shown on the lines are checked one by one, without moving them again',
      query: 'nochip=1&mixedtrue=1',
      async run() {
        await openSnoozed();
        cursorTo(1);
        await refile(`%${LB().work}`);
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => echo().includes(t('done')), 25000, () => `exec (${echo()})`);
        eq(window.FX.moved.map((m) => m.split(':')[1]).join(' '), 't02,t03', 'moved once');
        ok(!echo().includes(t('undoLastOnly')), `one operation (${echo()})`);
        ok(tmarks().every((m) => !m.trim()), 'no marks left');
      },
    },
    {
      name: 'folder: o in %all offers %all, %trash and %inbox, and a label is refused with a hint',
      async run() {
        await refile(`%${LB().work}`);
        keys('m u');
        await openList('#all');
        keys('o');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt('%all', ['%all', '%trash', '%inbox'], false), 'prompt');
        input.value = '%i';
        key('Tab', {}, input);
        eq(input.value, '%inbox', 'completed');
        key('g', { ctrlKey: true }, input);
        await refile(`%${LB().work}`);
        eq(echo(), t('labelRefileNotHere'), 'a label');
        await refile(`%${LB().work}`, 'O');
        eq(tmarks().join('').trim(), 'O', 'O works');
      },
    },
    ...['', 'lang=en', 'nochip=1'].map((query) => ({
      name: `folder: in %snoozed e archives, o to a label keeps the snooze, and Z changes the time${query ? ` (${query})` : ''}`,
      query,
      async run() {
        await openSnoozed();
        cursorTo(0);
        keys('e');
        await refile(`%${LB().travel}`);
        eq(echo(), t('refileTo', `%${LB().travel}`), 'a label');
        keys('Z');
        await snoozeAnswer('0900');
        keys('x');
        await until(() => echo().includes(t('done')), 15000, () => `exec (${echo()})`);
        eq(window.FX.acted.join(), 'bqX brq:t01'.replace('bqX ', ''), 'archived, and never unsnoozed by the menu');
        ok(rowGone('t01'), 'the archived line is gone');
        eq(window.FX.moved.join(' '), `${LB().travel}:t02`, 'moved');
        ok(!rowGone('t02') && zmark('t02') && window.FX.labels.get('t02').has(LB().travel), 'the label is on and the snooze stays');
        eq(window.FX.snoozed.map((s) => s.id).join(), 't03', 'a new time');
        ok(!rowGone('t03') && zmark('t03'), 'still snoozed');
        ok(tmarks().every((m) => !m.trim()), 'no marks left');
        keys('m a m e x');
        await until(() => window.FX.bulk.length, 5000, 'archive all');
        ok(window.FX.bulk[0].startsWith('archive:t02,t03,'), 'several at once');
      },
    })),
    {
      name: 'folder: in %snoozed x creates a label and the snooze stays',
      async run() {
        await openSnoozed();
        cursorTo(0);
        await refile('%新しい');
        const input = await until(() => $('.exm-echo input'), 1000, 'ask create');
        key('y', {}, input);
        keys('x');
        await until(() => window.FX.created.length, 6000, () => `created (${echo()})`);
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        ok(!rowGone('t01') && zmark('t01') && window.FX.labels.get('t01').has('新しい'), 'labelled');
      },
    },
    ...['#snoozed', '#inbox'].map((hash) => ({
      name: `folder: when the menu has no Pick date & time, nothing is pressed (${hash})`,
      query: 'nopick=1',
      async run() {
        await openList(hash);
        cursorTo(0);
        keys('z');
        await snoozeAnswer('0900');
        await until(() => echo().includes(t('snoozeNoDialog')), 8000, () => `told (${echo()})`);
        eq(window.FX.acted.length + window.FX.snoozed.length, 0, 'nothing pressed');
        ok(!$('[role=menu]') || !$$('[role=menu]').some((m) => !m.closest('#exm') && m.offsetHeight), 'the menu is closed');
      },
    })),
    {
      name: 'folder: x waits until the snooze menu is closed before it goes on',
      query: 'nopick=1&menuclose=400',
      async run() {
        keys('Z');
        await snoozeAnswer('0900');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 8000, () => `failed (${echo()})`);
        ok(!$('.brx'), 'the menu is closed');
      },
    },
    ...['', 'm '].map((m) => ({
      name: `folder: ${m}o in %scheduled does not offer a default that is refused`,
      async run() {
        await refile(`%${LB().work}`);
        keys('m u');
        await openList('#scheduled');
        cursorTo(0);
        if (m) keys('* k');
        for (const v of ['', '%trash']) {
          keys(`${m}o`);
          const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
          eq($('.exm-echo .exm-prompt').textContent, t('promptRefileNoDefault', '%trash'), 'prompt');
          input.value = v;
          key('Enter', {}, input);
          eq(tmarks()[0].trim(), v ? 'o' : m ? '*' : '', `mark for "${v}"`);
          if (!v) eq(echo(), t('refileNoDest'), 'told');
        }
      },
    })),
    ...['#inbox', '#category/social', '#label', '#snoozed', '#trash', '#spam', '#all', '#sent', '#search/foo'].map((hash) => ({
      name: `folder: the default of o is always accepted in ${hash}`,
      async run() {
        for (const last of [null, LB().work]) {
          if (last) {
            await openList('#inbox');
            await refile(`%${last}`);
            keys('m u');
          }
          if (hash === '#label') {
            await labelView(LB().work);
            await until(() => lines().length, 2000, 'rows');
          } else await openList(hash);
          cursorTo(0);
          keys('o');
          const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
          key('Enter', {}, input);
          eq(tmarks()[0], 'o', `last ${last} (${echo()})`);
          keys('m u');
        }
      },
    })),
    {
      name: 'folder: in %all, only the lines that did not change keep their marks',
      query: 'archiveskip=t02',
      async run() {
        await openList('#all');
        cursorTo(0);
        keys('e e e x');
        await until(() => echo().includes(t('execFailed', '1')), 9000, () => `failed (${echo()})`);
        eq(tmarks().slice(0, 3).map((m) => m.trim()).join('|'), '|o|', 'marks');
        eq(checks(), 0, 'no checks left');
      },
    },
    {
      name: 'folder: in %snoozed, a line that did not get the label keeps its mark even when the menu says true',
      query: 'nochip=1&mixedtrue=1&movepart=1',
      async run() {
        await openSnoozed();
        cursorTo(0);
        await refile(`%${LB().travel}`);
        await refile(`%${LB().travel}`);
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 25000, () => `failed (${echo()})`);
        eq(tmarks().slice(0, 2).map((m) => m.trim()).join('|'), '|o', 'marks');
        eq(window.FX.moved.length, 1, 'moved once');
      },
    },
    ...[['#all', '1'], ['#spam', '1'], ['#inbox', '1'], ['#label', '1'], ['#all', 'main'], ['#spam', 'main'], ['#inbox', 'main'], ['#label', 'main']].map(([hash, at]) => ({
      name: `folder: buttons of an old toolbar are not taken for those of the list (${hash}, ${at})`,
      query: `oldbar=${at}`,
      async run() {
        if (hash === '#label') {
          await labelView(LB().work);
          await until(() => lines().length, 2000, 'rows');
        } else await openList(hash);
        cursorTo(0);
        if (hash !== '#spam') keys('e');
        if (hash === '#label' || hash === '#inbox') await refile(`%${LB().travel}`);
        else await refile('%inbox');
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        eq(window.FX.decoy.length, 0, 'the old ones are not pressed');
      },
    })),
    {
      name: 'folder: in %snoozed, a line that disappears while the labels are checked does not stop x',
      query: 'nochip=1&mixedtrue=1',
      async run() {
        await openSnoozed();
        cursorTo(1);
        await refile(`%${LB().work}`);
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => window.FX.moved.length === 1, 5000, 'moved');
        await until(() => checks() === 1, 9000, 'checked one by one');
        $('[role=main] tr.zA[data-id="t03"]').style.display = 'none';
        await until(() => echo().includes(t('done')), 15000, () => `exec (${echo()})`);
        ok(tmarks().every((m) => !m.trim()), 'no marks left');
      },
    },
    {
      name: 'folder: in %snoozed, C-g while the labels are checked stops and keeps the marks not checked yet',
      query: 'nochip=1&mixedtrue=1',
      async run() {
        await openSnoozed();
        cursorTo(1);
        await refile(`%${LB().work}`);
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => window.FX.moved.length === 1, 5000, 'moved');
        await until(() => checks() === 1, 9000, 'checked one by one');
        key('g', { ctrlKey: true });
        await until(() => echo().includes(t('quit')), 15000, () => `quit (${echo()})`);
        eq(tmarks().slice(1, 3).map((m) => m.trim()).join('|'), '|o', 'marks');
        eq(checks(), 0, 'no checks left');
      },
    },
    ...[[2, 'o|o'], [1, '|']].map(([n, marks]) => ({
      name: `folder: in %snoozed, C-g right after ${n} line(s) moved to a label ${n > 1 ? 'does not start checking them' : 'still checks it'}`,
      query: 'nochip=1&mixedtrue=1',
      async run() {
        await openSnoozed();
        cursorTo(1);
        for (let i = 0; i < n; i++) await refile(`%${LB().work}`);
        keys('x');
        await until(() => window.FX.moved.length === 1, 5000, 'moved');
        key('g', { ctrlKey: true });
        await until(() => echo().includes(t('quit')), 15000, () => `quit (${echo()})`);
        eq(tmarks().slice(1, 3).map((m) => m.trim()).join('|'), marks, 'marks');
        eq(checks(), 0, 'no checks left');
      },
    })),
    ...[1, 2].map((n) => ({
      name: `folder: in %snoozed, ${n} line(s) to a label are checked even if Gmail clears the checkboxes`,
      query: 'nochip=1&mixedtrue=1&uncheckmove=1',
      async run() {
        await openSnoozed();
        cursorTo(1);
        for (let i = 0; i < n; i++) await refile(`%${LB().work}`);
        keys('x');
        await until(() => echo().includes(t('done')), 15000, () => `exec (${echo()})`);
        ok(tmarks().every((m) => !m.trim()), 'no marks left');
        eq(checks(), 0, 'no checks left');
        eq(window.FX.moved.length, 1, 'moved once');
      },
    })),
    {
      name: 'folder: M-o in %spam refiles to %inbox',
      async run() {
        await openList('#spam');
        cursorTo(0);
        key('o', { altKey: true });
        eq(margs()[0], '%inbox', 'dest');
        keys('x');
        await until(() => rowGone('t01') && echo().includes(t('done')), 9000, () => `exec (${echo()})`);
      },
    },
    {
      name: 'folder: in %spam O and F add labels',
      async run() {
        await openList('#spam');
        cursorTo(0);
        await refile(`%${LB().work}`, 'O');
        keys('x');
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        eq(window.FX.labelOps.join(), `${LB().work}:+:t01`, 'O');
        cursorTo(1);
        keys('F');
        const input = await labelsPrompt();
        input.value = `%${LB().travel}`;
        key('Enter', {}, input);
        await until(() => window.FX.labelOps.length === 2, 9000, () => `F (${echo()})`);
        eq(window.FX.labelOps[1], `${LB().travel}:+:t02`, 'F');
      },
    },
    {
      name: 'arg: the title is the whole text, with - and (new)',
      async run() {
        await refile('%新しい');
        key('y', {}, await until(() => $('.exm-echo input'), 1000, 'ask create'));
        eq($('.exm-arg').title, `%新しい ${t('markNew')}`, 'new');
        keys('m u');
        await labelView(LB().work);
        cursorTo(0);
        keys('e');
        eq($('.exm-arg').title, `-%${LB().work}`, 'removed label');
      },
    },
    {
      name: 'folder: in a label view o %inbox and Z work and the rows stay, and e still removes the label',
      async run() {
        await labelView(LB().work);
        cursorTo(0);
        keys('Z');
        await snoozeAnswer('0900');
        keys('x');
        await until(() => zmark('t01') && echo().includes(t('done')), 9000, () => `snoozed (${echo()})`);
        cursorTo(0);
        await refile('%inbox');
        eq(echo(), t('refileTo', '%inbox'), 'echo');
        keys('x');
        await until(() => window.FX.moved.length && echo().includes(t('done')), 9000, () => `inbox (${echo()})`);
        eq(window.FX.moved.join(), `${inboxName()}:t01`, 'moved');
        ok(!rowGone('t01') && !zmark('t01') && chips('t01') === inboxName(), 'in the inbox, not snoozed');
        cursorTo(0);
        keys('e x');
        await until(() => window.FX.unlabeled.length, 5000, 'label removed');
      },
    },
    ...['', 'lang=en'].map((query) => ({
      name: `folder: in %spam o %inbox and x press Not spam${query ? ' (en)' : ''}`,
      query,
      async run() {
        await openList('#spam');
        cursorTo(0);
        keys('o');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt('%inbox', ['%inbox'], false), 'prompt');
        key('Enter', {}, input);
        eq(echo(), t('notSpamTo'), 'told that it is reported');
        key('o', { altKey: true, code: 'KeyO' });
        eq(margs().slice(0, 3).join('|'), '%inbox|%inbox|', 'marks');
        eq(window.FX.notSpam.length, 0, 'nothing before x');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.notSpam.join(' '), 't01,t02', 'pressed once');
        eq(window.FX.moved.length + window.FX.acted.length + window.FX.inboxed.length, 0, 'nothing else');
        ok(rowGone('t01') && rowGone('t02') && !rowGone('t03'), 'the rows are gone');
        eq(checks(), 0, 'no checks left');
      },
    })),
    {
      name: 'folder: in %spam, without the Not spam button nothing is pressed and the mark stays',
      query: 'nospambtn=1',
      async run() {
        await openList('#spam');
        cursorTo(0);
        await refile('%inbox');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 9000, () => `failed (${echo()})`);
        eq(window.FX.notSpam.length + window.FX.acted.length, 0, 'nothing pressed');
        eq(tmarks()[0], 'o', 'the mark stays');
      },
    },
    {
      name: 'folder: in %trash o to a label takes the mail out, and O and F work',
      async run() {
        await openTrash();
        cursorTo(0);
        await refile(`%${LB().travel}`);
        eq(echo(), t('refileTo', `%${LB().travel}`), 'o');
        await refile(`%${LB().work}`, 'O');
        eq(tmarks().slice(0, 2).join(''), 'oO', 'marks');
        keys('x');
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(), `${LB().travel}:t01`, 'moved');
        ok(rowGone('t01') && !rowGone('t02'), 'only the moved one is gone');
        eq(window.FX.labelOps.join(), `${LB().work}:+:t02`, 'labelled');
        keys('F');
        await until(() => $('.exm-echo input'), 5000, () => `F (${echo()})`);
      },
    },
    ...['#drafts', ...['in:anywhere foo', 'label:trash', 'is:draft', 'in:bin', 'in:(inbox OR trash)', 'in:ゴミ箱', '-in:spam in:"trash"'].map((s) => `#search/${encodeURIComponent(s)}`), '#advanced-search/subset=trash'].map((hash) => ({
      name: `folder: o is refused before asking in ${hash}, where nothing can be refiled`,
      async run() {
        await openList(hash);
        const why = t('cannotMarkHere', hash.startsWith('#adv') ? '%advanced-search' : hash.startsWith('#search') ? `?${decodeURIComponent(hash.slice(8))}` : `%${hash.slice(1)}`);
        for (const k of ['o', 'd', 'm a m o']) {
          keys(k);
          eq(echo(), why, k);
          ok(!$('.exm-echo input'), `${k}: no prompt`);
        }
        keys('m u e');
        eq(echo(), t('archiveNotHere'), 'e');
        ok(tmarks().every((m) => !m.trim()), 'no marks');
      },
    })),
    ...['#spam', '#scheduled'].map((hash) => ({
      name: `folder: what may delete forever or is not known stays refused in ${hash}`,
      async run() {
        await openList(hash);
        for (const [v, k] of [['%all', 'archiveNotHere'], ['%inbox', 'inboxNotHere'], [`%${LB().work}`, 'labelRefileRefused']]) {
          if (hash === '#spam' && v === '%inbox') continue; // 「迷惑メールではない」で戻せる
          await refile(v);
          eq(echo(), t(hash === '#spam' ? 'spamMarks' : k), v);
        }
        if (hash === '#spam') {
          keys('d');
          eq(echo(), t('spamMarks'), 'd');
          for (const v of ['%trash', '%sent', '%category/social']) {
            await refile(v);
            eq(echo(), t('spamMarks'), `o ${v}`);
          }
        }
        ok(tmarks().every((m) => !m.trim()), 'no marks');
        keys('O');
        await until(() => $('.exm-echo input'), 1000, 'O asks a label');
      },
    })),
    {
      name: 'restore: the name Gmail shows for the inbox works too, and M-o restores without asking',
      async run() {
        await openTrash();
        await refile(inboxName());
        eq(echo(), t('refileTo', '%inbox'), 'name');
        key('o', { altKey: true, code: 'KeyO' });
        eq(echo(), t('refileTo', '%inbox'), 'M-o');
        eq(tmarks().slice(0, 3).map((m) => m.trim()).join(), 'o,o,', 'marks');
      },
    },
    {
      name: 'restore: two menu items named like the inbox move nothing',
      query: 'inboxtwin=1',
      async run() {
        await openTrash();
        await refile('%inbox');
        keys('x');
        await until(() => $('.exm-echo').classList.contains('exm-warn'), 8000, () => `warn (${echo()})`);
        ok(echo().includes(t('inboxMissing')), echo());
        eq(window.FX.moved.length, 0, 'nothing moved');
        eq(tmarks()[0], 'o', 'mark stays');
      },
    },
    {
      name: 'restore: works on the second page of the trash',
      async run() {
        location.hash = '#trash/p2';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%trash'), 2000, 'trash');
        await refile('%inbox');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(' '), `${inboxName()}:t01`, 'moved');
      },
    },
    {
      name: 'restore: without the split view, x goes back to the list and restores the open mail',
      query: 'nosplit=1',
      async run() {
        await openTrash();
        keys('SPC');
        await shownAt(0);
        await refile('%inbox');
        await shownAt(1);
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(' '), `${inboxName()}:t01`, 'moved');
      },
    },
    {
      name: 'restore: C-g while the row is going away keeps the count right',
      query: 'slow=600',
      async run() {
        await openTrash();
        await refile('%inbox');
        keys('x');
        await until(() => window.FX.moved.length, 5000, 'moved');
        key('g', { ctrlKey: true, code: 'KeyG' });
        await until(() => rowGone('t01') && !tmarks().includes('o'), 5000, 'gone, no mark left');
      },
    },
    {
      name: 'restore: waits for the inbox that comes late in the menu, and narrows the items down',
      query: 'lateinbox=600',
      async run() {
        await openTrash();
        await refile('%inbox');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, () => `exec (${echo()})`);
        eq(window.FX.moved.join(' '), `${inboxName()}:t01`, 'moved');
        eq(window.FX.downs, 0, 'no walk down the whole menu');
      },
    },
    {
      name: 'restore: a row that Gmail takes away only after 5 seconds is not a failure',
      query: 'slow=5000',
      async run() {
        await openTrash();
        await refile('%inbox');
        keys('x');
        await until(() => echo().includes(t('done')), 9000, () => `exec (${echo()})`);
        ok(!tmarks().includes('o'), 'no mark left');
      },
    },
    {
      name: 'restore: without the inbox in the menu nothing is moved or created, and the mark stays',
      query: 'noinbox=1&inboxlabel=1',
      async run() {
        await openTrash();
        await refile('%inbox');
        keys('x');
        await until(() => $('.exm-echo').classList.contains('exm-warn'), 8000, () => `warn (${echo()})`);
        ok(echo().includes(t('inboxMissing')), echo());
        eq(window.FX.moved.length + window.FX.created.length + window.FX.dialogs, 0, 'nothing done');
        eq(tmarks()[0], 'o', 'mark stays');
        eq(checks(), 0, 'no checks left');
      },
    },
    {
      name: 'restore: x after moving to another folder by the browser restores nothing',
      async run() {
        await openTrash();
        await refile('%inbox');
        history.replaceState(null, '', '#inbox'); // 画面が読み直される前に x
        keys('x');
        await sleep(1500);
        eq(window.FX.moved.length, 0, 'nothing moved');
      },
    },
    {
      name: 'restore: the marked mail shown in the pane gives way to the next one',
      async run() {
        await openTrash();
        keys('SPC');
        await shownAt(0);
        await refile('%inbox');
        await shownAt(1);
      },
    },
    {
      name: 'unread: text kept for a mail does not come back after another mail was shown',
      async run() {
        const buf = $('.exm-message-buf');
        keys('SPC');
        await until(() => buf.querySelector('.exm-hdr'), 3000, 'shown');
        await sleep(300);
        const was = buf.textContent;
        keys('!');
        keys('j SPC'); // Gmail が閉じる前に、別のメールを開く
        await until(() => buf.textContent !== was && buf.querySelector('.exm-hdr'), 3000, 'the other mail');
        await sleep(300);
        keys('k SPC');
        await until(() => buf.textContent === was, 3000, 'the first mail again');
        await sleep(300);
        $('.thread').replaceChildren(); // Gmail の側で閉じた
        await until(() => buf.textContent.includes(t('noThread')), 3000, 'old text is not shown');
      },
    },
    {
      name: 'unread: after !, . loads the whole of a clipped message without opening it',
      query: 'clip=1',
      async run() {
        await showThenUnread();
        const buf = $('.exm-message-buf');
        ok(buf.textContent.includes(t('clippedHint').trim()), 'clipped');
        keys('.');
        await until(() => buf.textContent.includes('END-MARK'), 4000, () => `whole text (${echo()})`);
        eq(window.FX.opened, 1, 'not opened again');
        ok(shownRow().unread, 'still unread');
      },
    },
    ...['SPC', 'RET'].map((k) => ({
      name: `unread: after !, going back from the key list with ${k} shows the kept text without opening it`,
      async run() {
        await showThenUnread();
        const buf = $('.exm-message-buf');
        const was = buf.textContent;
        keys('?');
        await sleep(100);
        buf.scrollTop = buf.scrollHeight;
        await sleep(100);
        if (k === 'RET') key('Enter');
        else keys('SPC');
        await until(() => buf.textContent === was, 3000, 'the mail');
        await sleep(300);
        eq(window.FX.opened, 1, 'not opened again');
        ok(shownRow().unread, 'still unread');
        ok($('.exm-summary-buf .exm-cur').classList.contains('exm-shown'), 'shown row');
      },
    })),
    {
      name: 'help: going back to the mail shows it from the top, not at the place of the key list',
      async run() {
        const buf = $('.exm-message-buf');
        buf.style.maxHeight = '60px';
        keys('SPC');
        await until(() => buf.querySelector('.exm-hdr'), 3000, 'shown');
        await sleep(300);
        keys('?');
        await sleep(100);
        buf.scrollTop = buf.scrollHeight;
        await sleep(100);
        keys('SPC');
        await until(() => $('.exm-summary-buf .exm-shown'), 3000, 'the mail');
        await sleep(300);
        ok(buf.scrollHeight > buf.clientHeight, 'long enough');
        eq(buf.scrollTop, 0, 'from the top');
      },
    },
    {
      name: 'unread: ! on another row leaves the open mail alone',
      async run() {
        const buf = $('.exm-message-buf');
        keys('SPC');
        await until(() => buf.querySelector('.exm-hdr'), 3000, 'shown');
        await sleep(300);
        const was = buf.textContent;
        keys('j');
        keys('!');
        await sleep(600);
        eq(buf.textContent, was, 'same mail');
      },
    },
    {
      name: 'reply: C-u a replies to all',
      async run() {
        keys('SPC');
        await sleep(300);
        key('u', { ctrlKey: true });
        keys('a');
        await until(() => ta(), 5000, 'draft');
        eq(window.FX.lastReply, window.FX.lang === 'ja' ? '全員に返信' : 'Reply all', 'button');
        ok(!/^> /m.test(ta().value), 'no quote lines');
      },
    },
    ...['', 'lang=en', 'dw=1'].map((query) => ({
      name: `reply: C-u A replies to all with citation${query ? ` (${query})` : ''}`,
      query,
      async run() {
        keys('SPC');
        await sleep(300);
        key('u', { ctrlKey: true });
        key('Shift', { shiftKey: true });
        key('A', { shiftKey: true, code: 'KeyA' });
        const area = query === 'dw=1' ? await winReady() : await until(() => ta(), 5000, 'draft');
        eq(window.FX.lastReply, window.FX.lang === 'ja' ? '全員に返信' : 'Reply all', 'button');
        ok(/^> /m.test(area.value), 'quote lines');
      },
    })),
    {
      name: 'draft: C-c C-k asks yes or no again, then discards',
      async run() {
        const area = await newDraft();
        area.focus();
        key('c', { ctrlKey: true }, area);
        key('k', { ctrlKey: true }, area);
        let input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = 'maybe';
        key('Enter', {}, input);
        input = await until(() => $('.exm-echo input'), 2000, 'asked again');
        ok(echo().includes(t('answerYesNo')), 'hint');
        input.value = 'yes';
        key('Enter', {}, input);
        await until(() => !ta(), 2000, 'closed');
        eq(window.FX.discarded, 1, 'discarded');
      },
    },
    {
      name: 'draft: saving after Gmail closed the compose window warns and keeps the text',
      async run() {
        const area = await newDraft();
        area.value += 'keep me';
        area.dispatchEvent(new Event('input'));
        $('[role="dialog"].compose').remove();
        area.focus();
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await sleep(200);
        eq(echo(), t('composeGone'), 'echo');
        ok(ta()?.value.includes('keep me'), 'text kept');
      },
    },
    {
      name: 'draft: . finishing while drafting keeps the draft buffer',
      query: 'clip=1&clipdelay=1200',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf').textContent.includes(t('clippedHint').trim()), 3000, 'hint');
        keys('.');
        await newDraft();
        await sleep(1800);
        ok(ta()?.isConnected, 'draft buffer kept');
        ok(html.classList.contains('exm-drafting'), 'drafting');
      },
    },
    {
      name: 'draft: keys while focus left the draft go back to the draft',
      async run() {
        await newDraft();
        $('#exm').focus();
        for (const k of ['n', ' ', '?', 'M']) keys(k === ' ' ? 'SPC' : k);
        await sleep(100);
        ok(ta()?.isConnected, 'draft buffer kept');
        eq(document.activeElement, ta(), 'focus back in the draft');
      },
    },
    {
      name: 'draft: saving during address completion waits for it',
      async run() {
        const area = await newDraft('al');
        area.focus();
        area.setSelectionRange(6, 6);
        key('Tab', {}, area);
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await sleep(50);
        ok(!echo().includes(t('pushMismatch')), `echo: ${echo()}`);
        eq(echo(), t('draftBusy'), 'busy');
      },
    },
    {
      name: 'keys: C-g quits the minibuffer by the letter, not the key position',
      async run() {
        keys('g');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        key('g', { ctrlKey: true, code: 'KeyI' }, input); // Dvorak などで g の位置が違う
        ok(!$('.exm-echo input'), 'closed');
        eq(echo(), t('quit'), 'echo');
      },
    },
    {
      name: 'draft: C-c followed by plain g is an undefined key',
      async run() {
        const area = await newDraft();
        area.focus();
        key('c', { ctrlKey: true }, area);
        key('g', {}, area);
        eq(echo(), t('undefinedKey', 'C-c g'), 'echo');
      },
    },

    // ---------- スヌーズ ----------
    ...['0900', '09:00', '9:00', '０９：００'].map((text) => ({
      name: `snooze: z ${text} snoozes the row until the next 9:00`,
      async run() {
        const id = window.FX.data.rows[0].id;
        keys('z');
        await snoozeAnswer(text);
        await until(() => window.FX.snoozed.length, 4000, 'snoozed');
        const s = window.FX.snoozed[0];
        eq(s.id, id, 'row');
        eq(s.date, gmailDate(nextAt(9, 0)), 'date');
        eq(s.time, '9:00', 'time');
        await until(() => !$('.exm-echo').classList.contains('exm-warn') && echo().includes('9:00'), 2000, `echo: ${echo()}`);
        eq(window.FX.acted.length, 0, 'no preset or other button');
      },
    })),
    {
      name: 'snooze: z with month/day and time',
      async run() {
        const d = new Date();
        d.setDate(d.getDate() + 1);
        keys('z');
        await snoozeAnswer(`${d.getMonth() + 1}/${d.getDate()} 2330`);
        await until(() => window.FX.snoozed.length, 4000, 'snoozed');
        eq(window.FX.snoozed[0].date, gmailDate(d), 'date');
        eq(window.FX.snoozed[0].time, '23:30', 'time');
      },
    },
    {
      name: 'snooze: a past time shows the error from Gmail and cancels',
      async run() {
        const d = new Date();
        const n = lines().length;
        keys('z');
        await snoozeAnswer(`${d.getMonth() + 1}/${d.getDate()} 0:00`);
        await until(() => window.FX.snoozeCancelled, 4000, 'cancelled');
        ok(echo().includes(window.FX.lang === 'ja' ? '無効な時間です' : 'Invalid time'), `echo: ${echo()}`);
        ok($('.exm-echo').classList.contains('exm-warn'), 'warn');
        eq(window.FX.snoozed.length, 0, 'not snoozed');
        ok(!$('[role="dialog"].uW2Fw-bHo'), 'dialog closed');
        eq(lines().length, n, 'row kept');
      },
    },
    {
      name: 'snooze: an unreadable time is refused before touching Gmail',
      async run() {
        keys('z');
        await snoozeAnswer('abc');
        eq(echo(), t('snoozeBadTime', 'abc'), 'echo');
        ok(!$('[role="menu"].brx'), 'no menu');
      },
    },
    {
      name: 'snooze: Tab shows how the time is read',
      async run() {
        keys('z');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = '0900';
        key('Tab', {}, input);
        ok(echo().includes('9:00'), `echo: ${echo()}`);
        eq(input.value, '0900', 'input kept');
      },
    },
    {
      name: 'snooze: Z marks the row and x snoozes it',
      async run() {
        keys('Z');
        await snoozeAnswer('0900');
        eq(tmarks()[0], 'z', 'mark');
        eq(window.FX.snoozed.length, 0, 'not yet');
        keys('x');
        await until(() => window.FX.snoozed.length, 4000, 'snoozed');
        eq(window.FX.snoozed[0].time, '9:00', 'time');
      },
    },
    {
      name: 'snooze: m z turns * lines into z',
      async run() {
        keys('* *');
        keys('m z');
        await snoozeAnswer('1830');
        eq(tmarks().filter((m) => m === 'z').length, 2, 'two z');
        keys('x');
        await until(() => window.FX.snoozed.length === 2, 6000, 'snoozed two');
        ok(window.FX.snoozed.every((s) => s.time === '18:30'), 'time');
      },
    },
    {
      name: 'snooze: refused in %trash, %spam, %drafts and %scheduled',
      async run() {
        for (const hash of ['#trash', '#spam', '#drafts', '#scheduled']) {
          await openList(hash);
          keys('z');
          eq(echo(), t('snoozeNotHere'), hash);
          ok(!$('.exm-echo input'), 'no prompt');
        }
      },
    },
    {
      name: 'snooze: English Gmail gets its own date and time format',
      query: 'lang=en',
      async run() {
        keys('z');
        await snoozeAnswer('0900');
        await until(() => window.FX.snoozed.length, 4000, 'snoozed');
        eq(window.FX.snoozed[0].date, gmailDate(nextAt(9, 0)), 'date');
        eq(window.FX.snoozed[0].time, '9:00 AM', 'time');
      },
    },

    // ---------- キーの一覧の絞り込みと、Gmail の設定 (C-O) ----------
    {
      name: 'helpwin: the filter box narrows the rows',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        await sleep(50);
        const doc = f.contentDocument;
        const input = doc.querySelector('input.exm-filter');
        ok(input, 'filter box');
        const rows = () => [...doc.querySelectorAll('tr')].filter((tr) => !tr.hidden);
        const keyRows = () => rows().filter((tr) => tr.querySelector('td.k'));
        const all = keyRows().length;
        const type = (v) => {
          input.value = v;
          input.dispatchEvent(new f.contentWindow.Event('input'));
        };
        type('c-c');
        ok(keyRows().length > 1 && keyRows().length < all, `rows: ${keyRows().length}`);
        ok(keyRows().every((tr) => tr.textContent.toLowerCase().includes('c-c')), 'only C-c rows');
        ok(rows().some((tr) => tr.textContent === t('helpSec_draft')), 'draft section shown');
        ok(!rows().some((tr) => tr.textContent === t('helpSec_view')), 'view section hidden');
        type(t('help_snooze').slice(0, 4));
        ok(keyRows().some((tr) => [...tr.querySelectorAll('.exm-kc')].map((e) => e.textContent).join('|') === 'z|Z'), 'by description');
        type('nothing-matches-this');
        eq(keyRows().length, 0, 'none');
        ok(!doc.querySelector('.exm-nomatch').hidden, 'no match note');
        eq(doc.querySelector('.exm-nomatch').textContent, t('helpNoMatch'), 'note text');
        input.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        eq(input.value, '', 'Escape clears');
        eq(keyRows().length, all, 'all rows back');
        ok(doc.querySelector('.exm-nomatch').hidden, 'note hidden');
      },
    },
    {
      name: 'helpwin: C-g in the filter box clears it and then leaves it',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        const input = await until(() => f.contentDocument.querySelector('input.exm-filter'), 2000, 'filter box');
        const quit = () => {
          const e = new f.contentWindow.KeyboardEvent('keydown', { key: 'g', code: 'KeyG', ctrlKey: true, bubbles: true, cancelable: true });
          input.dispatchEvent(e);
          ok(e.defaultPrevented, 'not the search of Chrome');
        };
        input.focus();
        input.value = 'x';
        quit();
        eq(input.value, '', 'cleared');
        eq(f.contentDocument.activeElement, input, 'still in the box');
        quit();
        ok(f.contentDocument.activeElement !== input, 'left');
      },
    },
    ...['Enter', 'Escape'].map((k) => ({
      name: `helpwin: ${k} in the filter box goes back to the draft on the screen`,
      query: 'pip=1',
      async run() {
        const area = await newDraft();
        area.focus();
        area.setSelectionRange(2, 2);
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' }, area);
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        const input = await until(() => f.contentDocument.querySelector('input.exm-filter'), 2000, 'filter box');
        await until(() => document.activeElement === f, 1000, 'focus in the window');
        let focused = 0;
        const orig = window.focus;
        window.focus = () => focused++;
        try {
          input.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        } finally {
          window.focus = orig;
        }
        eq(focused, 1, 'the tab of Gmail');
        eq(document.activeElement, area, 'the draft');
        eq(area.selectionStart, 2, 'the place in it');
        ok($('iframe.fake-pip'), 'the window stays');
      },
    })),
    {
      name: 'helpwin: the fallback page starts in the filter box, and Enter leaves it',
      async run() {
        const f = window.FX.el('iframe', { src: '/helppage.html' });
        document.body.append(f);
        const input = await until(() => f.contentDocument?.querySelector('input.exm-filter'), 3000, 'filter box');
        eq(f.contentDocument.activeElement, input, 'focus');
        input.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        ok(f.contentDocument.activeElement !== input, 'left');
      },
    },
    {
      name: 'helpwin: typing in the filter box stays in the window',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        await sleep(50);
        const input = f.contentDocument.querySelector('input.exm-filter');
        const before = $('.exm-summary-buf .exm-cur').dataset.i;
        let focused = 0;
        const orig = window.focus;
        window.focus = () => focused++;
        try {
          for (const k of ['j', 'd', 'x']) {
            const e = new f.contentWindow.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
            input.dispatchEvent(e);
            ok(!e.defaultPrevented, `${k} not prevented`);
          }
        } finally {
          window.focus = orig;
        }
        eq(focused, 0, 'focus not taken');
        eq($('.exm-summary-buf .exm-cur').dataset.i, before, 'cursor not moved');
        ok(!$$('.exm-summary-buf .exm-tmark').some((e) => e.textContent === 'd'), 'no mark');
      },
    },
    {
      name: 'helpwin: the filter box has the focus when the window opens',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        const input = await until(() => f.contentDocument.querySelector('input.exm-filter'), 2000, 'filter box');
        await until(() => f.contentDocument.activeElement === input, 1000, 'focus');
        // 描き直しても、欄から抜けた後にフォーカスを取り戻さない
        input.blur();
        for (const fn of window.FX.changeListeners) fn({ draftBuffer: { newValue: false } }, 'sync');
        ok(!f.contentDocument.activeElement?.matches('input'), 'focus not taken again');
      },
    },
    {
      name: 'helpwin: Enter, or Escape in an empty box, leaves the filter box so that keys drive the screen again',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        const doc = f.contentDocument;
        const input = await until(() => doc.querySelector('input.exm-filter'), 2000, 'filter box');
        const press = (k, init = {}) => (doc.activeElement || doc.body).dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
        input.focus();
        input.value = 'c-c';
        input.dispatchEvent(new f.contentWindow.Event('input'));
        // 変換中の Enter と Escape は、変換のもの
        press('Enter', { isComposing: true });
        press('Escape', { isComposing: true });
        eq(doc.activeElement, input, 'still in the box while composing');
        eq(input.value, 'c-c', 'text kept while composing');
        press('Enter');
        ok(doc.activeElement !== input, 'Enter leaves the box');
        eq(input.value, 'c-c', 'Enter keeps the filter');
        const before = $('.exm-summary-buf .exm-cur').dataset.i;
        press('j');
        ok($('.exm-summary-buf .exm-cur').dataset.i !== before, 'j moves the cursor');
        input.focus();
        press('Escape');
        eq(input.value, '', 'the first Escape clears');
        eq(doc.activeElement, input, 'the first Escape stays');
        press('Escape');
        ok(doc.activeElement !== input, 'the second Escape leaves');
      },
    },
    {
      name: 'helpwin: the fallback page has the filter box too',
      async run() {
        const f = window.FX.el('iframe', { src: '/helppage.html' });
        document.body.append(f);
        const input = await until(() => f.contentDocument?.querySelector('input.exm-filter'), 3000, 'filter box');
        input.value = 'C-x';
        input.dispatchEvent(new f.contentWindow.Event('input'));
        const shown = [...f.contentDocument.querySelectorAll('tr')].filter((tr) => !tr.hidden && tr.querySelector('td.k'));
        ok(shown.length && shown.every((tr) => tr.textContent.toLowerCase().includes('c-x')), 'filtered');
      },
    },
    {
      name: 'keys: C-O hides the screen and opens the Gmail settings',
      async run() {
        key('O', { ctrlKey: true, shiftKey: true, code: 'KeyO' });
        await until(() => !html.classList.contains('exm-on'), 2000, 'hidden');
        eq(location.hash, '#settings/general', 'hash');
        // また表示すると、設定の前の一覧に戻る
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => html.classList.contains('exm-on'), 2000, 'shown');
        await until(() => !location.hash.startsWith('#settings'), 2000, `back to the list: ${location.hash}`);
      },
    },
    {
      name: 'keys: C-o without Shift does not open the Gmail settings',
      async run() {
        key('O', { ctrlKey: true, code: 'KeyO' }); // CapsLock がオンのときの Ctrl+o
        key('o', { ctrlKey: true, code: 'KeyO' });
        await sleep(200);
        ok(html.classList.contains('exm-on'), 'still shown');
        ok(!location.hash.startsWith('#settings'), 'no settings');
      },
    },

    ...[['ja', 'Gmail のデスクトップ通知を有効にしてください。'], ['en', 'Enable desktop notifications for Gmail.']].map(([lang, text]) => ({
      name: `toast: the desktop notification request tells how to enable it (${lang})`,
      query: `lang=${lang}`,
      async run() {
        document.body.append(window.FX.el('div', { class: 'bAq', text }));
        await until(() => echo().includes(text), 2000, 'mirrored');
        ok(echo().includes(t('desktopNotifyHint')), `echo: ${echo()}`);
      },
    })),
    {
      name: 'toast: other Gmail notices get no notification hint',
      async run() {
        document.body.append(window.FX.el('div', { class: 'bAq', text: 'スレッドをゴミ箱に移動しました。' }));
        await until(() => echo().includes('ゴミ箱'), 2000, 'mirrored');
        ok(!echo().includes(t('desktopNotifyHint')), `echo: ${echo()}`);
      },
    },

    {
      name: 'keys: leaving the Gmail settings opened by C-O (Cancel) shows the screen again',
      async run() {
        location.hash = '#sent';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%sent'), 2000, 'list');
        key('O', { ctrlKey: true, shiftKey: true, code: 'KeyO' });
        await until(() => location.hash === '#settings/general', 2000, 'settings');
        ok(!html.classList.contains('exm-on'), 'hidden');
        // Gmail の設定の「キャンセル」は、設定を開く前の一覧に戻る
        location.hash = '#sent';
        await until(() => html.classList.contains('exm-on'), 2000, 'shown again');
        eq(location.hash, '#sent', 'hash');
      },
    },
    {
      name: 'keys: moving between settings tabs keeps the Gmail settings shown',
      async run() {
        key('O', { ctrlKey: true, shiftKey: true, code: 'KeyO' });
        await until(() => location.hash === '#settings/general', 2000, 'settings');
        location.hash = '#settings/labels';
        await sleep(300);
        ok(!html.classList.contains('exm-on'), 'still hidden');
      },
    },
    {
      name: 'keys: the screen hidden with ` stays hidden when leaving the settings',
      async run() {
        keys('`');
        await until(() => !html.classList.contains('exm-on'), 2000, 'hidden');
        location.hash = '#settings/general';
        await sleep(100);
        location.hash = '#inbox';
        await sleep(300);
        ok(!html.classList.contains('exm-on'), 'still hidden');
      },
    },
    {
      name: 'start: Gmail opened on its settings waits until the settings are left',
      query: 'hash=%23settings%2Fgeneral',
      async run() {
        await sleep(300);
        ok(!html.classList.contains('exm-on'), 'hidden on the settings');
        eq(location.hash, '#settings/general', 'settings kept');
        location.hash = '#inbox';
        await until(() => html.classList.contains('exm-on'), 2000, 'shown after leaving');
      },
    },

    // ---------- 4 回目のレビュー ----------
    {
      name: 'helpwin: C-? in the filter box closes the window',
      query: 'pip=1',
      async run() {
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const f = await until(() => $('iframe.fake-pip'), 2000, 'window');
        await sleep(50);
        const input = f.contentDocument.querySelector('input.exm-filter');
        input.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: '?', code: 'Slash', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
        await until(() => !$('iframe.fake-pip'), 2000, 'closed');
        eq(echo(), t('helpWindowClosed'), 'echo');
      },
    },
    {
      name: 'snooze: x waits for a failed dialog to close before the next line',
      query: 'snoozeclose=400',
      async run() {
        const d = new Date();
        keys('Z');
        await snoozeAnswer(`${d.getMonth() + 1}/${d.getDate()} 0:00`);
        keys('Z');
        await snoozeAnswer('0900');
        eq(tmarks().slice(0, 2).join(''), 'zz', 'marks');
        keys('x');
        await until(() => window.FX.snoozed.length, 8000, 'second snoozed');
        eq(window.FX.snoozed[0].id, window.FX.data.rows[1].id, 'second line');
        eq(window.FX.snoozed.length, 1, 'only one');
      },
    },
    {
      name: 'snooze: Gmail filling tomorrow as the first date still gets its format',
      query: 'lang=en&pickdefault=tomorrow',
      async run() {
        keys('z');
        await snoozeAnswer('0900');
        await until(() => window.FX.snoozed.length, 4000, 'snoozed');
        eq(window.FX.snoozed[0].date, gmailDate(nextAt(9, 0)), 'date');
      },
    },
    {
      name: 'snooze: a date in another month is not taken for an error',
      async run() {
        const d = new Date();
        const next = new Date(d.getFullYear(), d.getMonth() + 1, 5);
        keys('z');
        await snoozeAnswer(`${next.getMonth() + 1}/5 0900`);
        await until(() => window.FX.snoozed.length || $('.exm-echo').classList.contains('exm-warn'), 4000, 'done');
        eq(window.FX.snoozed.length, 1, `snoozed (echo: ${echo()})`);
        eq(window.FX.snoozed[0].date, gmailDate(next), 'date');
      },
    },
    {
      name: 'snooze: date and time need a space between them',
      async run() {
        keys('z');
        await snoozeAnswer('12/240900');
        eq(echo(), t('snoozeBadTime', '12/240900'), 'echo');
      },
    },
    {
      name: 'marks: z lines are colored',
      async run() {
        const subj = () => $('.exm-summary-buf [data-i="0"] .exm-subj');
        const before = getComputedStyle(subj()).color;
        keys('Z');
        await snoozeAnswer('0900');
        ok($('.exm-summary-buf [data-i="0"]').classList.contains('exm-m-z'), 'class');
        ok(getComputedStyle(subj()).color !== before, 'color');
      },
    },
    {
      name: 'marks: U can remove z marks',
      async run() {
        ok(t('promptUnmark').includes('z'), 'prompt mentions z');
        keys('Z');
        await snoozeAnswer('0900');
        keys('U');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = 'z';
        key('Enter', {}, input);
        ok(!tmarks().includes('z'), 'z removed');
      },
    },
    {
      name: 'marks: z in the trash is refused, e and d tell what works there',
      async run() {
        location.hash = '#trash';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%trash'), 2000, 'list');
        keys('z');
        eq(echo(), t('snoozeNotHere'), 'z');
        keys('e');
        eq(echo(), t('trashMarks'), 'e');
        keys('d');
        eq(echo(), t('trashMarks'), 'd');
      },
    },
    {
      name: 'marks: Z on a line already marked d does not ask the time',
      async run() {
        keys('d');
        keys('k');
        keys('Z');
        eq(echo(), t('alreadyMarked', 'd'), 'echo');
        ok(!$('.exm-echo input'), 'no prompt');
      },
    },

    // ---------- 5 回目のレビュー ----------
    {
      name: 'snooze: giving up without a Cancel button does not wait for the dialog',
      query: 'nocancel=1',
      async run() {
        const d = new Date();
        keys('z');
        await snoozeAnswer(`${d.getMonth() + 1}/${d.getDate()} 0:00`);
        const start = Date.now();
        await until(() => $('.exm-echo').classList.contains('exm-warn'), 5000, 'warn');
        ok(Date.now() - start < 1500, `took ${Date.now() - start} ms`);
        eq(window.FX.snoozed.length, 0, 'not snoozed');
      },
    },

    // ---------- メッセージの Date: に曜日 ----------
    ...['ja', 'en'].map((lang) => ({
      name: `message: the Date header shows the weekday in English (${lang})`,
      query: `lang=${lang}`,
      async run() {
        keys('SPC');
        await until(() => $$('.exm-message-buf .exm-hdr').length, 3000, 'message');
        const r = window.FX.data.rows[0];
        const th = window.FX.data.threads[r.thread];
        const [mo, d, hh, mm] = (th ? th.messages[0] : r).at;
        const at = new Date(2026, mo - 1, d, hh, mm);
        const off = -at.getTimezoneOffset();
        const tz = `${off < 0 ? '-' : '+'}${String(Math.floor(Math.abs(off) / 60)).padStart(2, '0')}${String(Math.abs(off) % 60).padStart(2, '0')}`;
        const want = `Date: ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getDay()]}, ${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mo - 1]} 2026 ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${tz}`;
        const got = $$('.exm-message-buf .exm-hdr').map((e) => e.textContent).find((s) => s.startsWith('Date: '));
        eq(got, want, 'Date');
      },
    })),

    // ---------- キーマップ (Emacs と同じ木) ----------
    {
      name: 'keymap: every bound command is in the key list, and every listed command is bound',
      async run() {
        const bound = new Set();
        const walk = (map) => Object.values(map).forEach((v) => (typeof v === 'object' ? walk(v) : bound.add(v)));
        Object.values(window.EXM_KEYMAP).forEach(walk);
        const listed = new Set(window.EXM_HELP_CMDS.flatMap(([, cmds]) => (cmds || []).filter((c) => typeof c === 'string')));
        for (const c of bound) if (!['quit', 'ignore'].includes(c)) ok(listed.has(c), `${c} is not in the key list`);
        for (const c of listed) ok(bound.has(c), `${c} has no key`);
      },
    },
    {
      name: 'keymap: C-u gives a count (C-u 3 j, C-u j is 4)',
      async run() {
        const row = () => Number($('.exm-summary-buf .exm-cur').dataset.i);
        const start = row();
        key('u', { ctrlKey: true });
        keys('3');
        eq(echo(), 'C-u 3-', 'echo');
        keys('j');
        eq(row(), start + 3, 'C-u 3 j');
        key('u', { ctrlKey: true });
        keys('k');
        eq(row(), Math.max(0, start - 1), 'C-u k moves up 4');
        key('u', { ctrlKey: true });
        key('u', { ctrlKey: true });
        eq(echo(), 'C-u C-u-', 'C-u C-u');
        key('g', { ctrlKey: true });
        eq(echo(), t('quit'), 'C-g cancels the argument');
        keys('j');
        eq(row(), Math.max(0, start - 1) + 1, 'plain j after C-g moves 1');
      },
    },
    {
      name: 'keymap: a draft prefix left pending is dropped when the screen is hidden and shown',
      async run() {
        await newDraft();
        key('c', { ctrlKey: true }, ta());
        eq(echo(), 'C-c-', 'waiting');
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => !html.classList.contains('exm-on'), 3000, 'hidden');
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => html.classList.contains('exm-on') && ta()?.isConnected, 3000, 'shown');
        await sleep(300);
        const e = key('a', {}, ta());
        ok(!e.defaultPrevented, 'a is typed, not C-c a');
        ok(!echo().includes('C-c'), `echo: ${echo()}`);
      },
    },
    {
      name: 'keymap: Shift+Tab switches the pane like Tab',
      async run() {
        key('Tab', { shiftKey: true });
        keys('a');
        eq(echo(), t('summaryOnly'), 'now in the folder pane');
        key('Tab', { shiftKey: true });
        keys('j');
        eq(echo(), '', 'back in the summary');
      },
    },
    {
      name: 'keymap: C-u after digits ends the number (C-u 3 C-u j moves 3)',
      async run() {
        const row = () => Number($('.exm-summary-buf .exm-cur').dataset.i);
        const start = row();
        key('u', { ctrlKey: true });
        keys('3');
        key('u', { ctrlKey: true });
        eq(echo(), 'C-u 3 C-u-', 'echo');
        keys('j');
        eq(row(), start + 3, 'still 3');
        key('u', { ctrlKey: true });
        keys('1');
        key('u', { ctrlKey: true });
        keys('5');
        eq(echo(), t('undefinedKey', 'C-u 1 C-u 5'), 'digits after the ending C-u are keys');
        eq(row(), start + 3, 'not moved');
      },
    },
    {
      name: 'keymap: the key list keeps the order of the keymap in each row',
      async run() {
        keys('?');
        eq(chipsOf(document, 'help_move'), 'j|k|n|p|↑|↓', 'move');
        eq(chipsOf(document, 'help_scroll'), 'Space|C-v|Backspace|S-Space|<|>', 'scroll');
        eq(chipsOf(document, 'help_reply'), 'a|A|C-u a|C-u A|f', 'reply');
        eq(chipsOf(document, 'help_folder'), 'q|Tab|S-Tab|g', 'folder');
      },
    },
    {
      name: 'keymap: undefined keys after a prefix, and C-g in the middle',
      async run() {
        keys('m');
        eq(echo(), 'm-', 'm-');
        keys('q');
        eq(echo(), t('undefinedKey', 'm q'), 'm q');
        key('x', { ctrlKey: true });
        key('g', { ctrlKey: true });
        eq(echo(), t('quit'), 'C-x C-g');
        key('x', { ctrlKey: true });
        key('k', { ctrlKey: true });
        eq(echo(), t('undefinedKey', 'C-x C-k'), 'C-x C-k');
        keys('j'); // 続きを待っていないので、ふつうに動く
        eq(echo(), '', 'j after the undefined key');
      },
    },

    // ---------- 表示中の行の色と、ブラウザの Ctrl キー ----------
    {
      name: 'summary: the shown line is not highlighted while drafting',
      async run() {
        keys('SPC');
        await until(() => $('.exm-summary-buf .exm-shown'), 2000, 'shown');
        keys('j j');
        await newDraft();
        ok(!$('.exm-summary-buf .exm-shown'), 'no shown line while drafting');
      },
    },
    {
      name: 'summary: the shown line is not highlighted in help',
      async run() {
        keys('SPC');
        await until(() => $('.exm-summary-buf .exm-shown'), 2000, 'shown');
        keys('?');
        ok(!$('.exm-summary-buf .exm-shown'), 'no shown line in help');
        key('Enter'); // 表示し直すと、また色が付く
        await until(() => $('.exm-summary-buf .exm-shown'), 2000, 'shown again');
      },
    },
    ...['u', 's', 'p', 'o', 'd', 'h', 'j'].map((k) => ({
      name: `keys: C-${k} does not reach the browser (summary and draft)`,
      async run() {
        const e1 = key(k, { ctrlKey: true, code: `Key${k.toUpperCase()}` });
        ok(e1.defaultPrevented, 'summary');
        if (k !== 'u') eq(echo(), t('undefinedKey', `C-${k}`), 'echo');
        key('g', { ctrlKey: true });
        const area = await newDraft();
        const e2 = key(k, { ctrlKey: true, code: `Key${k.toUpperCase()}` }, area);
        ok(e2.defaultPrevented, 'draft');
        eq(echo(), t('undefinedKey', `C-${k}`), 'draft echo');
      },
    })),
    {
      name: 'keys: editing keys in the draft still work (C-a C-c C-v are not blocked)',
      async run() {
        const area = await newDraft();
        for (const k of ['a', 'v', 'z']) ok(!key(k, { ctrlKey: true }, area).defaultPrevented, `C-${k}`);
      },
    },

    // ---------- 下書きの専用ウィンドウ (draft.js、draft-link.js) ----------
    {
      name: 'default: drafts open in their own window, and the key list has the editing keys',
      query: 'dw=default',
      async run() {
        keys('?');
        eq(chipsOf(document, 'help_editKill'), 'C-k|M-d|M-Backspace|C-w', 'editing keys');
        keys('w');
        const area = await winReady();
        ok(!ta(), 'not on the screen');
        area.focus();
        area.setSelectionRange(0, 0);
        ok(key('n', { ctrlKey: true, code: 'KeyN' }, area).defaultPrevented, 'C-n is taken');
        eq(area.value.slice(0, area.selectionStart).split('\n').length, 2, 'next line');
      },
    },
    {
      name: 'default: when the window cannot be opened, the draft is written on the screen',
      query: 'dw=default&nowin=1',
      async run() {
        keys('w');
        await until(() => ta(), 9000, 'draft on the screen');
        eq(echo(), t('draftWindowFailed'), 'told');
      },
    },
    {
      name: 'default: the options show the window setting on, with the button for the clipboard, and ask nothing',
      async run() {
        const o = await optionsPage({}, { grant: false });
        await until(() => !o.doc.getElementById('clipboard').hidden, 1000, 'button');
        ok(o.doc.getElementById('draftWindow').checked, 'on');
        eq(o.log.length, 0, 'nothing asked by itself');
      },
    },
    {
      name: 'win: C-y without the clipboard permission tells once how to paste from other apps',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|one two`);
        const doc = W().document;
        const real = doc.execCommand.bind(doc);
        let allowed = false;
        doc.execCommand = (cmd, ...rest) => (cmd === 'paste' ? allowed : real(cmd, ...rest));
        M('d', area);
        C('y', area);
        eq(area.value.slice(HEAD.length), 'one two', 'yanked');
        eq(wecho(), t('yankNoClipboard'), 'told');
        C('a', area);
        C('y', area);
        ok(wecho() !== t('yankNoClipboard'), 'only once');
      },
    },
    {
      name: 'fix3: blank lines of the Gmail body are counted as they look, also before a signature',
      async run() {
        const html = window.FX.composeHtml;
        window.FX.composeHtml = (ed) => {
          const el = window.FX.el;
          const p = (...a) => el('p', {}, ...a);
          ed.style.whiteSpace = 'normal';
          ed.replaceChildren(
            el('div', { text: 'one' }), el('div', {}, el('br')), el('div', {}, 'two', el('br')), el('div', {}, el('div', { text: ' three  x\n y ' })),
            p('para'), p('next'),
            el('div', { style: 'display:none', text: 'hidden' }),
            el('div', {}, el('br')),
            el('span', { class: 'gmail_signature_prefix', text: '-- ' }), el('br'), el('div', { class: 'gmail_signature' }, el('a', { text: 'me@example.com' })),
          );
        };
        try {
          keys('w');
          await until(() => ta(), 3000, 'draft');
          const text = ta().value;
          eq(text.slice(text.indexOf(SEP) + SEP.length + 1).trimEnd(), 'one\n\ntwo\nthree x y\n\npara\n\nnext\n\n\n--\nme@example.com', 'as it looks');
        } finally {
          window.FX.composeHtml = html;
        }
      },
    },
    {
      name: 'win: C-x C-s tells Gmail about a subject changed alone, so that it is saved',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const subj = $('.compose input[name=subjectbox]');
        const noticed = []; // Gmail は、本文の欄の input で保存を始める
        composeBody().addEventListener('input', () => noticed.push(subj.value));
        area.value = area.value.replace(/^Subject:.*$/m, 'Subject: only this');
        area.dispatchEvent(new Event('input', { bubbles: true }));
        C('x', area);
        C('s', area);
        await until(() => wecho() === t('draftSaved'), 3000, 'saved');
        eq(noticed.at(-1), 'only this', 'Gmail noticed');
        ok(document.activeElement !== subj, 'the focus is not left there');
      },
    },
    {
      name: 'pane: with the window setting off the draft stays on the screen and Emacs editing keys are the browser\'s',
      async run() {
        const area = await newDraft();
        area.focus();
        area.setSelectionRange(3, 3);
        ok(!window.FX.messages.some((m) => m.type === 'exm-draft-open'), 'no window asked for');
        for (const k of ['a', 'e', 'f', 'b', 'k', 'y', 'w', 'n']) ok(!key(k, { ctrlKey: true, code: `Key${k.toUpperCase()}` }, area).defaultPrevented, `C-${k}`);
        ok(!key('Process', { ctrlKey: true, code: 'KeyX' }, area).defaultPrevented, 'Process is not decoded in the tab');
        ok(!key(' ', { ctrlKey: true, code: 'Space' }, area).defaultPrevented, 'C-SPC');
        eq(area.selectionStart, 3, 'the cursor did not move');
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        ok(!e.defaultPrevented, 'leaving is not asked');
      },
    },
    {
      name: 'pane: two new recipients are both copied to Gmail',
      async run() {
        const area = await newDraft('a@example.com, b@example.com');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => echo() === t('draftSaved') || echo() === t('pushMismatch'), 4000, 'saved');
        eq(echo(), t('draftSaved'), 'result');
        eq(recipients().join(), 'a@example.com,b@example.com', 'recipients');
      },
    },
    {
      name: 'win: w opens the draft in its own window and the tab stays usable',
      query: 'dw=1',
      async run() {
        keys('w');
        const area = await winReady();
        ok(!ta(), 'no draft on the screen');
        ok(area.value.includes(SEP), 'draft text');
        eq(area.selectionStart, area.value.indexOf('\n'), 'cursor at the end of To:');
        eq(W().document.title, '*draft* - elecxmail', 'the subject is not in the title');
        eq(W().location.search.replace(/[0-9a-f-]{36}$/, 'KEY'), '?tab=1&key=KEY', 'only the tab and the key in the URL');
        ok($('.exm-message .exm-mode').textContent.includes(t('draftWindowMode')), 'mode line');
        ok(!$('.compose').contains(document.activeElement), 'focus is not left in the compose window');
        const cur = () => $('.exm-summary-buf .exm-cur').dataset.i;
        const before = cur();
        keys('j');
        ok(cur() !== before, 'the summary moves');
        keys('w');
        await until(() => window.FX.fronted.includes('win'), 1000, 'w brings the window to the front');
        eq(window.FX.wins.length, 1, 'one window');
      },
    },
    {
      name: 'win: w w while opening asks for one window, C-g stops and a late window is refused',
      query: 'dw=1',
      async run() {
        window.FX.wire = (who, m) => m.type === 'hello'; // つながらない
        keys('w');
        await until(() => window.FX.wins.length === 1, 4000, 'asked');
        keys('w');
        key('g', { ctrlKey: true });
        await until(() => echo() === t('quit') && !html.classList.contains('exm-drafting'), 2000, 'stopped');
        eq(window.FX.wins.length, 1, 'one window');
        await until(() => wta(), 2000, 'late window loaded');
        window.FX.wire = null;
        W().chrome.tabs.connect().postMessage({ type: 'hello', key: new URLSearchParams(W().location.search).get('key') });
        await sleep(200);
        ok(!ta() && wta().readOnly, 'the late window got no text');
        ok($('.compose'), 'the compose window is left in Gmail');
      },
    },
    {
      name: 'win: other keys and a second connection are rejected',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const good = new URLSearchParams(W().location.search).get('key');
        const first = W();
        const f1 = window.FX.wins[0];
        window.FX.openWindow('wrong');
        await winClosed(window.FX.wins[1]);
        window.FX.openWindow(good);
        await winClosed(window.FX.wins[2]);
        ok(!f1.closed, 'the first window stays');
        eq(first.document.querySelector('.exm-draft'), area, 'same draft');
      },
    },
    {
      name: 'win: C-x C-s copies to Gmail, keeps the window and takes the focus out of the compose window',
      query: 'dw=1',
      async run() {
        const area = await winDraft('a@example.com, b@example.com');
        setText(area, `${area.value}hello body\n`);
        ok(w$('.exm-mode').textContent !== '', 'mode line');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        ok(area.readOnly, 'read only while copying');
        await until(() => wecho() === t('draftSaved'), 5000, () => `saved (${wecho()})`);
        ok(!area.readOnly, 'can type again');
        ok(composeBody().innerText.includes('hello body'), 'body copied');
        eq(recipients().join(), 'a@example.com,b@example.com', 'recipients copied');
        eq(window.FX.fronted.join(), '', 'done in the background');
        ok(w$('.exm-mode').textContent.startsWith('-:--'), 'not modified any more');
        ok(!$('.compose').contains(document.activeElement), 'focus left the compose window');
        // それでもフォーカスが残っていたら、打ったキーを本文に入れずに戻す
        const body = composeBody().innerText;
        composeBody().focus();
        ok(key('n', {}, composeBody()).defaultPrevented, 'the key does not reach the mail');
        eq(document.activeElement.id, 'exm', 'focus back on the screen');
        eq(composeBody().innerText, body, 'same body');
      },
    },
    {
      name: 'win: C-c C-c brings the tab to the front, sends and closes the window',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}to be sent`);
        cc('c');
        await wanswer('y');
        await winClosed();
        eq(window.FX.sent, 1, 'sent once');
        eq(window.FX.fronted.join(), 'tab', 'the tab came to the front');
        eq(echo(), t('sending') + t('done'), 'result in the tab');
        ok(!html.classList.contains('exm-drafting'), 'over');
        await sleep(300);
        eq(echo(), t('sending') + t('done'), 'not "the draft is kept"');
        ok(window.FX.messages.some((m) => m.type === 'exm-draft-end'), 'background told');
      },
    },
    {
      name: 'win: C-c C-c without a recipient or with n sends nothing',
      query: 'dw=1',
      async run() {
        await winDraft('');
        cc('c');
        eq(wecho(), t('noRecipient'), 'no recipient');
        setLine(wta(), 0, 'To: Somebody');
        cc('c');
        eq(wecho(), t('needAddress', 'Somebody'), 'only a name');
        setLine(wta(), 0, 'To: a@example.com');
        cc('c');
        await wanswer('n');
        eq(wecho(), t('quit'), 'n');
        await sleep(200);
        eq(window.FX.sent, 0, 'not sent');
      },
    },
    {
      name: 'win: when Gmail refuses to send, the tab stays in front and the text stays in the window',
      query: 'dw=1&deaf=1',
      async run() {
        const area = await winDraft();
        const text = area.value;
        cc('c');
        await wanswer('y');
        await until(() => wecho() === t('sendFailedWindow'), 14000, () => `failure (${wecho()})`);
        eq(window.FX.fronted.join(), 'tab', 'the window did not cover the Gmail dialog');
        eq(echo(), t('sendFailedWindow'), 'told in the tab too');
        eq(area.value, text, 'text kept');
        ok(!area.readOnly, 'can edit');
        eq(window.FX.sent, 1, 'pressed once');
      },
    },
    {
      name: 'win: C-c C-k yes discards, C-c C-z saves and closes, both leave the read message alone',
      query: 'dw=1',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-text'), 3000, 'message');
        const shown = $('.exm-message-buf').textContent;
        await winDraft();
        cc('k');
        const input = await wprompt();
        input.value = 'yes';
        key('Enter', {}, input);
        await winClosed();
        eq(window.FX.discarded, 1, 'discarded');
        eq(echo(), t('draftKilled'), 'told');
        eq($('.exm-message-buf').textContent, shown, 'the message is still shown');
        const area = await winDraft();
        setText(area, `${area.value}keep me`);
        cc('z');
        await winClosed();
        eq(window.FX.closed, 1, 'compose closed');
        eq(echo(), t('draftSaved'), 'saved');
      },
    },
    {
      name: 'win: a failed C-c C-z brings the window back',
      query: 'dw=1',
      async run() {
        await winDraft();
        $('.compose').remove();
        cc('z');
        await until(() => wecho() === t('composeGone'), 4000, () => `gone (${wecho()})`);
        eq(window.FX.fronted.join(), 'tab,win', 'tab, then the window again');
        ok(!wta().readOnly, 'can copy the text');
      },
    },
    {
      name: 'win: C-c ` copies, goes back to Gmail and closes the window; Gmail edits are read on return',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}first`);
        cc('`');
        await winClosed();
        await until(() => !html.classList.contains('exm-on'), 2000, 'Gmail screen');
        ok(composeBody().innerText.includes('first'), 'copied');
        composeBody().append('second');
        await sleep(300);
        eq(composeBody().innerText.includes('second'), true, 'the closed window did not copy again');
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => html.classList.contains('exm-on'), 2000, 'terminal');
        ok($('.exm-message .exm-mode').textContent.includes(t('draftWindowKept')), 'mode line');
        keys('w');
        const next = await winReady();
        ok(next.value.includes('second'), 'Gmail edits are in the new window');
      },
    },
    {
      name: 'win: closing the window saves the draft in Gmail and closes the compose window, w starts a new mail',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}unsaved text`);
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('draftWindowClosed'), 5000, () => `kept (${echo()})`);
        ok(window.FX.closedText.includes('unsaved text'), 'copied to Gmail');
        eq([window.FX.closed, window.FX.discarded, $$('.compose').length].join(), '1,0,0', 'saved and closed, not discarded');
        ok($('#exm').contains(document.activeElement), 'focus');
        ok(!$('.exm-message .exm-mode').textContent.includes(t('draftWindowKept')), 'nothing kept');
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        ok(!e.defaultPrevented, 'leaving is not asked');
        keys('w');
        await until(() => window.FX.wins.length === 2, 5000, 'second window');
        const again = await winReady();
        ok(!again.value.includes('unsaved text'), 'a new mail');
      },
    },
    ...[['a', 'reply'], ['A', 'replyCite'], ['f', 'forward']].map(([k, what]) => ({
      name: `win: after closing the window, ${k} on another mail starts that ${what}`,
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}unsaved text`);
        await sleep(50);
        window.FX.closeWindow();
        // すぐに押しても、保存が終わるまでは始めない (打ったキーは捨てる)
        await until(() => echo() === t('draftWindowClosed'), 5000, () => `saved (${echo()})`);
        keys('SPC');
        await sleep(300);
        keys(k);
        await until(() => window.FX.wins.length === 2, 8000, () => `second window (${echo()})`);
        const v = (await winReady()).value;
        ok(!v.includes('unsaved text') && v.includes('Subject: Re: '), 'the answer to that mail');
        ok(window.FX.lastReply, 'the button of Gmail');
        eq($$('.compose').length, 1, 'one compose window');
      },
    })),
    {
      name: 'win: a window closed without typing says nothing and leaves nothing behind',
      query: 'dw=1',
      async run() {
        keys('w');
        await winReady();
        window.FX.closeWindow();
        await until(() => !$('.compose'), 4000, 'compose window closed');
        eq(window.FX.discarded, 0, 'Gmail decides whether to keep it');
        await sleep(100);
        eq(echo(), '', 'nothing told');
      },
    },
    {
      name: 'win: keys pressed while the closed draft is being saved do nothing',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}unsaved text`);
        await sleep(50);
        window.FX.closeWindow();
        for (let i = 0; i < 200 && $('.compose'); i++) {
          keys('w');
          await sleep(20);
        }
        await sleep(300);
        eq(window.FX.wins.length, 1, 'no window opened');
        ok(window.FX.closedText.includes('unsaved text'), 'saved');
        eq(echo(), t('draftWindowClosed'), 'told');
      },
    },
    {
      name: 'win: back from Gmail, w goes on with the draft and a saves it and starts the reply',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}first`);
        const toggle = async (on) => {
          window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
          await until(() => html.classList.contains('exm-on') === on, 4000, 'toggled');
        };
        await toggle(false);
        await toggle(true);
        keys('w');
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        ok((await winReady()).value.includes('first'), 'w: the same draft');
        await toggle(false);
        await toggle(true);
        keys('SPC');
        await sleep(300);
        keys('a');
        await until(() => window.FX.wins.length === 3, 8000, () => `reply (${echo()})`);
        const v = (await winReady()).value;
        ok(!v.includes('first') && v.includes('Subject: Re: '), 'a: the reply');
        ok(window.FX.closedText.includes('first'), 'the draft is saved in Gmail');
        eq(window.FX.discarded, 0, 'not discarded');
      },
    },
    ...['a', 'w'].map((k) => ({
      name: `win: when the closed draft cannot be saved, ${k} opens it again and tells why`,
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}ours`);
        composeBody().append('theirs');
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('pushChanged'), 4000, () => `told (${echo()})`);
        eq(window.FX.closed, 0, 'the compose window stays');
        keys('SPC');
        await sleep(300);
        keys(k);
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        ok((await winReady()).value.includes('ours'), 'our text');
        eq(wecho(), t('pushChanged'), 'told in the window');
        ok(!window.FX.lastReply, 'no reply started');
      },
    })),
    ...['a', 'A', 'w', 'f'].map((k) => ({
      name: `win: a long draft opened with ${k} is shown from the headers`,
      query: 'dw=1',
      async run() {
        keys('SPC');
        await sleep(300);
        window.FX.wire = (who, m) => {
          if (m.type === 'init') m.text += '\nline'.repeat(200);
          return false;
        };
        keys(k);
        const area = await winReady();
        await sleep(200);
        ok(area.scrollHeight > area.clientHeight * 2, 'long enough');
        eq(area.scrollTop, 0, 'from the top');
        const line = area.value.slice(0, area.selectionStart).split('\n').length;
        eq(line, 'aA'.includes(k) ? 5 : 1, 'line of the cursor');
      },
    })),
    {
      name: 'win: a draft opened again is scrolled only as far as its cursor needs',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, area.value + '\nline'.repeat(200));
        area.focus();
        const at = area.value.length - 5 * 100;
        area.setSelectionRange(at, at);
        composeBody().append('theirs'); // 保存できないので、w で開き直せる
        await sleep(600);
        window.FX.closeWindow();
        await until(() => echo() === t('pushChanged'), 5000, () => `kept (${echo()})`);
        keys('w');
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        const again = await winReady();
        await sleep(200);
        eq(again.selectionStart, at, 'same place');
        const line = parseFloat(getComputedStyle(again).lineHeight);
        const top = (again.value.slice(0, at).split('\n').length - 1) * line;
        ok(again.scrollTop > 0 && top + line <= again.scrollTop + again.clientHeight, 'the cursor is on the screen');
        ok(top > again.scrollTop + again.clientHeight - line * 3, 'at the bottom of it');
      },
    },
    {
      name: 'edit: moving down a very long draft keeps the line of the cursor on the screen',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, area.value + '\nline'.repeat(3000));
        area.focus();
        const rows = area.value.split('\n').length;
        const pitch = (area.scrollHeight - 4) / rows; // 4: 上下の余白。行の高さの端数は切り捨てられる
        for (const back of [2500, 1500, 500]) {
          const at = area.value.length - 5 * back;
          area.setSelectionRange(at, at);
          area.scrollTop = 0;
          key('f', { ctrlKey: true }, area);
          const top = (area.value.slice(0, area.selectionStart).split('\n').length - 1) * pitch;
          ok(top + pitch <= area.scrollTop + area.clientHeight + 1, `${back}: not below`);
          ok(top >= area.scrollTop, `${back}: not above`);
        }
      },
    },
    {
      name: 'win: closing the window after C-x C-s also saves, closes and tells',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}already saved`);
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => wecho() === t('draftSaved'), 5000, () => `saved (${wecho()})`);
        window.FX.closeWindow();
        await until(() => echo() === t('draftWindowClosed'), 5000, () => `told (${echo()})`);
        ok(!$('.compose') && window.FX.closedText.includes('already saved'), 'closed with the text');
      },
    },
    {
      name: 'win: without the close button of Gmail, the closed draft is kept and w tells why',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}no button`);
        $('.compose .Ha').remove();
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('noButton'), 5000, () => `told (${echo()})`);
        ok(composeBody().innerText.includes('no button'), 'copied');
        ok($('.exm-message .exm-mode').textContent.includes(t('draftWindowKept')), 'kept');
        keys('w');
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        ok((await winReady()).value.includes('no button'), 'same text');
        eq(wecho(), t('noButton'), 'told in the window');
      },
    },
    {
      name: 'win: in an empty folder, a does not put away the unfinished draft',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}unfinished`);
        for (const on of [false, true]) {
          window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
          await until(() => html.classList.contains('exm-on') === on, 4000, 'toggled');
        }
        for (const r of $$('[role=main] tr.zA')) r.remove();
        await until(() => $('.exm-summary-buf').textContent.includes(t('noMessages')), 2000, 'no messages');
        for (const k of ['a', 'A', 'f']) {
          keys(k);
          await sleep(500);
          ok($('.compose') && !window.FX.closed, `${k}: not closed`);
        }
        keys('w');
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        ok((await winReady()).value.includes('unfinished'), 'w goes on');
      },
    },
    {
      name: 'win: in an empty folder, a still brings the open window to the front',
      query: 'dw=1',
      async run() {
        await winDraft();
        for (const r of $$('[role=main] tr.zA')) r.remove();
        await until(() => $('.exm-summary-buf').textContent.includes(t('noMessages')), 2000, 'no messages');
        keys('a');
        await until(() => window.FX.fronted.includes('win'), 1000, 'in front');
      },
    },
    ...['win', 'op'].map((how) => ({
      name: `win: when the extension is updated while the draft is being saved, no message key is shown (${how})`,
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}updated`);
        await sleep(50);
        const get = window.FX.chrome.i18n.getMessage;
        const want = t(how === 'win' ? 'draftWindowClosed' : 'draftSaved');
        $('.compose .Ha').addEventListener('click', () => {
          window.FX.chrome.runtime.id = undefined;
          window.FX.chrome.i18n.getMessage = () => {
            throw new Error('Extension context invalidated.');
          };
        });
        if (how === 'win') window.FX.closeWindow();
        else cc('z');
        await until(() => window.FX.closed, 5000, 'closed');
        await sleep(300);
        const said = echo();
        window.FX.chrome.i18n.getMessage = get;
        eq(said, want, 'told');
      },
    })),
    ...['win', 'op', 'pane'].map((how) => ({
      name: `win: saving waits until the compose window is gone (${how})`,
      query: how === 'pane' ? '' : 'dw=1',
      async run() {
        const area = how === 'pane' ? await newDraft() : await winDraft();
        $('.compose .Ha').addEventListener(
          'click',
          (e) => {
            const box = e.target.closest('.compose');
            e.stopImmediatePropagation();
            setTimeout(() => box.remove(), 900);
          },
          true,
        );
        if (how === 'pane') area.value += 'x';
        else setText(area, `${area.value}x`);
        await sleep(50);
        if (how === 'win') window.FX.closeWindow();
        else cc('z', area);
        const said = t(how === 'win' ? 'draftWindowClosed' : 'draftSaved');
        await until(() => echo() === said, 6000, () => `told (${echo()})`);
        ok(!$('.compose'), 'gone when told');
      },
    })),
    {
      name: 'win: C-c C-z without the close button of Gmail tells and keeps the draft',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}stay`);
        $('.compose .Ha').remove();
        cc('z');
        await until(() => wecho() === t('noButton'), 6000, () => `told (${wecho()})`);
        ok(!area.readOnly && area.value.includes('stay'), 'can go on');
      },
    },
    {
      name: 'pane: C-c C-z on an inline reply (no close button) closes the draft',
      query: 'inline=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('a');
        const area = await until(() => ta(), 6000, 'draft');
        area.value += 'inline text';
        area.dispatchEvent(new Event('input'));
        cc('z', area);
        await until(() => echo() === t('draftSaved'), 6000, () => `saved (${echo()})`);
        ok(!ta() && composeBody().innerText.includes('inline text'), 'left to Gmail');
      },
    },
    {
      name: 'win: a on another mail while the window is open only brings the window to the front',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}still writing`);
        keys('SPC');
        await sleep(300);
        keys('a');
        await until(() => window.FX.fronted.includes('win'), 1000, 'in front');
        eq(echo(), t('draftWindowFocused'), 'told');
        ok(!window.FX.lastReply && window.FX.wins.length === 1 && area.value.includes('still writing'), 'nothing else');
      },
    },
    {
      name: 'pane: w and a are typed while a draft is on the screen; after C-c C-z, a starts the reply',
      async run() {
        const area = await newDraft();
        area.value += 'first';
        area.dispatchEvent(new Event('input'));
        for (const target of [area, window]) for (const k of ['w', 'a']) key(k, {}, target);
        await sleep(200);
        eq($$('.compose').length, 1, 'no other mail started');
        eq(ta(), area, 'same draft');
        key('c', { ctrlKey: true }, area);
        key('`', {}, area);
        await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => html.classList.contains('exm-on'), 2000, 'back');
        ok(ta().value.includes('first') && $('.exm-message').contains(ta()), 'the draft is on the screen again');
        cc('c', ta()); // 送信の確認は出さずに閉じる方を使う
        answer('n');
        cc('z', ta());
        await until(() => echo() === t('draftSaved'), 5000, () => `saved (${echo()})`);
        ok(window.FX.closedText.includes('first'), 'in Gmail');
        keys('SPC');
        await sleep(300);
        keys('a');
        await until(() => ta(), 8000, 'reply');
        ok(!ta().value.includes('first') && ta().value.includes('Subject: Re: '), 'the reply');
      },
    },
    {
      name: 'win: closing the window while the tab runs x waits, then copies',
      query: 'dw=1&slow=600',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}later`);
        await sleep(50);
        keys('d x');
        cc('c');
        await wanswer('y');
        await until(() => wecho() === t('draftTabBusy'), 1000, () => `busy (${wecho()})`);
        window.FX.closeWindow();
        ok(!composeBody().innerText.includes('later'), 'not in the middle of x');
        await until(() => window.FX.closedText?.includes('later'), 6000, 'saved after x');
        eq(window.FX.sent, 0, 'not sent');
      },
    },
    {
      name: 'win: a changed Gmail body is not overwritten without asking',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        composeBody().append('typed in Gmail');
        cc('c');
        await wanswer('y');
        await until(() => w$('.exm-prompt')?.textContent.startsWith(t('askOverwrite')), 4000, () => `asks (${wecho()})`);
        eq(window.FX.sent, 0, 'not sent');
        await wanswer('n');
        eq(wecho(), t('pushChanged'), 'n');
        ok(composeBody().innerText.includes('typed in Gmail'), 'Gmail text is untouched');
        cc('c');
        await wanswer('y');
        await until(() => w$('.exm-prompt')?.textContent.startsWith(t('askOverwrite')), 4000, 'asks again');
        // 本文を変えていなくても、y なら専用ウィンドウの文になる
        ok(!area.value.includes('typed in Gmail'), 'not in the window');
        const body = composeBody();
        await wanswer('y');
        await winClosed();
        eq(window.FX.sent, 1, 'sent');
        ok(!body.innerText.includes('typed in Gmail'), 'the text of the window was sent');
      },
    },
    {
      name: 'win: ` in the tab takes the latest text, copies it and closes the window',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        window.FX.wire = (who, m) => m.type === 'text'; // 打った文がまだ届いていない
        setText(area, `${area.value}latest`);
        keys('`');
        await winClosed();
        await until(() => !html.classList.contains('exm-on'), 2000, 'Gmail screen');
        ok(composeBody().innerText.includes('latest'), 'the latest text');
      },
    },
    {
      name: 'win: ` in the tab stops when Gmail has other text, ` again leaves it and keeps ours',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}ours`);
        composeBody().append('theirs');
        await sleep(50);
        keys('`');
        await until(() => echo() === t('pushChanged'), 3000, () => `stopped (${echo()})`);
        await until(() => !area.readOnly, 1000, 'unlocked');
        ok(html.classList.contains('exm-on') && !window.FX.wins[0].closed, 'nothing closed');
        keys('`');
        await winClosed();
        await until(() => !html.classList.contains('exm-on'), 2000, 'Gmail screen');
        ok(composeBody().innerText.includes('theirs') && !composeBody().innerText.includes('ours'), 'Gmail text untouched');
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await sleep(100);
        keys('w');
        ok((await winReady()).value.includes('ours'), 'our text is still there');
      },
    },
    {
      name: 'win: an op that crosses the lock of the tab is refused and typing stays blocked until the close',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}x`);
        await sleep(50);
        keys('`');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        const f = window.FX.wins[0];
        while (!f.closed) {
          ok(area.readOnly, 'read only until closed');
          await sleep(10);
        }
      },
    },
    {
      name: 'win: closing before go sends nothing and keeps the text',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}not yet`);
        window.FX.wire = (who, m) => m.type === 'go';
        cc('c');
        await wanswer('y');
        await until(() => window.FX.fronted.includes('tab'), 2000, 'waiting for go');
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('draftWindowClosed'), 5000, () => `kept (${echo()})`);
        eq(window.FX.sent, 0, 'not sent');
        ok(window.FX.closedText.includes('not yet'), 'copied');
      },
    },
    {
      name: 'win: closing after go still sends once and does not say the draft is kept',
      query: 'dw=1',
      async run() {
        await winDraft();
        cc('c');
        await wanswer('y');
        await until(() => echo() === t('sending'), 2000, 'running');
        window.FX.closeWindow();
        await until(() => echo() === t('sending') + t('done'), 5000, () => `sent (${echo()})`);
        await sleep(600);
        eq(window.FX.sent, 1, 'once');
        eq(echo(), t('sending') + t('done'), 'last word');
      },
    },
    {
      name: 'win: closing during C-x C-s still copies the text',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}saving`);
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await sleep(30);
        window.FX.closeWindow();
        await until(() => echo() === t('draftWindowClosed'), 5000, () => `kept (${echo()})`);
        ok(window.FX.closedText.includes('saving'), 'copied');
      },
    },
    {
      name: 'win: no answer from the tab: tries with the tab in front, then gives up without sending',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        window.FX.wire = (who, m) => m.type === 'ack';
        cc('c');
        await wanswer('y');
        await until(() => wecho() === t('draftNoReply'), 8000, () => `gave up (${wecho()})`);
        eq(window.FX.fronted.join(), 'tab,win', 'tab in front, then back');
        ok(!area.readOnly, 'can type');
        window.FX.wire = null;
        await sleep(200);
        eq(window.FX.sent, 0, 'not sent');
        // 取り消した後の操作はできる
        cc('c');
        await wanswer('y');
        await winClosed();
        eq(window.FX.sent, 1, 'sent the second time');
      },
    },
    {
      name: 'win: go that never comes times out, a late go runs nothing',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        window.FX.wire = (who, m) => m.type === 'go';
        cc('c');
        await wanswer('y');
        await until(() => wecho() === t('draftNoReply'), 13000, () => `timeout (${wecho()})`);
        ok(!area.readOnly, 'can type');
        window.FX.wire = null;
        const got = [];
        window.FX.wire = (who, m) => void (who === 'tab' && got.push(m));
        window.FX.wins[0].ports[0].postMessage({ type: 'go', id: 1 });
        await until(() => got.length, 1000, 'answer');
        eq(JSON.stringify(got[0]), JSON.stringify({ type: 'result', id: 1, ok: false, reason: 'timeout' }), 'refused');
        await sleep(300);
        eq(window.FX.sent, 0, 'not sent');
      },
    },
    {
      name: 'win: C-g stops waiting for a save',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        window.FX.wire = (who, m) => m.type === 'result';
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await sleep(50);
        ok(area.readOnly, 'waiting');
        key('g', { ctrlKey: true, code: 'KeyG' }, area);
        await until(() => !area.readOnly, 1000, 'can type');
        eq(wecho(), t('quit'), 'quit');
      },
    },
    {
      name: 'win: when the Gmail tab goes away the text stays, can be copied, and closing asks',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}only here`);
        await sleep(50);
        const leaving = () => {
          const e = new Event('beforeunload', { cancelable: true });
          W().dispatchEvent(e);
          return e.defaultPrevented;
        };
        ok(!leaving(), 'not asked while the tab has the text');
        window.FX.tabPort.disconnect();
        await until(() => wecho() === t('draftLost'), 1000, 'told');
        ok(w$('.exm-mode').textContent.includes(t('draftDisconnected')), 'mode line');
        ok(leaving(), 'asked');
        ok(C('w', area).defaultPrevented, 'C-w does not close it');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => wecho() === t('draftLost'), 1000, 'save says so');
        ok(!area.readOnly, 'still editable');
        key('x', { ctrlKey: true }, area);
        key('h', {}, area);
        M('w', area);
        C('e', area);
        C('y', area);
        eq(area.value.split('only here').length, 3, 'copied');
      },
    },
    {
      name: 'win: the tab going away in the middle of a send says what is known',
      query: 'dw=1',
      async run() {
        await winDraft();
        window.FX.wire = (who, m) => m.type === 'go';
        cc('c');
        await wanswer('y');
        await until(() => window.FX.fronted.includes('tab'), 2000, 'go sent');
        await sleep(50);
        window.FX.tabPort.disconnect();
        await until(() => wecho() === t('draftMaybeSent'), 2000, () => `unknown (${wecho()})`);
      },
    },
    {
      name: 'win: falls back to the draft on the screen when the window cannot open',
      query: 'dw=1&nowin=1',
      async run() {
        const area = await newDraft();
        eq(echo(), t('draftWindowFailed'), 'told');
        ok(!key('a', { ctrlKey: true, code: 'KeyA' }, area).defaultPrevented, 'browser keys');
        eq(area.selectionStart, area.value.length, 'after setting the value');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => echo() === t('draftSaved'), 4000, 'save works');
      },
    },
    {
      name: 'win: a window that never connects falls back after 3 seconds',
      query: 'dw=1',
      async run() {
        window.FX.wire = (who, m) => m.type === 'hello';
        keys('w');
        await until(() => ta(), 9000, 'draft on the screen');
        eq(echo(), t('draftWindowFailed'), 'told');
      },
    },
    ...['incognito=1', 'inline=1'].map((q) => ({
      name: `win: ${q} uses the draft on the screen without asking for a window`,
      query: `dw=1&${q}`,
      async run() {
        keys('SPC');
        await sleep(300);
        keys('a');
        await until(() => ta(), 9000, 'draft');
        ok(!window.FX.messages.some((m) => m.type === 'exm-draft-open'), 'no window');
      },
    })),
    {
      name: 'win: the tab asks before leaving only while text is not copied',
      query: 'dw=1',
      async run() {
        const leaving = () => {
          const e = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(e);
          return e.defaultPrevented;
        };
        ok(!leaving(), 'no draft');
        const area = await winDraft();
        await sleep(50);
        ok(leaving(), 'not copied yet');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => wecho() === t('draftSaved'), 5000, 'saved');
        ok(!leaving(), 'copied');
      },
    },
    {
      name: 'win: after the extension is updated, the text is copied to Gmail and the screen goes away',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}survives`);
        await sleep(50);
        window.FX.chrome.runtime.id = undefined;
        await until(() => !html.classList.contains('exm-on'), 5000, 'cleaned up');
        ok(composeBody().innerText.includes('survives'), 'copied');
      },
    },
    {
      name: 'win: after the extension is updated, text that cannot be copied is shown',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}rescue me`);
        await sleep(50);
        $('.compose').remove();
        window.FX.chrome.runtime.id = undefined;
        await until(() => ta()?.value.includes('rescue me'), 5000, 'shown');
        eq(ta().selectionStart, 0, 'shown from the top');
        eq(echo(), t('draftLeftover'), 'told');
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        ok(e.defaultPrevented, 'closing asks');
        let gmail = 0;
        document.addEventListener('keydown', () => gmail++);
        key('e', {}, document.body);
        eq(gmail, 0, 'keys do not reach Gmail');
      },
    },
    {
      name: 'win: the hidden tab waits with the help of the background',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const asked = () => window.FX.messages.filter((m) => m.type === 'exm-sleep').length;
        eq(asked(), 0, 'not while the tab is visible');
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => wecho() === t('draftSaved'), 5000, 'saved');
        ok(asked() > 0, 'asked');
      },
    },
    {
      name: 'win: TAB completes an address through Gmail, C-g puts the letters back, a click picks',
      query: 'dw=1',
      async run() {
        const area = await winDraft('佐');
        const end = () => area.setSelectionRange(area.value.indexOf('\n'), area.value.indexOf('\n'));
        const line = () => area.value.split('\n')[0];
        const items = () => [...W().document.querySelectorAll('.exm-list-buf:not([hidden]) [data-ci]')];
        end();
        key('Tab', {}, area);
        await until(() => items().length > 1, 4000, () => `list (${wecho()})`);
        key('Tab', {}, area);
        ok(line().includes('@'), 'first candidate');
        key('g', { ctrlKey: true, code: 'KeyG' }, area);
        eq(line(), 'To: 佐', 'put back');
        eq(items().length, 0, 'list closed');
        end();
        key('Tab', {}, area);
        await until(() => items().length > 1, 4000, 'list again');
        const want = items()[1].textContent.replace(/^\s*\d+ /, '');
        items()[1].click();
        eq(line(), `To: ${want}`, 'clicked one');
        eq($('.compose [name=to] input').value, '', 'nothing left in the Gmail field');
      },
    },
    {
      name: 'win: no key reaches the browser that would close or leave the window',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const stopped = (where, target) => {
          for (const k of ['w', 'n', 't', 'r', 'p', 's', 'q']) ok(key(k, { ctrlKey: true, code: keyCode(k) }, target).defaultPrevented, `${where}: C-${k}`);
          key('g', { ctrlKey: true, code: 'KeyG' }, target);
          ok(key('W', { ctrlKey: true, shiftKey: true, code: 'KeyW' }, target).defaultPrevented, `${where}: C-S-w`);
          ok(key('F4', { ctrlKey: true }, target).defaultPrevented, `${where}: Ctrl+F4`);
          ok(key('F5', {}, target).defaultPrevented, `${where}: F5`);
          ok(key('ArrowLeft', { altKey: true }, target).defaultPrevented, `${where}: Alt+left`);
        };
        stopped('draft', area);
        stopped('outside the draft', W().document.body);
        cc('k');
        const input = await wprompt();
        for (const k of ['w', 'n']) ok(key(k, { ctrlKey: true, code: keyCode(k) }, input).defaultPrevented, `minibuffer: C-${k}`);
        key('g', { ctrlKey: true }, input);
        window.FX.wire = (who, m) => m.type === 'ack';
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        ok(area.readOnly, 'waiting');
        for (const k of ['w', 'n']) ok(key(k, { ctrlKey: true, code: keyCode(k) }, area).defaultPrevented, `while waiting: C-${k}`);
        ok(key('x', {}, area).defaultPrevented, 'no typing while waiting');
        window.FX.wire = null;
        key('g', { ctrlKey: true }, area);
        await until(() => !area.readOnly, 1000, 'stopped waiting');
        window.FX.tabPort.disconnect();
        await until(() => wecho() === t('draftLost'), 1000, 'lost');
        stopped('lost', area);
      },
    },
    {
      name: 'win: keys that belong to the browser, the system or the input method are passed',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const passes = (k, o, label) => ok(!key(k, o, area).defaultPrevented, label);
        for (const k of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace', 'Delete', 'Insert', 'v', '0', '+', '-']) passes(k, { ctrlKey: true }, `Ctrl+${k}`);
        passes('V', { ctrlKey: true, shiftKey: true }, 'Ctrl+Shift+V');
        passes('@', { ctrlKey: true, altKey: true }, 'AltGr');
        passes('c', { metaKey: true }, 'Command+C');
        passes('F4', { altKey: true }, 'Alt+F4');
        passes('x', {}, 'letters');
        // 変換中: 入力ソフトが取ったキーは触らず、コマンドも動かさない。使わない Ctrl のキーは止める
        area.setSelectionRange(2, 2);
        passes('Process', { ctrlKey: true, code: 'KeyA', isComposing: true }, 'Process while composing');
        passes('Process', { code: 'KeyA', isComposing: true }, 'letters while composing');
        for (const k of ['w', 'a']) ok(key(k, { ctrlKey: true, code: keyCode(k), isComposing: true }, area).defaultPrevented, `C-${k} while composing`);
        eq(area.selectionStart, 2, 'no command while composing');
        ok(key('Process', { ctrlKey: true, code: 'KeyA' }, area).defaultPrevented, 'Process while not composing is C-a');
        eq(area.selectionStart, 0, 'C-a');
      },
    },
    {
      name: 'win: C-y takes text copied in other apps, and the kill ring when it cannot be read',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|one two`);
        const doc = W().document;
        const real = doc.execCommand.bind(doc);
        let clip = null; // null: 許可がない
        doc.execCommand = (cmd, ...rest) => {
          if (cmd === 'copy') return real(cmd, ...rest);
          if (cmd !== 'paste') return real(cmd, ...rest);
          if (clip == null) return false;
          const dt = new DataTransfer();
          dt.setData('text/plain', clip);
          const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
          area.dispatchEvent(e);
          ok(e.defaultPrevented, 'the browser does not paste by itself');
          return true;
        };
        const body = () => area.value.slice(HEAD.length);
        M('d', area);
        C('y', area);
        eq(body(), 'one two', 'kill ring without the permission');
        clip = 'a\r\nb ';
        C('a', area);
        C('y', area);
        eq(body(), 'a\nb one two', 'text of another app, LF');
        M('y', area);
        eq(body(), 'oneone two', 'M-y goes back to the kill');
        // 自分で切り取った文がクリップボードにあっても、二重に入れない
        clip = 'one';
        C('e', area);
        area.setSelectionRange(HEAD.length, HEAD.length);
        M('d', area);
        eq(body(), ' two', 'killed');
        clip = 'oneone';
        C('y', area);
        eq(body(), 'oneone two', 'yanked once');
        M('y', area);
        eq(body(), 'a\nb  two', 'the one before is the other app');
      },
    },
    {
      name: 'win: C-z undoes, C-S-z redoes',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        C('k', area);
        eq(area.value, HEAD, 'killed');
        C('z', area);
        eq(area.value, `${HEAD}abc`, 'undone');
        key('Z', { ctrlKey: true, shiftKey: true, code: 'KeyZ' }, area);
        eq(area.value, HEAD, 'redone');
      },
    },
    {
      name: 'win: the place of the window is remembered',
      query: 'dw=1',
      async run() {
        await winDraft();
        const b = { left: 1, top: 2, width: 300, height: 400 };
        window.FX.onBounds({ id: 5, state: 'normal', ...b });
        window.FX.onBounds({ id: 9, state: 'maximized', ...b });
        ok(!window.FX.place, 'other windows and maximized are not');
        window.FX.onBounds({ id: 9, state: 'normal', ...b });
        eq(JSON.stringify(window.FX.place), JSON.stringify({ draftWindowPlace: b }), 'saved');
      },
    },
    {
      name: 'win: a window left unpainted is nudged by one pixel, without taking the focus or saving the place',
      query: 'dw=1',
      async run() {
        await winDraft();
        const look = fakeLook();
        look.set(true, true);
        await until(() => window.FX.sizes.length >= 2, 4000, 'nudged');
        eq(JSON.stringify(window.FX.sizes.slice(0, 2)), '[{"height":721},{"height":720}]', 'one pixel more, then back, and nothing else');
        eq(window.FX.fronted.join(), '', 'the focus is not taken');
        ok(!window.FX.place, 'the place is not saved');
        // 裏にある間も同じ状態に見えるので、直るまで続ける
        await until(() => window.FX.sizes.length >= 4, 4000, 'again while it is still unpainted');
        look.set(false, true);
        await sleep(100);
        const n = window.FX.sizes.length;
        await sleep(2300);
        eq(window.FX.sizes.length, n, 'stops when painted');
        window.FX.onBounds({ ...window.FX.bounds, left: 50 });
        eq(window.FX.place.draftWindowPlace.left, 50, 'moved by the user: saved');
      },
    },
    {
      name: 'win: rounding of the window size does not add up over many nudges',
      query: 'dw=1',
      async run() {
        await winDraft();
        window.FX.sizeGate = (info) => (info.height += 1); // 拡大率のために 1 大きくなる画面
        fakeLook().set(true, true);
        await until(() => window.FX.sizes.length >= 6, 6000, 'nudged three times');
        ok(window.FX.sizes.every((s) => s.height <= 722), `no drift (${window.FX.sizes.map((s) => s.height)})`);
        ok(!window.FX.place, 'the place is not saved');
      },
    },
    {
      name: 'win: ordinary hiding, and the moment of coming back, do not nudge the window',
      query: 'dw=1',
      async run() {
        await winDraft();
        const look = fakeLook();
        look.set(true, false); // 隠れた、最小化した
        await sleep(1300);
        for (let i = 0; i < 8; i++) {
          look.set(true, true); // 手前に戻る瞬間は、フォーカスが先に来る
          W().dispatchEvent(new (W().Event)('focus'));
          await sleep(30);
          look.set(false, true);
          await sleep(150);
          look.set(true, false);
          await sleep(120);
        }
        look.set(false, false); // 見えているが、ほかのウィンドウで打っている
        await sleep(1300);
        eq(window.FX.sizes.length, 0, 'not touched');
      },
    },
    {
      name: 'win: a maximized or minimized window is not nudged, nor is one with an IME conversion',
      query: 'dw=1',
      async run() {
        await winDraft();
        const area = wta();
        const compose = (type) => area.dispatchEvent(new (W().CompositionEvent)(type, { bubbles: true }));
        fakeLook().set(true, true);
        for (const state of ['maximized', 'minimized', 'fullscreen']) {
          window.FX.bounds.state = state;
          await sleep(2300);
          eq(window.FX.sizes.length, 0, state);
        }
        compose('compositionstart');
        window.FX.bounds.state = 'normal';
        await sleep(2300);
        eq(window.FX.sizes.length, 0, 'converting');
        compose('compositionend');
        // 長く隠れたページのタイマーは 1 分に 1 回まで減るので、キーを打ったらすぐに動かす
        key('a', {}, area);
        await until(() => window.FX.sizes.length === 2, 300, 'the next key nudges it at once');
      },
    },
    {
      name: 'win: a nudge that fails leaves the draft as it is and is tried again',
      query: 'dw=1',
      async run() {
        await winDraft();
        const text = wta().value;
        window.FX.sizeGate = () => {
          throw new Error('Tabs cannot be edited right now');
        };
        fakeLook().set(true, true);
        await until(() => window.FX.sizes.length, 4000, 'tried');
        window.FX.sizeGate = null;
        await until(() => window.FX.bounds.height === 720 && window.FX.sizes.length >= 3, 4000, 'tried again');
        eq(wta().value, text, 'the draft is kept');
        eq(window.FX.unhandled.join(), '', 'no error left');
      },
    },
    {
      name: 'win: C-? in the draft window opens the key list, which has the editing keys',
      query: 'dw=1',
      async run() {
        await winDraft();
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' }, wta());
        ok(window.FX.messages.some((m) => m.type === 'exm-help-window'), 'asked');
        keys('?');
        eq(chipsOf(document, 'help_editKill'), 'C-k|M-d|M-Backspace|C-w', 'editing keys in the list');
        eq(chipsOf(document, 'help_resize'), 'C-x }|C-x {|C-x ^', 'resize keys');
      },
    },
    {
      name: 'pane: the key list has no editing keys with the window setting off',
      async run() {
        keys('?');
        eq(chipsOf(document, 'help_editKill'), '(no row)', 'no row');
        ok(!$('.exm-message-buf').textContent.includes('C-k '), 'no C-k');
      },
    },
    {
      name: 'win: background opens the window at the remembered place, or where it can',
      async run() {
        const { bg, c, send } = await background();
        c.tabs = { update: async (id, o) => bg.tabs.push([id, o]) };
        bg.tabs = [];
        const tab = { id: 5, windowId: 1, autoDiscardable: true };
        bg.base = { left: 100, top: 50, width: 1200, height: 900 };
        eq((await send({ type: 'exm-draft-open', key: 'K' }, { tab })).ok, true, 'opened');
        eq(JSON.stringify(bg.created[0]), JSON.stringify({ url: 'chrome-extension://x/draft.html?tab=5&key=K', type: 'popup', focused: true, width: 760, height: 720, left: 516, top: 206 }), 'bottom right of the Gmail window');
        eq(JSON.stringify(bg.tabs), '[[5,{"autoDiscardable":false}]]', 'the tab is kept');
        await send({ type: 'exm-draft-open', key: 'K2' }, { tab: { ...tab, autoDiscardable: false } });
        await send({ type: 'exm-draft-end' }, { tab: { ...tab, autoDiscardable: false } });
        await until(() => bg.tabs.length === 2, 1000, 'restored');
        eq(JSON.stringify(bg.tabs[1]), '[5,{"autoDiscardable":true}]', 'as before');
        // 覚えた場所が画面の外
        bg.local.draftWindowPlace = { left: 9000, top: 9000, width: 500, height: 400 };
        const create = c.windows.create;
        c.windows.create = async (o) => {
          if (o.left > 5000) throw new Error('Invalid value for bounds');
          return create(o);
        };
        eq((await send({ type: 'exm-draft-open', key: 'K3' }, { tab })).ok, true, 'opened anyway');
        const last = bg.created.at(-1);
        eq([last.left, last.width, last.height].join(), ',500,400', 'without the position');
        eq((await send({ type: 'exm-draft-open', key: 'K4' }, { tab: { ...tab, incognito: true } })).ok, false, 'not for incognito');
        const t0 = Date.now();
        eq(await send({ type: 'exm-sleep', ms: 100 }, { tab }), true, 'sleep');
        ok(Date.now() - t0 >= 95, 'after the time');
        eq(bg.onMessage({ type: 'exm-options' }, {}, () => {}), false, 'no reply kept open for other messages');
      },
    },
    {
      name: 'win: background leaves a tab alone that is never discarded',
      async run() {
        const { bg, c, send } = await background();
        bg.tabs = [];
        c.tabs = { update: async (id, o) => bg.tabs.push([id, o]) };
        const tab = { id: 5, windowId: 1, autoDiscardable: false };
        await send({ type: 'exm-draft-open', key: 'K' }, { tab });
        bg.onMessage({ type: 'exm-draft-end' }, { tab }, () => {});
        await sleep(50);
        eq(bg.tabs.length, 0, 'not touched');
      },
    },
    {
      name: 'options: the window setting asks for the clipboard first and shows a button without it',
      async run() {
        const o = await optionsPage({ draftWindow: false }, { grant: false });
        const box = o.doc.getElementById('draftWindow');
        const note = o.doc.getElementById('clipboard');
        ok(note.hidden && !box.disabled, 'off');
        box.click();
        eq(o.log.join(), 'request,set', 'asked before anything else');
        await until(() => !note.hidden, 1000, 'button shown when refused');
        eq(o.saved.draftWindow, true, 'the setting is on anyway');
        o.grant = true;
        o.doc.getElementById('clipboardAllow').click();
        await until(() => note.hidden, 1000, 'button gone');
        o.doc.getElementById('draftBuffer').click();
        await until(() => box.disabled, 1000, 'cannot be chosen without the draft buffer');
      },
    },
    {
      name: 'options: the window setting that came from another computer shows the clipboard button',
      async run() {
        const o = await optionsPage({ draftWindow: true }, { grant: false });
        await until(() => !o.doc.getElementById('clipboard').hidden, 1000, 'button');
        eq(o.log.length, 0, 'nothing asked by itself');
      },
    },

    // ---------- コードレビューで見つかったもの ----------
    {
      name: 'fix: without the draft buffer, mail is written in the Gmail window, also with the window setting on',
      query: 'dw=1&nobuf=1',
      async run() {
        keys('w');
        await until(() => composeBody(), 3000, 'compose');
        await sleep(300);
        ok(!ta() && !window.FX.messages.some((m) => m.type === 'exm-draft-open'), 'no draft, no window');
        composeBody().focus();
        ok(!key('n', {}, composeBody()).defaultPrevented, 'typed into Gmail');
      },
    },
    {
      name: 'fix: after a mismatch our own body is not taken for a change in Gmail',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value.replace('Subject: ', 'Subject: S')}mybody`);
        const subj = $('.compose input[name=subjectbox]');
        const revert = () => (subj.value = 'reverted');
        subj.addEventListener('input', revert);
        cc('c');
        await wanswer('y');
        await until(() => wecho() === t('pushMismatch'), 5000, () => `mismatch (${wecho()})`);
        subj.removeEventListener('input', revert);
        setText(area, `${area.value} and more`);
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('draftWindowClosed'), 5000, () => `kept (${echo()})`);
        ok(window.FX.closedText.includes('mybody and more'), 'the rest is copied');
      },
    },
    {
      name: 'fix: updating the extension on the Gmail screen does not overwrite what was fixed there, and shows our text',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const subj = $('.compose input[name=subjectbox]');
        const revert = () => (subj.value = 'reverted');
        subj.addEventListener('input', revert);
        setLine(area, 2, 'Subject: ours');
        await sleep(50);
        keys('`');
        await until(() => echo() === t('pushMismatch'), 4000, () => echo());
        await until(() => !area.readOnly, 1000, 'unlocked');
        keys('`');
        await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
        subj.removeEventListener('input', revert);
        subj.value = 'fixed in Gmail';
        window.FX.chrome.runtime.id = undefined;
        await until(() => ta()?.getClientRects().length, 4000, 'our text can be seen');
        eq(subj.value, 'fixed in Gmail', 'Gmail is untouched');
        ok(ta().value.includes('Subject: ours'), 'our text');
        eq(echo(), t('draftLeftover'), 'told');
        keys('`', ta());
        ok(!html.classList.contains('exm-on'), '` shows Gmail');
        keys('`');
        ok(html.classList.contains('exm-on'), '` shows our text again');
      },
    },
    {
      name: 'fix: keys typed while the text is rescued do not go into the mail',
      query: 'dw=1',
      async run() {
        const area = await winDraft('a@example.com, b@example.com, c@example.com');
        setText(area, `${area.value}x`);
        await sleep(50);
        window.FX.chrome.runtime.id = undefined;
        await until(() => $('.compose').contains(document.activeElement), 4000, 'copying');
        ok(key('n', {}, document.activeElement).defaultPrevented, 'stopped');
      },
    },
    {
      name: 'fix: go is refused when the tab got busy in the meantime',
      query: 'dw=1&slow=800',
      async run() {
        await winDraft();
        let held;
        window.FX.wire = (who, m) => m.type === 'go' && !!(held = m);
        cc('c');
        await wanswer('y');
        await until(() => held, 3000, 'go');
        window.FX.wire = null;
        keys('d x');
        window.FX.wins[0].ports[0].postMessage(held);
        await until(() => wecho() === t('draftTabBusy'), 3000, () => `refused (${wecho()})`);
        eq(window.FX.sent, 0, 'not sent');
        ok(!wta().readOnly, 'can go on');
      },
    },
    {
      name: 'fix: a new failure after overwriting is told before going back to Gmail',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setLine(area, 2, 'Subject: S');
        const subj = $('.compose input[name=subjectbox]');
        subj.addEventListener('input', () => (subj.value = 'reverted'));
        composeBody().append('theirs');
        cc('`');
        await until(() => w$('.exm-prompt'), 4000, () => wecho());
        await wanswer('y');
        await until(() => wecho() === t('pushMismatch'), 4000, () => `told (${wecho()})`);
        ok(html.classList.contains('exm-on') && !window.FX.wins[0].closed, 'nothing closed');
      },
    },
    {
      name: 'fix: an exception while leaving does not leave the tab and the window locked',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const root = $('.compose');
        root.querySelector = () => {
          throw new Error('Gmail changed');
        };
        keys('`');
        await until(() => echo() === t('draftFailed'), 3000, () => `told (${echo()})`);
        await until(() => !area.readOnly, 1000, 'window unlocked');
        ok(html.classList.contains('exm-on'), 'still on the screen');
      },
    },
    {
      name: 'fix: closing the window while the tab takes its text, with a failing copy, is noted at the next open',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}ours`);
        composeBody().append('theirs');
        await sleep(50);
        window.FX.wire = (who, m) => m.type === 'locked';
        keys('`');
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('pushChanged'), 4000, () => `told (${echo()})`);
        await until(() => $('.exm-message .exm-mode').textContent.includes(t('draftWindowKept')), 2000, 'mode line');
        window.FX.wire = null;
        await sleep(900);
        keys('w');
        await until(() => window.FX.wins.length === 2, 3000, 'opened again');
        await winReady();
        eq(wecho(), t('pushChanged'), 'told in the window too');
      },
    },
    {
      name: 'fix: dragging a pane border with the draft window open works',
      query: 'dw=1',
      async run() {
        await winDraft();
        const bad = [];
        const note = (e) => bad.push(e.message);
        window.addEventListener('error', note);
        const bar = $('.exm-split-h');
        bar.setPointerCapture = () => {};
        for (const type of ['pointerdown', 'pointerup']) bar.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: 300, clientY: 300 }));
        window.removeEventListener('error', note);
        eq(bad.join(), '', 'errors');
        eq(document.activeElement.id, 'exm', 'focus');
      },
    },
    {
      name: 'fix: a draft that ends while its window is still opening does not leave the tab undiscardable',
      async run() {
        const { bg, c, send } = await background();
        bg.tabs = [];
        c.tabs = { update: async (id, o) => bg.tabs.push(o.autoDiscardable) };
        const create = c.windows.create;
        c.windows.create = async (o) => (await sleep(150), create(o));
        const tab = { id: 5, windowId: 1, autoDiscardable: true };
        const opened = send({ type: 'exm-draft-open', key: 'K' }, { tab });
        await sleep(50);
        bg.onMessage({ type: 'exm-draft-end' }, { tab }, () => {});
        await opened;
        await sleep(50);
        eq(bg.tabs.join(), 'false,true', 'kept, then as before');
        c.windows.create = async () => {
          throw new Error('no');
        };
        eq((await send({ type: 'exm-draft-open', key: 'K' }, { tab })).ok, false, 'failed');
        await sleep(50);
        eq(bg.tabs.join(), 'false,true,false,true', 'a window that cannot open keeps nothing');
      },
    },
    {
      name: 'fix: the key list shows keys in the order of the explanation',
      query: 'dw=1',
      async run() {
        keys('?');
        eq(chipsOf(document, 'help_editMark'), 'C-Space|C-@|C-x C-x|C-x h', 'mark');
        eq(chipsOf(document, 'help_editKill'), 'C-k|M-d|M-Backspace|C-w', 'kill');
        eq(chipsOf(document, 'help_editUndo'), 'C-/|C-_|C-z|C-x u', 'undo');
        eq(chipsOf(document, 'help_editRedo'), 'C-Z', 'redo');
      },
    },
    {
      name: 'fix: with Japanese input on, browser keys are passed and M-< works; the next key of C-x and C-u is typed without it',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}one two|`);
        const p = (code, o) => key('Process', { code, ...o }, area).defaultPrevented;
        for (const code of ['KeyV', 'Digit0']) ok(!p(code, { ctrlKey: true }), `Ctrl ${code}`);
        ok(!p('KeyV', { ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+V');
        area.setSelectionRange(0, 2);
        ok(!p('KeyC', { ctrlKey: true }), 'Ctrl+C with a mouse selection');
        area.setSelectionRange(9, 9);
        ok(p('Comma', { altKey: true, shiftKey: true }), 'M-<');
        eq(area.selectionStart, 0, 'moved to the start');
        // 続きを待つ間は読み取り専用にして、日本語入力の変換を始めさせない
        C('x', area);
        ok(area.readOnly, 'C-x-');
        key('h', {}, area);
        ok(!area.readOnly, 'after C-x h');
        eq(area.selectionEnd, area.value.length, 'selected');
        C('u', area);
        ok(area.readOnly, 'C-u-');
        C('g', area);
        ok(!area.readOnly, 'after C-g');
        ok(!key('F4', { altKey: true }, area).defaultPrevented, 'Alt+F4');
        C('x', area);
        ok(!key('F4', { altKey: true }, area).defaultPrevented, 'Alt+F4 after C-x');
      },
    },
    {
      name: 'fix: text typed without a key (emoji panel, dead keys) does not replace the shown region',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}one two|`);
        key(' ', { ctrlKey: true, code: 'Space' }, area);
        C('a', area);
        ok(area.selectionStart !== area.selectionEnd, 'region shown');
        area.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '😀', bubbles: true, cancelable: true }));
        eq(area.selectionStart, area.selectionEnd, 'collapsed');
        eq(area.selectionStart, HEAD.length, 'at point');
      },
    },
    {
      name: 'fix: C-c C-k closes a window that lost its tab, C-g during a send says it cannot stop',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        window.FX.wire = (who, m) => m.type === 'go';
        cc('c');
        await wanswer('y');
        await until(() => window.FX.fronted.length, 2000, 'running');
        C('g', area);
        eq(wecho(), t('draftCannotQuit'), 'C-g');
        window.FX.tabPort.disconnect();
        await until(() => !area.readOnly, 2000, 'lost');
        cc('k');
        const input = await wprompt();
        input.value = 'yes';
        key('Enter', {}, input);
        await winClosed();
      },
    },
    {
      name: 'fix: moving the cursor is remembered when a window is closed whose text cannot be saved',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        composeBody().append('theirs');
        area.focus();
        area.setSelectionRange(2, 2);
        await sleep(600);
        window.FX.closeWindow();
        await until(() => echo() === t('pushChanged'), 5000, 'closed');
        keys('w');
        await until(() => window.FX.wins.length === 2, 3000, 'again');
        eq((await winReady()).selectionStart, 2, 'same place');
      },
    },
    {
      name: 'fix: a send that fails after the window was closed is told, and w opens the draft again',
      query: 'dw=1&deaf=1',
      async run() {
        const area = await winDraft();
        const text = area.value;
        cc('c');
        await wanswer('y');
        await until(() => window.FX.sent, 4000, 'pressed');
        window.FX.closeWindow();
        await until(() => echo() === t('sendFailedWindow'), 13000, () => `told (${echo()})`);
        keys('w');
        await until(() => window.FX.wins.length === 2, 3000, 'again');
        eq((await winReady()).value, text, 'same text');
        eq(window.FX.sent, 1, 'once');
      },
    },
    {
      name: 'fix: while a prompt is open in the tab, the window is told that the tab is busy',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        keys('/');
        await until(() => $('.exm-echo input'), 1000, 'prompt');
        area.focus = () => {}; // 本物は別のウィンドウなので、タブの入力からフォーカスを奪わない (奪うと、質問が取り消される)
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(() => wecho() === t('draftTabBusy'), 2000, () => `busy (${wecho()})`);
        ok($('.exm-echo input'), 'the prompt stays');
      },
    },
    {
      name: 'fix: the draft on the screen also asks before it copies over Gmail changes',
      async run() {
        const area = await newDraft();
        area.value += 'ours';
        area.dispatchEvent(new Event('input'));
        composeBody().append('theirs');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        const asked = () => $('.exm-prompt')?.textContent.startsWith(t('askOverwrite'));
        await until(asked, 4000, () => `asks (${echo()})`);
        answer('n');
        eq(echo(), t('pushChanged'), 'told');
        ok(composeBody().innerText.includes('theirs'), 'kept');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(asked, 4000, 'asks again');
        answer('y');
        await until(() => echo() === t('draftSaved'), 4000, () => echo());
        ok(!composeBody().innerText.includes('theirs'), 'overwritten');
      },
    },
    {
      name: 'fix: draftpage.html loads the same scripts as draft.html, and drafts text files are in the manifest',
      async run() {
        const scripts = async (u) => [...(await (await fetch(u)).text()).matchAll(/src="(?:\/ext\/)?([^"]+)"/g)].map((m) => m[1]).join();
        eq(await scripts('/draftpage.html'), await scripts('/ext/draft.html'), 'scripts');
      },
    },
    {
      name: 'fix: the fake draft window opens without waiting for the server',
      query: 'dw=1',
      async run() {
        // 通信を待つと、並べて動かしたときに 3 秒を超え、画面内の下書きに切り替わることがある
        await winDraft();
        eq(W().performance.getEntriesByType('resource').length, 0, 'files loaded by the window');
        eq(performance.getEntriesByType('resource').filter((e) => e.name.includes('/draftpage.html?')).length, 0, 'the page itself');
      },
    },
    {
      name: 'options: turning the window setting off gives the clipboard permission back',
      async run() {
        const o = await optionsPage({ draftWindow: true }, { grant: true });
        o.doc.getElementById('draftWindow').click();
        await until(() => o.log.includes('remove'), 1000, 'removed');
      },
    },
    {
      name: 'edit: C-t, M-u M-l M-c, M-m, M-\\\\, M-^, M-{ M-}, C-l',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}ab|cd`);
        const body = () => area.value.slice(HEAD.length);
        const put = (s) => {
          const i = s.indexOf('|');
          area.value = HEAD + s.replace('|', '');
          area.dispatchEvent(new Event('input'));
          area.setSelectionRange(HEAD.length + i, HEAD.length + i);
        };
        const now = () => `${body().slice(0, area.selectionStart - HEAD.length)}|${body().slice(area.selectionStart - HEAD.length)}`;
        C('t', area);
        eq(now(), 'acb|d', 'C-t');
        put('ab|');
        C('t', area);
        eq(now(), 'ba|', 'C-t at the end of a line swaps the two before');
        put('|hello WORLD foo');
        M('u', area);
        eq(now(), 'HELLO| WORLD foo', 'M-u');
        M('l', area);
        eq(now(), 'HELLO world| foo', 'M-l');
        M('c', area);
        eq(now(), 'HELLO world Foo|', 'M-c');
        put('  foo|');
        M('m', area);
        eq(now(), '  |foo', 'M-m');
        put('a  | \tb');
        key('\\', { altKey: true }, area);
        eq(now(), 'a|b', 'M-\\');
        put('one  \n   tw|o');
        key('^', { altKey: true, shiftKey: true }, area);
        eq(now(), 'one| two', 'M-^');
        put('|a\nb\n\n\nc\nd');
        key('}', { altKey: true, shiftKey: true }, area);
        eq(now(), 'a\nb\n|\n\nc\nd', 'M-}');
        key('}', { altKey: true, shiftKey: true }, area);
        eq(now(), 'a\nb\n\n\nc\nd|', 'M-} to the end');
        key('{', { altKey: true, shiftKey: true }, area);
        eq(now(), 'a\nb\n\n|\nc\nd', 'M-{');
        // 区切り行は壊さない
        const v = area.value;
        area.setSelectionRange(HEAD.length, HEAD.length);
        key('^', { altKey: true, shiftKey: true }, area);
        eq(area.value, v, 'M-^ does not join the separator');
        eq(wecho(), t('readOnly'), 'told');
        put(`${'x\n'.repeat(100)}|${'x\n'.repeat(100)}`);
        area.scrollTop = 0;
        C('l', area);
        ok(area.scrollTop > area.clientHeight, 'C-l shows the cursor');
        const mid = area.scrollTop;
        area.scrollTop = mid + area.clientHeight / 3;
        C('l', area);
        ok(Math.abs(area.scrollTop - mid) < 2, 'in the middle');
      },
    },
    {
      name: 'edit: C-m and C-i, C-u with Enter, arrows and Backspace, C-u C-SPC, C-u 0 C-k',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abcdef`);
        const body = () => area.value.slice(HEAD.length);
        const at = () => area.selectionStart - HEAD.length;
        C('m', area);
        eq(body(), '\nabcdef', 'C-m');
        C('i', area);
        eq(body(), '\n\tabcdef', 'C-i');
        C('u', area);
        key('ArrowRight', {}, area);
        eq(at(), 6, 'C-u right');
        C('u', area);
        key('2', {}, area);
        key('Backspace', {}, area);
        eq(body(), '\n\tabef', 'C-u 2 Backspace');
        C('u', area);
        key('0', {}, area);
        C('k', area);
        eq(body(), '\nef', 'C-u 0 C-k');
        C('u', area);
        key('2', {}, area);
        key('Enter', {}, area);
        eq(body(), '\n\n\nef', 'C-u 2 Enter');
        key(' ', { ctrlKey: true, code: 'Space' }, area);
        C('e', area);
        C('u', area);
        key(' ', { ctrlKey: true, code: 'Space' }, area);
        eq(at(), 3, 'C-u C-SPC goes to the mark');
      },
    },
    {
      name: 'edit: C-w from the end of the region joins in front when the cursor is before the mark, M-w says it copied',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}one two three|`);
        key(' ', { ctrlKey: true, code: 'Space' }, area);
        M('b', area);
        M('Backspace', area);
        C('w', area);
        C('y', area);
        eq(area.value.slice(HEAD.length), 'one threetwo ', 'in front, as Emacs does');
        key(' ', { ctrlKey: true, code: 'Space' }, area);
        C('a', area);
        M('w', area);
        eq(wecho(), t('regionCopied'), 'told');
      },
    },

    // ---------- 2 回目のコードレビューで見つかったもの ----------
    {
      name: 'fix2: C-g after C-x or C-u, and text typed without a key, end a chain of kills and M-y',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|one\ntwo\nthree\nfour`);
        const b = HEAD.length;
        const put = (s) => {
          setText(area, HEAD + s);
          area.setSelectionRange(b, b);
        };
        for (const prefix of ['x', 'u']) {
          put('one\ntwo');
          C('k', area);
          C(prefix, area);
          C('g', area);
          C('k', area);
          C('y', area);
          eq(area.value.slice(b), '\ntwo', `C-${prefix} C-g: only the second kill`);
          C(prefix, area);
          C('g', area);
          M('y', area);
          eq(wecho(), t('notYank'), `C-${prefix} C-g, then M-y`);
          eq(area.value.slice(b), '\ntwo', 'nothing replaced');
        }
        // 絵文字のパネルや音声入力、メニューの「元に戻す」は、キーを通らない
        for (const inputType of ['insertText', 'historyUndo']) {
          put('');
          C('y', area);
          area.dispatchEvent(new InputEvent('beforeinput', { inputType, data: 'x', bubbles: true, cancelable: true }));
          M('y', area);
          eq(wecho(), t('notYank'), `${inputType}, then M-y`);
        }
      },
    },
    {
      name: 'fix2: a click, or a character typed with AltGr, drops a pending C-x or C-u in the window',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}ab|`);
        for (const [label, act] of [
          ['click', () => area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))],
          ['AltGr', () => key('@', { ctrlKey: true, altKey: true }, area)],
        ]) {
          for (const prefix of ['x', 'u']) {
            C(prefix, area);
            ok(area.readOnly, 'waiting');
            act();
            ok(!area.readOnly, `${label}: can type`);
            eq(wecho(), '', `${label}: C-${prefix}- is gone`);
            ok(!key('h', {}, area).defaultPrevented, `${label}: h is typed`);
          }
        }
      },
    },
    {
      name: 'fix2: a click drops a pending key in the tab, also in the draft on the screen',
      async run() {
        const down = (el) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        keys('m');
        eq(echo(), 'm-', 'waiting');
        down(lines()[1]);
        eq(echo(), '', 'dropped');
        keys('d');
        eq(tmarks().map((m) => m.trim()).join(''), 'd', 'd is a plain d');
        const area = await newDraft();
        key('x', { ctrlKey: true }, area);
        eq(echo(), 'C-x-', 'waiting in the draft');
        down(area);
        eq(echo(), '', 'dropped in the draft');
        ok(!key('a', {}, area).defaultPrevented, 'a is typed');
      },
    },
    {
      name: 'fix2: the draft stays closed to Japanese input after C-x when the tab locks and unlocks it',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}ab|`);
        C('x', area);
        window.FX.tabPort.postMessage({ type: 'lock' });
        await sleep(50);
        window.FX.tabPort.postMessage({ type: 'unlock' });
        await sleep(50);
        ok(area.readOnly, 'still waiting for the next key');
        key('h', {}, area);
        ok(!area.readOnly, 'after C-x h');
      },
    },
    {
      name: 'fix2: coming back from Gmail puts the focus on the screen when the compose window is gone',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        setText(area, `${area.value}ours`);
        composeBody().append('theirs');
        await sleep(50);
        keys('`');
        await until(() => echo() === t('pushChanged'), 3000, 'stopped');
        await until(() => !area.readOnly, 1000, 'unlocked');
        keys('`');
        await until(() => !html.classList.contains('exm-on'), 3000, 'Gmail screen');
        $('.compose').remove();
        const box = window.FX.el('input', {});
        document.body.append(box);
        box.focus();
        window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
        await until(() => html.classList.contains('exm-on'), 2000, 'terminal');
        eq(echo(), t('composeGone'), 'told');
        ok($('#exm').contains(document.activeElement), 'focus on the screen');
        keys('w');
        ok((await winReady()).value.includes('ours'), 'our text is still there');
      },
    },
    {
      name: 'fix2: C-g while the tab is being brought to the front brings the window back, and a failure there is quiet',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        const lost = [];
        W().addEventListener('unhandledrejection', (e) => lost.push(String(e.reason)));
        window.FX.wire = (who, m) => m.type === 'ack';
        for (const fails of [false, true]) {
          window.FX.fronted.length = 0;
          let go;
          window.FX.frontGate = () => new Promise((resolve, reject) => (go = () => (fails ? reject(new Error('No tab')) : resolve())));
          C('x', area);
          C('s', area);
          await until(() => go, 5000, 'bringing the tab to the front');
          C('g', area);
          await until(() => !area.readOnly, 1000, 'stopped');
          eq(wecho(), t('quit'), 'quit');
          window.FX.fronted.length = 0;
          go();
          await sleep(150);
          eq(window.FX.fronted.join(), fails ? '' : 'tab,win', fails ? 'nothing' : 'the window is in front again');
        }
        eq(lost.join(), '', 'no unhandled rejection');
      },
    },
    ...[false, true].map((refused) => ({
      name: `fix3: a stopped save that brings the tab to the front late ${refused ? 'does not leave the window behind when the next send is refused' : 'does not cover the tab during the next send'}`,
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        let go;
        window.FX.wire = (who, m) => m.type === 'ack';
        window.FX.frontGate = () => new Promise((resolve) => (go = resolve));
        C('x', area);
        C('s', area);
        await until(() => go, 5000, 'bringing the tab to the front');
        C('g', area);
        await until(() => !area.readOnly, 1000, 'stopped');
        await sleep(600); // タブの側の保存が終わるまで
        window.FX.frontGate = null;
        // 送信を途中で止めておく: 断られるときは返事 (ack) の前、そうでなければタブを手前に出した後
        window.FX.wire = (who, m) => m.type === (refused ? 'ack' : 'go');
        cc('c');
        await wanswer('y');
        if (!refused) await until(() => window.FX.fronted.length, 2000, 'the tab is in front for the send');
        await sleep(100);
        go();
        await sleep(100);
        ok(!window.FX.fronted.includes('win'), `the tab stays in front (${window.FX.fronted})`);
        if (!refused) return;
        window.FX.wire = null;
        window.FX.tabPort.postMessage({ type: 'ack', id: 2, busy: true });
        await until(() => wecho() === t('draftTabBusy'), 1000, () => `refused (${wecho()})`);
        eq(window.FX.fronted.join(), 'tab,win', 'the window is in front again');
      },
    })),
    {
      name: 'fix2: C-u 2 C-d and C-u 2 Backspace count characters also with a region; without a number the region goes',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}abcdef|`);
        const b = HEAD.length;
        const region = (from, to) => {
          setText(area, `${HEAD}abcdef`);
          area.setSelectionRange(b + from, b + from);
          key(' ', { ctrlKey: true, code: 'Space' }, area);
          for (let i = from; i < to; i++) C('f', area);
          for (let i = from; i > to; i--) C('b', area);
        };
        const count = (n) => (C('u', area), key(n, {}, area));
        region(4, 1);
        count('2');
        C('d', area);
        eq(area.value.slice(b), 'adef', 'C-u 2 C-d after point');
        region(1, 4);
        count('2');
        key('Backspace', {}, area);
        eq(area.value.slice(b), 'abef', 'C-u 2 Backspace before point');
        for (const k of ['d', 'h']) {
          region(1, 4);
          C(k, area);
          eq(area.value.slice(b), 'aef', `C-${k} deletes the region`);
        }
        C('h', area);
        eq(area.value.slice(b), 'ef', 'C-h deletes the character before');
        C('h', area);
        eq(wecho(), t('readOnly'), 'not into the separator');
        area.setSelectionRange(0, 0);
        C('h', area);
        eq(wecho(), t('beginningOfBuffer'), 'at the beginning');
      },
    },
    {
      name: 'fix2: C-t next to the separator and on empty lines never breaks it',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|`);
        const b = HEAD.length;
        const v = area.value;
        const sep = v.indexOf(SEP);
        for (let p = sep - 1; p <= b; p++) {
          area.setSelectionRange(p, p);
          C('t', area);
          ok(area.value.split('\n').includes(SEP), `separator at ${p - sep}`);
          setText(area, v);
        }
        setText(area, `${HEAD}ab\ncd`);
        area.setSelectionRange(b, b);
        C('t', area);
        eq(wecho(), t('readOnly'), 'first character of the body');
        setText(area, `${HEAD}ab\n\ncd`);
        area.setSelectionRange(b + 3, b + 3);
        C('t', area);
        eq(area.value.slice(b), 'a\nb\ncd', 'an empty line, as Emacs does');
        area.setSelectionRange(0, 0);
        C('t', area);
        ok(area.value.startsWith('To: '), 'nothing before the first character');
      },
    },
    {
      name: 'fix2: moving the cursor sends only its place, and the mode line shows the line',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}one\ntw|o`);
        const got = [];
        window.FX.wire = (who, m) => void (who === 'win' && got.push(m));
        await sleep(400);
        got.length = 0;
        area.setSelectionRange(HEAD.length, HEAD.length);
        await until(() => got.length, 2000, 'place sent');
        eq(JSON.stringify(got), JSON.stringify([{ type: 'pos', pos: HEAD.length }]), 'no text');
        ok(w$('.exm-mode').textContent.includes('  L4  (Draft'), `mode line: ${w$('.exm-mode').textContent}`);
        C('n', area);
        await until(() => w$('.exm-mode').textContent.includes('  L5  (Draft'), 1000, 'line 5');
      },
    },
    {
      name: 'fix2: open key lists follow the draft window setting and keep the filter',
      query: 'pip=1',
      async run() {
        const on = { draftWindow: { newValue: true } };
        const change = (c, area = 'sync') => window.FX.changeListeners.forEach((fn) => fn(c, area));
        keys('?');
        key('?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
        const pip = (await until(() => $('iframe.fake-pip'), 2000, 'window')).contentDocument;
        const f = window.FX.el('iframe', { src: '/helppage.html' });
        document.body.append(f);
        await until(() => f.contentDocument?.querySelector('table'), 3000, 'page');
        const page = f.contentDocument;
        ok(chipsOf(page, 'help_editFix').startsWith('C-t|'), 'on by default');
        f.contentWindow.__change({ draftWindow: { newValue: false } }, 'sync');
        for (const doc of [document, pip, page]) eq(chipsOf(doc, 'help_editFix'), '(no row)', 'off');
        for (const doc of [pip, page]) {
          doc.querySelector('.exm-filter').value = 'M-t';
          doc.querySelector('.exm-filter').dispatchEvent(new Event('input'));
        }
        change(on);
        f.contentWindow.__change(on, 'sync');
        for (const doc of [document, pip, page]) ok(chipsOf(doc, 'help_editFix').startsWith('C-t|'), 'on');
        for (const doc of [pip, page]) {
          eq(doc.querySelector('.exm-filter').value, 'M-t', 'filter kept');
          eq([...doc.querySelectorAll('td.k')].filter((x) => !x.parentNode.hidden).length, 1, 'and applied');
        }
        change({ draftBuffer: { newValue: false } });
        f.contentWindow.__change({ draftBuffer: { newValue: false } }, 'sync');
        for (const doc of [document, pip, page]) eq(chipsOf(doc, 'help_editFix'), '(no row)', 'without the draft buffer');
      },
    },
    {
      name: 'fix2: options: a setting that could not be saved, or was changed elsewhere, also updates the clipboard button',
      async run() {
        const o = await optionsPage({ draftWindow: false }, { grant: false, failSet: true });
        const box = o.doc.getElementById('draftWindow');
        const note = o.doc.getElementById('clipboard');
        box.click();
        await until(() => !box.checked, 1000, 'reverted');
        await sleep(50);
        ok(note.hidden, 'no button for a setting that is off');
        o.change({ draftWindow: { newValue: true } });
        await until(() => !note.hidden, 1000, 'button');
        o.change({ draftBuffer: { newValue: false } });
        await until(() => note.hidden && box.disabled, 1000, 'without the draft buffer');
      },
    },
    {
      name: 'fix2: options: a slow answer about the permission does not bring the button back',
      async run() {
        const o = await optionsPage({ draftWindow: true }, { grant: false, slow: 200 });
        await sleep(20);
        o.doc.getElementById('draftBuffer').click();
        await sleep(400);
        ok(o.doc.getElementById('clipboard').hidden, 'hidden');
      },
    },
    {
      name: 'edit: M-t swaps words, C-x C-o deletes blank lines',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|`);
        const b = HEAD.length;
        const run = (s, act) => {
          const i = s.indexOf('|');
          setText(area, HEAD + s.replace('|', ''));
          area.setSelectionRange(b + i, b + i);
          act();
          const v = area.value.slice(b);
          const p = area.selectionStart - b;
          return `${v.slice(0, p)}|${v.slice(p)}`;
        };
        const mt = () => M('t', area);
        eq(run('foo |bar baz', mt), 'bar foo| baz', 'between');
        eq(run('foo, b|ar\nbaz', mt), 'foo, baz\nbar|', 'in a word, over a line');
        eq(run('foo bar|', mt), 'foo bar|', 'no word after');
        eq(wecho(), t('endOfBuffer'), 'told');
        setText(area, `${HEAD}foo`);
        area.setSelectionRange(b - 1, b - 1);
        mt();
        eq(area.value, `${HEAD}foo`, 'the separator is not touched');
        const xo = () => (C('x', area), C('o', area));
        eq(run('a\n\n  \n|\nb', xo), 'a\n|\nb', 'many to one');
        eq(run('a\n|\nb', xo), 'a\n|b', 'one to none');
        eq(run('a|a\n\n\nb', xo), 'a|a\nb', 'after this line');
        eq(run('a|\nb', xo), 'a|\nb', 'nothing to delete');
        eq(run('a\n\n\n|', xo), 'a\n|', 'at the end');
        eq(run('|\n\na', xo), '|\na', 'under the separator');
      },
    },

    // ---------- 下書きの Emacs 風の編集 (draft.js、edit-keys.js) ----------
    {
      name: 'edit: C-a C-e go to the ends of the logical line, C-f C-b move by a character',
      query: 'dw=1',
      async run() {
        const long = 'word '.repeat(60).trim();
        const area = await editDraft(`${HEAD}ab|c 😀d\n${long}\n`);
        const b = HEAD.length;
        C('e', area);
        eq(at(area), JSON.stringify([b + 7, b + 7]), 'C-e');
        C('b', area);
        eq(at(area), JSON.stringify([b + 6, b + 6]), 'C-b before d');
        C('b', area);
        eq(at(area), JSON.stringify([b + 4, b + 4]), 'C-b over the emoji');
        C('f', area);
        eq(at(area), JSON.stringify([b + 6, b + 6]), 'C-f over the emoji');
        C('a', area);
        eq(at(area), JSON.stringify([b, b]), 'C-a');
        // 折り返す長い行でも、論理行の端
        area.setSelectionRange(b + 20, b + 20);
        C('e', area);
        eq(area.selectionStart, b + 8 + long.length, 'C-e on a wrapped line');
        C('a', area);
        eq(area.selectionStart, b + 8, 'C-a on a wrapped line');
      },
    },
    {
      name: 'edit: C-n C-p move by line, M-< M-> go to the ends and set the mark',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}ab|c\ndef\nghi`);
        const b = HEAD.length;
        C('n', area);
        eq(area.selectionStart, b + 6, 'C-n');
        C('p', area);
        eq(area.selectionStart, b + 2, 'C-p');
        M('>', area, { shiftKey: true, code: 'Period' });
        eq(area.selectionStart, area.value.length, 'M->');
        eq(wecho(), t('markSet'), 'M-> sets the mark');
        M('<', area, { shiftKey: true, code: 'Comma' });
        eq(area.selectionStart, 0, 'M-<');
        // マークは M-< の前の位置 (末尾)
        key('x', { ctrlKey: true }, area);
        key('x', { ctrlKey: true }, area);
        eq(at(area), JSON.stringify([0, area.value.length]), 'C-x C-x goes back and shows the region');
      },
    },
    {
      name: 'edit: Mac Option+Shift+, is M-<',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}abc|`);
        key('¯', { altKey: true, shiftKey: true, code: 'Comma' }, area);
        eq(area.selectionStart, 0, 'M-<');
      },
    },
    {
      name: 'edit: C-SPC then moves extend the region, C-g clears it, typing does not replace it',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abcdef`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        eq(wecho(), t('markSet'), 'mark set');
        C('f', area);
        C('f', area);
        eq(at(area), JSON.stringify([b, b + 2]), 'region by C-f');
        C('e', area);
        eq(at(area), JSON.stringify([b, b + 6]), 'region by C-e');
        key('g', { ctrlKey: true }, area);
        eq(at(area), JSON.stringify([b + 6, b + 6]), 'C-g clears the region at point');
        key(' ', { ctrlKey: true }, area);
        C('b', area);
        const typed = key('x', {}, area);
        ok(!typed.defaultPrevented, 'the letter is typed');
        eq(at(area), JSON.stringify([b + 5, b + 5]), 'typing collapses to point first');
        // 日本語入力の始まりのキー (Process) も同じ
        key(' ', { ctrlKey: true }, area);
        C('b', area);
        key('Process', { keyCode: 229 }, area);
        eq(at(area), JSON.stringify([b + 4, b + 4]), 'IME start collapses to point');
      },
    },
    {
      name: 'edit: C-SPC twice deactivates, arrows extend while the mark is shown',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc\ndef`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        key('ArrowRight', {}, area);
        key('ArrowDown', {}, area);
        eq(at(area), JSON.stringify([b, b + 5]), 'arrows extend');
        key('End', {}, area);
        eq(at(area), JSON.stringify([b, b + 7]), 'End extends to the end of the line');
        key(' ', { ctrlKey: true }, area);
        key(' ', { ctrlKey: true }, area);
        eq(wecho(), t('markDeactivated'), 'second C-SPC');
        eq(at(area), JSON.stringify([b + 7, b + 7]), 'no region');
        ok(!key('ArrowLeft', {}, area).defaultPrevented, 'arrows are the browser\'s again');
      },
    },
    {
      name: 'edit: C-k kills to the end of the line, C-k C-k joins, C-y yanks it back',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc\ndef\n  \nghi`);
        const b = HEAD.length;
        C('k', area);
        eq(area.value.slice(b), '\ndef\n  \nghi', 'rest of the line');
        C('k', area);
        eq(area.value.slice(b), 'def\n  \nghi', 'the newline at the end of a line');
        C('e', area);
        C('k', area);
        eq(area.value.slice(b), 'def  \nghi', 'joins the next line');
        C('k', area);
        eq(area.value.slice(b), 'defghi', 'a line of only spaces goes with its newline');
        // 続けた C-k は 1 件 (C-e で切れる)
        C('y', area);
        eq(area.value.slice(b), 'def\n  \nghi', 'C-y gives the last chain');
        C('a', area);
        C('y', area);
        eq(area.value.slice(b), 'def\n  \n\n  \nghi', 'still the same chain');
        C('n', area);
        C('n', area);
        C('e', area);
        C('k', area);
        C('k', area);
        C('k', area);
        C('k', area);
        C('k', area);
        eq(wecho(), t('endOfBuffer'), 'C-k at the end');
        area.setSelectionRange(b, b);
        C('y', area);
        ok(area.value.slice(b).startsWith('\n  \ndef'), 'C-k at the end did not add an empty kill');
      },
    },
    {
      name: 'edit: C-u 2 C-k, C-u 3 C-f, C-u 4 a',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|a1\na2\na3`);
        const b = HEAD.length;
        C('u', area);
        key('2', {}, area);
        C('k', area);
        eq(area.value.slice(b), 'a3', 'two lines');
        C('u', area);
        key('3', {}, area);
        C('f', area);
        eq(area.selectionStart, b + 2, 'three characters (stops at the end)');
        C('u', area);
        const e = key('x', {}, area);
        ok(e.defaultPrevented, 'C-u x is ours');
        eq(area.value.slice(b), 'a3xxxx', 'four x');
      },
    },
    {
      name: 'edit: C-w kills the region, M-w copies it, both need a mark',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|one two`);
        const b = HEAD.length;
        C('w', area);
        eq(wecho(), t('noMark'), 'no mark');
        key(' ', { ctrlKey: true }, area);
        M('f', area);
        M('w', area, { code: 'KeyW' });
        eq(at(area), JSON.stringify([b + 3, b + 3]), 'M-w leaves the text and the region');
        eq(area.value.slice(b), 'one two', 'nothing deleted');
        C('e', area);
        C('y', area);
        eq(area.value.slice(b), 'one twoone', 'M-w copied');
        // マークは C-y の始まりに残る。C-w で入れたばかりの文を切り取る
        C('w', area);
        eq(area.value.slice(b), 'one two', 'C-w from the yank mark');
      },
    },
    {
      name: 'edit: a mouse selection is the region for C-w even with an old mark',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abcdef`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        key('g', { ctrlKey: true }, area);
        area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        area.setSelectionRange(b + 3, b + 5);
        C('w', area);
        eq(area.value.slice(b), 'abcf', 'the selection, not mark to point');
      },
    },
    {
      name: 'edit: the mark moves with edits before it',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}ab|cd`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        key('g', { ctrlKey: true }, area);
        area.setSelectionRange(b, b);
        W().document.execCommand('insertText', false, 'XYZ');
        C('e', area);
        key('x', { ctrlKey: true }, area);
        key('x', { ctrlKey: true }, area);
        eq(area.selectionStart, b + 5, 'mark after the insert');
      },
    },
    {
      name: 'edit: kills and yanks that would break the separator are refused',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`To: a@example.com\nSubject: hi|\n${SEP}\nbody`);
        const before = area.value;
        C('k', area);
        eq(wecho(), t('readOnly'), 'C-k into the separator');
        eq(area.value, before, 'unchanged');
        key(' ', { ctrlKey: true }, area);
        C('n', area);
        C('n', area);
        C('w', area);
        eq(wecho(), t('readOnly'), 'C-w over the separator');
        eq(area.value, before, 'unchanged');
        C('y', area);
        eq(wecho(), t('killRingNoClipboard'), 'nothing was killed');
        const s = before.indexOf(SEP) + 4;
        area.setSelectionRange(b0(area), b0(area));
        M('d', area, { code: 'KeyD' });
        area.setSelectionRange(s, s);
        C('y', area);
        eq(wecho(), t('readOnly'), 'C-y inside the separator');
        C('d', area);
        eq(wecho(), t('readOnly'), 'C-d inside the separator');
        eq(area.value, before.replace('body', ''), 'only M-d deleted');
      },
    },
    {
      name: 'edit: C-y with a region shown puts the text at point and keeps the region text',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        const b = HEAD.length;
        C('k', area);
        W().document.execCommand('insertText', false, 'xyz');
        C('a', area);
        key(' ', { ctrlKey: true }, area);
        C('f', area);
        C('y', area);
        eq(area.value.slice(b), 'xabcyz', 'inserted at point');
        eq(area.selectionStart, area.selectionEnd, 'no region');
      },
    },
    {
      name: 'edit: M-f M-b M-d move and kill by words (Japanese too)',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|hello, world 日本語の文`);
        const b = HEAD.length;
        M('f', area);
        eq(area.selectionStart, b + 5, 'M-f to the end of hello');
        M('f', area);
        eq(area.selectionStart, b + 12, 'M-f over the comma');
        M('b', area);
        eq(area.selectionStart, b + 7, 'M-b');
        area.setSelectionRange(b + 13, b + 13);
        M('d', area);
        ok(area.value.length < b + 18 && !area.value.slice(b).startsWith('hello, world 日'), 'M-d kills a Japanese word');
      },
    },
    {
      name: 'edit: C-d deletes, C-o opens a line, C-/ undoes',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}a|bc`);
        const b = HEAD.length;
        C('d', area);
        eq(area.value.slice(b), 'ac', 'C-d');
        C('o', area);
        eq(area.value.slice(b), 'a\nc', 'C-o');
        eq(area.selectionStart, b + 1, 'C-o keeps the cursor');
        key('/', { ctrlKey: true, code: 'Slash' }, area);
        eq(area.value.slice(b), 'ac', 'C-/ undoes C-o');
        C('e', area);
        C('d', area);
        eq(wecho(), t('endOfBuffer'), 'C-d at the end');
      },
    },
    {
      name: 'edit: C-x h selects all, then C-x C-s is still a prefix (not the browser cut)',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        key('x', { ctrlKey: true }, area);
        key('h', {}, area);
        eq(at(area), JSON.stringify([0, area.value.length]), 'all');
        const e = key('x', { ctrlKey: true }, area);
        ok(e.defaultPrevented, 'C-x is ours while the mark is shown');
        eq(wecho(), 'C-x-', 'prefix');
        key('g', { ctrlKey: true }, area);
        // マウスで選んだときは、今までどおりブラウザの切り取り
        area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        area.setSelectionRange(0, 3);
        ok(!key('x', { ctrlKey: true }, area).defaultPrevented, 'C-x cuts a mouse selection');
      },
    },
    {
      name: 'edit: C-e with Japanese input on (Process) still moves',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        key('Process', { ctrlKey: true, code: 'KeyE' }, area);
        eq(area.selectionStart, area.value.length, 'C-e');
      },
    },
    {
      name: 'edit: M-> scrolls the draft to the cursor',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|${'line\n'.repeat(200)}end`);
        area.scrollTop = 0;
        M('>', area, { shiftKey: true, code: 'Period' });
        ok(area.scrollTop > 0, 'scrolled down');
        ok(area.scrollTop + area.clientHeight >= area.scrollHeight - 40, 'to the end');
        M('<', area, { shiftKey: true, code: 'Comma' });
        eq(area.scrollTop, 0, 'back to the top');
      },
    },
    {
      name: 'edit: C-x C-x needs a mark, C-@ sets it, C-_ and C-x u undo',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        const b = HEAD.length;
        key('x', { ctrlKey: true }, area);
        key('x', { ctrlKey: true }, area);
        eq(wecho(), t('noMark'), 'no mark yet');
        key('@', { ctrlKey: true, shiftKey: true, code: 'Digit2' }, area);
        eq(wecho(), t('markSet'), 'C-@');
        C('e', area);
        eq(at(area), JSON.stringify([b, b + 3]), 'region from C-@');
        key('g', { ctrlKey: true }, area);
        C('o', area);
        key('_', { ctrlKey: true, shiftKey: true, code: 'Minus' }, area);
        eq(area.value.slice(b), 'abc', 'C-_');
        C('o', area);
        key('x', { ctrlKey: true }, area);
        key('u', {}, area);
        eq(area.value.slice(b), 'abc', 'C-x u');
      },
    },
    {
      name: 'edit: C-SPC with Japanese input on (Process) sets the mark',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        key('Process', { ctrlKey: true, code: 'Space' }, area);
        eq(wecho(), t('markSet'), 'mark set');
        C('f', area);
        eq(area.selectionEnd - area.selectionStart, 1, 'region');
      },
    },
    {
      name: 'edit: Alt+Shift+, on a layout where it types ; is not M-<',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}abc|`);
        const p = area.selectionStart;
        key(';', { altKey: true, shiftKey: true, code: 'Comma' }, area);
        eq(area.selectionStart, p, 'did not move');
      },
    },
    {
      name: 'edit: C-n with the mark shown extends the region',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc\ndef`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        C('n', area);
        eq(at(area), JSON.stringify([b, b + 4]), 'region to the next line');
      },
    },
    {
      name: 'edit: Ctrl+arrow and PageDown stop showing the region',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc def`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        C('f', area);
        ok(!key('ArrowRight', { ctrlKey: true }, area).defaultPrevented, 'the browser moves');
        area.setSelectionRange(b + 4, b + 4); // ブラウザが動かしたことにする
        C('f', area);
        eq(at(area), JSON.stringify([b + 5, b + 5]), 'C-f does not bring the region back');
      },
    },
    {
      name: 'edit: Tab and paste with the region shown do not replace it; pasted text goes to the kill ring',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        C('f', area);
        key('Tab', { code: 'Tab' }, area);
        eq(area.value.slice(b), 'a\tbc', 'tab at point');
        key(' ', { ctrlKey: true }, area);
        C('f', area);
        const dt = new DataTransfer();
        dt.setData('text/plain', 'pasted');
        area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        eq(area.selectionStart, area.selectionEnd, 'region collapsed before the paste');
        C('e', area);
        C('y', area);
        ok(area.value.endsWith('pasted'), 'C-y gives the pasted text');
      },
    },
    {
      name: 'edit: kills chain only after kills that killed',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|one two three\nfour`);
        const b = HEAD.length;
        M('d', area);
        M('d', area);
        eq(area.value.slice(b), ' three\nfour', 'two words');
        C('k', area);
        C('y', area);
        eq(area.value.slice(b), 'one two three\nfour', 'M-d M-d C-k are one kill');
        // C-f を挟むと別の 1 件
        area.setSelectionRange(b, b);
        C('k', area);
        C('f', area);
        C('k', area);
        C('y', area);
        eq(area.value.slice(b), '\nfour', 'only the last kill (four)');
        // 断られた切り取り (末尾の C-k) のあとは、つながない
        area.value = `${HEAD}ab cd`;
        area.dispatchEvent(new Event('input'));
        area.setSelectionRange(area.value.length, area.value.length);
        M('Backspace', area);
        C('k', area);
        eq(wecho(), t('endOfBuffer'), 'refused');
        M('Backspace', area);
        eq(area.value.slice(b), '', 'all killed');
        C('y', area);
        eq(area.value.slice(b), 'ab ', 'not joined to the kill before the refused one');
      },
    },
    {
      name: 'edit: M-DEL kills the word before (joined in front), C-j breaks the line',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}one two|`);
        const b = HEAD.length;
        M('Backspace', area);
        M('Backspace', area);
        eq(area.value.slice(b), '', 'both words');
        C('y', area);
        eq(area.value.slice(b), 'one two', 'joined in front, in order');
        C('j', area);
        eq(area.value.slice(b), 'one two\n', 'C-j');
      },
    },
    {
      name: 'edit: M-y right after C-y swaps in the kill before',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|aa bb`);
        const b = HEAD.length;
        M('y', area, { code: 'KeyY' });
        eq(wecho(), t('notYank'), 'M-y needs a C-y first');
        M('d', area);
        C('f', area);
        M('d', area);
        eq(area.value.slice(b), ' ', 'two kills');
        C('y', area);
        eq(area.value.slice(b), ' bb', 'C-y gives the newest');
        M('y', area, { code: 'KeyY' });
        eq(area.value.slice(b), ' aa', 'M-y gives the one before');
        // 次の C-y は、M-y で回したところから (Emacs と同じ)
        C('e', area);
        C('y', area);
        eq(area.value.slice(b), ' aaaa', 'C-y after M-y yanks the rotated one');
        M('y', area, { code: 'KeyY' });
        eq(area.value.slice(b), ' aabb', 'and round again');
      },
    },
    {
      name: 'edit: CRLF from a paste is yanked as LF, and M-y replaces just that text',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|xyz`);
        const b = HEAD.length;
        M('d', area);
        const dt = new DataTransfer();
        dt.setData('text/plain', 'a\r\nb');
        area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        area.value = `${HEAD}|tail`.replace('|', '');
        area.dispatchEvent(new Event('input'));
        area.setSelectionRange(b, b);
        C('y', area);
        eq(area.value.slice(b), 'a\nbtail', 'LF');
        M('y', area, { code: 'KeyY' });
        eq(area.value.slice(b), 'xyztail', 'M-y keeps the text after it');
        // 同じ文 (CRLF) をもう一度貼っても、kill ring に二重には入らない
        area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        area.setSelectionRange(b, b + 3);
        replaceAll(area, '');
        // 入っていれば、貼る位置が先頭 (この文) に戻る。入っていなければ、M-y で回した xyz のまま
        C('y', area);
        eq(area.value.slice(b), 'xyztail', 'the same paste was not added again');
      },
    },
    {
      name: 'edit: C-u 3 C-d and C-u 2 C-o',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|abcdef`);
        const b = HEAD.length;
        C('u', area);
        key('3', {}, area);
        C('d', area);
        eq(area.value.slice(b), 'def', 'three deleted');
        C('u', area);
        key('2', {}, area);
        C('o', area);
        eq(area.value.slice(b), '\n\ndef', 'two lines');
        eq(area.selectionStart, b, 'cursor stays');
        // C-u 0 は何もしない (前の文字を消したりしない)
        C('f', area);
        for (const k of ['d', 'o', 'j']) {
          C('u', area);
          key('0', {}, area);
          C(k, area);
        }
        eq(area.value.slice(b), '\n\ndef', `C-u 0 changes nothing`);
      },
    },
    {
      name: 'edit: pure helpers (C-k range, characters, words, the mark after edits)',
      query: 'dw=1',
      async run() {
        const E = window.FX.exmEdit;
        eq(E.killLineEnd('ab\ncd', 1, null), 2, 'to the end of the line');
        eq(E.killLineEnd('ab\ncd', 2, null), 3, 'the newline');
        eq(E.killLineEnd('ab  \ncd', 2, null), 5, 'spaces and the newline');
        eq(E.killLineEnd('ab\ncd', 0, 2), 5, 'two lines up to the end');
        eq(E.killLineEnd('ab', 2, null), 2, 'at the end');
        eq(E.prevChar('a\udc00', 2), 1, 'a lone low surrogate is one character');
        eq(E.nextChar('😀a', 0), 2, 'emoji forward');
        eq(E.prevChar('a😀', 3), 1, 'emoji back');
        eq(E.forwardWord('  ab cd', 0), 4, 'M-f skips spaces');
        eq(E.backwardWord('ab cd  ', 7), 3, 'M-b');
        eq(E.shift('abc', 'aXbc', 2), 3, 'insert before the mark');
        eq(E.shift('abc', 'abXc', 1), 1, 'insert after the mark');
        eq(E.shift('abcdef', 'af', 3), 1, 'the mark inside a deletion');
      },
    },

    // ---------- ラベル (段階 1: o でラベルへ移動、ラベルの一覧の e でラベルを外す) ----------
    ...['', 'lang=en'].map((query) => ({
      name: `label: o to a label moves the row with Move to${query ? ' (en)' : ''}`,
      query,
      async run() {
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt('%all'), 'prompt shows the default');
        $('.exm-echo input').value = `%${LB().work}`;
        key('Enter', {}, $('.exm-echo input'));
        eq(tmarks()[0], 'o', 'mark');
        eq(echo(), t('refileTo', `%${LB().work}`), 'echo');
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().work}:t01`, 'moved');
        ok(rowGone('t01'), 'row gone');
        eq(checks(), 0, 'no checks left');
        ok(!moveMenu(), 'menu closed');
        ok($('#exm').contains(document.activeElement), 'focus back on elecxmail');
        eq(window.FX.created.length, 0, 'nothing created');
      },
    })),
    {
      name: 'label: a Move to menu that will not close does not break the next x',
      query: 'menustay=1',
      async run() {
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => echo().includes(t('done')), 6000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().work}:t01`, 'moved');
        ok($('#exm').contains(document.activeElement), 'focus back');
        await refile(`%${LB().travel}`);
        keys('x');
        await until(() => echo().includes(t('done')), 8000, 'second exec done');
        eq(window.FX.moved.join(' '), `${LB().work}:t01 ${LB().travel}:t02`, 'second move');
      },
    },
    {
      name: 'label: Tab completes label names from the folder pane',
      async run() {
        keys('o');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = `%${LB().work.slice(0, 1)}`;
        key('Tab', {}, input);
        eq(input.value, `%${LB().work}`, 'common prefix');
        ok($('.exm-echo .exm-hint').textContent.includes(`%${LB().reports}`), 'hint lists the nested label');
      },
    },
    {
      name: 'label: picks the exact name when a longer name comes first in the menu',
      query: 'menuorder=reverse',
      async run() {
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().work}:t01`, 'moved to the exact label');
      },
    },
    {
      name: 'label: a label Gmail does not have fails at x without creating it',
      async run() {
        await refileNo('%nolabel');
        eq(tmarks()[0], 'o', 'marked anyway');
        eq(echo(), t('labelNotListed', '%nolabel'), 'warned at mark time');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 4000, 'failed');
        ok(echo().includes(t('labelMissing', '%nolabel')), `reason: ${echo()}`);
        eq(window.FX.created.length, 0, 'nothing created');
        eq(window.FX.moved.length, 0, 'nothing moved');
        eq(tmarks()[0], 'o', 'mark stays');
        eq(checks(), 0, 'own check removed');
        ok(!moveMenu(), 'menu closed');
        ok($('#exm').contains(document.activeElement), 'focus back');
      },
    },
    {
      name: 'label: rows checked in Gmail are unchecked and not moved',
      async run() {
        $$('[role=main] tr.zA')[4].querySelector('[role=checkbox]').click();
        eq(checks(), 1, 'checked in Gmail');
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().work}:t01`, 'only the marked row');
        ok(!rowGone('t05'), 'other row stays');
        eq(checks(), 0, 'other check removed');
      },
    },
    {
      name: 'label: m a then m o moves every row in one operation',
      async run() {
        const ids = $$('[role=main] tr.zA').map((tr) => tr.dataset.id);
        keys('m a');
        await refile(`%${LB().travel}`, 'm o');
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().travel}:${ids.join(',')}`, 'one move');
      },
    },
    {
      name: 'label: keys typed while executing do not reach Gmail, and C-g cleans up',
      query: 'filterdelay=2000',
      async run() {
        await refile(`%${LB().work}`);
        keys('x');
        const input = await until(() => moveMenu()?.querySelector('input.bqf'), 3000, 'menu');
        ok(key('j', {}, input).defaultPrevented, 'j is not typed into the filter');
        key('g', { ctrlKey: true }, input);
        await until(() => echo() === t('quit'), 3000, 'quit');
        ok(!moveMenu(), 'menu closed');
        eq(checks(), 0, 'check removed');
        eq(tmarks()[0], 'o', 'mark stays');
        await sleep(2100);
        eq(window.FX.moved.length + window.FX.created.length, 0, 'nothing done');
      },
    },
    {
      name: 'label: C-g after two Gmail operations in x still says only the last can be undone',
      query: 'filterdelay=600',
      async run() {
        await refile(`%${LB().work}`, 'O');
        await refile(`%${LB().travel}`, 'O');
        await refile(`%${LB().family}`, 'O');
        keys('x');
        await until(() => window.FX.labelOps.length === 2, 12000, 'two');
        key('g', { ctrlKey: true });
        await until(() => echo().startsWith(t('quit')), 8000, 'stopped');
        ok(echo().includes(t('undoLastOnly')), echo());
      },
    },
    {
      name: 'label: empty answer uses the last destination, but never %trash',
      async run() {
        await refile(`%${LB().work}`);
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt(`%${LB().work}`), 'last destination');
        key('Enter', {}, $('.exm-echo input'));
        eq(echo(), t('refileTo', `%${LB().work}`), 'empty uses it');
        await refile('%trash');
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt(`%${LB().work}`), 'not %trash');
      },
    },
    {
      name: 'label: e in a label view removes that label',
      async run() {
        location.hash = `#label/${encodeURIComponent(LB().work)}`;
        await until(() => $('.exm-summary .exm-mode').textContent.includes(`%${LB().work}`), 2000, 'label view');
        keys('e');
        eq(echo(), t('unlabelTo', `%${LB().work}`), 'echo');
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.unlabeled.join(' '), `${LB().work}:t01`, 'label removed');
        eq(window.FX.moved.length, 0, 'not moved');
      },
    },
    {
      name: 'label: o to a label works in the inbox and label views, not in searches (Gmail has no Move to there)',
      async run() {
        location.hash = '#search/foo';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('?foo'), 2000, 'search view');
        await refile(`%${LB().travel}`);
        eq(echo(), t('labelRefileNotHere'), 'refused in a search');
        ok(!tmarks().includes('o'), 'no mark');
        await labelView(LB().work);
        await refile(`%${LB().work}`);
        eq(echo(), t('refileSameLabel', `%${LB().work}`), 'same label refused');
        await refile(`%${LB().travel}`);
        eq(echo(), t('refileTo', `%${LB().travel}`), 'other label');
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().travel}:t01`, 'moved');
      },
    },
    {
      name: 'label: same-label checks ignore case in label views',
      query: 'lang=en',
      async run() {
        await labelView('Work');
        await refile('%work');
        eq(echo(), t('refileSameLabel', '%Work'), 'o');
        await refile('%WORK', 'O');
        eq(echo(), t('copySameLabel', '%Work'), 'O');
      },
    },
    {
      name: 'label: an empty o answer in a label view uses the last label',
      async run() {
        await refile(`%${LB().travel}`);
        keys('u');
        await labelView(LB().work);
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, refilePrompt(`%${LB().travel}`, ['%all', '%trash', '%inbox']), 'default is the last label');
        key('g', { ctrlKey: true }, $('.exm-echo input'));
      },
    },
    {
      name: 'label: Gmail system folders are refused as destinations',
      async run() {
        const local = window.FX.lang === 'ja' ? ['%迷惑メール', '%ゴミ箱', '%受信トレイ', '%ソーシャル', '%プロモーション'] : ['%Spam', '%Trash', '%Inbox', '%Social', '%Promotions'];
        for (const v of ['%spam', '%inbox', '%sent', '%starred', '%category/social', '% social', '% inbox', '%INBOX', ...local]) {
          await refile(v);
          const cat = /category\/|ソーシャル|プロモーション|Social|Promotions/i.test(v);
          const inbox = /^% ?(inbox|受信トレイ)$/i.test(v); // Gmail の画面の名前で打っても、使える所を案内する
          eq(echo(), inbox ? t('inboxNotHere') : t(cat ? 'cannotRefileCategory' : 'cannotRefile', v), v);
        }
        for (const v of local) {
          await refile(v, 'O');
          eq(echo(), t('cannotCopy', v), `O ${v}`);
        }
        ok(!tmarks().includes('o'), 'no mark');
      },
    },
    {
      name: 'label: C-c o opens the options, and C-c with selected text is left for copying',
      async run() {
        key('c', { ctrlKey: true });
        keys('o');
        ok(window.FX.messages.some((m) => m.type === 'exm-options'), 'options');
        getSelection().selectAllChildren($('.exm-summary-buf'));
        ok(!key('c', { ctrlKey: true }).defaultPrevented, 'copy is not blocked');
        getSelection().removeAllRanges();
        keys('o');
        ok($('.exm-echo input'), 'o after the copy is a refile again');
      },
    },
    {
      name: 'label: d, o %trash and o to a label run together in one x',
      async run() {
        keys('d');
        await refile('%trash');
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.acted.join(','), 'bru:t01,bru:t02', 'trash');
        eq(window.FX.moved.join(' '), `${LB().work}:t03`, 'moved');
        ok(echo().includes(t('undoLastOnly')), `undo note: ${echo()}`);
      },
    },

    // ---------- ラベル (段階 2: O でラベルを付ける) ----------
    ...['', 'lang=en'].map((query) => ({
      name: `label: O adds a label and keeps the row${query ? ' (en)' : ''}`,
      query,
      async run() {
        await refile(`%${LB().travel}`, 'O');
        eq(tmarks()[0], 'O', 'mark');
        eq(echo(), t('copyTo', `%${LB().travel}`), 'echo');
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.labelOps.join(' '), `${LB().travel}:+:t01`, 'added once');
        ok(!rowGone('t01'), 'row stays');
        eq(tmarks()[0], ' ', 'mark cleared');
        eq(checks(), 0, 'no checks left');
        ok(!$('.mock-more') && !$('.mock-label'), 'menus closed');
        ok($('#exm').contains(document.activeElement), 'focus back');
      },
    })),
    {
      name: 'label: O on a row that already has the label does not remove it',
      async run() {
        keys('j j');
        await refile(`%${LB().work}`, 'O');
        keys('x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.labelOps.length, 0, 'not pressed');
        ok(window.FX.labels.get('t03').has(LB().work), 'still has it');
      },
    },
    {
      name: 'label: O on rows with and without the label adds it row by row',
      async run() {
        keys('* j *');
        await refile(`%${LB().work}`, 'm O');
        eq(tmarks().filter((m) => m === 'O').length, 2, 'two O marks');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, 'exec done');
        eq(window.FX.labelOps.join(' '), `${LB().work}:+:t01`, 'only the row without it');
        ok(window.FX.labels.get('t01').has(LB().work) && window.FX.labels.get('t03').has(LB().work), 'both have it');
      },
    },
    {
      name: 'label: O to a label Gmail does not have fails without creating it',
      async run() {
        await refileNo('%nolabel', 'O');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 4000, 'failed');
        ok(echo().includes(t('copyMissing', '%nolabel')), `reason: ${echo()}`);
        eq(window.FX.created.length + window.FX.labelOps.length, 0, 'nothing done');
        eq(tmarks()[0], 'O', 'mark stays');
        eq(checks(), 0, 'check removed');
        ok(!$('.mock-more') && !$('.mock-label'), 'menus closed');
      },
    },
    {
      name: 'label: O fails when the label is not applied',
      query: 'labeldead=1',
      async run() {
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 6000, 'failed');
        ok(echo().includes(t('copyNotApplied', `%${LB().travel}`)), `reason: ${echo()}`);
        eq(tmarks()[0], 'O', 'mark stays');
      },
    },
    {
      name: 'label: O fails clearly without the Label as menu',
      query: 'nolabelas=1',
      async run() {
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 6000, 'failed');
        ok(echo().includes(t('noLabelMenu')), `reason: ${echo()}`);
        ok(!$('.mock-more'), 'menu closed');
        eq(checks(), 0, 'check removed');
      },
    },
    {
      name: 'label: O refuses non-labels and the current label',
      async run() {
        for (const v of ['%all', '%trash', '%inbox']) {
          await refile(v, 'O');
          eq(echo(), t('cannotCopy', v), v);
        }
        location.hash = `#label/${encodeURIComponent(LB().work)}`;
        await until(() => $('.exm-summary .exm-mode').textContent.includes(`%${LB().work}`), 2000, 'label view');
        await refile(`%${LB().work}`, 'O');
        eq(echo(), t('copySameLabel', `%${LB().work}`), 'same label');
        await refile(`%${LB().travel}`, 'O');
        eq(tmarks()[0], 'O', 'other label works in a label view');
        ok(!tmarks().slice(1).includes('O'), 'only one mark');
      },
    },
    {
      name: 'label: O is refused in %drafts',
      async run() {
        location.hash = '#drafts';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%drafts'), 2000, 'drafts');
        keys('O');
        ok($('.exm-echo').classList.contains('exm-warn'), `warn: ${echo()}`);
        ok(!$('.exm-echo input'), 'no prompt');
      },
    },
    {
      name: 'label: O defaults to the last label, and asks when there is none',
      async run() {
        keys('O');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, t('promptCopyNoDefault'), 'no default');
        key('Enter', {}, $('.exm-echo input'));
        eq(echo(), t('copyNoLabel'), 'empty refused');
        await refile(`%${LB().travel}`);
        keys('O');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, t('promptCopy', `%${LB().travel}`), 'last label from o');
        key('Enter', {}, $('.exm-echo input'));
        eq(tmarks()[1], 'O', 'empty uses it');
      },
    },
    {
      name: 'label: o, O and U work together',
      async run() {
        await refile(`%${LB().work}`);
        await refile(`%${LB().travel}`, 'O');
        keys('k');
        keys('O');
        eq(echo(), t('alreadyMarked', 'O'), 'one mark per row');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, 'exec done');
        eq(window.FX.moved.join(' '), `${LB().work}:t01`, 'moved first');
        eq(window.FX.labelOps.join(' '), `${LB().travel}:+:t02`, 'then labeled');
        await refile(`%${LB().travel}`, 'O');
        keys('U');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = 'O';
        key('Enter', {}, input);
        ok(!tmarks().includes('O'), 'U removes O');
      },
    },

    // ---------- ラベル (Fable と Opus のレビュー) ----------
    {
      name: 'label: rows hidden at x fail and keep their marks',
      async run() {
        await refile(`%${LB().work}`);
        $('[role=main] table').style.display = 'none';
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 4000, 'failed');
        eq(window.FX.moved.length, 0, 'nothing moved');
        $('[role=main] table').style.display = '';
        keys('s'); // 読み直す (表示を戻しただけでは Gmail の画面の変化として届かない)
        await until(() => tmarks()[0] === 'o', 2000, 'mark kept');
      },
    },
    {
      name: 'label: a row redrawn during x is not counted as done and is unchecked',
      query: 'filterdelay=400',
      async run() {
        await refileNo('%nolabel');
        keys('x');
        await until(() => moveMenu(), 3000, 'menu');
        const tr = $('[role=main] tr.zA[data-id="t01"]');
        tr.replaceWith(tr.cloneNode(true));
        await until(() => echo().includes(t('execFailed', '1')), 4000, 'failed');
        eq(checks(), 0, 'redrawn row unchecked');
        await until(() => tmarks()[0] === 'o', 2000, 'mark kept');
      },
    },
    {
      name: 'label: C-g right after the move still clears the moved marks',
      query: 'slow=600',
      async run() {
        await refile(`%${LB().work}`);
        keys('x');
        await until(() => window.FX.moved.length === 1, 4000, 'enter sent');
        key('g', { ctrlKey: true });
        await until(() => echo() === t('quit') || echo().includes(t('done')), 4000, 'end');
        await until(() => rowGone('t01'), 2000, 'row gone');
        keys('x');
        eq(echo(), t('noMarks'), 'no marks left');
      },
    },
    {
      name: 'label: O closes the submenu even when the More menu ignores Escape',
      query: 'moredeaf=1',
      async run() {
        await refileNo('%nolabel', 'O');
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 8000, 'failed');
        ok(!$('.mock-label'), 'submenu closed');
        eq(checks(), 0, 'check removed');
        await refile(`%${LB().travel}`, 'O');
        keys('x'); // 残った %nolabel の印はまた失敗し、t02 には付く
        await until(() => window.FX.labelOps.length === 1 && echo().includes(t('execFailed', '1')), 10000, 'second exec');
        eq(window.FX.labelOps.join(' '), `${LB().travel}:+:t02`, 'labeled');
      },
    },
    {
      name: 'label: O on several rows does not trust aria-checked true',
      query: 'mixedtrue=1',
      async run() {
        keys('* j *');
        await refile(`%${LB().work}`, 'm O');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, 'exec done');
        eq(window.FX.labelOps.join(' '), `${LB().work}:+:t01`, 'row without it gets it');
      },
    },
    {
      name: 'label: two O destinations and a row checked in Gmail',
      async run() {
        $$('[role=main] tr.zA')[4].querySelector('[role=checkbox]').click();
        await refile(`%${LB().work}`, 'O');
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, 'exec done');
        eq(window.FX.labelOps.join(' '), `${LB().work}:+:t01 ${LB().travel}:+:t02`, 'both');
        eq(checks(), 0, 'no checks left');
        ok(!window.FX.labels.get('t05').size, 'row checked in Gmail untouched');
      },
    },
    {
      name: 'label: C-g while the Label as submenu is open cleans up',
      query: 'filterdelay=2000',
      async run() {
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        const input = await until(() => $('.mock-label input.bqf'), 3000, 'submenu');
        key('g', { ctrlKey: true }, input);
        await until(() => echo() === t('quit'), 3000, 'quit');
        ok(!$('.mock-label') && !$('.mock-more'), 'menus closed');
        eq(checks(), 0, 'check removed');
        eq(tmarks()[0], 'O', 'mark kept');
        ok($('#exm').contains(document.activeElement), 'focus back');
      },
    },
    {
      name: 'label: a typed prefix is not expanded to a label',
      async run() {
        const p = LB().travel.slice(0, 1);
        await refileNo(`%${p}`);
        eq(echo(), t('labelNotListed', `%${p}`), 'kept as typed');
        await refile('%tr');
        eq(echo(), t('refileTo', '%trash'), '%trash still expands');
        await refileNo('%t');
        eq(echo(), t('labelNotListed', '%t'), 'one letter is not expanded');
      },
    },
    {
      name: 'label: C-c o works while text is selected in the hidden Gmail page',
      async run() {
        getSelection().selectAllChildren($('.aeN'));
        key('c', { ctrlKey: true });
        keys('o');
        ok(window.FX.messages.some((m) => m.type === 'exm-options'), 'options');
      },
    },

    // ---------- ラベル (コードレビュー) ----------
    {
      name: 'label: %all, %trash and category/ are matched without case',
      async run() {
        await refile('%ALL');
        eq(echo(), t('refileTo', '%all'), '%ALL');
        await refile('%Trash');
        eq(echo(), t('refileTo', '%trash'), '%Trash');
        await refile('%Category/Social');
        eq(echo(), t('cannotRefileCategory', '%Category/Social'), 'category');
        await refile('%Category/Social', 'O');
        eq(echo(), t('cannotCopy', '%Category/Social'), 'O category');
      },
    },
    {
      name: 'label: a listed label typed in another case is used as listed, and Tab completes without case',
      query: 'lang=en',
      async run() {
        const w = LB().work;
        await refile(`%${w.toLowerCase()}`);
        eq(echo(), t('refileTo', `%${w}`), 'typed lower');
        keys('o');
        const input = $('.exm-echo input');
        input.value = w.slice(0, 2).toLowerCase();
        key('Tab', {}, input);
        ok($('.exm-echo input').value.startsWith(`%${w}`), `completed: ${$('.exm-echo input').value}`);
        key('g', { ctrlKey: true }, $('.exm-echo input'));
      },
    },
    {
      name: 'label: C-g right after a label is added still clears the mark',
      query: 'filterdelay=1500',
      async run() {
        await refile(`%${LB().work}`, 'O');
        keys('x');
        await until(() => window.FX.labelOps.length === 1, 6000, 'label added');
        key('g', { ctrlKey: true });
        await until(() => echo() === t('quit') || echo().includes(t('done')), 8000, 'end');
        await until(() => !tmarks()[0].trim(), 3000, 'mark cleared');
        eq(checks(), 0, 'check removed');
      },
    },
    {
      name: 'label: checks that show late do not break the next O group',
      query: 'checkdelay=300',
      async run() {
        await refile(`%${LB().work}`, 'O');
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        await until(() => echo().includes(t('done')) || echo().includes(t('execFailed', '1')), 10000, 'exec done');
        eq(window.FX.labelOps.join(' '), `${LB().work}:+:t01 ${LB().travel}:+:t02`, 'both');
        await sleep(400);
        eq(checks(), 0, 'no checks left');
      },
    },
    {
      name: 'label: O with a label that is not in the menu fails without waiting',
      async run() {
        await refileNo('%nolabel', 'O');
        const t0 = Date.now();
        keys('x');
        await until(() => echo().includes(t('execFailed', '1')), 6000, 'failed');
        ok(Date.now() - t0 < 1200, `took ${Date.now() - t0} ms`);
      },
    },
    {
      name: 'label: m o, m O and m z without * rows do not ask anything',
      async run() {
        for (const k of ['m o', 'm O', 'm z']) {
          keys(k);
          ok(!$('.exm-echo input'), `${k}: no prompt`);
          eq(echo(), t('noTargets'), k);
        }
      },
    },

    {
      name: 'label: C-g right after a snooze is saved does not press Cancel and clears the mark',
      query: 'savedelay=800',
      async run() {
        keys('Z');
        await snoozeAnswer('0900');
        ok(tmarks()[0] === 'z', `z mark: ${echo()}`);
        keys('x');
        await until(() => window.FX.snoozed.length === 1, 6000, () => `saved: ${echo()} ${!!$('.mock-snooze, [role=dialog]')}`);
        key('g', { ctrlKey: true });
        await until(() => echo() === t('quit') || echo().includes(t('done')), 6000, 'end');
        eq(window.FX.snoozeCancelled, 0, 'Cancel not pressed after Save');
        await until(() => !tmarks()[0].trim(), 3000, 'mark cleared');
      },
    },

    // ---------- ラベル 段階 3 (F と X-Gmail-Labels) ----------
    {
      name: 'labels: F shows the current labels and Enter without a change does nothing',
      async run() {
        keys('j j'); // t03 (仕事)
        const input = await labelsPrompt();
        eq(input.value, LB().work, 'initial value');
        eq(input.selectionStart, input.value.length, 'caret at the end');
        ok(!anyMenu() && checks() === 0, 'menus closed and check removed while asking');
        key('Enter', {}, input);
        eq(echo(), t('labelsUnchanged'), 'unchanged');
        eq(window.FX.labelOps.length, 0, 'no op');
        eq(window.FX.applied, 0, 'Apply never pressed');
      },
    },
    {
      name: 'labels: F adds and removes, adding first',
      async run() {
        keys('j j');
        await editLabels(`${LB().travel}, ${LB().reports}`);
        await until(changedEcho, 8000, 'changed');
        eq(window.FX.labelOps.join(' '), `${LB().travel}:+:t03 ${LB().reports}:+:t03 ${LB().work}:-:t03`, 'ops');
        eq(labelsOf('t03'), [LB().travel, LB().reports].sort().join(','), 'labels');
        eq(echo(), t('labelsChanged', `+%${LB().travel} +%${LB().reports} -%${LB().work}`) + `  ${t('undoLastOnly')}`, 'echo');
        ok(!anyMenu() && checks() === 0, 'clean');
      },
    },
    {
      name: 'labels: F with names in another case, and an unknown name changes nothing',
      query: 'lang=en',
      async run() {
        await editLabels('nolabel, work');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', '%nolabel')), 2000, 'ask');
        key('n', {}, $('.exm-echo input'));
        eq(window.FX.labelOps.length, 0, 'nothing done');
        await editLabels('work, TRAVEL');
        await until(() => window.FX.labelOps.length === 2 && !$('.exm-echo input'), 8000, 'changed');
        eq(window.FX.labelOps.join(' '), 'Work:+:t01 Travel:+:t01', 'ops');
      },
    },
    {
      name: 'labels: F reads %name like o and O',
      async run() {
        let input = await labelsPrompt();
        input.value = `%${LB().tr}`;
        key('Tab', {}, input);
        eq(input.value, LB().travel, 'Tab completes after %');
        input.value = `%${LB().travel}, %%${LB().work}`;
        key('Enter', {}, input);
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', `%%${LB().work}`)), 2000, '%% is a literal %');
        key('n', {}, $('.exm-echo input'));
        eq(window.FX.labelOps.length, 0, 'nothing done');
        input = await labelsPrompt();
        input.value = `%${LB().travel}`;
        key('Enter', {}, input);
        await until(() => window.FX.labelOps.length === 1, 6000, 'added');
        eq(window.FX.labelOps[0], `${LB().travel}:+:t01`, 'op');
      },
    },
    {
      name: 'labels: removing every label asks first',
      async run() {
        keys('j j');
        await editLabels('');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('confirmRemoveAll', `-%${LB().work}`)), 2000, 'confirm');
        key('n', {}, $('.exm-echo input'));
        eq(window.FX.labelOps.length, 0, 'n keeps them');
        await editLabels('');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('confirmRemoveAll', `-%${LB().work}`)), 2000, 'confirm again');
        key('y', {}, $('.exm-echo input'));
        await until(() => window.FX.labelOps.length === 1, 6000, 'removed');
        eq(window.FX.labelOps[0], `${LB().work}:-:t03`, 'op');
      },
    },
    {
      name: 'labels: categories are never shown or changed by F',
      query: 'category=1',
      async run() {
        const input = await labelsPrompt();
        eq(input.value, '', 'category not in the initial value');
        input.value = LB().work;
        key('Enter', {}, input);
        await until(() => window.FX.labelOps.length === 1, 6000, 'added');
        eq(window.FX.labelOps[0], `${LB().work}:+:t01`, 'only the label');
        ok(window.FX.labels.get('t01').size === 2, 'category kept');
      },
    },
    {
      name: 'labels: a label with a comma is kept and not shown',
      query: 'commalabel=1',
      async run() {
        const input = await labelsPrompt();
        eq(input.value, '', 'not in the initial value');
        input.value = LB().work;
        key('Enter', {}, input);
        await until(() => window.FX.labelOps.length === 1, 6000, 'added');
        ok(window.FX.labels.get('t01').has('a, b'), 'comma label kept');
      },
    },
    {
      name: 'labels: a filter left in the Label as menu does not hide labels',
      query: 'stickyfilter=1',
      async run() {
        await refile(`%${LB().travel}`, 'O');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, 'O done');
        keys('k'); // O の印でカーソルが次の行へ進んでいる
        const input = await labelsPrompt();
        eq(input.value, LB().travel, 'all labels read');
        key('g', { ctrlKey: true }, input);
      },
    },
    {
      name: 'labels: removing the viewed label goes last and the row leaves the list',
      async run() {
        await labelView(LB().work);
        keys('j j');
        await editLabels(LB().travel);
        await until(() => rowGone('t03'), 8000, 'row gone');
        await until(changedEcho, 4000, 'echo');
        eq(window.FX.labelOps.join(' '), `${LB().travel}:+:t03`, 'added by the menu');
        eq(window.FX.unlabeled.join(' '), `${LB().work}:t03`, 'viewed label removed by its button');
      },
    },
    {
      name: 'labels: a failure stops F and names what was done',
      query: 'labeldead=1',
      async run() {
        await editLabels(`${LB().work}, ${LB().travel}`);
        await until(() => !$('.exm-echo input') && echo().includes(`%${LB().work}`), 8000, 'failed');
        ok(echo().includes(t('labelFailed', `+%${LB().work}`, t('copyNotApplied', `%${LB().work}`))), echo());
        ok(echo().includes(t('labelsRest', `+%${LB().travel}`)), 'rest named');
        ok(!anyMenu() && checks() === 0, 'clean');
      },
    },
    {
      name: 'labels: C-g while reading cleans up',
      query: 'filterdelay=2000',
      async run() {
        keys('F');
        await until(() => $('.mock-label'), 3000, 'menu');
        key('g', { ctrlKey: true });
        await until(() => echo() === t('quit'), 4000, 'quit');
        ok(!anyMenu(), 'menus closed');
        eq(checks(), 0, 'check removed');
        ok(!$('.exm-echo input'), 'no prompt');
      },
    },
    {
      name: 'labels: C-g between changes keeps what was done',
      query: 'filterdelay=600',
      async run() {
        await editLabels(`${LB().work}, ${LB().travel}`);
        await until(() => window.FX.labelOps.length === 1, 8000, 'first');
        key('g', { ctrlKey: true });
        await until(() => !$('.exm-echo input') && echo().includes(t('labelsRest', `+%${LB().travel}`)), 8000, 'stopped');
        eq(window.FX.labelOps.length, 1, 'second not done');
        ok(echo().includes(t('labelsChanged', `+%${LB().work}`)), echo());
        ok(!anyMenu() && checks() === 0, 'clean');
      },
    },
    {
      name: 'labels: C-g after two changes still says only the last can be undone',
      query: 'filterdelay=600',
      async run() {
        await editLabels(`${LB().work}, ${LB().travel}, ${LB().family}`);
        await until(() => window.FX.labelOps.length === 2, 12000, 'two');
        key('g', { ctrlKey: true });
        await until(() => !$('.exm-echo input') && echo().includes(t('labelsRest', `+%${LB().family}`)), 8000, 'stopped');
        ok(echo().includes(t('undoLastOnly')), echo());
      },
    },
    {
      name: 'labels: removing the viewed label in non-split Gmail stays on the list',
      query: 'nosplit=1',
      async run() {
        await labelView(LB().work);
        keys('j j SPC'); // t03
        await until(() => location.hash.includes('/t03'), 3000, 'thread hash');
        await editLabels(LB().travel);
        await until(() => window.FX.unlabeled.length === 1 && !$('.exm-echo input'), 8000, 'removed');
        await sleep(300);
        ok(!location.hash.includes('/t03'), `stays on the list: ${location.hash}`);
        ok(!$('.exm-summary-buf .exm-shown'), 'no line is shown as open');
      },
    },
    {
      name: 'labels: F and x refuse each other while busy',
      query: 'filterdelay=800',
      async run() {
        keys('F');
        await until(() => $('.mock-label'), 3000, 'reading');
        keys('x');
        await until(() => $('.exm-echo input'), 5000, 'prompt');
        eq(window.FX.moved.length + window.FX.labelOps.length, 0, 'x did nothing');
        key('g', { ctrlKey: true }, $('.exm-echo input'));
        await refile(`%${LB().work}`, 'O');
        keys('x');
        await until(() => $('.mock-label'), 3000, 'x running');
        keys('F');
        ok(!$('.exm-echo input') || $('.exm-echo .exm-prompt')?.textContent !== t('promptLabels'), 'F refused');
        await until(() => echo().includes(t('done')), 8000, 'x done');
      },
    },
    {
      name: 'labels: the row ID changing while the prompt is open still finds the thread',
      async run() {
        const input = await labelsPrompt();
        const tr = $('[role=main] tr.zA[data-id="t01"]');
        tr.querySelector('[data-legacy-last-message-id]').setAttribute('data-legacy-last-message-id', 't01m2');
        input.value = LB().work;
        key('Enter', {}, input);
        await until(() => window.FX.labelOps.length === 1, 6000, 'added');
        eq(window.FX.labelOps[0], `${LB().work}:+:t01`, 'same thread');
      },
    },
    {
      name: 'labels: F with a thread open in non-split Gmail goes back to the thread',
      query: 'nosplit=1',
      async run() {
        keys('SPC');
        await until(() => hdr('From'), 3000, () => `message: ${location.hash} ${echo()} ${$('[role=main] table').style.display} ${!!$('h2.hP')}`);
        await until(() => location.hash.includes('/t01'), 2000, 'thread hash');
        await editLabels(LB().work);
        await until(() => window.FX.labelOps.length === 1 && !$('.exm-echo input'), 8000, 'added');
        await until(() => location.hash.includes('/t01'), 3000, 'back to the thread');
        await until(() => hdr('X-Gmail-Labels') === `X-Gmail-Labels: ${LB().work}`, 3000, 'header redrawn');
      },
    },
    ...['', 'lang=en'].map((query) => ({
      name: `labels: X-Gmail-Labels shows user labels only ${query}`,
      query,
      async run() {
        keys('SPC');
        await until(() => hdr('From'), 3000, 'message');
        eq(hdr('X-Gmail-Labels'), undefined, 'no labels, no header');
        keys('j j SPC'); // t03
        await until(() => hdr('X-Gmail-Labels'), 3000, 'header');
        eq(hdr('X-Gmail-Labels'), `X-Gmail-Labels: ${LB().work}`, 'Inbox and stale views left out');
      },
    })),

    // ---------- ラベル 段階 4 (ないラベルを作る、M-o / M-O) ----------
    {
      name: 'popups: Gmail menus and dialogs elecxmail drives stay out of sight (o with create, O, F, z)',
      async run() {
        // 操作の間、Gmail のメニューとダイアログ (作成ウィンドウ以外) が見えていないか、こまめに見張る
        const seen = new Set();
        const visible = new Set();
        const look = () => {
          for (const el of document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"]')) {
            if (el.closest('#exm') || !el.getClientRects().length || el.querySelector('input[name="subjectbox"]')) continue;
            const name = el.className || el.getAttribute('role');
            seen.add(name);
            if (getComputedStyle(el).opacity !== '0' || getComputedStyle(el).visibility === 'hidden') visible.add(name);
          }
        };
        const timer = setInterval(look, 5);
        const mo = new MutationObserver(look);
        mo.observe(document.body, { subtree: true, childList: true, attributes: true });
        try {
          await refile('%新規');
          await until(() => $('.exm-echo input'), 2000, 'ask');
          key('y', {}, $('.exm-echo input'));
          keys('x');
          await until(() => echo().includes(t('done')), 6000, () => `o: ${echo()}`);
          await refile(`%${LB().travel}`, 'O');
          keys('x');
          await until(() => echo().includes(t('done')), 6000, () => `O: ${echo()}`);
          keys('F');
          const input = await labelsPrompt();
          key('g', { ctrlKey: true }, input);
          const d = new Date();
          d.setDate(d.getDate() + 1);
          keys('z');
          await snoozeAnswer(`${d.getMonth() + 1}/${d.getDate()} 2330`);
          await until(() => window.FX.snoozed.length, 4000, 'snoozed');
        } finally {
          clearInterval(timer);
          mo.disconnect();
        }
        ok(seen.size >= 4, `popups seen: ${[...seen].join(' | ')}`);
        eq([...visible].join(' | '), '', 'visible popups');
        await sleep(100);
        ok(!document.documentElement.classList.contains('exm-driving'), 'class removed afterwards');
      },
    },
    {
      name: 'popups: a Gmail menu left open stays behind, and comes forward only with a Gmail compose window',
      async run() {
        const front = (el) => getComputedStyle(el).zIndex === '2147483000';
        const hidden = (el) => getComputedStyle(el).opacity === '0';
        const menu = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'J-M', textContent: 'left' }));
        const modal = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'Kj-JD', textContent: 'modal' }));
        try {
          ok(!front(menu), 'a menu left after an operation is behind the screen');
          ok(front(modal), 'a Gmail modal dialog is in front');
          // 操作している間は、role のないメニューやダイアログも見えない
          document.documentElement.classList.add('exm-driving');
          ok(hidden(menu) && hidden(modal), 'hidden while driving');
          document.documentElement.classList.remove('exm-driving');
          ok(!hidden(menu) && !hidden(modal), 'shown again');
          // Gmail の作成ウィンドウが手前にあるときは、その中のメニューを使えるように手前に出す
          const compose = document.body.appendChild(Object.assign(document.createElement('div'), { role: 'dialog' }));
          compose.setAttribute('role', 'dialog');
          compose.appendChild(Object.assign(document.createElement('input'), { name: 'subjectbox' }));
          ok(front(menu), 'in front with a compose window');
          compose.remove();
        } finally {
          menu.remove();
          modal.remove();
        }
      },
    },
    {
      name: 'create: o to an unknown label asks, and y creates it at x',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%新規')), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        eq(echo(), t('createOnExec', '%新規'), 'echo');
        eq(tmarks()[0], 'o', 'marked');
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `done: ${echo()}`);
        eq(window.FX.created.join(' '), '新規', 'created');
        eq(window.FX.moved.join(' '), '新規:t01', 'moved');
        ok(!$('.mock-dialog') && checks() === 0 && !window.FX.manage, 'clean');
      },
    },
    {
      name: 'create: n marks without creating, and C-g does not mark',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%新規')), 2000, 'ask');
        key('g', { ctrlKey: true }, $('.exm-echo input'));
        eq(tmarks()[0].trim(), '', 'C-g: no mark');
        await refile('%新規');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%新規')), 2000, 'ask');
        key('n', {}, $('.exm-echo input'));
        eq(tmarks()[0], 'o', 'n: marked');
        keys('x');
        await until(() => echo().includes(t('labelMissing', '%新規')), 6000, () => `missing: ${echo()}`);
        eq(window.FX.created.length + window.FX.dialogs, 0, 'nothing created');
        eq(tmarks()[0], 'o', 'mark stays');
        // 空の Enter (前回の行き先) では聞かず、作らない
        keys('u');
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        key('Enter', {}, $('.exm-echo input'));
        eq(tmarks()[0], 'o', 'default marked without asking');
        keys('x');
        await until(() => echo().includes(t('labelMissing', '%新規')), 6000, 'missing again');
        eq(window.FX.created.length, 0, 'still nothing created');
      },
    },
    {
      name: 'create: a label seen in a Gmail menu is not asked again, and is not created',
      query: 'hiddenlabel=1',
      async run() {
        await refile('%隠れ');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%隠れ')), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `done: ${echo()}`);
        eq(window.FX.created.length, 0, 'existing label used');
        eq(window.FX.moved.join(' '), '隠れ:t01', 'moved');
        // F でメニューを読んだので、もう聞かない
        const input = await labelsPrompt();
        key('g', { ctrlKey: true }, input);
        await refile('%隠れ');
        eq(echo(), t('refileTo', '%隠れ'), 'known now');
      },
    },
    {
      name: 'create: a label that differs only in case is used, not created',
      query: 'lang=en&hiddenlabel=1',
      async run() {
        await refile('%HIDDEN');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%HIDDEN')), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `done: ${echo()}`);
        eq(window.FX.created.length, 0, 'not created');
        eq(window.FX.moved.join(' '), 'Hidden:t01', 'moved');
      },
    },
    {
      name: 'create: O creates once for several lines',
      async run() {
        await refile('%新規', 'O');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%新規')), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        await refile('', 'O');
        eq(tmarks().slice(0, 2).join(''), 'OO', 'two marks');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, () => `done: ${echo()}`);
        eq(window.FX.created.join(' '), '新規', 'created once');
        eq(window.FX.labelOps.join(' '), '新規:+:t01,t02', 'added to both');
        ok(!$('.mock-dialog') && checks() === 0, 'clean');
      },
    },
    {
      name: 'create: a Gmail error closes both dialogs and keeps the mark',
      query: 'createfail=1',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes('ラベル名が無効です'), 8000, () => `error: ${echo()}`);
        ok(!$('.mock-dialog') && !$('.mock-error'), 'dialogs closed');
        ok(!$('.mock-move') && checks() === 0, 'menu and check gone');
        eq(tmarks()[0], 'o', 'mark stays');
        eq(window.FX.created.length, 0, 'not created');
      },
    },
    {
      name: 'create: a different name in the dialog is cancelled',
      query: 'createname=other',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('createMismatch', '%新規')), 8000, () => `failed: ${echo()}`);
        ok(!$('.mock-dialog') && checks() === 0, 'clean');
        eq(window.FX.created.length, 0, 'not created');
      },
    },
    {
      name: 'create: C-g before the dialog opens cancels it',
      query: 'dialogdelay=600',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => window.FX.dialogs === 0 && !$('.mock-move') && checks() === 1, 3000, 'enter sent');
        key('g', { ctrlKey: true });
        await until(() => window.FX.dialogs === 1 && !$('.mock-dialog') && checks() === 0, 4000, () => `cancelled: ${window.FX.dialogs} ${!!$('.mock-dialog')} ${checks()} ${echo()}`);
        eq(window.FX.created.length, 0, 'not created');
        eq(tmarks()[0], 'o', 'mark stays');
      },
    },
    {
      name: 'create: C-g after Create waits for the label',
      query: 'createdelay=800',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => $('.mock-dialog'), 3000, 'dialog');
        await sleep(200);
        key('g', { ctrlKey: true });
        await until(() => window.FX.moved.length === 1, 4000, 'moved');
        await until(() => tmarks()[0]?.trim() !== 'o', 4000, 'mark cleared');
        eq(window.FX.created.join(' '), '新規', 'created');
      },
    },
    {
      name: 'create: C-g after Create with O still checks and reports success',
      query: 'createdelay=800',
      async run() {
        await refile('%新規', 'O');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => $('.mock-dialog'), 3000, 'dialog');
        await sleep(200);
        key('g', { ctrlKey: true });
        await until(() => window.FX.labelOps.includes('新規:+:t01'), 4000, 'labelled');
        await until(() => tmarks()[0]?.trim() !== 'O', 6000, () => `mark cleared: ${echo()}`);
        ok(!echo().includes(t('copyNotApplied', '%新規')), `echo: ${echo()}`);
      },
    },
    {
      name: 'create: C-g after Create with F still checks and reports success',
      query: 'createdelay=800',
      async run() {
        await editLabels('新規');
        await until(() => $('.exm-echo input') && $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', '%新規')), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        await until(() => $('.mock-dialog'), 3000, 'dialog');
        await sleep(200);
        key('g', { ctrlKey: true });
        await until(() => window.FX.labelOps.includes('新規:+:t01'), 4000, 'labelled');
        await until(() => !$('.exm-echo input') && changedEcho(), 6000, () => `changed: ${echo()}`);
      },
    },
    {
      name: 'create: a timeout after Create leaves the dialog and says it could not check',
      query: 'createdelay=20000',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('createUnknown', '%新規')), 20000, () => `unknown: ${echo()}`);
        ok($('.mock-dialog'), 'Cancel not pressed');
        eq(tmarks()[0], 'o', 'mark stays');
      },
    },
    {
      name: 'create: a dialog with the nest box ticked is cancelled',
      query: 'createnest=1',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('createMismatch', '%新規')), 6000, () => `mismatch: ${echo()}`);
        ok(!$('.mock-dialog') && !window.FX.created.length, 'cancelled');
      },
    },
    {
      name: 'create: m o with y creates for every marked line',
      async run() {
        const ids = $$('[role=main] tr.zA').map((tr) => tr.dataset.id);
        keys('m a');
        await refile('%新規', 'm o');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        eq(tmarks().slice(0, ids.length).join(''), 'o'.repeat(ids.length), 'marked');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, () => `done: ${echo()}`);
        eq(window.FX.created.join(' '), '新規', 'created once');
        eq(window.FX.moved.join(' '), `新規:${ids.join(',')}`, 'moved together');
      },
    },
    {
      name: 'create: a known label that Gmail no longer has is asked about again after x fails',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `done: ${echo()}`);
        window.FX.labelNames.splice(window.FX.labelNames.indexOf('新規'), 1);
        await refile('%新規');
        eq(echo(), t('refileTo', '%新規'), 'known: not asked');
        keys('x');
        await until(() => echo().includes(t('labelMissing', '%新規')), 6000, () => `missing: ${echo()}`);
        await refile('%新規');
        ok($('.exm-echo input'), 'asked again');
      },
    },
    {
      name: 'create: odd names (F all, O to a category, spaces after %)',
      async run() {
        await editLabels('all');
        ok(!$('.exm-echo input') || !$('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', '%all').split('%')[0]), `F all: ${echo()}`);
        eq(echo(), t('noSuchLabel', '%all'), 'F all refused');
        await refile('%ソーシャル', 'O');
        eq(echo(), t('cannotCopy', '%ソーシャル'), 'O category: labels only');
        await refile('% 新規 ');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreate', '%新規')), 2000, () => `trimmed: ${$('.exm-echo .exm-prompt')?.textContent}`);
      },
    },
    {
      name: 'create: F asks before creating, and a failure removes nothing',
      async run() {
        keys('j j'); // t03 (仕事)
        await editLabels('新規');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', '%新規')), 2000, 'ask');
        key('n', {}, $('.exm-echo input'));
        eq(window.FX.labelOps.length + window.FX.dialogs, 0, 'n does nothing');
        await editLabels(`新規, ${LB().travel}`);
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', '%新規')), 2000, 'ask again');
        key('y', {}, $('.exm-echo input'));
        await until(() => !$('.exm-echo input') && window.FX.labelOps.length === 3, 10000, () => `ops: ${window.FX.labelOps} ${echo()}`);
        eq(window.FX.created.join(' '), '新規', 'created');
        eq(window.FX.labelOps.join(' '), `新規:+:t03 ${LB().travel}:+:t03 ${LB().work}:-:t03`, 'create first, remove last');
      },
    },
    {
      name: 'create: F stops before removing when creating fails',
      query: 'createfail=1',
      async run() {
        keys('j j');
        await editLabels('新規');
        await until(() => $('.exm-echo .exm-prompt')?.textContent.startsWith(t('askCreateMany', '%新規')), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        await until(() => !$('.exm-echo input') && echo().includes(t('labelsRest', `-%${LB().work}`)), 10000, () => `stopped: ${echo()}`);
        eq(window.FX.labelOps.length, 0, 'nothing removed');
        ok(!$('.mock-dialog') && !$('.mock-error') && checks() === 0, 'clean');
      },
    },
    {
      name: 'create: categories are refused with the reason',
      async run() {
        await refile('%ソーシャル');
        eq(echo(), t('cannotRefileCategory', '%ソーシャル'), 'refused');
        ok(!tmarks()[0].trim(), 'no mark');
      },
    },
    {
      name: 'M-o and M-O mark with the last destination without asking',
      async run() {
        key('o', { altKey: true, code: 'KeyO' });
        eq(echo(), t('noPrevDest'), 'none yet');
        await refile(`%${LB().travel}`);
        key('o', { altKey: true, code: 'KeyO' });
        ok(!$('.exm-echo input'), 'no prompt');
        eq(tmarks().slice(0, 2).join(''), 'oo', 'second line marked');
        eq(echo(), t('refileTo', `%${LB().travel}`), 'echo');
        // Mac の Option+Shift+o は Ø
        key('Ø', { altKey: true, shiftKey: true, code: 'KeyO' });
        eq(tmarks().slice(0, 3).join(''), 'ooO', 'M-O with the last label');
        keys('x');
        await until(() => echo().includes(t('done')), 8000, 'done');
      },
    },
    {
      name: 'M- keys: refused in the folder pane, and they go back to an open draft',
      async run() {
        await refile(`%${LB().travel}`);
        keys('Tab');
        key('o', { altKey: true, code: 'KeyO' });
        eq(echo(), t('summaryOnly'), 'folder pane');
        keys('Tab');
        await newDraft();
        $('#exm').focus();
        const e = key('o', { altKey: true, code: 'KeyO' });
        ok(e.defaultPrevented, 'taken');
        eq(tmarks().join('').trim(), 'o', 'no new mark');
        eq(document.activeElement, ta(), 'focus back in the draft');
      },
    },
    {
      name: 'M- keys: an Alt key after a prefix clears the prefix from the echo area',
      async run() {
        keys('C-x');
        ok(echo().includes('C-x'), `prefix shown: ${echo()}`);
        key('d', { altKey: true, code: 'KeyD' });
        eq(echo(), '', 'cleared');
        keys('n');
        ok(!echo().includes(t('undefinedKey', 'C-x n')), 'prefix gone');
      },
    },
    {
      name: 'M-o with a label marked without creating never creates it',
      async run() {
        await refileNo('%新規');
        key('o', { altKey: true, code: 'KeyO' });
        ok(!$('.exm-echo input'), 'no question');
        eq(tmarks().slice(0, 2).join(''), 'oo', 'marked');
        keys('x');
        await until(() => echo().includes(t('labelMissing', '%新規')), 8000, () => `missing: ${echo()}`);
        eq(window.FX.created.length + window.FX.dialogs, 0, 'nothing created');
      },
    },
    {
      name: 'create: a label just created by o is not asked about again',
      async run() {
        await refile('%新規');
        await until(() => $('.exm-echo input'), 2000, 'ask');
        key('y', {}, $('.exm-echo input'));
        keys('x');
        await until(() => echo().includes(t('done')), 6000, () => `done: ${echo()}`);
        await refile('%新規');
        ok(!$('.exm-echo input'), 'not asked');
        eq(echo(), t('refileTo', '%新規'), 'known');
      },
    },
    {
      name: 'create: names with a comma or category/ are never created',
      async run() {
        await refile('%a,b');
        ok(!$('.exm-echo input'), 'o: not asked');
        eq(echo(), t('labelNotListed', '%a,b'), 'marked as before');
        keys('x');
        await until(() => echo().includes(t('labelMissing', '%a,b')), 6000, () => `missing: ${echo()}`);
        eq(window.FX.created.length + window.FX.dialogs, 0, 'nothing created');
        await editLabels('category/social');
        eq(echo(), t('noSuchLabel', '%category/social'), 'F refuses');
        ok(!$('.exm-echo input'), 'F: not asked');
      },
    },
    {
      name: 'M- keys: Command and AltGr are left to the browser',
      async run() {
        await refile(`%${LB().travel}`);
        keys('k');
        for (const opts of [{ metaKey: true }, { ctrlKey: true, altKey: true }]) {
          const e = key('o', { ...opts, code: 'KeyO' });
          ok(!e.defaultPrevented, `not taken: ${JSON.stringify(opts)}`);
          ok(!$('.exm-echo input'), 'no prompt');
          eq(tmarks().join('').trim(), 'o', 'no new mark');
        }
        // 割り当てのない Alt のキーもブラウザに渡す
        ok(!key('d', { altKey: true, code: 'KeyD' }).defaultPrevented, 'M-d passed');
      },
    },

    // ---------- M-x ----------
    ...['ja', 'en'].map((lang) => ({
      name: `mx: M-x version shows the version (${lang})`,
      query: lang === 'en' ? 'lang=en' : '',
      async run() {
        for (const [typed, key1] of [['version', 'x'], ['wl-version', 'x'], [' version ', '≈']]) {
          ok(M(key1, undefined, { code: 'KeyX' }).defaultPrevented, 'M-x is taken');
          const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
          eq($('.exm-echo .exm-prompt').textContent, 'M-x ', 'prompt text');
          input.value = typed;
          key('Enter', {}, input);
          eq(echo(), 'elecxmail 9.8.7', typed);
        }
      },
    })),
    {
      name: 'mx: M-x works in the folder pane, Tab completes, empty and C-g do nothing, unknown names are told',
      async run() {
        const ask = async () => {
          M('x');
          return until(() => $('.exm-echo input'), 1000, 'prompt');
        };
        keys('q');
        let input = await ask();
        input.value = 've';
        key('Tab', {}, input);
        eq(input.value, 'version', 'completed');
        key('Enter', {}, input);
        eq(echo(), 'elecxmail 9.8.7', 'folder pane');
        input = await ask();
        key('Tab', {}, input);
        ok($('.exm-echo .exm-hint').textContent.includes('wl-version'), 'candidates');
        key('Enter', {}, input);
        eq(echo(), '', 'empty');
        input = await ask();
        key('g', { ctrlKey: true }, input);
        eq(echo(), t('quit'), 'C-g');
        for (const name of ['nothing', 'constructor']) {
          input = await ask();
          input.value = name;
          key('Enter', {}, input);
          eq(echo(), t('noCommand', name), name);
        }
      },
    },
    {
      name: 'mx: an answer given after the extension was reloaded throws nothing',
      async run() {
        M('x');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        input.value = 'version';
        window.FX.chrome.runtime.id = undefined;
        window.FX.chrome.runtime.getManifest = () => {
          throw new Error('Extension context invalidated.');
        };
        const errors = [];
        const onError = (e) => errors.push(e.message);
        addEventListener('error', onError);
        key('Enter', {}, input);
        removeEventListener('error', onError);
        eq(errors.join(), '', 'no error');
      },
    },
    {
      name: 'mx: parts: an answer that cannot be used runs neither onDone nor onCancel',
      async run() {
        const w = await loadParts();
        const el = w.document.createElement('div');
        w.document.body.append(el);
        const said = [];
        let mini = null;
        let ready = true;
        const m = w.eval('exmMinibuffer')({ el, t: (k) => k, echo: (s) => said.push(s), mini: () => mini, setMini: (v) => (mini = v), focus() {}, ready: () => ready });
        const answer = (k, init = {}) => {
          const calls = [];
          said.length = 0;
          ready = true;
          m.prompt('? ', { onDone: () => calls.push('done'), onCancel: () => calls.push('cancel') });
          const input = el.querySelector('input');
          ready = !init.dead;
          if (init.shown) el.replaceChildren(init.shown); // 画面を片づけるときに出した文
          input.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
          eq(mini, null, 'over');
          return `${calls.join()}|${said.join()}|${el.textContent}`;
        };
        eq(answer('Enter'), 'done||', 'Enter');
        eq(answer('Escape'), 'cancel|quit|', 'Escape');
        eq(answer('Enter', { dead: true }), '||', 'Enter after the update');
        eq(answer('Escape', { dead: true }), '||', 'Escape after the update');
        eq(answer('Enter', { dead: true, shown: 'SAVE THIS' }), '||SAVE THIS', 'the warning stays');
      },
    },
    {
      name: 'mx: F asked before the extension was updated does not move Gmail',
      query: 'nosplit=1',
      async run() {
        keys('SPC');
        await until(() => location.hash.includes('/t01') && $('.exm-message-buf .exm-hdr'), 3000, 'open');
        await sleep(300);
        keys('F');
        const input = await until(() => $('.exm-echo input'), 5000, 'prompt');
        const at = location.hash;
        ok(!at.includes('/t01'), 'the list');
        window.FX.chrome.runtime.id = undefined;
        key('Enter', {}, input);
        await sleep(200);
        eq(location.hash, at, 'not moved');
        ok(!$('#exm'), 'overlay gone');
      },
    },
    {
      name: 'mx: an answer after the update does nothing while a draft window keeps the screen',
      query: 'dw=1',
      async run() {
        await winDraft();
        keys('g');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        const at = location.hash;
        input.value = 'sent';
        window.FX.chrome.runtime.id = undefined;
        key('Enter', {}, input);
        await sleep(100);
        eq(location.hash, at, 'not moved');
        await until(() => !html.classList.contains('exm-on'), 5000, 'cleaned up');
      },
    },
    {
      name: 'mx: M-x version in the draft on the screen keeps the text and the focus',
      async run() {
        const area = await newDraft();
        area.focus();
        const before = area.value;
        ok(M('x', area).defaultPrevented, 'taken');
        const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
        input.value = 'version';
        key('Enter', {}, input);
        eq(echo(), 'elecxmail 9.8.7', 'echo');
        eq(area.value, before, 'text');
        ok(document.activeElement === area, 'focus');
      },
    },
    {
      name: 'mx: M-x version in the draft window keeps the text and the focus',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}one|`);
        const before = area.value;
        M('x', area);
        const input = await until(() => W().document.querySelector('.exm-echo input'), 1000, 'prompt');
        input.value = 'version';
        key('Enter', {}, input);
        eq(wecho(), 'elecxmail 9.8.7', 'echo');
        eq(area.value, before, 'text');
        ok(W().document.activeElement === area, 'focus');
      },
    },

    // ---------- M-x replace-string ----------
    {
      name: 'replace: parts: what is replaced, and what is kept',
      async run() {
        const D = (await loadParts()).eval('exmDraft');
        const T = '--[[text/plain; name="to.txt"][base64]]';
        const H = `To: Tom <tom@example.com>\nCc: \nSubject: to do\n${SEP}\n`;
        // text の [ ] の中 (なければ全体) で from を to にする
        const go = (text, from, to, plain) => {
          const s = text.indexOf('⟦');
          const v = text.replace(/[⟦⟧]/g, '');
          const range = s < 0 ? [0, v.length] : [s, text.indexOf('⟧') - 1];
          const r = D.replaceIn(v, range, from, to, plain);
          return r.why || `${v.slice(0, r.s) + r.text + v.slice(r.e)}|${r.count}|${r.heads}`;
        };
        const cases = [
          ['small letters match both', 'Foo foo FOO', 'foo', 'bar', 'bar bar bar|3|0'],
          ['a capital letter matches only itself', 'Foo foo FOO', 'Foo', 'bar', 'bar foo FOO|1|0'],
          ['signs are plain text', 'a.b axb (a.b)', 'a.b', '$&$1\\', '$&$1\\ axb ($&$1\\)|2|0'],
          ['spaces', 'a  b  c', '  ', ' ', 'a b c|2|0'],
          ['nothing deletes', 'xaxbx', 'x', '', 'ab|3|0'],
          ['what was put in is not looked at again', 'aaa', 'a', 'aa', 'aaaaaa|3|0'],
          ['not found', 'abc', 'z', 'y', 'abc|0|0'],
          ['Japanese and emoji', '来週😀来週', '😀来', '🎉再', '来週🎉再週|1|0'],
          ['half of an emoji is not matched', '😀', '\ud83d', 'x', '😀|0|0'],
          ['only in the range', 'aa⟦aa⟧aa', 'a', 'b', 'aabbaa|2|0'],
          ['a match across the end of the range is left', 'ab⟦ab a⟧b', 'ab', 'x', 'abx ab|1|0'],
          ['names of the headers are kept, what is in them is not', `${H}go to Tom`, 'to', 'at', `To: atm <atm@example.com>\nCc: \nSubject: at do\n${SEP}\ngo at atm|5|3`],
          ['a name is kept when the match goes on after it', `${H}x`, 'subject: to', 'z', `${H}x|0|0`],
          ['the same in the body is replaced', `${H}Subject: x`, 'subject', 'z', `${H}z: x|1|0`],
          ['the separator', `${H}text follows`, 'text follows', 'z', `${H}z|1|0`],
          ['tag lines', `${H}to\n${T}\nto`, 'to', 'at', H.replace('Tom <tom', 'atm <atm').replace('to do', 'at do') + `at\n${T}\nat|5|3`],
          ['an emoji in a tag line', `${H}📎\n--[[text/plain; name="📎📎.txt"][base64]]\n📎`, '📎', 'x', `${H}x\n--[[text/plain; name="📎📎.txt"][base64]]\nx|2|0`],
          ['a tag inside a line, but not the rest of it', `${H}xx${T}xx`, 'xx', '', `${H}${T}`, true],
          ['a line that only looks like a tag stays the same', `${H}>${T}`, 'txt', 'doc', `${H}>${T}|0|0`, false, [`>${T}`]],
          ['text cannot become a separator', `${H}abc`, 'abc', SEP, 'readOnly'],
          ['text cannot become a tag line', `${H}abc`, 'abc', T, 'tagLine'],
        ];
        for (const [label, text, from, to, want, tag, plain] of cases) eq(go(text, from, to, plain), tag ? 'tagLine' : want, label);
        // カーソルとマークの行き先 (置き換えた所の中にあれば、その始まり)
        const r = D.replaceIn('foo a foo b foo c', [0, 17], 'foo', 'x');
        eq([0, 1, 3, 4, 7, 9, 17].map(r.move).join(), '0,0,1,2,4,5,11', 'move');
        // 折り返した行の頭の空白が消えると、前の項目の続きでなくなり、宛先が抜けたまま送れてしまう
        const F = `To: a@example.com,\n b@example.com,\n\tc@example.com\n${SEP}\n b`;
        eq(go(F, ' ', ''), `${F.replace('To: ', 'To:').slice(0, -2)}b|2|1`, 'folded lines');
        eq(D.replaceIn('abc', [0, 3], '', 'x').count, 0, 'nothing to look for');
        // 件名に区切り行と同じ文字があっても、そこを区切り行と間違えない
        const S = `To: a@example.com\nSubject: Re: ${SEP}\nCc: cc@example.com\n${SEP}\ncc`;
        eq(go(S, 'cc', 'z'), `${S.replace('cc@', 'z@').slice(0, -2)}z|2|1`, 'the separator in the subject');
      },
    },
    {
      name: 'replace: parts: the body starts after the separator line, not after the same text in the subject',
      async run() {
        const D = (await loadParts()).eval('exmDraft');
        const H = `To: a@example.com\nSubject: Re: ${SEP}\nCc: \n${SEP}\n`;
        eq(D.startPos(`${H}body`, 'reply'), H.length, 'startPos');
        eq(D.startPos(`To: \n${SEP}\n> ${SEP}\n${SEP}\n`, 'reply'), `To: \n${SEP}\n`.length, 'the first line');
        const T = '--[[text/plain; name="a.txt"][base64]]';
        const { at } = D.tagPlace(`${H}body`, H.indexOf('Cc'), [T]);
        ok(at >= H.length, `a tag line goes to the body: ${at}`);
      },
    },
    {
      name: 'replace: parts: the draft is checked before every question and before the change',
      async run() {
        const w = await loadParts();
        const el = w.document.createElement('div');
        const area = w.document.createElement('textarea');
        w.document.body.append(el, area);
        area.value = 'foo';
        let mini = null;
        let said = '';
        let d;
        const m = w.eval('exmMinibuffer')({ el, t: (k) => k, echo: (s) => (said = s), mini: () => mini, setMini: (v) => (mini = v), focus() {}, draft: () => d });
        const answer = (v) => {
          const input = el.querySelector('input');
          input.value = v;
          input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        };
        const good = { ta: area, plain: [], busy: false, put: () => ok(false, 'changed') };
        const bad = [['busy', { ...good, busy: true }, 'draftBusy'], ['closed', null, 'replaceDraftOnly'], ['another draft', { ...good, ta: w.document.createElement('textarea') }, 'replaceDraftOnly']];
        const steps = ['replace-string', 'foo', 'bar'];
        for (const [label, state, why] of bad) {
          // i 番目に答える前に、下書きの様子が変わる (別の下書きは、始める前なら変わったことにならない)
          for (let i = label === 'another draft' ? 1 : 0; i < steps.length; i++) {
            d = good;
            said = '';
            m.executeCommand();
            for (const v of steps.slice(0, i)) answer(v);
            d = state;
            answer(steps[i]);
            eq(`${said}|${!!el.querySelector('input')}`, `${why}|false`, `${label}, answer ${i}`);
          }
        }
      },
    },
    ...['', 'dw=1'].map((query) => ({
      name: `replace: ${query ? 'window' : 'screen'}: Tab on an empty header line and C-g keep the text`,
      query,
      async run() {
        const area = query ? await editDraft(`${HEAD}|`) : await newDraft();
        const text = `To: a@example.com\n\nSubject: hi\n${SEP}\n`;
        area.value = text;
        area.dispatchEvent(new (query ? W() : window).Event('input'));
        area.focus();
        area.setSelectionRange(18, 18);
        key('Tab', {}, area);
        await until(() => (query ? wecho() : echo()) === t('completionsHelp'), 2000, 'candidates');
        key('g', { ctrlKey: true }, area);
        eq(area.value, text, 'text');
      },
    })),
    ...['', 'dw=1'].flatMap((mode) => {
      const win = !!mode;
      const w = () => (win ? W() : window);
      const say = () => (win ? wecho() : echo());
      const prompt = (label) => until(() => { const i = w().document.querySelector('.exm-echo input'); return i && w().document.querySelector('.exm-prompt').textContent === label && i; }, 1500, () => `${label} (${say()})`);
      const answer = (input, v, k = 'Enter') => {
        input.value = v;
        key(k, {}, input);
      };
      // | はカーソル、⟦ ⟧ は選んだ範囲
      const draft = async (text) => {
        if (win) await editDraft(`${HEAD}|`);
        else (await newDraft()).focus();
        const area = win ? wta() : ta();
        const s = text.search(/[|⟦]/);
        const e = text.includes('⟦') ? text.indexOf('⟧') - 1 : s;
        area.value = text.replace(/[|⟦⟧]/g, '');
        area.dispatchEvent(new (w().Event)('input'));
        area.focus();
        area.setSelectionRange(s, e);
        return area;
      };
      const mx = async (area, name) => {
        M('x', area);
        answer(await prompt('M-x '), name);
      };
      const run = async (area, name, from, to) => {
        await mx(area, name);
        answer(await prompt(t('replaceFrom')), from);
        answer(await prompt(t('replaceTo', from)), to);
      };
      const shown = (area) => (area.selectionStart === area.selectionEnd ? `${area.value.slice(0, area.selectionStart)}|${area.value.slice(area.selectionStart)}` : 'selected');
      const add = (name, fn, query = '') => ({ name: `replace: ${win ? 'window' : 'screen'}: ${name}`, query: [mode, query].filter(Boolean).join('&'), run: fn });
      return [
        add('replace-string goes from the cursor to the end, and one undo brings it back', async () => {
          const area = await draft(`${HEAD}foo |foo\nfoo end`);
          const before = area.value;
          await run(area, 'replace-string', 'foo', 'bars');
          eq(shown(area), `${HEAD}foo bars\nbars| end`, 'text');
          eq(say(), t('replaced', '2'), 'told');
          ok(w().document.activeElement === area, 'focus');
          w().document.execCommand('undo');
          eq(area.value, before, 'undo');
        }),
        add('replace-string stays in a selection', async () => {
          const area = await draft(`${HEAD}foo ⟦foo foo⟧ foo`);
          await run(area, 'replace-string', 'foo', 'x');
          eq(shown(area), `${HEAD}foo x x| foo`, 'text');
        }),
        add('replace-string-buffer does all of it and keeps the place', async () => {
          const area = await draft(`To: a@example.com\nSubject: foo\n${SEP}\nfoo a|b foo`);
          await run(area, 'replace-string-buffer', 'foo', 'x');
          eq(shown(area), `To: a@example.com\nSubject: x\n${SEP}\nx a|b x`, 'text');
          eq(say(), t('replacedHeads', '3', '1'), 'told');
        }),
        add('replace-string-buffer ignores the selection', async () => {
          const area = await draft(`${HEAD}foo ⟦foo⟧ foo`);
          await run(area, 'replace-string-buffer', 'foo', 'x');
          eq(area.value, `${HEAD}x x x`, 'text');
        }),
        add('replace-string-region needs a selection', async () => {
          const area = await draft(`${HEAD}foo |foo`);
          await mx(area, 'replace-string-region');
          eq(say(), t('replaceNoRegion'), 'told');
          ok(!w().document.querySelector('.exm-echo input'), 'not asked');
          area.setSelectionRange(HEAD.length, HEAD.length + 3);
          await run(area, 'replace-string-region', 'foo', '');
          eq(shown(area), `${HEAD}| foo`, 'deleted');
        }),
        add('spaces are used as they are', async () => {
          const area = await draft(`${HEAD}|a  b`);
          await run(area, 'replace-string', '  ', ' - ');
          eq(area.value, `${HEAD}a - b`, 'text');
        }),
        add('C-g, nothing typed and nothing found change nothing', async () => {
          const area = await draft(`${HEAD}foo ⟦foo⟧`);
          const before = area.value;
          await mx(area, 'replace-string');
          key('g', { ctrlKey: true }, await prompt(t('replaceFrom')));
          eq(say(), t('quit'), 'C-g');
          await mx(area, 'replace-string');
          answer(await prompt(t('replaceFrom')), '');
          eq(say(), t('quit'), 'empty');
          await mx(area, 'replace-string');
          answer(await prompt(t('replaceFrom')), 'foo');
          key('Escape', {}, await prompt(t('replaceTo', 'foo')));
          eq(say(), t('quit'), 'Escape');
          await run(area, 'replace-string', 'zzz', 'y');
          eq(say(), t('replaceNone', 'zzz'), 'not found');
          eq(area.value, before, 'text');
          eq(area.selectionEnd - area.selectionStart, 3, 'still selected');
        }),
        add('the separator and the names of headers are safe', async () => {
          const area = await draft(`${HEAD}to follows|`);
          await run(area, 'replace-string-buffer', 'to', 'x');
          ok(area.value.startsWith('To: ') && area.value.includes(`\n${SEP}\n`), area.value);
          await run(area, 'replace-string-buffer', 'x follows', SEP);
          eq(say(), t('readOnly'), 'refused');
        }),
        add('a long draft', async () => {
          const area = await draft(`${HEAD}|${'foo bar\n'.repeat(1000)}`); // Chrome の insertText は、行の数の 2 乗に近い時間がかかる (1000 行で 1 秒ほど)
          await run(area, 'replace-string', 'foo', 'x');
          eq(area.value, `${HEAD}${'x bar\n'.repeat(1000)}`, 'text');
          eq(say(), t('replaced', '1000'), 'told');
        }),
        add('English', async () => {
          const area = await draft(`${HEAD}|foo foo`);
          await run(area, 'replace-string', 'foo', 'x');
          eq(say(), 'Replaced 2 occurrence(s)', 'told');
        }, 'lang=en'),
      ];
    }),
    {
      name: 'replace: window: a region set with C-SPC, and the mark goes with the text',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|foo foo\nfoo`);
        C(' ', area, { code: 'Space' });
        C('e', area);
        M('x', area);
        const ask = (label) => until(() => w$('.exm-prompt')?.textContent === label && w$('.exm-echo input'), 1500, label);
        const say = (i, v) => { i.value = v; key('Enter', {}, i); };
        say(await ask('M-x '), 'replace-string-region');
        say(await ask(t('replaceFrom')), 'foo');
        say(await ask(t('replaceTo', 'foo')), 'ba');
        eq(area.value, `${HEAD}ba ba\nfoo`, 'text');
        C('x', area);
        C('x', area);
        eq(at(area), JSON.stringify([HEAD.length, HEAD.length + 5]), 'the mark is at the start');
        // 置き換えた所の間にあるマークも、同じ文字の所に残る
        area.value = `${HEAD}foo a foo b foo`;
        area.dispatchEvent(new (W().Event)('input'));
        const mark = HEAD.length + 10;
        area.setSelectionRange(mark, mark);
        C(' ', area, { code: 'Space' });
        C('g', area);
        area.setSelectionRange(0, 0);
        M('x', area);
        say(await ask('M-x '), 'replace-string-buffer');
        say(await ask(t('replaceFrom')), 'foo');
        say(await ask(t('replaceTo', 'foo')), 'x');
        eq(area.value, `${HEAD}x a x b x`, 'all');
        C('x', area);
        C('x', area);
        eq(at(area), JSON.stringify([0, HEAD.length + 6]), 'the mark is still before b');
        area.value = `${HEAD}ba ba\nfoo`;
        area.dispatchEvent(new (W().Event)('input'));
        area.setSelectionRange(HEAD.length, HEAD.length + 5);
        // 同じ文字にしても、選ぶのをやめる
        M('x', area);
        say(await ask('M-x '), 'replace-string');
        say(await ask(t('replaceFrom')), 'ba');
        say(await ask(t('replaceTo', 'ba')), 'ba');
        eq(wecho(), t('replaced', '2'), 'told');
        C('f', area);
        eq(area.selectionStart, area.selectionEnd, 'not selected any more');
      },
    },
    {
      name: 'replace: only in a draft, and Tab completes the common part',
      async run() {
        const ask = async () => {
          M('x');
          return until(() => $('.exm-echo input'), 1000, 'prompt');
        };
        for (const name of ['replace-string', 'replace-string-buffer', 'replace-string-region']) {
          const input = await ask();
          input.value = name;
          key('Enter', {}, input);
          eq(echo(), t('replaceDraftOnly'), name);
          ok(!$('.exm-echo input'), 'not asked');
        }
        const input = await ask();
        input.value = 're';
        key('Tab', {}, input);
        eq(input.value, 'replace-string', 'the common part');
        ok($('.exm-hint').textContent.includes('replace-string-region'), 'candidates');
        input.value = 'replace-string-b';
        key('Tab', {}, input);
        eq(input.value, 'replace-string-buffer', 'one');
      },
    },

    // ---------- C-s / C-r と M-x isearch-forward / isearch-backward ----------
    ...(() => {
      const PLACES = {
        win: { query: 'dw=1', doc: () => W().document, say: wecho, open: editDraft },
        pane: {
          query: '',
          doc: () => document,
          say: echo,
          async open(text) {
            const area = await newDraft();
            const pos = text.indexOf('|');
            area.value = text.replace('|', '');
            area.dispatchEvent(new Event('input'));
            area.focus();
            area.setSelectionRange(pos, pos);
            return area;
          },
        },
      };
      const use = (place) => {
        const u = PLACES[place];
        const input = () => u.doc().querySelector('.exm-echo input');
        const o = {
          ...u,
          input,
          type(v) {
            input().value = v;
            input().dispatchEvent(new Event('input', { bubbles: true }));
          },
          s: () => C('s', input()),
          r: () => C('r', input()),
          enter: () => key('Enter', {}, input()),
          label: () => u.doc().querySelector('.exm-prompt')?.textContent,
          hint: () => u.doc().querySelector('.exm-hint')?.textContent.trim() || '',
          // 光らせている所の、本文の先頭からの位置と文字 (なければ '')
          hit() {
            const m = u.doc().querySelector('.exm-isearch mark');
            return m ? `${m.previousSibling.textContent.length - HEAD.length}:${m.textContent}` : '';
          },
          async mx(area, name) {
            M('x', area);
            const i = await until(input, 1000, 'M-x');
            i.value = name;
            key('Enter', {}, i);
          },
        };
        return o;
      };
      const failed = (k) => `[${t('isearchFailed', k)}]`;
      const at0 = (area) => [area.selectionStart, area.selectionEnd].map((p) => p - HEAD.length).join();
      const each = (name, run) => ['win', 'pane'].map((place) => ({ name: `isearch: ${name} (${place})`, query: PLACES[place].query, run: () => run(use(place)) }));
      const win = (name, run) => ({ name: `isearch: window: ${name}`, query: 'dw=1', run: () => run(use('win')) });
      return [
        ...each('M-x isearch-forward finds while typing, repeats, wraps and ends at the match', async (u) => {
          const area = await u.open(`${HEAD}foo bar |Foo\nbaz foo`);
          const before = area.value;
          await u.mx(area, 'isearch-forward');
          eq(u.label(), t('isearch'), 'label');
          ok(u.doc().activeElement === u.input(), 'focus in the prompt');
          u.type('f');
          eq(u.hit(), '8:F', 'f');
          u.type('foo');
          eq(u.hit(), '8:Foo', 'foo');
          ok(u.s().defaultPrevented, 'C-s is taken');
          eq(u.hit(), '16:foo', 'next');
          u.s();
          eq([u.hit(), u.hint()].join(), `16:foo,${failed('C-s')}`, 'no more');
          u.s();
          eq([u.hit(), u.hint()].join(), `0:foo,[${t('isearchWrapped')}]`, 'wrapped');
          u.s();
          eq(u.hit(), '8:Foo', 'again');
          u.enter();
          eq(at0(area), '11,11', 'after the match');
          ok(u.doc().activeElement === area, 'focus');
          ok(!u.doc().querySelector('.exm-isearch'), 'nothing left');
          eq(area.value, before, 'text');
        }),
        ...each('M-x isearch-backward goes up and ends before the match', async (u) => {
          const area = await u.open(`${HEAD}foo bar foo| foo`);
          await u.mx(area, 'isearch-backward');
          eq(u.label(), t('isearchBackward'), 'label');
          u.type('foo');
          eq(u.hit(), '8:foo', 'the one that ends at the cursor');
          ok(u.r().defaultPrevented, 'C-r is taken');
          eq(u.hit(), '0:foo', 'up');
          u.r();
          eq(u.hint(), failed('C-r'), 'no more');
          u.r();
          eq(u.hit(), '12:foo', 'from the end');
          u.enter();
          eq(at0(area), '12,12', 'before the match');
        }),
        ...each('C-g goes back to where the search began', async (u) => {
          const area = await u.open(`${HEAD}|${'line\n'.repeat(200)}target`);
          const top = area.scrollTop;
          await u.mx(area, 'isearch-forward');
          u.type('target');
          const m = u.doc().querySelector('.exm-isearch mark').getBoundingClientRect();
          const a = area.getBoundingClientRect();
          ok(area.scrollTop > top, 'scrolled');
          ok(m.top >= a.top - 1 && m.bottom <= a.bottom + 1 && m.height > 0, `the match is in sight: ${m.top}-${m.bottom} in ${a.top}-${a.bottom}`);
          // 光らせる場所が、下書きの文字の行と合っているか
          const cs = getComputedStyle(area);
          const bottom = a.bottom - parseFloat(cs.paddingBottom) + (area.scrollHeight - area.clientHeight - area.scrollTop);
          ok(Math.abs(bottom - m.bottom) < parseFloat(cs.lineHeight) / 2, `on the last line: ${m.bottom} ${bottom}`);
          C('g', u.input());
          eq(at0(area), '0,0', 'cursor');
          eq(area.scrollTop, top, 'scroll');
          eq(u.say(), t('quit'), 'told');
          ok(!u.doc().querySelector('.exm-isearch'), 'nothing left');
          ok(u.doc().activeElement === area, 'focus');
        }),
        ...each('leaving the prompt gives up the search and keeps the cursor', async (u) => {
          const area = await u.open(`${HEAD}|one two`);
          await u.mx(area, 'isearch-forward');
          u.type('two');
          area.setSelectionRange(HEAD.length + 2, HEAD.length + 2); // 下書きをクリックした
          u.input().dispatchEvent(new FocusEvent('blur'));
          await until(() => !u.input(), 1000, 'closed');
          eq(at0(area), '2,2', 'the clicked place');
          ok(!u.doc().querySelector('.exm-isearch'), 'nothing left');
        }),
        {
          name: 'isearch: only in a draft, and C-s / C-r stay as they were in the Gmail tab',
          async run() {
            const u = use('pane');
            for (const name of ['isearch-forward', 'isearch-backward']) {
              await u.mx(window, name);
              eq(echo(), t('replaceDraftOnly'), name);
              ok(!u.input(), 'not asked');
            }
            ok(!C('r', window).defaultPrevented, 'C-r reloads');
            C('s', window);
            eq(echo(), t('undefinedKey', 'C-s'), 'C-s');
            const area = await u.open(`${HEAD}|a`);
            ok(!C('r', area).defaultPrevented, 'C-r reloads from the draft too');
            C('s', area);
            ok(!u.input(), 'C-s does not search');
            M('x', area);
            const input = await until(u.input, 1000, 'prompt');
            input.value = 'is';
            key('Tab', {}, input);
            eq(input.value, 'isearch-', 'completion');
          },
        },
        win('C-s and C-r begin, turn around, and leave the mark where it began', async (u) => {
          const area = await u.open(`${HEAD}a1 a2 |a3 a4`);
          ok(C('s', area).defaultPrevented, 'taken');
          u.type('a');
          eq(u.hit(), '6:a', 'forward');
          u.s();
          eq(u.hit(), '9:a', 'next');
          u.r();
          eq([u.hit(), u.label()].join(), `9:a,${t('isearchBackward')}`, 'turned, the same match');
          u.r();
          eq(u.hit(), '6:a', 'up');
          u.r();
          eq(u.hit(), '3:a', 'over the start');
          u.enter();
          eq(at0(area), '3,3', 'cursor');
          eq(u.say(), t('isearchMark'), 'told');
          C('x', area);
          C('x', area);
          eq(at0(area), '3,6', 'the mark');
          C('g', area);
          ok(C('r', area).defaultPrevented, 'C-r is taken');
          eq(u.label(), t('isearchBackward'), 'C-r');
          C('g', u.input());
          ok(!w$('.exm-mode').textContent.includes('**'), 'not changed');
        }),
        win('the last text is used again with C-s C-s, also after C-g', async (u) => {
          const area = await u.open(`${HEAD}|foo foo foo`);
          C('s', area);
          u.s();
          eq([u.input().value, u.hint()].join(), `,[${t('isearchNone')}]`, 'nothing yet');
          u.type('foo');
          C('g', u.input());
          C('s', area);
          u.s();
          eq([u.input().value, u.hit()].join(), 'foo,0:foo', 'again');
          u.s();
          eq(u.hit(), '4:foo', 'next');
          u.enter();
          C('r', area);
          u.r();
          eq(u.hit(), '4:foo', 'the other way');
          u.enter();
          eq(at0(area), '4,4', 'cursor');
          // 何も入れずに Enter なら動かない
          C('s', area);
          u.enter();
          eq(at0(area), '4,4', 'empty');
        }),
        win('Backspace undoes a repeat first, then deletes a letter', async (u) => {
          const area = await u.open(`${HEAD}|foo fox foo`);
          C('s', area);
          u.type('fo');
          u.s();
          u.s();
          eq(u.hit(), '8:fo', 'third');
          ok(key('Backspace', {}, u.input()).defaultPrevented, 'taken');
          eq([u.input().value, u.hit()].join(), 'fo,4:fo', 'second');
          u.type('fox');
          eq(u.hit(), '4:fox', 'longer from here');
          ok(!key('Backspace', {}, u.input()).defaultPrevented, 'a letter');
          u.type('fo');
          eq(u.hit(), '4:fo', 'still the second');
          C('h', u.input());
          eq([u.input().value, u.hit()].join(), 'fo,0:fo', 'C-h: first');
          C('h', u.input());
          eq([u.input().value, u.hit()].join(), 'f,0:f', 'C-h: a letter');
          C('h', u.input());
          eq([u.input().value, u.hit()].join(), ',', 'empty');
          C('g', u.input());
          eq(at0(area), '0,0', 'cursor');
        }),
        win('C-g takes back what was not found, and the next one quits', async (u) => {
          const area = await u.open(`${HEAD}|one foo`);
          C('s', area);
          u.type('foo');
          u.type('foox');
          eq([u.hit(), u.hint()].join(), `4:foo,${failed('C-s')}`, 'the last match stays');
          C('g', u.input());
          eq([u.input().value, u.hit(), u.hint()].join(), 'foo,4:foo,', 'back to foo');
          u.s();
          eq(u.hint(), failed('C-s'), 'no more');
          C('g', u.input());
          eq([u.input().value, u.hit(), u.hint()].join(), 'foo,4:foo,', 'back to the match');
          C('g', u.input());
          ok(!u.input(), 'quit');
          eq(at0(area), '0,0', 'cursor');
          // 見つからないまま Enter なら、最後に見つかった所
          C('s', area);
          u.type('foo');
          u.type('foox');
          u.enter();
          eq(at0(area), '7,7', 'the last match');
        }),
        win('other keys end the search and do their work', async (u) => {
          const area = await u.open(`${HEAD}|one two\nthree`);
          C('s', area);
          u.type('two');
          C('a', u.input());
          ok(!u.input(), 'ended');
          eq(at0(area), '0,0', 'C-a from the match');
          C('s', area);
          u.type('one');
          C('k', u.input());
          eq(area.value, `${HEAD}one\nthree`, 'C-k');
          C('s', area);
          u.type('three');
          C('c', u.input());
          eq(u.say(), 'C-c-', 'a prefix');
          C('g', area);
          const before = area.value;
          C('r', area);
          u.type('one');
          C('m', u.input());
          ok(!u.input(), 'C-m ends');
          eq([area.value === before, at0(area)].join(), 'true,0,0', 'C-m puts no newline');
          // 文が変わる、またはフォーカスが動くキーは、検索の間は何もしない
          C('s', area);
          u.type('one');
          for (const press of [() => key('Tab', {}, u.input()), () => C('i', u.input()), () => C('j', u.input()), () => C('y', u.input()), () => M('y', u.input())]) {
            ok(press().defaultPrevented, 'taken');
            ok(u.input(), 'still searching');
          }
          eq(area.value, before, 'text');
        }),
        win('C-w adds the rest of the word', async (u) => {
          const area = await u.open(`${HEAD}|x Hello World\nnext Hello World`);
          C('s', area);
          u.type('he');
          C('w', u.input());
          eq([u.input().value, u.hit()].join(), 'hello,2:Hello', 'word');
          C('w', u.input());
          eq([u.input().value, u.hit()].join(), 'hello world,2:Hello World', 'next word');
          C('w', u.input());
          eq(u.input().value, 'hello world', 'not over the line');
          u.s();
          eq(u.hit(), '19:Hello World', 'repeat');
          C('g', u.input());
          C('e', area);
          C('r', area);
          u.type('wor');
          C('w', u.input());
          eq([u.input().value, u.hit()].join(), 'world,8:World', 'backward, up to the cursor');
          C('g', u.input());
          ok(area.value.includes('Hello World\nnext'), 'nothing is cut');
        }),
        win('the region follows when the mark is active', async (u) => {
          const area = await u.open(`${HEAD}a|b cd ef`);
          C(' ', area, { code: 'Space' });
          C('s', area);
          u.type('cd');
          u.enter();
          eq(at0(area), '1,5', 'region');
          C('w', area);
          eq(area.value, `${HEAD}a ef`, 'cut');
        }),
        win('Japanese input: looks when the text is fixed, and C-s works with the input on', async (u) => {
          const area = await u.open(`${HEAD}|予定 会議 予定`);
          C('s', area);
          const i = u.input();
          i.value = 'よてい';
          i.dispatchEvent(new (W().InputEvent)('input', { bubbles: true, isComposing: true }));
          eq([u.hit(), u.hint()].join(), ',', 'not while composing');
          key('Enter', { isComposing: true }, i);
          ok(u.input(), 'Enter fixes the text only');
          i.value = '予定';
          i.dispatchEvent(new (W().CompositionEvent)('compositionend', { bubbles: true, data: '予定' }));
          eq(u.hit(), '0:予定', 'fixed');
          key('Process', { ctrlKey: true, code: 'KeyS' }, i);
          eq(u.hit(), '6:予定', 'C-s');
          key('Process', { ctrlKey: true, code: 'KeyR' }, i);
          key('Process', { ctrlKey: true, code: 'KeyR' }, i);
          eq(u.hit(), '0:予定', 'C-r');
          u.enter();
          eq(at0(area), '0,0', 'cursor');
        }),
        win('capital letters, signs and emoji', async (u) => {
          const area = await u.open(`${HEAD}|foo Foo a.b 😀x (`);
          for (const [text, want] of [['Foo', '4:Foo'], ['foo', '0:foo'], ['a.b', '8:a.b'], ['.', '9:.'], ['(', '16:('], ['😀', '12:😀'], ['\ud83d', ''], [' ', '3: ']]) {
            C('s', area);
            u.type(text);
            eq(u.hit(), want, text);
            while (u.input()) C('g', u.input());
          }
        }),
        ...each('nothing found: Enter stays, and the other direction can find it', async (u) => {
          const area = await u.open(`${HEAD}foo fox |bar`);
          await u.mx(area, 'isearch-forward');
          u.type('fo');
          eq([u.hit(), u.hint()].join(), `,${failed('C-s')}`, 'not below');
          u.r();
          eq([u.hit(), u.hint()].join(), '4:fo,', 'above');
          u.type('foo');
          eq(u.hit(), '0:foo', 'longer, further up');
          u.type('foz');
          u.s();
          eq([u.hit(), u.hint()].join(), `0:foo,${failed('C-s')}`, 'nowhere');
          C('g', u.input());
          C('g', u.input());
          eq(at0(area), '8,8', 'cursor');
          await u.mx(area, 'isearch-forward');
          u.type('zzz');
          u.enter();
          eq(at0(area), '8,8', 'Enter');
          ok(!u.doc().querySelector('.exm-isearch'), 'no light');
        }),
        ...each('C-h deletes where the cursor is in the prompt, like Backspace', async (u) => {
          const area = await u.open(`${HEAD}|fo foo bar 😀b`);
          await u.mx(area, 'isearch-forward');
          const press = (s, e = s) => {
            u.input().setSelectionRange(s, e);
            ok(C('h', u.input()).defaultPrevented, 'taken');
            return [u.input().value, u.input().selectionStart, u.input().selectionEnd, u.hit()].join();
          };
          u.type('foxo');
          eq(press(3), 'foo,2,2,3:foo', 'in the middle');
          eq(press(0), 'foo,0,0,3:foo', 'nothing before the cursor');
          eq(press(1, 3), 'f,1,1,0:f', 'the selection');
          u.type('😀b');
          eq(press(2), 'b,0,0,7:b', 'an emoji is one letter');
          // 選んでいるときは、C-s を取り消すのではなく、選んだ文字を消す
          u.type('fo');
          u.s();
          eq(press(1, 2), 'f,1,1,3:f', 'the selection after C-s');
          eq(press(0, 1), ',0,0,', 'all');
          eq(press(0), ',0,0,', 'empty');
          C('g', u.input());
          eq(at0(area), '0,0', 'cursor');
        }),
        ...each('the light moves with the draft when it is scrolled or resized', async (u) => {
          const area = await u.open(`${HEAD}|${'line\n'.repeat(200)}target\n${'line\n'.repeat(200)}`);
          await u.mx(area, 'isearch-forward');
          u.type('target');
          const light = () => u.doc().querySelector('.exm-isearch');
          const y = () => light().querySelector('mark').getBoundingClientRect().top;
          const [top, y0] = [area.scrollTop, y()];
          area.scrollTop = top + 40;
          await until(() => Math.abs(y() - (y0 - 40)) < 1, 1000, () => `scrolled together: ${y0} ${y()}`);
          const width = () => light().getBoundingClientRect().width;
          const w0 = width();
          area.style.width = '300px';
          await until(() => width() < w0 && width() <= 300, 1000, () => `resized together: ${w0} ${width()}`);
          area.style.width = '';
          u.enter();
          ok(!light(), 'nothing left');
        }),
        {
          name: 'isearch: parts: the light goes even when the answer cannot be used, and a changed draft is left alone',
          async run() {
            const w = await loadParts();
            const el = w.document.createElement('div');
            const area = w.document.createElement('textarea');
            w.document.body.append(el, area);
            area.value = 'one two';
            area.setSelectionRange(0, 0);
            let mini = null;
            let ready = true;
            let d = { ta: area, go: (p) => area.setSelectionRange(p, p) };
            const m = w.eval('exmMinibuffer')({ el, t: (k) => k, echo() {}, mini: () => mini, setMini: (v) => (mini = v), focus() {}, ready: () => ready, draft: () => d });
            const begin = () => {
              m.isearch(1);
              const input = el.querySelector('input');
              input.value = 'two';
              input.dispatchEvent(new w.Event('input'));
              ok(w.document.querySelector('.exm-isearch mark'), 'light');
              return input;
            };
            ready = false;
            key('Enter', {}, begin());
            ok(!w.document.querySelector('.exm-isearch'), 'gone');
            eq(area.selectionStart, 0, 'not moved');
            ready = true;
            const input = begin();
            d = null;
            key('Enter', {}, input);
            eq(area.selectionStart, 0, 'the draft was closed');
            ok(!w.document.querySelector('.exm-isearch'), 'gone too');
          },
        },
        {
          name: 'isearch: parts: which match is found',
          async run() {
            const { find } = (await loadParts()).eval('exmDraft');
            const s = (r) => (r ? `${r.s}-${r.e}` : '');
            eq(s(find('aaaa', 'aa', 1, 1)), '1-3', 'forward');
            eq(s(find('aaaa', 'aa', 1, 3)), '', 'too late');
            eq(s(find('aaaa', 'aa', -1, 4, 4)), '2-4', 'backward');
            eq(s(find('aaaa', 'aa', -1, 1, 4)), '1-3', 'begins at 1 or before');
            eq(s(find('aaaa', 'aa', -1, 4, 3)), '1-3', 'ends at 3 or before');
            eq(s(find('abc', '', 1, 0)), '', 'nothing to look for');
            eq(s(find('', 'a', -1, 0, 0)), '', 'an empty draft');
          },
        },
      ];
    })(),

    // ---------- To と Cc を分けて出す ----------
    ...(() => {
      const ME = () => (window.FX.lang === 'ja' ? '山田 太郎 <taro@example.com>' : 'Taro Example <taro@example.com>');
      const heads = () => ['To', 'Cc', 'Bcc'].map((k) => hdr(k) || '').join('|');
      const open = async () => {
        keys('n');
        await until(() => hdr('Subject') && $('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), 3000, 'message');
        await sleep(900); // 「詳細を表示」は、本文を出して、キー操作が止まってから押す
      };
      const old = () => `To: ${ME()}, Bob <Bob@example.com>, Carol <carol@example.com>||`; // 分けられないときの、今までの表示
      const clicks = () => window.FX.detailClicks || 0;
      const openTables = () => $$('tr.ajv').filter((e) => e.getClientRects().length).length;
      return [
        ...['ja', 'en'].map((lang) => ({
          name: `cc: To and Cc are shown on their own lines (${lang})`,
          query: `rcpt=cc&lang=${lang}`,
          async run() {
            await open();
            eq(heads(), `To: ${ME()}, Bob <Bob@example.com>|Cc: Carol <carol@example.com>|`, 'headers');
            eq($$('.exm-message-buf .exm-hdr').map((e) => e.textContent.split(':')[0]).slice(0, 5).join(), 'From,To,Cc,Subject,Date', 'order');
            eq(clicks() % 2, 0, 'opened and closed');
            eq(openTables(), 0, 'details closed');
          },
        })),
        ...[
          ['bcc', () => `To: ${ME()}, Bob <Bob@example.com>|Cc: Carol <carol@example.com>|Bcc: Dave <dave@example.com>`],
          ['both', () => `To: ${ME()}, Bob <Bob@example.com>|Cc: Bob <Bob@example.com>, Carol <carol@example.com>|`],
          ['ccall', () => '|Cc: Bob <Bob@example.com>, Carol <carol@example.com>|'],
          ['to', () => `To: ${ME()}, Bob <Bob@example.com>||`],
        ].map(([kind, want]) => ({
          name: `cc: recipients of the kind ${kind}`,
          query: `rcpt=${kind}`,
          async run() {
            await open();
            eq(heads(), want(), 'headers');
          },
        })),
        // 「詳細を表示」の開閉や読み取りに失敗したら、今までの表示のまま。何度も押さず、例外も出さない
        ...['none', 'dead', 'nolabel', 'mismatch', 'extra', 'throw', 'stuck'].map((mode) => ({
          name: `cc: falls back to the old To line when the details fail (${mode})`,
          query: `rcpt=cc&details=${mode}`,
          async run() {
            const errors = [];
            addEventListener('error', (e) => errors.push(e.message));
            await open();
            eq(heads(), old(), 'headers');
            ok($('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), 'the body is shown');
            const n = clicks();
            ok(mode === 'none' ? n === 0 : n >= 1 && n <= 2, `pressed ${n} times`);
            document.querySelector('.hx').append(document.createElement('i')); // 画面が変わっても押し直さない
            await sleep(300);
            eq(clicks(), n, 'not pressed again');
            if (mode !== 'stuck') eq(openTables(), 0, 'details closed');
            keys('d');
            eq(tmarks().join('').trim(), 'd', 'keys still work');
            eq(errors.join(), '', 'no error');
          },
        })),
        {
          name: 'cc: details that open late are used and closed',
          query: 'rcpt=cc&details=late',
          async run() {
            await open();
            await until(() => hdr('Cc'), 2000, 'Cc');
            eq(heads(), `To: ${ME()}, Bob <Bob@example.com>|Cc: Carol <carol@example.com>|`, 'headers');
            await until(() => openTables() === 0, 1000, 'closed');
            eq(clicks(), 2, 'pressed twice');
          },
        },
        {
          name: 'cc: details that open late during a question are closed after it',
          query: 'rcpt=cc&details=late',
          async run() {
            keys('n');
            await until(() => clicks() === 1, 3000, 'pressed');
            keys('g');
            const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
            await sleep(1200);
            eq(clicks(), 1, 'nothing during the question');
            ok(openTables() > 0 && $('.exm-echo input') === input && document.activeElement === input, 'still asking');
            key('g', { ctrlKey: true }, input);
            await until(() => hdr('Cc'), 2500, 'Cc');
            await until(() => openTables() === 0, 1000, 'closed');
            eq(clicks(), 2, 'pressed twice');
          },
        },
        {
          name: 'cc: details that open late are not closed while a draft is written',
          query: 'rcpt=cc&details=late',
          async run() {
            keys('n');
            await until(() => clicks() === 1, 3000, 'pressed');
            keys('w');
            await until(ta, 3000, 'draft');
            await sleep(1200);
            eq(clicks(), 1, 'not pressed');
          },
        },
        {
          name: 'cc: details that open late after going to Gmail are left alone, and read on coming back',
          query: 'rcpt=cc&details=late',
          async run() {
            keys('n');
            await until(() => clicks() === 1, 3000, 'pressed');
            keys('`');
            await sleep(1200);
            eq(clicks(), 1, 'not pressed in Gmail');
            keys('`');
            await until(() => hdr('Cc'), 2500, 'Cc');
          },
        },
        {
          name: 'cc: the details of a folded mail are not pressed until it is opened',
          query: 'rcpt=cc',
          async run() {
            keys('n');
            await until(() => hdr('Subject'), 3000, 'message');
            const parts = $$('.thread .ajy, .thread .a3s');
            for (const e of parts) e.style.display = 'none';
            await sleep(1000);
            eq(clicks(), 0, 'not pressed');
            for (const e of parts) e.style.display = '';
            document.querySelector('.hx').append(document.createElement('i'));
            await until(() => hdr('Cc'), 2500, 'Cc');
          },
        },
        {
          name: 'cc: the details of the mail before are not pressed while the next one opens',
          query: 'rcpt=cc&opendelay=1200',
          async run() {
            keys('n');
            await until(() => hdr('Subject'), 5000, 'message');
            const button = $('.thread .ajy');
            keys('n');
            await sleep(700);
            ok(button.isConnected, 'still the mail before');
            eq(clicks(), 0, 'not pressed');
          },
        },
        {
          name: 'cc: the body is shown before the details are pressed, and keys come first',
          query: 'rcpt=cc',
          async run() {
            keys('n');
            await until(() => hdr('Subject') && $('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), 3000, 'message');
            eq(heads(), old(), 'everyone in To until the details are read');
            for (let i = 0; i < 12; i++) {
              keys('> <'.split(' ')[i % 2]);
              await sleep(60);
            }
            eq(clicks(), 0, 'not pressed while keys are typed');
            const last = performance.now();
            await until(() => hdr('Cc'), 2000, 'Cc');
            ok(window.FX.firstDetail.body, 'after the body');
            ok(window.FX.firstDetail.at - last > 100, 'after a pause');
          },
        },
        {
          name: 'cc: a question in the minibuffer is not disturbed',
          query: 'rcpt=cc',
          async run() {
            keys('n');
            await until(() => hdr('Subject'), 3000, 'message');
            keys('g');
            const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
            await sleep(900);
            eq(clicks(), 0, 'not pressed');
            ok($('.exm-echo input') === input, 'still asking');
            key('g', { ctrlKey: true }, input);
            await until(() => hdr('Cc'), 2000, 'Cc after the question');
          },
        },
        {
          name: 'cc: the focus is kept when Gmail takes it',
          query: 'rcpt=cc&details=focus',
          async run() {
            const before = document.activeElement;
            await open();
            ok(hdr('Cc'), 'Cc');
            ok(document.activeElement === before, 'focus');
          },
        },
        {
          name: 'cc: nothing is pressed for one recipient, or while the terminal screen is hidden',
          async run() {
            await open();
            eq(clicks(), 0, 'one recipient');
            eq(heads(), `To: ${ME()}||`, 'headers');
          },
        },
        {
          name: 'cc: details the user opened in Gmail are read and left open',
          query: 'rcpt=cc',
          async run() {
            keys('`');
            $('[role=main] tr.zA').click();
            const b = await until(() => $('.ajy'), 2000, 'details button');
            await sleep(200);
            eq(clicks(), 0, 'hidden: not pressed');
            b.click();
            keys('`');
            await until(() => hdr('Cc'), 3000, 'Cc');
            eq(clicks(), 1, 'only the click of the user');
            ok(openTables() > 0, 'left open');
          },
        },
        {
          name: 'cc: the lines stay after ! closes the thread in Gmail',
          query: 'rcpt=cc',
          async run() {
            await open();
            const before = heads();
            ok(hdr('Cc'), 'Cc');
            keys('!');
            await sleep(400);
            eq(heads(), before, 'headers');
          },
        },
      ];
    })(),

    // ---------- これまでの機能 (デグレの確認) ----------
    {
      name: 'regression: d d e then x trashes and archives',
      async run() {
        keys('d d e x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.acted.join(','), 'bru:t01,bru:t02,brq:t03', 'acted');
      },
    },
    // ---- x でまとめて削除・アーカイブする (Gmail のツールバー) ----
    ...(() => {
      const bulk = () => window.FX.bulk.join(' ');
      const checked = () => $$('[role=main] tr.zA [role=checkbox][aria-checked=true]').map((e) => e.closest('tr').dataset.id).join();
      // サマリの行の数が変わるたびに書きとめる
      const watch = () => {
        const seen = [lines().length];
        new MutationObserver(() => lines().length !== seen.at(-1) && seen.push(lines().length)).observe($('.exm-summary-buf'), { childList: true, subtree: true });
        return seen;
      };
      const finished = () => until(() => echo().includes(t('done')), 6000, () => `done (${echo()})`);
      const add = (name, query, run) => ({ name: `bulk: ${name}`, query, run });
      return [
        add('several d are one press in Gmail, and the list changes once', '', async () => {
          const seen = watch();
          keys('d d d x');
          await finished();
          eq(bulk(), 'trash:t01,t02,t03', 'one press');
          eq(seen.join(), '14,11', 'the list');
          ok(!echo().includes(t('undoLastOnly')), `one operation, one undo (${echo()})`);
          eq(tmarks().join('').trim(), '', 'no marks');
        }),
        add('d, o %trash, e and o to a label: one press for each kind, and the list changes once', 'slow=150', async () => {
          const seen = watch();
          keys('d e');
          await refile('%trash');
          keys('e');
          await refile(`%${LB().work}`);
          keys('x');
          await finished();
          eq(bulk(), 'trash:t01,t03 archive:t02,t04', 'presses');
          eq(window.FX.moved.join(' '), `${LB().work}:t05`, 'moved');
          eq(seen.join(), '14,9', 'the list');
          ok(echo().includes(t('undoLastOnly')), `undo note (${echo()})`);
        }),
        add('the list changes once also when the mails go one by one', 'nobar=1&slow=200', async () => {
          const seen = watch();
          keys('d d d x');
          await sleep(300);
          eq(seen.join(), '14', 'not yet');
          await finished();
          eq(seen.join(), '14,11', 'the list');
        }),
        ...['', 'nobar=1&slow=100', 'nosplit=1'].map((query) =>
          add(`the list is drawn once, not twice, for one x (${query})`, query, async () => {
            keys('d d');
            await sleep(300);
            let n = 0; // renderSummary は、行をまとめて 1 回で入れ替える
            const buf = $('.exm-summary-buf');
            new MutationObserver((recs) => (n += recs.filter((r) => r.target === buf).length)).observe(buf, { childList: true });
            keys('x');
            await finished();
            await sleep(400);
            eq(lines().length, 12, 'lines');
            eq(n, 1, 'drawn');
          }),
        ),
        // d の行が消えるのを待つ間に、e の行のひとつがほかの所 (別の端末など) で片付けられる
        ...[
          ['the others still go together', 'd e e e x', 'archive:t02,t04', 'bru:t01,brq:t02,brq:t04'],
          ['the one that is left still goes', 'd e e x', '', 'bru:t01,brq:t02'],
        ].map(([what, typed, presses, acted]) =>
          add(`a marked mail that is gone before its turn: ${what}`, 'slow=400', async () => {
            keys(typed);
            await until(() => window.FX.acted.length === 1, 3000, 'the d');
            window.FX.rowEl('t03').remove();
            await until(() => echo().includes(t('execFailed', '1')), 6000, () => `told (${echo()})`);
            ok(echo().includes(t('noTarget')), `why (${echo()})`);
            eq(bulk(), presses, 'presses');
            eq(window.FX.acted.join(), acted, 'acted');
            eq(tmarks().join('').trim(), '', 'no marks');
            eq(checked(), '', 'checks');
          }),
        ),
        // 1 通ずつ行う削除とアーカイブも、できなかった理由を出す
        ...[['d', 'bru'], ['e', 'brq']].flatMap(([k, cls]) => [
          add(`${k} on a mail that does not leave the list says why, and keeps the mark`, 'slow=20000', async () => {
            keys(`${k} x`);
            await until(() => echo().includes(t('execFailed', '1')), 8000, () => `told (${echo()})`);
            ok(echo().includes(t('notGone')), `why (${echo()})`);
            eq(tmarks()[0], k === 'e' ? 'o' : k, 'mark');
          }),
          add(`${k} on a mail whose button says something else says why, and does not press it`, '', async () => {
            window.FX.rowEl('t01').querySelector(`li.${cls}`).dataset.tooltip = '完全に削除';
            keys(`${k} x`);
            await until(() => echo().includes(t('execFailed', '1')), 8000, () => `told (${echo()})`);
            ok(echo().includes(t('noButton')), `why (${echo()})`);
            eq(window.FX.acted.length, 0, 'not pressed');
            eq(tmarks()[0], k === 'e' ? 'o' : k, 'mark');
          }),
        ]),
        ...[['e', 'e'], ['o to a label', '']].map(([what, k]) =>
          add(`when Gmail goes to another list during x, ${what} is not done, and it says why`, 'slow=600', async () => {
            keys('d');
            if (k) keys(k);
            else await refile(`%${LB().work}`);
            keys('x');
            await until(() => window.FX.acted.length === 1, 3000, 'the d');
            location.hash = '#sent';
            await until(() => echo().includes(t('execFailed', '1')), 8000, () => `told (${echo()})`);
            ok(echo().includes(t('noTarget')), `why (${echo()})`);
            eq(window.FX.acted.length + window.FX.moved.length, 1, 'only the d');
          }),
        ),
        // t03 には「仕事」が付いている。受信トレイで付けた e を、移った先の「仕事」の一覧で行うと、アーカイブでなくラベルが外れてしまう
        add('when Gmail goes to a label view during x, the marks of the inbox are not done there', 'slow=600', async () => {
          ok(window.FX.labels.get('t03').has(LB().work), 'has the label');
          keys('d j e x');
          await until(() => window.FX.acted.length === 1, 3000, 'the d');
          location.hash = `#label/${encodeURIComponent(LB().work)}`;
          await until(() => echo().includes(t('execFailed', '1')) || echo().includes(t('done')), 8000, () => `told (${echo()})`);
          ok(echo().includes(t('noTarget')), `why (${echo()})`);
          eq(window.FX.unlabeled.length, 0, 'the label stays');
          ok(window.FX.labels.get('t03').has(LB().work), 'still has it');
        }),
        ...['o', 'O'].map((mark) =>
          add(`a marked mail that is gone before its turn: ${mark} to a label still does the others`, 'slow=400', async () => {
            keys('d');
            for (let i = 0; i < 3; i++) await refile(`%${LB().travel}`, mark);
            keys('x');
            await until(() => window.FX.acted.length === 1, 3000, 'the d');
            window.FX.rowEl('t03').remove();
            await until(() => echo().includes(t('execFailed', '1')), 8000, () => `told (${echo()})`);
            ok(echo().includes(t('noTarget')), `why (${echo()})`);
            if (mark === 'o') eq(window.FX.moved.join(' '), `${LB().travel}:t02,t04`, 'moved together');
            else for (const id of ['t02', 't04']) ok(window.FX.labels.get(id).has(LB().travel), id);
            eq(tmarks().join('').trim(), '', 'no marks');
          }),
        ),
        add('a single mail uses the button of its row, and leaves the checks of the user alone', '', async () => {
          $$('[role=main] tr.zA [role=checkbox]')[4].click();
          keys('d x');
          await finished();
          eq(bulk(), '', 'no toolbar');
          eq(window.FX.acted.join(), 'bru:t01', 'acted');
          eq(checked(), 't05', 'still checked');
        }),
        add('a row that the user checked in Gmail is not taken along', '', async () => {
          $$('[role=main] tr.zA [role=checkbox]')[4].click();
          keys('d d x');
          await finished();
          eq(bulk(), 'trash:t01,t02', 'only the marked ones');
          ok(window.FX.rowEl('t05'), 'still there');
        }),
        add('it waits until the button can be pressed', 'bardelay=500', async () => {
          keys('e e x');
          await finished();
          eq(bulk(), 'archive:t01,t02', 'archived together');
        }),
        add('a hidden button works too', 'barhidden=1', async () => {
          keys('d d x');
          await finished();
          eq(bulk(), 'trash:t01,t02', 'together');
        }),
        ...[['there is no button', 'nobar=1'], ['the button says something else', 'barlabel=1'], ['the button stays disabled', 'bardelay=60000']].map(([why, query]) =>
          add(`when ${why}, the mails go one by one`, query, async () => {
            keys('d d e x');
            await finished();
            eq(bulk(), '', 'the toolbar is not used');
            eq(window.FX.acted.join(), 'bru:t01,bru:t02,brq:t03', 'one by one');
            eq(checked(), '', 'no check is left');
          }),
        ),
        add('with a mail open, only the marked mails go', '', async () => {
          cursorTo(5);
          keys('SPC');
          await until(() => hdr('From'), 3000, 'open');
          cursorTo(0);
          keys('d');
          cursorTo(1);
          keys('d x');
          await finished();
          eq(bulk(), 'trash:t01,t02', 'not the open one');
        }),
        add('when the button does nothing, it is told, the marks stay and no check is left', 'bardead=1', async () => {
          keys('d d x');
          await until(() => echo().includes(t('execFailed', '2')), 14000, () => `told (${echo()})`);
          eq(window.FX.acted.length, 0, 'nothing');
          eq(tmarks().slice(0, 2).join(''), 'dd', 'marks');
          eq(checked(), '', 'checks');
        }),
        add('C-g after the press: what went is gone, the rest keeps its marks, and the list is up to date', 'slow=600', async () => {
          keys('d d e e x');
          await until(() => bulk(), 3000, 'pressed');
          key('g', { ctrlKey: true });
          await until(() => echo().includes(t('quit')), 5000, () => echo());
          eq(bulk(), 'trash:t01,t02', 'only the first group');
          await until(() => lines().length === 12, 2000, () => lines().length);
          eq(tmarks().slice(0, 2).join(''), 'oo', 'the marks that are left');
        }),
      ];
    })(),
    // ---- 総チェック (2026-12-24) で見つけたもの ----
    ...(() => {
      const add = (name, query, run) => ({ name: `audit: ${name}`, query, run });
      const twinLine = () => tmarks()[window.FX.data.rows.findIndex((r) => r.id === 't08') - ($('[role=main] tr.zA[data-id="t02"]') ? 0 : 1)].trim();
      return [
        // t02 と t08 は同じスレッドの別のメール (スレッド表示がオフの Gmail)
        add('the mark of a mail that went away does not move to another mail of its thread', 'twin=1', async () => {
          cursorTo(1);
          keys('d');
          eq(tmarks()[1], 'd', 'marked');
          window.FX.rowEl('t02').remove();
          await until(() => lines().length === 13, 2000, 'gone');
          eq(tmarks().join('').trim(), '', 'no marks');
        }),
        add('x on a mail that goes away late leaves no mark on another mail of its thread', 'twin=1&slow=3300', async () => {
          cursorTo(1);
          keys('d x');
          await until(() => echo().includes(t('execFailed', '1')), 5000, () => `told (${echo()})`);
          await until(() => rowGone('t02') && lines().length === 13, 3000, 'gone');
          await sleep(300);
          eq(twinLine(), '', 'the other mail');
        }),
        add('F on a mail that goes away while typing does not change another mail of its thread', 'twin=1', async () => {
          cursorTo(1);
          const input = await labelsPrompt();
          window.FX.rowEl('t02').remove();
          await sleep(300);
          input.value = LB().travel;
          key('Enter', {}, input);
          await until(() => echo().includes(t('noTarget')), 6000, () => echo());
          eq(window.FX.labelOps.length, 0, 'nothing changed');
        }),
        ...[['o', () => LB().work], ['O', () => LB().work], ['Z', () => '9:00'], ['z', () => '9:00']].map(([k, v]) =>
          add(`${k} on a mail that goes away while typing does not take the next one`, '', async () => {
            cursorTo(2);
            keys(k);
            const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
            window.FX.rowEl('t03').remove();
            await until(() => lines().length === 13, 2000, 'gone');
            input.value = v();
            key('Enter', {}, input);
            await until(() => echo().includes(t('noTarget')), 6000, () => echo());
            eq(tmarks().join('').trim(), '', 'no marks');
            eq(window.FX.snoozed.length, 0, 'nothing snoozed');
          }),
        ),
        // t03 には「仕事」が付いているので、移った先の一覧にもある
        ...[['o', () => LB().travel], ['O', () => LB().travel], ['Z', () => '9:00'], ['z', () => '9:00']].map(([k, v]) =>
          add(`${k} stops when Gmail goes to another list while typing`, '', async () => {
            cursorTo(2);
            keys(k);
            const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
            await labelView(LB().work);
            await until(() => $('[role=main] tr.zA[data-id="t03"]'), 1000, 'the same mail');
            await sleep(200);
            input.value = v();
            key('Enter', {}, input);
            await until(() => echo().includes(t('noTarget')), 4000, () => echo());
            eq(tmarks().join('').trim(), '', 'no marks');
            eq(window.FX.snoozed.length, 0, 'nothing snoozed');
          }),
        ),
        ...[['while it runs', 'readdelay=400'], ['before the answer', '']].map(([when, query]) =>
          add(`c stops when Gmail goes to another list ${when}`, query, async () => {
            const unread = () => window.FX.data.rows.filter((r) => r.unread).length;
            const n = unread();
            keys('c');
            await until(() => $('.exm-echo input'), 1000, 'question');
            if (!query) location.hash = '#sent';
            await sleep(query ? 0 : 400);
            answer('y');
            await sleep(100);
            if (query) location.hash = '#sent';
            await until(() => echo().includes('%') === false && $('.exm-echo').classList.contains('exm-warn'), 12000, () => echo());
            ok(unread() >= n - 1, `${n} -> ${unread()}`);
          }),
        ),
        add('opening a mail from the key list takes the list away at once', 'opendelay=800', async () => {
          const buf = $('.exm-message-buf');
          keys('?');
          ok(buf.textContent.includes(t('helpTitle')), 'the key list');
          keys('Enter');
          await sleep(100);
          ok(!buf.textContent.includes(t('helpTitle')), 'gone');
          ok(!buf.textContent.includes(t('noThread')), 'no guide while it opens');
          await until(() => hdr('From'), 3000, 'the mail');
        }),
        add('repeated To, Cc and Bcc lines are put together, and the last Subject with text is used', 'dw=1', async () => {
          await winDraft();
          const { parse, checkSend } = W().eval('exmDraft');
          for (const [head, want] of [
            ['To: a@x.com\nTo: b@x.com\nCc: c@x.com\nCc: d@x.com\nBcc: e@x.com\nBcc: f@x.com\nSubject: one\nSubject: two', 'a@x.com,b@x.com|c@x.com,d@x.com|e@x.com,f@x.com|two'],
            ['To: a@x.com\nTo: \nSubject: s', 'a@x.com|||s'], // 空の行
            ['To: \nCc: c@x.com\nTo: a@x.com\ncc:\nSubject: s', 'a@x.com|c@x.com||s'], // 離れた行
            ['To: a@x.com,\nTo: A@x.com, b@x.com,\n c@x.com\nSubject: s', 'a@x.com,b@x.com,c@x.com|||s'], // 重なりと折り返し
            ['To: "Doe, J <a@x.com>\nTo: b@x.com, c@x.com\nSubject: s', 'a@x.com,b@x.com,c@x.com|||s'], // 閉じていない引用符は、その行だけ
            ['To: a@x.com\nSubject: one\nSubject: two\nCc: \nSubject: ', 'a@x.com|||two'], // 貼り付けたヘッダーの下に、元の空の行が残った
            ['To: a@x.com\nSubject: \n  folded\nSubject:   ', 'a@x.com|||folded'],
            ['To: a@x.com\nSubject: \nSubject:', 'a@x.com|||'],
            ['To: a@x.com\nConstructor: x\n y\nSubject: s', 'a@x.com|||s'],
            ['To: a@x.com\nX-Memo: hi\n more\nSubject: s', 'a@x.com|||s'], // 知らない項目の折り返しは、宛先に入れない
          ]) {
            const text = `${head}\n${SEP}\nbody\n`;
            const v = parse(text);
            eq([v.to, v.cc, v.bcc, v.subject].join('|'), want, JSON.stringify(head));
            eq(checkSend(text, null).to, [...v.to, ...v.cc, ...v.bcc].join(', '), 'question before sending');
          }
        }),
        ...['', 'dw=1'].map((query) =>
          add(`repeated To lines are all copied to Gmail (${query})`, query, async () => {
            const area = query ? await winDraft() : await newDraft();
            area.value = area.value.replace(/^To:.*$/m, 'To: a@example.com\nTo: b@example.com\nSubject: pasted\nTo: ');
            area.dispatchEvent(new Event('input'));
            area.focus();
            key('x', { ctrlKey: true }, area);
            key('s', { ctrlKey: true }, area);
            const said = () => (query ? w$ : $)('.exm-echo').textContent;
            await until(() => said().includes(t('draftSaved')) || said().includes(t('pushMismatch')), 6000, said);
            ok(said().includes(t('draftSaved')), said());
            eq(recipients().join(), 'a@example.com,b@example.com', 'recipients');
            eq($('.compose input[name="subjectbox"]').value, 'pasted', 'subject');
          }),
        ),
        add('options: the number boxes say their range and default', '', async () => {
          const o = await optionsPage({}, { grant: false });
          for (const [id, min, max, def] of [['fontSize', 10, 24, 14], ['folderWidth', 16, 60, 28], ['summaryHeight', 15, 85, 38]]) {
            const small = o.doc.getElementById(id).closest('label').querySelector('small');
            eq(small?.textContent, t('optRange', String(min), String(max), String(def)), id);
            for (const n of [min, max, def]) ok(small.textContent.includes(String(n)), `${id} ${n}`);
          }
        }),
        add('options: 0 gives the smallest number, and an empty box the default', '', async () => {
          const o = await optionsPage({}, { grant: false });
          for (const [id, min] of [['fontSize', 10], ['folderWidth', 16], ['summaryHeight', 15]]) {
            const e = o.doc.getElementById(id);
            const def = Number(e.value);
            for (const [v, want] of [['0', min], ['', def], ['-5', min], ['999', Number(e.max)]]) {
              e.value = v;
              e.dispatchEvent(new Event('change'));
              eq(Number(e.value), want, `${id} ${JSON.stringify(v)} shown`);
              await sleep(10);
              eq(o.saved[id], want, `${id} ${JSON.stringify(v)} saved`);
            }
          }
        }),
        add('another mail of the same thread with the same subject is shown from its top', 'twin=1', async () => {
          const buf = $('.exm-message-buf');
          cursorTo(1);
          keys('SPC');
          await until(() => buf.textContent.includes('t02 line 0'), 3000, 'the first');
          await sleep(300);
          buf.scrollTop = 400;
          cursorTo(7);
          keys('Enter');
          await until(() => buf.textContent.includes('t08 line 0'), 3000, 'the second');
          await sleep(300);
          ok(buf.scrollTop < 100, `from the top (${buf.scrollTop})`);
        }),
        add('the names of the folders have their own color', '', async () => {
          const e = $('.exm-folder-buf .exm-line:not(.exm-unread) .exm-fname');
          ok(getComputedStyle(e).color !== getComputedStyle(e.parentElement).color, getComputedStyle(e).color);
        }),
        add('dragging the pane border to the left edge gives the smallest width', '', async () => {
          const bar = $('.exm-split-v');
          bar.setPointerCapture = () => {};
          const left = $('.exm-frame').getBoundingClientRect().left;
          for (const type of ['pointerdown', 'pointermove', 'pointerup']) bar.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: left, clientY: 200 }));
          ok(echo().includes('16'), echo());
        }),
        add('the message pane shows the guide when it starts, and after a draft is closed', '', async () => {
          const buf = $('.exm-message-buf');
          ok(buf.textContent.includes(t('noThread')), 'at the start');
          const area = await newDraft();
          cc('k', area);
          const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
          input.value = 'yes';
          key('Enter', {}, input);
          await until(() => !ta(), 4000, 'closed');
          await until(() => buf.textContent.includes(t('noThread')), 2000, 'after the draft');
        }),
        ...['', 'dw=1'].map((query) =>
          add(`Enter that answers "no" to C-c C-k does not reach the draft (${query})`, query, async () => {
            const area = query ? await winDraft() : await newDraft();
            cc('k', area);
            const input = await until(() => (query ? w$ : $)('.exm-echo input'), 2000, 'prompt');
            input.value = 'no';
            ok(key('Enter', {}, input).defaultPrevented, 'prevented');
          }),
        ),
        add('the screen shown on the Gmail settings goes to the inbox, not to the list of an old C-O', '', async () => {
          const toggle = () => window.FX.listener({ type: 'exm-toggle' }, {}, () => {});
          location.hash = '#sent';
          await until(() => $('.exm-summary .exm-mode').textContent.includes('%sent'), 2000, 'list');
          key('O', { ctrlKey: true, shiftKey: true, code: 'KeyO' });
          await until(() => location.hash === '#settings/general', 2000, 'settings');
          location.hash = '#sent';
          await until(() => html.classList.contains('exm-on'), 2000, 'back');
          keys('`');
          await until(() => !html.classList.contains('exm-on'), 2000, 'hidden');
          location.hash = '#settings/general';
          await sleep(100);
          toggle();
          await until(() => html.classList.contains('exm-on') && !location.hash.startsWith('#settings'), 2000, 'shown');
          eq(location.hash, '#inbox', 'the inbox');
        }),
        add('. shows all of a thread with more than ten clipped mails', 'clip=1', async () => {
          const th = window.FX.data.threads.lunch;
          th.messages = Array.from({ length: 12 }, (_, i) => ({ ...th.messages[1], body: `mail ${i}` }));
          const buf = $('.exm-message-buf');
          keys('SPC');
          await until(() => buf.textContent.includes('mail 11'), 3000, 'shown');
          await sleep(300);
          keys('.');
          await until(() => echo().includes(t('done')), 5000, () => echo());
          eq(buf.textContent.split('END-MARK').length - 1, 12, 'all of them');
        }),
        add('z is not confused by a menu of Gmail that was left open', '', async () => {
          const { el } = window.FX;
          let pressed = 0;
          const item = el('div', { class: 'J-N', role: 'menuitem', text: 'old' });
          item.addEventListener('click', () => pressed++);
          $('[role=main]').before(el('div', { class: 'J-M', role: 'menu' }, item));
          keys('z');
          await snoozeAnswer('9:00');
          await until(() => window.FX.snoozed.length, 8000, () => `snoozed (${echo()})`);
          eq(pressed, 0, 'the old menu');
        }),
        add('a snooze dialog that comes late is not used for the next mail', 'snoozelate=3300', async () => {
          keys('Z');
          await snoozeAnswer('9:00');
          keys('Z');
          await snoozeAnswer('18:30');
          keys('x');
          await until(() => echo().includes(t('done')) || echo().includes(t('execFailed', '1')), 14000, () => echo());
          eq(window.FX.snoozed.map((s) => `${s.id} ${s.time}`).join(), 't01 9:00,t02 18:30', 'each at its own time');
        }),
        add('C-g while waiting for the snooze dialog closes it when it comes', 'snoozelate=800', async () => {
          keys('z');
          await snoozeAnswer('9:00');
          await sleep(300);
          key('g', { ctrlKey: true });
          await until(() => echo() === t('quit'), 4000, () => echo());
          await sleep(900);
          ok(!$('.uW2Fw-bHo'), 'no dialog is left');
          eq(window.FX.snoozed.length, 0, 'not snoozed');
        }),
        add('x in a label view does not take another label off when Gmail goes to its view', '', async () => {
          for (const id of ['t02']) for (const l of [LB().work, LB().reports]) window.FX.labels.get(id).add(l);
          window.FX.labels.get('t01').add(LB().work);
          await labelView(LB().work);
          await sleep(200);
          const ids = $$('[role=main] tr.zA').map((e) => e.dataset.id);
          cursorTo(ids.indexOf('t01'));
          await refile(`%${LB().travel}`);
          cursorTo(ids.indexOf('t02'));
          keys('e');
          eq(tmarks().filter((m) => m.trim()).join(''), 'oo', 'marks');
          // 1 つ目 (旅行への移動) を行ったところで、別のラベルの一覧へ移る
          window.FX.moved.push = (...a) => {
            location.hash = `#label/${encodeURIComponent(LB().reports)}`;
            return Array.prototype.push.apply(window.FX.moved, a);
          };
          keys('x');
          await until(() => echo().includes(t('execFailed', '1')) || echo().includes(t('done')), 8000, () => echo());
          eq(window.FX.moved.length, 1, 'the o');
          eq(window.FX.unlabeled.join(), '', 'no label is taken off');
        }),
        add('a question asked while an address is being completed stays', '', async () => {
          const area = await newDraft('al');
          area.focus();
          area.setSelectionRange(6, 6);
          key('Tab', {}, area);
          eq(echo(), t('completing'), 'completing');
          await sleep(30);
          cc('k', area);
          const input = await until(() => $('.exm-echo input'), 1000, 'prompt');
          await sleep(3000);
          ok(input.isConnected, `still asked (${echo()})`);
          eq(document.activeElement, input, 'focus');
        }),
        add('blank lines at the top of the draft: C-a, C-x C-o and M-^', 'dw=1', async () => {
          const E = W;
          let area = await editDraft('|\nTo: a@example.com\n');
          C('a', area);
          eq(area.selectionStart, 0, 'C-a');
          const { exmEdit } = { exmEdit: E().eval('exmEdit') };
          eq(exmEdit.lineStart('\n\nx', 0), 0, 'lineStart');
          area = wta();
          setText(area, `\n\nTo: a@example.com\nSubject: hi\n${SEP}\nx`);
          area.setSelectionRange(1, 1);
          C('x', area);
          C('o', area);
          eq(area.value, `\nTo: a@example.com\nSubject: hi\n${SEP}\nx`, 'one blank line');
          C('x', area);
          C('o', area);
          eq(area.value, `To: a@example.com\nSubject: hi\n${SEP}\nx`, 'none');
        }),
        add('TAB on a blank line at the top goes through the field names without breaking the text', '', async () => {
          const area = await newDraft();
          const rest = area.value;
          area.value = `\n${rest}`;
          area.dispatchEvent(new Event('input'));
          area.focus();
          area.setSelectionRange(0, 0);
          for (let i = 0; i < 4; i++) {
            key('Tab', {}, area);
            await sleep(20);
          }
          ok(area.value.endsWith(`\n${rest}`), area.value.slice(0, 60));
          ok(/^[A-Z][a-z]+: ?\n/.test(area.value), area.value.slice(0, 60));
        }),
        add('TAB on a folded line under a blank line at the top does not hang', '', async () => {
          const area = await newDraft();
          area.value = `\n x\n${area.value}`;
          area.dispatchEvent(new Event('input'));
          area.focus();
          area.setSelectionRange(3, 3);
          key('Tab', {}, area);
          ok(true, 'came back');
        }),
        add('the key list opens somewhere else when its place is off the screen', '', async () => {
          const { bg } = await background();
          bg.base = { left: 0, top: 700, width: 760, height: 350 };
          bg.badPlace = true;
          bg.onMessage({ type: 'exm-help-window' }, { tab: { windowId: 1 } });
          await until(() => bg.created.length === 2, 2000, 'opened again');
          eq(bg.created[1].top, undefined, 'without a place');
          await until(() => bg.session.helpWindowId === 7, 1000, 'remembered');
        }),
      ];
    })(),
    {
      name: 'regression: A opens a draft with "> " quotes',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('A');
        await until(() => ta(), 5000, 'draft');
        ok(/^> /m.test(ta().value), 'quote lines');
        eq(window.FX.lastReply, '返信', 'only to the sender');
      },
    },
    {
      name: 'regression: . loads the clipped message',
      query: 'clip=1',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf').textContent.includes(t('clippedHint').trim()), 3000, 'hint');
        keys('.');
        await until(() => $('.exm-message-buf').textContent.includes('END-MARK'), 3000, 'full body');
      },
    },
    {
      name: 'regression: empty list shows no messages',
      async run() {
        for (const r of $$('[role=main] tr.zA')) r.remove();
        await until(() => $('.exm-summary-buf').textContent.includes(t('noMessages')), 2000, 'no messages');
      },
    },
    // ---- m e、M-< M->、C-c C-f (下書きの項目へ移る) ----
    {
      name: 'keys3: m e puts the archive mark on the * lines only, and x archives them',
      async run() {
        cursorTo(1);
        keys('* * k k k d'); // t02 と t03 に *、t01 に d
        keys('m e');
        eq(tmarks().slice(0, 4).map((x) => x.trim()).join('|'), 'd|o|o|', 'marks');
        eq(echo(), t('refileTo', '%all'), 'told');
        keys('x');
        await until(() => window.FX.acted.length === 3, 8000, () => `acted (${window.FX.acted})`);
        eq(window.FX.acted.join(), 'bru:t01,brq:t02,brq:t03', 'the same as d and e');
      },
    },
    {
      name: 'keys3: m e without * lines, and where nothing can be archived',
      async run() {
        keys('m e');
        eq(echo(), t('noTargets'), 'no * lines');
        await openTrash();
        await sleep(200);
        keys('m a');
        keys('m e');
        eq(echo(), t('trashMarks'), 'trash');
        ok(tmarks().every((x) => x.trim() === '*'), 'the * stay');
        keys('q');
        keys('m e');
        eq(echo(), t('summaryOnly'), 'folder pane');
      },
    },
    {
      name: 'keys3: m e in a label view takes the label off, like e',
      async run() {
        await labelView(LB().work);
        await sleep(200);
        cursorTo(0);
        keys('*');
        keys('m e');
        eq(echo(), t('unlabelTo', `%${LB().work}`), 'told');
        eq(tmarks()[0].trim(), 'o', 'mark');
      },
    },
    ...['', 'nosplit=1'].map((query) => ({
      name: `keys3: M-< and M-> go to the ends of the list without opening a mail (${query})`,
      query,
      async run() {
        const opened = window.FX.opened;
        const unread = $$('[role=main] tr.zE').length;
        M('>', window, { shiftKey: true, code: 'Period' });
        eq(curAt(), 13, 'last');
        M('>', window, { shiftKey: true, code: 'Period' });
        eq(curAt(), 13, 'stays');
        M('<', window, { shiftKey: true, code: 'Comma' });
        eq(curAt(), 0, 'first');
        M('<', window, { shiftKey: true, code: 'Comma' });
        eq(curAt(), 0, 'stays');
        await sleep(300);
        eq(window.FX.opened, opened, 'nothing opened');
        eq($$('[role=main] tr.zE').length, unread, 'nothing read');
        eq(echo(), '', 'no message');
      },
    })),
    {
      name: 'keys3: M-< and M-> keep the mail on the screen, < and > still scroll it',
      async run() {
        keys('SPC');
        await until(() => hdr('From'), 3000, 'open');
        await sleep(300);
        const buf = $('.exm-message-buf');
        const text = buf.textContent;
        buf.style.flex = 'none';
        buf.style.height = '60px';
        keys('>');
        const top = buf.scrollTop;
        ok(top > 0, '> scrolls');
        M('>', window, { shiftKey: true, code: 'Period' });
        eq(curAt(), 13, 'last');
        eq(buf.scrollTop, top, 'not scrolled');
        eq(buf.textContent, text, 'the same mail');
        keys('<');
        eq(buf.scrollTop, 0, '< scrolls');
        eq(curAt(), 13, 'the cursor stays');
      },
    },
    {
      name: 'keys3: M-< and M-> in the folder pane, and in an empty list',
      async run() {
        const cur = () => $$('.exm-folder-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        const n = $$('.exm-folder-buf [data-i]').length;
        keys('q');
        M('>', window, { shiftKey: true, code: 'Period' });
        eq(cur(), n - 1, 'last folder');
        M('<', window, { shiftKey: true, code: 'Comma' });
        eq(cur(), 0, 'first folder');
        eq(location.hash.replace('#', '') || 'inbox', 'inbox', 'no folder opened');
        keys('Tab');
        for (const tr of $$('[role=main] tr.zA')) tr.remove();
        await until(() => !lines().length, 7000, 'empty');
        M('>', window, { shiftKey: true, code: 'Period' });
        M('<', window, { shiftKey: true, code: 'Comma' });
        eq(lines().length, 0, 'no error');
      },
    },
    {
      name: 'keys3: M-< and M-> typed on a Mac (Option+Shift gives another character)',
      async run() {
        M('˘', window, { shiftKey: true, code: 'Period' });
        eq(curAt(), 13, 'last');
        M('¯', window, { shiftKey: true, code: 'Comma' });
        eq(curAt(), 0, 'first');
      },
    },
    ...(() => {
      const SEPL = '--text follows this line--';
      const go = (area, k) => {
        C('c', area);
        if (k !== 'body') C('f', area);
        return C(k === 'body' ? 't' : k, area);
      };
      // from の | から k で移ると to になる (| はカーソル)
      const cases = [
        ['t: the end of To', 't', `To: a@example.com\nCc: \nSubject: hi\n${SEPL}\nbo|dy`, `To: a@example.com|\nCc: \nSubject: hi\n${SEPL}\nbody`],
        ['c: the end of Cc', 'c', `To: a@example.com\nCc: \nSubject: hi\n${SEPL}\nbo|dy`, `To: a@example.com\nCc: |\nSubject: hi\n${SEPL}\nbody`],
        ['s: the end of Subject', 's', `|To: a@example.com\nCc: \nSubject: hi\n${SEPL}\nbody`, `To: a@example.com\nCc: \nSubject: hi|\n${SEPL}\nbody`],
        ['b: Bcc is added after Cc', 'b', `To: a@example.com\nCc: c@example.com\nSubject: hi\n${SEPL}\nbo|dy`, `To: a@example.com\nCc: c@example.com\nBcc: |\nSubject: hi\n${SEPL}\nbody`],
        ['b: Bcc is added after To without Cc', 'b', `To: a@example.com\nSubject: hi\n${SEPL}\n|`, `To: a@example.com\nBcc: |\nSubject: hi\n${SEPL}\n`],
        ['b: an existing Bcc is used', 'b', `To: a@example.com\nbcc: x@example.com\nSubject: hi\n${SEPL}\n|`, `To: a@example.com\nbcc: x@example.com|\nSubject: hi\n${SEPL}\n`],
        ['b: after the folded lines of Cc', 'b', `To: a@example.com\nCc: c@example.com,\n d@example.com\nSubject: hi\n${SEPL}\n|`, `To: a@example.com\nCc: c@example.com,\n d@example.com\nBcc: |\nSubject: hi\n${SEPL}\n`],
        ['t: the end of the folded lines', 't', `To: a@example.com,\n b@example.com\nSubject: hi\n${SEPL}\n|`, `To: a@example.com,\n b@example.com|\nSubject: hi\n${SEPL}\n`],
        ['t: To is added at the top', 't', `Subject: hi\n${SEPL}\n|`, `To: |\nSubject: hi\n${SEPL}\n`],
        ['s: Subject is added at the end of the headers', 's', `To: a@example.com\n${SEPL}\n|`, `To: a@example.com\nSubject: |\n${SEPL}\n`],
        ['c: with no headers at all', 'c', `${SEPL}\n|`, `Cc: |\n${SEPL}\n`],
        ['c: a line of the body is not taken for a header', 'c', `To: a@example.com\nSubject: hi\n${SEPL}\nCc: not a header|`, `To: a@example.com\nCc: |\nSubject: hi\n${SEPL}\nCc: not a header`],
        ['the start of the body', 'body', `To: a@exa|mple.com\nSubject: hi\n${SEPL}\n\nbody`, `To: a@example.com\nSubject: hi\n${SEPL}\n|\nbody`],
        ['the start of an empty body', 'body', `To: a@exa|mple.com\nSubject: hi\n${SEPL}\n`, `To: a@example.com\nSubject: hi\n${SEPL}\n|`],
      ];
      return cases.map(([name, k, from, to]) => ({
        name: `keys3: win: C-c C-f / C-c C-t: ${name}`,
        query: 'dw=1',
        async run() {
          const area = await editDraft(from);
          const before = area.value;
          ok(go(area, k).defaultPrevented, 'the key is ours');
          const p = area.selectionStart;
          eq(area.selectionEnd, p, 'no selection');
          eq(`${area.value.slice(0, p)}|${area.value.slice(p)}`, to, 'text and cursor');
          if (area.value === before) return;
          C('/', area); // 足した行は元に戻せる
          eq(area.value, before, 'undone');
        },
      }));
    })(),
    {
      name: 'keys3: win: an added Bcc is written into Gmail',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        C('c', area);
        C('f', area);
        C('b', area);
        W().document.execCommand('insertText', false, 'secret@example.com');
        ok(area.value.includes('\nBcc: secret@example.com\nSubject:'), area.value);
        C('x', area);
        C('s', area);
        await until(() => wecho() === t('draftSaved'), 5000, wecho);
        ok($('.compose [name=bcc]').querySelector('[data-hovercard-id="secret@example.com"]') || $('.compose [name=bcc] input').value === 'secret@example.com', 'bcc');
      },
    },
    {
      name: 'keys3: win: C-c C-f with an unknown key, C-g, and a region that is shown',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}body|`);
        C('c', area);
        C('f', area);
        eq(wecho(), 'C-c C-f-', 'waiting');
        C('g', area);
        eq(wecho(), t('quit'), 'quit');
        C('c', area);
        C('f', area);
        C('z', area);
        eq(wecho(), t('undefinedKey', 'C-c C-f C-z'), 'undefined');
        // 見せているリージョンは、移った先まで広がる (ほかの移動と同じ)
        C(' ', area, { code: 'Space' });
        C('c', area);
        C('t', area);
        eq(area.value.slice(area.selectionStart, area.selectionEnd), 'body', 'region');
      },
    },
    {
      name: 'keys3: the pane draft does not have C-c C-f, and the key list shows the new keys',
      async run() {
        keys('?');
        eq(chipsOf(document, 'help_ends'), 'M-<|M->', 'ends');
        ok(chipsOf(document, 'help_target').includes('m e'), 'm e');
        eq(chipsOf(document, 'help_gotoField'), '(no row)', 'only for the window');
        const area = await newDraft();
        area.focus();
        const before = area.value;
        C('c', area);
        C('f', area);
        eq(echo(), t('undefinedKey', 'C-c C-f'), 'undefined');
        eq(area.value, before, 'unchanged');
      },
    },
    {
      name: 'keys3: win: the key list shows how to go to the fields and the body',
      query: 'dw=1',
      async run() {
        keys('?');
        eq(chipsOf(document, 'help_gotoField'), 'C-c C-f C-t|C-c C-f C-c|C-c C-f C-b|C-c C-f C-s', 'fields');
        eq(chipsOf(document, 'help_gotoBody'), 'C-c C-t', 'body');
        eq(chipsOf(document, 'help_editBuffer'), 'M-<|M->', 'the draft');
      },
    },
    // ---- C-c C-x TAB (ファイルの添付) ----
    ...(() => {
      const out = [];
      const mk = (name, text = 'x', type = 'text/plain') => new File([text], name, { type });
      const sized = (name, size) => mk(name, new Uint8Array(size), 'application/octet-stream');
      // dw=1 (専用ウィンドウ) と画面内の下書きで、同じことを確かめる
      const kinds = {
        pane: { q: '', open: () => newDraft(), win: () => window, area: ta, echo, mode: draftMode, prompt: () => $('.exm-prompt')?.textContent || '', answer: async (k) => answer(k) },
        window: { q: '&dw=1', open: () => winDraft(), win: W, area: wta, echo: wecho, mode: () => w$('.exm-mode').textContent, prompt: () => w$('.exm-prompt')?.textContent || '', answer: wanswer },
      };
      const add = (name, query, run, only) => {
        for (const [k, u] of Object.entries(kinds)) if (!only || only === k) out.push({ name: `file: ${name} (${k})`, query: `${query}${u.q}`.replace(/^&/, ''), run: () => run(u) });
      };
      // ファイルを選ぶ画面の代わりに files を選ぶ (null は取り消し)。出した回数を返す
      const choose = (u, files) => {
        const w = u.win();
        const seen = { n: 0, multiple: false };
        w.HTMLInputElement.prototype.click = function () {
          seen.n++;
          seen.multiple = this.multiple;
          if (!files) return this.dispatchEvent(new Event('cancel'));
          const dt = new DataTransfer();
          for (const f of files) dt.items.add(f);
          this.files = dt.files;
          this.dispatchEvent(new Event('change'));
        };
        return seen;
      };
      const press = (u, last = 'Tab') => {
        const area = u.area();
        area.focus();
        C('c', area);
        C('x', area);
        return last === 'Tab' ? key('Tab', { code: 'Tab' }, area) : C('i', area);
      };
      const drop = (u, files, types) => {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        if (types) dt.setData('text/plain', types);
        const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
        u.area().dispatchEvent(over);
        const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
        u.area().dispatchEvent(e);
        return { over: over.defaultPrevented, drop: e.defaultPrevented };
      };
      const up = () => window.FX.uploaded || [];
      const done = (u, n) => until(() => u.echo() === t('attached', String(n)), 5000, () => `attached (${u.echo()})`);
      const settled = (u) => until(() => !$('.compose .dL [role=progressbar]') && !u.mode().includes(t('attachUploadingMark')), 5000, () => `uploaded (${u.mode()})`);

      for (const last of ['Tab', 'C-i'])
        add(`C-c C-x ${last} attaches the chosen files as they are`, '', async (u) => {
          await u.open();
          const before = u.area().value;
          const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
          const seen = choose(u, [mk('報告 書.txt', 'こんにちは\n'), mk('b.bin', bytes, 'application/octet-stream'), mk('empty.txt', '')]);
          const e = press(u, last);
          ok(e.defaultPrevented, 'the key is ours');
          eq(seen.n, 1, 'asked once');
          ok(seen.multiple, 'several files');
          await done(u, 3);
          await settled(u);
          eq(up().map((f) => f.name).join('|'), '報告 書.txt|b.bin|empty.txt', 'names');
          eq(up()[0].type, 'text/plain', 'type');
          eq(await up()[0].text(), 'こんにちは\n', 'text');
          eq([...new Uint8Array(await up()[1].arrayBuffer())].join(), [...bytes].join(), 'bytes');
          eq(up()[2].size, 0, 'empty file');
          await until(() => u.mode().includes(t('attachMark', '3')), 2000, () => `mode line (${u.mode()})`);
          eq(u.area().value.replace(/^--\[\[.*\n/gm, ''), before, 'only the tag lines are new');
          eq(u.area().value.match(/^--\[\[.*$/gm).map((l) => l.match(/name="(.*)"/)[1]).join('|'), '報告 書.txt|b.bin|empty.txt', 'a line for each');
          ok(!u.area().readOnly, 'can write');
          eq(u.win().document.activeElement, u.area(), 'focus');
        });
      add('a big file arrives whole, in pieces', '', async (u) => {
        await u.open();
        const big = new Uint8Array(3 * 2 ** 20 + 5).map((_, i) => (i * 7 + (i >> 12)) & 255);
        choose(u, [mk('big.bin', big, 'application/octet-stream')]);
        press(u);
        await done(u, 1);
        const got = new Uint8Array(await up()[0].arrayBuffer());
        eq(got.length, big.length, 'length');
        ok(got.every((b, i) => b === big[i]), 'bytes');
      }, 'window');
      add('the names are known as soon as it says attached', 'uploaddelay=1000', async (u) => {
        await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        const at = await until(() => u.echo() === t('attached', '1') && u.mode(), 5000, () => u.echo());
        ok(at.includes(`${t('attachMark', '1')} ${t('attachUploadingMark')}`), `mode line (${at})`);
        ok(u.area().value.includes('name="a.txt"'), 'the line');
      });
      add('the end of the upload is seen in the mode line', 'uploaddelay=800', async (u) => {
        await u.open();
        choose(u, [1, 2, 3, 4].map((i) => mk(`a rather long file name ${i}.txt`)));
        press(u);
        await done(u, 4);
        await until(() => u.mode().includes(`${t('attachMark', '4')} ${t('attachUploadingMark')}`), 2000, u.mode);
        await until(() => u.mode().includes(t('attachMark', '4')) && !u.mode().includes(t('attachUploadingMark')), 3000, u.mode);
      });
      add('cancelling the chooser changes nothing', '', async (u) => {
        await u.open();
        choose(u, null);
        press(u);
        await sleep(200);
        eq(up().length, 0, 'nothing');
        ok(!u.area().readOnly, 'can write');
        ok(!u.mode().includes('['), 'mode line');
      });
      add('attaching twice adds to the first', '', async (u) => {
        await u.open();
        for (const [i, name] of ['a.txt', 'b.txt'].entries()) {
          choose(u, [mk(name)]);
          press(u);
          await until(() => up().length === i + 1 && !u.area().readOnly, 5000, name);
        }
        await settled(u);
        await until(() => u.mode().includes(t('attachMark', '2')), 2000, u.mode);
        ok(/name="a\.txt".*\n.*name="b\.txt"/.test(u.area().value), 'the lines');
      });
      add('files dropped on the draft are attached, text is left to the browser', '', async (u) => {
        await u.open();
        const r = drop(u, [mk('a.txt'), mk('b.txt')]);
        ok(r.over && r.drop, 'the browser does not open the files');
        await done(u, 2);
        eq(up().length, 2, 'attached');
        const plain = drop(u, [], 'hello');
        ok(!plain.over && !plain.drop, 'text');
      });
      add('more than 25 MB is refused', '', async (u) => {
        await u.open();
        choose(u, [sized('a.bin', 13 * 2 ** 20), sized('b.bin', 13 * 2 ** 20)]);
        press(u);
        await until(() => u.echo() === t('attachTooBig'), 4000, () => u.echo());
        eq(up().length, 0, 'nothing');
        ok(!u.area().readOnly, 'can write');
      });
      for (const size of ['(20,480 KB)', '（20,480 KB） ', '(20M)', '(20.0 MB)', '(20,0 MB)', '(20.480 KB)', '(20\u202f480 Ko)', '(20\u00a0480 КБ)', '(20’480 KB)', '(20480.5 KB)'])
        add(`the files already there count: ${size}`, '', async (u) => {
          await u.open();
          const el = window.FX.el;
          $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'old.bin' }), el('div', { class: 'vJ', text: size })));
          choose(u, [sized('b.bin', 6 * 2 ** 20)]);
          press(u);
          await until(() => u.echo() === t('attachTooBig'), 6000, () => u.echo());
          choose(u, [sized('c.bin', 2 ** 20)]);
          press(u);
          await done(u, 1);
        }, 'pane');
      for (const size of ['(2000.5 KB)', '(2,000.5 KB)', '(2000,5 KB)', '(1.5 KB)', '(500 B)', ''])
        add(`a size with a fraction is not taken for a bigger one: ${size}`, '', async (u) => {
          await u.open();
          const el = window.FX.el;
          $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'old.bin' }), el('div', { class: 'vJ', text: size })));
          choose(u, [sized('b.bin', 6 * 2 ** 20)]);
          press(u);
          await done(u, 1);
        }, 'pane');
      add('exactly 25 MB is accepted, one byte more is not', '', async (u) => {
        await u.open();
        choose(u, [sized('b.bin', 25 * 2 ** 20 + 1)]);
        press(u);
        await until(() => u.echo() === t('attachTooBig'), 4000, () => u.echo());
        choose(u, [sized('a.bin', 25 * 2 ** 20)]);
        press(u);
        await until(() => u.echo() === t('attached', '1'), 15000, () => u.echo());
        eq(up()[0].size, 25 * 2 ** 20, 'size');
      });
      add('a dropped folder is refused, and nothing of the drop is attached', '', async (u) => {
        await u.open();
        const proto = u.win().DataTransferItem.prototype;
        const top = DataTransferItem.prototype;
        for (const x of [proto, top]) x.webkitGetAsEntry = () => ({ isDirectory: true });
        ok(drop(u, [mk('folder'), mk('a.txt')]).drop, 'the drop is ours');
        await until(() => u.echo() === t('attachUnreadable'), 2000, () => u.echo());
        await sleep(200);
        eq(up().length, 0, 'nothing');
        ok(!u.area().readOnly, 'can write');
      });
      add('nothing is sent while a file is uploading, and it is sent after', 'uploaddelay=1500', async (u) => {
        await u.open();
        choose(u, [mk('slow.txt')]);
        press(u);
        await done(u, 1);
        await until(() => u.mode().includes(`${t('attachMark', '1')} ${t('attachUploadingMark')}`), 2000, () => u.mode());
        cc('c', u.area());
        await until(() => u.echo() === t('attachUploading'), 4000, () => u.echo());
        eq(window.FX.sent, 0, 'not sent');
        eq(window.FX.fronted.join(), '', 'no other window came to the front');
        await settled(u);
        cc('c', u.area());
        await until(() => u.prompt().includes('slow.txt (1K)'), 2000, 'question');
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
      });
      add('C-c C-z waits for the upload: it says so and keeps the draft', 'uploaddelay=1500', async (u) => {
        await u.open();
        choose(u, [mk('slow.txt')]);
        press(u);
        await done(u, 1);
        cc('z', u.area());
        await until(() => u.echo() === t('attachUploading'), 5000, () => u.echo());
        eq(window.FX.closed, 0, 'not closed');
        eq(window.FX.fronted.join(), '', 'no other window came to the front');
        await settled(u);
        cc('z', u.area());
        await until(() => window.FX.closed === 1, 6000, 'closed');
      });
      add('a file that Gmail blocks is marked, and the mail is not sent', '', async (u) => {
        await u.open();
        choose(u, [mk('bad.exe')]);
        press(u);
        await done(u, 1);
        await until(() => u.mode().includes(`${t('attachMark', '1')} ${t('attachBlockedMark')}`), 2000, () => u.mode());
        cc('c', u.area());
        await until(() => u.echo() === t('attachBlocked'), 4000, () => u.echo());
        eq(window.FX.sent, 0, 'not sent');
        eq(window.FX.fronted.join(), '', 'no other window came to the front');
      });
      add('a blocked file does not stop saving', '', async (u) => {
        await u.open();
        choose(u, [mk('bad.exe')]);
        press(u);
        await done(u, 1);
        cc('z', u.area());
        await until(() => window.FX.closed === 1, 6000, () => u.echo());
      });
      // 窓がまだ知らないときも、タブが断る
      for (const [name, file, k, told] of [['upload', 'slow.txt', 'c', 'attachUploading'], ['upload', 'slow.txt', 'z', 'attachUploading'], ['blocked file', 'bad.exe', 'c', 'attachBlocked']])
        add(`the tab itself refuses C-c C-${k} when the window has not heard of the ${name}`, 'uploaddelay=3000', async (u) => {
          await u.open();
          window.FX.wire = (who, m) => m.type === 'files';
          choose(u, [mk(file)]);
          press(u);
          await done(u, 1);
          cc(k, u.area());
          if (k === 'c') await u.answer('y');
          await until(() => u.echo() === t(told), 5000, () => u.echo());
          eq(window.FX.sent + window.FX.closed, 0, 'not sent, not closed');
          ok(!u.area().readOnly, 'can write');
        }, 'window');
      add('a draft that is opened while Gmail uploads knows it', '', async (u) => {
        const el = window.FX.el;
        window.FX.composeHtml = (ed) => setTimeout(() => ed.closest('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'early.txt' }), el('div', { role: 'progressbar' }))));
        await u.open();
        await until(() => u.mode().includes(t('attachUploadingMark')), 2000, u.mode);
        cc('c', u.area());
        await until(() => u.echo() === t('attachUploading'), 2000, () => u.echo());
        eq(window.FX.fronted.join(), '', 'no other window came to the front');
      });
      add('the end of the upload is told at once, even when the timers of a hidden tab are slow', 'uploaddelay=600', async (u) => {
        await u.open();
        choose(u, [mk('slow.txt')]);
        press(u);
        await done(u, 1);
        await sleep(300);
        const timer = window.setTimeout;
        window.setTimeout = (fn, ms, ...a) => timer(fn, ms === 120 ? 60000 : ms, ...a);
        await until(() => u.mode().includes(t('attachMark', '1')) && !u.mode().includes(t('attachUploadingMark')), 2500, u.mode);
        window.setTimeout = timer; // 送るときは、タブが手前に出て元の速さに戻る
        cc('c', u.area());
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
      }, 'window');
      add('when a later file cannot be read, the tab drops the ones it already got', '', async (u) => {
        await u.open();
        const seen = [];
        window.FX.wire = (who, m) => void (who === 'win' && ['file', 'op', 'cancel'].includes(m.type) && seen.push(`${m.type}:${m.id}`));
        const proto = u.win().FileReader.prototype;
        const read = proto.readAsDataURL;
        let n = 0;
        proto.readAsDataURL = function (blob) {
          if (++n === 2) setTimeout(() => this.onerror());
          else read.call(this, blob);
        };
        choose(u, [mk('a.txt'), mk('gone.txt')]);
        press(u);
        await until(() => u.echo() === t('attachUnreadable'), 3000, () => u.echo());
        const id = seen[0].split(':')[1];
        eq(seen.join(), `file:${id},cancel:${id}`, 'messages');
        choose(u, [mk('b.txt')]);
        press(u);
        await done(u, 1);
        eq(up().map((f) => f.name).join(), 'b.txt', 'only the new one');
      }, 'window');
      // 拡張機能のファイルだけが新しくなり、Gmail のタブでは古い content.js が動いているとき
      for (const kind of ['future', 'toString'])
        add(`an operation that the Gmail tab does not know (${kind}) asks to reload the tab, without an error`, '', async (u) => {
          const area = await u.open();
          const errors = [];
          const old = console.error;
          console.error = (...a) => errors.push(a.join(' '));
          window.FX.wire = (who, m) => {
            if (who === 'win' && m.type === 'op') m.kind = kind;
          };
          choose(u, [mk('a.txt')]);
          press(u);
          await until(() => !area.readOnly && u.echo() !== t('attaching') && u.echo(), 4000, 'answered');
          console.error = old;
          ok(t('tabOutdated') && t('tabOutdated') !== 'tabOutdated', 'the message exists');
          eq(u.echo(), t('tabOutdated'), 'told');
          eq(errors.join(), '', 'no error');
          eq(up().length + window.FX.sent + window.FX.closed + window.FX.discarded, 0, 'nothing done');
          window.FX.wire = null;
          press(u);
          await done(u, 1);
        }, 'window');
      add('C-g while the files are being read: nothing is attached, and the next one works', '', async (u) => {
        const area = await u.open();
        const proto = u.win().FileReader.prototype;
        const read = proto.readAsDataURL;
        proto.readAsDataURL = function (blob) {
          setTimeout(() => read.call(this, blob), 500);
        };
        choose(u, [mk('a.txt')]);
        press(u);
        await until(() => area.readOnly, 2000, 'busy');
        C('g', area);
        await until(() => !area.readOnly, 2000, 'released');
        eq(u.echo(), t('quit'), 'told');
        await sleep(800);
        eq(up().length, 0, 'nothing');
        proto.readAsDataURL = read;
        choose(u, [mk('b.txt')]);
        press(u);
        await done(u, 1);
        eq(up().map((f) => f.name).join(), 'b.txt', 'only the new one');
      }, 'window');
      add('without the file field of Gmail it says so', 'nofile=1', async (u) => {
        await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        await until(() => u.echo() === t('noButton'), 4000, () => u.echo());
        ok(!u.area().readOnly, 'can write');
      });
      add('a compose window that is gone is told', '', async (u) => {
        await u.open();
        $('.compose').remove();
        choose(u, [mk('a.txt')]);
        press(u);
        await until(() => u.echo() === t('composeGone'), 4000, () => u.echo());
      });
      add('when Gmail does not take the files it says so', 'deaffile=1', async (u) => {
        await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        await until(() => u.echo() === t('attachFailed'), 18000, () => u.echo());
        ok(!u.area().readOnly, 'can write');
      });
      add('no typing while the files are being attached', 'deaffile=1', async (u) => {
        const area = await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        await until(() => u.echo() === t('attaching'), 2000, () => u.echo());
        ok(area.readOnly, 'read-only');
        eq(up().length, 0, 'waiting');
        const r = drop(u, [mk('b.txt')]);
        ok(r.drop, 'a drop is still ours');
        eq(u.echo(), t('draftBusy'), 'busy');
      });
      add('an attachment kept with C-x C-s and the window closed goes to Drafts after the upload', 'uploaddelay=1500', async (u) => {
        await u.open();
        choose(u, [mk('slow.txt')]);
        press(u);
        await done(u, 1);
        W().close();
        await sleep(700);
        eq(window.FX.closed, 0, 'waits');
        await until(() => window.FX.closed === 1, 6000, () => `saved (${echo()})`);
        eq(window.FX.discarded, 0, 'not discarded');
      }, 'window');
      add('C-g stops waiting, and the next attach works', 'deaffile=1', async (u) => {
        const area = await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        await until(() => area.readOnly, 2000, 'busy');
        await sleep(300);
        C('g', area);
        await until(() => !area.readOnly, 2000, 'released');
        eq(u.echo(), t('quit'), 'told');
      }, 'window');
      add('a file that cannot be read is told, nothing is attached', '', async (u) => {
        await u.open();
        const bad = mk('gone.txt');
        const w = u.win();
        w.FileReader.prototype.readAsDataURL = function () {
          setTimeout(() => this.onerror());
        };
        choose(u, [bad]);
        press(u);
        await until(() => u.echo() === t('attachUnreadable'), 3000, () => u.echo());
        eq(up().length, 0, 'nothing');
        ok(!u.area().readOnly, 'can write');
      }, 'window');
      add('without Gmail the window says it is lost', '', async (u) => {
        await u.open();
        window.FX.tabPort.disconnect();
        await until(() => u.echo() === t('draftLost'), 2000, 'lost');
        const seen = choose(u, [mk('a.txt')]);
        press(u);
        eq(seen.n, 0, 'no chooser');
        ok(drop(u, [mk('a.txt')]).drop, 'the drop does not replace the page');
        eq(u.echo(), t('draftLost'), 'told');
      }, 'window');
      add('the text written before attaching is still sent', '', async (u) => {
        const area = await u.open();
        setText(area, `${area.value}\nsee the file`);
        choose(u, [mk('a.txt')]);
        press(u);
        await done(u, 1);
        await settled(u);
        let body = '';
        $('.compose .aoO').addEventListener('click', () => (body = $('.compose .Am').innerText), true);
        cc('c', area);
        await until(() => u.prompt().includes('a.txt'), 2000, 'question');
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
        ok(body.includes('see the file'), 'body');
      });
      // ---- 本文のタグ行 (Wanderlust と同じく、付けると本文に出て、行を消すと外れる) ----
      const tag = (name, type = 'text/plain') => `--[[${type}; name="${name}"][base64]]`;
      const chips = () => $$('.compose .dL .vI').map((e) => e.textContent).join();
      const bodyOf = (area) => area.value.slice(b0(area));
      const attachAs = async (u, ...list) => {
        choose(u, list);
        press(u);
        await done(u, list.length);
        await settled(u);
      };
      // タグの行を消す (改行は残る)。Emacs のキーのある専用ウィンドウでは C-k、画面内の下書きでは選んで消す
      const cut = (u, line) => {
        const area = u.area();
        const s = area.value.indexOf(line);
        ok(s >= 0, `a line to cut: ${line}`);
        area.focus();
        if (u.win() === window) {
          area.setSelectionRange(s, s + line.length);
          document.execCommand('delete');
        } else {
          area.setSelectionRange(s, s);
          C('k', area);
        }
        ok(!area.value.includes(line), 'cut');
      };
      const save = async (u) => {
        const end = u.area().value.length; // 選んでいると、C-x は切り取りになる
        u.area().setSelectionRange(end, end);
        C('x', u.area());
        C('s', u.area());
        await until(() => u.echo() === t('draftSaved'), 6000, () => `saved (${u.echo()})`);
      };
      const typed = (area, inputType, data = null) => {
        const e = new (area.ownerDocument.defaultView.InputEvent)('beforeinput', { inputType, data, bubbles: true, cancelable: true });
        area.dispatchEvent(e);
        return e.defaultPrevented;
      };

      add('the tag is put where the cursor is, on a line of its own', '', async (u) => {
        const area = await u.open();
        setText(area, `${area.value.slice(0, b0(area))}one\ntwo\n`);
        const p = area.value.indexOf('ne\ntwo');
        area.setSelectionRange(p, p);
        await attachAs(u, mk('a.txt'), mk('図 1.PNG'));
        eq(bodyOf(area), `one\n${tag('a.txt')}\n${tag('図 1.PNG', 'image/png')}\ntwo\n`, 'after the line');
        eq(area.value.slice(area.selectionStart), 'two\n', 'the cursor is after the tags');
        const s = b0(area);
        area.setSelectionRange(s, s);
        await attachAs(u, mk('b.pdf'));
        ok(bodyOf(area).startsWith(`${tag('b.pdf', 'application/pdf')}\none\n`), 'at the start of a line');
        area.setSelectionRange(2, 2);
        await attachAs(u, mk('c.xyz'));
        ok(area.value.endsWith(`two\n${tag('c.xyz', 'application/octet-stream')}\n`), 'from the headers: at the end');
        ok(u.mode().includes(t('attachMark', '4')) && !u.mode().includes('a.txt'), `mode line (${u.mode()})`);
      });
      add('a tag line that is cut takes the file off when the mail is sent, and no tag is sent', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'), mk('b.pdf'), mk('c.txt'));
        setText(area, `${area.value}hello\n`);
        cut(u, tag('b.pdf', 'application/pdf'));
        eq(chips(), 'a.txt,b.pdf,c.txt', 'not yet');
        await until(() => u.mode().includes(t('attachMark', '2')), 2000, u.mode);
        let body = '';
        $('.compose .aoO').addEventListener('click', () => (body = `${chips()}|${$('.compose .Am').innerText}`), true);
        cc('c', area);
        await until(() => u.prompt(), 2000, 'question');
        ok(u.prompt().includes(t('attachNote', '2', 'a.txt (1K), c.txt (1K)')), `kept (${u.prompt()})`);
        ok(u.prompt().includes(t('attachDrop', 'b.pdf')), `taken off (${u.prompt()})`);
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
        ok(body.startsWith('a.txt,c.txt|') && body.includes('hello') && !body.includes('--[['), body);
      });
      add('undo before saving keeps the file', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        cut(u, tag('a.txt'));
        u.win().document.execCommand('undo');
        ok(area.value.includes(tag('a.txt')), 'the line is back');
        await save(u);
        eq(chips(), 'a.txt', 'kept');
        ok(!composeBody().innerText.includes('--[['), 'no tag in Gmail');
      });
      add('saving takes the file off, and a tag that comes back later stops the sending', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'), mk('b.txt'));
        cut(u, tag('a.txt'));
        await save(u);
        eq(chips(), 'b.txt', 'off');
        eq(u.win().document.activeElement, area, 'focus');
        u.win().document.execCommand('undo');
        ok(area.value.includes(tag('a.txt')), 'the line is back');
        area.setSelectionRange(3, 3);
        cc('c', area);
        await until(() => u.echo() === t('attachStray', 'a.txt'), 3000, () => u.echo());
        eq(window.FX.sent, 0, 'not sent');
        area.setSelectionRange(area.value.length, area.value.length);
        // 同じ名前のファイルを付け直せば、その行のものになる
        await attachAs(u, mk('a.txt', 'new'));
        eq(area.value.split(tag('a.txt')).length, 2, 'one line');
        cc('c', area);
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
      });
      add('a tag that is there twice, or in the headers, stops the sending', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        const good = area.value;
        for (const bad of [`${good}${tag('a.txt')}\n`, `${tag('a.txt')}\n${good.replace(`${tag('a.txt')}\n`, '')}`]) {
          setText(area, bad);
          cc('c', area);
          await until(() => u.echo() === t('tagMisplaced', 'a.txt'), 3000, () => u.echo());
          setText(area, good);
          u.win().document.querySelector('.exm-echo').textContent = '';
        }
        eq(chips(), 'a.txt', 'still there');
      });
      add('a tag line is changed only as a whole', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        setText(area, `${area.value}next\n`);
        const s = area.value.indexOf(tag('a.txt'));
        const e = s + tag('a.txt').length;
        const put = (a, b = a) => area.setSelectionRange(a, b);
        for (const [a, b, type, data] of [[s, s, 'insertText', 'x'], [s + 5, s + 5, 'insertText', 'x'], [e, e, 'insertText', 'x'], [s + 3, s + 8, 'deleteContentBackward'], [e, e, 'deleteContentBackward'], [s, s, 'deleteContentForward'], [e, e, 'deleteContentForward'], [e + 1, e + 1, 'deleteContentBackward'], [s + 4, e + 3, 'insertText', 'x']]) {
          put(a, b);
          ok(typed(area, type, data), `refused: ${type} ${a - s}-${b - s}`);
          eq(u.echo(), t('tagLine'), 'told');
        }
        for (const [a, b, type, data] of [[s, e, 'deleteContentBackward'], [s, e + 1, 'insertText', 'x'], [s, s, 'insertLineBreak'], [e, e, 'insertLineBreak'], [e + 1, e + 1, 'insertText', 'x']]) {
          put(a, b);
          ok(!typed(area, type, data), `allowed: ${type} ${a - s}-${b - s}`);
        }
      });
      for (const [how, gap] of [['at once', ''], ['after a gap', '&uploadgap=300']])
        add(`a line cut while uploading stays cut when Gmail remakes the file ${how}`, `uploaddelay=1500${gap}`, async (u) => {
          const area = await u.open();
          choose(u, [mk('slow.txt'), mk('b.txt')]);
          press(u);
          await done(u, 2);
          cut(u, tag('slow.txt'));
          await settled(u);
          await until(() => chips() === 'slow.txt,b.txt', 3000, chips);
          await sleep(500);
          ok(!area.value.includes('slow.txt'), 'the line does not come back');
          await save(u);
          eq(chips(), 'b.txt', 'off');
        });
      add('a file whose upload ends just as it is taken off is taken off too', 'uploaddelay=60000&racex=1', async (u) => {
        await u.open();
        choose(u, [mk('slow.txt')]);
        press(u);
        await done(u, 1);
        cut(u, tag('slow.txt'));
        cc('c', u.area());
        await u.answer('y');
        await until(() => window.FX.sent === 1, 9000, () => `sent (${u.echo()})`);
        eq(window.FX.detached.join(), 'slow.txt', 'off');
      });
      add('a file attached again after its upload failed is kept', 'failupload=1&uploaddelay=300', async (u) => {
        const area = await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        await done(u, 1);
        await until(() => !chips(), 3000, 'failed');
        cut(u, tag('a.txt'));
        await attachAs(u, mk('a.txt'));
        ok(area.value.includes(tag('a.txt')), 'the line');
        await save(u);
        eq(chips(), 'a.txt', 'kept');
      });
      // 変換中の入力 (insertCompositionText) は止められないので、入った後で戻す
      add('the IME cannot break a tag line', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        const good = area.value;
        const s = good.indexOf(tag('a.txt'));
        const Ev = u.win().InputEvent;
        const compose = (p, text) => {
          area.setSelectionRange(p, p);
          const init = { inputType: 'insertCompositionText', data: text, bubbles: true, isComposing: true };
          area.dispatchEvent(new Ev('beforeinput', { ...init, cancelable: false }));
          area.setRangeText(text, p, p, 'end');
          area.dispatchEvent(new Ev('input', init));
        };
        for (const p of [s, s + 5, s + tag('a.txt').length]) {
          compose(p, 'あ');
          eq(area.value, good, `restored (${p - s})`);
          eq(u.echo(), t('tagLine'), 'told');
        }
        compose(good.length, 'あ');
        eq(area.value, `${good}あ`, 'elsewhere it goes in');
      });
      add('an input that cannot be stopped or foreseen does not break a tag line either', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        const good = area.value;
        const s = good.indexOf(tag('a.txt'));
        const Ev = u.win().InputEvent;
        const change = (type, [a, b], [from, to, text]) => {
          area.setSelectionRange(a, b);
          area.dispatchEvent(new Ev('beforeinput', { inputType: type, bubbles: true, cancelable: false }));
          area.setRangeText(text, from, to, 'end');
          area.dispatchEvent(new Ev('input', { inputType: type, bubbles: true }));
          eq(area.value, good, `restored: ${type}`);
          eq(u.echo(), t('tagLine'), 'told');
        };
        change('deleteCompositionText', [s + 3, s + 6], [s + 3, s + 6, '']);
        // 前後の文字の入れ替え (macOS の Ctrl+T)。選んでいる範囲と、変わる範囲が違う
        change('insertTranspose', [s + 5, s + 5], [s + 4, s + 6, good[s + 5] + good[s + 4]]);
      });
      // Gmail の画面で、作成ウィンドウにファイルを付ける
      const attachInGmail = async (file) => {
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = $('.compose input[type=file]');
        input.files = dt.files;
        input.dispatchEvent(new Event('change'));
        await until(() => chips().split(',').includes(file.name), 3000, 'added in Gmail');
        await sleep(200);
      };
      const toGmail = async (u) => {
        cc('`', u.area());
        await until(() => !html.classList.contains('exm-on'), 6000, () => `Gmail screen (${u.area() ? u.echo() : echo()})`);
      };
      // 端末風の画面に戻って、下書きの欄を返す
      const back = async (u) => {
        const pane = u.win() === window;
        await sleep(200);
        key('`');
        await until(() => html.classList.contains('exm-on'), 3000, 'back');
        if (!pane) {
          keys('w');
          await winReady();
        }
        await sleep(300);
        return pane ? ta() : W().document.querySelector('textarea');
      };
      const late = (name) => {
        const { el } = window.FX;
        const x = el('div', { class: 'vq', role: 'button' });
        const c = el('div', { class: 'dL' }, el('div', { class: 'vI', text: name }), el('div', { class: 'vJ', text: '(1K)' }), x);
        x.addEventListener('click', () => c.remove());
        $('.compose').append(c);
      };
      add('when a file cannot be taken off, leaving is stopped once and told, then possible, and the text is kept', 'stuckx=1', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        setText(area, `${area.value}IMPORTANT\n`);
        cut(u, tag('a.txt'));
        cc('`', area);
        await until(() => u.echo() === t('detachFailed'), 9000, () => `told (${u.area() ? u.echo() : 'left'})`);
        ok(html.classList.contains('exm-on'), 'stays');
        await until(() => !area.readOnly, 2000, 'can write');
        cc('`', area);
        await until(() => !html.classList.contains('exm-on'), 9000, () => `leaves (${u.echo()})`);
        key('`');
        await until(() => html.classList.contains('exm-on'), 3000, 'back');
        if (u.win() === window) ok(ta().value.includes('IMPORTANT'), 'the text');
        else {
          keys('w');
          ok((await winReady()).value.includes('IMPORTANT'), 'the text');
        }
      });
      add('a file put back on the Gmail screen after it was taken off is kept', '', async (u) => {
        const kind = u;
        await u.open();
        await attachAs(u, mk('a.txt'));
        cut(u, tag('a.txt'));
        await save(u);
        eq(chips(), '', 'off');
        await toGmail(u);
        await attachInGmail(mk('a.txt'));
        const area = await back(kind);
        ok(area.value.includes(tag('a.txt')), `the line (${u.mode()})`);
        await save(u);
        eq(chips(), 'a.txt', 'kept');
      });
      add('a cut file that Gmail makes again after the save is taken off when leaving', '', async (u) => {
        await u.open();
        await attachAs(u, mk('a.txt'), mk('b.txt'));
        cut(u, tag('a.txt'));
        await save(u);
        eq(chips(), 'b.txt', 'off');
        late('a.txt');
        await sleep(400);
        ok(!u.area().value.includes(tag('a.txt')), 'no line');
        if (u.win() === window) {
          await toGmail(u);
          eq(chips(), 'b.txt', 'off again');
        } else {
          let at = '';
          $('.compose .Ha').addEventListener('click', () => (at = chips()), true);
          W().close();
          await until(() => window.FX.closed === 1, 8000, () => `saved (${echo()})`);
          eq(at, 'b.txt', 'off again');
        }
      });
      add('a tag line joined to other text: not sent, the file stays, and splitting the line mends it', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        setText(area, area.value.replace(`${tag('a.txt')}\n`, `${tag('a.txt')}Regards,\n`));
        cc('c', area);
        await until(() => u.echo() === t('tagMisplaced', 'a.txt') || u.prompt(), 3000, () => u.echo());
        eq(u.prompt(), '', 'not asked');
        await save(u);
        eq(chips(), 'a.txt', 'still attached');
        const p = area.value.indexOf('Regards,');
        area.focus();
        area.setSelectionRange(p, p);
        u.win().document.execCommand('insertText', false, '\n');
        let body = '';
        $('.compose .aoO').addEventListener('click', () => (body = `${chips()}|${composeBody().innerText}`), true);
        cc('c', area);
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
        ok(body.startsWith('a.txt|') && body.includes('Regards,') && !body.includes('--[['), body);
      });
      add('a mail that quotes a tag line can be sent', '', async (u) => {
        window.FX.composeHtml = (ed) => (ed.innerHTML = `<div>&gt; ${tag('old.txt')}</div>`);
        const area = await u.open();
        ok(area.value.includes(`> ${tag('old.txt')}`), 'the quote');
        setText(area, area.value.replace('To: \n', 'To: alice@example.com\n').replace('> --[[', '> see --[['));
        cc('c', area);
        await until(() => u.prompt(), 3000, () => u.echo());
        await u.answer('y');
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
      });
      // もともと本文にあったタグ (送ってよい) の後ろに、添付のタグがつながった行。old: もとの行
      for (const [how, old] of [['quoted', `> ${tag('old.txt')}`], ['bare', tag('old.txt')]])
        add(`a tag line joined to a ${how} tag of the mail itself is found, and can be split off`, '', async (u) => {
          window.FX.composeHtml = (ed) => (ed.innerHTML = `<div>${old.replace('>', '&gt;')}</div>`);
          const area = await u.open();
          await attachAs(u, mk('a.txt'));
          const line = tag('a.txt');
          setText(area, area.value.replace('To: \n', 'To: alice@example.com\n').replace(`${line}\n`, '').replace(old, old + line));
          cc('c', area);
          await until(() => u.echo() === t('tagMisplaced', 'a.txt') || u.prompt(), 3000, () => u.echo());
          eq(u.prompt(), '', 'not asked');
          const p = area.value.indexOf(line);
          area.focus();
          area.setSelectionRange(p, p);
          u.win().document.execCommand('insertText', false, '\n');
          ok(area.value.includes(`${old}\n${line}`), `split (${u.echo()})`);
          let body = '';
          $('.compose .aoO').addEventListener('click', () => (body = `${chips()}|${composeBody().innerText}`), true);
          cc('c', area);
          await u.answer('y');
          await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
          ok(body.startsWith('a.txt|') && body.includes(old) && !body.includes(line), body);
        });
      // 内容の分からない入力や、消す・入れる以外の入力も、input が来ないことがある
      for (const type of ['insertFromPaste', 'insertFromDrop', 'formatBold'])
        add(`an input that came to nothing (${type}) does not stop the next cut`, '', async (u) => {
          const area = await u.open();
          await attachAs(u, mk('a.txt'));
          area.setSelectionRange(area.value.length, area.value.length);
          ok(!typed(area, type), 'not refused');
          await sleep(50);
          cut(u, tag('a.txt'));
        });
      add('attaching while the cursor is in the headers leaves it there', '', async (u) => {
        const area = await u.open();
        setText(area, `${area.value}${'line\n'.repeat(80)}`);
        const p = area.value.indexOf('\n');
        area.setSelectionRange(p, p);
        area.scrollTop = 0;
        await attachAs(u, mk('a.txt'));
        ok(area.value.endsWith(`${tag('a.txt')}\n`), 'the line is at the end');
        eq(area.selectionStart, p, 'cursor');
        eq(area.selectionEnd, p, 'nothing selected');
        eq(area.scrollTop, 0, 'not scrolled');
      });
      add('undo does not take off a file whose line was added by itself', '', async (u) => {
        const area = await u.open();
        const doc = u.win().document;
        const type = (s) => doc.execCommand('insertText', false, s);
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
        type('one');
        late('late.txt');
        const line = tag('late.txt');
        await until(() => area.value.includes(line), 3000, 'the line');
        type('two');
        doc.execCommand('undo');
        doc.execCommand('undo');
        ok(!area.value.includes(line), 'the undo reaches the line');
        await sleep(300);
        ok(u.mode().includes(t('attachMark', '1')), `still counted (${u.mode()})`);
        doc.execCommand('undo');
        await sleep(300);
        ok(!area.value.includes('one'), 'and the text before it');
        type('new');
        await until(() => area.value.includes(line), 2000, 'the line is back after typing');
        // 自分で消したら、外す。消したのを取り消して戻した行は、また同じ
        cut(u, line);
        await sleep(200);
        ok(!u.mode().includes('['), `cut (${u.mode()})`);
        doc.execCommand('undo');
        ok(area.value.includes(line), 'undone');
        doc.execCommand('redo');
        ok(!area.value.includes(line), 'cut again');
        await save(u);
        eq(chips(), '', 'off');
      });
      add('a file whose line undo removed is kept when saved at once', '', async (u) => {
        const area = await u.open();
        const doc = u.win().document;
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
        doc.execCommand('insertText', false, 'one');
        late('late.txt');
        await until(() => area.value.includes(tag('late.txt')), 3000, 'the line');
        doc.execCommand('undo');
        ok(!area.value.includes(tag('late.txt')), 'undone');
        await save(u);
        eq(chips(), 'late.txt', 'kept');
      });
      add('a Delete that deleted nothing does not stop the next cut or break undo', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        const doc = u.win().document;
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
        doc.execCommand('insertText', false, 'typed');
        area.dispatchEvent(new (u.win().InputEvent)('beforeinput', { inputType: 'deleteContentForward', bubbles: true, cancelable: true })); // 消すものがないと、input は来ない
        await sleep(50);
        cut(u, tag('a.txt'));
        doc.execCommand('undo');
        ok(area.value.includes(tag('a.txt')) && area.value.endsWith('typed'), 'undone');
      });
      add('deleting a word or a line next to a tag does not break it', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        setText(area, `${area.value}\nnext\n`);
        const good = area.value;
        const s = good.indexOf(tag('a.txt'));
        const e = s + tag('a.txt').length;
        const Ev = u.win().InputEvent;
        // ブラウザがするように、[from, to) を消す。止めたか、後で戻したかを返す
        const del = (type, p, from, to) => {
          setText(area, good);
          area.setSelectionRange(p, p);
          const init = { inputType: type, bubbles: true };
          if (!area.dispatchEvent(new Ev('beforeinput', { ...init, cancelable: true }))) return 'stopped';
          area.setRangeText('', from, to, 'end');
          area.dispatchEvent(new Ev('input', init));
          return area.value === good ? 'restored' : 'deleted';
        };
        eq(del('deleteWordBackward', e, e - 2, e), 'stopped', 'a word back from the end');
        eq(del('deleteWordForward', s, s, s + 4), 'stopped', 'a word forward from the start');
        eq(del('deleteWordBackward', e + 1, e - 2, e + 1), 'restored', 'a word back from the empty line below');
        eq(del('deleteSoftLineBackward', e, e - 9, e), 'restored', 'a wrapped part of the line');
        eq(del('deleteSoftLineBackward', e, s, e), 'deleted', 'the whole line');
        eq(del('deleteHardLineForward', s, s, e), 'deleted', 'the whole line forward');
        eq(del('deleteWordBackward', e + 1, e, e + 1), 'deleted', 'the empty line below');
        eq(del('deleteWordBackward', e + 6, e + 2, e + 6), 'deleted', 'a word elsewhere');
      });
      add('a file that goes away while the question is open is named', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        cc('c', area);
        await until(() => u.prompt(), 2000, 'question');
        $('.compose .dL').remove();
        await u.answer('y');
        await until(() => u.echo() === t('attachStray', 'a.txt'), 5000, () => u.echo());
        eq(window.FX.sent, 0, 'not sent');
      });
      add('without the file field of Gmail, no file is taken off to make room', '', async (u) => {
        await u.open();
        await attachAs(u, sized('a.bin', 20 * 2 ** 20));
        cut(u, tag('a.bin', 'application/octet-stream'));
        $('.compose input[type=file]').remove();
        choose(u, [sized('b.bin', 10 * 2 ** 20)]);
        press(u);
        await until(() => u.echo() === t('noButton'), 9000, () => u.echo());
        eq(chips(), 'a.bin', 'still there');
      });
      add('C-c C-d takes a whole tag line, but not a part of one', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        setText(area, `${area.value}next\n`);
        const good = area.value;
        const s = good.indexOf(tag('a.txt'));
        const e = s + tag('a.txt').length;
        // マークで選ぶ (マウスなどで選んでいると、C-c はコピーになる)
        const elide = (a, b) => {
          C('g', area);
          area.setSelectionRange(a, a);
          C(' ', area, { code: 'Space' });
          area.setSelectionRange(a, b);
          cc('d', area);
        };
        for (const [a, b] of [[s + 3, e + 5], [s, e - 1], [s + 1, s + 4]]) {
          elide(a, b);
          eq(area.value, good, `refused ${a - s}-${b - s}`);
          eq(u.echo(), t('tagLine'), 'told');
        }
        elide(s, e + 1);
        ok(area.value.includes('[...]\nnext') && !area.value.includes('--[['), area.value);
        await save(u);
        eq(chips(), '', 'off');
      }, 'window');
      add('a line for a file that Gmail adds does not mark the draft as changed', '', async (u) => {
        const area = await u.open();
        await save(u);
        ok(!u.mode().includes('**'), 'saved');
        const el = window.FX.el;
        $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'late.txt' })));
        await until(() => area.value.includes(tag('late.txt')), 3000, 'the line');
        await sleep(200);
        ok(!u.mode().includes('**'), `not changed (${u.mode()})`);
        // 行を消すと、変更になる
        cut(u, tag('late.txt'));
        await until(() => u.mode().includes('**'), 2000, u.mode);
      });
      add('a tag line can be cut right after a key in it was refused', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        const p = area.value.indexOf(tag('a.txt')) + 5;
        area.setSelectionRange(p, p);
        ok(typed(area, 'insertText', 'x'), 'refused');
        cut(u, tag('a.txt'));
      });
      add('TAB does not break a tag line', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        const good = area.value;
        const p = good.indexOf(tag('a.txt')) + 5;
        area.setSelectionRange(p, p);
        key('Tab', { code: 'Tab' }, area);
        await until(() => u.echo() === t('tagLine'), 2000, () => u.echo());
        eq(area.value, good, 'untouched');
      });
      add('a compose window that is gone is told, not a tag without a file', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        $('.compose').remove();
        await sleep(300);
        ok(area.value.includes(tag('a.txt')), 'the line stays');
        cc('c', area);
        await u.answer('y');
        await until(() => u.echo() === t('composeGone'), 4000, () => u.echo());
      });
      add('without Gmail, sending says it is lost, not that a tag has no file', 'uploaddelay=60000', async (u) => {
        const area = await u.open();
        choose(u, [mk('a.txt')]);
        press(u);
        await done(u, 1);
        window.FX.tabPort.disconnect();
        await until(() => u.echo() === t('draftLost'), 2000, 'lost');
        cc('c', area);
        await u.answer('y');
        await until(() => u.echo() === t('draftLost') || u.echo() === t('draftNotSent'), 2000, () => u.echo());
      }, 'window');
      add('the Emacs keys do not break a tag line', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt'));
        setText(area, `${area.value}next\n`);
        const good = area.value;
        const s = good.indexOf(tag('a.txt'));
        const e = s + tag('a.txt').length;
        const go = (p, ...ks) => {
          area.setSelectionRange(p, p);
          for (const k of ks) k();
          eq(area.value, good, `untouched (${u.echo()})`);
          eq(u.echo(), t('tagLine'), 'told');
        };
        go(s + 6, () => C('k', area));
        go(s + 6, () => C('d', area));
        go(e, () => C('d', area));
        go(e + 1, () => C('h', area));
        go(s, () => M('d', area));
        go(s + 6, () => M('u', area));
        go(s + 6, () => C('t', area));
        go(s + 6, () => C('o', area));
        go(s + 6, () => key('Tab', { code: 'Tab' }, area));
        // リージョンが途中から
        go(s + 6, () => C(' ', area, { code: 'Space' }), () => area.setSelectionRange(s + 6, e + 2), () => C('w', area));
      }, 'window');
      add('files with the same name have their own lines', '', async (u) => {
        const area = await u.open();
        await attachAs(u, mk('a.txt', 'first'), mk('a.txt', 'second'));
        ok(area.value.includes(`${tag('a.txt')}\n${tag('a.txt<2>')}\n`), 'two lines');
        const second = $$('.compose .dL')[1];
        cut(u, tag('a.txt'));
        await save(u);
        eq(chips(), 'a.txt', 'one left');
        ok(second.isConnected, 'the first is gone');
        // 外す前に、同じ名前の新しいファイルを付ける
        cut(u, tag('a.txt<2>'));
        await attachAs(u, mk('a.txt', 'third'));
        ok(area.value.includes(tag('a.txt')), 'a new line');
        await save(u);
        eq(chips(), 'a.txt', 'one left again');
        ok(!second.isConnected, 'the old one is gone');
      });
      for (const [name, file, query] of [['is uploading', 'slow.txt', 'uploaddelay=60000'], ['Gmail blocks', 'bad.exe', '']])
        add(`a file that ${name} is taken off by its line, and the mail is sent`, query, async (u) => {
          await u.open();
          choose(u, [mk(file)]);
          press(u);
          await done(u, 1);
          cut(u, tag(file, file.endsWith('.exe') ? 'application/octet-stream' : 'text/plain'));
          cc('c', u.area());
          await until(() => u.prompt().includes(t('attachDrop', file)), 3000, () => `question (${u.echo()})`);
          await u.answer('y');
          await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
          eq(window.FX.detached.join(), file, 'off');
        });
      add('when Gmail does not take the file off, nothing is sent', 'stuckx=1', async (u) => {
        await u.open();
        await attachAs(u, mk('a.txt'));
        cut(u, tag('a.txt'));
        cc('c', u.area());
        await u.answer('y');
        await until(() => u.echo() === t('detachFailed'), 9000, () => u.echo());
        eq(window.FX.sent, 0, 'not sent');
        ok(!u.area().readOnly, 'can write');
      });
      add('a file whose line is cut does not count for the 25 MB', '', async (u) => {
        await u.open();
        await attachAs(u, sized('a.bin', 20 * 2 ** 20));
        cut(u, tag('a.bin', 'application/octet-stream'));
        choose(u, [sized('b.bin', 10 * 2 ** 20)]);
        press(u);
        await until(() => u.echo() === t('attached', '1'), 15000, () => u.echo());
        eq(chips(), 'b.bin', 'the old one made room');
      });
      add('files that Gmail adds later get a line at the end, and the cursor stays', '', async (u) => {
        const area = await u.open();
        setText(area, `${area.value}text\n`);
        area.focus();
        area.setSelectionRange(3, 3);
        const el = window.FX.el;
        $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'late.pdf' })));
        await until(() => area.value.endsWith(`text\n${tag('late.pdf', 'application/pdf')}\n`), 3000, () => area.value);
        eq(area.selectionStart, 3, 'cursor');
      });
      add('files are not put into the text while a question is open', '', async (u) => {
        const area = await u.open();
        cc('c', area);
        await until(() => u.prompt(), 2000, 'question');
        const el = window.FX.el;
        $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'late.pdf' })));
        await sleep(400);
        ok(u.prompt() && !area.value.includes('late.pdf'), 'waits');
        await u.answer('n');
        await until(() => area.value.includes('late.pdf'), 3000, 'then it is there');
      });
      add('a line of the mail itself that looks like a tag is sent as it is', '', async (u) => {
        window.FX.composeHtml = (ed) => ed.append(window.FX.el('div', { text: tag('old.txt') }));
        const area = await u.open();
        ok(area.value.includes(tag('old.txt')), 'in the text');
        await attachAs(u, mk('old.txt'));
        ok(area.value.includes(tag('old.txt<2>')), 'another tag');
        cc('c', area);
        await u.answer('y');
        const body = composeBody();
        await until(() => window.FX.sent === 1, 6000, () => `sent (${u.echo()})`);
        ok(body.innerText.includes(tag('old.txt')) && !body.innerText.includes('<2>'), body.innerText);
      });
      add('a window closed after a line was cut takes the file off as it saves', '', async (u) => {
        await u.open();
        await attachAs(u, mk('a.txt'), mk('b.txt'));
        cut(u, tag('a.txt'));
        await sleep(100);
        W().close();
        await until(() => window.FX.closed === 1, 6000, () => `saved (${echo()})`);
        eq(window.FX.detached.join(), 'a.txt', 'off');
      }, 'window');
      add('without the new files message the tab does not take a file off', '', async (u) => {
        await u.open();
        window.FX.wire = (who, m) => m.type === 'files';
        choose(u, [mk('a.txt')]);
        press(u);
        await done(u, 1);
        cc('c', u.area());
        await u.answer('y');
        await settled(u).catch(() => {});
        await until(() => window.FX.sent === 1 || u.echo() === t('attachUploading'), 6000, () => u.echo());
        eq((window.FX.detached || []).length, 0, 'kept');
      }, 'window');
      out.push({
        name: 'file: the key list finds it by the word for attaching',
        async run() {
          eq(chipsOfHelp().join(' / '), 'C-c C-x Tab|C-c C-x C-i', 'keys');
          ok(t('help_attach').includes(window.FX.lang === 'ja' ? '添付' : 'Attach'), 'word');
        },
      });
      const chipsOfHelp = () => {
        keys('?');
        return [chipsOf(document, 'help_attach')];
      };
      return out;
    })(),
    // ---- 添付 ----
    {
      name: 'attach: the files of a received mail are listed after its body, with the count in the headers',
      query: 'att=1',
      async run() {
        keys('SPC');
        await until(() => $('.exm-part'), 3000, 'parts');
        eq($$('.exm-part').map((e) => e.textContent).join('|'), '[1 report.pdf <application/pdf> 120 KB]|[2 memo 10:30.txt <text/plain> 2 KB]|[3 <b>odd</b>.bin]', 'parts');
        ok(!$('.exm-part b'), 'names are text');
        const hdr = $$('.exm-message-buf .exm-hdr').map((e) => e.textContent);
        ok(hdr.includes('X-Gmail-Attachments: 3'), `header (${hdr})`);
        const last = $$('.exm-message-buf .exm-text, .exm-message-buf .exm-html, .exm-message-buf .exm-quote').at(-1);
        ok(last.compareDocumentPosition($('.exm-part')) & Node.DOCUMENT_POSITION_FOLLOWING, 'after the body');
      },
    },
    {
      name: 'attach: files that Gmail shows late are added',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'shown');
        ok(!$('.exm-part') && !$('.exm-message-buf').textContent.includes('X-Gmail-Attachments'), 'none');
        const el = window.FX.el;
        const items = $$('.thread [role=listitem]');
        items.at(-1).append(el('div', { class: 'aQH' }, el('span', { class: 'aZo' }, el('span', { class: 'aV3', text: 'late.png' }))));
        await until(() => $('.exm-part')?.textContent === '[1 late.png]', 3000, 'added');
      },
    },
    {
      name: 'attach: the type that Gmail sets late is added',
      query: 'att=1',
      async run() {
        const el = window.FX.el;
        const make = window.FX.el('span', { class: 'aZo' }, el('span', { class: 'aV3', text: 'late.pdf' }));
        keys('SPC');
        await until(() => $('.exm-part'), 3000, 'parts');
        $('.thread .aQH').append(make);
        await until(() => $$('.exm-part').at(-1).textContent === '[4 late.pdf]', 3000, 'name only');
        make.setAttribute('download_url', 'application/pdf:late.pdf:https://mail.example.com/c');
        await until(() => $$('.exm-part').at(-1).textContent === '[4 late.pdf <application/pdf>]', 3000, 'type');
      },
    },
    ...['f', 'a'].map((k) => ({
      name: `attach: ${k} waits for a compose window that Gmail moves slowly, and writes into it`,
      query: 'dw=1&att=2&popdelay=5500',
      async run() {
        keys('SPC');
        await sleep(300);
        keys(k);
        const area = await until(() => wta() && !wta().readOnly && wta(), 12000, () => `draft window (${echo()})`);
        setText(area, `${area.value.replace(/^To:.*/, 'To: a@example.com')}\nadded`);
        C('x', area);
        C('s', area);
        await until(() => wecho() === t('draftSaved'), 5000, () => `saved (${wecho()})`);
        ok($('[role=dialog].compose .Am').innerText.includes('added'), 'written into the compose window');
      },
    })),
    {
      name: 'attach: C-g while the compose window is moved stops waiting',
      query: 'att=2&popdelay=5000',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        await until(() => echo() === t('draftOpening'), 3000, 'opening');
        await sleep(500);
        keys('C-g');
        await until(() => echo() === t('quit'), 1500, () => `quit (${echo()})`);
        ok(!ta(), 'no draft');
      },
    },
    {
      name: 'attach: marking unread keeps the list of files',
      query: 'att=1',
      async run() {
        await showThenUnread();
        eq($$('.exm-part').length, 3, 'kept');
      },
    },
    {
      name: 'attach: a forwarded mail shows its files in the mode line and in the question before sending',
      query: 'att=2',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        const note = t('attachNote', '2', 'report.pdf (120K), memo.txt (2K)');
        ok(note.includes('memo.txt'), 'the message exists');
        ok(draftMode().includes(t('attachMark', '2')), 'mode line');
        ok(area.value.endsWith('\n--[[application/pdf; name="report.pdf"][base64]]\n--[[text/plain; name="memo.txt"][base64]]\n'), 'in the text');
        setLine(area, 0, 'To: a@example.com');
        cc('c', area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        ok($('.exm-prompt').textContent.includes(note), 'question');
        answer('y');
        await until(() => window.FX.sent === 1, 5000, () => `sent (${echo()})`);
      },
    },
    {
      name: 'attach: a draft without files says nothing about them',
      async run() {
        const area = await newDraft();
        ok(!draftMode().includes('['), 'mode line');
        area.focus();
        cc('c', area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        ok(!$('.exm-prompt').textContent.includes('['), 'question');
      },
    },
    {
      name: 'attach: sending a rewritten body asks before its images are lost',
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value.replace(/^To:.*/, 'To: a@example.com')}\nadded`);
        const asked = () => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1'));
        cc('c', area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        answer('y');
        await until(asked, 4000, () => `asks (${echo()})`);
        answer('n');
        await until(() => echo() === t('pushImages'), 2000, () => `told (${echo()})`);
        eq(window.FX.sent, 0, 'not sent');
        ok($('.compose .photo') && !composeBody().innerText.includes('added'), 'the body is untouched');
        ok(!area.readOnly, 'can go on writing');
        eq(document.activeElement, ta(), 'focus after sending');
        // 保存でも聞く。y なら書き写し、次からは聞かない
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(asked, 4000, 'asks to save');
        answer('n');
        eq(document.activeElement, ta(), 'focus after saving');
        key('x', { ctrlKey: true }, area);
        key('s', { ctrlKey: true }, area);
        await until(asked, 4000, 'asks to save again');
        answer('y');
        await until(() => echo() === t('draftSaved'), 4000, () => `saved (${echo()})`);
        ok(!$('.compose .photo') && composeBody().innerText.includes('added'), 'written');
        eq($$('.compose .dL').length, 2, 'the files stay');
        cc('c', area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        answer('y');
        await until(() => window.FX.sent === 1, 5000, () => `sent (${echo()})`);
      },
    },
    {
      name: 'draft: a failure after the answer yes leaves the focus in the draft',
      async run() {
        const area = await newDraft();
        area.focus();
        $('.compose .oh').remove(); // 破棄のボタンが見つからない
        cc('k', area);
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = 'yes';
        key('Enter', {}, input);
        await until(() => echo() === t('noButton'), 2000, () => `told (${echo()})`);
        eq(document.activeElement, ta(), 'focus');
      },
    },
    {
      name: 'attach: a chip without a name is left out, and a long list of files is cut',
      async run() {
        const area = await newDraft();
        const el = window.FX.el;
        const add = (name, size) => $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: name }), el('div', { class: 'vJ', text: size })));
        const ask = async () => {
          area.focus();
          cc('c', area);
          await until(() => $('.exm-echo input'), 2000, 'prompt');
          const text = $('.exm-prompt').textContent;
          answer('n');
          await until(() => !$('.exm-echo input'), 1000, 'answered');
          return text;
        };
        add('', '(120K)');
        ok(!(await ask()).includes('['), 'no name');
        for (let i = 1; i <= 5; i++) add(`quarterly report ${i}.pdf`, `(${i}K)`);
        const text = await ask();
        const names = [1, 2, 3, 4, 5].map((i) => `quarterly report ${i}.pdf (${i}K)`).join(', ');
        ok(text.includes(t('attachNote', '5', `${names.slice(0, 59)}…`)), `cut (${text})`);
      },
    },
    {
      name: 'attach: an own logo and a beacon do not ask, a logo in the forwarded mail does',
      query: 'att=2',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}\none`);
        C('x', area);
        C('s', area);
        await until(() => echo() === t('draftSaved'), 4000, () => `saved (${echo()})`);
        const el = window.FX.el;
        composeBody().append(el('div', { class: 'gmail_quote' }, el('div', { class: 'gmail_signature' }, el('img', { src: 'data:,', width: 30, height: 30 }))));
        setText(area, `${area.value}\ntwo`);
        C('x', area);
        C('s', area);
        await until(() => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1')), 4000, () => `asks (${echo()})`);
      },
    },
    {
      name: 'attach: images that are not loaded and links to files are counted, emoji are kept as text',
      async run() {
        const html = window.FX.composeHtml;
        window.FX.composeHtml = (ed) => {
          const el = window.FX.el;
          ed.replaceChildren(
            el('div', {}, 'hi ', el('img', { 'data-emoji': 'x', alt: '\u{1F600}', width: 20, height: 20, 'aria-hidden': 'true' })),
            el('img', { src: '/missing.png' }),
            el('img', { src: '/missing.png', width: 1, height: 1 }),
            el('div', { class: 'gmail_chip gmail_drive_chip', contenteditable: 'false' }, el('img', { src: 'data:,', width: 16, height: 16 }), el('a', { text: 'big.zip' })),
          );
        };
        try {
          const area = await newDraft();
          ok(area.value.includes('hi \u{1F600}'), 'emoji');
          setText(area, `${area.value}more`);
          C('x', area);
          C('s', area);
          await until(() => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '2')), 4000, () => `asks (${echo()})`);
          answer('y');
          await until(() => echo() === t('draftSaved'), 4000, () => `saved (${echo()})`);
          ok(composeBody().innerText.includes('hi \u{1F600}'), 'emoji written');
        } finally {
          window.FX.composeHtml = html;
        }
      },
    },
    {
      name: 'wl: N and P in the folder pane go to folders with unread mail',
      async run() {
        const F = window.FX.data.folders;
        const cur = () => $$('.exm-folder-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        const unread = F.map(([hash, n], i) => (n && hash !== '#drafts' ? i : -1)).filter((i) => i >= 0);
        ok(unread.length > 1, 'the fixture has two folders with unread mail');
        keys('Tab');
        await sleep(100);
        eq(cur(), unread[0], 'starts at the inbox');
        for (const i of unread.slice(1)) {
          keys('N');
          eq(cur(), i, 'next');
        }
        keys('N');
        eq(cur(), unread.at(-1), 'stays');
        eq(echo(), t('noMoreUnreadFolder'), 'told');
        for (const i of unread.slice(0, -1).reverse()) {
          keys('P');
          eq(cur(), i, 'previous');
        }
        keys('P');
        eq(echo(), t('noMoreUnreadFolder'), 'told');
      },
    },
    {
      name: 'wl: - and M-Enter scroll the mail back by a line',
      async run() {
        keys('-');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, '- shows the mail first');
        const buf = $('.exm-message-buf');
        buf.style.flex = 'none';
        buf.style.height = '60px';
        buf.scrollTop = 0;
        key('Enter');
        key('Enter');
        const two = buf.scrollTop;
        ok(two > 0, 'down');
        keys('-');
        ok(buf.scrollTop > 0 && buf.scrollTop < two, `one line back (${two} -> ${buf.scrollTop})`);
        ok(key('Enter', { altKey: true }).defaultPrevented, 'M-Enter is taken');
        ok(buf.scrollTop < 2, `back (${buf.scrollTop})`);
        // C-u の数だけ
        const line = two / 2;
        keys('C-u 4');
        key('Enter');
        ok(Math.abs(buf.scrollTop - 4 * line) < 3, `C-u 4 Enter (${buf.scrollTop}, ${line})`);
        keys('C-u 3 -');
        ok(Math.abs(buf.scrollTop - line) < 3, `C-u 3 - (${buf.scrollTop}, ${line})`);
      },
    },
    {
      name: 'wl: R marks the mail as read and does not toggle',
      async run() {
        const rows = $$('[role=main] tr.zA');
        const i = rows.findIndex((r) => r.classList.contains('zE'));
        for (let n = 0; n < i; n++) keys('j');
        keys('R');
        await until(() => !rows[i].classList.contains('zE'), 2000, 'read');
        await sleep(400);
        const ops = window.FX.readOps.length;
        keys('R');
        await sleep(400);
        eq(window.FX.readOps.length, ops, 'not pressed again');
        ok(!rows[i].classList.contains('zE'), 'still read');
        eq(echo(), t('alreadyRead'), 'told');
      },
    },
    {
      name: 'wl: m ! / m R / m $ work on the lines with * and take the mark away',
      async run() {
        const rows = $$('[role=main] tr.zA');
        const un = (i) => rows[i].classList.contains('zE');
        const star = (i) => !!rows[i].querySelector('.T-KT-Jp');
        const others = rows.slice(3).map((r) => r.className);
        const mark = async () => {
          keys('m a');
          for (const _ of rows) keys('k');
          for (let i = 0; i < 3; i++) keys('j');
          for (let i = 3; i < rows.length; i++) keys('u j');
          eq(tmarks().filter((m) => m.trim() === '*').length, 3, 'three lines');
        };
        const run = async (seq, label) => {
          keys(seq);
          await until(() => echo() === t(label) + t('done'), 6000, () => `${seq} (${echo()})`);
          eq(tmarks().filter((m) => m.trim()).length, 0, 'marks gone');
        };
        await mark();
        await run('m !', 'markingUnread');
        ok(un(0) && un(1) && un(2), 'unread');
        await mark();
        await run('m R', 'markingRead');
        ok(!un(0) && !un(1) && !un(2), 'read');
        const ops = window.FX.readOps.length;
        await mark();
        await run('m R', 'markingRead');
        eq(window.FX.readOps.length, ops, 'read lines are left alone');
        await mark();
        await run('m $', 'starring');
        ok(star(0) && star(1) && star(2), 'starred, also the one that was starred');
        await mark();
        await run('C-u m $', 'unstarring');
        ok(!star(0) && !star(1) && !star(2), 'star removed');
        eq(rows.slice(3).map((r) => r.className).join(), others.join(), 'other lines are untouched');
        keys('m R');
        eq(echo(), t('noTargets'), 'no marks');
      },
    },
    {
      name: 'wl: m ! on the shown mail keeps it on the screen, and lines with d keep their mark',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'shown');
        await sleep(300);
        keys('j d k k *');
        const shownText = $('.exm-message-buf').textContent;
        keys('m !');
        await until(() => echo() === t('markingUnread') + t('done'), 4000, () => echo());
        await sleep(500);
        ok($$('[role=main] tr.zA')[0].classList.contains('zE'), 'unread');
        eq($('.exm-message-buf').textContent, shownText, 'still readable');
        eq(tmarks().map((m) => m.trim()).filter(Boolean).join(), 'd', 'd stays');
      },
    },
    {
      name: 'wl: a line that Gmail does not change keeps its * and is told',
      query: 'readdead=t02',
      async run() {
        const rows = $$('[role=main] tr.zA');
        const i = rows.findIndex((r) => r.dataset.id === 't02');
        const seq = rows[i].classList.contains('zE') ? 'm R' : 'm !';
        keys('m a');
        keys(seq);
        await until(() => echo() === t('execFailed', '1'), 8000, () => echo());
        eq(tmarks().map((m) => m.trim()).filter(Boolean).join(), '*', 'one mark stays');
        eq(tmarks().findIndex((m) => m.trim() === '*'), i, 'on that line');
      },
    },
    {
      name: 'wl: c marks all lines as read after y, n does nothing',
      async run() {
        const n = () => $$('[role=main] tr.zE').length;
        const all = n();
        ok(all > 1, 'unread lines');
        keys('c');
        await until(() => $('.exm-prompt')?.textContent.startsWith(t('askReadAll', String(all))), 2000, () => `asks (${echo()})`);
        answer('n');
        eq(n(), all, 'untouched');
        keys('c');
        answer('y');
        await until(() => echo() === t('markingRead') + t('done'), 8000, () => echo());
        eq(n(), 0, 'all read');
        eq(window.FX.readOps.length, all, 'each once');
        keys('c');
        eq(echo(), t('noUnread'), 'nothing left');
        ok(!$('.exm-echo input'), 'does not ask');
      },
    },
    {
      name: 'wl: C-g stops c after the current line, other keys wait',
      query: 'readdelay=400',
      async run() {
        const n = () => $$('[role=main] tr.zE').length;
        const all = n();
        keys('c');
        answer('y');
        await sleep(100);
        keys('j d');
        keys('C-g');
        await until(() => echo() === t('quit'), 3000, () => echo());
        await sleep(900);
        eq(n(), all - 1, 'one line only');
        eq(tmarks().filter((m) => m.trim()).length, 0, 'd was not taken');
        ok(lines()[0].classList.contains('exm-cur'), 'j was not taken');
      },
    },
    ...['', '&detach=1'].flatMap((q) => {
      const query = `nosplit=1${q}`;
      const open = async () => {
        keys('SPC');
        await until(() => location.hash.includes('/t01') && $('.exm-message-buf .exm-hdr'), 3000, 'open');
        await sleep(300);
      };
      const back = () => until(() => location.hash.includes('/t01') && $('.exm-message-buf .exm-hdr'), 4000, () => `back to the mail (${location.hash})`);
      const row = (id) => window.FX.rowEl(id);
      return [
        {
          name: `wl: without the split view, R and c work while a mail is open, and the list is updated (${query})`,
          query,
          async run() {
            await open();
            keys('j R'); // t02
            await until(() => echo() === t('markingRead') + t('done'), 8000, () => echo());
            ok(!row('t02').classList.contains('zE'), 'read');
            await back();
            ok(!lines()[1].classList.contains('exm-unread'), 'shown as read');
            keys('c');
            answer('y');
            await until(() => echo() === t('markingRead') + t('done'), 8000, () => echo());
            await back();
            keys('c');
            eq(echo(), t('noUnread'), 'the list knows');
          },
        },
        {
          name: `wl: without the split view, ! keeps the open mail on the screen (${query})`,
          query,
          async run() {
            await open();
            const text = $('.exm-message-buf').textContent;
            keys('!');
            await until(() => row('t01').classList.contains('zE'), 6000, () => `unread (${echo()})`);
            await sleep(600);
            ok(row('t01').classList.contains('zE'), 'stays unread');
            eq($('.exm-message-buf').textContent, text, 'still readable');
          },
        },
        {
          name: `wl: without the split view, $ and m $ work while a mail is open (${query})`,
          query,
          async run() {
            await open();
            const star = (id) => !!row(id).querySelector('.T-KT-Jp');
            keys('$');
            await until(() => star('t01'), 6000, () => `star (${echo()})`);
            await back();
            await until(() => echo() === t('starring') + t('done'), 3000, () => echo());
            keys('$');
            await until(() => !star('t01'), 6000, () => `the list knows it is starred (${echo()})`);
            await back();
            await until(() => echo() === t('unstarring') + t('done'), 3000, () => echo());
            keys('j *');
            keys('m $');
            await until(() => star('t02'), 6000, () => `m $ (${echo()})`);
            await until(() => echo() === t('starring') + t('done'), 3000, () => echo());
          },
        },
      ];
    }),
    {
      name: 'wl: m ? marks the lines whose sender or subject has the words',
      async run() {
        const rows = $$('[role=main] tr.zA').map((tr) => `${tr.querySelector('.yW').textContent}\n${tr.querySelector('.bog').textContent}`);
        const want = (...ws) => rows.map((r) => (ws.every((w) => r.toLowerCase().includes(w.toLowerCase())) ? '*' : '')).join();
        const marked = () => tmarks().map((m) => m.trim()).join();
        const ask = async (v, end = 'Enter') => {
          keys('m ?');
          await until(() => $('.exm-prompt')?.textContent === t('promptTargetMatch'), 2000, () => `asks (${echo()})`);
          const input = $('.exm-echo input');
          input.value = v;
          key(end, end === 'g' ? { ctrlKey: true } : {}, input);
        };
        const none = rows.map(() => '').join();
        const from = rows[0].split('\n')[0].trim().split(' ')[0];
        ok(want(from) !== none, 'a sender');
        await ask(from, 'g');
        eq(marked(), none, 'C-g marks nothing');
        await ask('  ');
        eq(marked(), none, 'an empty answer marks nothing');
        await ask(from);
        eq(marked(), want(from), 'by sender');
        ok(echo().includes(String(want(from).split('*').length - 1)), `count (${echo()})`);
        keys('m u');
        // 件名。大文字・小文字と、全角・半角は区別しない
        const word = rows.map((r) => r.split('\n')[1].match(/[A-Za-z]{3,}/)?.[0]).find(Boolean);
        const wide = [...word.toUpperCase()].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
        for (const w of [word.toUpperCase(), word.toLowerCase(), wide]) {
          await ask(w);
          eq(marked(), want(word), `by subject ${w}`);
          keys('m u');
        }
        // 語をすべて含む行だけ
        const subj = rows[0].split('\n')[1].slice(0, 3);
        await ask(`${from} ${subj}`);
        eq(marked(), want(from, subj), 'all words');
        keys('m u');
        await ask('no such words');
        eq(marked(), none, 'no match');
        eq(echo(), t('noTargetMatch'), 'told');
      },
    },
    {
      name: 'wl: m ? leaves d lines alone and adds to the * lines',
      async run() {
        const who = $$('[role=main] tr.zA')[0].querySelector('.yW').textContent.trim().split(' ')[0];
        keys('d *');
        keys('m ?');
        await until(() => $('.exm-echo input'), 2000, 'asks');
        const input = $('.exm-echo input');
        input.value = who;
        key('Enter', {}, input);
        eq(tmarks()[0].trim(), 'd', 'd stays');
        eq(tmarks()[1].trim(), '*', '* stays');
      },
    },
    {
      name: 'wl: f in the folder pane goes to the first folder with unread mail, and does not forward',
      async run() {
        const F = window.FX.data.folders;
        const cur = () => $$('.exm-folder-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        const first = F.findIndex(([hash, n]) => n && hash !== '#drafts');
        keys('Tab');
        await sleep(100);
        for (let i = 0; i < F.length; i++) keys('j');
        ok(cur() !== first, 'at the end');
        keys('f');
        eq(cur(), first, 'first');
        keys('f');
        eq(cur(), first, 'stays');
        await sleep(300);
        ok(!$('div.Am[role=textbox]'), 'no compose window');
      },
    },
    {
      name: 'wl: l hides the folder pane, and moving to it shows it again',
      async run() {
        const pane = () => $('.exm-folder-buf').getClientRects().length > 0;
        const left = () => $('.exm-summary-buf').getBoundingClientRect().left - $('.exm-frame').getBoundingClientRect().left;
        ok(pane() && left() > 50, 'shown');
        const sel = () => $$('.exm-summary-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        keys('j l');
        ok(!pane(), 'hidden');
        ok(left() < 3, `the summary takes the width (${left()})`);
        eq(sel(), 1, 'the cursor stays');
        keys('l');
        ok(pane(), 'l shows it');
        for (const k of ['Tab', 'q']) {
          keys('l');
          ok(!pane(), 'hidden again');
          keys(k);
          ok(pane(), `${k} shows it`);
          ok($('.exm-folder-buf .exm-cur'), 'in the folder pane');
          // フォルダ欄で l を押すと、隠してサマリへ移る
          keys('l');
          ok(!pane(), 'l in the folder pane hides it');
          const at = sel();
          keys('j');
          eq(sel(), at + 1, 'the keys go to the summary');
          keys('k l');
          ok(pane(), 'shown');
        }
        keys('l');
        keys('C-x }');
        ok(pane(), 'resizing shows it');
      },
    },
    {
      name: 'edit: C-c C-d puts [...] in place of the region, C-y brings the text back',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|> a1\n> a2\n> a3\nend`);
        const b = HEAD.length;
        const cd = () => {
          C('c', area);
          C('d', area);
        };
        cd();
        eq(wecho(), t('noMark'), 'no mark');
        key(' ', { ctrlKey: true }, area);
        C('n', area);
        C('n', area);
        cd();
        eq(area.value.slice(b), '[...]\n> a3\nend', 'whole lines');
        C('y', area);
        ok(area.value.includes('> a1\n> a2\n'), 'C-y');
        C('/', area);
        C('/', area);
        eq(area.value.slice(b), '> a1\n> a2\n> a3\nend', 'undone');
        // 行の途中まで
        area.setSelectionRange(b + 2, b + 2);
        key(' ', { ctrlKey: true }, area);
        C('e', area);
        cd();
        eq(area.value.slice(b), '> [...]\n> a2\n> a3\nend', 'a part of a line');
      },
    },
    {
      name: 'edit: C-c C-d refuses a region with headers or the separator',
      query: 'dw=1',
      async run() {
        const area = await editDraft(`${HEAD}|body`);
        const before = area.value;
        C('x', area);
        key('h', {}, area);
        C('c', area);
        C('d', area);
        eq(area.value, before, 'untouched');
        eq(wecho(), t('elideBodyOnly'), 'told');
      },
    },
    // ---------- 分割表示でない Gmail など (サブエージェントのレビューの指摘) ----------
    ...['', 'nosplit=1', 'nosplit=1&detach=1'].map((query) => ({
      name: `review: ! from the key list keeps the mail unread and readable (${query})`,
      query,
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
        await sleep(400);
        const text = $('.exm-message-buf').textContent;
        const opened = window.FX.opened;
        keys('? !');
        await until(() => window.FX.rowEl('t01').classList.contains('zE'), 6000, () => `unread (${echo()})`);
        await sleep(900);
        ok(window.FX.rowEl('t01').classList.contains('zE'), 'stays unread');
        eq(window.FX.opened, opened, 'not opened again');
        key('Enter');
        await sleep(300);
        eq($('.exm-message-buf').textContent, text, 'back to the mail');
        ok(window.FX.rowEl('t01').classList.contains('zE'), 'still unread');
      },
    })),
    ...['', '&detach=1'].flatMap((q) => [
      {
        name: `review: without the split view, an opened mail counts as read (${q})`,
        query: `nosplit=1${q}`,
        async run() {
          const mode = () => $('.exm-summary .exm-mode').textContent.match(/\((\S+\/\S+\/\S+)\)/)?.[1];
          eq(mode(), '0/4/1284', 'before');
          keys('SPC');
          await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
          window.FX.setCount('#inbox', 3); // Gmail のフォルダ欄の数が減る
          await until(() => mode() === '0/3/1284', 2000, () => mode());
          ok(!lines()[0].classList.contains('exm-unread'), 'the line is read');
          keys('c');
          await until(() => $('.exm-prompt'), 2000, 'asks');
          ok($('.exm-prompt').textContent.startsWith(t('askReadAll', '3')), $('.exm-prompt').textContent);
          answer('n');
        },
      },
      {
        name: `review: without the split view, a slow thread does not empty the summary (${q})`,
        query: `nosplit=1&opendelay=500${q}`,
        async run() {
          keys('j SPC'); // t02
          await sleep(300);
          eq(lines().length, 14, 'while opening');
          await until(() => $('.exm-message-buf .exm-hdr'), 4000, 'open');
          await sleep(300);
          eq(lines().length, 14, 'after opening');
          eq(lines().findIndex((l) => l.classList.contains('exm-cur')), 1, 'the cursor stays');
        },
      },
      ...['$', 'j R', 'F'].map((seq) => ({
        name: `review: without the split view, ${seq} keeps the reading position (${q})`,
        query: `nosplit=1${q}`,
        async run() {
          keys('SPC');
          await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
          await sleep(400);
          const buf = $('.exm-message-buf');
          buf.style.flex = 'none';
          buf.style.height = '60px';
          buf.scrollTop = 45;
          const top = buf.scrollTop;
          ok(top > 20, 'scrolled');
          keys(seq);
          if (seq === 'F') {
            await until(() => $('.exm-echo input'), 6000, 'prompt');
            key('g', { ctrlKey: true }, $('.exm-echo input'));
          } else await until(() => echo().includes(t('done')), 6000, () => echo());
          await until(() => location.hash.includes('/t01') && $('.thread h2'), 3000, 'back');
          await sleep(400);
          eq(buf.scrollTop, top, 'position');
          ok($('.exm-message-buf .exm-hdr'), 'the mail is shown');
        },
      })),
      {
        name: `review: without the split view, C-g right after E in %drafts opens nothing (${q})`,
        query: `nosplit=1${q}`,
        async run() {
          location.hash = '#drafts';
          await until(() => $('.exm-summary .exm-mode').textContent.includes('%drafts'), 3000, 'drafts');
          await sleep(300);
          keys('SPC');
          await until(() => location.hash.includes('#drafts/') && $('.exm-message-buf .exm-hdr'), 3000, 'open');
          await sleep(300);
          const opened = window.FX.opened;
          keys('E');
          key('g', { ctrlKey: true });
          await sleep(800);
          eq(window.FX.opened, opened, 'no row was pressed');
          eq(echo(), t('quit'), 'quit');
        },
      },
    ]),
    ...['q', '$'].map((seq) => ({
      name: `review: without the split view, a list that comes back late keeps the cursor (${seq})`,
      query: 'nosplit=1&listdelay=400',
      async run() {
        const cur = () => lines().findIndex((l) => l.classList.contains('exm-cur'));
        keys('j j SPC'); // t03
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
        await sleep(300);
        keys(seq);
        await sleep(250);
        eq(lines().length, 14, 'while going back');
        await sleep(1200);
        eq(lines().length, 14, 'back');
        eq(cur(), 2, 'the cursor stays');
      },
    })),
    {
      name: 'review: without the split view, going to an empty folder before the list comes back shows it at once',
      query: `nosplit=1&listdelay=3000&empty=${encodeURIComponent('#trash')}`,
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
        await sleep(300);
        keys('q');
        await sleep(200);
        location.hash = '#trash';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%trash {S}(0/0/0)'), 1000, () => $('.exm-summary .exm-mode').textContent);
        eq(lines().length, 0, 'no lines of the list before');
      },
    },
    // 分割表示でない Gmail で、メールを開いたまま行う操作 (一覧に戻って行い、メールに戻る)
    ...(() => {
      const smode = () => $('.exm-summary .exm-mode').textContent;
      const nums = () => smode().match(/\((\S+\/\S+\/\S+)\)/)?.[1];
      const row = (id) => window.FX.rowEl(id);
      const isNew = (id) => row(id).classList.contains('zE');
      const star = (id) => !!row(id).querySelector('.T-KT-Jp');
      const buf = () => $('.exm-message-buf');
      const inThread = (id) => location.hash.includes(`/${id}`) && !!$('.thread h2');
      const open = async (i = 0, id = 't01') => {
        cursorTo(i);
        keys('SPC');
        await until(() => inThread(id) && hdr('From'), 3000, () => `open ${id} (${location.hash})`);
        await sleep(300);
      };
      const small = (top = 45) => {
        buf().style.flex = 'none';
        buf().style.height = '60px';
        buf().scrollTop = top;
        ok(buf().scrollTop > 20, 'scrolled');
        return buf().scrollTop;
      };
      const finished = () => until(() => echo().includes(t('done')), 8000, () => echo());
      const backIn = async (id) => {
        await until(() => inThread(id), 4000, () => `back to ${id} (${location.hash})`);
        await sleep(300);
      };
      const modes = ['nosplit=1', 'nosplit=1&detach=1', 'nosplit=1&listdelay=250', 'nosplit=1&opendelay=250'];
      const out = [];
      const add = (name, queries, run) => queries.forEach((query) => out.push({ name: `open mail: ${name} (${query})`, query, run }));

      // 読んでいる位置と、出しているメール
      const stays = { 'c y': () => !isNew('t02'), 'j * m $': () => star('t02'), 'j * m R': () => !isNew('t02'), 'j * m !': () => isNew('t02'), 'j j $': () => !star('t03') };
      for (const [seq, done] of Object.entries(stays))
        add(`${seq} keeps the mail, the position and the lines`, modes, async () => {
          await open();
          const top = small();
          const text = buf().textContent;
          const opened = window.FX.opened;
          for (const x of seq.split(' ')) x === 'y' ? answer('y') : keys(x);
          await finished();
          ok(done(), 'done in Gmail');
          await backIn('t01');
          eq(buf().textContent, text, 'the same mail');
          eq(buf().scrollTop, top, 'position');
          eq(lines().length, 14, 'lines');
          ok(!isNew('t01'), 'the open mail stays read');
          ok(window.FX.opened <= opened + 1, 'opened again at most once');
        });

      add('C-u m $ takes the star off and goes back', modes.slice(0, 2), async () => {
        await open();
        const top = small();
        keys('j j * C-u m $');
        await finished();
        ok(!star('t03'), 'no star');
        await backIn('t01');
        eq(buf().scrollTop, top, 'position');
      });

      add('the HTML view keeps its position too', modes.slice(0, 2), async () => {
        await open(4, 't05');
        if (!$('.exm-message .exm-mode').textContent.includes('HTML')) keys('M');
        await until(() => $('.exm-message .exm-mode').textContent.includes('HTML'), 2000, 'HTML');
        const top = small(80);
        keys('$');
        await finished();
        await backIn('t05');
        ok($('.exm-message .exm-mode').textContent.includes('HTML'), 'still HTML');
        eq(buf().scrollTop, top, 'position');
      });

      // ! と m ! で、開いているメールを未読にする
      for (const seq of ['!', '* p m !', '? !', '? * k m !'])
        add(`${seq} leaves the open mail unread, and Enter or j k does not open it`, modes, async () => {
          await open();
          const text = buf().textContent;
          let rest = seq;
          if (seq.startsWith('* p')) {
            // メールを出しているときの * は、次のメールを出す。p で戻る
            keys('*');
            await until(() => inThread('t02'), 3000, 'next');
            await sleep(300);
            keys('p');
            await until(() => inThread('t01'), 3000, 'back to the first');
            await sleep(300);
            rest = 'm !';
          }
          const opened = window.FX.opened;
          keys(rest);
          await until(() => isNew('t01'), 6000, () => `unread (${echo()})`);
          await sleep(700);
          ok(isNew('t01'), 'stays unread');
          ok(!location.hash.includes('/t01'), 'stays on the list');
          cursorTo(0);
          if (buf().textContent !== text) key('Enter');
          await sleep(200);
          eq(buf().textContent, text, 'readable');
          keys('j k');
          await sleep(200);
          ok(isNew('t01'), 'still unread');
          eq(window.FX.opened, opened, 'not opened again');
          ok(nums() === '0/4/1284', `numbers ${nums()}`);
        });
      add('! twice makes the mail unread and read again', modes.slice(0, 2), async () => {
        await open();
        keys('!');
        await until(() => isNew('t01'), 6000, 'unread');
        await sleep(500);
        keys('!');
        await until(() => !isNew('t01'), 6000, 'read');
        await sleep(500);
        ok(!isNew('t01'), 'stays read');
      });
      add('after !, n shows the next mail and not the one kept', modes.slice(0, 2), async () => {
        await open();
        keys('!');
        await until(() => isNew('t01'), 6000, 'unread');
        await sleep(400);
        keys('n');
        await until(() => inThread('t02'), 3000, 'next');
        await sleep(300);
        ok(hdr('Subject').includes(window.FX.data.rows[1].subject), 'the next mail');
        ok(isNew('t01'), 'the first stays unread');
      });
      add('! on another line keeps the open mail', modes.slice(0, 2), async () => {
        await open();
        const text = buf().textContent;
        keys('j j !'); // t03 (既読)
        await until(() => isNew('t03'), 6000, 'unread');
        await backIn('t01');
        eq(buf().textContent, text, 'the same mail');
        ok(isNew('t03'), 'stays unread');
      });
      add('$ and then d disposes of the open mail and shows the next', modes.slice(0, 2), async () => {
        await open();
        keys('$');
        await finished();
        await backIn('t01');
        keys('d');
        await until(() => inThread('t02'), 3000, 'next');
        await sleep(300);
        ok(hdr('Subject').includes(window.FX.data.rows[1].subject), 'the next mail');
        keys('x');
        await until(() => window.FX.acted.length, 6000, 'disposed');
        eq(window.FX.acted.join(), 'bru:t01', 'the right mail');
      });

      // 途中でやめる、効かない
      add('C-g during m R goes back to the mail', ['nosplit=1&readdelay=500', 'nosplit=1&detach=1&readdelay=500'], async () => {
        await open();
        const top = small();
        keys('m a');
        keys('m R');
        await sleep(200);
        key('g', { ctrlKey: true });
        await until(() => echo() === t('quit'), 4000, () => echo());
        await backIn('t01');
        eq(buf().scrollTop, top, 'position');
        eq(lines().length, 14, 'lines');
      });
      add('a button that does nothing is told, and the mail comes back', ['nosplit=1&readdead=t02', 'nosplit=1&detach=1&readdead=t02'], async () => {
        await open();
        const top = small();
        keys('j R');
        await until(() => echo() === t('execFailed', '1'), 8000, () => echo());
        await backIn('t01');
        eq(buf().scrollTop, top, 'position');
        ok(isNew('t02'), 'still unread');
      });
      add('R on the open mail does not leave it', modes.slice(0, 2), async () => {
        await open();
        const hash = location.hash;
        const opened = window.FX.opened;
        keys('R');
        eq(echo(), t('alreadyRead'), 'told');
        await sleep(400);
        eq(location.hash, hash, 'hash');
        eq(window.FX.opened, opened, 'not opened again');
      });

      // F (ラベル)
      add('F adds a label and keeps the position', modes.slice(0, 3), async () => {
        await open();
        const top = small();
        await editLabels(LB().work);
        await until(() => window.FX.labelOps.length === 1 && !$('.exm-echo input'), 8000, 'added');
        await backIn('t01');
        await until(() => hdr('X-Gmail-Labels'), 3000, 'the new header');
        eq(buf().scrollTop, top, 'position');
      });
      add('F with nothing changed keeps the position', modes.slice(0, 2), async () => {
        await open();
        const top = small();
        const input = await labelsPrompt();
        key('Enter', {}, input);
        await backIn('t01');
        eq(echo(), t('labelsUnchanged'), 'told');
        eq(buf().scrollTop, top, 'position');
      });
      add('F that takes the mail out of the list does not leave it on the screen', modes.slice(0, 2), async () => {
        await labelView(LB().work);
        await sleep(200);
        await open(2, 't03');
        const text = buf().textContent;
        await editLabels(LB().travel);
        await until(() => window.FX.unlabeled.length === 1 && !$('.exm-echo input'), 8000, 'removed');
        await sleep(400);
        ok(buf().textContent !== text, 'the mail is gone from the pane');
        eq(lines().length, 13, 'lines');
      });

      // 件数と未読の行
      add('opened mails count as read one by one, and the list agrees', modes, async () => {
        eq(nums(), '0/4/1284', 'before');
        await open();
        window.FX.setCount('#inbox', 3);
        await until(() => nums() === '0/3/1284', 2000, nums);
        keys('n');
        await until(() => inThread('t02'), 4000, 'next');
        window.FX.setCount('#inbox', 2);
        await until(() => nums() === '0/2/1284', 2000, nums);
        eq(lines().filter((l) => l.classList.contains('exm-unread')).length, 2, 'unread lines');
        keys('q');
        await until(() => !location.hash.includes('/t02') && $$('[role=main] tr.zA').length, 3000, 'list');
        await sleep(500);
        eq(nums(), '0/2/1284', 'on the list');
        eq(lines().filter((l) => l.classList.contains('exm-unread')).length, 2, 'unread lines on the list');
        eq(lines().length, 14, 'lines');
      });
      add('P does not go back to a mail that was just read', modes.slice(0, 2), async () => {
        await open();
        keys('n');
        await until(() => inThread('t02'), 3000, 'next');
        await sleep(300);
        const opened = window.FX.opened;
        keys('P');
        await sleep(500);
        eq(window.FX.opened, opened, 'nothing opened');
        ok(inThread('t02'), 'stays');
      });
      add('in a search and in a label the numbers follow too', modes.slice(0, 2), async () => {
        for (const [hash, name] of [['#search/foo', '?foo'], ['#label/' + encodeURIComponent(LB().travel), LB().travel]]) {
          location.hash = hash;
          await until(() => smode().includes(name), 3000, name);
          await sleep(300);
          const n = $$('[role=main] tr.zE').length;
          eq(nums(), `0/${n}/1284`, `${name} before`);
          const i = lines().findIndex((l) => l.classList.contains('exm-unread'));
          const id = $$('[role=main] tr.zA')[i].dataset.id;
          await open(i, id);
          window.FX.setCount('#label/' + (window.FX.lang === 'ja' ? '旅行' : 'Travel'), 0);
          await until(() => nums() === `0/${n - 1}/1284`, 2000, nums);
          eq(lines().length, 14, 'lines');
          keys('q');
          await sleep(500);
          eq(nums(), `0/${n - 1}/1284`, 'on the list');
          keys('Tab'); // q でフォルダ欄に移ったので、サマリへ戻る
        }
      });

      // 遅い表示
      add('n n while threads open slowly keeps the lines and the cursor', ['nosplit=1&opendelay=400', 'nosplit=1&detach=1&opendelay=400'], async () => {
        keys('SPC');
        await sleep(100);
        for (let i = 0; i < 6; i++) {
          eq(lines().length, 14, `lines ${i}`);
          await sleep(100);
        }
        await until(() => inThread('t01'), 3000, 'first');
        keys('n');
        await sleep(150);
        eq(lines().length, 14, 'lines while the next opens');
        await until(() => inThread('t02'), 4000, 'second');
        await sleep(300);
        eq(curAt(), 1, 'cursor');
        eq(lines().length, 14, 'lines');
      });
      add('q during a slow list, then Tab: cursor, marks and numbers stay', ['nosplit=1&listdelay=500', 'nosplit=1&detach=1&listdelay=500'], async () => {
        keys('j *');
        cursorTo(3);
        await open(3, 't04');
        keys('q');
        for (let i = 0; i < 4; i++) {
          await sleep(100);
          eq(lines().length, 14, `lines ${i}`);
          ok(nums().endsWith('/1284'), `numbers ${nums()}`);
        }
        await sleep(600);
        keys('Tab');
        eq(curAt(), 3, 'cursor');
        eq(tmarks()[1].trim(), '*', 'mark');
      });
      add('x from an open mail while the list comes back slowly runs the right mark', ['nosplit=1&listdelay=500', 'nosplit=1&detach=1&listdelay=500'], async () => {
        await open();
        keys('d');
        await until(() => inThread('t02'), 3000, 'next');
        await sleep(300);
        keys('x');
        await until(() => echo().includes(t('done')), 8000, () => echo());
        eq(window.FX.acted.join(), 'bru:t01', 'acted');
        await sleep(300);
        eq(lines().length, 13, 'lines');
      });

      // %drafts の E
      add('E in %drafts from an open thread opens the draft', ['nosplit=1&drafts=1', 'nosplit=1&detach=1&drafts=1', 'nosplit=1&drafts=1&listdelay=300'], async () => {
        // 下書きの行を押すと作成ウィンドウが開くので、スレッドの # には直接移る
        location.hash = '#drafts';
        await until(() => smode().includes('%drafts'), 3000, 'drafts');
        await sleep(200);
        location.hash = '#drafts/t01';
        await until(() => inThread('t01'), 3000, 'thread');
        $('[role=main] table')?.style.setProperty('display', 'none');
        await sleep(300);
        keys('E');
        await until(() => ta(), 9000, () => `draft (${echo()})`);
        ok(ta().value.includes(window.FX.data.rows[0].subject), 'the draft of the line');
      });
      return out;
    })(),
    {
      name: 'review: the unread keys of the folder pane agree with the numbers on the screen',
      async run() {
        const F = window.FX.data.folders;
        const cur = () => $$('.exm-folder-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        const shownUnread = () => $$('.exm-folder-buf [data-i]').map((e, i) => (Number(e.querySelector('.exm-count').textContent.split('/')[1]) ? i : -1)).filter((i) => i >= 0);
        for (const hash of ['#inbox', '#all', '#trash', '#starred', '#drafts']) {
          location.hash = hash;
          await until(() => $('.exm-summary .exm-mode').textContent.includes(`%${hash.slice(1)}`), 3000, hash);
          await sleep(300);
          keys('q');
          await sleep(100);
          const want = shownUnread();
          ok(want.length > 2, 'folders with unread mail');
          keys('f');
          const got = [cur()];
          for (let i = 0; i < F.length; i++) {
            keys('N');
            if (cur() !== got.at(-1)) got.push(cur());
          }
          eq(got.join(), want.join(), `f and N in ${hash}`);
          const back = [cur()];
          for (let i = 0; i < F.length; i++) {
            keys('P');
            if (cur() !== back.at(-1)) back.push(cur());
          }
          eq(back.reverse().join(), want.join(), `P in ${hash}`);
          keys('Tab');
        }
      },
    },
    {
      name: 'review: without any unread mail f, N and P stay and say so',
      async run() {
        for (const [hash] of window.FX.data.folders) window.FX.setCount(hash, 0);
        location.hash = '#sent';
        for (const tr of $$('[role=main] tr.zE')) tr.classList.remove('zE');
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%sent {T}(0/0/'), 3000, () => $('.exm-summary .exm-mode').textContent);
        await sleep(200);
        const cur = () => $$('.exm-folder-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        keys('q');
        const at = cur();
        for (const [x, msg] of [['f', 'noUnreadFolder'], ['N', 'noMoreUnreadFolder'], ['P', 'noMoreUnreadFolder']]) {
          keys(x);
          eq(echo(), t(msg), x);
          eq(cur(), at, `${x} stays`);
        }
      },
    },
    {
      name: 'review: in the split view, m ! from the key list keeps the mail readable',
      async run() {
        keys('SPC');
        await until(() => hdr('From'), 3000, 'open');
        await sleep(300);
        const text = $('.exm-message-buf').textContent;
        keys('? * k m !');
        await until(() => window.FX.rowEl('t01').classList.contains('zE'), 5000, () => echo());
        await sleep(500);
        cursorTo(0);
        key('Enter');
        await sleep(200);
        eq($('.exm-message-buf').textContent, text, 'readable');
        ok(window.FX.rowEl('t01').classList.contains('zE'), 'unread');
      },
    },
    {
      name: 'review: f, N and P find the open folder when only its lines show unread mail',
      async run() {
        const F = window.FX.data.folders;
        for (const [hash] of F) window.FX.setCount(hash, 0);
        location.hash = '#all';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%all'), 3000, 'all');
        await sleep(300);
        const cur = () => $$('.exm-folder-buf [data-i]').findIndex((e) => e.classList.contains('exm-cur'));
        const all = F.findIndex(([hash]) => hash === '#all');
        keys('Tab f');
        eq(cur(), all, 'f');
        keys('k k N');
        eq(cur(), all, 'N');
        keys('j j P');
        eq(cur(), all, 'P');
      },
    },
    {
      name: 'wl: c and R are keys of the summary',
      async run() {
        keys('Tab');
        await sleep(100);
        for (const k of ['c', 'R']) {
          keys(k);
          eq(echo(), t('summaryOnly'), k);
        }
        eq(window.FX.readOps.length, 0, 'nothing done');
      },
    },
    ...['', 'dw=1&'].map((q) => ({
      name: `${q ? 'win: ' : ''}wl: E in %drafts opens the saved draft again`,
      query: `${q}drafts=1`,
      async run() {
        location.hash = '#drafts';
        await until(() => $$('.exm-mode').some((e) => e.textContent.includes('%drafts')), 3000, 'drafts');
        keys('j E');
        const area = q ? await winReady() : await until(() => ta(), 5000, () => `draft (${echo()})`);
        const v = area.value;
        ok(v.includes('saved@example.com') && v.includes('saved body'), v);
        ok(v.includes(`Subject: ${window.FX.data.rows[1].subject}`), 'the mail of the line');
        eq(v.slice(area.selectionStart).trimEnd(), 'saved body', 'the cursor is at the body');
        setText(area, `${v}more`);
        cc('z', area);
        await until(() => window.FX.closed, 6000, 'saved');
        ok(window.FX.closedText.includes('saved body') && window.FX.closedText.includes('more'), 'both texts');
      },
    })),
    {
      name: 'wl: E in %drafts opens a saved reply that Gmail shows in its thread',
      query: 'drafts=thread&popdelay=600',
      async run() {
        location.hash = '#drafts';
        await until(() => $$('.exm-mode').some((e) => e.textContent.includes('%drafts')), 3000, 'drafts');
        keys('E');
        const area = await until(() => ta(), 6000, () => `draft (${echo()})`);
        ok(area.value.includes(`Subject: Re: ${window.FX.data.rows[0].subject}`), area.value);
        ok($('.compose').matches('[role=dialog]'), 'in a compose window');
      },
    },
    ...['', '&lang=en', '&nosplit=1'].map((q) => ({
      name: `expand: E unfolds all the mails of the thread, and E again folds them (${q})`,
      query: `foldbtn=1${q}`,
      async run() {
        const folded = () => $('.exm-message-buf').textContent.split(t('collapsed')).length - 1;
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr') && folded(), 3000, 'folded at first');
        const n = folded();
        for (const [want, count] of [['expand', 0], ['collapse', null], ['expand', 0]]) {
          keys('E');
          await until(() => (count === 0 ? !folded() : folded() >= n), 3000, () => `${want} (${echo()})`);
          eq(window.FX.folds.at(-1), want, 'pressed');
          ok(!$('.exm-echo').classList.contains('exm-warn'), `no warning (${echo()})`);
        }
      },
    })),
    ...['1', 'rich'].map((kind) => ({
      name: `expand: a mail whose body Gmail hides as trimmed is shown, not told as folded (${kind})`,
      query: `foldbtn=1&trimmed=${kind}`,
      async run() {
        const pane = () => $('.exm-message-buf');
        const folded = () => pane().textContent.split(t('collapsed')).length - 1;
        keys('SPC');
        await until(() => pane().querySelector('.exm-hdr') && folded(), 3000, 'the others are folded');
        const n = folded();
        ok(pane().textContent.includes('trimmed one'), 'the hidden body is read');
        keys('E');
        await until(() => !folded(), 3000, () => `all are open (${folded()} of ${n})`);
        if (kind === '1') ok([...pane().querySelectorAll('.exm-text')].some((e) => e.textContent === 'trimmed two'), 'line by line');
        else {
          const box = $$('.exm-message-buf .exm-html').at(-1);
          ok(box?.textContent.includes('trimmed two') && box.getBoundingClientRect().height > 40, 'shown as HTML');
        }
        ok(!$('.thread .ii .a3s').offsetHeight, 'Gmail is left as it is');
      },
    })),
    {
      name: 'expand: a trimmed mail that is folded is told as folded',
      query: 'trimmed=1',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf').textContent.includes('trimmed one'), 3000, 'open');
        $('.thread .ii').parentElement.style.display = 'none';
        $('.thread').append(document.createElement('i')); // 画面が変わったことを知らせる
        await until(() => !$('.exm-message-buf').textContent.includes('trimmed one'), 3000, 'folded');
      },
    },
    {
      name: 'expand: E from the original only goes back to the mail and does not fold it',
      query: 'foldbtn=1&om=1',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
        keys('E');
        await until(() => !$('.exm-message-buf').textContent.includes(t('collapsed')), 3000, 'unfolded');
        await sleep(300);
        keys(',');
        await until(() => $$('.exm-mode').some((e) => e.textContent.includes('Message Raw')), 4000, 'raw');
        keys('E');
        await until(() => !$$('.exm-mode').some((e) => e.textContent.includes('Message Raw')), 3000, 'mail');
        await sleep(200);
        eq(window.FX.folds.join(), 'expand', 'not folded');
      },
    },
    {
      name: 'expand: with nothing to unfold, E tells it without a warning, and says so when no mail is open',
      async run() {
        keys('E');
        eq(echo(), t('noThread'), 'no mail is open');
        const one = window.FX.data.rows.findIndex((r) => !window.FX.data.threads[r.thread]);
        ok(one >= 0, 'a mail without a thread');
        cursorTo(one);
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'open');
        keys('E');
        eq(echo(), t('oneMessage'), 'one mail');
        ok(!$('.exm-echo').classList.contains('exm-warn'), 'no warning');
      },
    },
    {
      name: 'expand: without the buttons, E says all is unfolded, or warns when something is folded',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf').textContent.includes(t('collapsed')), 3000, 'folded');
        keys('E');
        eq(echo(), t('noButton'), 'folded and no button');
        for (const li of $$('.thread [role=listitem]')) if (!li.querySelector('.a3s')) li.append(window.FX.el('div', { class: 'a3s', text: 'body' }));
        await until(() => !$('.exm-message-buf').textContent.includes(t('collapsed')), 3000, 'unfolded');
        keys('E');
        eq(echo(), t('allExpanded'), 'told');
        ok(!$('.exm-echo').classList.contains('exm-warn'), 'no warning');
      },
    },
    {
      name: 'wl: E outside %drafts still expands the thread',
      query: 'drafts=1',
      async run() {
        keys('E');
        await sleep(300);
        ok(!ta() && !$('.compose'), 'no draft');
      },
    },
    {
      name: 'emoji: a body of emoji only is read, and a change to emoji only is noticed',
      async run() {
        const html = window.FX.composeHtml;
        const el = window.FX.el;
        const smile = () => el('img', { 'data-emoji': 'x', alt: '\u{1F600}', width: 20, height: 20 });
        try {
          window.FX.composeHtml = (ed) => ed.replaceChildren(el('div', {}, smile()));
          const area = await newDraft();
          ok(area.value.includes('\u{1F600}'), 'emoji');
          setText(area, `${area.value}ours`);
          composeBody().replaceChildren(el('div', {}, smile(), smile()));
          C('x', area);
          C('s', area);
          await until(() => $('.exm-prompt')?.textContent.startsWith(t('askOverwrite')), 4000, () => `asks (${echo()})`);
          answer('y');
          await until(() => echo() === t('draftSaved'), 4000, () => `saved (${echo()})`);
          ok(composeBody().innerText.includes('\u{1F600}'), 'written');
        } finally {
          window.FX.composeHtml = html;
        }
      },
    },
    {
      name: 'emoji: a body with only blank lines is still empty',
      async run() {
        const html = window.FX.composeHtml;
        const el = window.FX.el;
        try {
          const blank = () => el('div', { text: '\u00a0' });
          window.FX.composeHtml = (ed) => ed.replaceChildren(blank(), el('div', {}, el('br')), blank());
          const area = await newDraft();
          ok(!area.value.includes('\u00a0') && !area.value.endsWith('\n\n\n'), JSON.stringify(area.value));
        } finally {
          window.FX.composeHtml = html;
        }
      },
    },
    {
      name: 'emoji: emoji images are shown as text in the list, the headers and the body of a received mail',
      async run() {
        const el = window.FX.el;
        const smile = () => el('img', { 'data-emoji': 'x', alt: '\u{1F600}', width: 20, height: 20 });
        const seen = (e) => e.getClientRects().length > 0;
        keys('SPC');
        await until(() => $('.exm-text'), 3000, 'mail');
        $('tr.zA .bog').append(' ', smile());
        $$('h2.hP').find(seen).append(' ', smile());
        const box = $$('.thread .a3s').find(seen);
        box.replaceChildren(el('div', {}, 'nice ', smile(), ' day'), el('div', { text: 'next line' }));
        await until(() => lines()[0].textContent.includes('\u{1F600}'), 3000, 'list');
        await until(() => $$('.exm-hdr').some((e) => e.textContent.startsWith('Subject') && e.textContent.includes('\u{1F600}')), 3000, 'header');
        const texts = () => $$('.exm-text').map((e) => e.textContent);
        await until(() => texts().includes('nice \u{1F600} day'), 3000, () => `body (${texts()})`);
        ok(texts().includes('next line') && !$('.exm-html'), 'a mail of text only is shown as text');
        // 書式のあるメールは HTML で出し、M で文字にする
        box.append(el('blockquote', {}, el('div', { text: 'quoted' })));
        await until(() => $('.exm-html img[data-emoji]'), 3000, 'HTML');
        keys('M');
        await until(() => texts().includes('nice \u{1F600} day') && texts().includes('quoted'), 3000, () => `text (${texts()})`);
      },
    },
    {
      name: 'attach: a keeps the folded quote and what follows it, so its images are not asked about',
      query: 'quoteimg=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('a');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}mine`);
        C('x', area);
        C('s', area);
        await until(() => echo() === t('draftSaved'), 4000, () => `saved (${echo()})`);
        ok($('.compose .photo') && $('.compose .after'), 'kept');
        // 引用の前にある画像は消えるので聞く
        const el = window.FX.el;
        composeBody().prepend(el('img', { src: 'data:,', width: 30, height: 30 }));
        setText(area, `${area.value} more`);
        C('x', area);
        C('s', area);
        await until(() => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1')), 4000, () => `asks (${echo()})`);
      },
    },
    {
      name: 'attach: A opens the quote, so its images are asked about',
      query: 'quoteimg=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('A');
        const area = await until(() => ta(), 8000, 'draft');
        setText(area, `${area.value}mine`);
        C('x', area);
        C('s', area);
        await until(() => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '2')), 4000, () => `asks (${echo()})`);
      },
    },
    {
      name: 'attach: text written in Gmail after leaving to keep the images is not overwritten without asking',
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}\nadded`);
        cc('`', area);
        await until(() => echo() === t('pushImages'), 4000, 'told');
        cc('`', area);
        await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
        composeBody().append('typed in Gmail');
        keys('`');
        await until(() => html.classList.contains('exm-on') && ta(), 4000, 'back');
        const save = async (q, k) => {
          await until(() => $('.exm-prompt')?.textContent.startsWith(q), 4000, () => `asks ${q} (${echo()})`);
          answer(k);
        };
        C('x', ta());
        C('s', ta());
        await save(t('askOverwrite'), 'n');
        ok(composeBody().innerText.includes('typed in Gmail') && $('.compose .photo'), 'kept');
        // 続けて y と答えれば、1 つずつ聞いてから書き写す
        C('x', ta());
        C('s', ta());
        await save(t('askOverwrite'), 'y');
        await save(t('askDropImages', '1'), 'y');
        await until(() => echo() === t('draftSaved'), 4000, () => `saved (${echo()})`);
        ok(composeBody().innerText.includes('added'), 'written');
      },
    },
    {
      name: 'attach: ` in a draft on the screen tells once when Gmail has other text',
      async run() {
        const area = await newDraft();
        setText(area, `${area.value}ours`);
        composeBody().append('theirs');
        cc('`', area);
        await until(() => echo() === t('pushChanged'), 4000, () => `told (${echo()})`);
        ok(html.classList.contains('exm-on'), 'stays');
        cc('`', area);
        await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
        ok(composeBody().innerText.includes('theirs'), 'kept');
      },
    },
    ...['gmail', 'screen'].map((where) => ({
      name: `attach: updating the extension does not drop images or text of a draft on the screen (${where})`,
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}\nadded`);
        if (where === 'gmail') {
          cc('`', area);
          await until(() => echo() === t('pushImages'), 4000, 'told');
          cc('`', area);
          await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
          composeBody().append('typed in Gmail');
        }
        window.FX.chrome.runtime.id = undefined;
        key(where === 'gmail' ? '`' : 'j', {}, document.body);
        await until(() => echo() === t('draftLeftover'), 4000, () => `told (${echo()})`);
        ok(ta().value.includes('added') && ta().readOnly, 'our text is shown');
        ok(html.classList.contains('exm-on') && $('.compose .photo'), 'on the screen, the image stays');
        if (where === 'gmail') ok(composeBody().innerText.includes('typed in Gmail'), 'the text in Gmail stays');
      },
    })),
    {
      name: 'attach: a draft on the screen without images is still copied when the extension is updated',
      async run() {
        const area = await newDraft();
        setText(area, `${area.value}survives`);
        window.FX.chrome.runtime.id = undefined;
        key('j', {}, document.body);
        await until(() => !html.classList.contains('exm-on'), 5000, 'cleaned up');
        ok(composeBody().innerText.includes('survives'), 'copied');
      },
    },
    ...['', 'dw=1&'].map((q) => ({
      name: `${q ? 'win: ' : ''}attach: a question that loses the focus tells that nothing was sent`,
      query: `${q}att=1`,
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = q ? await winReady() : await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value.replace(/^To:.*/, 'To: a@example.com')}\nadded`);
        const $$1 = (s) => (q ? w$(s) : $(s));
        const said = () => (q ? wecho() : echo());
        cc('c', area);
        const first = await until(() => $$1('.exm-echo input'), 3000, 'prompt');
        key('y', { code: 'KeyY' }, first);
        await until(() => $$1('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1')), 5000, () => `asks (${said()})`);
        $$1('.exm-echo input').dispatchEvent(new FocusEvent('blur'));
        await until(() => said() === t('pushImages'), 2000, () => `told (${said()})`);
        eq(window.FX.sent, 0, 'not sent');
      },
    })),
    {
      name: 'attach: images are counted while the compose window is minimized',
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}\nadded`);
        composeBody().style.display = 'none';
        C('x', area);
        C('s', area);
        await until(() => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1')), 4000, () => `asks (${echo()})`);
      },
    },
    {
      name: 'attach: dragging a border does not close the question',
      async run() {
        const area = await newDraft();
        area.focus();
        cc('c', area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        const bar = $('.exm-split-h');
        bar.setPointerCapture = () => {};
        for (const type of ['pointerdown', 'pointerup']) bar.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: 300, clientY: 300 }));
        await sleep(100);
        ok($('.exm-echo input'), 'still asked');
      },
    },
    {
      name: 'attach: after C-g during a slow forward, a opens the reply and not the late forward',
      query: 'att=2&popdelay=4000',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        await until(() => echo() === t('draftOpening'), 3000, 'opening');
        await sleep(2900); // インラインの入力欄はもうなく、作成ウィンドウはまだ出ていない
        keys('C-g');
        await until(() => echo() === t('quit'), 1500, () => `quit (${echo()})`);
        await sleep(300);
        window.FX.lastReply = '';
        keys('a');
        const area = await until(() => ta(), 14000, () => `draft (${echo()})`);
        await sleep(200);
        ok(window.FX.lastReply, 'the reply was started');
        ok($$('.compose').length === 2 && !area.value.includes('report.pdf') && !draftMode().includes('['), `the reply, without files (${draftMode()})`);
      },
    },
    {
      name: 'attach: C-g with the IME on stops waiting for the compose window',
      query: 'att=2&popdelay=5000',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        await until(() => echo() === t('draftOpening'), 3000, 'opening');
        await sleep(300);
        key('Process', { ctrlKey: true, code: 'KeyG' });
        await until(() => echo() === t('quit'), 1500, () => `quit (${echo()})`);
      },
    },
    {
      name: 'attach: a click on another mail does nothing while the compose window is opening',
      query: 'att=2&popdelay=2500',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        await until(() => echo() === t('draftOpening'), 3000, 'opening');
        const opened = window.FX.opened;
        lines()[3].click();
        await sleep(200);
        eq(window.FX.opened, opened, 'no other mail');
        ok(lines()[0].classList.contains('exm-cur'), 'the cursor stays');
      },
    },
    {
      name: 'attach: a compose window that never appears is told as such',
      query: 'att=2&popdelay=1000&nopop=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        await until(() => echo() === t('composeNotOpened'), 20000, () => `told (${echo()})`);
        ok(t('composeNotOpened') && !ta(), 'no draft');
      },
    },
    {
      name: 'attach: files are taken away or added in Gmail while a draft is kept',
      query: 'att=2',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        cc('`', area);
        await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
        $('.compose .dL').remove();
        keys('`');
        await until(() => html.classList.contains('exm-on'), 4000, 'back');
        await until(() => draftMode()?.includes(t('attachMark', '1')), 2000, () => `one left (${draftMode()})`);
        ok(!ta().value.includes('report.pdf') && ta().value.includes('memo.txt'), 'the lines');
        // 作成ウィンドウがなくなった下書きには、添付も付いていない
        setText(ta(), `${ta().value}x`);
        $('.compose').remove();
        await until(() => !draftMode().includes('['), 2000, () => `gone (${draftMode()})`);
      },
    },
    {
      name: 'attach: each mail of a thread has its own files, a broken name is shown as it is',
      query: 'att=all',
      async run() {
        keys('SPC');
        await until(() => $('.exm-part'), 3000, 'parts');
        eq($$('.exm-part').length, 3, 'a folded mail shows none');
        // 本文の中にあるものは添付ではない
        const el = window.FX.el;
        const items = $$('.thread [role=listitem]');
        $('.thread .a3s').append(el('span', { class: 'aZo' }, el('span', { class: 'aV3', text: 'inside.png' })));
        // 1 通目を開く
        const first = items.find((x) => x.querySelector('.iA'));
        first.querySelector('.iA').replaceWith(el('div', { class: 'a3s', text: 'opened' }));
        await until(() => $$('.exm-part').length === 4, 3000, () => `both (${$$('.exm-part').map((e) => e.textContent)})`);
        eq($$('.exm-part')[0].textContent, '[1 100%.txt <text/plain>]', 'first mail');
        eq($$('.exm-part')[1].textContent, '[2 report.pdf <application/pdf> 120 KB]', 'numbered through the thread');
        eq($$('.exm-message-buf .exm-hdr').filter((e) => e.textContent.startsWith('X-Gmail-Attachments')).map((e) => e.textContent.replace(/\D/g, '')).join(), '1,3', 'counts');
        ok(t('partHint') && $('.exm-part').title === t('partHint'), 'how to open');
      },
    },
    {
      name: 'attach: a long question is wrapped, not cut',
      async run() {
        const area = await newDraft(Array.from({ length: 6 }, (_, i) => `someone${i}@example.com`).join(', '));
        const el = window.FX.el;
        for (let i = 1; i <= 5; i++) $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: `quarterly report ${i}.pdf` })));
        $('#exm').style.width = '700px';
        area.focus();
        cc('c', area);
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        const box = $('.exm-echo');
        ok(box.scrollWidth <= box.clientWidth, `fits (${box.scrollWidth} / ${box.clientWidth})`);
        ok(input.getBoundingClientRect().width > 0, 'the input is seen');
      },
    },
    {
      name: 'win: attach: files that Gmail adds after the window opened are shown',
      query: 'dw=1',
      async run() {
        const area = await winDraft();
        ok(!w$('.exm-mode').textContent.includes('['), 'none');
        const el = window.FX.el;
        $('.compose').append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: 'late.pdf' })));
        const note = t('attachNote', '1', 'late.pdf');
        await until(() => w$('.exm-mode').textContent.includes(t('attachMark', '1')), 3000, 'mode line');
        cc('c', area);
        await until(() => w$('.exm-prompt')?.textContent.includes(note), 2000, 'question');
      },
    },
    ...['s', 'z', '`'].map((k) => ({
      name: `win: attach: the images are asked about (${k})`,
      query: 'dw=1&att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await winReady();
        setText(area, `${area.value}\nadded`);
        const press = () => {
          if (k !== 's') return cc(k, area);
          C('x', area);
          C('s', area);
        };
        const asked = () => w$('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1'));
        press();
        await until(asked, 5000, () => `asks (${wecho()})`);
        await wanswer('n');
        eq(wecho(), t('pushImages'), 'told');
        ok($('.compose .photo') && !composeBody().innerText.includes('added'), 'untouched');
        if (k === '`') {
          press(); // もう一度で、書き写さずに戻る
          await winClosed();
          await until(() => !html.classList.contains('exm-on'), 3000, 'Gmail screen');
          return ok($('.compose .photo'), 'kept');
        }
        press();
        await until(asked, 5000, 'asks again');
        const body = composeBody();
        await wanswer('y');
        await until(() => body.innerText.includes('added'), 5000, 'written');
      },
    })),
    {
      name: 'win: attach: a does not drop the images of a closed draft, and opens it again',
      query: 'dw=1&att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await winReady();
        setText(area, `${area.value}\nadded`);
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('pushImages'), 5000, () => `told (${echo()})`);
        window.FX.lastReply = '';
        keys('a');
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        ok((await winReady()).value.includes('added'), 'our text');
        eq(wecho(), t('pushImages'), 'told in the window');
        ok(!window.FX.lastReply && $('.compose .photo'), 'no reply, the image stays');
      },
    },
    {
      name: 'attach: nothing is asked while the body is as Gmail made it',
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setLine(area, 0, 'To: a@example.com');
        cc('c', area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        const photo = $('.compose .photo');
        answer('y');
        await until(() => window.FX.sent === 1, 5000, () => `sent (${echo()})`);
        ok(photo.closest('.Am'), 'sent with the image');
      },
    },
    {
      name: 'attach: C-c C-z asks about the images, n keeps the draft open, y closes it',
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}\nadded`);
        const asked = () => $('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1'));
        cc('z', area);
        await until(asked, 4000, 'asks');
        answer('n');
        await until(() => echo() === t('pushImages'), 2000, 'told');
        ok(ta() && !ta().readOnly && !window.FX.closed, 'still open');
        eq(document.activeElement, ta(), 'focus');
        cc('z', area);
        await until(asked, 4000, 'asks again');
        answer('y');
        await until(() => window.FX.closed === 1, 5000, 'closed');
        ok(window.FX.closedText.includes('added'), 'saved');
      },
    },
    {
      name: 'attach: ` stops once before the images are lost, then leaves without writing',
      query: 'att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await until(() => ta(), 5000, 'draft');
        setText(area, `${area.value}\nadded`);
        cc('`', area);
        await until(() => echo() === t('pushImages'), 4000, () => `told (${echo()})`);
        ok(html.classList.contains('exm-on'), 'stays');
        cc('`', area);
        await until(() => !html.classList.contains('exm-on'), 4000, 'Gmail screen');
        ok($('.compose .photo'), 'the image stays');
      },
    },
    {
      name: 'win: attach: the files are shown, and the images are asked about',
      query: 'dw=1&att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await winReady();
        const note = t('attachNote', '2', 'report.pdf (120K), memo.txt (2K)');
        ok(note.includes('memo.txt'), 'the message exists');
        ok(w$('.exm-mode').textContent.includes(t('attachMark', '2')), 'mode line');
        setText(area, `${area.value.replace(/^To:.*/, 'To: a@example.com')}\nadded`);
        const asked = () => w$('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1'));
        cc('c');
        await until(() => w$('.exm-prompt')?.textContent.includes(note), 2000, 'question');
        await wanswer('y');
        await until(asked, 4000, () => `asks (${wecho()})`);
        await wanswer('n');
        eq(wecho(), t('pushImages'), 'told');
        eq(window.FX.sent, 0, 'not sent');
        ok($('.compose .photo'), 'kept');
        cc('c');
        await wanswer('y');
        await until(asked, 4000, 'asks again');
        await wanswer('y');
        await winClosed();
        eq(window.FX.sent, 1, 'sent');
      },
    },
    {
      name: 'win: attach: text changed in Gmail and images are asked about one by one',
      query: 'dw=1&att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await winReady();
        setLine(area, 0, 'To: a@example.com');
        composeBody().append('typed in Gmail');
        cc('c');
        await wanswer('y');
        await until(() => w$('.exm-prompt')?.textContent.startsWith(t('askOverwrite')), 4000, () => `changed (${wecho()})`);
        await wanswer('y');
        await until(() => w$('.exm-prompt')?.textContent.startsWith(t('askDropImages', '1')), 4000, () => `images (${wecho()})`);
        eq(window.FX.sent, 0, 'not yet');
        ok($('.compose .photo'), 'not yet lost');
        await wanswer('y');
        await winClosed();
        eq(window.FX.sent, 1, 'sent');
      },
    },
    {
      name: 'win: attach: closing the window does not drop the images, w goes on',
      query: 'dw=1&att=1',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('f');
        const area = await winReady();
        setText(area, `${area.value}\nadded`);
        await sleep(50);
        window.FX.closeWindow();
        await until(() => echo() === t('pushImages'), 5000, () => `told (${echo()})`);
        ok($('.compose .photo') && !window.FX.closed, 'kept');
        keys('w');
        await until(() => window.FX.wins.length === 2, 5000, 'again');
        ok((await winReady()).value.includes('added'), 'our text');
        eq(wecho(), t('pushImages'), 'told in the window');
      },
    },
    {
      name: 'regression: send asks y/n and sends',
      async run() {
        const area = await newDraft();
        area.focus();
        key('c', { ctrlKey: true }, area);
        key('c', { ctrlKey: true }, area);
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        answer('y');
        await until(() => window.FX.sent === 1, 4000, 'sent');
      },
    },
    // ---- 画面の状態を使わない部品 (when.js など) を、直接呼ぶ ----
    {
      name: 'parts: content scripts load one by one in the manifest order',
      async run() {
        const w = await loadParts(); // 読み込めないファイルがあれば、ここで失敗する
        const src = await (await fetch('/ext/content.js', { cache: 'no-store' })).text();
        const uses = [...src.matchAll(/^ {2}const \{ ([^}]+) \} = (exm\w+);\r?$/gm)];
        ok(uses.length > 0, 'content.js takes its parts by name');
        for (const [, names, part] of uses) {
          for (const n of names.split(', ')) ok(w.eval(`${part}.${n}`) !== undefined, `${part}.${n} exists`);
        }
      },
    },
    {
      name: 'parts: parseWhen reads times and dates',
      async run() {
        const { parseWhen } = (await loadParts()).eval('exmWhen');
        const now = new Date(2026, 11, 31, 10, 30); // 大晦日の 10:30
        const read = (s) => {
          const r = parseWhen(s, now);
          return r && `${r.date.getFullYear()}/${r.date.getMonth() + 1}/${r.date.getDate()} ${r.time ? `${r.time.h}:${r.time.m}` : '-'}`;
        };
        for (const [text, want] of [
          ['11:00', '2026/12/31 11:0'],
          ['1100', '2026/12/31 11:0'],
          ['10:30', '2027/1/1 10:30'], // ちょうど今なら明日 (年をまたぐ)
          ['900', '2027/1/1 9:0'],
          ['12/31', '2026/12/31 -'], // 今日
          ['12/30 9:00', '2027/12/30 9:0'], // 過ぎた日は来年
          ['1/5 0900', '2027/1/5 9:0'],
          ['2026/12/1', '2026/12/1 -'], // 年を書けば、過ぎた日のまま
          ['2028-2-29 23:59', '2028/2/29 23:59'],
          ['　１／５　９：００', '2027/1/5 9:0'],
        ]) eq(read(text), want, text);
        for (const text of ['', 'abc', '24:00', '9:60', '9', '2/30', '2027/2/29', '13/1', '0/1', '12/240900', '9:00 12/24']) eq(read(text), null, `cannot read "${text}"`);
      },
    },
    {
      name: 'parts: snooze dates are written like the fields of Gmail',
      async run() {
        const { whenText, gmailDateText, gmailTimeText } = (await loadParts()).eval('exmWhen');
        const day = new Date(2027, 0, 5);
        const now = new Date();
        eq(gmailDateText(new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(now), day), 'Jan 5, 2027', 'English date');
        eq(gmailDateText(new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now), day), '2027/01/05', 'Japanese date');
        eq(gmailDateText('???', day), '2027/01/05', 'unknown date format');
        eq(gmailTimeText('8:00\u202fAM', { h: 13, m: 5 }), '1:05 PM', 'English time');
        eq(gmailTimeText('8:00', { h: 13, m: 5 }), '13:05', '24-hour time');
        eq(gmailTimeText('???', { h: 9, m: 5 }), '9:05', 'unknown time format');
        eq(whenText({ date: day, time: { h: 9, m: 5 } }, new Date(2027, 11, 31)), '1/5(Tue) 9:05', 'date and time');
        eq(whenText({ date: day, time: null }, new Date(2027, 0, 1)), '1/5(Tue)', 'date only');
        eq(whenText({ date: day, time: { h: 9, m: 5 } }, new Date(2026, 11, 31, 23, 59)), '2027/1/5(Tue) 9:05', 'next year');
        eq(whenText({ date: day, time: null }, new Date(2028, 0, 1)), '2027/1/5(Tue)', 'last year');
      },
    },
    {
      name: 'parts: cleanHtml removes what can run, and keeps the letter',
      async run() {
        const w = await loadParts();
        const { cleanHtml } = w.eval('exmHtml');
        const make = (tag, attrs = {}, ...children) => {
          const e = w.document.createElement(tag);
          for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
          e.append(...children);
          return e;
        };
        const root = make('div', { onclick: 'x()', id: 'a', class: 'letter' });
        for (const tag of ['script', 'iframe', 'object', 'embed', 'input', 'button', 'textarea', 'select', 'base', 'link', 'meta', 'style']) root.append(make(tag));
        root.append(make('form', { action: 'https://example.com/' }, make('p', { style: 'color: red' }, 'in a form')));
        eq(cleanHtml(root), root, 'returns the same element');
        eq(root.outerHTML, '<div class="letter"><p style="color: red">in a form</p></div>', 'only the letter is left');
        // 属性を 1 つ付けて、残るかどうか (アドレスは読み込まないように、画像でない要素に付ける)
        const keeps = (name, value) => cleanHtml(make('div', {}, make('a', { [name]: value }))).firstChild.hasAttribute(name);
        for (const v of ['https://example.com/', 'HTTP://example.com/', 'mailto:a@example.com', 'tel:123', 'cid:1']) ok(keeps('href', v), `href ${v}`);
        for (const v of ['javascript:x()', ' JavaScript:x()', 'data:text/html,x', 'vbscript:x', '/local', '']) ok(!keeps('href', v), `no href "${v}"`);
        for (const v of ['https://example.com/a.png', 'data:image/png;base64,AA', 'cid:1']) ok(keeps('src', v), `src ${v}`);
        for (const v of ['javascript:x()', 'data:text/html,x', 'blob:x']) for (const n of ['src', 'poster', 'background']) ok(!keeps(n, v), `no ${n} ${v}`);
        for (const n of ['onclick', 'onerror', 'srcdoc', 'ping', 'formaction', 'action', 'jsaction', 'aria-label', 'role', 'tabindex', 'contenteditable', 'xlink:href']) ok(!keeps(n, 'https://example.com/'), `no ${n}`);
        ok(keeps('srcset', 'https://example.com/w=6,q=8/a.png 1x, https://example.com/b.png 2x'), 'srcset with a comma in the address');
        for (const v of ['https://example.com/a.png 1x, javascript:x() 2x', 'https://example.com/a.png, javascript:x()', 'javascript:x()']) ok(!keeps('srcset', v), `no srcset ${v}`);
      },
    },
    {
      name: 'parts: the text of a letter, and the links of clipped mail',
      async run() {
        const w = await loadParts();
        const { htmlToText, tidyBody, fullUrl, linkify, isRich } = w.eval('exmHtml');
        const root = w.document.createElement('div');
        const add = (tag, text) => {
          const e = w.document.createElement(tag);
          e.append(text);
          root.append(e);
        };
        add('p', 'one\n   two');
        add('style', 'p { color: red }');
        add('pre', 'a  b\nc');
        eq(htmlToText(root), 'one two\n\na  b\nc', 'text of blocks');
        ok(!isRich(w.document.createElement('div')) && isRich(root), 'rich only with styles');
        eq(tidyBody('\n\na \r\n\n\n\nb\u00a0\n\n').join('|'), 'a||b', 'blank lines');
        eq(linkify('see https://example.com/a, 「https://example.com/b」').map((x) => (typeof x === 'string' ? x : `<${x.getAttribute('href')}>`)).join(''), 'see <https://example.com/a,> 「<https://example.com/b>」', 'links');
        const { origin } = location;
        eq(fullUrl('/mail/?view=lg&x=1'), `${origin}/mail/?view=lg&x=1`, 'the whole letter');
        for (const v of ['', undefined, '/mail/?view=pt', 'https://example.com/?view=lg', 'javascript:x()', 'http://']) eq(fullUrl(v), '', `not followed: ${v}`);
      },
    },
    {
      name: 'parts: addresses and dates of Gmail, and widths',
      async run() {
        const w = await loadParts();
        const { parseHash, folderName, headerDate } = w.eval('exmGmail');
        const { fit, width } = w.eval('exmDom');
        for (const [hash, want] of [
          ['', '#inbox 1 '],
          ['#inbox/p3', '#inbox 3 '],
          ['#label/Work/FMabc', '#label/Work 1 FMabc'],
          ['#search/from%3Aa/p2/FMabc', '#search/from%3Aa 2 FMabc'],
          ['#all/19b2c?compose=new', '#all 1 19b2c'],
        ]) {
          const { folder, page, thread } = parseHash(hash);
          eq(`${folder} ${page} ${thread}`, want, hash);
        }
        eq(folderName('#label/a+b%2Fc'), '%a b/c', 'label');
        eq(folderName('#label/100%'), '%100%', 'label with a bare %');
        eq(folderName('#search/x'), '?x', 'search');
        ok(headerDate('2026年12月20日(日) 9:05').startsWith('Sun, 20 Dec 2026 09:05 '), 'Japanese date');
        ok(headerDate('Sun, Dec 20, 2026 at 9:05\u202fPM').startsWith('Sun, 20 Dec 2026 21:05 '), 'English date');
        eq(headerDate('someday'), 'someday', 'unknown date');
        eq(width('aあ'), 3, 'width');
        eq(fit('aあい', 4), 'aあ ', 'a wide letter is not cut in half');
      },
    },
    {
      name: 'parts: sizes of attached files in several languages',
      async run() {
        const w = await loadParts();
        const { attachedSize } = w.eval('exmCompose');
        const chip = (text) => {
          const c = w.document.createElement('div');
          const s = w.document.createElement('span');
          s.className = 'vJ';
          s.append(text);
          c.append(s);
          return c;
        };
        const size = (...texts) => Math.round(attachedSize(texts.map(chip)) / 1024);
        eq(size('(2,930 KB)'), 2930, 'comma');
        eq(size('2 930 Ko'), 2930, 'space');
        eq(size('2.930 KB'), 2930, 'dot');
        eq(size('1,5 MB'), 1536, 'decimal comma');
        eq(size('1.5 MB', '120K'), 1656, 'sum');
        eq(size('', '???'), 0, 'unknown');
      },
    },
    // ---- 受信した添付を開く・保存する、全ヘッダと原文、* をまとめて転送 ----
    ...(() => {
      const list = [];
      const add = (name, query, run) => list.push({ name, query, run });
      const pane = () => $('.exm-message-buf');
      const parts = () => $$('.exm-part');
      const downs = () => (window.FX.downloads || []).join(); // 保存し終えた添付
      const saves = () => (window.FX.saves || []).join(); // 保存を始めた添付
      const mode = () => $$('.exm-modename').map((e) => e.textContent).join();
      const input = () => until(() => $('.exm-echo input'), 1000, 'prompt');
      // 新しいタブで開くリンクを、開かずに覚える
      const links = [];
      const catchLinks = () => {
        links.length = 0;
        HTMLAnchorElement.prototype.click = function () {
          links.push([new URL(this.href).searchParams.get('attid'), new URL(this.href).searchParams.get('disp'), this.target, this.rel.includes('noopener')].join());
        };
      };
      const open = async (k = 'SPC') => {
        catchLinks();
        keys(k);
        await until(() => $('.exm-message-buf .exm-hdr'), 3000, 'mail');
      };
      const answer = async (v) => {
        const i = await input();
        i.value = v;
        key('Enter', {}, i);
      };
      const withParts = async () => {
        await open();
        await until(() => parts().length, 3000, 'parts');
      };

      add('part: y saves the only file at once', 'att=one', async () => {
        await withParts();
        keys('y');
        await until(() => downs() === '1', 3000, () => `saved (${downs()})`);
        eq(echo(), t('savingParts', '1', 'report.pdf'), 'echo');
        eq(links.length, 0, 'no link');
      });
      add('part: files saved one after another at once are all saved', 'att=1', async () => {
        await withParts();
        keys('C-u 1 y C-u 2 y');
        await until(() => downs() === '1,2', 3000, () => `both (${downs()})`);
      });
      add('part: a page that comes instead of the file is told', 'att=one&attfail=1', async () => {
        await withParts();
        keys('y');
        await until(() => echo() === t('saveFailed', 'report.pdf'), 3000, () => `told (${echo()})`);
        ok(![...document.querySelectorAll('iframe')].some((f) => f.src.includes('view=att')), 'the frame is removed');
      });
      add('part: a link to show the file is not used to save it', 'att=one&attinline=1', async () => {
        await withParts();
        keys('y');
        await until(() => downs() === '1', 3000, () => `saved (${downs()} ${echo()})`);
      });
      add('part: an error while saving all does not block the next time', 'att=1', async () => {
        await withParts();
        const { append } = document.body;
        document.body.append = function (...nodes) {
          if (nodes[0]?.tagName !== 'IFRAME') return append.apply(this, nodes);
          delete document.body.append;
          throw new Error('test');
        };
        keys('y');
        await answer('a');
        ok(!Object.hasOwn(document.body, 'append'), 'failed once');
        await sleep(50);
        keys('y');
        await answer('a');
        await until(() => downs() === '1,2', 3000, () => `saved (${downs()} ${echo()})`);
      });
      add('part: y asks which file, a saves all one by one', 'att=1', async () => {
        await withParts();
        keys('y');
        await answer('2');
        await until(() => downs() === '2', 3000, () => `second (${downs()})`);
        keys('y');
        await answer('9');
        eq(echo(), t('noSuchPart', '9'), 'out of range');
        keys('y');
        await answer('x');
        eq(echo(), t('noSuchPart', 'x'), 'not a number');
        keys('y');
        key('g', { ctrlKey: true }, await input());
        eq(downs(), '2', 'nothing more');
        keys('y');
        await answer('a');
        await until(() => downs() === '2,1,2', 3000, () => `all (${downs()})`);
        await until(() => echo().startsWith(t('savingParts', '2', 'report.pdf, memo 10:30.txt')), 1000, () => `echo (${echo()})`);
      });
      add('part: C-g stops saving the rest', 'att=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        await until(() => saves() === '1', 1000, 'the first');
        keys('C-g');
        await sleep(1300);
        eq(downs(), '1', 'stopped');
        eq(echo(), t('quit'), 'quit');
        keys('C-u 2 y');
        await until(() => downs() === '1,2', 3000, 'can be used again');
      });
      add('part: saving all again while it is going on does not save twice', 'att=1', async () => {
        await withParts();
        const all = async () => {
          keys('y');
          await answer('a');
        };
        await all();
        await until(() => saves() === '1', 1000, 'the first');
        await all();
        eq(echo(), t('stillSaving'), 'told');
        await sleep(1700);
        eq(downs(), '1,2', 'once each');
        await all();
        await until(() => saves() === '1,2,1', 1000, 'again after the end');
        keys('C-g');
        await all();
        await sleep(1900);
        eq(downs(), '1,2,1,1,2', 'at once after C-g, and the stopped one does not go on');
      });
      add('part: one file can be saved while all are being saved', 'att=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        await until(() => saves() === '1', 1000, 'the first');
        keys('C-u 1 y');
        await until(() => downs() === '1,1,2', 3000, () => `the rest goes on (${downs()})`);
      });
      add('part: moving to another mail while saving does not stop it', 'att=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        await until(() => saves() === '1', 1000, 'the first');
        keys('n');
        await until(() => downs() === '1,2', 3000, () => `both (${downs()})`);
      });
      add('part: a file without a link is told when all are saved', 'att=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        eq(echo(), `${t('savingParts', '2', 'report.pdf, memo 10:30.txt')}  ${t('noPartUrl', '<b>odd</b>.bin')}`, 'told');
      });
      add('part: saving all when no file has a link', 'att=1&attbad=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        eq(echo(), t('noPartUrl', 'report.pdf, memo 10:30.txt, <b>odd</b>.bin'), 'told');
        eq(saves(), '', 'nothing');
      });
      add('part: the link to open a file is used to save it while the other is missing', 'att=1', async () => {
        await withParts();
        $('.aZo').removeAttribute('download_url');
        $('.thread').append(document.createElement('i'));
        await until(() => !parts()[0].textContent.includes('application/pdf'), 2000, 'read again');
        keys('C-u 1 y');
        await until(() => downs() === '1', 3000, () => `saved (${echo()})`);
      });
      add('part: an answer given after the extension was reloaded opens nothing', 'att=1', async () => {
        await withParts();
        keys('v');
        const i = await input();
        i.value = '1';
        window.FX.chrome.runtime.id = undefined;
        key('Enter', {}, i);
        eq(links.length, 0, 'not opened');
      });
      add('part: English', 'att=1&lang=en', async () => {
        await withParts();
        keys('C-u 2 y');
        eq(echo(), t('savingParts', '1', 'memo 10:30.txt'), 'saving');
        await until(() => downs() === '2', 3000, 'saved');
        keys('C-u 1 v');
        eq(links.length, 1, 'opened');
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, 'headers');
        keys(',');
        await until(() => $('.exm-raw'), 3000, 'raw');
      });
      add('part: C-u 2 y does not ask, a file without a link is refused', 'att=1', async () => {
        await withParts();
        keys('C-u 2 y');
        await until(() => downs() === '2', 3000, 'second');
        keys('C-u 3 y');
        eq(echo(), t('noPartUrl', '<b>odd</b>.bin'), 'no url');
        keys('C-u 3 v');
        eq(echo(), t('noPartUrl', '<b>odd</b>.bin'), 'no url to view');
        eq(downs(), '2', 'only one');
      });
      add('part: v opens a new tab, a is not a file', 'att=1', async () => {
        await withParts();
        keys('C-u 1 v');
        eq(links.join('|'), '1,inline,_blank,true', 'inline link');
        keys('C-u 2 v');
        eq(links[1], '2,inline,_blank,true', 'made from the saving link');
        keys('v');
        await answer('a');
        eq(echo(), t('noSuchPart', 'a'), 'not all');
        eq(saves(), '', 'nothing saved');
      });
      add('part: v shows a text file whose link in Gmail is for saving', 'att=1&attsafe=1', async () => {
        await withParts();
        eq(new URL(parts()[1].querySelector('a').href).searchParams.get('disp'), 'inline', 'line');
        keys('C-u 2 v');
        eq(links.join('|'), '2,inline,_blank,true', 'opened, not saved');
        keys('C-u 2 y');
        await until(() => downs() === '2', 3000, () => `saved (${downs()})`);
      });
      add('part: each line is a link, only to Gmail', 'att=1', async () => {
        await withParts();
        const a = parts().map((e) => e.querySelector('a'));
        ok(a[0] && a[1] && !a[2], 'links');
        eq(new URL(a[0].href).searchParams.get('disp'), 'inline', 'view');
        ok(a[0].target === '_blank' && a[0].rel.includes('noopener'), 'new tab');
      });
      add('part: a link to another site is not used', 'att=1&attbad=1&nodl=1', async () => {
        await withParts();
        ok(!$('.exm-part a'), 'no links');
        keys('C-u 1 y');
        eq(echo(), t('noPartUrl', 'report.pdf'), 'refused');
        eq(links.length, 0, 'not opened');
      });
      add('part: after ! the files can still be saved', 'att=one&nosplit=1', async () => {
        await withParts();
        keys('!');
        await until(() => !$('.thread h2, h2.hP')?.getClientRects().length, 4000, 'closed in Gmail');
        await sleep(300);
        keys('y');
        await until(() => downs() === '1', 3000, () => `saved (${downs()})`);
      });
      add('part: saving all does not take the focus from a draft begun meanwhile', 'att=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        keys('w');
        const area = await until(ta, 3000, 'draft');
        await until(() => downs() === '1,2', 3000, 'both');
        await sleep(100);
        eq(document.activeElement, area, 'focus');
      });
      add('part: the button of Gmail is not needed', 'att=1&nodl=1', async () => {
        await withParts();
        keys('y');
        await answer('a');
        await until(() => downs() === '1,2', 3000, () => `both (${downs()})`);
        eq(links.length, 0, 'no new tab');
      });
      add('part: no mail or no files', '', async () => {
        keys('y');
        eq(echo(), t('threadNotOpen'), 'no mail');
        await open();
        keys('y');
        eq(echo(), t('noParts'), 'no files');
        keys('v');
        eq(echo(), t('noParts'), 'no files to view');
      });
      add('part: files are numbered through the thread, and files added while asking do not shift them', 'att=all', async () => {
        await withParts();
        keys('y');
        const i = await input();
        const el = window.FX.el;
        $$('.thread [role=listitem]').find((x) => x.querySelector('.iA')).querySelector('.iA').replaceWith(el('div', { class: 'a3s', text: 'opened' }));
        await until(() => parts().length === 4, 3000, 'one more');
        eq(parts()[1].textContent, '[2 report.pdf <application/pdf> 120 KB]', 'numbers');
        i.value = '1';
        key('Enter', {}, i);
        await until(() => downs() === '1', 3000, () => `the file that was 1 (${downs()})`);
      });
      add('part: moving to another mail while asking saves nothing', 'att=1', async () => {
        await withParts();
        keys('y');
        const i = await input();
        lines()[1].click();
        $$('tr.zA')[1].querySelector('td.xY')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await sleep(400);
        ok(i.isConnected, 'still asking');
        i.value = '1';
        key('Enter', {}, i);
        eq(echo(), t('threadNotOpen'), 'told');
        await sleep(200);
        eq(saves(), '', 'nothing');
      });

      // ---- 全ヘッダと原文 ----
      const subject = () => $$('.exm-message-buf .exm-hdr').map((e) => e.textContent).find((x) => x.startsWith('Subject:'));
      const raw = () => $('.exm-raw');
      add('header: H shows all headers decoded, H again goes back', '', async () => {
        await open();
        const before = subject();
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, () => `headers (${echo()})`);
        const all = $$('.exm-message-buf .exm-hdr').map((e) => e.textContent);
        ok(all.includes('Subject: 会議 a=b'), `decoded (${all})`);
        ok(all.includes('From: "A <B>" <a@example.com>'), 'entities');
        ok(all.some((x) => x.startsWith('Received: from a.example.com by b.example.com;')), 'folded line');
        ok(!pane().textContent.includes('X-Not-A-Header') && $('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), 'the body is as before');
        keys('H');
        eq(subject(), before, 'back');
        const n = performance.getEntriesByType('resource').filter((e) => e.name.includes('view=om')).length;
        keys('H');
        ok(pane().textContent.includes('X-Test-Id'), 'at once');
        eq(performance.getEntriesByType('resource').filter((e) => e.name.includes('view=om')).length, n, 'not loaded again');
      });
      add('header: H tells which headers are shown', '', async () => {
        await open();
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, 'headers');
        keys('H');
        eq(echo(), t('headersShort'), 'short');
        keys('H');
        eq(echo(), t('headersAll'), 'all, without loading');
      });
      add('header: H with every mail folded tells it and changes nothing', '', async () => {
        await open();
        const bodies = $$('.thread .a3s');
        bodies.forEach((b) => (b.style.display = 'none'));
        await until(() => pane().textContent.includes(t('collapsed')) && !$('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), 3000, 'folded');
        keys('H');
        eq(echo(), t('allFolded'), 'told');
        bodies.forEach((b) => (b.style.display = ''));
        $('.thread').append(document.createElement('i')); // 画面が変わったことを知らせる
        await until(() => $('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), 3000, 'unfolded');
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, () => `the first H shows them (${echo()})`);
      });
      add('header: moving to another mail goes back to the short headers and loads nothing', '', async () => {
        await open();
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, 'headers');
        const n = performance.getEntriesByType('resource').filter((e) => e.name.includes('view=om')).length;
        keys('n');
        await until(() => subject() && !pane().textContent.includes('X-Test-Id'), 3000, 'short');
        await sleep(300);
        eq(performance.getEntriesByType('resource').filter((e) => e.name.includes('view=om')).length, n, 'no loading');
      });
      add('header: H works for every open mail of a long thread', 'msga=1', async () => {
        await open();
        const items = $$('.thread [role=listitem]');
        const last = items.at(-1);
        for (let i = 0; i < 8; i++) {
          const c = last.cloneNode(true);
          c.setAttribute('data-legacy-message-id', `extra${i}`);
          c.setAttribute('data-message-id', `#msg-a:r-9${i}`);
          last.after(c);
        }
        await until(() => $$('.exm-message-buf .exm-hdr').filter((e) => e.textContent.startsWith('Subject:')).length >= 9, 3000, 'nine');
        keys('H');
        await until(() => $$('.exm-message-buf .exm-hdr').filter((e) => e.textContent.startsWith('X-Test-Id')).length >= 9, 5000, () => `all (${echo()})`);
      });
      add('raw: , shows the original, q and , go back to the place', '', async () => {
        await open();
        keys(',');
        await until(raw, 3000, () => `raw (${echo()})`);
        ok(raw().textContent.startsWith('X-Test-Id: msg-f:'), 'from the top');
        ok(raw().textContent.includes('=?UTF-8?B?5Lya6K2w?=') && raw().textContent.includes('BODY-LINE &amp;'), 'as it is');
        ok(mode().includes('Raw'), `mode (${mode()})`);
        const opened = window.FX.opened;
        keys('Enter');
        keys('-');
        ok(raw(), 'scrolling keeps it');
        eq(window.FX.opened, opened, 'not opened again');
        keys('q');
        ok(!raw() && subject(), 'q goes back');
        ok(!$('.exm-folder-pane.exm-active, .exm-folders.exm-active'), 'not to the folders');
        keys(',');
        await until(raw, 3000, 'again');
        keys(',');
        ok(!raw() && subject(), ', goes back');
        keys(',');
        await until(raw, 3000, 'third');
        keys('n');
        await until(() => !raw() && subject(), 3000, 'n goes to the next mail');
      });
      add('raw: M goes back to the mail and changes its format', '', async () => {
        await open();
        keys(',');
        await until(raw, 3000, 'raw');
        keys('M');
        ok(!raw() && subject(), `the mail (${echo()})`);
        ok([t('formatHtml'), t('formatText')].includes(echo()), 'told');
      });
      add('raw: . goes back to the mail and loads all of it', 'clip=1', async () => {
        await open();
        keys(',');
        await until(raw, 3000, 'raw');
        keys('.');
        await until(() => echo() === t('loadingFull') + t('done'), 4000, () => `loaded (${echo()})`);
        ok(!raw() && subject(), 'the mail');
      });
      add('raw: the mode line tells which mail of the thread it is', '', async () => {
        await open();
        const n = $$('.thread [role=listitem]').length;
        ok(n > 1, 'a thread');
        keys('C-u 1 ,');
        await until(raw, 3000, 'raw');
        ok(mode().includes(`Message Raw 1/${n})`), `mode (${mode()})`);
      });
      for (const [query, why] of [['ikref=1', 'a script that only uses its name comes first'], ['noik=1&att=one&attik=1', 'it is only in the link of a file']])
        add(`raw: the key of Gmail is found when ${why}`, query, async () => {
          await open();
          if (query.includes('att=')) await until(() => parts().length, 3000, 'parts');
          keys(',');
          await until(raw, 3000, () => `raw (${echo()})`);
        });
      add('raw: parts: taking the original out of the page', '', async () => {
        const { rawText: r } = (await loadParts()).eval('exmHtml');
        eq(r('<pre class="a">x</pre><pre class="raw_message_text" id="raw_message_text">\nA: 1\r\n\r\nb</pre>c'), 'A: 1\n\nb', 'the right one');
        eq(r("<pre id='raw_message_text'>a</pre>"), 'a', 'single quotes');
        eq(r('<pre id=raw_message_text>a'), 'a', 'cut before the end');
        eq(r('<pre id="raw_message_text">&lt;&amp;lt;&gt;&quot;&#39;&#x4F1A;&#1114112;&nbsp;</pre>'), '<&lt;>"\'会&#1114112;&nbsp;', 'entities once');
        eq(r('<pre class="raw_message_text">a</pre>'), null, 'another pre');
        eq(r('<pre id="raw_message_text-2">a</pre>'), null, 'a longer id');
        eq(r('<pre id="raw_message_text-2">a</pre><pre id="raw_message_text">b</pre>'), 'b', 'after a longer id');
        eq(r('<pre id="raw_message_te'), null, 'not yet');
        eq(r(''), null, 'none');
      });
      add('raw: going to another folder clears the mode line', '', async () => {
        await open();
        keys(',');
        await until(raw, 3000, 'raw');
        location.hash = '#sent';
        $('.thread').replaceChildren();
        await until(() => !raw(), 5000, 'gone');
        ok(!mode().includes('Raw'), `mode (${mode()})`);
      });
      for (const [k, what] of [[',', raw], ['H', () => pane().textContent.includes('X-Test-Id')]])
        add(`raw: ${k} on the next mail works while the mail before is still loading`, 'om=slow', async () => {
          await open();
          const before = subject();
          keys(k);
          await sleep(50);
          keys('n');
          await until(() => subject() && subject() !== before, 800, 'next mail');
          keys(k);
          await until(what, 3000, () => `shown (${echo()})`);
          const id = $$('.thread [role=listitem]').at(-1).getAttribute('data-message-id').slice(1);
          ok(pane().textContent.includes(id), 'of the next mail');
        });
      add('raw: C-u 1 , changes the mail, the same again goes back', '', async () => {
        await open();
        const items = $$('.thread [role=listitem]').map((e) => e.getAttribute('data-message-id').slice(1));
        keys(',');
        await until(raw, 3000, 'last');
        keys('C-u 1 ,');
        await until(() => raw()?.textContent.includes(items[0]), 3000, () => `first (${echo()})`);
        ok(mode().includes(`Raw 1/${items.length})`), mode());
        keys('C-u 9 9 ,');
        eq(echo(), t('noSuchMail', '99'), 'no such mail');
        ok(raw(), 'stays');
        keys('C-u 1 ,');
        ok(!raw() && subject(), 'back');
      });
      add('raw: . on the next mail works while the mail before is still loading', 'clip=1&clipdelay=1000', async () => {
        await open();
        const before = subject();
        keys('.');
        await sleep(50);
        keys('n');
        await until(() => subject() && subject() !== before, 800, 'next mail');
        ok(pane().textContent.includes(t('clippedHint')), 'clipped');
        keys('.');
        eq(echo(), t('loadingFull'), 'started');
        await until(() => !pane().textContent.includes(t('clippedHint')), 3000, () => `all of it (${echo()})`);
        eq(echo(), t('loadingFull') + t('done'), 'told');
      });
      add('raw: E goes back to the mail', '', async () => {
        await open();
        keys(',');
        await until(raw, 3000, 'raw');
        keys('E');
        ok(!raw() && subject(), 'mail');
      });
      for (const [k, query] of [['q', ''], [',', ''], ['M', ''], ['.', '&clip=1'], ['E', '']])
        add(`raw: ${k} while another original is loading goes back to the mail and stays there`, `om=slow${query}`, async () => {
          await open();
          keys(',');
          await until(raw, 3000, 'last');
          keys('C-u 1 ,');
          await sleep(100);
          keys(k);
          ok(!raw() && subject(), 'the mail');
          ok(echo() !== t('loadingOriginal'), 'not told as loading');
          await sleep(1300);
          ok(!raw() && subject(), 'still the mail');
        });
      for (const [k, query] of [['M', ''], ['.', '&clip=1'], ['E', '']])
        add(`raw: ${k} while the original is loading stops it`, `om=slow${query}`, async () => {
          await open();
          keys(',');
          await sleep(100);
          keys(k);
          await sleep(1300);
          ok(!raw() && subject(), 'the mail');
          ok(echo() !== t('loadingOriginal'), 'not told as loading');
        });
      add('header: M while all headers are loading does not stop them', 'om=slow', async () => {
        await open();
        keys('H');
        await sleep(100);
        keys('M');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, () => `headers (${echo()})`);
      });
      for (const [k, query, msg] of [[',', 'om=slow', 'loadingOriginal'], ['.', 'clip=1&clipdelay=800', 'loadingFull']])
        add(`raw: the message of ${k} does not stay after moving to another mail`, query, async () => {
          await open();
          keys(k);
          eq(echo(), t(msg), 'loading');
          lines()[1].click(); // キーで移ると、エコー欄はいつも消える
          await sleep(100);
          eq(echo(), t(msg), 'still told while loading');
          await sleep(1500);
          ok(echo() !== t(msg), 'gone');
        });
      add('raw: . on two mails, then back to the first, shows all of the first', 'clip=1&clipdelay=4000', async () => {
        await open();
        const first = subject();
        keys('.');
        await sleep(50);
        keys('n');
        await until(() => subject() && subject() !== first, 1000, 'next mail');
        keys('.');
        await sleep(50);
        keys('p');
        await until(() => subject() === first, 1000, 'first mail');
        ok(pane().textContent.includes(t('clippedHint')), 'clipped');
        await until(() => !pane().textContent.includes(t('clippedHint')), 7000, () => `all of it (${echo()})`);
      });
      for (const [before, what] of [['', 'the short headers'], ['H', 'all headers']])
        add(`raw: H while the original is loading stops it (from ${what})`, 'om=slow', async () => {
          const all = () => pane().textContent.includes('X-Test-Id');
          await open();
          keys('H');
          await until(all, 3000, 'headers');
          if (!before) keys('H');
          eq(all(), !!before, 'before');
          keys(',');
          await sleep(100);
          keys('H');
          await sleep(1300);
          ok(!raw() && subject(), 'the mail');
          eq(all(), !before, 'H did its work');
        });
      add('raw: another original asked for while one is loading is shown instead', 'om=slow', async () => {
        await open();
        keys(',');
        await sleep(100);
        keys('C-u 1 ,');
        await until(raw, 3000, () => `raw (${echo()})`);
        ok(mode().includes('Raw 1/'), mode());
        await sleep(300);
        ok(mode().includes('Raw 1/'), mode());
      });
      add('raw: H and , asked for while the other is loading: the last one wins', 'om=slow', async () => {
        await open();
        keys('H');
        await sleep(100);
        keys(',');
        await until(raw, 3000, () => `raw (${echo()})`);
        keys('q C-u 1 ,');
        await sleep(100);
        keys('H');
        await until(() => pane().textContent.includes('Received:'), 3000, () => `headers (${echo()})`);
        await sleep(300);
        ok(!raw() && subject(), 'the mail');
      });
      add('raw: the same key again while loading does not start over', 'om=slow', async () => {
        await open();
        const n = () => performance.getEntriesByType('resource').filter((e) => e.name.includes('view=om')).length;
        const before = n();
        for (let i = 0; i < 3; i++) {
          keys(',');
          eq(echo(), t('loadingOriginal'), 'told');
          await sleep(100);
        }
        await until(raw, 3000, 'raw');
        await sleep(200);
        eq(n() - before, 1, 'read once');
      });
      add('raw: q before the original is shown stops loading', 'om=slow', async () => {
        await open();
        keys(',');
        await sleep(100);
        keys('q');
        await sleep(1300);
        ok(!raw(), 'not shown');
      });
      add('raw: . again goes back from the original that was shown while all of the mail was loading', 'clip=1&clipdelay=1500', async () => {
        await open();
        keys('. ,');
        await until(raw, 1000, 'raw');
        keys('.');
        ok(!raw() && subject(), 'the mail');
        eq(echo(), t('loadingFull'), 'told');
        await until(() => !pane().textContent.includes(t('clippedHint')), 4000, () => `all of it (${echo()})`);
      });
      add('raw: . finishing while the list of keys is shown keeps the list', 'clip=1&clipdelay=600', async () => {
        await open();
        keys('. ?');
        await sleep(1300);
        ok(mode().includes('Help'), mode());
        keys('Enter');
        await until(() => subject() && !pane().textContent.includes(t('clippedHint')), 2000, 'all of the mail after the list');
      });
      add('raw: . in the list of keys goes back to the mail and loads all of it', 'clip=1&clipdelay=600', async () => {
        await open();
        keys('?');
        ok(mode().includes('Help'), mode());
        keys('.');
        ok(subject() && !mode().includes('Help'), 'the mail');
        ok($('.exm-summary-buf .exm-shown'), 'its line is marked as shown');
        await until(() => !pane().textContent.includes(t('clippedHint')), 3000, () => `all of it (${echo()})`);
      });
      for (const [k, what] of [['.', 'loads all of the mail'], ['M', 'changes the format']])
        add(`raw: ${k} in the list of keys opened over the original ${what} and does not go back to the original`, 'clip=1&clipdelay=300', async () => {
          await open();
          keys(',');
          await until(raw, 3000, 'raw');
          keys(`? ${k}`);
          if (k === 'M') keys('Enter');
          else await until(() => subject() && !pane().textContent.includes(t('clippedHint')), 3000, () => `all of it (${echo()})`);
          await until(() => subject(), 2000, 'the mail');
          ok(!raw(), 'not the original');
        });
      add('raw: C-g stops loading all of a mail, and . can be used again', 'clip=1&clipdelay=600', async () => {
        await open();
        keys('.');
        await sleep(100);
        keys('C-g');
        await sleep(1000);
        ok(pane().textContent.includes(t('clippedHint')), 'still clipped');
        eq(echo(), t('quit'), 'quit');
        keys('.');
        await until(() => !pane().textContent.includes(t('clippedHint')), 3000, () => `all of it (${echo()})`);
      });
      add('raw: the message of . stays when the mail moved to is still loading', 'clip=1&clipdelay=2500', async () => {
        await open();
        const before = subject();
        keys('.');
        const at = performance.now();
        lines()[1].click();
        await until(() => subject() && subject() !== before, 2000, 'next mail');
        const till = (ms) => sleep(at + ms - performance.now()); // 1 つ目は 2500 で済み、2 つ目は早くて 3500
        await till(1000);
        keys('.');
        await till(3000);
        eq(echo(), t('loadingFull'), 'the first is over, the second is not');
        await until(() => echo() === t('loadingFull') + t('done'), 3000, () => `the second (${echo()})`);
      });
      add('raw: the left edge is the same as the text', 'om=big', async () => {
        await open();
        keys(',');
        await until(raw, 8000, 'raw');
        eq(getComputedStyle(raw()).paddingLeft, getComputedStyle($('.exm-message-buf .exm-dim')).paddingLeft, 'padding');
      });
      // 欄の中の行は、どれも同じ左端から始まる (余白の指定が漏れた種類の行があると、そこだけずれる)
      const edges = (buf) =>
        [...buf.children].map((e) => {
          const c = getComputedStyle(e);
          const card = e.matches('.exm-html'); // HTML メールは、文字ではなく紙の端をそろえる (ch の幅がフォントで違うので、1 ピクセルまで)
          return [e.className, Math.round((e.getBoundingClientRect().left + (card ? 0 : parseFloat(c.paddingLeft)) - buf.getBoundingClientRect().left) * 10) / 10, card ? 1 : 0.2];
        });
      const aligned = (label, buf = pane()) => {
        const want = Math.round(parseFloat(getComputedStyle($('.exm-mode')).paddingLeft) * 10) / 10; // モード行と同じ
        const all = edges(buf);
        ok(want > 0 && all.length, `${label}: something to see`);
        eq(all.filter(([, x, gap]) => Math.abs(x - want) > gap).map(([c, x]) => `${c} ${x}`).join(', '), '', `${label} (${want})`);
        return new Set(all.flatMap(([c]) => c.split(' ')));
      };
      add('look: every line starts at the same left edge', 'att=1&clip=1&rcpt=cc', async () => {
        aligned('waiting or empty message');
        aligned('folders', $('.exm-folder-buf'));
        aligned('summary', $('.exm-summary-buf'));
        await open();
        await until(() => $('.exm-part'), 3000, 'parts');
        const seen = aligned('message');
        for (const c of ['exm-hdr', 'exm-text', 'exm-quote', 'exm-sep', 'exm-blank', 'exm-dim', 'exm-part']) ok(seen.has(c), `${c} is shown`);
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, 'headers');
        aligned('all headers');
        keys(',');
        await until(raw, 3000, 'raw');
        aligned('raw');
        keys('q ?');
        await until(() => $('.exm-help-key'), 3000, 'help');
        aligned('help');
        keys('q');
        lines().find((l) => l.textContent.includes('週報')).click();
        await until(() => $('.exm-message-buf .exm-html'), 3000, 'html');
        aligned('html');
      });
      add('look: the completions start at the same left edge', '', async () => {
        keys('w');
        const area = await until(ta, 3000, 'draft');
        area.setSelectionRange(0, 0);
        key('Tab', {}, area);
        await until(() => $('.exm-summary-buf [data-ci]'), 3000, () => `completions (${echo()})`);
        aligned('completions', $('.exm-summary-buf'));
      });
      add('look: a long name of a file is folded, not cut or scrolled', 'att=1', async () => {
        await open();
        await until(() => $('.exm-part'), 3000, 'parts');
        const name = `${'long_name_'.repeat(40)}  end.pdf`;
        const chip = $('.aZo');
        chip.setAttribute('download_url', chip.getAttribute('download_url').replace('report.pdf', encodeURIComponent(name)));
        chip.querySelector('.aV3').textContent = name;
        $('.thread').append(document.createElement('i'));
        await until(() => $('.exm-part').textContent.includes('long_name_'), 2000, 'read again');
        const line = $('.exm-part');
        ok(line.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(line).lineHeight), 'folded');
        ok(pane().scrollWidth <= pane().clientWidth, `no sideways scrolling (${pane().scrollWidth} ${pane().clientWidth})`);
        eq(getComputedStyle(line).whiteSpace, getComputedStyle($('.exm-message-buf .exm-text')).whiteSpace, 'spaces are kept like the text');
      });
      add('header: parts: people in the body are not recipients', '', async () => {
        const g = (await loadParts()).eval('exmGmail');
        const el = window.FX.el;
        const li = el('div', {}, el('span', { class: 'g2', email: 'a@example.com' }), el('table', {}, el('tr', { class: 'ajv' }, el('td', { text: 'To:' }), el('td', {}, el('span', { email: 'a@example.com' })))),
          el('div', { class: 'a3s' }, el('span', { class: 'g2', email: 'x@example.com' }), el('table', {}, el('tr', { class: 'ajv' }, el('td', { text: 'Bcc:' }), el('td', {}, el('span', { email: 'x@example.com' }))))));
        eq(g.recipientEls(li).map(g.mailOf).join(), 'a@example.com', 'recipients');
        const r = g.readRecipients(li);
        eq([...r.to].join() + '/' + [...r.bcc].join(), 'a@example.com/', 'details');
      });
      add('raw: H then , then q keeps all headers', '', async () => {
        await open();
        keys('H');
        await until(() => pane().textContent.includes('X-Test-Id'), 3000, 'headers');
        keys(',');
        await until(raw, 3000, 'raw');
        keys('q');
        ok(!raw() && $$('.exm-message-buf .exm-hdr').some((e) => e.textContent.startsWith('X-Test-Id')), 'headers');
      });
      add('raw: C-u 1 , shows the first mail of the thread', '', async () => {
        await open();
        const want = $('.thread [role=listitem]').getAttribute('data-message-id').slice(1);
        keys('C-u 1 ,');
        await until(raw, 3000, () => `raw (${echo()})`);
        ok(raw().textContent.startsWith(`X-Test-Id: ${want}\n`), 'first');
        keys('q C-u 9 9 ,');
        eq(echo(), t('noSuchMail', '99'), 'no such mail');
      });
      for (const om of ['big', 'huge'])
        add(`raw: a long original is cut (${om})`, `om=${om}`, async () => {
          await open();
          keys(',');
          await until(raw, 8000, () => `raw (${echo()})`);
          ok(raw().textContent.length <= 1000000, 'cut');
          ok(pane().textContent.includes(t('rawCut')), 'told');
          keys('q H');
          await until(() => pane().textContent.includes('X-Test-Id'), 3000, 'headers of a long mail');
        });
      for (const [om, why] of [['nopre', 'nopre'], ['fail', 'fail']])
        add(`raw: tells when the original cannot be read (${why})`, `om=${om}`, async () => {
          await open();
          const before = pane().textContent;
          for (const k of [',', 'H']) {
            keys(k);
            await until(() => echo() === t('originalFailed'), 3000, () => `${k} (${echo()})`);
            eq(pane().textContent, before, 'as before');
          }
        });
      add('raw: without the key of Gmail nothing is loaded', 'noik=1', async () => {
        await open();
        const a = document.createElement('a');
        a.href = '/mail/u/0/?ik=0123456789&view=x';
        $('.thread .a3s').append(a);
        keys(',');
        eq(echo(), t('noOriginal'), 'told');
        keys('H');
        eq(echo(), t('noOriginal'), 'told for H');
      });
      add('raw: C-g stops loading', 'om=slow', async () => {
        await open();
        keys(',');
        await sleep(100);
        keys('C-g');
        await sleep(1200);
        ok(!raw(), 'not shown');
        eq(echo(), t('quit'), 'quit');
        keys(',');
        await until(raw, 3000, 'can be used again');
      });
      add('raw: a draft or a list of keys opened while loading is not replaced', 'om=slow', async () => {
        await open();
        keys(', w');
        await until(() => ta(), 3000, 'draft');
        await sleep(1200);
        ok(ta()?.isConnected && !raw(), 'the draft stays');
      });
      add('raw: another mail opened while loading is not replaced', 'om=slow', async () => {
        await open();
        keys(',');
        await sleep(100);
        keys('n');
        await sleep(1400);
        ok(!raw() && subject(), 'the next mail');
      });
      add('header: parts: encoded words and broken ones', '', async () => {
        const { decodeWords: d, parseHeaders: p } = (await loadParts()).eval('exmHtml');
        const b = (bytes) => btoa(String.fromCharCode(...bytes));
        eq(d('a =?utf-8?q?b_=63?= d'), 'a b c d', 'Q');
        eq(d(`=?UTF-8?B?${b([0xe4, 0xbc])}?=\n =?UTF-8?B?${b([0x9a])}?=`), '会', 'split in a character');
        eq(d('=?ISO-2022-JP?B?GyRCMnE1RBsoQg==?='), '会議', 'JIS');
        eq(d('=?ISO-2022-JP?B?GyRCMnE1RBsoQg==?= =?ISO-2022-JP?B?GyRCMnE1RBsoQg==?='), '会議会議', 'JIS twice');
        eq(d('=?x-unknown?B?YWJj?='), '=?x-unknown?B?YWJj?=', 'unknown');
        eq(d('=?x-unknown?B?YWJj?= =?utf-8?Q?b_c?=  =?utf-8?Q?d?='), '=?x-unknown?B?YWJj?= b cd', 'only the unknown one is left');
        eq(d('=?utf-8?Q?a?= =?UTF-8?B?%%%?= =?iso-8859-1?Q?b?='), 'a =?UTF-8?B?%%%?= b', 'only the broken one is left');
        eq(d('=?UTF-8?B?%%%?='), '=?UTF-8?B?%%%?=', 'broken');
        eq(d('=?UTF-8*ja?Q?a?='), 'a', 'with a language');
        const long = Array(8000).fill(`=?UTF-8?B?${b(new Array(45).fill(97))}?=`).join('\n ');
        ok(d(long) === 'a'.repeat(8000 * 45), 'very long');
        eq(d('=?UTF-8?Q?a=0AFrom:_x=E2=80=AEy?='), 'a From: x y', 'no new lines or direction marks');
        const h = p('A: 1\n\t2\nB: x\r\n\r\nC: 3');
        eq(JSON.stringify(h), '[["A","1 2"],["B","x"]]', 'headers');
        eq(JSON.stringify(p('')), '[]', 'none');
      });

      // ---- m f ----
      const fwd = () => (window.FX.forwarded || []).join('|');
      const stars = () => $$('.exm-m-t').length;
      const checked = () => $$('tr.zA [role=checkbox][aria-checked=true]').length;
      const eml = () => $$('.compose[data-eml]').length;
      add('mf: forwards the * lines in one draft', '', async () => {
        const ids = $$('tr.zA').slice(0, 2).map((r) => r.dataset.id);
        keys('* * d');
        keys('m f');
        await until(ta, 8000, () => `draft (${echo()})`);
        eq(fwd(), ids.join(), 'both');
        ok(ta().value.startsWith('To: ') && ta().value.includes(`${ids[0]}.eml`) && ta().value.includes(`${ids[1]}.eml`), 'files');
        eq(stars(), 0, 'no * left');
        eq($$('.exm-m-d').length, 1, 'd stays');
        eq(checked(), 0, 'nothing checked');
        ok(!html.classList.contains('exm-driving') && !$('.mock-more'), 'menus');
      });
      add('mf: English, one line', 'lang=en', async () => {
        keys('* m f');
        await until(ta, 8000, () => `draft (${echo()})`);
        eq(eml(), 1, 'compose');
      });
      add('mf: works while a mail is open without the split view, and comes back to it', 'nosplit=1', async () => {
        await open();
        keys('*'); // 印を付けると、次のメールを出す
        await sleep(400);
        const hash = location.hash;
        ok(hash.includes('/') && !$('tr.zA')?.getClientRects().length, 'the list is hidden');
        keys('m f');
        await until(ta, 9000, () => `draft (${echo()})`);
        await until(() => location.hash === hash, 2000, () => `back to the mail (${hash} ${location.hash})`);
        eq(eml(), 1, 'compose');
        eq(stars(), 0, 'no *');
      });
      add('mf: opens the window for drafts', 'dw=1', async () => {
        keys('* * m f');
        const area = await winReady();
        ok(area.value.includes('.eml'), 'files');
      });
      add('mf: nothing marked', '', async () => {
        keys('m f');
        eq(echo(), t('noTargets'), 'told');
        ok(!$('.compose') && !fwd(), 'nothing');
      });
      add('mf: a * line that is not in the list stops it', '', async () => {
        keys('* *');
        $$('tr.zA')[0].remove();
        keys('m f');
        await until(() => echo() === t('targetsHidden', '1'), 3000, () => `told (${echo()})`);
        ok(!fwd(), 'nothing');
        await sleep(50);
        keys('m f');
        await until(ta, 8000, () => `the rest (${echo()} ${stars()} ${fwd()})`);
        ok(!fwd().includes(','), 'one');
      });
      add('mf: no * line is in the list any more', '', async () => {
        keys('*');
        $$('tr.zA')[0].remove();
        keys('m f');
        await until(() => echo() === t('targetsGone'), 3000, () => `told (${echo()})`);
        ok(!fwd(), 'nothing');
      });
      add('mf: without the item nothing is opened and * stays', 'nofwd=1', async () => {
        keys('* m f');
        await until(() => echo() === t('noForwardItem'), 6000, () => `told (${echo()})`);
        eq(stars(), 1, '* stays');
        eq(checked(), 0, 'nothing checked');
        ok(!$('.mock-more') && !html.classList.contains('exm-drafting'), 'closed');
      });
      add('mf: an error of Gmail is shown at once', 'fwdalert=1', async () => {
        keys('* m f');
        await until(() => echo().includes('TOO-LARGE'), 4000, () => `told (${echo()})`);
        ok(!html.classList.contains('exm-driving'), 'the dialog can be seen');
        eq(stars(), 1, '* stays');
        await sleep(300);
        const button = $('[role=alertdialog] button');
        eq(document.activeElement, button, 'the dialog keeps the focus');
        ok(!key('Enter', {}, button).defaultPrevented, 'and its keys');
      });
      add('mf: a dialog that takes the focus late keeps it', 'fwdalert=late', async () => {
        keys('* m f');
        await until(() => echo().includes('TOO-LARGE'), 4000, () => `told (${echo()})`);
        await sleep(300);
        eq(document.activeElement, $('[role=alertdialog] button'), 'the dialog keeps the focus');
      });
      add('mf: C-g stops waiting, and a compose window that comes late is not taken for a new mail', 'fwddelay=2500', async () => {
        keys('* m f');
        await until(fwd, 4000, 'pressed');
        await sleep(200);
        keys('C-g');
        await until(() => echo() === t('quit'), 1500, () => `quit (${echo()})`);
        eq(stars(), 1, '* stays');
        await sleep(200);
        keys('w');
        await until(ta, 9000, () => `draft (${echo()})`);
        ok(!ta().value.includes('.eml'), 'a new mail');
        eq($$('.compose').length, 2, 'the late one is left in Gmail');
      });
      add('mf: rows that were checked are not forwarded', '', async () => {
        const box = $$('tr.zA')[4].querySelector('[role=checkbox]');
        for (const type of ['mousedown', 'mouseup', 'click']) box.dispatchEvent(new MouseEvent(type, { bubbles: true }));
        const id = $$('tr.zA')[0].dataset.id;
        keys('* m f');
        await until(ta, 8000, 'draft');
        eq(fwd(), id, 'only the * line');
      });
      add('mf: a More menu that stays open is used', 'moredeaf=1', async () => {
        // ほかの行をチェックして「その他」を開いたままにしておく
        const press = (e) => { for (const type of ['mousedown', 'mouseup', 'click']) e.dispatchEvent(new MouseEvent(type, { bubbles: true })); };
        press($$('tr.zA')[4].querySelector('[role=checkbox]'));
        press($('.G-atb .nf'));
        const menu = $('.mock-more');
        ok(menu, 'open before');
        let opened = 0;
        new MutationObserver((l) => l.forEach((m) => (opened += [...m.addedNodes].filter((n) => n === menu).length))).observe(document.body, { childList: true });
        const id = $$('tr.zA')[0].dataset.id;
        keys('* m f');
        await until(ta, 8000, () => `draft (${echo()})`);
        eq(opened, 0, 'not opened again');
        eq(fwd(), id, 'only the * line');
      });
      add('mf: without the draft buffer the compose window of Gmail gets the focus', 'nobuf=1', async () => {
        keys('* m f');
        await until(eml, 8000, 'compose');
        await until(() => $('.compose').contains(document.activeElement), 3000, () => `focus (${document.activeElement.className})`);
        eq(stars(), 0, 'no *');
        eq(echo(), '', 'nothing about C-g is left');
      });
      return list;
    })(),
  ];

  window.__cases = cases;
  window.__run = async (name) => {
    const c = cases.find((x) => x.name === name);
    try {
      await until(() => window.__ready, 5000, 'fixture');
      await c.run();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  };
})();
