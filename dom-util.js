// 要素や文字を扱う小さな道具。端末風の画面の状態は使わない。Gmail のタブのほかのファイルが共有する。
const exmDom = (() => {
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

  const shown = (el) => !!el && el.getClientRects().length > 0;
  const firstShown = (sel, scope = document) => [...scope.querySelectorAll(sel)].find(shown) || null;

  // Gmail のボタンは mousedown / mouseup に反応するので、click() だけでなく一連のマウス操作を送る
  function press(el) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }));
    }
  }

  // 座標のない press() (いつも 0,0) では動かないものを、その中央の座標で押す (実際の Gmail で確かめた)。
  // メニューの項目 (Gmail は、メニューを開いたときと同じ座標の mouseup を無視する) と、添付のダウンロードのボタン
  function pressAt(el) {
    const r = el.getBoundingClientRect();
    const at = { clientX: Math.round(r.left + r.width / 2) || 1, clientY: Math.round(r.top + r.height / 2) || 1 };
    for (const type of ['mouseover', 'mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, detail: type === 'click' ? 1 : 0, ...at }));
    }
  }

  // 欄に書き込んで、Gmail に読ませる (欄を離れたときに Gmail が値を確かめる)
  function setField(input, value) {
    input.focus();
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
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

  // 要素の文字を 1 行にしたもの (続く空白は 1 つにまとめる)
  const oneLine = (e) => (e?.textContent || '').replace(/\s+/g, ' ').trim();

  // 中の文字のある要素の文字 (見えていない要素のものも含む)
  const leafTexts = (root) =>
    [...root.querySelectorAll('*')].filter((e) => !e.children.length).map((e) => e.textContent.trim()).filter(Boolean);

  // 要素の文字。Gmail の絵文字は画像 (textContent や innerText に出ない) なので、文字として読む
  const EMOJI = 'img[data-emoji][alt]';
  function textOf(e) {
    if (!e?.querySelector(EMOJI)) return e?.textContent || '';
    return [...e.childNodes].map((n) => (n.nodeType === Node.TEXT_NODE ? n.data : n.nodeType !== Node.ELEMENT_NODE ? '' : n.matches(EMOJI) ? n.alt : textOf(n))).join('');
  }

  // 本文の要素を、見えているとおりの行にする。innerText は、ブロックの直前や最後の <br> (見た目では行が増えない) も
  // 改行に数えるので、署名の前などに空行が増えてしまう。
  // 引用 (blockquote) の中の各行には "> " を付ける。入れ子の引用は ">> " のように重ねる
  const NOT_TEXT = '[contenteditable="false"], [aria-hidden="true"], [data-placeholder]'; // 空のときに出る案内など
  // received: 受信したメール (引用に印を付けず、除く要素もない)
  function visibleLines(root, received = false) {
    const lines = [];
    let cur = '';
    let open = false; // 書きかけの行がある
    let gap = false; // 段落 (P) の前後。次の行との間に空行を入れる
    const start = () => {
      if (gap && !open && lines.length && lines.at(-1) !== '') lines.push('');
      gap = false;
      open = true;
    };
    const end = () => {
      if (open) lines.push(cur);
      cur = '';
      open = false;
    };
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const style = getComputedStyle(n.parentElement);
        if (style.visibility === 'hidden') return;
        if (/^(pre|break-spaces)/.test(style.whiteSpace)) {
          n.data.split('\n').forEach((l, i) => {
            if (i) {
              start();
              end();
            }
            if (!l) return;
            start();
            cur += l;
          });
          return;
        }
        let text = n.data.replace(/[ \t\n\r\f]+/g, ' ');
        if (!cur || cur.endsWith(' ')) text = text.replace(/^ /, '');
        if (!text) return;
        start();
        cur += text;
        return;
      }
      if (n.nodeType === Node.ELEMENT_NODE && n.matches(EMOJI)) {
        start();
        cur += n.alt;
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE || (!received && n.matches(NOT_TEXT))) return;
      if (n.tagName === 'BR') {
        start();
        cur = cur.replace(/ $/, '');
        return end();
      }
      const { display } = getComputedStyle(n);
      if (display === 'none') return;
      const block = !/^(inline|contents|table-cell|ruby)/.test(display);
      if (block) {
        cur = cur.replace(/ $/, '');
        end();
        if (n.tagName === 'P') gap = true;
      }
      if (n.tagName === 'BLOCKQUOTE' && !received) {
        const quoted = visibleLines(n);
        while (quoted.length && !quoted.at(-1).trim()) quoted.pop();
        for (const l of quoted) {
          start();
          cur = l.startsWith('>') ? `>${l}` : l.trim() ? `> ${l}` : '>';
          end();
        }
        return;
      }
      if (display === 'table-cell' && n.previousElementSibling) cur += '\t';
      for (const c of n.childNodes) walk(c);
      if (block) {
        cur = cur.replace(/ $/, '');
        end();
        if (n.tagName === 'P') gap = true;
      }
    };
    for (const c of root.childNodes) walk(c);
    end();
    return lines;
  }

  return { h, shown, firstShown, press, pressAt, setField, fit, width, pad2, oneLine, leafTexts, EMOJI, textOf, visibleLines };
})();
