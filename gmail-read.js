// Gmail の画面 (フォルダ、一覧、開いているメール) を読む。読むだけで、Gmail の操作はしない。端末風の画面の状態は使わない。
const exmGmail = (() => {
  const { shown, firstShown, pad2, oneLine, EMOJI, textOf, visibleLines } = exmDom;
  const { partUrl } = exmHtml;

  // Gmail の表示言語で変わる文言 (日本語と英語)
  const LABEL = {
    unread: ['未読にする', 'Mark as unread'],
    read: ['既読にする', 'Mark as read'],
    starred: ['スター付き', 'Starred'],
    expandAll: ['すべて展開', 'Expand all'],
    collapseAll: ['すべて折りたたむ', 'Collapse all'],
    reply: ['返信', 'Reply'],
    replyAll: ['全員に返信', 'Reply all'],
    forward: ['転送', 'Forward'],
    archive: ['アーカイブ', 'Archive'],
    trash: ['削除', 'Delete'],
    snooze: ['スヌーズ', 'Snooze'],
    moveTo: ['移動', 'Move to'],
    inbox: ['受信トレイ', 'Inbox'],
    notSpam: ['迷惑メールではない', 'Not spam', 'Report not spam'],
    toInbox: ['受信トレイに移動', 'Move to inbox', 'Move to Inbox'],
    more: ['その他', 'More'],
    labelAs: ['ラベルを付ける', 'Label as'],
    pickDate: ['日付と時間を選択', 'Pick date & time'],
    save: ['保存', 'Save'],
    cancel: ['キャンセル', 'Cancel'],
    create: ['作成', 'Create'],
    forwardAttached: ['添付ファイルとして転送', 'Forward as attachment'],
  };
  const labelOf = (el) => (el.getAttribute('data-tooltip') || el.getAttribute('aria-label') || el.textContent || '').trim();
  const isLabel = (el, key) => LABEL[key].includes(labelOf(el));

  // 文言が前方一致するか (英語の Gmail では「More email options」のように長いことがある)
  const labelStarts = (el, key) => LABEL[key].some((s) => labelOf(el).startsWith(s));

  // URL の # 以降から、フォルダ・ページ・スレッドを取り出す
  // 例: #inbox / #inbox/p2 / #label/Work/FMfcg… / #search/foo / #all/19b2c…
  function parseHash(hash = location.hash) {
    const parts = hash.replace(/^#/, '').replace(/\?.*$/, '').split('/');
    const twoPart = ['label', 'category', 'search', 'advanced-search', 'settings'].includes(parts[0]);
    const folder = '#' + parts.slice(0, twoPart ? 2 : 1).join('/');
    const rest = parts.slice(twoPart ? 2 : 1);
    const pageSeg = rest.find((p) => /^p\d+$/.test(p));
    const page = pageSeg ? Number(pageSeg.slice(1)) : 1;
    const thread = rest.find((p) => p && !/^p\d+$/.test(p)) || '';
    return { folder: folder === '#' ? '#inbox' : folder, page, thread };
  }

  // フォルダの表示名。標準のフォルダは英語の ID、ラベルはその名前を % 付きで出す (Wanderlust の書き方)
  function folderName(hash) {
    const dec = (s) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    if (hash.startsWith('#label/')) return '%' + dec(hash.slice(7));
    if (hash.startsWith('#search/')) return '?' + dec(hash.slice(8));
    return '%' + dec(hash.slice(1));
  }

  // フォルダ欄の数が、未読ではなく全数のフォルダ
  const COUNT_ALL = ['#drafts', '#scheduled', '#snoozed'];

  // 一覧を開いたときに見た全数 (フォルダの # → 数)。離れた後も、次に開くまではこの数を出す
  const seenTotals = new Map();

  // unread は未読の数、all は全数 (分からなければ *)。Gmail は 0 の数を出さない
  function readFolders() {
    const seen = new Set();
    const out = [];
    for (const a of document.querySelectorAll('.aeN .TO a[href*="#"]')) {
      const hash = a.getAttribute('href').replace(/^[^#]*/, '');
      if (!hash || seen.has(hash) || hash.startsWith('#settings')) continue;
      seen.add(hash);
      const n = Number((a.closest('.TO')?.querySelector('.bsU')?.textContent || '0').replace(/\D/g, '')) || 0;
      const all = COUNT_ALL.includes(hash);
      if (all && n) seenTotals.delete(hash); // Gmail が全数を出すなら、覚えた数は使わない
      out.push({ hash, name: folderName(hash), group: hash.startsWith('#label/') ? 'labels' : 'gmail', unread: all ? 0 : n, all: (all && n && String(n)) || seenTotals.get(hash) || '*' });
    }
    return out;
  }

  // 一覧の日時 (title 属性) を Date に。日本語「2026年12月20日(土) 12:28」と英語「Sat, Dec 20, 2026, 12:28 PM」
  function parseDate(s) {
    if (!s) return null;
    const m = s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日.*?(\d{1,2}):(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const d = new Date(s.replace(/\u202f/g, ' ').replace(/ at /, ' '));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // メッセージの Date: の形 (メールのヘッダーと同じ RFC 5322 の書き方。曜日と月は言語によらず英語)。
  // 例: Sun, 20 Dec 2026 09:13 +0900。読めない日時は Gmail の文字のまま
  function headerDate(s) {
    const d = parseDate(s);
    if (!d) return s;
    const off = -d.getTimezoneOffset();
    const tz = `${off < 0 ? '-' : '+'}${pad2(Math.floor(Math.abs(off) / 60))}${pad2(Math.abs(off) % 60)}`;
    const wd = exmWhen.WEEKDAYS[d.getDay()];
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return `${wd}, ${d.getDate()} ${mon} ${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())} ${tz}`;
  }

  // Gmail の「1–50 / 1,234 行」の数 (最初と最後の行の番号と全数)。分からなければ 0
  function pagerNums() {
    const ts = firstShown('.Dj')?.querySelectorAll('.ts');
    const num = (i) => Number(ts?.[i]?.textContent.replace(/\D/g, '')) || 0;
    return { start: num(0), end: num(1), all: num(2) };
  }

  // 本体の一覧 (見えているもの)。分割表示でない Gmail でスレッドを開くと一覧は隠れるので、空になる
  function visibleRowEls() {
    return [...document.querySelectorAll('[role="main"] tr.zA')].filter(shown);
  }

  // 行の ID。スレッドの ID だけでは足りない: Gmail の「スレッド表示」をオフにしていると、同じスレッドのメールが
  // 別々の行になり、スレッドの ID が重なる。そこで「スレッドの ID / その行の最後のメールの ID」で見分ける
  function rowIds(el) {
    const e = el.querySelector('[data-legacy-thread-id]');
    const tid = e?.getAttribute('data-legacy-thread-id') || el.querySelector('[data-thread-id]')?.getAttribute('data-thread-id') || '';
    const mid = e?.getAttribute('data-legacy-last-non-draft-message-id') || e?.getAttribute('data-legacy-last-message-id') || '';
    return { id: mid ? `${tid}/${mid}` : tid, tid, mid };
  }

  // 受信したメールの本文の文字。絵文字の画像がなければ innerText のまま。
  // あれば 1 行ずつ読む (画面が変わるたびに呼ばれるので、本文が変わるまでは読んだものを使う)
  const bodyTexts = new WeakMap();
  function bodyText(e) {
    const raw = e.innerText;
    const marks = [...e.querySelectorAll(EMOJI)].map((i) => i.alt).join('');
    if (!marks) return raw;
    const known = bodyTexts.get(e);
    if (known?.raw === raw && known.marks === marks) return known.text;
    const text = visibleLines(e, true).join('\n');
    bodyTexts.set(e, { raw, marks, text });
    return text;
  }

  // 行の「スヌーズ期間 …」の目印から、期限の文字 (時刻か日付。スヌーズ中でなければ '')。
  // 期限が過ぎて戻ったメールの「… 前にスヌーズ」も同じ class だが、中の .bzB がない (実際の Gmail で確かめた)。
  // 目印は 2 つあり、片方は隠れている (どちらも同じ文字)。
  // スヌーズ中かどうかの判定にも使うので、.bzB の外に文字がなければ目印の文字をすべて返し、スヌーズ中なら空にしない
  function snoozeText(el) {
    const head = el.querySelector('.by1.cL > .bzB');
    if (!head) return '';
    const rest = [...head.parentElement.childNodes].filter((n) => n !== head);
    return rest.map((n) => n.textContent).join('').trim() || head.textContent.trim();
  }

  function readRow(el) {
    const who = el.querySelector('.yW');
    const from = textOf(who).replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim();
    const star = el.querySelector('td.apU [role="button"], td.apU [aria-label]');
    return {
      ...rowIds(el), // id (行の ID)、tid (スレッドの ID)、mid (最後のメールの ID)
      from,
      subject: textOf(el.querySelector('.bog')).trim(),
      snippet: textOf(el.querySelector('.y2')).replace(/^\s*-\s*/, '').trim(),
      date: parseDate(el.querySelector('.xW span[title]')?.getAttribute('title')),
      count: (el.querySelector('.bx0')?.textContent || '').replace(/\D/g, ''),
      unread: el.classList.contains('zE'),
      starred: !!star && (star.classList.contains('T-KT-Jp') || isLabel(star, 'starred')),
      attach: !!el.querySelector('.brd, .yf img'),
      snooze: snoozeText(el),
    };
  }

  function findRowEl(id) {
    if (!id) return null;
    const hits = [...document.querySelectorAll('[role="main"] tr.zA')].filter((el) => rowIds(el).id === id);
    return hits.find(shown) || hits[0] || null;
  }

  // その行が、Gmail の一覧に見えているか
  const rowShown = (id) => {
    const el = findRowEl(id);
    return !!el && shown(el);
  };

  // 覚えておいた行が一覧から消えたとき、同じスレッドに届いた新しいメールの行 (ID が変わったもの) を探す。ひとつに決まらなければ undefined。
  // known (前にあった行の ID) の行は、同じスレッドでも別のメールなので選ばない (スレッド表示がオフのとき)
  const movedRow = (rows, tid, known) => {
    const same = rows.filter((r) => r.tid === tid && !known.has(r.id));
    return same.length === 1 ? same[0] : undefined;
  };

  // Gmail でいま開いているものが、この行のメールか。スレッドの ID が同じで、その行の最後のメールが表示されていること。
  // ID が取れなければ件名で比べる
  function threadIs(r) {
    const h2 = firstShown('h2.hP');
    if (!h2 || !r) return false;
    const tid = h2.getAttribute('data-legacy-thread-id');
    if (!tid) return textOf(h2).trim() === r.subject;
    if (tid !== r.tid) return false;
    const scope = h2.closest('[role="main"]') || document;
    return !r.mid || !!scope.querySelector(`[data-legacy-message-id="${CSS.escape(r.mid)}"]`);
  }

  const unescapeName = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s; // % で書かれていない名前に % がある
    }
  };

  // 受信したメールの添付 [{ name, type, size, save, open }]。Gmail が本文の後ろに並べたもの (.aZo) を読む。
  // 種類は download_url (「種類:名前:URL」。後から付くことがある) から取る。属性がなければ名前と大きさだけ。
  // save は保存する URL、open は表示する URL (なければ '')
  function receivedFiles(li) {
    return [...li.querySelectorAll('.aZo')]
      .filter((e) => !e.closest('.a3s'))
      .map((e) => {
        const [, type = '', name = '', url = ''] = (e.getAttribute('download_url') || '').match(/^([^:]*):(.*?):(https?:\/\/.*)$/) || [];
        const link = e.querySelector('a.aQy')?.href;
        // 2 つのリンクの違いは disp だけ。safe は保存、inline は表示 (テキストなどは、開くリンクも safe なので替える)
        const save = partUrl(url, 'safe') || partUrl(link, 'safe');
        const open = partUrl(link, 'inline') || partUrl(save, 'inline');
        return { name: oneLine(e.querySelector('.aV3')) || unescapeName(name), type, size: oneLine(e.querySelector('.aYp')), save, open };
      })
      .filter((f) => f.name);
  }

  // 開いているスレッドのメールの要素と、メールの ID
  function threadItems(h2) {
    const scope = h2.closest('[role="main"]') || document;
    return [...scope.querySelectorAll('.hx [role="listitem"]')].filter(shown);
  }
  const messageId = (li) => (li.matches('[data-legacy-message-id]') ? li : li.querySelector('[data-legacy-message-id]'))?.getAttribute('data-legacy-message-id') || '';

  // メールの原文のページ (Gmail の「原文を表示」) に要る ID。[data-message-id] の「#msg-f:数字」か「#msg-a:r数字」から取る
  function permId(li) {
    const e = li.matches('[data-message-id]') ? li : li.querySelector('[data-message-id]');
    return /^#?(msg-[af]:[\w-]+)$/.exec(e?.getAttribute('data-message-id') || '')?.[1] || '';
  }
  // 原文のページの URL。ik (利用者ごとの値) は、Gmail のページの script か、添付の URL から取る。本文の中は見ない。なければ ''
  let ik = '';
  function originalUrl(id) {
    if (!id) return '';
    if (!ik) {
      // 名前を使うだけの script もあるので、値を入れているものをすべて見る
      const keys = [...document.scripts].filter((s) => !s.src).flatMap((s) => [...s.textContent.matchAll(/GM_ID_KEY\s*=\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
      const urls = [...document.querySelectorAll('[download_url]')].filter((e) => !e.closest('.a3s')).map((e) => partUrl(e.getAttribute('download_url').match(/https?:\/\/.*$/)?.[0]));
      const found = [...keys, ...urls.filter(Boolean).map((u) => new URL(u).searchParams.get('ik'))];
      ik = found.find((x) => /^[0-9a-f]{6,20}$/.test(x || '')) || '';
    }
    return ik && `${location.origin}${location.pathname}?${new URLSearchParams({ ik, view: 'om', permmsgid: id })}`;
  }

  // メールの宛先 (.g2)。Gmail は To と Cc と Bcc を区別せずに並べる。本文の中は見ない
  const recipientEls = (li) => [...li.querySelectorAll('.g2[email]')].filter((e) => !e.closest('.a3s'));
  const mailOf = (el) => el.getAttribute('email').trim().toLowerCase();

  // 「詳細を表示」(.ajy) の表 (tr.ajv) から、宛先を { to, cc, bcc } (アドレスの Set) に分ける。
  // 見出しは、日本語の画面で「To:」「Cc:」、英語の画面で「to:」「cc:」(実際の Gmail で確かめた)。
  // 上の宛先と過不足なく合わなければ、分けずに null を返す
  function readRecipients(li) {
    const out = { to: new Set(), cc: new Set(), bcc: new Set() };
    for (const tr of li.querySelectorAll('tr.ajv')) {
      if (tr.closest('.a3s')) continue;
      const key = (tr.children[0]?.textContent || '').trim().replace(/\s*[:\uff1a]$/, '').toLowerCase();
      if (Object.hasOwn(out, key)) for (const e of tr.querySelectorAll('[email]')) out[key].add(mailOf(e));
    }
    const all = new Set(recipientEls(li).map(mailOf));
    const split = new Set([...out.to, ...out.cc, ...out.bcc]);
    return all.size === split.size && [...all].every((a) => split.has(a)) ? out : null;
  }

  return { recipientEls, mailOf, readRecipients, LABEL, labelOf, isLabel, labelStarts, parseHash, folderName, seenTotals, readFolders, headerDate, pagerNums, visibleRowEls, rowIds, bodyText, snoozeText, readRow, findRowEl, rowShown, movedRow, threadIs, receivedFiles, threadItems, messageId, permId, originalUrl };
})();
