// 下書きの専用ウィンドウ (draft.html) とのつなぎ。Gmail のタブ (content.js) の側。
// ウィンドウを開いてもらい、Port でつながり、頼まれた操作を 1 つずつ動かす。Gmail の画面には触らない (操作は host.run がする)。
//
// phase (いまの段階):
//   closed    ウィンドウがない (文はタブにある)
//   opening   開いてもらい、hello を待っている
//   attached  つながっている
//   waiting   タブを手前に出すのを待っている (go 待ち。Gmail にはまだ触っていない)
//   running   Gmail の作成ウィンドウを操作している (lock の間も)
//
// host:
//   sleep(ms)、until(fn, ms)   待つ
//   busy()                     ほかの操作の途中か (真なら、頼まれた操作を断る)
//   init()                     つながったときにウィンドウへ渡すもの
//   onText(text, pos, quiet, back)  ウィンドウで文が変わった (quiet: Gmail が足した添付のタグ行を入れただけ、
//                              back: undo でタグ行が消えただけで、外さないファイルの id)
//   onPos(pos)                 カーソルだけ動いた
//   run(op)                    操作を動かし、{ ok, reason, pressed, ... } を返す。after はウィンドウを手放した後にすること
//   onLost(kind, result)       ウィンドウが閉じた。操作の途中だったら、その種類と結果が付く
function exmDraftLink(host) {
  const GO_MS = 10000;
  const LOCK_MS = 1000;
  let phase = 'closed';
  let port = null;
  let key = ''; // ウィンドウを開くたびに作る合言葉。合わないウィンドウ (遅れて開いた、Chrome が復元した) は断る
  let current = null; // 受けている操作
  let locked = null; // lock の返事を受け取る関数
  let opened = null; // open の結果を待っている関数
  let parts = { id: 0, list: [] }; // 添付するファイルの中身 (op の前に、分けて届く)

  function post(m) {
    try {
      port?.postMessage(m);
    } catch {
      // 切れている (onDisconnect が来る)
    }
  }
  // ウィンドウを手放す。この後の切断は無視する
  function release() {
    parts = { id: 0, list: [] };
    port = null;
    key = '';
    current = null;
    phase = 'closed';
    opened?.();
  }

  // 開いてもらう。つながったか、開けないと分かったら終わる (時間切れは呼び出し側が見て drop する)
  function open() {
    const mine = (key = crypto.randomUUID());
    phase = 'opening';
    const failed = () => key === mine && phase === 'opening' && release();
    try {
      chrome.runtime.sendMessage({ type: 'exm-draft-open', key }).then((r) => r?.ok || failed(), failed);
    } catch {
      failed();
    }
    return phase === 'opening' ? new Promise((resolve) => (opened = resolve)) : Promise.resolve();
  }

  // hello が来た。受け入れたら真
  function accept(p, theirs) {
    if (phase !== 'opening' || theirs !== key) return false;
    port = p;
    phase = 'attached';
    p.onMessage.addListener((m) => port === p && onMessage(m));
    p.onDisconnect.addListener(() => port === p && disconnected());
    post({ type: 'init', ...host.init() });
    opened?.();
    return true;
  }

  function disconnected() {
    // 操作の途中なら、終わってから知らせる (run の終わりを見る)
    if (phase === 'running') {
      port = null;
      key = '';
      return;
    }
    release();
    host.onLost();
  }

  function onMessage(m) {
    if (m.type === 'text') host.onText(m.text, m.pos, m.quiet, m.back);
    else if (m.type === 'pos') host.onPos(m.pos);
    else if (m.type === 'file') addPart(m);
    else if (m.type === 'op') startOp(m);
    else if (m.type === 'go') {
      if (phase === 'waiting' && current.id === m.id) {
        // 待っている間に、タブでほかの操作が始まっていることがある
        if (host.busy()) {
          back();
          post({ type: 'result', id: m.id, ok: false, reason: 'busy' });
        } else runOp(current);
      }
      // 時間切れや取り消しの後に届いた go では、何も始めない
      else if (current?.id !== m.id) post({ type: 'result', id: m.id, ok: false, reason: 'timeout' });
    } else if (m.type === 'cancel') {
      if (parts.id === m.id) takeParts();
      if (phase === 'waiting' && current.id === m.id) back();
    } else if (m.type === 'locked') locked?.(m);
  }
  const back = () => {
    current = null;
    phase = 'attached';
  };

  // Port は JSON しか運べないので、ファイルの中身は base64 で届く
  function addPart({ id, index, name, mime, data }) {
    if (parts.id !== id) parts = { id, list: [] };
    const file = (parts.list[index] ??= { name, mime, data: [] });
    file.data.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  }
  function takeParts() {
    const files = parts.list.map((f) => new File(f.data, f.name, { type: f.mime }));
    parts = { id: 0, list: [] };
    return files;
  }

  function startOp(op) {
    if (op.kind === 'attach') op.files = parts.id === op.id ? takeParts() : [];
    if (phase !== 'attached' || host.busy()) return post({ type: 'ack', id: op.id, busy: true });
    host.onText(op.text, op.pos);
    current = op;
    post({ type: 'ack', id: op.id });
    if (!op.front) return runOp(op);
    phase = 'waiting';
    host.sleep(GO_MS).then(() => {
      if (phase !== 'waiting' || current !== op) return;
      back();
      post({ type: 'result', id: op.id, ok: false, reason: 'timeout' });
    });
  }

  async function runOp(op) {
    phase = 'running';
    let r;
    try {
      if (op.front) await host.until(() => !document.hidden, 2000);
      r = await host.run(op);
    } catch (e) {
      console.error('elecxmail:', e);
      r = { ok: false, reason: 'error' };
    }
    const { after, ...result } = r;
    const wasOpen = !!port;
    post({ type: 'result', id: op.id, ...result });
    if (r.ok && op.front) {
      release(); // ウィンドウは result を受けて自分で閉じる
      after?.();
    } else if (wasOpen) back();
    else {
      release();
      host.onLost(op.kind, r);
    }
  }

  // ウィンドウを読み取り専用にして、最新の文を受け取る。返事がなければ、持っている文のまま進む
  async function lock() {
    phase = 'running';
    const reply = new Promise((resolve) => (locked = resolve));
    post({ type: 'lock' });
    const m = await Promise.race([reply, host.sleep(LOCK_MS)]);
    locked = null;
    if (m) host.onText(m.text, m.pos);
  }
  function unlock() {
    phase = 'attached';
    if (!port) return disconnected(); // 待っている間に閉じられた
    back();
    post({ type: 'unlock' });
  }
  function close() {
    post({ type: 'close' });
    release();
  }

  return {
    get phase() {
      return phase;
    },
    get connected() {
      return !!port;
    },
    open,
    accept,
    drop: release,
    lock,
    unlock,
    close,
    focus: () => post({ type: 'focus' }),
    files: (files) => post({ type: 'files', files }), // 付いているファイルの一覧が変わった
  };
}
