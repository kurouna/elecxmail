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
    const delay = Number(new URL(req.url, 'http://x').searchParams.get('delay') || 0);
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
