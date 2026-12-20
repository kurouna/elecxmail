// キーの一覧のウィンドウ (Gmail のタブで別ウィンドウ (Picture-in-Picture) を開けないときに、ここを開く)
const t = (key) => chrome.i18n.getMessage(key) || key;
exmHelpDoc(document, t);

// 端末風の画面と同じテーマにする (auto は OS の設定に合わせる)
function applyTheme(theme) {
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
let theme = EXM_DEFAULTS.theme;
chrome.storage.sync.get({ theme }, (s) => applyTheme((theme = s.theme)));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.theme) applyTheme((theme = changes.theme.newValue ?? EXM_DEFAULTS.theme));
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(theme));

// C-? (Ctrl+Shift+/) で閉じる (Gmail のタブと同じキー)
addEventListener('keydown', (e) => {
  if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '?' || (e.code === 'Slash' && e.shiftKey))) {
    e.preventDefault();
    window.close();
  }
});
