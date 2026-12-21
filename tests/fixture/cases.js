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
  const tmarks = () => $$('.exm-summary-buf .exm-tmark').map((e) => e.textContent);

  // 下書きの Emacs 風の編集: 中身を text にして、| の位置にカーソルを置く
  const SEP = '--text follows this line--';
  const HEAD = `To: a@example.com\nSubject: hi\n${SEP}\n`;
  async function editDraft(text) {
    const area = await newDraft();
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
  const replaceAll = (area, text) => document.execCommand(text ? 'insertText' : 'delete', false, text);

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
      name: 'focus: N and P move in the folder pane like n and p',
      async run() {
        keys('Tab');
        const cur = () => $('.exm-folder-buf .exm-cur')?.dataset.i;
        const a = cur();
        keys('N');
        ok(cur() !== a, 'N should move the folder cursor');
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
        keys('d d');
        $$('.exm-folder-buf [data-i]')[3].click();
        await until(() => $('.exm-echo input'), 2000, 'question');
        answer('y');
        await sleep(100);
        key('g', { ctrlKey: true });
        await sleep(1500);
        eq(location.hash, '', 'hash');
        eq(echo(), t('quit'), 'echo');
        ok($$('.exm-summary-buf .exm-tmark').some((e) => e.textContent === 'd'), 'remaining mark kept');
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
      name: 'marks: archive is refused outside the inbox',
      async run() {
        location.hash = '#all';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%all'), 2000, 'list');
        keys('e');
        eq(echo(), t('archiveInboxOnly'), 'echo');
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
    {
      name: 'reply: C-u a replies to all',
      async run() {
        keys('SPC');
        await sleep(300);
        key('u', { ctrlKey: true });
        keys('a');
        await until(() => ta(), 5000, 'draft');
        eq(window.FX.lastReply, window.FX.lang === 'ja' ? '全員に返信' : 'Reply all', 'button');
      },
    },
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
      name: 'snooze: refused outside the inbox',
      async run() {
        location.hash = '#all';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%all'), 2000, 'list');
        keys('z');
        eq(echo(), t('snoozeInboxOnly'), 'echo');
        ok(!$('.exm-echo input'), 'no prompt');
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
      name: 'marks: z and e in the trash say they work only in the inbox',
      async run() {
        location.hash = '#trash';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%trash'), 2000, 'list');
        keys('z');
        eq(echo(), t('snoozeInboxOnly'), 'z');
        keys('e');
        eq(echo(), t('archiveInboxOnly'), 'e');
        keys('d');
        eq(echo(), t('cannotMarkHere', '%trash'), 'd');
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
        eq(chipsOf(document, 'help_move'), 'j|k|n|p|↑|↓|C-n|C-p', 'move');
        eq(chipsOf(document, 'help_scroll'), 'Space|C-v|Backspace|S-Space|<|>', 'scroll');
        eq(chipsOf(document, 'help_reply'), 'a|A|C-u a|f', 'reply');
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
    // 割り当てのない Ctrl キーも、ブラウザの画面を開くものは止める (C-w / C-n は専用ウィンドウで、ウィンドウを閉じる・開く)。
    // 割り当てのあるもの (サマリの C-u C-p C-n、下書きの C-u C-p C-o C-d C-w C-n C-j) は、それぞれのコマンドになる
    ...['u', 's', 'p', 'o', 'd', 'h', 'j', 'w', 'n'].map((k) => ({
      name: `keys: C-${k} does not reach the browser (summary and draft)`,
      async run() {
        const e1 = key(k, { ctrlKey: true, code: `Key${k.toUpperCase()}` });
        ok(e1.defaultPrevented, 'summary');
        if (!'upn'.includes(k)) eq(echo(), t('undefinedKey', `C-${k}`), 'echo');
        key('g', { ctrlKey: true });
        const area = await newDraft();
        const e2 = key(k, { ctrlKey: true, code: `Key${k.toUpperCase()}` }, area);
        ok(e2.defaultPrevented, 'draft');
        if (!'upodwnj'.includes(k)) eq(echo(), t('undefinedKey', `C-${k}`), 'draft echo');
      },
    })),
    {
      name: 'keys: editing keys in the draft still work (C-c C-v C-z are not blocked)',
      async run() {
        const area = await newDraft();
        for (const k of ['v', 'z']) ok(!key(k, { ctrlKey: true }, area).defaultPrevented, `C-${k}`);
      },
    },

    // ---------- 下書きの Emacs 風の編集 (edit-keys.js) ----------
    {
      name: 'edit: C-a C-e go to the ends of the logical line, C-f C-b move by a character',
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
      async run() {
        const area = await editDraft(`${HEAD}ab|c\ndef\nghi`);
        const b = HEAD.length;
        C('n', area);
        eq(area.selectionStart, b + 6, 'C-n');
        C('p', area);
        eq(area.selectionStart, b + 2, 'C-p');
        M('>', area, { shiftKey: true, code: 'Period' });
        eq(area.selectionStart, area.value.length, 'M->');
        eq(echo(), t('markSet'), 'M-> sets the mark');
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
      async run() {
        const area = await editDraft(`${HEAD}abc|`);
        key('¯', { altKey: true, shiftKey: true, code: 'Comma' }, area);
        eq(area.selectionStart, 0, 'M-<');
      },
    },
    {
      name: 'edit: C-SPC then moves extend the region, C-g clears it, typing does not replace it',
      async run() {
        const area = await editDraft(`${HEAD}|abcdef`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        eq(echo(), t('markSet'), 'mark set');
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
        eq(echo(), t('markDeactivated'), 'second C-SPC');
        eq(at(area), JSON.stringify([b + 7, b + 7]), 'no region');
        ok(!key('ArrowLeft', {}, area).defaultPrevented, 'arrows are the browser\'s again');
      },
    },
    {
      name: 'edit: C-k kills to the end of the line, C-k C-k joins, C-y yanks it back',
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
        eq(echo(), t('endOfBuffer'), 'C-k at the end');
        area.setSelectionRange(b, b);
        C('y', area);
        ok(area.value.slice(b).startsWith('\n  \ndef'), 'C-k at the end did not add an empty kill');
      },
    },
    {
      name: 'edit: C-u 2 C-k, C-u 3 C-f, C-u 4 a',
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
      async run() {
        const area = await editDraft(`${HEAD}|one two`);
        const b = HEAD.length;
        C('w', area);
        eq(echo(), t('noMark'), 'no mark');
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
      async run() {
        const area = await editDraft(`${HEAD}ab|cd`);
        const b = HEAD.length;
        key(' ', { ctrlKey: true }, area);
        key('g', { ctrlKey: true }, area);
        area.setSelectionRange(b, b);
        document.execCommand('insertText', false, 'XYZ');
        C('e', area);
        key('x', { ctrlKey: true }, area);
        key('x', { ctrlKey: true }, area);
        eq(area.selectionStart, b + 5, 'mark after the insert');
      },
    },
    {
      name: 'edit: kills and yanks that would break the separator are refused',
      async run() {
        const area = await editDraft(`To: a@example.com\nSubject: hi|\n${SEP}\nbody`);
        const before = area.value;
        C('k', area);
        eq(echo(), t('readOnly'), 'C-k into the separator');
        eq(area.value, before, 'unchanged');
        key(' ', { ctrlKey: true }, area);
        C('n', area);
        C('n', area);
        C('w', area);
        eq(echo(), t('readOnly'), 'C-w over the separator');
        eq(area.value, before, 'unchanged');
        C('y', area);
        eq(echo(), t('killRingEmpty'), 'nothing was killed');
        const s = before.indexOf(SEP) + 4;
        area.setSelectionRange(b0(area), b0(area));
        M('d', area, { code: 'KeyD' });
        area.setSelectionRange(s, s);
        C('y', area);
        eq(echo(), t('readOnly'), 'C-y inside the separator');
        C('d', area);
        eq(echo(), t('readOnly'), 'C-d inside the separator');
        eq(area.value, before.replace('body', ''), 'only M-d deleted');
      },
    },
    {
      name: 'edit: C-y with a region shown puts the text at point and keeps the region text',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        const b = HEAD.length;
        C('k', area);
        document.execCommand('insertText', false, 'xyz');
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
        eq(echo(), t('endOfBuffer'), 'C-d at the end');
      },
    },
    {
      name: 'edit: C-x h selects all, then C-x C-s is still a prefix (not the browser cut)',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        key('x', { ctrlKey: true }, area);
        key('h', {}, area);
        eq(at(area), JSON.stringify([0, area.value.length]), 'all');
        const e = key('x', { ctrlKey: true }, area);
        ok(e.defaultPrevented, 'C-x is ours while the mark is shown');
        eq(echo(), 'C-x-', 'prefix');
        key('g', { ctrlKey: true }, area);
        // マウスで選んだときは、今までどおりブラウザの切り取り
        area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        area.setSelectionRange(0, 3);
        ok(!key('x', { ctrlKey: true }, area).defaultPrevented, 'C-x cuts a mouse selection');
      },
    },
    {
      name: 'edit: C-e with Japanese input on (Process) still moves',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        key('Process', { ctrlKey: true, code: 'KeyE' }, area);
        eq(area.selectionStart, area.value.length, 'C-e');
      },
    },
    {
      name: 'edit: M-> scrolls the draft to the cursor',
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
      name: 'edit: text copied in the page goes to the kill ring',
      async run() {
        keys('SPC');
        await until(() => $('.exm-message-buf .exm-text'), 3000, 'message');
        const node = $('.exm-message-buf .exm-text');
        const r = document.createRange();
        r.selectNodeContents(node);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        const text = String(getSelection());
        document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true }));
        const area = await editDraft(`${HEAD}|`);
        C('y', area);
        eq(area.value.slice(HEAD.length), text, 'yanked the copied text');
      },
    },
    {
      name: 'edit: C-c w asks to move the tab to its own window',
      async run() {
        const fake = window.FX.chrome.runtime;
        const orig = fake.sendMessage;
        fake.sendMessage = (m) => {
          window.FX.messages.push(m);
          return Promise.resolve(m.type === 'exm-own-window' ? 'popup' : undefined);
        };
        try {
          const area = await editDraft(`${HEAD}|`);
          key('c', { ctrlKey: true }, area);
          key('w', {}, area);
          await until(() => echo() === t('ownWindowOn'), 2000, 'moved');
          ok(window.FX.messages.some((m) => m.type === 'exm-own-window'), 'message sent');
          eq(document.activeElement, area, 'focus back in the draft');
          fake.sendMessage = orig;
          key('c', { ctrlKey: true }, area);
          key('w', {}, area);
          await until(() => echo() === t('ownWindowFailed'), 2000, 'failure shown');
        } finally {
          fake.sendMessage = orig;
        }
      },
    },
    {
      name: 'edit: C-x C-x needs a mark, C-@ sets it, C-_ and C-x u undo',
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        const b = HEAD.length;
        key('x', { ctrlKey: true }, area);
        key('x', { ctrlKey: true }, area);
        eq(echo(), t('noMark'), 'no mark yet');
        key('@', { ctrlKey: true, shiftKey: true, code: 'Digit2' }, area);
        eq(echo(), t('markSet'), 'C-@');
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
      async run() {
        const area = await editDraft(`${HEAD}|abc`);
        key('Process', { ctrlKey: true, code: 'Space' }, area);
        eq(echo(), t('markSet'), 'mark set');
        C('f', area);
        eq(area.selectionEnd - area.selectionStart, 1, 'region');
      },
    },
    {
      name: 'edit: Alt+Shift+, on a layout where it types ; is not M-<',
      async run() {
        const area = await editDraft(`${HEAD}abc|`);
        const p = area.selectionStart;
        key(';', { altKey: true, shiftKey: true, code: 'Comma' }, area);
        eq(area.selectionStart, p, 'did not move');
      },
    },
    {
      name: 'edit: C-n with the mark shown extends the region',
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
      name: 'edit: text cut in the page goes to the kill ring, password fields do not',
      async run() {
        const pw = document.createElement('input');
        pw.type = 'password';
        pw.value = 'secret';
        document.body.append(pw);
        pw.setSelectionRange(0, 6);
        pw.dispatchEvent(new ClipboardEvent('cut', { bubbles: true }));
        const area = await editDraft(`${HEAD}|`);
        C('y', area);
        eq(echo(), t('killRingEmpty'), 'password not taken');
        area.value = `${HEAD}cut me`;
        area.dispatchEvent(new Event('input'));
        area.setSelectionRange(HEAD.length, HEAD.length + 3);
        area.dispatchEvent(new ClipboardEvent('cut', { bubbles: true }));
        area.setSelectionRange(area.value.length, area.value.length);
        C('y', area);
        ok(area.value.endsWith('cut mecut'), 'cut text yanked');
      },
    },
    {
      name: 'edit: kills chain only after kills that killed',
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
        eq(echo(), t('endOfBuffer'), 'refused');
        M('Backspace', area);
        eq(area.value.slice(b), '', 'all killed');
        C('y', area);
        eq(area.value.slice(b), 'ab ', 'not joined to the kill before the refused one');
      },
    },
    {
      name: 'edit: M-DEL kills the word before (joined in front), C-j breaks the line',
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
      async run() {
        const area = await editDraft(`${HEAD}|aa bb`);
        const b = HEAD.length;
        M('y', area, { code: 'KeyY' });
        eq(echo(), t('notYank'), 'M-y needs a C-y first');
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
      name: 'edit: moving does not touch the page outside the overlay (no Gmail re-read)',
      async run() {
        const area = await editDraft(`${HEAD}|${'line\n'.repeat(50)}`);
        const seen = [];
        const mo = new MutationObserver((ms) => seen.push(...ms.filter((m) => !$('#exm')?.contains(m.target))));
        mo.observe(document.body, { childList: true, subtree: true });
        for (let i = 0; i < 5; i++) C('n', area);
        M('>', area, { shiftKey: true, code: 'Period' });
        await sleep(50);
        mo.disconnect();
        eq(seen.length, 0, 'changes outside the overlay');
      },
    },
    {
      name: 'edit: the minibuffer takes C-a C-e C-k C-y and stops C-w',
      async run() {
        keys('/');
        const input = await until(() => $('.exm-echo input'), 2000, 'prompt');
        input.value = 'abc';
        input.setSelectionRange(3, 3);
        const k2 = (k, o = {}) => key(k, { code: keyCode(k), ...o }, input);
        k2('a', { ctrlKey: true });
        eq(input.selectionStart, 0, 'C-a');
        k2('e', { ctrlKey: true });
        eq(input.selectionStart, 3, 'C-e');
        k2('b', { ctrlKey: true });
        k2('k', { ctrlKey: true });
        eq(input.value, 'ab', 'C-k');
        k2('y', { ctrlKey: true });
        eq(input.value, 'abc', 'C-y gives the last kill (c)');
        k2('e', { ctrlKey: true });
        k2('k', { ctrlKey: true });
        k2('d', { ctrlKey: true });
        eq(input.value, 'abc', 'C-k and C-d at the end change nothing');
        ok(k2('w', { ctrlKey: true }).defaultPrevented, 'C-w does not close the window');
        ok(k2('n', { ctrlKey: true }).defaultPrevented, 'C-n does not open a window');
        k2('g', { ctrlKey: true });
      },
    },
    {
      name: 'edit: C-n and C-p move in the summary too',
      async run() {
        const row = () => Number($('.exm-summary-buf .exm-cur').dataset.i);
        const start = row();
        key('n', { ctrlKey: true, code: 'KeyN' });
        eq(row(), start + 1, 'C-n');
        key('p', { ctrlKey: true, code: 'KeyP' });
        eq(row(), start, 'C-p');
      },
    },
    {
      name: 'edit: leaving without a changed draft does not ask',
      async run() {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        ok(!e.defaultPrevented, 'no draft');
      },
    },
    {
      name: 'edit: pure helpers (C-k range, characters, words, the mark after edits)',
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
    {
      name: 'edit: background moves the tab to its own window and back to where it was',
      async run() {
        const f = window.FX.el('iframe', { src: '/bgpage.html' });
        document.body.append(f);
        const bg = await until(() => f.contentWindow?.__bg?.onMessage && f.contentWindow.__bg, 3000, 'background');
        const c = f.contentWindow.chrome;
        const moved = [];
        let type = 'normal';
        c.windows.get = async (id) => ({ id, type, state: 'normal', left: 10, top: 20, width: 800, height: 600 });
        c.windows.update = async () => {};
        c.tabs = { move: async (id, o) => moved.push([id, o]), update: async () => {} };
        const ask = (tab) => new Promise((r) => bg.onMessage({ type: 'exm-own-window' }, { tab }, r) || r('sync'));
        eq(await ask({ id: 5, windowId: 1, index: 3 }), 'popup', 'moved to its own window');
        eq(JSON.stringify(bg.created[0]), JSON.stringify({ tabId: 5, type: 'popup', focused: true, incognito: false, left: 10, top: 20, width: 800, height: 600 }), 'popup with the same place');
        type = 'popup';
        eq(await ask({ id: 5, windowId: 7, index: 0 }), 'normal', 'moved back');
        eq(bg.created[1].type, 'normal', 'through a normal window');
        eq(JSON.stringify(moved[0]), JSON.stringify([5, { windowId: 1, index: 3 }]), 'into the window it came from');
        type = 'app';
        eq(await ask({ id: 6, windowId: 9, index: 0 }), null, 'an app window is left alone');
        eq(await new Promise((r) => r(bg.onMessage({ type: 'exm-options' }, {}, () => {}))), false, 'no reply kept open for other messages');
      },
    },
    {
      name: 'edit: leaving with an unsaved draft asks first',
      async run() {
        await editDraft(`${HEAD}|x`);
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        ok(e.defaultPrevented, 'asks');
      },
    },

    // ---------- ラベル (段階 1: o でラベルへ移動、ラベルの一覧の e でラベルを外す) ----------
    ...['', 'lang=en'].map((query) => ({
      name: `label: o to a label moves the row with Move to${query ? ' (en)' : ''}`,
      query,
      async run() {
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, t('promptRefile', '%all'), 'prompt shows the default');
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
        eq($('.exm-echo .exm-prompt').textContent, t('promptRefile', `%${LB().work}`), 'last destination');
        key('Enter', {}, $('.exm-echo input'));
        eq(echo(), t('refileTo', `%${LB().work}`), 'empty uses it');
        await refile('%trash');
        keys('o');
        await until(() => $('.exm-echo input'), 2000, 'prompt');
        eq($('.exm-echo .exm-prompt').textContent, t('promptRefile', `%${LB().work}`), 'not %trash');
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
      name: 'label: o to a label works in the inbox and label views, not in searches',
      async run() {
        location.hash = '#search/foo';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('?foo'), 2000, 'search view');
        await refile(`%${LB().travel}`);
        eq(echo(), t('labelRefileInboxOnly'), 'refused in a search');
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
        eq($('.exm-echo .exm-prompt').textContent, t('promptRefile', `%${LB().travel}`), 'default is the last label');
        key('g', { ctrlKey: true }, $('.exm-echo input'));
      },
    },
    {
      name: 'label: Gmail system folders are refused as destinations',
      async run() {
        const local = window.FX.lang === 'ja' ? ['%迷惑メール', '%ゴミ箱', '%受信トレイ', '%ソーシャル', '%プロモーション'] : ['%Spam', '%Trash', '%Inbox', '%Social', '%Promotions'];
        for (const v of ['%spam', '%inbox', '%sent', '%starred', '%category/social', ...local]) {
          await refile(v);
          const cat = /category\/|ソーシャル|プロモーション|Social|Promotions/.test(v);
          eq(echo(), t(cat ? 'cannotRefileCategory' : 'cannotRefile', v), v);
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
      name: 'label: O is refused in the trash',
      async run() {
        location.hash = '#trash';
        await until(() => $('.exm-summary .exm-mode').textContent.includes('%trash'), 2000, 'trash');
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

    // ---------- これまでの機能 (デグレの確認) ----------
    {
      name: 'regression: d d e then x trashes and archives',
      async run() {
        keys('d d e x');
        await until(() => echo().includes(t('done')), 4000, 'exec done');
        eq(window.FX.acted.join(','), 'bru:t01,bru:t02,brq:t03', 'acted');
      },
    },
    {
      name: 'regression: A opens a draft with "> " quotes',
      async run() {
        keys('SPC');
        await sleep(300);
        keys('A');
        await until(() => ta(), 5000, 'draft');
        ok(/^> /m.test(ta().value), 'quote lines');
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
