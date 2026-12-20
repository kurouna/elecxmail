// ツールバーのボタン: Gmail のタブなら端末風の画面の表示を切り替え、それ以外では設定画面を開く。
// content script は Gmail のタブにしか入っていないので、送ってみて届かなければ Gmail 以外とみなす
// (tab.url は tabs 権限なしでは読めないことがあるので使わない)
chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.id) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'exm-toggle' });
      return;
    } catch {
      // Gmail 以外のタブ、または拡張機能の読み込み前から開いていた Gmail のタブ
    }
  }
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'exm-options') chrome.runtime.openOptionsPage();
  else if (msg?.type === 'exm-help-window') toggleHelpWindow(sender).catch(() => {});
  return false;
});

// キーの一覧のウィンドウ (C-?)。Gmail のタブで Picture-in-Picture のウィンドウを開けないときに使う。
// 開いていれば閉じる。ウィンドウの ID は、Service Worker が止まっても忘れないように storage.session に置く
async function toggleHelpWindow(sender) {
  const { helpWindowId } = await chrome.storage.session.get('helpWindowId');
  if (helpWindowId != null) {
    try {
      await chrome.windows.remove(helpWindowId);
      return;
    } catch {
      // 閉じられていた
    }
  }
  const width = 480;
  const height = 680;
  const opts = { url: chrome.runtime.getURL('help.html'), type: 'popup', width, height };
  // Gmail のウィンドウの右上に重ねて出す
  const base = sender?.tab ? await chrome.windows.get(sender.tab.windowId).catch(() => null) : null;
  if (base?.left != null && base.top != null && base.width) Object.assign(opts, { left: base.left + base.width - width - 24, top: base.top + 96 });
  const win = await chrome.windows.create(opts);
  await chrome.storage.session.set({ helpWindowId: win.id });
}

chrome.windows.onRemoved.addListener(async (id) => {
  const { helpWindowId } = await chrome.storage.session.get('helpWindowId');
  if (id === helpWindowId) await chrome.storage.session.remove('helpWindowId');
});
