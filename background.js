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

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'exm-options') chrome.runtime.openOptionsPage();
  return false;
});
