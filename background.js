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

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === 'exm-own-window') {
    toggleOwnWindow(sender).then(reply, () => reply(null));
    return true; // reply は後で呼ぶ
  }
  if (msg?.type === 'exm-options') chrome.runtime.openOptionsPage();
  else if (msg?.type === 'exm-help-window') toggleHelpWindow(sender).catch(() => {});
  return false;
});

// 専用ウィンドウ (C-c w)。拡張機能が開くポップアップのウィンドウは、Chrome ではアプリのウィンドウ扱いで、
// ブラウザが先に取るキー (Ctrl+N、Ctrl+W など) がない。だから C-n / C-w が下書きバッファに届く。
// ふつうのウィンドウのタブなら専用ウィンドウへ移し、専用ウィンドウのタブならもとのウィンドウへ戻す。
// タブごと移すので、書きかけの下書きも消えない。結果は 'popup' / 'normal' (移したあとの種類)。
// アプリとして開いたウィンドウ (type 'app') は、もとからキーを予約しないので何もしない (null)
async function toggleOwnWindow(sender) {
  const tab = sender?.tab;
  if (!tab?.id) return null;
  const win = await chrome.windows.get(tab.windowId);
  const { ownWindowFrom = {} } = await chrome.storage.session.get('ownWindowFrom');
  if (win.type === 'normal') {
    const opts = { tabId: tab.id, type: 'popup', focused: true, incognito: !!tab.incognito };
    if (win.state === 'normal') Object.assign(opts, { left: win.left, top: win.top, width: win.width, height: win.height });
    const made = await chrome.windows.create(opts);
    if (win.state === 'maximized' || win.state === 'fullscreen') await chrome.windows.update(made.id, { state: win.state });
    // 戻すときのために、もとのウィンドウと位置を覚えておく (Service Worker が止まっても忘れないように storage.session に)
    await chrome.storage.session.set({ ownWindowFrom: { ...ownWindowFrom, [tab.id]: { windowId: win.id, index: tab.index } } });
    return 'popup';
  }
  if (win.type !== 'popup') return null;
  const from = ownWindowFrom[tab.id];
  delete ownWindowFrom[tab.id];
  await chrome.storage.session.set({ ownWindowFrom });
  // タブはポップアップから直接ふつうのウィンドウへは移せない (tabs.move は normal 同士だけ) ので、
  // いったん新しいふつうのウィンドウにしてから、もとのウィンドウへ移す (空になった新しいウィンドウは閉じる)
  await chrome.windows.create({ tabId: tab.id, type: 'normal', focused: true, incognito: !!tab.incognito });
  if (from) {
    try {
      await chrome.tabs.move(tab.id, { windowId: from.windowId, index: from.index });
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(from.windowId, { focused: true });
    } catch {
      // もとのウィンドウが閉じられていた: 新しいウィンドウのまま
    }
  }
  return 'normal';
}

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
