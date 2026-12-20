// elecxmail の紹介動画用のデモ。Gmail もどき (tests/fixture のダミーのデータ) の上で、決まった順にキーを押して見せる。
// 画面の下に説明の字幕、右下に押したキーを出す (Emacs の screencast のように)。
//   ?lang=ja|en    字幕とダミーのデータの言語 (既定 ja)
//   ?speed=1.5     速さ (2 なら 2 倍速)
//   ?auto=1        クリックを待たずに 2 秒後に始める
(() => {
  const q = new URLSearchParams(location.search);
  const lang = q.get('lang') === 'en' ? 'en' : 'ja';
  const SPEED = Number(q.get('speed')) || 1;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const L = (ja, en) => (lang === 'ja' ? ja : en);

  // ---------- 字幕と押したキーの表示 ----------
  const style = document.createElement('style');
  style.textContent = `
    .demo-cap { position: fixed; left: 50%; bottom: 72px; transform: translateX(-50%); z-index: 2147483647; white-space: nowrap;
      max-width: 80vw; padding: 10px 22px; border-radius: 10px; background: rgba(20, 22, 24, 0.88); color: #fff;
      font: 600 22px/1.45 'BIZ UDPGothic', 'Yu Gothic UI', 'Segoe UI', sans-serif; text-align: center;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); opacity: 0; transition: opacity 0.25s; pointer-events: none; }
    .demo-cap.on { opacity: 1; }
    .demo-cap small { display: block; font-weight: 400; font-size: 15px; color: #c5c8c6; }
    .demo-keys { position: fixed; right: 24px; bottom: 140px; z-index: 2147483647; display: flex; gap: 8px; pointer-events: none; }
    .demo-key { padding: 6px 14px; border-radius: 8px; background: rgba(240, 198, 116, 0.95); color: #1d1f21;
      font: 700 24px/1.2 'BIZ UDGothic', Consolas, monospace; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35); transition: opacity 0.4s; }
    .demo-start { position: fixed; inset: 0; z-index: 2147483647; display: flex; flex-direction: column; gap: 14px;
      align-items: center; justify-content: center; background: rgba(15, 16, 18, 0.92); color: #fff; cursor: pointer;
      font: 600 26px/1.5 'BIZ UDPGothic', 'Yu Gothic UI', 'Segoe UI', sans-serif; }
    .demo-start small { font-weight: 400; font-size: 16px; color: #aaa; }
  `;
  document.head.append(style);
  const cap = Object.assign(document.createElement('div'), { className: 'demo-cap' });
  const keyBox = Object.assign(document.createElement('div'), { className: 'demo-keys' });
  document.body.append(cap, keyBox);

  function caption(text, sub = '') {
    cap.replaceChildren(text);
    if (sub) cap.append(Object.assign(document.createElement('small'), { textContent: sub }));
    cap.classList.toggle('on', !!text);
  }

  // 押したキーを右下に出す (少したつと消える。続けて押したキーは並べる)
  function showKey(label) {
    const k = Object.assign(document.createElement('span'), { className: 'demo-key', textContent: label });
    keyBox.append(k);
    while (keyBox.children.length > 4) keyBox.firstChild.remove();
    setTimeout(() => (k.style.opacity = '0'), 1100 / SPEED);
    setTimeout(() => k.remove(), 1600 / SPEED);
  }

  // ---------- キーと文字 ----------
  // キーを送る先: ミニバッファの入力欄、下書きバッファ、ほかは window (端末風の画面のキー)
  const target = () => $('.exm-echo input') || (document.activeElement?.matches?.('textarea.exm-draft') ? document.activeElement : window);

  // "j" "SPC" "RET" "TAB" "C-c" "C-?" "C-x" などを 1 つ送る
  async function key(spec, gap = 650) {
    const opts = { bubbles: true, cancelable: true };
    let k = spec;
    if (spec.startsWith('C-') && spec.length > 2) {
      k = spec.slice(2);
      opts.ctrlKey = true;
      if (k === '?') Object.assign(opts, { shiftKey: true, code: 'Slash' });
    }
    k = { SPC: ' ', RET: 'Enter', TAB: 'Tab', ESC: 'Escape' }[k] ?? k;
    if (/^[a-z]$/i.test(k)) opts.code = `Key${k.toUpperCase()}`;
    if (k === ' ') opts.code = 'Space';
    showKey(spec);
    target().dispatchEvent(new KeyboardEvent('keydown', { key: k, ...opts }));
    await sleep(gap);
  }
  async function keys(seq, gap) {
    for (const k of seq.split(' ')) await key(k, gap);
  }

  // 入力欄に 1 文字ずつ打つ (文字は右下に出さない。欄に見えるので)
  async function type(text, el = target(), gap = 90) {
    const win = el.ownerDocument.defaultView;
    for (const ch of text) {
      const at = el.selectionStart ?? el.value.length;
      el.setRangeText(ch, at, el.selectionEnd ?? at, 'end');
      el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
      await sleep(ch === '\n' ? gap * 3 : gap);
    }
  }

  // 下書きバッファで、re に合う行 (To: や Subject: など) の行末にカーソルを置く
  function caretToLineEnd(ta, re) {
    const lines = ta.value.split('\n');
    const n = lines.findIndex((l) => re.test(l));
    const at = lines.slice(0, n + 1).join('\n').length;
    ta.focus();
    ta.setSelectionRange(at, at);
  }

  async function until(fn, ms = 5000) {
    const end = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > end) throw new Error('demo: timed out');
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  // ---------- 台本 ----------
  async function play() {
    caption(L('elecxmail for Gmail', 'elecxmail for Gmail'), L('Gmail を Emacs + Wanderlust 風の端末画面で', 'Gmail in an Emacs + Wanderlust style terminal screen'));
    await sleep(3200);

    caption(L('j / k でカーソル移動', 'j / k move the cursor'));
    await keys('j j j k k k', 450);
    await sleep(400);

    caption(L('SPC でメールを読む', 'SPC reads the mail'));
    await key('SPC', 2200);
    caption(L('n / p で次・前のメール', 'n / p for the next / previous mail'));
    await keys('n n', 1400);
    await key('p', 1400);

    caption(L('HTML メールもそのまま。M で文字だけの表示に', 'HTML mail as is. M switches to plain text'));
    await keys('j j j', 400);
    await key('SPC', 2600);
    await key('M', 2200);
    await key('M', 1600);

    caption(L('d で削除、e でアーカイブの印を付けて', 'Mark with d (trash) and e (archive)'));
    await keys('j d e', 900);
    await sleep(500);
    caption(L('x でまとめて実行 (Wanderlust 式)', 'x executes the marks (Wanderlust style)'));
    await key('x', 2200);

    caption(L('z でスヌーズ。0900 や 12/24 9:00 のように入力', 'z snoozes. Type 0900, 12/24 9:00 and so on'));
    await key('z', 700);
    await type('0900', target(), 180);
    await sleep(500);
    caption(L('TAB で、どう読んだかを確認', 'TAB shows how it is read'));
    await key('TAB', 1800);
    await key('RET', 2200);

    caption(L('g でフォルダへ移動 (TAB で補完)', 'g goes to a folder (TAB completes)'));
    await key('g', 600);
    await type('%', target(), 160);
    await key('TAB', 1600);
    await type(L('仕', 'W'), target(), 160);
    await key('TAB', 1200);
    await key('RET', 2000);
    await key('g', 500);
    await type('%in', target(), 160);
    await key('TAB', 700);
    await key('RET', 1600);

    caption(L('w でメールを書く。宛先は TAB で補完', 'w writes a mail. TAB completes addresses'));
    await key('w', 300);
    await until(() => $('textarea.exm-draft'));
    const ta = $('textarea.exm-draft');
    await sleep(900);
    caretToLineEnd(ta, /^To:/);
    await type(L('佐藤', 'Al'), ta, 220);
    await key('TAB', 1800);
    await key('TAB', 1000);
    await key('RET', 1200);
    caretToLineEnd(ta, /^Subject:/);
    await type(L('火曜日のランチ', 'Lunch on Tuesday'), ta, 120);
    // 本文は区切り行のすぐ下 (署名の上) に書く
    caretToLineEnd(ta, /^--text follows this line--$/);
    await type(L('\n火曜日で大丈夫です。\n12 時にロビーで。\n', '\nTuesday works for me.\nSee you in the lobby at noon.\n'), ta, 70);
    await sleep(800);
    caption(L('C-c C-c で送信', 'C-c C-c sends'));
    await keys('C-c C-c', 800);
    if ($('.exm-echo input')) await key('y', 1800);
    await sleep(1200);

    caption(L('C-? でキーの一覧を別ウィンドウに', 'C-? opens the key list in a window'), L('上の欄で絞り込めます', 'with a filter box'));
    await key('C-?', 1500);
    // 別ウィンドウ (テストでは右上の枠) を、ウィンドウらしく見せて字幕の下に置く
    const pip = $('iframe.fake-pip');
    if (pip) Object.assign(pip.style, { top: '12px', right: '12px', height: 'calc(100vh - 210px)', zIndex: '2147483646', border: '1px solid #555', borderRadius: '8px', boxShadow: '0 10px 32px rgba(0, 0, 0, 0.5)' });
    const filter = pip?.contentDocument.querySelector('input.exm-filter');
    if (filter) {
      filter.focus();
      await type(L('スヌーズ', 'snooze'), filter, 220);
      await sleep(1800);
      filter.value = '';
      filter.dispatchEvent(new pip.contentWindow.Event('input'));
      await sleep(900);
    }
    await key('C-?', 1200);

    caption(L('C-x } / C-x { で欄の幅を変える', 'C-x } / C-x { resize the panes'));
    await keys('C-x } C-x } C-x } C-x {', 500);
    await sleep(800);
    await keys('C-x { C-x {', 500);
    await sleep(900);

    caption('github.com/kurouna/elecxmail', L('Chrome 拡張機能 / OAuth 不要 / 日本語・英語', 'Chrome extension / no OAuth / Japanese and English'));
    window.__demoDone = true;
  }

  // ---------- 始める ----------
  async function start() {
    await until(() => $('#exm .exm-summary-buf [data-i]'), 15000);
    await sleep(1500);
    try {
      await play();
    } catch (e) {
      window.__demoError = String(e);
      console.error(e);
    }
  }

  if (q.get('auto')) {
    setTimeout(start, 2000);
    return;
  }
  // 録画を始めてからクリックする (キーは端末風の画面が受け取るので、クリックで始める)
  const card = Object.assign(document.createElement('div'), { className: 'demo-start' });
  card.append(L('クリックでデモを始めます', 'Click to start the demo'), Object.assign(document.createElement('small'), { textContent: L('先に画面の録画を始めてください', 'Start your screen recording first') }));
  card.addEventListener('click', () => {
    card.remove();
    start();
  });
  document.body.append(card);
})();
