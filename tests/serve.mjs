// テスト (tests/run.mjs) とデモ (demo/run.mjs) で使う、Gmail もどきを出すサーバーと Chrome の場所 (依存パッケージなし)。
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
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
// ?delay=ミリ秒 を付けると、その分だけ待ってから返す (遅い読み込みのテスト用)。{ server, origin } を返す
export async function serve(routes) {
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
    if (!file?.startsWith(base + sep) || !existsSync(file)) {
      res.writeHead(404);
      return res.end('not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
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
