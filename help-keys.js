// キーの一覧。? の画面 (content.js)、C-? の別ウィンドウ (content.js)、別ウィンドウを開けないときのページ (help.html) で共有する。
// 各行は [説明の文言のキー, キー]。見出しは [見出しの文言のキー]
const EXM_HELP = [
  ['helpSec_view'],
  ['help_move', 'j k  n p  ↑ ↓'],
  ['help_unread', 'N P'],
  ['help_show', 'Space  Enter'],
  ['help_scroll', 'Space  C-v  Backspace  < >'],
  ['help_expand', 'E'],
  ['help_format', 'M'],
  ['help_full', '.'],
  ['helpSec_folder'],
  ['help_folder', 'q  Tab  g'],
  ['help_page', '[ ]'],
  ['help_search', '/'],
  ['help_sync', 's'],
  ['helpSec_mark'],
  ['help_mark', 'd  o  e  *'],
  ['help_exec', 'x'],
  ['help_unmark', 'u  U  m u'],
  ['help_target', 'm d  m o  m a'],
  ['help_toggleUnread', '!'],
  ['help_star', '$'],
  ['help_undo', 'C-/'],
  ['helpSec_write'],
  ['help_write', 'w'],
  ['help_reply', 'a  A  C-u a  f'],
  ['helpSec_draft'],
  ['help_send', 'C-c C-c'],
  ['help_kill', 'C-c C-k'],
  ['help_saveExit', 'C-c C-z'],
  ['help_save', 'C-x C-s'],
  ['help_back', 'C-c `'],
  ['help_complete', 'TAB'],
  ['helpSec_other'],
  ['help_window', 'C-?'],
  ['help_hide', '`  Q'],
  ['help_options', 'O'],
  ['help_resize', 'C-x }  C-x {  C-x ^'],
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
td.k { color: var(--key); white-space: pre; padding-right: 2ch; width: 1%; }
p { color: var(--dim); margin: 10px 0 0; }
`;

// キーの一覧を doc の中に作る (innerHTML は使わない)。t は文言を返す関数
function exmHelpDoc(doc, t) {
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const table = el('table');
  for (const [key, keys] of EXM_HELP) {
    const tr = el('tr');
    if (keys == null) {
      const th = el('th', '', t(key));
      th.colSpan = 2;
      tr.append(th);
    } else tr.append(el('td', 'k', keys), el('td', '', t(key)));
    table.append(tr);
  }
  doc.title = `${t('appName')} - ${t('helpTitle')}`;
  doc.documentElement.lang = t('htmlLang');
  const sheet = new doc.defaultView.CSSStyleSheet();
  sheet.replaceSync(EXM_HELP_CSS);
  doc.adoptedStyleSheets = [sheet];
  doc.body.replaceChildren(el('h1', '', doc.title), table, el('p', '', t('helpWindowNote')));
}
