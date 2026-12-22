// キーの一覧のウィンドウ (Gmail のタブで別ウィンドウ (Picture-in-Picture) を開けないときに、ここを開く)
const t = (key) => chrome.i18n.getMessage(key) || key;
// 端末風の画面と同じテーマにする
const applyTheme = (theme) => {
  document.documentElement.dataset.theme = exmIsDark(theme) ? 'dark' : 'light';
};
let theme = EXM_DEFAULTS.theme;
chrome.storage.sync.get(EXM_DEFAULTS, (s) => {
  // 開いたらすぐ絞り込みの文字を打てるように
  exmHelpDoc(document, t, exmUsesDraftWindow(s)).focus();
  applyTheme((theme = s.theme));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.theme) applyTheme((theme = changes.theme.newValue ?? EXM_DEFAULTS.theme));
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(theme));

// C-? (Ctrl+Shift+/) で閉じる (Gmail のタブと同じキー)
addEventListener('keydown', (e) => {
  if (exmHelpWindowKey(e)) {
    e.preventDefault();
    window.close();
  }
});
