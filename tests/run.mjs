// elecxmail のテストを、ヘッドレスの Chrome で動かす (依存パッケージなし)。
//   node tests/run.mjs            すべてのテスト
//   node tests/run.mjs cancel     名前に "cancel" を含むテストだけ
//   EXM_SHOTS=フォルダ             テストの終わりの画面を PNG で保存する (見た目の確認用)
// Chrome の場所は、環境変数 CHROME で変えられる。
//
// tests/fixture/ の Gmail もどき (test.html) を 1 つのテストごとに開き直し、
// cases.js の __run(名前) を呼んで結果を受け取る。拡張機能のファイルは /ext/ から読む。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixture = join(here, 'fixture');
const filter = process.argv[2] || '';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  let p;
  try {
    p = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    res.writeHead(400);
    return res.end('bad request');
  }
  const delay = Number(new URL(req.url, 'http://x').searchParams.get('delay') || 0);
  if (delay) await new Promise((r) => setTimeout(r, delay));
  const base = p.startsWith('/ext/') ? root : fixture;
  const file = normalize(join(base, p.startsWith('/ext/') ? p.slice(5) : p));
  if (!file.startsWith(base + sep) || !existsSync(file)) {
    res.writeHead(404);
    return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const CHROME_PATHS = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const chromePath = CHROME_PATHS.find((p) => existsSync(p));
if (!chromePath) {
  console.error('Chrome が見つかりません。環境変数 CHROME に場所を入れてください');
  process.exit(2);
}
const profile = mkdtempSync(join(tmpdir(), 'exm-test-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,800', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });

// DevTools の接続先が書かれるまで待つ
let port = 0;
for (let i = 0; i < 100 && !port; i++) {
  const f = join(profile, 'DevToolsActivePort');
  if (existsSync(f)) port = Number(readFileSync(f, 'utf8').split('\n')[0]);
  else await new Promise((r) => setTimeout(r, 100));
}
if (!port) {
  console.error('Chrome の DevTools に接続できませんでした (起動に 10 秒以上かかったか、起動できませんでした)');
  chrome.kill();
  server.close();
  process.exit(2);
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

let failed = 0;
let passed = 0;
try {
  await open('list=1');
  const cases = (await evaluate('JSON.stringify(window.__cases.map((c) => ({ name: c.name, query: c.query || "" })))')) || '[]';
  for (const c of JSON.parse(cases).filter((x) => x.name.includes(filter))) {
    let result;
    try {
      await open(`case=${encodeURIComponent(c.name)}&${c.query}`);
      // 1 つのテストが止まっても全体が止まらないように、30 秒で打ち切る
      result = await Promise.race([
        evaluate(`window.__run(${JSON.stringify(c.name)})`),
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'timed out (30 s)' }), 30000)),
      ]);
      if (process.env.EXM_SHOTS) {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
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
} finally {
  ws.close();
  chrome.kill();
  server.close();
  await new Promise((r) => setTimeout(r, 300));
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Chrome がまだファイルを持っていることがある
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
if (!passed && !failed) console.error(`"${filter}" に合うテストがありません`);
process.exit(failed || !passed ? 1 : 0);
