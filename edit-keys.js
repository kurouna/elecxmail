// 下書き (textarea) の Emacs 風の編集の部品。専用ウィンドウの draft.js の COMMANDS と、両方の下書きの検索 (keymap.js) から呼ぶ。
// 位置の計算 (論理行の端、C-k の範囲、単語の端) は DOM を使わない。
// C-n / C-p だけは getSelection().modify に任せる (textarea の中でも効き、折り返した見た目の行で動く。
// Emacs の line-move-visual と同じ。続けて押す間の横の位置も Chrome が覚えている)
const exmEdit = (() => {
  // 論理行 (改行から改行まで) の先頭と末尾
  // (lastIndexOf は、負の位置を 0 とみなす。先頭が改行だと、p が 0 のときに 1 を返してしまう)
  const lineStart = (v, p) => (p > 0 ? v.lastIndexOf('\n', p - 1) + 1 : 0);
  const lineEnd = (v, p) => {
    const i = v.indexOf('\n', p);
    return i < 0 ? v.length : i;
  };

  // C-k で切り取る範囲の終わり (Emacs の kill-line と同じ)。
  //  n が null: 行末まで。行の残りが空白だけ (行末にいるときも) なら、改行まで含める。
  //  n が 1 以上: n 行ぶん (改行まで含めて)。0 以下は何もしない (p を返す)
  function killLineEnd(v, p, n) {
    if (n == null) {
      const e = lineEnd(v, p);
      return /^[ \t]*$/.test(v.slice(p, e)) ? Math.min(v.length, e + 1) : e;
    }
    let e = p;
    for (let i = 0; i < n && e < v.length; i++) e = Math.min(v.length, lineEnd(v, e) + 1);
    return e;
  }

  // 次の文字 (サロゲートペアは 2 つで 1 文字) の終わり / 前の文字の始まり
  const nextChar = (v, p) => Math.min(v.length, p + ((v.codePointAt(p) ?? 0) > 0xffff ? 2 : 1));
  const prevChar = (v, p) => Math.max(0, p - (p >= 2 && /[\udc00-\udfff]/.test(v[p - 1]) && /[\ud800-\udbff]/.test(v[p - 2]) ? 2 : 1));

  // 単語 (M-f / M-b / M-d)。Intl.Segmenter で区切るので、日本語も漢字・かなのまとまりで動く。
  //  forwardWord: p より後ろで終わる最初の単語の終わり (なければ末尾)
  //  backwardWord: p より前で始まる最後の単語の始まり (なければ先頭)
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
  function words(v) {
    if (segmenter) return [...segmenter.segment(v)].filter((s) => s.isWordLike).map((s) => [s.index, s.index + s.segment.length]);
    return [...v.matchAll(/[\p{L}\p{N}_]+/gu)].map((m) => [m.index, m.index + m[0].length]);
  }
  function forwardWord(v, p, n = 1) {
    const ws = words(v);
    for (let i = 0; i < n; i++) p = ws.find(([, e]) => e > p)?.[1] ?? v.length;
    return p;
  }
  function backwardWord(v, p, n = 1) {
    const ws = words(v);
    for (let i = 0; i < n; i++) p = ws.findLast(([s]) => s < p)?.[0] ?? 0;
    return p;
  }
  // M-t で入れ替える 2 つの単語 [[始まり, 終わり], [始まり, 終わり]]。p より前で始まる最後の単語 (なければ最初の単語) と、その次。なければ null
  function wordPair(v, p) {
    const ws = words(v);
    const i = Math.max(0, ws.findLastIndex(([s]) => s < p));
    return ws[i + 1] ? [ws[i], ws[i + 1]] : null;
  }

  // 段落 (空行で区切る)。M-}: 次の空行の始まり (なければ末尾)、M-{: 段落の前の空行の始まり (なければ先頭)
  const blank = (v, i) => /^[ \t]*$/.test(v.slice(i, lineEnd(v, i)));
  function forwardParagraph(v, p) {
    let i = lineStart(v, p);
    const next = () => (i = lineEnd(v, i) + 1);
    while (i < v.length && blank(v, i)) next();
    while (i < v.length && !blank(v, i)) next();
    return Math.min(i, v.length);
  }
  function backwardParagraph(v, p) {
    let i = p > 0 ? lineStart(v, p - 1) : 0;
    const prev = () => (i = i > 1 ? lineStart(v, i - 1) : 0);
    while (i > 0 && blank(v, i)) prev();
    while (i > 0 && !blank(v, i)) prev();
    return i;
  }
  // C-x C-o で [s, e) を text に置き換える範囲。空行にいれば続く空行を 1 行に (1 行だけか、末尾まで空行なら消す)、
  // いなければすぐ下の空行を消す (なければ s と e が同じ)
  function blankLines(v, p) {
    const here = blank(v, p = lineStart(v, p));
    let s = here ? p : Math.min(v.length, lineEnd(v, p) + 1);
    while (here && s > 0 && blank(v, lineStart(v, s - 1))) s = lineStart(v, s - 1);
    let e = s;
    let n = 0;
    for (; e < v.length && blank(v, e); n++) e = Math.min(v.length, lineEnd(v, e) + 1);
    return { s, e, text: here && n > 1 && e < v.length ? '\n' : '' };
  }

  // point (選択の動く側の端)
  const point = (ta) => (ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd);

  // a から p までを選ぶ (a が null ならカーソルを p に置く)。向きで point の側を決める
  function select(ta, a, p) {
    if (a == null || a === p) ta.setSelectionRange(p, p);
    else if (p < a) ta.setSelectionRange(p, a, 'backward');
    else ta.setSelectionRange(a, p, 'forward');
  }

  // textarea と同じ幅・同じ書式の要素 (中身は空)。textarea の中の文字の位置を、同じ所で折り返す文で知るために使う
  function mirrorOf(ta, cs) {
    const mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.style.cssText = 'position:absolute;overflow:hidden';
    for (const k of ['boxSizing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'font', 'letterSpacing', 'lineHeight', 'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak', 'textIndent']) {
      mirror.style[k] = cs[k];
    }
    // スクロールバーの幅だけ狭い (折り返しの位置を textarea に合わせる)
    mirror.style.width = `${ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
    return mirror;
  }

  // 位置 p (なければ point) が見えるように textarea をスクロールする。
  // Chrome は setSelectionRange では textarea をスクロールしないので、見えない mirrorOf に
  // p までの文字を入れて、p の行の高さの位置を測る。
  // 測る要素は毎回新しく作り、中身と書式をページの外で整えてから textarea の隣に置き、測ったらすぐ外す
  // center なら、見えていても p の行を中央に出す (C-l)
  function reveal(ta, center = false, p = point(ta)) {
    const cs = getComputedStyle(ta);
    const mirror = mirrorOf(ta, cs);
    Object.assign(mirror.style, { top: '0', left: '-9999px', visibility: 'hidden', height: 'auto' });
    const mark = document.createElement('span');
    mark.textContent = '\u200b';
    mirror.replaceChildren(document.createTextNode(ta.value.slice(0, p)), mark);
    ta.parentNode.append(mirror);
    const pad = parseFloat(cs.paddingTop) || 0;
    const h = parseFloat(cs.lineHeight) || mark.offsetHeight || 16;
    // 文字の箱は行の箱の真ん中にあるので、その中心から行の上端を出す
    // (行の高さの倍数に丸めると、実際の行の高さとの端数の差が長い文でたまり、1 行ずれる)
    const box = mark.getBoundingClientRect();
    const top = (box.top + box.bottom) / 2 - h / 2 - mirror.getBoundingClientRect().top;
    mirror.remove();
    if (center) ta.scrollTop = Math.max(0, top + h / 2 - ta.clientHeight / 2);
    else if (top - pad < ta.scrollTop) ta.scrollTop = Math.max(0, top - pad);
    else if (top + h > ta.scrollTop + ta.clientHeight) ta.scrollTop = top + h - ta.clientHeight + (parseFloat(cs.paddingBottom) || 0);
  }

  // textarea の中の範囲を光らせる (検索で見つけた所)。フォーカスがほかにある間、Chrome は textarea の選択を見せないので、
  // 文字を透明にした mirrorOf を textarea の裏に置いて、その範囲だけに色を付ける。
  // show({ s, e }) で光らせ (null なら消す)、end() で片づける
  function highlighter(ta) {
    let range = null;
    let layer = null;
    const scroll = () => layer && (layer.scrollTop = ta.scrollTop);
    function draw() {
      layer?.remove();
      layer = null;
      if (!range || !ta.isConnected) return;
      layer = mirrorOf(ta, getComputedStyle(ta));
      layer.className = 'exm-isearch';
      Object.assign(layer.style, { top: `${ta.offsetTop}px`, left: `${ta.offsetLeft}px`, height: `${ta.offsetHeight}px` });
      const mark = document.createElement('mark');
      mark.textContent = ta.value.slice(range.s, range.e);
      layer.append(ta.value.slice(0, range.s), mark, `${ta.value.slice(range.e)}\u200b`);
      ta.parentNode.append(layer);
      scroll();
    }
    const resized = new ResizeObserver(draw); // 欄の大きさが変わると、折り返す所が変わる
    resized.observe(ta);
    ta.addEventListener('scroll', scroll);
    return {
      show(r) {
        range = r;
        draw();
      },
      end() {
        range = null;
        draw();
        resized.disconnect();
        ta.removeEventListener('scroll', scroll);
      },
    };
  }

  // 値が old から now に変わったときの、位置 p の行き先 (Emacs のマーカーと同じく、編集に合わせて動かす)。
  // 前と後ろの同じ部分の長さから、変わった範囲を求める。変わった範囲の中の位置は、その始まりへ
  function shift(old, now, p) {
    let a = 0;
    const max = Math.min(old.length, now.length);
    while (a < max && old[a] === now[a]) a++;
    let b = 0;
    while (b < max - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++;
    if (p <= a) return p;
    if (p >= old.length - b) return p + now.length - old.length;
    return a;
  }

  return { lineStart, lineEnd, killLineEnd, nextChar, prevChar, forwardWord, backwardWord, wordPair, forwardParagraph, backwardParagraph, blankLines, point, select, reveal, highlighter, shift };
})();
