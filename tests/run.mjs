// elecxmail のテストを、ヘッドレスの Chrome で動かす (依存パッケージなし)。
//   node tests/run.mjs            すべてのテスト
//   node tests/run.mjs cancel     名前に "cancel" を含むテストだけ
//   EXM_SHOTS=フォルダ             テストの終わりの画面を PNG で保存する (見た目の確認用)
//   EXM_JOBS=数                 並べて動かす Chrome の数 (既定 4)
// Chrome の場所は、環境変数 CHROME で変えられる。
//
// tests/fixture/ の Gmail もどき (test.html) を 1 つのテストごとに開き直し、
// cases.js の __run(名前) を呼んで結果を受け取る。拡張機能のファイルは /ext/ から読む。
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, serve } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixture = join(here, 'fixture');
const filter = process.argv[2] || '';
const jobs = Math.max(1, Number(process.env.EXM_JOBS) || 4);

const { server, origin } = await serve([
  ['/ext/', root],
  ['/', fixture],
]);

const chromePath = findChrome();
if (!chromePath) {
  console.error('Chrome が見つかりません。環境変数 CHROME に場所を入れてください');
  server.close();
  process.exit(2);
}

// ヘッドレスの Chrome を 1 つ開く。テストの前の Chrome の状態に引きずられないように、並べて動かす分だけ別々に開く
async function openChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'exm-test-'));
  const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,800', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise((r) => chrome.once('exit', r));
  const closeProfile = async () => {
    chrome.kill();
    await exited;
    // Chrome の子プロセスがまだファイルを持っていることがあるので、消せるまでやり直す (残すと 1 つ約 40 MB がたまっていく)
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((e) => console.error(`一時フォルダを消せませんでした: ${profile} (${e.code})`));
  };
  // DevTools の接続先が書かれるまで待つ
  let port = 0;
  for (let i = 0; i < 200 && !port; i++) {
    const f = join(profile, 'DevToolsActivePort');
    if (existsSync(f)) port = Number(readFileSync(f, 'utf8').split('\n')[0]);
    else await new Promise((r) => setTimeout(r, 100));
  }
  if (!port) {
    await closeProfile();
    throw new Error('Chrome の DevTools に接続できませんでした (起動に 20 秒以上かかったか、起動できませんでした)');
  }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const waiting = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  // 書き写していない下書きを残して次のテストへ移るとき、ページの「移動しますか」(beforeunload) を閉じる
  await send('Page.enable');
  ws.addEventListener('message', (ev) => {
    if (JSON.parse(ev.data).method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed');
    return r.result?.result?.value;
  };
  const open = async (query) => {
    await send('Page.navigate', { url: `${origin}/test.html?${query}` });
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 50));
      try {
        if (await evaluate('window.__ready === true && !!window.__cases')) return;
      } catch {
        // 読み込みの途中
      }
    }
    throw new Error('test page did not load');
  };
  return {
    send,
    evaluate,
    open,
    close: () => {
      ws.close();
      return closeProfile();
    },
  };
}

let failed = 0;
let passed = 0;

async function runCase(page, c) {
  let result;
  try {
    await page.open(`case=${encodeURIComponent(c.name)}&${c.query}`);
    // 1 つのテストが止まっても全体が止まらないように、30 秒で打ち切る
    result = await Promise.race([
      page.evaluate(`window.__run(${JSON.stringify(c.name)})`),
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'timed out (30 s)' }), 30000).unref()),
    ]);
    if (process.env.EXM_SHOTS) {
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(process.env.EXM_SHOTS, `${c.name.replace(/\W+/g, '_')}.png`), Buffer.from(shot.result.data, 'base64'));
    }
  } catch (e) {
    result = { ok: false, error: String(e.message || e) };
  }
  if (result?.ok) {
    passed++;
    console.log(`  ok   ${c.name}`);
  } else {
    failed++;
    console.log(`  FAIL ${c.name}\n       ${result?.error}`);
  }
}

const pages = [];
try {
  const first = await openChrome();
  pages.push(first);
  await first.open('list=1');
  const cases = (await first.evaluate('JSON.stringify(window.__cases.map((c) => ({ name: c.name, query: c.query || "" })))')) || '[]';
  const queue = JSON.parse(cases).filter((x) => x.name.includes(filter));
  // Chrome を並べて動かし、空いたものから次のテストを取る
  pages.push(...(await Promise.all(Array.from({ length: Math.min(jobs, queue.length) - 1 }, openChrome))));
  await Promise.all(
    pages.map(async (page) => {
      for (let c; (c = queue.shift()); ) await runCase(page, c);
    }),
  );
} finally {
  await Promise.all(pages.map((p) => p.close()));
  server.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
if (!passed && !failed) console.error(`"${filter}" に合うテストがありません`);
process.exit(failed || !passed ? 1 : 0);
