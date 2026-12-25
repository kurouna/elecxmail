// Gmail の作成ウィンドウの宛先、件名、本文、添付を読み、本文を貼り付ける。待つ操作や、下書きの状態を変えるものは content.js にある。
const exmCompose = (() => {
  const { shown, oneLine, EMOJI, visibleLines } = exmDom;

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

  const chipAddrs = (root, name) =>
    [...root.querySelectorAll(`div[name="${name}"] [data-hovercard-id]`)].map((c) => c.getAttribute('data-hovercard-id'));

  const chipsOf = (root) => [...root.querySelectorAll('.dL')];

  // 付いている添付の大きさの合計 (「2,930 KB」「120K」「1.5 MB」「2 930 Ko」のような文から。おおよそ)。
  // 桁の区切り (後ろに数字がちょうど 3 つ続くもの) を外し、残った , は小数点とみなす
  const attachedSize = (chips) =>
    chips.reduce((sum, c) => {
      const [, n, unit] = (c.querySelector('.vJ')?.textContent || '').match(/(\d[\d.,\s'’]*)([KMКМ])/i) || [];
      if (!n) return sum;
      const value = parseFloat(n.replace(/[\s'’]/g, '').replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.'));
      return sum + value * (/[MМ]/i.test(unit) ? 1024 ** 2 : 1024);
    }, 0);

  const chipName = (c) => oneLine(c.querySelector('.vI'));
  const chipSize = (c) => oneLine(c.querySelector('.vJ')).replace(/^[(（]|[)）]$/g, ''); // 日本語の画面では全角のかっこ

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
    return `${headers.join('\n')}\n${exmDraft.SEP}\n${body}\n`;
  }

  // 本文の入力欄の文字。空のときに出る案内 (「/ を押して文書作成サポートを利用する」など) は除く。
  // 引用は、Wanderlust の引用と同じく行の頭に "> " を付けて見せる
  function editorText(editor) {
    const text = visibleLines(editor).join('\n').replace(/\n+$/, '');
    return text.trim() ? text : '';
  }

  // 本文の中で、隠されていないか (作成ウィンドウごと隠れていても、本文の中だけを見る)
  const shownIn = (editor, el) => {
    for (let n = el; n && n !== editor; n = n.parentElement) if (getComputedStyle(n).display === 'none') return false;
    return true;
  };

  // 書き写しても残る、畳まれたままの引用 (本文の直下の要素)。開いた引用は、"> " 付きの文として書き直す
  function keptQuote(editor) {
    let top = [...editor.querySelectorAll('.gmail_quote, .adL')].find((q) => !shownIn(editor, q));
    while (top && top.parentElement !== editor) top = top.parentElement;
    return top || null;
  }

  // 目に見えない画像 (開封の確認など) か。まだ読み込めていない画像は、大きさの指定で小さいと分かるときだけ
  function isBeacon(editor, img) {
    if ([img.getAttribute('width'), img.getAttribute('height'), img.style.width, img.style.height].some((v) => /^[0-2](\.\d+)?(px)?$/.test(v || ''))) return true;
    if (!img.complete || !img.naturalWidth) return false;
    return shown(editor) ? img.offsetWidth <= 2 || img.offsetHeight <= 2 : img.naturalWidth <= 2 || img.naturalHeight <= 2;
  }

  // 本文を書き写すと消える、画像とファイルのリンク (ドライブ) の数。自分の署名の画像、目に見えない画像、絵文字は数えない
  const CHIP = '.gmail_chip';
  function lostImages(editor) {
    const kept = keptQuote(editor);
    return [...editor.querySelectorAll(`img, ${CHIP}`)].filter((i) => {
      if (kept && !(kept.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_PRECEDING)) return false;
      if (i.matches(EMOJI) || i.parentElement.closest(CHIP) || !shownIn(editor, i)) return false;
      const sig = i.closest('.gmail_signature');
      if (sig && !sig.closest('.gmail_quote')) return false;
      return i.matches(CHIP) || !isBeacon(editor, i);
    }).length;
  }

  // 本文を貼り付けで置き換える。リッチテキストの返信で隠れている引用 (「…」の部分) は残す
  function setBody(editor, text) {
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const kept = keptQuote(editor);
    if (kept) range.setEndBefore(kept);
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
    for (const name of exmDraft.ADDRESS_FIELDS) {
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

  return { editors, findUp, composeRoot, chipAddrs, chipsOf, attachedSize, chipName, chipSize, readCompose, editorText, lostImages, setBody, near, draftMismatch };
})();
