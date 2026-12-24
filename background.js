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
  if (msg?.type === 'exm-sleep') {
    // 隠れたタブの待ち (content.js の sleep)。Chrome は隠れたタブのタイマーを遅くするが、メッセージは遅くしない
    setTimeout(() => reply(true), Math.min(msg.ms, 20000));
    return true; // reply は後で呼ぶ
  }
  if (msg?.type === 'exm-draft-open') {
    openDraftWindow(sender, msg.key).then(
      () => reply({ ok: true }),
      () => {
        reply({ ok: false });
        keepTab(sender.tab, false);
      },
    );
    return true;
  }
  if (msg?.type === 'exm-draft-end') keepTab(sender.tab, false);
  if (msg?.type === 'exm-options') chrome.runtime.openOptionsPage();
  else if (msg?.type === 'exm-help-window') toggleHelpWindow(sender).catch(() => {});
  return false;
});

// 下書きの専用ウィンドウ (draft.html)。拡張機能が開くポップアップのウィンドウは、Chrome ではアプリのウィンドウ扱いで、
// ブラウザが先に取るキー (Ctrl+N、Ctrl+W など) がない。だから Emacs のキーがそのまま届く。
// URL に付けるのはタブの ID と合言葉だけ (メールの文や宛先は付けない)
async function openDraftWindow(sender, key) {
  const { tab } = sender;
  // 拡張機能のページはシークレットのウィンドウでは開けず、ふつうのウィンドウに文が出てしまう
  if (!tab || tab.incognito) throw new Error('not available');
  // ウィンドウより先に行う (開くのが遅く、先に exm-draft-end が来ても、元に戻せるように)
  keepTab(tab, true);
  const { draftWindowPlace: place } = await chrome.storage.local.get('draftWindowPlace');
  const opts = { url: chrome.runtime.getURL(`draft.html?tab=${tab.id}&key=${key}`), type: 'popup', focused: true, width: 760, height: 720, ...place };
  const base = place ? null : await chrome.windows.get(tab.windowId).catch(() => null);
  // 初めては、Gmail のウィンドウの右下に重ねる
  if (base?.left != null && base.width) {
    opts.left = Math.max(base.left, base.left + base.width - opts.width - 24);
    opts.top = Math.max(base.top, base.top + base.height - opts.height - 24);
  }
  try {
    await chrome.windows.create(opts);
  } catch {
    // 覚えた場所が画面の外 (モニターを外した後など)
    const { left, top, ...rest } = opts;
    await chrome.windows.create(rest);
  }
}

// 書いている間は、Gmail のタブがメモリの節約で破棄されないようにする。もとから破棄しない設定なら触らない
// 読み書きが重ならないように、頼まれた順に 1 つずつ行う
let keeping = Promise.resolve();
const keepTab = (tab, on) => (keeping = keeping.then(() => setKeepTab(tab, on)).catch(() => {}));
async function setKeepTab(tab, on) {
  if (!tab) return;
  const name = `keepTab-${tab.id}`;
  const { [name]: kept } = await chrome.storage.session.get(name);
  if (on === !!kept || (on && tab.autoDiscardable === false)) return;
  if (on) await chrome.storage.session.set({ [name]: true });
  else await chrome.storage.session.remove(name);
  await chrome.tabs.update(tab.id, { autoDiscardable: !on });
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
  const win = await chrome.windows.create(opts).catch(() => {
    // Gmail のウィンドウが画面の下の方にあって、はみ出す
    const { left, top, ...rest } = opts;
    return chrome.windows.create(rest);
  });
  await chrome.storage.session.set({ helpWindowId: win.id });
}

chrome.windows.onRemoved.addListener(async (id) => {
  const { helpWindowId } = await chrome.storage.session.get('helpWindowId');
  if (id === helpWindowId) await chrome.storage.session.remove('helpWindowId');
});
