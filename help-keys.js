// キーの一覧。? の画面 (content.js)、C-? の別ウィンドウ (content.js)、別ウィンドウを開けないときのページ (help.html) で共有する。
// 各行は [説明の文言のキー, [キー, ...]]。見出しは [見出しの文言のキー]。
// キーは 1 つずつ枠で囲んで並べる (m d は 2 つ続けて押すキー、j と k は別々のキー。/ などの区切りの文字はキーと紛れるので使わない)
const EXM_HELP = [
  ['helpSec_view'],
  ['help_move', ['j', 'k', 'n', 'p', '↑', '↓']],
  ['help_unread', ['N', 'P']],
  ['help_show', ['Space', 'Enter']],
  ['help_scroll', ['Space', 'C-v', 'Backspace', '<', '>']],
  ['help_expand', ['E']],
  ['help_format', ['M']],
  ['help_full', ['.']],
  ['helpSec_folder'],
  ['help_folder', ['q', 'Tab', 'g']],
  ['help_page', ['[', ']']],
  ['help_search', ['/']],
  ['help_sync', ['s']],
  ['helpSec_mark'],
  ['help_mark', ['d', 'o', 'e', '*']],
  ['help_exec', ['x']],
  ['help_unmark', ['u', 'U', 'm u']],
  ['help_snooze', ['z', 'Z']],
  ['help_target', ['m d', 'm o', 'm z', 'm a']],
  ['help_toggleUnread', ['!']],
  ['help_star', ['$']],
  ['help_undo', ['C-/']],
  ['helpSec_write'],
  ['help_write', ['w']],
  ['help_reply', ['a', 'A', 'C-u a', 'f']],
  ['helpSec_draft'],
  ['help_send', ['C-c C-c']],
  ['help_kill', ['C-c C-k']],
  ['help_saveExit', ['C-c C-z']],
  ['help_save', ['C-x C-s']],
  ['help_back', ['C-c `']],
  ['help_complete', ['TAB']],
  ['helpSec_other'],
  ['help_window', ['C-?']],
  ['help_hide', ['`', 'Q']],
  ['help_options', ['O']],
  ['help_gmailSettings', ['C-O']],
  ['help_resize', ['C-x }', 'C-x {', 'C-x ^']],
];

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

// キーを 1 つずつ枠で囲んだ要素にする (端末風の画面の ? と、別ウィンドウで使う)
function exmKeyChips(doc, keys) {
  return keys.map((k) => {
    const e = doc.createElement('span');
    e.className = 'exm-kc';
    e.textContent = k;
    return e;
  });
}

// キーの一覧を doc の中に作る (innerHTML は使わない)。t は文言を返す関数
function exmHelpDoc(doc, t) {
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const table = el('table');
  const sections = []; // [見出しの行, [キーの行と、絞り込みに使う文字]]
  for (const [key, keys] of EXM_HELP) {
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

  // 絞り込み: 空白で区切った語をすべて含む行 (キーか説明。大文字・小文字は区別しない) だけを出す。Escape で空にする
  const filter = el('input', 'exm-filter');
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
    if (e.key !== 'Escape' || !filter.value) return;
    e.preventDefault();
    filter.value = '';
    apply();
  });
  const header = el('header');
  header.append(el('h1', '', doc.title), filter);
  doc.body.replaceChildren(header, table, none, el('p', '', t('helpWindowNote')));
  return filter;
}
