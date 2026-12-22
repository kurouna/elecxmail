// キーの一覧のウィンドウ (Gmail のタブで別ウィンドウ (Picture-in-Picture) を開けないときに、ここを開く)
const t = (key) => chrome.i18n.getMessage(key) || key;
// 端末風の画面と同じテーマにする
const applyTheme = (theme) => {
  document.documentElement.dataset.theme = exmIsDark(theme) ? 'dark' : 'light';
};
let settings = EXM_DEFAULTS;
const render = () => exmHelpDoc(document, t, exmUsesDraftWindow(settings));
chrome.storage.sync.get(EXM_DEFAULTS, (s) => {
  settings = s;
  render().focus(); // 開いたらすぐ絞り込みの文字を打てるように
  applyTheme(settings.theme);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  settings = { ...settings };
  for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue ?? EXM_DEFAULTS[k];
  applyTheme(settings.theme);
  if (changes.draftBuffer || changes.draftWindow) render(); // 編集のキーの行が変わる
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(settings.theme));

// C-? (Ctrl+Shift+/) で閉じる (Gmail のタブと同じキー)
addEventListener('keydown', (e) => {
  if (exmHelpWindowKey(e)) {
    e.preventDefault();
    window.close();
  }
});
