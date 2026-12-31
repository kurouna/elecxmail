// 押したキーでキーマップ (help-keys.js の EXM_KEYMAP) をたどる処理と、ミニバッファ (いちばん下の入力)。
// Gmail のタブ (content.js) と専用ウィンドウ (draft.js) で共有する。
const exmKeys = (() => {
  // 単独で押されても何もしないキー
  const MODIFIERS = ['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'];
  const isModifier = (e) => MODIFIERS.includes(e.key);

  // 待っているキー (C-x や m のあと) と C-u の引数を捨てる。待っていたら真。holder はそれを覚えておくもの { seq, uarg }
  function reset(holder) {
    const pending = isPending(holder);
    holder.seq = [];
    holder.uarg = null;
    return pending;
  }
  const isPending = (holder) => holder.seq.length > 0 || holder.uarg != null;

  // キーマップ map を、押したキーでたどる (Emacs と同じ)。続きのキーマップに来たら次のキーを待ち (エコー欄に C-x- のように出す)、
  // コマンドに来たら exec(コマンドの名前, C-u の引数 (なければ null)) を呼ぶ。途中の C-g はやめる。
  // C-u は引数 4 (続けて押すと 16、64…)、C-u のあとの数字はその数 (C-u 3 j)。
  //  name: 押したキーの名前 (exmKeyName)、echo(文, 種類)、t(文言のキー, 引数)、
  //  refuse(entry): 文言を返したら、そのキーは使わない、block(e): 割り当てがなくてもブラウザに渡さないキーか、
  //  undefinedKey(キーの並び): 割り当てのないキーを止めたとき
  // キーを使ったら真 (ブラウザや Gmail には渡さない)
  const ARG_MAX = 9999;
  function run(e, map, holder, { name, echo, t, exec, refuse, block, undefinedKey }) {
    if (isModifier(e)) return false;
    const pending = isPending(holder);
    const typed = () => [holder.uarg?.text, ...holder.seq].filter(Boolean).join(' ');
    const node = holder.seq.reduce((m, k) => m[k], map);
    const entry = Object.hasOwn(node, name) ? node[name] : undefined;
    if (!entry && !pending) {
      if (!block(e)) return false;
      e.preventDefault();
      undefinedKey(name);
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
      reset(holder);
      echo(t('quit'));
      return true;
    }
    if (!entry) {
      const seq = `${typed()} ${name}`;
      reset(holder);
      undefinedKey(seq);
      return true;
    }
    const refused = refuse?.(entry);
    if (refused) {
      reset(holder);
      echo(refused, 'exm-warn');
      return true;
    }
    if (typeof entry === 'object') {
      holder.seq.push(name);
      echo(`${typed()}-`);
      return true;
    }
    reset(holder);
    exec(entry, u ? u.n : null);
    return true;
  }

  return { isModifier, isPending, reset, run };
})();

// 補完の候補 c に共通する先頭 (大文字・小文字は区別しない。綴りは最初の候補のもの)
function exmCommonPrefix(c) {
  let p = c[0];
  for (const n of c) while (!n.toLowerCase().startsWith(p.toLowerCase())) p = p.slice(0, -1);
  return p;
}

// ミニバッファ (エコー欄での入力)。
//  el: エコー欄の要素、t(文言のキー)、echo(文, 種類)、
//  setMini(しるし): 入力が始まったらその入力のしるし、終わったら null を渡す、mini(): いまのしるし、focus(): 終わった後にフォーカスを戻す、
//  ready(): 答えを使ってよいか (拡張機能を更新した後は、答えも取り消しも伝えずに終わる)、
//  draft(): 書いている下書き (なければ null。M-x replace-string と検索で使う)。
//   { ta, plain, busy: いまは変えられないか, put, done (exmDraft.replace)、go(p): 検索を終えて、カーソルを p へ動かす、
//     pass(e): 検索を終えて、そのキーのコマンドを動かす (編集のキーがある専用ウィンドウだけ) }
function exmMinibuffer({ el, t, echo, mini, setMini, focus, ready = () => true, draft = () => null }) {
  const make = (tag, props, text) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };

  // 入力欄の右に、補完の候補や案内を出す
  function hint(text) {
    let e = el.querySelector('.exm-hint');
    if (!e) el.append((e = make('span', { class: 'exm-hint' })));
    e.textContent = text ? `  [${text}]` : '';
  }

  // raw: 答えの前後の空白を残す。
  // live: 打っている間も動くもの (検索)。input(文字): 文字が変わった (変換中は呼ばない)、key(e, { input, finish }): キーを使ったら真、
  //  end(): 入力が終わった (答えを使えないときも、onDone / onCancel の前に必ず呼ぶ)
  function prompt(label, { complete, onDone, onCancel, single, raw = false, initial = '', live = null }) {
    const input = make('input', { class: 'exm-input', type: 'text', spellcheck: 'false', autocomplete: 'off' });
    input.value = initial;
    // 1 文字で答える確認では、日本語入力が始まらないように読み取り専用にする (キーは届く)
    if (single) input.readOnly = true;
    setMini({}); // 入力中のしるし (どの入力かは、このオブジェクトで見分ける)
    el.className = 'exm-echo';
    el.replaceChildren(make('span', { class: 'exm-prompt' }, label), input);
    const finish = (value) => {
      setMini(null);
      if (el.contains(input)) el.replaceChildren(); // 画面を片づけるときに出した文は消さない
      focus();
      live?.end();
      if (!ready()) return;
      if (value != null) onDone(value);
      else onCancel?.();
    };
    const quit = () => {
      finish(null);
      if (ready()) echo(t('quit'));
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      // y-or-n-p: 1 文字で答える。入力欄には何も入れず、Enter でも決めない。
      // 日本語入力がオンでも答えられるように、文字ではなくキーの位置 (KeyY / KeyN) で見る
      if (single) {
        e.preventDefault();
        if (exmQuitKey(e)) return quit();
        if (exmKeys.isModifier(e) || e.ctrlKey || e.altKey || e.metaKey) return;
        // ふだんは押した文字で見る (配列が違っても y は y)。日本語入力中 (Process) や全角の文字のときだけ、キーの位置で見る
        let k = e.key;
        if (!/^[\x21-\x7e]$/.test(k)) k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : k.normalize('NFKC');
        const v = single(k);
        if (v == null) hint(t('answerYN'));
        else finish(v);
        return;
      }
      if (e.isComposing) return;
      if (live?.key(e, { input, finish })) {
        e.preventDefault();
      } else if (e.key === 'Enter') {
        e.preventDefault(); // フォーカスが下書きに戻ってから、改行が入らないように
        finish(raw ? input.value : input.value.trim());
      } else if (exmQuitKey(e)) {
        e.preventDefault();
        quit();
      } else if (e.key === 'Tab' && complete) {
        e.preventDefault();
        const { value, hint: text } = complete(input.value);
        input.value = value;
        hint(text || '');
      }
    });
    input.addEventListener('keypress', (e) => e.stopPropagation());
    if (live) {
      input.addEventListener('input', (e) => e.isComposing || live.input(input.value));
      input.addEventListener('compositionend', () => live.input(input.value));
    }
    // 欄からフォーカスが外れたら取り消す (すぐ後に別の入力が始まっていたら、そちらは取り消さない)
    input.addEventListener('blur', () => {
      const mine = mini();
      if (mine) setTimeout(() => mini() === mine && finish(null), 0);
    });
    input.focus();
    // 初期値があれば、カーソルは末尾に (そのまま書き足せるように)
    if (initial) input.setSelectionRange(initial.length, initial.length);
  }

  // y / n で確かめる
  // Emacs と同じ 2 種類の確認。
  //  y-or-n-p: y か n を 1 文字押すだけ (送信)
  //  yes-or-no-p: yes か no を入力して Enter (下書きの破棄。Wanderlust の C-c C-k と同じ)
  function ask(question, yes, { full = false, onNo = null, onCancel = null } = {}) {
    const no = () => {
      if (onNo) return onNo();
      echo(t('quit'));
      onCancel?.();
    };
    if (!full) {
      return prompt(`${question} (y or n) `, {
        single: (key) => (/^[yY]$/.test(key) ? true : /^[nN]$/.test(key) ? false : null),
        onDone: (v) => (v ? yes() : no()),
        onCancel,
      });
    }
    prompt(`${question} (yes or no) `, {
      onDone: (v) => {
        const a = v.toLowerCase();
        if (a === 'yes') yes();
        else if (a === 'no') no();
        else {
          // yes / no 以外は、Emacs と同じく聞き直す
          ask(question, yes, { full, onNo, onCancel });
          hint(t('answerYesNo'));
        }
      },
      onCancel,
    });
  }

  // M-x: 名前で動かすコマンド (version は elecxmail の版。wl-version は Wanderlust での名前)
  const showVersion = () => chrome.runtime?.id && echo(`elecxmail ${chrome.runtime.getManifest().version}`); // 拡張機能を更新した後の古いタブでは使えない
  // 下書きの文字を置き換える。scope は exmDraft.replaceScope と同じ
  const replaceString = (scope) => () => {
    const { ta } = draft() || {};
    const refuse = (why, ...subs) => echo(t(why, ...subs), 'exm-warn');
    // 聞いている間に、下書きが閉じたり、書き写しが始まったりすることがあるので、答えるたびに確かめる
    const trouble = () => {
      const d = draft();
      return !d || d.ta !== ta ? 'replaceDraftOnly' : d.busy ? 'draftBusy' : exmDraft.replaceScope(ta, scope) ? '' : 'replaceNoRegion';
    };
    if (trouble()) return refuse(trouble());
    prompt(t('replaceFrom'), {
      raw: true,
      onDone(from) {
        if (!from) return echo(t('quit'));
        if (trouble()) return refuse(trouble());
        prompt(t('replaceTo', exmDraft.short(from)), {
          raw: true,
          onDone(to) {
            if (trouble()) return refuse(trouble());
            const { count, heads, why } = exmDraft.replace(draft(), scope, from, to);
            if (why) refuse(why);
            else if (!count) refuse('replaceNone', exmDraft.short(from));
            else echo(heads ? t('replacedHeads', String(count), String(heads)) : t('replaced', String(count)));
          },
        });
      },
    });
  };

  // C-s / C-r (M-x isearch-forward / isearch-backward)。Emacs と同じく、打つたびに次に見つかる所へ移る。
  //  C-s / C-r: 次 / 前へ (向きを変えた最初の 1 回は、同じ所のまま)。見つからなくなってからもう一度押すと、反対の端から探す。
  //   何も入れていなければ、前に探した文字を使う
  //  Enter: 見つけた所で終える。C-g: 始めた所に戻る (見つからなくなっていれば、まず最後に見つかったときに戻る)
  //  Backspace: C-s / C-r を 1 回ずつ取り消し、取り消すものがなければ 1 文字消す。C-w: 続きの単語を足す
  //  ほかの編集のキーは、見つけた所で終えてから、そのキーの仕事をする (専用ウィンドウだけ)
  let lastSearch = '';
  const SEARCH_IGNORE = new Set(['Tab', 'S-Tab', 'C-i', 'C-j', 'C-y', 'M-y']); // フォーカスを動かすキーと、探す文字に使えないキー
  function isearch(dir) {
    const { ta } = draft() || {};
    if (!ta) return echo(t('replaceDraftOnly'), 'exm-warn');
    const start = exmEdit.point(ta);
    const { scrollTop } = ta;
    const light = exmEdit.highlighter(ta);
    // いまの様子。hit: 最後に見つけた所、from と to: 次に文字を変えたときに探す範囲 (exmDraft.find)、good: 最後に見つかっていたときの様子
    let now = { dir, text: '', from: start, to: start, hit: null, failed: false, wrapped: false };
    now.good = now;
    const steps = []; // C-s / C-r を押す前の様子
    const set = (next) => {
      now = { ...now, ...next };
      if (!now.failed) now.good = now;
    };
    const point = () => (now.hit ? (now.dir > 0 ? now.hit.e : now.hit.s) : now.from);
    const label = (d) => t(d > 0 ? 'isearch' : 'isearchBackward');

    function show() {
      const key = now.dir > 0 ? 'C-s' : 'C-r';
      el.querySelector('.exm-prompt').textContent = label(now.dir);
      hint(now.failed ? t('isearchFailed', key) : now.wrapped ? t('isearchWrapped') : '');
      exmEdit.reveal(ta, false, point());
      light.show(now.hit);
    }
    // 打った文字が変わった
    function type(text) {
      const hit = exmDraft.find(ta.value, text, now.dir, now.from, now.to);
      set({ text, hit: hit || (text ? now.hit : null), failed: !hit && !!text });
      show();
    }
    function again(d, input) {
      const turned = d !== now.dir;
      const p = point();
      if (!now.text) {
        if (turned) set({ dir: d, from: p, to: p });
        if (!lastSearch) {
          show();
          return hint(t('isearchNone'));
        }
        input.value = lastSearch;
        return type(lastSearch);
      }
      steps.push(now);
      const end = ta.value.length;
      const wrap = !turned && now.failed;
      const from = wrap ? (d > 0 ? 0 : end) : p;
      const hit = exmDraft.find(ta.value, now.text, d, from, from);
      const wrapped = wrap || (now.wrapped && !turned);
      if (hit) set({ dir: d, hit, from: hit.s, to: wrap ? end : turned ? p : now.to, failed: false, wrapped });
      else set({ dir: d, failed: true, wrapped });
      show();
    }
    function back(state, input) {
      now = state;
      input.value = now.text;
      show();
    }

    function key(e, { input, finish }) {
      const name = exmKeyName(e, { ime: true });
      const { selectionStart: s, selectionEnd: end } = input;
      if (name === 'C-s' || name === 'C-r') again(name === 'C-s' ? 1 : -1, input);
      else if (exmQuitKey(e)) {
        if (!now.failed) return false;
        const i = steps.indexOf(now.good);
        if (i >= 0) steps.length = i;
        back(now.good, input);
      } else if (name === 'Backspace' || name === 'C-h') {
        if (steps.at(-1)?.text === input.value && s === end) back(steps.pop(), input);
        else if (name === 'Backspace') return false;
        else {
          input.setRangeText('', s === end ? exmEdit.prevChar(input.value, s) : s, end, 'end');
          type(input.value);
        }
      } else if (name === 'C-w') {
        const p = now.hit ? now.hit.e : now.from;
        const word = ta.value.slice(p, Math.min(exmEdit.forwardWord(ta.value, p), exmEdit.lineEnd(ta.value, p)));
        if (now.failed || !word) return true;
        // 小文字だけで探しているときは、足す文字も小文字にする (大文字・小文字を区別しないまま)
        input.value += now.text === now.text.toLowerCase() ? word.toLowerCase() : word;
        set({ to: ta.value.length });
        type(input.value);
      } else if (name === 'C-m') finish(input.value);
      else if (SEARCH_IGNORE.has(name)) return true;
      else {
        const { pass } = draft() || {};
        if (!pass || !Object.hasOwn(EXM_KEYMAP.draftWindow, name)) return false;
        finish(input.value);
        pass(e);
      }
      return true;
    }

    prompt(label(dir), {
      raw: true,
      live: {
        input: type,
        key,
        end() {
          light.end();
          if (now.text) lastSearch = now.text;
        },
      },
      onDone() {
        // 探している間に、下書きが閉じることがある
        const d = draft();
        if (now.hit && d?.ta === ta) d.go(point());
      },
      onCancel() {
        // 下書きをクリックしてやめたときは、クリックした所のまま
        if (exmEdit.point(ta) === start) ta.scrollTop = scrollTop;
      },
    });
  }

  const EXTENDED = new Map([
    ['version', showVersion],
    ['wl-version', showVersion],
    ['replace-string', replaceString('rest')],
    ['replace-string-buffer', replaceString('buffer')],
    ['replace-string-region', replaceString('region')],
    ['isearch-forward', () => isearch(1)],
    ['isearch-backward', () => isearch(-1)],
  ]);
  function executeCommand() {
    prompt('M-x ', {
      complete(v) {
        const c = [...EXTENDED.keys()].filter((n) => n.startsWith(v.trim()));
        if (c.length < 2) return { value: c[0] ?? v };
        return { value: exmCommonPrefix(c) || v, hint: c.join('  ') };
      },
      onDone(v) {
        if (!v) return;
        const run = EXTENDED.get(v);
        if (run) run();
        else echo(t('noCommand', v), 'exm-warn');
      },
    });
  }

  return { prompt, ask, hint, executeCommand, isearch };
}
