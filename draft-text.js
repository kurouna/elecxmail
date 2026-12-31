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

  // ---------- 添付のタグ行 ----------
  //  Wanderlust (SEMI の mime-edit) と同じく、付いているファイルを本文の中の 1 行で見せ、行を消すと外す。
  //  本家の 2 行目 (Content-Disposition) は、名前を繰り返すだけなので省く。タグ行は Gmail には渡さない (parse が除く)。
  //  plain: もともとメールの本文にあった、タグに見えるものを含む行 (plainTags)。ふつうの文として扱う
  const TAG_IN = /--\[\[[\w.+-]+\/[\w.+-]+; name="((?:(?!"\]\[base64\]\]).)*)"\]\[base64\]\]/; // 行の中のどこかにあるもの (続けて 2 つあれば、別々に当たる)
  const TAG = new RegExp(`^${TAG_IN.source}$`);
  const isTag = (line, plain = []) => TAG.test(line) && !plain.includes(line);
  const MIME = {
    txt: 'text/plain', csv: 'text/csv', html: 'text/html', htm: 'text/html', md: 'text/markdown', ics: 'text/calendar',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', heic: 'image/heic',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime',
    pdf: 'application/pdf', zip: 'application/zip', eml: 'message/rfc822', json: 'application/json', xml: 'application/xml',
    doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  // ファイル 1 つのタグ行。同じ行がもうあれば (used)、名前の後ろに <2>、<3>... を付ける
  function makeTag(name, used) {
    const ext = name.match(/\.([^.]+)$/)?.[1].toLowerCase();
    const type = Object.hasOwn(MIME, ext ?? '') ? MIME[ext] : 'application/octet-stream';
    for (let n = 1; ; n++) {
      const tag = `--[[${type}; name="${name}${n > 1 ? `<${n}>` : ''}"][base64]]`;
      if (!used(tag)) return tag;
    }
  }
  const tagLines = (text, plain) => text.split('\n').filter((l) => isTag(l, plain));
  const plainTags = (text) => text.split('\n').filter((l) => TAG_IN.test(l));

  // tags を入れる所 { at, text } と、入れた後のカーソルの位置 point。本文の pos の行の次 (行頭なら、その前)。
  // pos がないかヘッダーの中なら、本文の終わり (宛先などを続けて書けるように、カーソルは pos のまま)
  function tagPlace(value, pos, tags) {
    const block = tags.join('\n');
    if (pos == null || pos < startPos(value, 'reply')) {
      const text = `${value.endsWith('\n') ? '' : '\n'}${block}\n`;
      return { at: value.length, text, point: pos };
    }
    if (pos === 0 || value[pos - 1] === '\n') return { at: pos, text: `${block}\n`, point: pos + block.length + 1 };
    const end = value.indexOf('\n', pos);
    const at = end < 0 ? value.length : end;
    return { at, text: `\n${block}${end < 0 ? '\n' : ''}`, point: at + block.length + 2 };
  }

  // 付いているファイル files ([{ tag, name, size, state, seen }]) を、文にタグ行があるもの (付けたまま送る) と、
  // 行が消されたもの (外す) に分ける。まだ文に出していないもの (seen が偽) は外さない。
  // 行がほかの文字とつながっているだけのときも外さない (送るときに tagTrouble が知らせる)
  function sortFiles(files, text) {
    const cut = (f) => f.seen && !text.includes(f.tag);
    return { kept: files.filter((f) => !cut(f)), cut: files.filter(cut) };
  }
  // このままでは送れないタグ行。{ reason: 'stray' 当たるファイルがない / 'misplaced' 2 度ある、ヘッダーの中にある、
  // ほかの文字とつながっている (そのままでは文として届く), name }。なければ null
  function tagTrouble(text, files, plain = []) {
    const all = tagLines(text, plain);
    const stray = all.find((l) => !files.some((f) => f.tag === l));
    if (stray) return { reason: 'stray', name: stray.match(TAG)[1] };
    const body = tagLines(text.slice(startPos(text, 'reply')), plain);
    const bad = all.find((l, i) => !body.includes(l) || all.indexOf(l) !== i);
    if (bad) return { reason: 'misplaced', name: bad.match(TAG)[1] };
    for (const line of text.split('\n')) {
      if (TAG.test(line)) continue;
      for (const [tag, name] of line.matchAll(new RegExp(TAG_IN, 'g'))) {
        if (!plain.some((p) => p.includes(tag))) return { reason: 'misplaced', name };
      }
    }
    return null;
  }

  // 頼まれずに足したタグ行 (Gmail が後から付けたファイルのもの) の見張り。undo で文を戻すうちに行も消えるが、
  // 利用者が消したのではないので、外すものにしない (seen を偽に戻す)。行は、次に文を書いたときに入れ直す
  // (すぐに入れると、その前の文まで undo できなくなる)
  function autoTags() {
    const lines = new Map(); // ファイルの id → { auto: 自分では消していないか, has: 今、行があるか }
    const back = new Set(); // undo で行が消えていて、まだ入れ直していないファイルの id
    return {
      back,
      added: (files) => files.forEach((f) => lines.set(f.id, { auto: true, has: true })),
      // 文が変わるたびに呼ぶ。type: input の種類。行を入れ直すときなら真
      changed(type, files, text) {
        if (!lines.size) return false;
        const now = new Set(text.split('\n'));
        const undo = type === 'historyUndo';
        for (const f of files) {
          const line = lines.get(f.id);
          if (!line) continue;
          const has = now.has(f.tag);
          if (has) {
            back.delete(f.id);
            f.seen = true;
            if (undo && !line.has) line.auto = true; // 消したのを取り消した
          } else if (line.has && !undo) line.auto = false; // 自分で消した
          else if (line.has && line.auto) {
            back.add(f.id);
            f.seen = false;
          }
          line.has = has;
        }
        if (!back.size || type?.startsWith('history')) return false;
        back.clear();
        return true;
      },
    };
  }

  // 付けたまま送るファイルのために、まだ送れないわけ
  const filesHold = (files, text) => {
    const { kept } = sortFiles(files, text);
    return ['uploading', 'blocked'].find((s) => kept.some((f) => f.state === s)) || '';
  };
  const holdMark = (t, files, text) => ({ uploading: ` ${t('attachUploadingMark')}`, blocked: ` ${t('attachBlockedMark')}` })[filesHold(files, text)] || '';
  // モード行に出す数と、送る前の確認に出す一覧 (外すものも)。なければ ''
  function filesMark(t, files, text) {
    const n = sortFiles(files, text).kept.length;
    return n ? `  ${t('attachMark', String(n))}${holdMark(t, files, text)}` : '';
  }
  function filesNote(t, files, text) {
    const { kept, cut } = sortFiles(files, text);
    const list = kept.map((f) => f.name + (f.size && ` (${f.size})`)).join(', ');
    return (kept.length ? `  ${t('attachNote', String(kept.length), short(list))}` : '') + (cut.length ? `  ${t('attachDrop', short(cut.map((f) => f.name).join(', ')))}` : '');
  }

  // v の [s, e) を ins に置き換えてよいか。だめなら、わけの文言のキー ('readOnly' 区切り行が崩れる、'tagLine' タグ行が途中から変わる)
  function damage(v, s, e, ins, plain) {
    const next = v.slice(0, s) + ins + v.slice(e);
    if (!intact(next)) return 'readOnly';
    let p = 0;
    for (const line of v.split('\n')) {
      const ls = p;
      const le = p + line.length;
      p = le + 1;
      if (!isTag(line, plain) || (s <= ls && e >= le)) continue; // 行を丸ごと消すのはよい
      if (s < le && e > ls) return 'tagLine';
      // 前後の行とつながらないか
      const at = e <= ls ? ls + ins.length - (e - s) : ls;
      const to = at + line.length;
      if ((at > 0 && next[at - 1] !== '\n') || (to < next.length && next[to] !== '\n')) return 'tagLine';
    }
    return '';
  }

  function parse(text, plain) {
    const lines = text.split('\n');
    let sep = lines.indexOf(SEP);
    if (sep < 0) sep = lines.findIndex((l) => l === '');
    if (sep < 0) sep = lines.length;
    // 同じ項目の行が並んでいれば、宛先はすべて合わせ、件名は空でない最後のものを使う
    const hd = { __proto__: null, to: [], cc: [], bcc: [], subject: [] };
    let last = '';
    for (const line of lines.slice(0, sep)) {
      const m = line.match(/^([A-Za-z-]+):\s?(.*)$/);
      if (m) {
        last = m[1].toLowerCase();
        hd[last]?.push(m[2]);
      } else if (hd[last]?.length && /^\s/.test(line)) hd[last].push(`${hd[last].pop()} ${line.trim()}`); // 折り返した行
    }
    const addrs = (v) => {
      const seen = new Set();
      return v
        .flatMap(splitAddrs)
        .map((a) => a.trim())
        .filter(Boolean)
        .map((a) => (a.match(/<([^>]+)>/)?.[1] || a).trim())
        .filter((a) => !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase()));
    };
    return { to: addrs(hd.to), cc: addrs(hd.cc), bcc: addrs(hd.bcc), subject: hd.subject.map((s) => s.trim()).filter(Boolean).at(-1) || '', body: lines.slice(sep + 1).filter((l) => !isTag(l, plain)).join('\n') };
  }

  // ---------- 文字を探す (C-s、M-x isearch-forward、M-x replace-string など) ----------
  // 書いたとおりの文字を探す正規表現。大文字を含まなければ、大文字・小文字を区別しない (Emacs の case-fold-search と同じ)
  const literal = (text) => new RegExp(text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), text === text.toLowerCase() ? 'giu' : 'gu');

  // v の中の text を 1 つ探して { s, e } を返す (なければ null)。
  //  dir が 1: from かその後ろで始まる最初のもの。-1: from かその前で始まり、to までに終わる最後のもの
  function find(v, text, dir, from, to) {
    if (!text) return null;
    const re = literal(text);
    let hit = null;
    if (dir > 0) re.lastIndex = from;
    for (let m; (m = re.exec(v)); ) {
      const e = m.index + m[0].length;
      if (dir > 0) return { s: m.index, e };
      if (m.index > from || e > to) break;
      hit = { s: m.index, e };
      re.lastIndex = m.index + (v.codePointAt(m.index) > 0xffff ? 2 : 1); // 重なるものも見る
    }
    return hit;
  }

  // ---------- 文字の置き換え (M-x replace-string など) ----------
  //  v の [s, e) にある from をすべて to にする。from は書いたとおりの文字 (正規表現ではない)。Emacs と同じく、
  //  大文字を含まなければ、大文字・小文字を区別しない。to は書いたとおりに入れる (元の文字の大文字・小文字には合わせない)。
  //  区切り行、添付のタグ、ヘッダーの項目名 (To: など) と折り返した行の頭の空白は変えない。変わると、宛先が抜けたまま送れてしまう。
  //  返すもの: [s, e) を text にすると済む範囲 (元に戻すのが 1 回で済むように、まとめて 1 つ)、count (数)、heads (そのうちヘッダーの数)、
  //  move(p) (位置 p の行き先。置き換えた所の中なら、その始まり)、why (してはいけないなら、わけの文言のキー)
  function replaceIn(v, [s, e], from, to, plain) {
    const body = startPos(v, 'reply');
    const kept = [
      ...v.slice(0, body).matchAll(/^(?:[A-Za-z-]+:|[ \t])/gm),
      ...v.matchAll(new RegExp(TAG_IN, 'g')),
      ...v.matchAll(new RegExp(`^${SEP}$`, 'gm')),
    ].map((m) => [m.index, m.index + m[0].length]);
    const re = literal(from);
    const area = v.slice(s, e);
    const found = []; // 置き換える範囲
    for (let m; from && (m = re.exec(area)); ) {
      const a = s + m.index;
      const b = a + m[0].length;
      const at = kept.find(([x, y]) => a < y && b > x);
      if (at) re.lastIndex = at[1] - s; // 変えない所の後ろから探し直す
      else found.push([a, b]);
    }
    const move = (p) => {
      let by = 0;
      for (const [a, b] of found) {
        if (p <= a) break;
        if (p < b) return a + by;
        by += to.length - (b - a);
      }
      return p + by;
    };
    if (!found.length) return { s, e: s, text: '', count: 0, heads: 0, move, why: '' };
    const [first, last] = [found[0][0], found.at(-1)[1]];
    let text = '';
    let p = first;
    for (const [a, b] of found) {
      text += v.slice(p, a) + to;
      p = b;
    }
    // 置き換えた結果が、区切り行やタグ行になってもいけない
    const next = v.slice(0, first) + text + v.slice(last);
    const seps = (x) => x.split('\n').filter((l) => l === SEP).length;
    const why = seps(next) !== seps(v) ? 'readOnly' : tagLines(next, plain).join('\n') !== tagLines(v, plain).join('\n') ? 'tagLine' : '';
    return { s: first, e: last, text, count: found.length, heads: found.filter(([a]) => a < body).length, move, why };
  }

  // 置き換える範囲。scope は 'rest' (カーソルから後ろ。選んでいれば、その中。Emacs の replace-string と同じ)、'buffer' (全体)、
  // 'region' (選んでいる範囲。なければ null)
  function replaceScope(ta, scope) {
    const { selectionStart: s, selectionEnd: e, value } = ta;
    if (scope === 'buffer') return [0, value.length];
    if (s !== e) return [s, e];
    return scope === 'region' ? null : [s, value.length];
  }

  // 下書き ({ ta, plain, put(s, e, text), done(move): カーソルを置いた後に呼ぶ (move は replaceIn のもの) }) の文字を置き換え、カーソルを置く。{ count, heads, why } を返す。
  // カーソルは最後に置き換えた所の後ろへ (Emacs と同じ)。全体を置き換えるときは、書いていた所のまま
  function replace({ ta, plain, put, done }, scope, from, to) {
    const range = replaceScope(ta, scope);
    if (!range) return { count: 0, heads: 0, why: 'replaceNoRegion' };
    const r = replaceIn(ta.value, range, from, to, plain);
    if (r.why || !r.count) return r;
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = ta;
    const point = scope === 'buffer' ? r.move(selectionDirection === 'backward' ? selectionStart : selectionEnd) : r.s + r.text.length;
    if (ta.value.slice(r.s, r.e) !== r.text) put(r.s, r.e, r.text); // 同じ文なら「変更あり」にしない
    ta.setSelectionRange(point, point);
    if (scope === 'buffer') ta.scrollTop = scrollTop;
    done?.(r.move);
    return r;
  }

  // 1 行に収めるために、長い一覧の終わりを省く (絵文字などの途中では切らない)
  function short(list) {
    const chars = [...list];
    return chars.length > 60 ? `${chars.slice(0, 59).join('')}…` : list;
  }

  // 送る前の確かめ。{ error: [文言のキー, 引数...] } か { to: 確認に出す宛先 }
  //  files: 付いているファイル (分からなければ null。確かめない)、plain: タグに見えるだけの行
  function checkSend(text, files, plain) {
    const v = parse(text, plain);
    const all = [...v.to, ...v.cc, ...v.bcc];
    // 名前だけの宛先は、Gmail が候補のどれかに決めてしまうことがあるので送らない
    const bare = all.find((a) => !a.includes('@'));
    if (bare) return { error: ['needAddress', bare] };
    if (!all.length) return { error: ['noRecipient'] };
    const bad = files && tagTrouble(text, files, plain);
    if (bad) return { error: [FAILED[bad.reason], bad.name] };
    const hold = files && filesHold(files, text);
    if (hold) return { error: [FAILED[hold]] };
    return { to: short(all.join(', ')) };
  }

  // 位置 p のある行の先頭 (lastIndexOf は、負の位置を 0 とみなす。先頭が改行だと、p が 0 のときに 1 を返してしまう)
  const lineHead = (v, p) => (p > 0 ? v.lastIndexOf('\n', p - 1) + 1 : 0);

  // カーソルのある行が、どの項目の続きか (折り返した行は前の行の項目)
  function fieldAt(value, pos) {
    let ls = lineHead(value, pos);
    while (ls > 0 && /^[ \t]/.test(value.slice(ls))) ls = lineHead(value, ls - 1);
    const m = value.slice(ls).match(/^([A-Za-z-]+):/);
    return m ? m[1].toLowerCase() : '';
  }

  // 項目 name へ移る先 { at, text, point }。at に text を入れて ('' なら入れない) point へ動く。
  //  あれば項目の終わり (折り返した行も含む。同じ項目が並ぶときは最後のもの)、なければ To、Cc、Bcc、Subject の順になる所に足す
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

  // 最初のカーソルの位置。新しいメールと転送は To: の行末、返信は本文の先頭 (区切り行は行全体で探す。件名に同じ文字があるかもしれない)
  function startPos(text, kind) {
    if (kind === 'new' || kind === 'forward') return text.indexOf('\n');
    const lines = text.split('\n');
    return lines.slice(0, lines.indexOf(SEP) + 1).reduce((n, l) => n + l.length + 1, 0);
  }

  // 区切り行 (--text follows this line--) と添付のタグ行は Emacs の読み取り専用の文字のように、変えたり消したりできなくする。
  //  入力の前に、入力後の内容を計算して区切り行が崩れるなら止める。計算できない入力 (日本語の変換など) は、
  //  入力の後で確かめて元に戻す
  //  (タグ行は、行を丸ごと消すことだけできる)。deny(わけの文言のキー)、plain(): タグに見えるだけの行
  function protect(ta, deny, plain = () => []) {
    let good = { value: ta.value, start: 0, end: 0 };
    // 入力で置き換わる範囲を、入った後の文から求める関数。input で確かめる
    let edit = null;
    const replaced = (s, en) => () => [s, en];
    // old の [s, en) が置き換わって v になったとき、タグ行が崩れたか。範囲が合わない入力 (文字の入れ替えなど) では、行が残っているかを見る
    const changed = (old, v, [s, en]) => {
      const ins = v.slice(s, Math.max(s, v.length - old.length + en));
      if (old.slice(0, s) + ins + old.slice(en) === v) return damage(old, s, en, ins, plain());
      const lines = v.split('\n');
      return tagLines(old, plain()).every((l) => lines.includes(l)) ? '' : 'tagLine';
    };
    ta.addEventListener('beforeinput', (e) => {
      const v = ta.value;
      let s = ta.selectionStart;
      let en = ta.selectionEnd;
      good = { value: v, start: s, end: en };
      const type = e.inputType;
      edit = type.startsWith('history') ? null : replaced(s, en); // 元に戻す・やり直すは、前にあった文に戻るだけ
      // input は、来るならこの関数のすぐ後。来ないとき (文末の Delete など) に残すと、次の切り取り (execCommand は
      // beforeinput を起こさない) を、古い範囲で確かめてしまう
      setTimeout(() => (edit = null));
      let ins = '';
      if (type.startsWith('insert')) {
        if (type === 'insertLineBreak' || type === 'insertParagraph') ins = '\n';
        else if (e.data != null) ins = e.data;
        else if (e.dataTransfer) ins = e.dataTransfer.getData('text/plain');
        else return; // 内容が分からない入力は、入力の後で確かめる
      } else if (type.startsWith('delete') && s === en) {
        const back = type.includes('Backward');
        // 単語や折り返した行をどこまで消すかは、ブラウザが決める。消えた長さから求めて、後で確かめる
        const p = s;
        edit = (now) => (back ? [p - (v.length - now.length), p] : [p, p + (v.length - now.length)]);
        // タグ行の端で単語を消すと、タグの一部が消える
        if (type.includes('Word') && damage(v, back ? Math.max(0, p - 1) : p, back ? p : Math.min(v.length, p + 1), '', plain()) === 'tagLine') {
          e.preventDefault();
          edit = null;
          return deny('tagLine');
        }
        const lineStart = lineHead(v, s);
        let lineEnd = v.indexOf('\n', s);
        if (lineEnd < 0) lineEnd = v.length;
        if (type === 'deleteContentBackward') s = Math.max(0, s - 1);
        else if (type === 'deleteContentForward') en = Math.min(v.length, en + 1);
        else if (back) s = s === lineStart ? Math.max(0, s - 1) : lineStart; // 単語・行の削除は、多めに見積もる
        else en = en === lineEnd ? Math.min(v.length, en + 1) : lineEnd;
      } else if (!type.startsWith('delete')) return;
      const why = damage(v, s, en, ins, plain());
      if (why) {
        // 変換中の入力は止められないので、入った後で戻す (知らせるのもそのとき)
        if (!e.cancelable) return;
        e.preventDefault();
        edit = null; // 入力は起きない
        deny(why);
      }
    });
    ta.addEventListener('input', (e) => {
      // 内容の分からない入力 (日本語の変換など) の後も、戻す先を新しくしておく
      const v = ta.value;
      const why = !intact(v) ? 'readOnly' : edit ? changed(good.value, v, edit(v)) : '';
      edit = null;
      if (!why) {
        good = { value: ta.value, start: ta.selectionStart, end: ta.selectionEnd };
        return;
      }
      e.stopImmediatePropagation();
      ta.value = good.value;
      ta.setSelectionRange(good.start, good.end);
      deny(why);
    });
  }

  // ---------- 補完 (TAB) ----------
  //  Wanderlust と同じく、To / Cc / Bcc の行では宛先を、行頭では項目名を補完する。
  //  候補が 1 つならそのまま入れ、複数なら *Completions* を出す。続けて TAB で候補を順に入れ、Enter で決める。
  //  ta: 下書きの欄、replace(始まり, 終わり, 文): 欄の文を置き換える、suggest(文字): Gmail に宛先の候補を聞く (分からなければ null)、
  //  show(候補の一覧 { cands, idx } か null): 一覧を出す / 消す、echo(文, 種類)、t(文言のキー)、alive(): まだこの下書きを書いているか、
  //  asking(): ミニバッファで聞いている途中か (なくてもよい。途中なら、フォーカスを取って取り消してしまわないように、候補は出さない)
  function completer({ ta, replace, suggest, show, echo, t, alive, asking }) {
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
      const ls = lineHead(v, pos);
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
        if (asking?.()) return;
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
    notDetached: 'detachFailed',
    stray: 'attachStray',
    misplaced: 'tagMisplaced',
    outdated: 'tabOutdated',
  };

  // 書き写せなかったわけのうち、聞いて y なら進めてよいものの質問。ほかは空
  const question = (t, reason, images) =>
    reason === 'changed' ? t('askOverwrite') : reason === 'images' ? t('askDropImages', String(images)) : '';

  return { plainTags, makeTag, tagPlace, sortFiles, tagTrouble, autoTags, filesHold, filesMark, filesNote, damage, SEP, FAILED, MAX_ATTACH, pickFiles, onDropFiles, question, ADDRESS_FIELDS, parse, short, checkSend, startPos, fieldPlace, protect, find, replaceIn, replaceScope, replace, completer };
})();
