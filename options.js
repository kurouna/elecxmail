// 設定画面。変更は即座に chrome.storage.sync へ保存する (Gmail のタブにもすぐ反映される)。
const APP_NAME = chrome.i18n.getMessage('appName');
const t = (key, ...subs) => chrome.i18n.getMessage(key, subs) || key;

document.documentElement.lang = t('htmlLang');
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
document.title = t('settingsTitle', APP_NAME);
document.getElementById('appName').textContent = APP_NAME;

function read(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'number') {
    const min = Number(el.min);
    const max = Number(el.max);
    const n = Math.min(max, Math.max(min, Math.round(Number(el.value)) || EXM_DEFAULTS[el.id]));
    el.value = n; // 範囲外の入力は直して見せる
    return n;
  }
  return el.value;
}

function write(el, value) {
  if (el.type === 'checkbox') el.checked = !!value;
  else el.value = value;
}

chrome.storage.sync.get(EXM_DEFAULTS, (s) => {
  for (const key of Object.keys(EXM_DEFAULTS)) {
    const el = document.getElementById(key);
    if (!el) continue;
    write(el, s[key]);
    el.addEventListener('change', () => chrome.storage.sync.set({ [key]: read(el) }));
  }
});
