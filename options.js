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
    const n = exmClamp(el.id, el.value);
    el.value = n; // 範囲外の入力は直して見せる
    return n;
  }
  return el.value;
}

function write(el, value) {
  if (el.type === 'checkbox') el.checked = !!value;
  else el.value = value;
}

// 数の入力欄の範囲は defaults.js の EXM_LIMITS から。範囲外の数は直すので、範囲を欄の説明にも出す
for (const [key, [min, max]] of Object.entries(EXM_LIMITS)) {
  const el = document.getElementById(key);
  if (!el) continue;
  Object.assign(el, { min, max });
  el.closest('label').querySelector('small').textContent = t('optRange', ...[min, max, EXM_DEFAULTS[key]].map(String));
}

chrome.storage.sync.get(EXM_DEFAULTS, (s) => {
  for (const key of Object.keys(EXM_DEFAULTS)) {
    const el = document.getElementById(key);
    if (!el) continue;
    write(el, s[key]);
    // 保存に失敗したら (書き込みの回数の上限など)、保存されている値に戻す
    el.addEventListener('change', () =>
      chrome.storage.sync.set({ [key]: read(el) }).catch(() =>
        chrome.storage.sync.get({ [key]: EXM_DEFAULTS[key] }, (v) => {
          write(el, v[key]);
          renderDraftWindow();
        }),
      ),
    );
  }
  renderDraftWindow();
});

// Gmail の画面で変えた設定 (欄の大きさ、表示のオン・オフなど) も、開いている設定画面に映す
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [key, { newValue }] of Object.entries(changes)) {
    const el = document.getElementById(key);
    if (el && Object.hasOwn(EXM_DEFAULTS, key)) write(el, newValue ?? EXM_DEFAULTS[key]);
  }
  renderDraftWindow();
});

// ---------- 下書きの専用ウィンドウ ----------

const draftBuffer = document.getElementById('draftBuffer');
const draftWindow = document.getElementById('draftWindow');
const CLIPBOARD = { permissions: ['clipboardRead'] };

// 下書きバッファを使わないときは選べない。クリップボードの許可は、Chrome の同期で設定だけが届いた PC などでは、まだないことがある
async function renderDraftWindow() {
  draftWindow.disabled = !draftBuffer.checked;
  const allowed = await chrome.permissions.contains(CLIPBOARD);
  // 返事を待つ間に変わっていることがあるので、設定は後で見る
  document.getElementById('clipboard').hidden = allowed || !draftBuffer.checked || !draftWindow.checked;
}
// 断られても専用ウィンドウは使える (C-y は、下書きで切り取った文だけを貼る)
const allowClipboard = () => chrome.permissions.request(CLIPBOARD).catch(() => false).then(renderDraftWindow);

// 許可は、利用者の操作の中でしか求められない。何かを待つ前に求める
draftWindow.addEventListener('change', () => {
  if (draftWindow.checked) allowClipboard();
  else chrome.permissions.remove(CLIPBOARD).catch(() => {}); // 使わなくなった許可は返す
});
document.getElementById('clipboardAllow').addEventListener('click', allowClipboard);
for (const el of [draftBuffer, draftWindow]) el.addEventListener('change', renderDraftWindow);
