// テスト (tests/run.mjs) とデモ (demo/run.mjs) で使う、Gmail もどきを出すサーバーと Chrome の起動 (依存パッケージなし)。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

// Gmail の「原文を表示」のページもどき (view=om)。読み込んだページの ?om= で変える:
//   slow: 遅い、big: 長い本文、huge: 終わらない本文 (読むのをやめたら終わる)、nopre: 原文の欄がない、fail: 500
async function original(req, res, q) {
  let mode = '';
  try {
    mode = new URL(req.headers.referer).searchParams.get('om') || '';
  } catch {
    // Referer がない
  }
  const id = q.get('permmsgid') || '';
  if (q.get('ik') !== '0123456789' || !/^msg-[af]:/.test(id)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<pre class="detailed_tech_info"></pre>');
  }
  if (mode === 'slow') await new Promise((r) => setTimeout(r, 900));
  res.writeHead(mode === 'fail' ? 500 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (mode === 'nopre') return res.end('<p>?</p>');
  const raw = [
    `X-Test-Id: ${id}`,
    'Received: from a.example.com',
    '        by b.example.com; Mon, 1 Jan 2026 00:00:00 +0900',
    'Subject: =?UTF-8?B?5Lya6K2w?= =?UTF-8?Q?_a=3Db?=',
    'From: "A &lt;B&gt;" &lt;a@example.com&gt;',
    '',
    'BODY-LINE &amp;amp; =?UTF-8?B?5Lya6K2w?=',
    'X-Not-A-Header: 1',
  ].join('\n');
  res.write(`<table><tr><th>ID</th></tr></table><pre class="raw_message_text" id="raw_message_text">${raw}`);
  if (mode === 'big') res.write(`\n${'x'.repeat(99)}`.repeat(12000));
  if (mode === 'huge') {
    const timer = setInterval(() => res.write(`\n${'y'.repeat(99)}`.repeat(1000)), 20);
    return res.on('close', () => clearInterval(timer));
  }
  res.end('</pre>');
}

// routes は [[パスの頭 (/ext/ など), フォルダ], ...]。上から順に見て、最初に合うフォルダのファイルを返す。
// ?delay=ミリ秒 を付けると、その分だけ待ってから返す (遅い読み込みのテスト用)。{ server, origin } を返す。
// keep: 一度読んだファイルの中身を覚えておく。読む間はほかの返事も止まるので、Chrome を並べて動かすテストで使う
// (そのつど読むと、合わせて数秒止まり、時間切れの元になる)
export async function serve(routes, { keep = false } = {}) {
  const kept = new Map();
  const server = createServer(async (req, res) => {
    let p;
    try {
      p = decodeURIComponent(req.url.split('?')[0]);
    } catch {
      res.writeHead(400);
      return res.end('bad request');
    }
    const q = new URL(req.url, 'http://x').searchParams;
    if (q.get('view') === 'om') return original(req, res, q);
    if (q.get('view') === 'att') {
      // 添付。?attfail=1 で開いたページには、保存にならないページを返す
      const fail = /[?&]attfail=1/.test(req.headers.referer || '');
      res.writeHead(200, fail ? { 'Content-Type': 'text/html' } : { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="a.txt"' });
      return res.end('x');
    }
    const delay = Number(q.get('delay') || 0);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const [prefix, base] = routes.find(([pre]) => p.startsWith(pre)) || [];
    const file = base && normalize(join(base, p.slice(prefix.length)));
    if (!file?.startsWith(base + sep) || !(kept.has(file) || existsSync(file))) {
      res.writeHead(404);
      return res.end('not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    const body = kept.get(file) ?? readFileSync(file);
    if (keep) kept.set(file, body);
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

// Chrome の場所 (環境変数 CHROME で変えられる)。見つからなければ ''
export function findChrome() {
  return (
    [
      process.env.CHROME,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
    ].find((p) => p && existsSync(p)) || ''
  );
}

// ふだんの Chrome とは別の一時プロファイルで Chrome を起動する。起動できなければ、一時プロファイルを消して失敗にする。
// exited: 終わると済む Promise、removeProfile(): 一時プロファイルを消す (Chrome が終わってから呼ぶ)
export async function launchChrome(path, prefix, args) {
  const profile = mkdtempSync(join(tmpdir(), prefix));
  // Chrome の子プロセスがまだファイルを持っていることがあるので、消せるまでやり直す (残すと 1 つ約 40 MB がたまっていく)
  const removeProfile = () => rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((e) => console.error(`一時フォルダを消せませんでした: ${profile} (${e.code})`));
  try {
    const chrome = spawn(path, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', ...args], { stdio: 'ignore' });
    const exited = new Promise((r) => chrome.once('exit', r));
    await once(chrome, 'spawn'); // 起動できないと、ここで失敗する
    chrome.on('error', () => {}); // kill() の失敗では落ちない
    return { chrome, profile, exited, removeProfile };
  } catch (e) {
    await removeProfile();
    throw new Error(`Chrome を起動できませんでした: ${path} (${e.code || e.message})`);
  }
}

// ヘッドレスの Chrome を 1 つ開いて、DevTools につなぐ。テストの前の Chrome の状態に引きずられないように、並べて動かす分だけ別々に開く。
// 命令の返事が limit ミリ秒で来ないとき (ページが無限に回っているなど) と、Chrome が落ちたときは、その命令を失敗にする。
// その後の命令もすべて失敗し、isDead() がわけを返す (閉じて開き直す)
export async function openChrome(path, prefix, limit = 30000) {
  const { chrome, profile, exited, removeProfile } = await launchChrome(path, prefix, ['--headless=new', '--remote-debugging-port=0', '--window-size=1280,800', 'about:blank']);
  let ws = null;
  const close = async () => {
    ws?.close();
    chrome.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000).unref())]); // 終わらないときも、待ち続けない
    await removeProfile();
  };
  try {
    // DevTools の接続先が書かれるまで待つ
    let port = 0;
    for (let i = 0; i < 200 && !port; i++) {
      const f = join(profile, 'DevToolsActivePort');
      if (existsSync(f)) port = Number(readFileSync(f, 'utf8').split('\n')[0]);
      else await new Promise((r) => setTimeout(r, 100));
    }
    if (!port) throw new Error('Chrome の DevTools に接続できませんでした (起動に 20 秒以上かかったか、起動できませんでした)');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(targets.find((x) => x.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('Chrome の DevTools に接続できませんでした')), { once: true });
    });

    let seq = 0;
    let dead = ''; // 使えなくなったわけ
    const waiting = new Map(); // 番号 → { resolve, reject, timer }
    const die = (why) => {
      dead ||= why;
      for (const { reject, timer } of waiting.values()) {
        clearTimeout(timer);
        reject(new Error(dead));
      }
      waiting.clear();
    };
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        if (dead) return reject(new Error(dead));
        const id = ++seq;
        waiting.set(id, { resolve, reject, timer: setTimeout(() => die(`timed out (${limit / 1000} s)`), limit) });
        ws.send(JSON.stringify({ id, method, params }));
      });
    ws.addEventListener('close', () => die('Chrome が途中で終わりました'));
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      // 書き写していない下書きを残して次のテストへ移るとき、ページの「移動しますか」(beforeunload) を閉じる
      if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      clearTimeout(w.timer);
      w.resolve(m);
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed');
      return r.result?.result?.value;
    };
    await send('Page.enable');
    // ヘッドレスのページはフォーカスを持ったり持たなかったりして、blur が届くかが変わる。いつも手前のタブと同じにする
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    return { chrome, profile, isDead: () => dead, send, evaluate, close };
  } catch (e) {
    await close();
    throw e;
  }
}
