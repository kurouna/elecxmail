// キーマップとキーの一覧。? の画面 (content.js)、C-? の別ウィンドウ (content.js)、別ウィンドウを開けないときのページ (help.html) で共有する。
//
// EXM_KEYMAP は Emacs のキーマップと同じ木。キーの名前 → コマンドの名前 (content.js と draft.js の COMMANDS)、または続きのキーマップ (C-x や m のように、
// 次のキーを待つもの)。何段でも重ねられる。キーの名前は exmKeyName の形 (j、C-x、C-O、Space、S-Space、↓ など)。
// 一覧 (EXM_HELP) にはキーを書かず、コマンドの名前からキーマップを引いて作る (割り当てを変えると一覧も変わる)
const EXM_KEYMAP = {
  // フォルダ欄とサマリ (メッセージ欄を見ているときも)
  summary: {
    j: 'down',
    k: 'up',
    n: 'next',
    p: 'prev',
    '↑': 'up',
    '↓': 'down',
    N: 'next-unread',
    P: 'prev-unread',
    Space: 'space',
    Enter: 'enter',
    '-': 'line-back',
    'M-Enter': 'line-back',
    'C-v': 'scroll',
    Backspace: 'scroll-back',
    'S-Space': 'scroll-back',
    '<': 'top',
    '>': 'bottom',
    'M-<': 'first-line',
    'M->': 'last-line',
    E: 'expand',
    M: 'format',
    '.': 'full',
    H: 'toggle-all-headers',
    ',': 'raw',
    y: 'save-part',
    v: 'view-part',
    q: 'folders',
    Tab: 'other-pane',
    'S-Tab': 'other-pane',
    g: 'goto-folder',
    l: 'toggle-folders',
    '[': 'prev-page',
    ']': 'next-page',
    '/': 'search',
    s: 'sync',
    d: 'mark-delete',
    o: 'mark-refile',
    O: 'mark-copy',
    F: 'label-edit',
    'M-o': 'mark-refile-prev',
    'M-O': 'mark-copy-prev',
    e: 'mark-archive',
    '*': 'mark-target',
    x: 'exec',
    u: 'unmark',
    U: 'unmark-all',
    z: 'snooze',
    Z: 'mark-snooze',
    m: { d: 'target-delete', o: 'target-refile', O: 'target-copy', e: 'target-archive', z: 'target-snooze', f: 'target-forward', '!': 'target-unread', R: 'target-read', $: 'target-star', u: 'target-clear', a: 'target-all', '?': 'target-match' },
    '!': 'toggle-unread',
    R: 'mark-read',
    c: 'read-all',
    $: 'star',
    'C-/': 'undo',
    'C-_': 'undo',
    w: 'write',
    a: 'reply',
    A: 'reply-cite',
    f: 'forward',
    'C-u': 'universal-argument',
    '?': 'help',
    'C-?': 'help-window',
    '`': 'hide',
    Q: 'hide',
    'C-O': 'gmail-settings',
    'M-x': 'execute-command',
    'C-c': { o: 'options' },
    'C-x': { '}': 'widen', '{': 'narrow', '^': 'taller' },
    'C-g': 'quit',
  },
  // 下書きバッファ。ここにないキーは、ふつうに文字を打つのに使う
  draft: {
    Tab: 'complete',
    'S-Tab': 'ignore',
    'C-?': 'help-window',
    'M-x': 'execute-command',
    'C-c': { 'C-c': 'send', 'C-k': 'kill', 'C-z': 'save-exit', '`': 'back-to-gmail', 'C-x': { Tab: 'attach', 'C-i': 'attach' } },
    'C-x': { 'C-s': 'save', '}': 'widen', '{': 'narrow', '^': 'taller' },
    'C-g': 'quit',
  },
};

// 専用ウィンドウの下書き (draft.js)。画面内の下書きのキーに、Emacs の編集キーを足したもの (欄の大きさを変える C-x { } ^ は除く)
// 続きのあるキー (C-x) は最後に書く (一覧は、ここに書いた順に出る)
const { 'C-x': _paneOnly, ...exmDraftKeys } = EXM_KEYMAP.draft;
EXM_KEYMAP.draftWindow = {
  ...exmDraftKeys,
  'C-c': {
    ...EXM_KEYMAP.draft['C-c'],
    'C-f': { 'C-t': 'goto-to', 'C-c': 'goto-cc', 'C-b': 'goto-bcc', 'C-s': 'goto-subject' },
    'C-t': 'goto-body',
    'C-d': 'elide-region',
  },
  'C-i': 'complete',
  'C-a': 'beginning-of-line',
  'C-e': 'end-of-line',
  'C-f': 'forward-char',
  'C-b': 'backward-char',
  'C-n': 'next-line',
  'C-p': 'previous-line',
  'M-f': 'forward-word',
  'M-b': 'backward-word',
  'M-<': 'beginning-of-buffer',
  'M->': 'end-of-buffer',
  'C-Space': 'set-mark',
  'C-@': 'set-mark',
  'M-m': 'back-to-indentation',
  'M-{': 'backward-paragraph',
  'M-}': 'forward-paragraph',
  'C-l': 'recenter',
  'C-s': 'isearch-forward',
  'C-r': 'isearch-backward',
  'C-k': 'kill-line',
  'M-d': 'kill-word',
  'M-Backspace': 'backward-kill-word',
  'C-w': 'kill-region',
  'M-w': 'copy-region',
  'C-y': 'yank',
  'M-y': 'yank-pop',
  'C-d': 'delete-char',
  'C-h': 'delete-backward-char',
  'C-o': 'open-line',
  'C-j': 'newline',
  'C-m': 'newline',
  'C-t': 'transpose-chars',
  'M-t': 'transpose-words',
  'M-\\': 'delete-horizontal-space',
  'M-^': 'join-line',
  'M-u': 'upcase-word',
  'M-l': 'downcase-word',
  'M-c': 'capitalize-word',
  'C-/': 'undo-edit',
  'C-_': 'undo-edit',
  'C-z': 'undo-edit',
  'C-Z': 'redo-edit',
  'C-u': 'universal-argument',
  'C-x': { 'C-s': 'save', 'C-x': 'exchange-point-and-mark', h: 'mark-whole-buffer', 'C-o': 'delete-blank-lines', u: 'undo-edit' },
};

// 押したキーをキーマップの名前にする。Ctrl は C-、Alt は M-、Command は s- を付ける。
// Ctrl と一緒の文字は、Shift を押したときだけ大文字 (CapsLock がオンでも C-u のように効く)。C-? は配列によって e.key が ? にならないので位置でも見る
// Mac の Option+Shift+, (M-<) は e.key が ¯ になるので、キーの位置から決める。e.key が ASCII の記号なら使わない (< が別のキーの配列で、別の文字を M-< にしない)
// ime は専用ウィンドウだけで真にする (Gmail のタブで行うと、キーの解釈が変わってしまう):
//  日本語入力がオンのときの Ctrl / Alt とキーは e.key が Process になることがあり、これもキーの位置から決める
const EXM_IME_CODES = { Space: 'Space', Slash: '/', Minus: '-', Equal: '=', Comma: ',', Period: '.' };
const EXM_IME_SHIFTED = { Minus: '_', Comma: '<', Period: '>' };
function exmImeKey(e) {
  if (e.key !== 'Process' || !(e.ctrlKey || e.altKey)) return e.key;
  const c = e.code || '';
  if (/^Key[A-Z]$/.test(c)) return e.shiftKey ? c.slice(3) : c.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(c) && !e.shiftKey) return c.slice(5);
  return (e.shiftKey && EXM_IME_SHIFTED[c]) || EXM_IME_CODES[c] || e.key;
}
function exmKeyName(e, { ime = false } = {}) {
  if (exmHelpWindowKey(e)) return 'C-?';
  let k = { ' ': 'Space', ArrowUp: '↑', ArrowDown: '↓' }[e.key] ?? (ime ? exmImeKey(e) : e.key);
  // Mac の Option+o は e.key が ø になるので、Alt のときは英字でなければ e.code (キーの場所) から文字を決める
  if (e.altKey && !/^[a-z]$/i.test(k) && /^Key[A-Z]$/.test(e.code || '')) k = e.code.slice(3);
  if (e.altKey && e.shiftKey && k !== 'Process' && !/^[\x20-\x7e]$/.test(k)) k = { Comma: '<', Period: '>' }[e.code] ?? k;
  if (/^[a-z]$/i.test(k) && (e.ctrlKey || e.altKey || e.metaKey)) k = e.shiftKey ? k.toUpperCase() : k.toLowerCase();
  else if (e.shiftKey && (k === 'Space' || k === 'Tab')) k = `S-${k}`;
  // Command は s- (どのキーマップにもない。Cmd+O などはブラウザに任せる)
  return `${e.metaKey ? 's-' : ''}${e.altKey ? 'M-' : ''}${e.ctrlKey ? 'C-' : ''}${k}`;
}

// 一覧の行。[説明の文言のキー, [コマンドの名前, ...]]。{ keys } はキーマップにない書き方 (C-u a のような引数付き)。見出しは [見出しの文言のキー]。
// 3 つ目の 'draftWindow' は、専用ウィンドウの下書きを使う設定のときだけ出す行
const EXM_HELP = [
  ['helpSec_view'],
  ['help_move', ['down', 'up', 'next', 'prev']],
  ['help_ends', ['first-line', 'last-line']],
  ['help_unread', ['next-unread', 'prev-unread']],
  ['help_show', ['space', 'enter']],
  ['help_scroll', ['space', 'scroll', 'scroll-back', 'top', 'bottom']],
  ['help_lineBack', ['line-back']],
  ['help_expand', ['expand']],
  ['help_format', ['format']],
  ['help_full', ['full']],
  ['help_headers', ['toggle-all-headers', 'raw']],
  ['help_parts', ['save-part', 'view-part']],
  ['helpSec_folder'],
  ['help_folder', ['folders', 'other-pane', 'goto-folder']],
  ['help_firstUnread', [{ keys: 'f' }]],
  ['help_toggleFolders', ['toggle-folders']],
  ['help_page', ['prev-page', 'next-page']],
  ['help_search', ['search']],
  ['help_sync', ['sync']],
  ['helpSec_mark'],
  ['help_mark', ['mark-delete', 'mark-refile', 'mark-archive', 'mark-target']],
  ['help_copy', ['mark-copy']],
  ['help_labels', ['label-edit']],
  ['help_prevDest', ['mark-refile-prev', 'mark-copy-prev']],
  ['help_exec', ['exec']],
  ['help_unmark', ['unmark', 'unmark-all', 'target-clear']],
  ['help_snooze', ['snooze', 'mark-snooze']],
  ['help_target', ['target-delete', 'target-refile', 'target-copy', 'target-archive', 'target-snooze', 'target-all']],
  ['help_targetMatch', ['target-match']],
  ['help_targetFlags', ['target-unread', 'target-read', 'target-star', { keys: 'C-u m $' }]],
  ['help_toggleUnread', ['toggle-unread']],
  ['help_read', ['mark-read', 'read-all']],
  ['help_star', ['star']],
  ['help_undo', ['undo']],
  ['helpSec_write'],
  ['help_write', ['write']],
  ['help_reply', ['reply', 'reply-cite', { keys: 'C-u a' }, { keys: 'C-u A' }, 'forward']],
  ['help_targetForward', ['target-forward']],
  ['help_reedit', ['expand']],
  ['helpSec_draft'],
  ['help_send', ['send']],
  ['help_kill', ['kill']],
  ['help_saveExit', ['save-exit']],
  ['help_save', ['save']],
  ['help_back', ['back-to-gmail']],
  ['help_complete', ['complete']],
  ['help_attach', ['attach']],
  ['help_replace', [{ keys: 'M-x replace-string' }, { keys: 'M-x replace-string-buffer' }, { keys: 'M-x replace-string-region' }]],
  ['help_isearch', ['isearch-forward', 'isearch-backward', { keys: 'M-x isearch-forward' }, { keys: 'M-x isearch-backward' }]],
  ['help_gotoField', ['goto-to', 'goto-cc', 'goto-bcc', 'goto-subject'], 'draftWindow'],
  ['help_gotoBody', ['goto-body'], 'draftWindow'],
  ['help_editMove', ['beginning-of-line', 'end-of-line', 'forward-char', 'backward-char', 'next-line', 'previous-line'], 'draftWindow'],
  ['help_editWord', ['forward-word', 'backward-word'], 'draftWindow'],
  ['help_editPara', ['backward-paragraph', 'forward-paragraph', 'back-to-indentation'], 'draftWindow'],
  ['help_editBuffer', ['beginning-of-buffer', 'end-of-buffer'], 'draftWindow'],
  ['help_editMark', ['set-mark', 'exchange-point-and-mark', 'mark-whole-buffer'], 'draftWindow'],
  ['help_editKill', ['kill-line', 'kill-word', 'backward-kill-word', 'kill-region'], 'draftWindow'],
  ['help_editElide', ['elide-region'], 'draftWindow'],
  ['help_editCopy', ['copy-region'], 'draftWindow'],
  ['help_editYank', ['yank', 'yank-pop'], 'draftWindow'],
  ['help_editDelete', ['delete-char', 'delete-backward-char', 'open-line', 'newline'], 'draftWindow'],
  ['help_editFix', ['transpose-chars', 'transpose-words', 'delete-horizontal-space', 'join-line', 'delete-blank-lines'], 'draftWindow'],
  ['help_editCase', ['upcase-word', 'downcase-word', 'capitalize-word'], 'draftWindow'],
  ['help_editUndo', ['undo-edit'], 'draftWindow'],
  ['help_editRedo', ['redo-edit'], 'draftWindow'],
  ['help_editCenter', ['recenter'], 'draftWindow'],
  ['helpSec_other'],
  ['help_arg', ['universal-argument']],
  ['help_mx', ['execute-command']],
  ['help_help', ['help']],
  ['help_window', ['help-window']],
  ['help_hide', ['hide']],
  ['help_options', ['options']],
  ['help_gmailSettings', ['gmail-settings']],
  ['help_resize', ['widen', 'narrow', 'taller']],
];

// 一覧の行 [説明の文言のキー, キーの並び (見出しは undefined)]。draftWindow は、専用ウィンドウの下書きを使う設定か
const exmHelpRows = (draftWindow) =>
  EXM_HELP.filter((row) => !row[2] || draftWindow).map(([key, cmds]) => [key, cmds && exmHelpKeys(cmds, draftWindow)]);

// 一覧の 1 行のキー。続いて並ぶコマンドのまとまりごとに、キーマップ (サマリ、下書きの順) をキーマップの順にたどって、
// そのどれかになるキーの並びを集める (j k n p ↑ ↓ のように、キーマップに書いた順に出る)。{ keys } はその位置にそのまま入れる
function exmHelpKeys(items, draftWindow) {
  const maps = Object.entries(EXM_KEYMAP).filter(([name]) => name !== 'draftWindow' || draftWindow);
  const keys = [];
  const walk = (map, cmds, pre) => {
    for (const [k, v] of Object.entries(map)) {
      const seq = pre ? `${pre} ${k}` : k;
      if (typeof v === 'object') walk(v, cmds, seq);
      else if (cmds.has(v) && !keys.includes(seq)) keys.push(seq);
    }
  };
  let group = [];
  const flush = () => {
    if (group.length) for (const [, map] of maps) walk(map, new Set(group), '');
    group = [];
  };
  for (const item of items) {
    if (typeof item === 'object') {
      flush();
      keys.push(item.keys);
    } else group.push(item);
  }
  flush();
  return keys;
}

// 別ウィンドウの見た目 (端末風の画面と同じ色)。ページの CSP に止められないように、文字列から CSSStyleSheet を作って使う
const EXM_HELP_CSS = `
:root {
  --bg: #1d1f21; --fg: #c5c8c6; --dim: #7c7f7d; --key: #f0c674; --sec: #b294bb; --line: #2f3236;
  color-scheme: dark;
}
:root[data-theme='light'] {
  --bg: #fbfaf5; --fg: #2b2b2b; --dim: #8a8a85; --key: #a1490f; --sec: #6c3d84; --line: #dedbd0;
  color-scheme: light;
}
html, body { margin: 0; background: var(--bg); color: var(--fg); }
body {
  font: 13px/1.5 'BIZ UDGothic', 'HackGen Console NF', 'HackGen Console', 'Osaka-Mono', 'MS Gothic', 'Noto Sans Mono CJK JP', ui-monospace, monospace;
  padding: 8px 12px 12px;
}
h1 { font-size: 14px; margin: 0 0 4px; }
table { border-collapse: collapse; width: 100%; }
th { text-align: left; color: var(--sec); font-weight: bold; padding: 10px 0 2px; border-bottom: 1px solid var(--line); }
td { padding: 1px 0; vertical-align: top; }
td.k { color: var(--key); padding-right: 2ch; width: 42%; }
.exm-kc { display: inline-block; white-space: pre; border: 1px solid var(--dim); border-radius: 3px; padding: 0 5px; margin: 1px 5px 1px 0; line-height: 1.35; }
p { color: var(--dim); margin: 10px 0 0; }
header { position: sticky; top: 0; background: var(--bg); padding-bottom: 4px; }
input.exm-filter {
  width: 100%; box-sizing: border-box; font: inherit; color: var(--fg); background: var(--bg);
  border: 1px solid var(--line); padding: 2px 6px; outline: none;
}
input.exm-filter:focus { border-color: var(--key); }
input.exm-filter::placeholder { color: var(--dim); }
`;

// C-? (Ctrl+Shift+/) か。配列によって e.key が ? にならないこともあるので、キーの位置でも見る
const exmHelpWindowKey = (e) => e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '?' || (e.code === 'Slash' && e.shiftKey));

// やめるキー (C-g と、入力欄での Escape) か。日本語入力がオンのときの C-g は、文字ではなくキーの位置で分かる
const exmIsQuit = (e) => e.ctrlKey && (e.key.toLowerCase() === 'g' || (e.key === 'Process' && e.code === 'KeyG'));
const exmQuitKey = (e) => e.key === 'Escape' || exmIsQuit(e);

// キーを 1 つずつ枠で囲んだ要素にする (端末風の画面の ? と、別ウィンドウで使う)
function exmKeyChips(doc, keys) {
  return keys.map((k) => {
    const e = doc.createElement('span');
    e.className = 'exm-kc';
    e.textContent = k;
    return e;
  });
}

// キーの一覧を doc の中に作る (innerHTML は使わない)。作り直すときは、絞り込みの文字とフォーカスを引き継ぐ。t は文言を返す関数、draftWindow は exmHelpRows と同じ
function exmHelpDoc(doc, t, draftWindow, onLeave) {
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const table = el('table');
  const sections = []; // [見出しの行, [キーの行と、絞り込みに使う文字]]
  for (const [key, keys] of exmHelpRows(draftWindow)) {
    const tr = el('tr');
    if (keys == null) {
      const th = el('th', '', t(key));
      th.colSpan = 2;
      tr.append(th);
      sections.push([tr, []]);
    } else {
      const td = el('td', 'k');
      td.append(...exmKeyChips(doc, keys));
      tr.append(td, el('td', '', t(key)));
      sections.at(-1)[1].push([tr, `${keys.join('  ')} ${t(key)}`.toLowerCase()]);
    }
    table.append(tr);
  }
  doc.title = `${t('appName')} - ${t('helpTitle')}`;
  doc.documentElement.lang = t('htmlLang');
  const sheet = new doc.defaultView.CSSStyleSheet();
  sheet.replaceSync(EXM_HELP_CSS);
  doc.adoptedStyleSheets = [sheet];

  // 絞り込み: 空白で区切った語をすべて含む行 (キーか説明。大文字・小文字は区別しない) だけを出す。Escape か C-g で空にする。
  // Enter か、空のときの Escape と C-g で欄から抜ける (続けて onLeave を呼ぶ)
  const old = doc.querySelector('.exm-filter');
  const focused = !!old && doc.activeElement === old;
  const filter = el('input', 'exm-filter');
  filter.value = old?.value || '';
  filter.type = 'search';
  filter.placeholder = t('helpFilter');
  filter.spellcheck = false;
  filter.autocomplete = 'off';
  const none = el('p', 'exm-nomatch', t('helpNoMatch'));
  none.hidden = true;
  const apply = () => {
    const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    let any = false;
    for (const [head, rows] of sections) {
      let hit = false;
      for (const [tr, text] of rows) {
        tr.hidden = !words.every((w) => text.includes(w));
        hit ||= !tr.hidden;
      }
      head.hidden = !hit;
      any ||= hit;
    }
    none.hidden = any;
  };
  filter.addEventListener('input', apply);
  filter.addEventListener('keydown', (e) => {
    if (e.isComposing || (e.key !== 'Enter' && !exmQuitKey(e))) return; // 変換中のキーは IME のもの
    e.preventDefault();
    if (e.key === 'Enter' || !filter.value) {
      filter.blur();
      return onLeave?.();
    }
    filter.value = '';
    apply();
  });
  const header = el('header');
  header.append(el('h1', '', doc.title), filter);
  doc.body.replaceChildren(header, table, none, el('p', '', t('helpWindowNote')));
  apply();
  if (focused) filter.focus();
  return filter;
}
