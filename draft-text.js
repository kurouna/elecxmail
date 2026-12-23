// 下書きの文 (ヘッダー、区切り行、本文) の読み書き。Gmail のタブ (content.js) と専用ウィンドウ (draft.js) で共有する。
const exmDraft = (() => {
  const SEP = '--text follows this line--';
  const FIELD_NAMES = ['To: ', 'Cc: ', 'Bcc: ', 'Subject: '];
  const ADDRESS_FIELDS = ['to', 'cc', 'bcc'];
  const intact = (v) => v.split('\n').includes(SEP);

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

  function parse(text) {
    const lines = text.split('\n');
    let sep = lines.indexOf(SEP);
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

  // 1 行に収めるために、長い一覧の終わりを省く (絵文字などの途中では切らない)
  function short(list) {
    const chars = [...list];
    return chars.length > 60 ? `${chars.slice(0, 59).join('')}…` : list;
  }

  // 送る前の確かめ。{ error: [文言のキー, 引数...] } か { to: 確認に出す宛先 }
  function checkSend(text) {
    const v = parse(text);
    const all = [...v.to, ...v.cc, ...v.bcc];
    // 名前だけの宛先は、Gmail が候補のどれかに決めてしまうことがあるので送らない
    const bare = all.find((a) => !a.includes('@'));
    if (bare) return { error: ['needAddress', bare] };
    if (!all.length) return { error: ['noRecipient'] };
    return { to: short(all.join(', ')) };
  }

  // カーソルのある行が、どの項目の続きか (折り返した行は前の行の項目)
  function fieldAt(value, pos) {
    let ls = value.lastIndexOf('\n', pos - 1) + 1;
    while (ls > 0 && /^[ \t]/.test(value.slice(ls))) ls = value.lastIndexOf('\n', ls - 2) + 1;
    const m = value.slice(ls).match(/^([A-Za-z-]+):/);
    return m ? m[1].toLowerCase() : '';
  }

  // 項目 name へ移る先 { at, text, point }。at に text を入れて ('' なら入れない) point へ動く。
  //  あれば項目の終わり (折り返した行も含む。同じ項目が並ぶときは、送るときに使う最後のもの)、なければ To、Cc、Bcc、Subject の順になる所に足す
  const FIELDS = [...ADDRESS_FIELDS, 'subject'];
  function fieldPlace(value, name) {
    const ends = {};
    let last = '';
    let p = 0;
    for (const line of value.split('\n')) {
      if (line === SEP) break;
      const m = line.match(/^([A-Za-z-]+):/);
      if (m) last = m[1].toLowerCase();
      if (last && (m || /^\s/.test(line))) ends[last] = p + line.length;
      p += line.length + 1;
    }
    if (Object.hasOwn(ends, name)) return { at: ends[name], text: '', point: ends[name] };
    const head = `${name[0].toUpperCase()}${name.slice(1)}: `;
    const before = FIELDS.slice(0, FIELDS.indexOf(name)).filter((f) => Object.hasOwn(ends, f)).map((f) => ends[f]);
    if (!before.length) return { at: 0, text: `${head}\n`, point: head.length };
    const at = Math.max(...before);
    return { at, text: `\n${head}`, point: at + 1 + head.length };
  }

  const formatAddr = ({ name, email }) => {
    if (!name || name === email) return email;
    const n = /[",<>@;:()[\]\\]/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name;
    return `${n} <${email}>`;
  };

  // 最初のカーソルの位置。新しいメールと転送は To: の行末、返信は本文の先頭
  const startPos = (text, kind) => (kind === 'new' || kind === 'forward' ? text.indexOf('\n') : text.indexOf(SEP) + SEP.length + 1);

  // 区切り行 (--text follows this line--) は Emacs の読み取り専用の文字のように、変えたり消したりできなくする。
  //  入力の前に、入力後の内容を計算して区切り行が崩れるなら止める。計算できない入力 (日本語の変換など) は、
  //  入力の後で確かめて元に戻す
  function protect(ta, deny) {
    let good = { value: ta.value, start: 0, end: 0 };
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
      if (!intact(v.slice(0, s) + ins + v.slice(en))) {
        e.preventDefault();
        deny();
      }
    });
    ta.addEventListener('input', (e) => {
      // 内容の分からない入力 (日本語の変換など) の後も、戻す先を新しくしておく
      if (intact(ta.value)) {
        good = { value: ta.value, start: ta.selectionStart, end: ta.selectionEnd };
        return;
      }
      e.stopImmediatePropagation();
      ta.value = good.value;
      ta.setSelectionRange(good.start, good.end);
      deny();
    });
  }

  // ---------- 補完 (TAB) ----------
  //  Wanderlust と同じく、To / Cc / Bcc の行では宛先を、行頭では項目名を補完する。
  //  候補が 1 つならそのまま入れ、複数なら *Completions* を出す。続けて TAB で候補を順に入れ、Enter で決める。
  //  ta: 下書きの欄、replace(始まり, 終わり, 文): 欄の文を置き換える、suggest(文字): Gmail に宛先の候補を聞く (分からなければ null)、
  //  show(候補の一覧 { cands, idx } か null): 一覧を出す / 消す、echo(文, 種類)、t(文言のキー)、alive(): まだこの下書きを書いているか
  function completer({ ta, replace, suggest, show, echo, t, alive }) {
    let list = null; // 出している一覧 { start, end, token, cands, idx }
    const put = (text) => {
      replace(list.start, list.end, text);
      list.end = list.start + text.length;
    };
    const close = (revert = false) => {
      if (!list) return;
      if (revert) put(list.token);
      list = null;
      show(null);
    };

    async function complete() {
      const v = ta.value;
      const pos = ta.selectionStart;
      const all = v.split('\n');
      const sep = all.indexOf(SEP);
      const sepAt = all.slice(0, sep).join('\n').length + (sep > 0 ? 1 : 0);
      // 本文では字下げ (タブ文字を入れる)
      if (sep < 0 || pos >= sepAt || pos !== ta.selectionEnd) return replace(pos, ta.selectionEnd, '\t');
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
        const got = await suggest(token);
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(pos, pos);
        if (!alive() || ta.value !== v) return; // 待っている間に書き換えられた
        if (!got) return;
        cands = [...new Set(got.map(formatAddr))];
      }
      if (!cands.length) return echo(t('noMatch'), 'exm-warn');
      if (cands.length === 1) {
        replace(start, pos, cands[0]);
        return echo(t('soleCompletion'));
      }
      list = { start, end: pos, token, cands, idx: -1 };
      show(list);
      echo(t('completionsHelp'));
    }

    // 一覧を出している間のキー。TAB / Shift+TAB で候補を入れ替え、Enter で決め、C-g / Esc で取り消す。使ったら真
    function key(e, name) {
      if (!list) return false;
      if (exmKeys.isModifier(e)) return true;
      if (e.key === 'Tab') {
        e.preventDefault();
        const n = list.cands.length;
        list.idx = e.shiftKey ? (list.idx <= 0 ? n - 1 : list.idx - 1) : (list.idx + 1) % n;
        put(list.cands[list.idx]);
        show(list);
        return true;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        close();
        echo('');
        return true;
      }
      if (e.key === 'Escape' || /^C-g$/i.test(name)) {
        e.preventDefault();
        close(true);
        echo(t('quit'));
        return true;
      }
      close(); // ほかのキーは、選んだ候補のまま一覧を閉じて、ふつうに入力する
      return false;
    }

    // 一覧の i 番目をクリックで選ぶ
    const pick = (i) => {
      if (!list) return;
      put(list.cands[i]);
      close();
    };
    return { complete, key, pick, close };
  }

  // ---------- ファイルの添付 ----------
  const MAX_ATTACH = 25 * 1024 * 1024; // Gmail が 1 通に付けられる大きさ (超えると Google ドライブのリンクになる)

  // ファイルを選んでもらう。取り消したら何もしない。キーを押した処理の中で呼ぶ (そうでないと Chrome が画面を出さない)
  let picker = null; // 選んでいる間に消えないように持っておく
  function pickFiles(done) {
    picker = document.createElement('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.addEventListener('change', (e) => {
      picker = null;
      done([...e.target.files]);
    });
    picker.addEventListener('cancel', () => (picker = null));
    picker.click();
  }

  // target に落としたファイルを受け取る。文字を落としたときは何もしない。done(ファイル, フォルダが混じっているか)
  function onDropFiles(target, done) {
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.addEventListener(type, (e) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        // 止めないと、Chrome が落としたファイルを開いて、下書きの画面が消える
        e.preventDefault();
        e.stopPropagation();
        if (type !== 'drop') return void (e.dataTransfer.dropEffect = 'copy');
        const folder = [...e.dataTransfer.items].some((x) => x.webkitGetAsEntry?.()?.isDirectory);
        done([...e.dataTransfer.files], folder);
      });
    }
  }

  // 下書きの操作ができなかったわけの文言 (専用ウィンドウだけのわけは draft.js にある)
  const FAILED = {
    busy: 'draftBusy',
    gone: 'composeGone',
    mismatch: 'pushMismatch',
    changed: 'pushChanged',
    images: 'pushImages',
    noButton: 'noButton',
    sendFailed: 'sendFailed',
    tooBig: 'attachTooBig',
    notAttached: 'attachFailed',
    unreadable: 'attachUnreadable',
    uploading: 'attachUploading',
    blocked: 'attachBlocked',
    outdated: 'tabOutdated',
  };

  // 書き写せなかったわけのうち、聞いて y なら進めてよいものの質問。ほかは空
  const question = (t, reason, images) =>
    reason === 'changed' ? t('askOverwrite') : reason === 'images' ? t('askDropImages', String(images)) : '';

  return { SEP, FAILED, MAX_ATTACH, pickFiles, onDropFiles, question, ADDRESS_FIELDS, intact, parse, short, checkSend, startPos, fieldPlace, protect, completer };
})();
