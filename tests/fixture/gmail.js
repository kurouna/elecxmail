// テスト用の Gmail もどき。elecxmail が読む部分の DOM だけを、ダミーのデータで作る。
// 最後に、偽の chrome オブジェクトを渡して defaults.js と content.js を読み込む。
//
// URL のパラメータ:
//   lang=ja|en       画面の言語 (既定 ja)
//   clip=1           本文に「メッセージ全体を表示」(途中で切られたメール) を付ける
//   slow=ms          行のボタンを押してから行が消えるまでの時間 (既定 0)
//   total=n          一覧の全数 (既定 1284)。行の数と同じなら最後のページ
//   empty=#trash     その # のフォルダにはメールがない (エンコードして渡す)。行も、件数の表示も出ない
//   nodate=i         i 番目 (0 から) の行の日時を出さない
//   cc=1             返信の作成ウィンドウに Cc の宛先を入れておく
//   rcpt=cc|bcc|both|ccall|to   受信したメールの宛先を To 2 人と Cc 1 人にする (bcc は Bcc も、both は同じ人が To と Cc、ccall は Cc だけ、to は To だけ)
//   details=...      宛先の「詳細を表示」の失敗: none ボタンがない、dead 押しても開かない、late 遅れて開く、nolabel 見出しが読めない、
//                    mismatch 宛先が足りない、extra 宛先が多い、throw 読むと例外、stuck 閉じない、focus フォーカスを奪う
//   evil=1           危ない HTML を含むメールを足す
//   fontSize, theme, htmlDark   設定
//   rejectSet=1      chrome.storage.sync.set を失敗させる
//   pip=1            Document Picture-in-Picture のウィンドウの代わりに、iframe を開く
//   dw=1             下書きを専用ウィンドウで開く (ページの中の iframe に draftpage.html を出す)。
//                    なければ画面内の下書き (設定をオフにした状態)。dw=default は設定を保存していない状態 (既定値)
//   nobuf=1          下書きバッファを使わない
//   nowin=1          専用ウィンドウを開けない
//   incognito=1      シークレットウィンドウ
//   inline=1         返信の入力欄が、作成ウィンドウに移らない (インラインのまま)
//   popdelay=ms      返信の入力欄は先にインラインで出て、ポップアウトを押してから、この時間の後に作成ウィンドウに移る
//                    (その 0.6 倍の時に、インラインの入力欄が先に消える。本物の Gmail では、添付のある転送で約 6 秒かかる)
//   nopop=1          popdelay と一緒に。インラインの入力欄が消えた後、作成ウィンドウが出ない
//   quoteimg=1       返信の引用の中と、引用の後ろに画像がある
//   drafts=1         #drafts の行を押すと、書きかけのメールが作成ウィンドウで開く
//   drafts=thread    #drafts の行を押すと、スレッドが開いて、その中に書きかけの返信の入力欄が出る (popdelay と一緒に)
//   readdead=t02     その行の既読 / 未読のボタンが効かない
//   readdelay=ms     既読 / 未読のボタンが、ms だけ遅れて効く
//   deaf=1           送信ボタンを押しても送れない (作成ウィンドウが残る)
//   hash=#...        Gmail を開いたときの # (エンコードして渡す)
//   pickdefault=tomorrow  「日付と時間を選択」の日付の欄に、最初から明日の日付を入れる (夜遅くの Gmail)
//   nocancel=1       「日付と時間を選択」に「キャンセル」がない
//   snoozeclose=ms   「日付と時間を選択」の「キャンセル」で、ms だけ遅れて閉じる
//   savedelay=ms     「日付と時間を選択」の「保存」で、スヌーズはすぐ決まるが、画面と行は ms だけ遅れて消える
//   clipdelay=ms     「メッセージ全体を表示」のページを、ms だけ遅らせて返す (clip=1 と一緒に)
//   menuorder=reverse  「移動」のメニューで、ラベルを逆の順に並べる (仕事/報告 が 仕事 より前になる)
//   menudelay=ms     「移動」を押してから、メニューが出るまでの時間
//   menustay=1       「移動」で Enter を押しても、メニューが画面に残る (実際の Gmail。ボタンを押すと同じ要素が開き直る)
//   category=1       どの行にもカテゴリ「新着」(Updates) を付けておく (「ラベルを付ける」で true になる)
//   commalabel=1     「a, b」というラベルを足し、t01 に付けておく
//   stickyfilter=1   「ラベルを付ける」を開き直しても、前の絞り込みの文字が残る
//   nosplit=1        分割表示でない Gmail: 行を開くと一覧が隠れ、# にスレッドが付く。一覧の # に戻ると一覧が出る
//   listdelay=ms     nosplit と一緒に。一覧の # に戻ると、スレッドはすぐ消えるが、一覧は ms だけ遅れて出る
//   detach=1         nosplit と一緒に。一覧は隠れるのではなく、画面から外れる
//   swapdelay=ms     フォルダやページを移ってから、一覧が入れ替わるまでの時間 (それまでは前の一覧が残る。実際の Gmail では 0.3〜2 秒)
//   filldelay=ms     一覧が入れ替わってから、行が出るまでの時間 (それまでは空。実際の Gmail の検索)
//   closedelay=ms    nosplit と一緒に。一覧の # に移っても、スレッドが ms だけ残る
//   noinbox=1        ゴミ箱の「移動」のメニューに受信トレイがない
//   inboxtwin=1      「移動」のメニューに、受信トレイと同じ名前のラベルもある
//   inboxlabel=1     受信トレイを名前に含むラベルを足す (「移動」のメニューで先に並ぶ)
//   lateinbox=ms     ゴミ箱の「移動」のメニューは、受信トレイのない項目で開き、ms 後に受信トレイを加えて並べ直す。
//                    その前に入れた文字での絞り込みは消える (実際の Gmail。既定 100)
//   opendelay=ms     行を押してから、スレッドが開くまでの時間 (既定 0)
//   twin=1           t08 を、t02 と同じスレッドの別のメール (スレッド表示がオフの Gmail) の、同じ件名の長いメールにする
//   snoozelate=ms    「日付と時間を選択」の画面が、選んでから ms だけ遅れて出る
//   nobar=1          ツールバーに「削除」「アーカイブ」がない
//   barlabel=1       ツールバーの「削除」「アーカイブ」が「完全に削除」になっている
//   bardelay=ms      行にチェックを入れてから、ツールバーのボタンが押せるようになるまでの時間 (実際の Gmail の「アーカイブ」。既定 40)
//   barhidden=1      行にチェックを入れても、ツールバーの「削除」「アーカイブ」が隠れたまま (押せば効く)
//   bardead=1        ツールバーの「削除」「アーカイブ」を押しても、何も起きない
//   checkdelay=N     行のチェックは押すとすぐ変わるが、aria-checked に出るのは N ms 後
//   moredeaf=1       「その他」のメニューが Escape で閉じない (「ラベルを付ける」のサブメニューは閉じる)
//   mixedtrue=1      ラベルの付いた行と付いていない行が混ざっていても、aria-checked を true にする
//   nolabelas=1      「その他」に「ラベルを付ける」がない (詳細なツールバー)
//   labeldead=1      「ラベルを付ける」の項目を押しても、ラベルが付かない
//   filterdelay=ms   「移動」のメニューの絞り込み欄に入れてから、絞り込むまでの時間 (既定 30)
//   dialogdelay=ms   新規作成を選んでから「新しいラベル」のダイアログが出るまでの時間
//   createdelay=ms   「作成」を押してから、ラベルができてダイアログが閉じるまでの時間
//   createfail=1     「作成」を押すと、ダイアログは閉じずにエラーのダイアログが出る
//   hiddenlabel=1    フォルダ欄に出ていないラベル (隠れ / Hidden) を、メニューにだけ足す
//   archived=t02     その行は、はじめから受信トレイにない (アーカイブ済み)
//   nochip=1         一覧の行に、ラベルを出さない (受信トレイは出す)
//   nozmark=1        スヌーズしても、行に「スヌーズ期間」を出さない (期限が過ぎて戻ったメールの目印は出す)
//   zform=x          「スヌーズ期間」の作りが違う。span なら期限の文字が別の要素の中、whole なら文がまるごと .bzB の中 (実際の Gmail では見ていない)
//   archiveskip=t02  行が残る一覧で、ツールバーの「アーカイブ」がその行にだけ効かない
//   movepart=1       スヌーズ中の一覧で、ラベルへの「移動」がチェックした最初の行にだけ効く
//   oldbar=1         前の一覧のツールバーが、画面に残っている (文言の違う同じ class のボタン。押すと fx.decoy に入る)。main なら、今の一覧の中の先頭に置く
//   foldbtn=1        2 通以上のスレッドに「すべて展開」「すべて折りたたむ」のボタンを出す (どちらか一方。折りたたんでも最後の 1 通は開いたまま)。
//                    dead なら、ボタンを出さない
//   trimmed=1        スレッドの最後のメールが前のメールと同じ中身で、本文が隠れて「…」のボタン (.ajR) だけが出る。rich なら画像付き
//   uncheckmove=1    スヌーズ中の一覧で、ラベルへ「移動」すると、行のチェックが外れる
//   menuclose=ms     スヌーズのメニューが、外を押してから ms 後に閉じる
//   nopick=1         スヌーズのメニューの「日付と時間を選択」の文言が違う
//   createname=x     ダイアログの名前の欄に、絞り込みの文字ではなく x を入れる
(async () => {
  const q = new URLSearchParams(location.search);
  const lang = q.get('lang') || 'ja';
  if (q.get('hash')) location.hash = q.get('hash'); // Gmail を開いたときの # (#settings/general など)
  const D = window.MOCK_DATA[lang];
  document.documentElement.lang = lang;
  if (q.get('twin')) {
    const [a, b] = ['t02', 't08'].map((id) => D.rows.find((r) => r.id === id));
    b.tid = a.id;
    b.subject = a.subject;
    for (const r of [a, b]) {
      r.thread = `twin-${r.id}`;
      const body = Array.from({ length: 200 }, (_, i) => `${r.id} line ${i}`).join('\n');
      D.threads[r.thread] = { subject: a.subject, messages: [{ from: [r.from, 'someone@example.com'], to: [[D.me.name, D.me.email]], at: r.at, body }] };
    }
  }
  const fx = (window.FX = { acted: [], sent: 0, discarded: 0, closed: 0, setCalls: [], listener: null, data: D, lang });

  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  };
  fx.el = el;
  const WD_JA = ['日', '月', '火', '水', '木', '金', '土'];
  const WD_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const title = ([mo, d, hh, mm]) => {
    const dt = new Date(2026, mo - 1, d, hh, mm);
    if (lang === 'ja') return `2026年${mo}月${d}日(${WD_JA[dt.getDay()]}) ${hh}:${String(mm).padStart(2, '0')}`;
    const h12 = hh % 12 || 12;
    return `${WD_EN[dt.getDay()]}, ${MON[mo - 1]} ${d}, 2026, ${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
  };
  // スレッドの中の日時 (.g3 の title)。日本語の Gmail では 2026/12/20 9:13 の形で、曜日がない
  const threadTitle = (at) => (lang === 'ja' ? `2026/${String(at[0]).padStart(2, '0')}/${String(at[1]).padStart(2, '0')} ${at[2]}:${String(at[3]).padStart(2, '0')}` : title(at));
  const L = lang === 'ja'
    ? { unread: '未読にする', read: '既読にする', archive: 'アーカイブ', trash: '削除', snooze: 'スヌーズ', reply: '返信', replyAll: '全員に返信', forward: '転送', clip: '[メッセージの一部が表示されています]', clipLink: 'メッセージ全体を表示' }
    : { unread: 'Mark as unread', read: 'Mark as read', archive: 'Archive', trash: 'Delete', snooze: 'Snooze', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward', clip: '[Message clipped]', clipLink: 'View entire message' };

  // ---- フォルダ ----
  const nav = el('div', { class: 'aeN' });
  for (const [hash, unread] of D.folders) {
    nav.append(el('div', { class: 'TO' }, el('a', { href: hash, text: hash }), unread ? el('span', { class: 'bsU', text: String(unread) }) : null));
  }

  // ---- 作成ボタン ----
  const composeBtn = el('div', { class: 'T-I T-I-KE', role: 'button', text: 'Compose' });

  // ---- 一覧 ----
  let main = el('div', { role: 'main' }); // フォルダやページを移ると、別の要素に替わる (下の swapMain)
  const tbody = el('tbody');
  // メールが受信トレイにあるか、スヌーズ中か。操作するまでは、開いている一覧から決める。
  // すべてのメール、送信済み、スター付き、検索では、アーカイブやスヌーズをしても行が残り、行のラベルだけが変わる (実際の Gmail で調べた形)
  const boxes = new Map();
  if (q.get('archived')) boxes.set(q.get('archived'), { inbox: false, z: false });
  const boxOf = (id) => boxes.get(id) || (/^#(snoozed|trash|spam)/.test(location.hash) ? { inbox: false, z: location.hash.startsWith('#snoozed') } : { inbox: true, z: false });
  const rowsStay = () => /^#(all|sent|starred|imp|search)\b/.test(location.hash);
  const setBox = (ids, inbox, z) => {
    for (const id of ids) boxes.set(id, { inbox, z });
    drawRows();
  };
  fx.boxOf = boxOf;
  // 行の「スヌーズ期間」に出る文字。実際の Gmail では、今日なら時刻だけ、ほかの日は日付だけ (2026-12-31 に英語の画面で調べた。
  // 今年の日付の形は、一覧の日付の形からの推定)
  function untilText(date, time) {
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return time;
    return new Intl.DateTimeFormat(lang, date.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { dateStyle: 'short' }).format(date);
  }
  function untilMark(text) {
    const label = lang === 'ja' ? 'スヌーズ期間' : 'Snoozed until';
    if (q.get('zform') === 'whole') return el('div', { class: 'by1 cL' }, el('span', { class: 'bzB', text: `${label} ${text}` }));
    return el('div', { class: 'by1 cL' }, el('span', { class: 'bzB', text: label }), q.get('zform') === 'span' ? el('span', { text }) : text);
  }
  // 行 id をスヌーズ中にする (text は目印の文字)
  fx.snoozeUntil = (id, text) => setBox([id], false, text);
  // 行 id を、期限が過ぎて戻ったメールにする。目印の class は同じで、中の .bzB がない
  const woken = new Set();
  fx.wake = (id, inbox = true) => {
    woken.add(id);
    setBox([id], inbox, false);
  };
  // 行のラベル (受信トレイも。今見ている一覧のものは出ない) と、スヌーズ中の目印
  function drawRows() {
    const here = viewLabel();
    const inInbox = !location.hash || /^#(inbox|category)/.test(location.hash);
    for (const tr of tbody.querySelectorAll('tr.zA')) {
      const { id } = tr.dataset;
      const { inbox, z } = boxOf(id);
      const names = [...(inbox && !inInbox ? [M.inbox] : []), ...(q.get('nochip') ? [] : [...(fx.labels.get(id) || [])].filter((n) => n !== here))];
      for (const e of tr.querySelectorAll('.ar, .by1')) e.remove();
      tr.querySelector('.xY').prepend(
        ...names.map((n) => el('div', { class: 'ar as' }, el('div', { class: 'at', title: n }, el('div', { class: 'au' }, el('div', { class: 'av', text: n }))))),
      );
      // 目印は 2 つあり、片方は隠れている
      const text = z === true ? untilText(new Date(new Date().getFullYear() + 1, 0, 5), '') : z;
      for (const hidden of [false, true]) {
        const marks =
          z && !q.get('nozmark')
            ? [untilMark(text)]
            : woken.has(id)
              ? [el('div', { class: 'by1 cL', text: lang === 'ja' ? '2 日前にスヌーズ' : 'Snoozed 2 days ago' })]
              : [];
        for (const m of marks) {
          if (hidden) m.style.display = 'none';
          tr.querySelector('.xY').prepend(m);
        }
      }
    }
  }
  const slow = Number(q.get('slow') || 0);
  let opening = false; // opendelay でスレッドが開くのを待っている
  const rows = q.get('evil') ? [...D.rows, { id: 'tevil', from: 'Evil Sender', subject: 'Evil HTML', snippet: 'evil', at: [12, 14, 9, 0], thread: 'evil' }] : D.rows;
  fx.readOps = [];
  fx.rowEl = (id) => tbody.querySelector(`tr.zA[data-id="${id}"]`); // 一覧が画面にないときも
  rows.forEach((r, i) => {
    const noDate = String(i) === q.get('nodate');
    const tr = el(
      'tr',
      { class: `zA${r.unread ? ' zE' : ''}`, 'data-id': r.id },
      el('td', { class: 'oZ-x3' }, el('div', { role: 'checkbox', 'aria-checked': 'false' })),
      el('td', { class: 'apU' }, el('span', { role: 'button', class: `aXw T-KT${r.starred ? ' T-KT-Jp' : ''}`, 'aria-label': r.starred ? (lang === 'ja' ? 'スター付き' : 'Starred') : lang === 'ja' ? 'スターなし' : 'Not starred' })),
      el('td', { class: 'yX' }, el('span', { class: 'yW' }, el('span', { text: r.from })), r.count ? el('span', { class: 'bx0', text: String(r.count) }) : null),
      el(
        'td',
        { class: 'xY' },
        el('span', { class: 'bog', text: r.subject }),
        el('span', { class: 'y2', text: ` - ${r.snippet}` }),
        el('span', { 'data-legacy-thread-id': r.tid || r.id, 'data-legacy-last-message-id': `${r.id}m`, 'data-legacy-last-non-draft-message-id': `${r.id}m` }),
        r.attach ? el('span', { class: 'brd' }) : null,
      ),
      el('td', { class: 'xW' }, noDate ? el('span', { text: '' }) : el('span', { title: title(r.at), text: '' })),
      el('td', { class: 'bq4' }, el('ul', {}, el('li', { class: 'brq', 'data-tooltip': L.archive }), el('li', { class: 'bru', 'data-tooltip': L.trash }), el('li', { class: 'brv', 'data-tooltip': L.snooze }), el('li', { class: 'brr', 'data-tooltip': r.unread ? L.read : L.unread }))),
    );
    for (const li of tr.querySelectorAll('td.bq4 li')) {
      li.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (li.classList.contains('brr')) {
          fx.readOps.push(r.id);
          if (q.get('readdead') === r.id) return;
          if (q.get('readdelay')) return setTimeout(() => setUnread(r, tr, !r.unread), Number(q.get('readdelay')));
          setUnread(r, tr, !r.unread);
          // Gmail と同じく、開いているスレッドを未読にすると、そのスレッドを閉じる (少し遅れて)
          if (r.unread && openRow?.r === r)
            setTimeout(() => {
              if (openRow?.r !== r) return; // その間に別のメールを開いた
              threadPane.replaceChildren();
              openRow = null;
            }, 100);
          return;
        }
        if (li.classList.contains('brv')) return openSnooze(r, tr);
        fx.acted.push(`${li.className}:${r.id}`);
        if (slow) setTimeout(() => tr.remove(), slow);
        else tr.remove();
      });
    }
    tr.querySelector('td.apU [role="button"]').addEventListener('click', (ev) => {
      ev.stopPropagation();
      const b = ev.currentTarget;
      const on = b.classList.toggle('T-KT-Jp');
      b.setAttribute('aria-label', on ? (lang === 'ja' ? 'スター付き' : 'Starred') : lang === 'ja' ? 'スターなし' : 'Not starred');
    });
    tr.addEventListener('click', () => {
      if (q.get('drafts') && location.hash.startsWith('#drafts')) return openSaved(r, tr);
      const wait = Number(q.get('opendelay') || 0);
      if (wait) {
        opening = true;
        setTimeout(() => {
          opening = false;
          openThread(r, tr);
        }, wait);
      }
      else openThread(r, tr);
      if (q.get('nosplit')) {
        showTable(false);
        history.pushState(null, '', `${(location.hash || '#inbox').split('/').slice(0, location.hash.startsWith('#label/') || location.hash.startsWith('#search/') ? 2 : 1).join('/')}/${r.id}`);
        dispatchEvent(new HashChangeEvent('hashchange'));
      }
    });
    tbody.append(tr);
  });
  // 行のチェックボックス (チェックした行には x7 の class が付く)。描き直した (複製した) 行でも効くように、一覧でまとめて受ける
  tbody.addEventListener(
    'click',
    (ev) => {
      const box = ev.target.closest?.('td.oZ-x3 [role="checkbox"]');
      if (!box) return;
      ev.stopPropagation();
      const on = (box.dataset.on ?? box.getAttribute('aria-checked')) !== 'true';
      box.dataset.on = String(on);
      box.closest('tr').classList.toggle('x7', on);
      const ms = Number(q.get('checkdelay') || 0);
      if (ms) setTimeout(() => box.setAttribute('aria-checked', box.dataset.on), ms);
      else box.setAttribute('aria-checked', String(on));
    },
    true,
  );
  const threadPane = el('div', { class: 'thread' });
  const table = el('table', {}, tbody);
  const showTable = (on) => {
    table.style.display = on ? '' : 'none';
    // スレッドの画面の件数は「何番目 / 全数」
    if (q.get('nosplit')) setPager(...(on ? listPager : ['3', ' / ', total]));
    if (!q.get('detach')) return;
    if (on) main.prepend(table);
    else table.remove();
  };
  const total = q.get('total') || '1,284';
  const pager = el('div', { class: 'Dj' });
  // 件数の表示 (1–14 / 1,284)。数は .ts に入る
  const setPager = (...parts) => pager.replaceChildren(...parts.map((p) => (/^\D+$/.test(p) && p !== '多数' ? p : el('span', { class: 'ts', text: p }))));
  const listPager = ['1', '–', String(rows.length), ' / ', total];
  setPager(...listPager);
  fx.setPager = setPager;
  if (q.get('empty')) {
    const kept = [];
    const none = el('tbody', {}, el('tr', {}, el('td', { class: 'TC', text: 'No mail' }))); // 空の一覧の文
    fx.syncEmpty = () => {
      const empty = location.hash.startsWith(q.get('empty'));
      if (empty && !kept.length) {
        kept.push(...tbody.children);
        tbody.replaceChildren();
      } else if (!empty) tbody.append(...kept.splice(0));
      pager.style.display = empty ? 'none' : '';
      if (empty) table.append(none);
      else none.remove();
    };
    fx.syncEmpty();
  }
  // フォルダ欄の数 (0 なら数の要素がない)
  fx.setCount = (hash, n) => {
    const to = nav.querySelector(`a[href="${hash}"]`).closest('.TO');
    to.querySelector('.bsU')?.remove();
    if (n) to.append(el('span', { class: 'bsU', text: String(n) }));
  };

  // ---- ツールバー: チェックした行の「移動」と、ラベルの一覧の「ラベル「…」を削除」。実際の Gmail で調べた形 ----
  //  「移動」のメニューは、絞り込み欄 (input.bqf) の input で絞り込み、選ばれている項目 (J-N-JT) を Enter で決める。
  //  項目のクリックは効かない (実際の Gmail でも効かないことがあった)。合う項目がないと「"…" (新規作成)」が選ばれる
  const M = lang === 'ja'
    ? { newLabel: '新しいラベル', createBtn: '作成', cancelBtn: 'キャンセル', createErr: 'ラベル名が無効です', ok: 'OK', more: 'その他', labelAs: 'ラベルを付ける', labelMenu: '[ラベル] メニューが開いています', markRead: '既読にする', added: (n) => `スレッドを [${n}] に追加しました。`, move: '移動', menu: '[移動] メニューが開いています', create: (v) => `"${v}" (新規作成)`, manage: 'ラベルの管理', remove: (n) => `ラベル「${n}」を削除`, moved: (n) => `スレッドを [${n}] に移動しました。`, removed: (n) => `[${n}] からスレッドを削除しました。`, inbox: '受信トレイ', movedInbox: 'スレッドを受信トレイに移動しました。', fixed: ['ソーシャル', '新着', 'フォーラム', 'プロモーション', '迷惑メール', 'ゴミ箱'] }
    : { newLabel: 'New label', createBtn: 'Create', cancelBtn: 'Cancel', createErr: 'Invalid label name', ok: 'OK', more: 'More', labelAs: 'Label as', labelMenu: 'Label as menu open', markRead: 'Mark as read', added: (n) => `Conversation added to ${n}.`, move: 'Move to', menu: 'Move to menu open', create: (v) => `"${v}" (create new)`, manage: 'Manage labels', remove: (n) => `Remove label "${n}"`, moved: (n) => `Conversation moved to ${n}.`, removed: (n) => `Conversation removed from ${n}.`, inbox: 'Inbox', movedInbox: 'Conversation moved to Inbox.', fixed: ['Social', 'Updates', 'Forums', 'Promotions', 'Spam', 'Trash'] };
  fx.moved = [];
  fx.created = [];
  fx.unlabeled = [];
  const labelNames = D.folders.map(([hash]) => hash).filter((hash) => hash.startsWith('#label/')).map((hash) => decodeURIComponent(hash.slice(7)));
  const checkedRows = () =>
    [...tbody.querySelectorAll('tr.zA')].filter((tr) => {
      const box = tr.querySelector('[role="checkbox"]');
      return (box.dataset.on ?? box.getAttribute('aria-checked')) === 'true';
    });
  const viewLabel = () => (location.hash.startsWith('#label/') ? decodeURIComponent(location.hash.slice(7).split('/')[0]) : '');
  const removeRows = (rows, ms) => {
    for (const tr of rows) {
      if (ms) setTimeout(() => tr.remove(), ms);
      else tr.remove();
    }
  };
  const toast = (text) => {
    document.querySelector('.mock-toast')?.remove();
    const a = el('div', { class: 'mock-toast', role: 'alert' }, el('span', { class: 'bAq', text }));
    document.body.append(a);
    setTimeout(() => a.remove(), 10000);
  };
  const moveBtn = el('div', { role: 'button', class: 'T-I ns', 'aria-label': M.move, 'data-tooltip': M.move });
  const nvBtn = el('div', { role: 'button', class: 'T-I nv' });
  const moreBtn = el('div', { role: 'button', class: 'T-I nf', 'aria-label': M.more, 'data-tooltip': M.more });
  // 「更新」。メールを開いている間は、ツールバーがメール用に替わって隠れるが、押せば更新する (実際の Gmail で調べた形)
  fx.syncs = 0;
  fx.onSync = null; // テストで、更新したときに新着を届ける
  const nuBtn = el('div', { role: 'button', class: 'T-I nu', 'aria-label': lang === 'ja' ? '更新' : 'Refresh' });
  fx.deadSyncs = 0;
  nuBtn.addEventListener('click', () => {
    // 今出ていない一覧のボタンは、押しても更新しない (実際の Gmail で、フォルダを移った後に残る前のボタンで確かめた。
    // 分割表示でないときにメールを開いて隠れた一覧も、同じとみなす)
    if (q.get('nosplit') && threadPane.childElementCount) return void fx.deadSyncs++;
    fx.syncs++;
    fx.onSync?.();
  });
  new MutationObserver(() => {
    nuBtn.style.display = threadPane.childElementCount ? 'none' : '';
  }).observe(threadPane, { childList: true });
  // 「アーカイブ」と「削除」。チェックした行があるときだけ見えて、すべてに一度に効く (実際の Gmail で調べた形)。
  // チェックがなければ、開いているスレッドに効く
  fx.bulk = [];
  const barBtn = (cls, kind) => {
    const text = q.get('barlabel') ? (lang === 'ja' ? '完全に削除' : 'Delete forever') : L[kind];
    const b = el('div', { role: 'button', class: `T-I ${cls}`, 'aria-label': text, 'data-tooltip': text });
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true' || q.get('bardead')) return;
      const rows = checkedRows();
      if (!rows.length) return threadPane.childElementCount && fx.bulk.push(`${kind}:thread`);
      fx.bulk.push(`${kind}:${rows.map((tr) => tr.dataset.id).join(',')}`);
      for (const tr of rows) fx.acted.push(`${kind === 'trash' ? 'bru' : 'brq'}:${tr.dataset.id}`);
      if (kind === 'archive') {
        setBox(rows.map((tr) => tr.dataset.id).filter((id) => id !== q.get('archiveskip')), false, false);
        if (rowsStay()) return;
      }
      removeRows(rows, slow);
      if (!slow) syncBar();
    });
    return b;
  };
  const barBtns = q.get('nobar') ? [] : [barBtn('lR', 'archive'), barBtn('nX', 'trash')];
  // 「受信トレイに移動」。行の残る一覧では、「移動」の代わりにこれが出る
  fx.inboxed = [];
  const toInbox = lang === 'ja' ? '受信トレイに移動' : 'Move to Inbox';
  const inboxBtn = el('div', { role: 'button', class: 'T-I aFj', 'aria-label': toInbox, 'data-tooltip': toInbox });
  inboxBtn.addEventListener('click', () => {
    const ids = checkedRows().map((tr) => tr.dataset.id);
    if (!ids.length || q.get('bardead')) return;
    fx.inboxed.push(ids.join(','));
    setBox(ids, true, false);
    toast(M.movedInbox);
  });
  // 迷惑メールの一覧の「迷惑メールではない」。受信トレイに移る (「移動」のメニューには受信トレイがない)
  fx.notSpam = [];
  const notSpam = q.get('nospambtn') ? '?' : lang === 'ja' ? '迷惑メールではない' : 'Not spam';
  const notSpamBtn = el('div', { role: 'button', class: 'T-I aFk', 'aria-label': notSpam, 'data-tooltip': notSpam });
  notSpamBtn.addEventListener('click', () => {
    const rows = checkedRows();
    if (!rows.length || q.get('bardead')) return;
    fx.notSpam.push(rows.map((tr) => tr.dataset.id).join(','));
    setBox(rows.map((tr) => tr.dataset.id), true, false);
    removeRows(rows, slow);
  });
  const barBox = el('div', { class: 'G-Ni' }, ...barBtns, inboxBtn, notSpamBtn);
  let barTimer = 0;
  const syncBar = () => {
    barBox.style.display = checkedRows().length && !q.get('barhidden') ? '' : 'none';
    clearTimeout(barTimer);
    for (const b of barBtns) b.setAttribute('aria-disabled', 'true');
    inboxBtn.style.display = rowsStay() ? '' : 'none';
    notSpamBtn.style.display = location.hash.startsWith('#spam') ? '' : 'none';
    // もう受信トレイになくスヌーズ中でもない行だけなら、「アーカイブ」は押せないまま
    const idle = (b) => b.classList.contains('lR') && rowsStay() && checkedRows().every((tr) => !boxOf(tr.dataset.id).inbox && !boxOf(tr.dataset.id).z);
    barTimer = setTimeout(() => barBtns.forEach((b) => b.setAttribute('aria-disabled', String(idle(b)))), Number(q.get('bardelay') || 40));
  };
  syncBar();
  new MutationObserver(syncBar).observe(tbody, { subtree: true, attributeFilter: ['class'] }); // チェックで x7 の class が変わる
  const toolbar = el('div', { class: 'G-atb' }, barBox, nuBtn, moveBtn, nvBtn, moreBtn);

  // ---- 「新しいラベル」のダイアログ (新規作成を選ぶと開く。実際の Gmail で調べた形) ----
  //  名前の欄には絞り込みの文字が入っている。「作成」でラベルができ、then(name) で移動 / 付ける
  fx.dialogs = 0;
  fx.labelNames = labelNames; // テストで、Gmail 側でラベルを消したことにする
  function newLabelDialog(name, then) {
    const show = () => {
      fx.dialogs++;
      const input = el('input', { type: 'text', class: 'mock-newlabel' });
      input.value = q.get('createname') || name;
      const nest = el('input', { type: 'checkbox' });
      nest.checked = !!q.get('createnest');
      const cancel = el('button', { text: M.cancelBtn });
      const create = el('button', { text: M.createBtn });
      const dlg = el('div', { role: 'alertdialog', class: 'mock-dialog' }, el('span', { text: M.newLabel }), input, nest, cancel, create);
      cancel.addEventListener('click', () => dlg.remove());
      create.addEventListener('click', () => {
        if (q.get('createfail')) {
          const ok = el('button', { text: M.ok });
          const err = el('div', { role: 'alertdialog', class: 'mock-error' }, el('span', { text: M.createErr }), ok);
          ok.addEventListener('click', () => err.remove());
          return document.body.append(err);
        }
        setTimeout(() => {
          const n = input.value.trim();
          dlg.remove();
          labelNames.push(n);
          fx.created.push(n);
          then(n);
        }, Number(q.get('createdelay') || 0));
      });
      document.body.append(dlg);
      input.focus();
    };
    const ms = Number(q.get('dialogdelay') || 0);
    if (ms) setTimeout(show, ms);
    else show();
  }

  // ---- 「その他」→「ラベルを付ける」(mouseover で開くサブメニュー) ----
  //  項目は menuitemcheckbox。aria-checked はチェックした行のラベル (すべて付いていれば true、どれにもなければ false、混ざれば mixed)。
  //  押すとすぐ反映されて (すべてに付いていれば外し、そうでなければ付ける)、メニューが閉じる
  fx.labels = new Map(rows.map((r) => [r.id, new Set()]));
  fx.labels.get('t03')?.add(labelNames[0]);
  setTimeout(drawRows);
  addEventListener('hashchange', () => drawRows());
  if (q.get('category')) for (const s of fx.labels.values()) s.add(M.fixed[1]);
  // フォルダ欄に出ていない (畳まれた) ラベル
  if (q.get('hiddenlabel')) labelNames.push(lang === 'ja' ? '隠れ' : 'Hidden');
  if (q.get('inboxlabel')) labelNames.unshift(lang === 'ja' ? '受信トレイの控え' : 'Inbox copy');
  if (q.get('inboxtwin')) labelNames.unshift(M.inbox);
  if (q.get('commalabel')) {
    labelNames.push('a, b');
    fx.labels.get('t01').add('a, b');
  }
  fx.labelOps = [];
  fx.applied = 0;
  let lastFilter = '';
  let labelAsArmed = true; // 「ラベルを付ける」に mouseover でサブメニューが開くか (開いた後は、ほかの項目に乗せるまで開かない)
  const closeMenus = () => document.querySelectorAll('.mock-more, .mock-label').forEach((m) => m.remove());
  const labelState = (n) => {
    const rs = checkedRows();
    const c = rs.filter((tr) => fx.labels.get(tr.dataset.id)?.has(n)).length;
    return c === 0 ? 'false' : c === rs.length || q.get('mixedtrue') ? 'true' : 'mixed';
  };
  function openLabelMenu() {
    if (document.querySelector('.mock-label') || !labelAsArmed) return;
    labelAsArmed = false;
    const sub = el('div', { class: 'J-M mock-label', role: 'menu' });
    const input = el('input', { class: 'bqf', 'aria-label': M.labelMenu });
    const list = el('div');
    sub.append(input, list);
    const all = [...M.fixed.slice(0, 4), ...labelNames];
    const render = () => {
      const v = input.value.toLowerCase();
      const items = all.filter((n) => n.toLowerCase().includes(v)).map((n) => {
        const it = el('div', { role: 'menuitemcheckbox', class: 'J-N', title: n, 'aria-checked': labelState(n), text: n });
        it.addEventListener('click', () => {
          closeMenus();
          if (q.get('labeldead')) return;
          const rs = checkedRows();
          const on = labelState(n) !== 'true';
          for (const tr of rs) fx.labels.get(tr.dataset.id)[on ? 'add' : 'delete'](n);
          fx.labelOps.push(`${n}:${on ? '+' : '-'}:${rs.map((tr) => tr.dataset.id).join(',')}`);
          toast(on ? M.added(n) : M.removed(n));
          renderChips();
          // ラベルの一覧で、そのラベルを外した行は一覧から消える
          if (!on && n === viewLabel()) removeRows(rs, 200);
        });
        return it;
      });
      // 隠れた「適用」(実際の Gmail にある。押されたら数える)
      const apply = el('div', { role: 'menuitem', class: 'J-N J-JK', style: 'display:none', text: lang === 'ja' ? '適用' : 'Apply' });
      apply.addEventListener('click', () => fx.applied++);
      items.push(apply);
      // 絞り込みの文字があれば、合うラベルがあっても「"…" (新規作成)」を出す (実際の Gmail と同じ)
      if (input.value) {
        const name = input.value;
        const create = el('div', { role: 'menuitem', class: 'J-JK', text: M.create(name) });
        create.addEventListener('click', () => {
          closeMenus();
          const rs = checkedRows();
          newLabelDialog(name, (n) => {
            for (const tr of rs) fx.labels.get(tr.dataset.id).add(n);
            fx.labelOps.push(`${n}:+:${rs.map((tr) => tr.dataset.id).join(',')}`);
            toast(M.added(n));
            renderChips();
          });
        });
        items.push(create);
      }
      items.push(el('div', { role: 'menuitem', class: 'J-JK', text: M.manage }));
      list.replaceChildren(...items);
    };
    input.addEventListener('input', () => {
      lastFilter = input.value;
      setTimeout(render, Number(q.get('filterdelay') || 30));
    });
    input.addEventListener('keydown', (e) => e.key === 'Escape' && sub.remove());
    if (q.get('stickyfilter')) input.value = lastFilter;
    render();
    document.body.append(sub);
    input.focus();
  }
  // 「その他」のメニューは 1 つの要素を使い回し、ボタンを押すたびに開け閉めする (実際の Gmail と同じと考えられる形)
  const labelAs = q.get('nolabelas') ? null : el('div', { role: 'menuitem', class: 'J-N J-Ph', 'aria-haspopup': 'true', text: M.labelAs });
  labelAs?.addEventListener('mouseover', openLabelMenu);
  const markReadItem = el('div', { role: 'menuitem', class: 'J-N', text: M.markRead });
  markReadItem.addEventListener('mouseover', () => (labelAsArmed = true));
  // 「添付ファイルとして転送」。実際の Gmail は、メニューを開いたときと同じ座標の mouseup を無視する (座標のない press() では動かない)。
  // fwddelay=ms: 作成ウィンドウが出るまで、fwddead=1: 何も起きない、fwdalert=1: エラーのダイアログ (late: 行のチェックを外すときに、遅れてフォーカスを取る)、nofwd=1: 項目がない
  let menuAt = '';
  const at = (e) => `${e.clientX},${e.clientY}`;
  const forwardItem = q.get('nofwd') ? null : el('div', { role: 'menuitem', class: 'J-N', text: lang === 'ja' ? '添付ファイルとして転送' : 'Forward as attachment' });
  forwardItem?.addEventListener('mouseup', (e) => {
    if (at(e) === menuAt) return;
    const rs = checkedRows();
    closeMenus();
    (fx.forwarded ??= []).push(rs.map((tr) => tr.dataset.id).join(','));
    if (q.get('fwddead')) return;
    if (q.get('fwdalert')) {
      const okBtn = el('button', { text: 'OK' });
      const dlg = el('div', { role: 'alertdialog' }, 'TOO-LARGE', okBtn);
      okBtn.addEventListener('click', () => dlg.remove());
      document.body.append(dlg);
      if (q.get('fwdalert') === 'late') return document.addEventListener('click', (e) => e.target.closest('.oZ-x3') && okBtn.focus(), { capture: true });
      return okBtn.focus();
    }
    setTimeout(() => {
      openCompose();
      const dlg = [...document.querySelectorAll('.compose')].at(-1);
      dlg.dataset.eml = '1';
      for (const tr of rs) dlg.append(el('div', { class: 'dL' }, el('div', { class: 'vI', text: `${tr.dataset.id}.eml` }), el('div', { class: 'vJ', text: '(1K)' })));
    }, Number(q.get('fwddelay') || 100));
  });
  const moreMenu = el('div', { class: 'J-M mock-more', role: 'menu', tabindex: '-1' }, markReadItem, forwardItem, labelAs);
  moreMenu.addEventListener('keydown', (e) => e.key === 'Escape' && !q.get('moredeaf') && closeMenus());
  moreBtn.addEventListener('click', (e) => {
    menuAt = at(e);
    if (moreMenu.isConnected) return closeMenus();
    if (!checkedRows().length) return;
    labelAsArmed = true;
    document.body.append(moreMenu);
  });
  const syncNv = () => {
    nvBtn.style.display = viewLabel() ? '' : 'none';
    moveBtn.style.display = rowsStay() ? 'none' : '';
    nvBtn.setAttribute('aria-label', M.remove(viewLabel()));
  };
  syncNv();
  addEventListener('hashchange', syncNv);
  nvBtn.addEventListener('click', () => {
    const rows = checkedRows();
    if (!rows.length) return;
    fx.unlabeled.push(`${viewLabel()}:${rows.map((tr) => tr.dataset.id).join(',')}`);
    for (const tr of rows) fx.labels.get(tr.dataset.id)?.delete(viewLabel());
    renderChips();
    toast(M.removed(viewLabel()));
    removeRows(rows, 200);
  });
  // 「移動」のメニュー。実際の Gmail と同じく 1 つの要素を使い回す。menustay のときは、Enter で決めた後も画面に残り
  // (ボタンの aria-expanded は false、絞り込み欄には打った文字が残る)、Escape では閉じない。もう一度ボタンを押すと、
  // 同じ要素が開き直る (絞り込み欄は空になる)
  const moveMenu = el('div', { class: 'J-M mock-move', role: 'menu' });
  const moveInput = el('input', { class: 'bqf', 'aria-label': M.menu });
  const moveList = el('div');
  moveMenu.append(moveInput, moveList);
  let moveOpen = false;
  let sel = null;
  const setMoveOpen = (on) => {
    moveOpen = on;
    moveBtn.setAttribute('aria-expanded', String(on));
  };
  const closeMove = () => {
    setMoveOpen(false);
    if (!q.get('menustay')) moveMenu.remove();
  };
  const select = (it) => {
    for (const i of moveList.children) i.classList.remove('J-N-JT', 'J-JK-JT');
    it?.classList.add(it.classList.contains('J-JK') ? 'J-JK-JT' : 'J-N-JT');
    sel = it || null;
  };
  let inboxReady = false;
  const render = (filter = moveInput.value) => {
    const names = q.get('menuorder') === 'reverse' ? [...labelNames].reverse() : labelNames;
    const inbox = inboxReady && !q.get('noinbox') ? [M.inbox] : []; // 受信トレイは、ゴミ箱とスヌーズ中とラベルの一覧で出る
    const all = [...M.fixed.slice(0, 4), ...names, ...inbox, ...M.fixed.slice(4)];
    const v = filter.toLowerCase();
    const items = all.filter((n) => n.toLowerCase().includes(v)).map((n) => el('div', { role: 'menuitem', class: 'J-N', title: n, text: n }));
    // 絞り込みの文字があれば、合うラベルがあっても「"…" (新規作成)」を出す。その後に「ラベルの管理」(どちらも J-JK)
    if (moveInput.value) items.push(el('div', { role: 'menuitem', class: 'J-JK', 'data-create': moveInput.value, text: M.create(moveInput.value) }));
    items.push(el('div', { role: 'menuitem', class: 'J-JK', 'data-manage': '1', text: M.manage }));
    moveList.replaceChildren(...items);
    select(items[0]);
  };
  fx.downs = 0; // 「移動」のメニューで ↓ を受けた回数
  moveInput.addEventListener('input', () => setTimeout(render, Number(q.get('filterdelay') || 30)));
  moveInput.addEventListener('keydown', (e) => {
    if (!moveOpen) return; // 閉じた後に残ったメニューは、キーに応えない
    if (e.key === 'Escape') {
      if (!q.get('menustay')) closeMove();
    } else if (e.key === 'ArrowDown') {
      fx.downs++;
      // ↓ は「ラベルの管理」の後、最初に戻る (実際の Gmail と同じ)
      const items = [...moveList.children];
      select(items[(items.indexOf(sel) + 1) % items.length]);
    } else if (e.key === 'Enter' && sel) {
      closeMove();
      if (sel.dataset.manage) return (fx.manage = (fx.manage || 0) + 1);
      if (sel.dataset.create != null) {
        const rows = checkedRows();
        return newLabelDialog(sel.dataset.create, (n) => {
          fx.moved.push(`${n}:${rows.map((tr) => tr.dataset.id).join(',')}`);
          toast(M.moved(n));
          for (const tr of rows) fx.labels.get(tr.dataset.id)?.add(n);
          drawRows();
          if (!location.hash.startsWith('#snoozed')) removeRows(rows, slow);
        });
      }
      const rows = checkedRows();
      fx.moved.push(`${sel.title}:${rows.map((tr) => tr.dataset.id).join(',')}`);
      toast(sel.title === M.inbox ? M.movedInbox : M.moved(sel.title));
      const ids = rows.map((tr) => tr.dataset.id);
      if (sel.title === M.inbox) {
        setBox(ids, true, false);
        if (viewLabel()) return; // ラベルの一覧では、受信トレイが付くだけで行は残る
      } else {
        for (const id of q.get('movepart') ? ids.slice(0, 1) : ids) fx.labels.get(id)?.add(sel.title);
        drawRows();
        if (q.get('uncheckmove')) {
          for (const tr of checkedRows()) tr.querySelector('td.oZ-x3 [role="checkbox"]').click();
          syncBar();
        }
        if (location.hash.startsWith('#snoozed')) return; // スヌーズ中の一覧では、ラベルが付くだけで、スヌーズは続く
      }
      removeRows(rows, slow);
    }
  });
  moveBtn.addEventListener('click', () => {
    if (moveOpen) return closeMove();
    if (!checkedRows().length) return;
    const show = () => {
      setMoveOpen(true);
      moveInput.value = '';
      inboxReady = /^#(snoozed|label)/.test(location.hash); // スヌーズ中とラベルの一覧では、開いたときからある (実際の Gmail)
      render();
      if (location.hash.startsWith('#trash'))
        setTimeout(() => {
          inboxReady = true;
          render('');
        }, Number(q.get('lateinbox') || 100));
      if (!moveMenu.isConnected) document.body.append(moveMenu);
      moveInput.focus();
    };
    const ms = Number(q.get('menudelay') || 0);
    if (ms) setTimeout(show, ms);
    else show();
  });

  main.append(toolbar, pager, table, threadPane);
  // フォルダやページを移ると、[role=main] が一覧ごと別の要素に替わる。スレッドを開いただけでは替わらない
  const listPos = () => {
    const parts = (location.hash || '#inbox').split('/');
    const n = /^#(label|category|search)$/.test(parts[0]) ? 2 : 1;
    const p = parts.slice(n).find((x) => /^p\d+$/.test(x));
    return { folder: parts.slice(0, n).join('/'), page: p || 'p1', thread: parts.slice(n).some((x) => x && !/^p\d+$/.test(x)) };
  };
  let shownPos = listPos();
  let swapTimer = 0;
  const swapMain = () => {
    const at = listPos();
    if (at.folder === shownPos.folder && (at.thread || at.page === shownPos.page)) return;
    shownPos = at;
    const next = el('div', { role: 'main' });
    next.append(...main.childNodes);
    main.replaceWith(next);
    main = next;
    fx.syncEmpty?.();
    const fill = Number(q.get('filldelay') || 0);
    if (fill) {
      const late = [...tbody.children];
      tbody.replaceChildren();
      pager.style.display = 'none';
      setTimeout(() => {
        tbody.append(...late);
        pager.style.display = '';
      }, fill);
    }
  };
  addEventListener('hashchange', () => {
    clearTimeout(swapTimer);
    const ms = Number(q.get('swapdelay') || 0);
    if (ms) swapTimer = setTimeout(swapMain, ms);
    else swapMain();
  });
  // 分割表示でないとき: 一覧の # に戻ると、一覧が出てスレッドの画面が消える。スレッドの # に戻ると、その行を開く
  if (q.get('nosplit'))
    addEventListener('hashchange', () => {
      const parts = location.hash.split('/');
      const n = location.hash.startsWith('#label/') || location.hash.startsWith('#search/') ? 2 : 1;
      const id = parts.slice(n).find((x) => !/^p\d+$/.test(x))?.replace(/m$/, ''); // 最後のメールの ID (行の ID + m) でも開く
      if (!id && q.get('closedelay')) {
        setTimeout(() => {
          showTable(true);
          threadPane.replaceChildren();
          openRow = null;
        }, Number(q.get('closedelay')));
        return;
      }
      if (!id) {
        if (q.get('listdelay')) setTimeout(() => showTable(true), Number(q.get('listdelay')));
        else showTable(true);
        threadPane.replaceChildren();
        openRow = null;
        return;
      }
      const tr = tbody.querySelector(`tr.zA[data-id="${CSS.escape(id)}"]`);
      if (tr && !opening && openRow?.r.id !== id) {
        openThread(rows.find((x) => x.id === id), tr);
        table.style.display = 'none';
      }
    });

  // ---- スヌーズ (行のボタン → メニュー → 「日付と時間を選択」の画面)。実際の Gmail で調べた形 ----
  const S = lang === 'ja'
    ? { menu: 'スヌーズ メニュー', items: [['明日', '月 8:00'], ['今週中', '水 8:00'], ['今週末', '土 8:00'], ['来週', '月 8:00'], ['日付と時間を選択', '']], title: '日付と時間を選択', date: '日付', time: '時間', save: '保存', cancel: 'キャンセル', badDate: '日付が無効です', badTime: '無効な時間です' }
    : { menu: 'Snooze menu', items: [['Tomorrow', 'Mon, 8:00 AM'], ['Later this week', 'Wed, 8:00 AM'], ['This weekend', 'Sat, 8:00 AM'], ['Next week', 'Mon, 8:00 AM'], ['Pick date & time', '']], title: 'Pick date & time', date: 'Date', time: 'Time', save: 'Save', cancel: 'Cancel', badDate: 'Invalid date', badTime: 'Invalid time' };
  fx.snoozed = [];
  fx.snoozeCancelled = 0;
  // 日付の欄の書き方 (ja: 2026/12/22、en: Dec 22, 2026)
  const fmtDate = (d) =>
    lang === 'ja'
      ? `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
      : `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  fx.fmtDate = fmtDate;
  const parseDate = (s) => {
    const m = lang === 'ja' ? s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/) : s.match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/);
    if (!m) return null;
    const d = lang === 'ja' ? new Date(+m[1], m[2] - 1, +m[3]) : new Date(+m[3], MON.indexOf(m[1]), +m[2]);
    return fmtDate(d) === s ? d : null;
  };
  const parseTime = (s) => {
    const m = lang === 'ja' ? s.match(/^(\d{1,2}):(\d{2})$/) : s.match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
    if (!m) return null;
    let h = +m[1];
    if (lang !== 'ja') {
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (m[3] === 'PM' ? 12 : 0);
    }
    return h > 23 || +m[2] > 59 ? null : [h, +m[2]];
  };
  function openSnooze(r, tr) {
    const menu = el('div', { class: 'J-M brx', role: 'menu', 'aria-label': S.menu });
    // スヌーズ中のメールでは、最後に「スヌーズを解除」が出る
    const items = S.items.map(([a, b]) => [!b && q.get('nopick') ? '?' : a, b]);
    if (boxOf(r.id).z) items.push([lang === 'ja' ? 'スヌーズを解除' : 'Unsnooze', '']);
    for (const [a, b] of items) {
      const it = el('div', { class: 'J-N', role: 'menuitem' }, el('div', { class: 'J-N-Jz' }, el('div', { class: 'bry' }, el('div', { class: 'bsK', text: a }), el('div', { class: 'brz', text: b }))));
      it.addEventListener('click', () => {
        menu.remove();
        if (b) fx.acted.push(`preset:${r.id}`);
        else if (/解除|Unsnooze/.test(a)) fx.acted.push(`unsnooze:${r.id}`);
        else if (q.get('snoozelate')) setTimeout(() => pickDate(r, tr), Number(q.get('snoozelate')));
        else pickDate(r, tr);
      });
      menu.append(it);
    }
    document.body.append(menu);
    // Escape では閉じず、外を押すと閉じる (実際の Gmail と同じ)
    const outside = (e) => {
      if (menu.contains(e.target)) return;
      setTimeout(() => menu.remove(), Number(q.get('menuclose') || 0));
      document.removeEventListener('mousedown', outside, true);
    };
    setTimeout(() => document.addEventListener('mousedown', outside, true));
  }
  function pickDate(r, tr) {
    const date = el('input', { type: 'text', 'aria-label': S.date });
    const first = new Date();
    if (q.get('pickdefault') === 'tomorrow') first.setDate(first.getDate() + 1);
    date.value = fmtDate(first);
    // カレンダーの見出し (月の名前だけで数字がない。日付の欄に合わせて変わる)
    const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const cal = el('div', { class: 'cal', text: MONTH[first.getMonth()] });
    const time = el('input', { type: 'text', 'aria-label': S.time });
    time.value = lang === 'ja' ? '8:00' : '8:00 AM';
    const dlg = el('div', { class: 'uW2Fw-bHo', role: 'dialog' }, el('div', { text: S.title }), cal, el('div', {}, date), el('div', {}, time));
    let closing = false;
    // 実際の Gmail と同じく、欄を離れたときに確かめて、欄の下に (同じ文言を 2 つ) 出す
    const check = () => {
      for (const e of dlg.querySelectorAll('.err')) e.remove();
      const d = parseDate(date.value);
      const tm = parseTime(time.value);
      if (d) cal.textContent = MONTH[d.getMonth()];
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const dBad = !d || d < today;
      const tBad = !tm || (!dBad && new Date(d.getFullYear(), d.getMonth(), d.getDate(), tm[0], tm[1]) <= new Date());
      date.setAttribute('aria-invalid', String(dBad));
      time.setAttribute('aria-invalid', String(tBad));
      if (dBad) date.parentElement.append(el('div', { class: 'err', text: S.badDate }), el('div', { class: 'err', text: S.badDate }));
      if (tBad) time.parentElement.append(el('div', { class: 'err', text: S.badTime }), el('div', { class: 'err', text: S.badTime }));
      return !dBad && !tBad;
    };
    for (const i of [date, time]) {
      i.addEventListener('change', check);
      i.addEventListener('blur', check);
    }
    const btn = (text, fn) => {
      const b = el('button', { text });
      b.addEventListener('click', fn);
      return b;
    };
    // dlg.append(null) は "null" の文字を入れるので、「キャンセル」は付けるときだけ足す
    if (!q.get('nocancel')) {
      dlg.append(
        btn(S.cancel, () => {
          closing = true;
          fx.snoozeCancelled++;
          const ms = Number(q.get('snoozeclose') || 0);
          if (ms) setTimeout(() => dlg.remove(), ms);
          else dlg.remove();
        }),
      );
    }
    dlg.append(
      btn(S.save, () => {
        if (closing || !check()) return;
        closing = true;
        fx.snoozed.push({ id: r.id, date: date.value, time: time.value });
        const ms = Number(q.get('savedelay') || 0);
        const done = () => {
          dlg.remove();
          setBox([r.id], false, untilText(parseDate(date.value), time.value));
          if (!rowsStay() && !viewLabel() && !location.hash.startsWith('#snoozed')) tr.remove();
        };
        if (ms) setTimeout(done, ms);
        else done();
      }),
    );
    document.body.append(dlg);
  }

  // 続きのページの URL は、実際の Gmail と同じく、メールを開き直しても変わらない
  function clipped(div, id) {
    const delay = q.get('clipdelay') ? `&delay=${q.get('clipdelay')}` : '';
    if (q.get('clip')) div.append(el('div', { class: 'iX' }, el('span', { text: L.clip }), ' ', el('a', { href: `/print.html?ui=2&view=lg&permmsgid=${id}${delay}`, target: '_blank', text: L.clipLink })));
    return div;
  }

  // 受信メールの添付。download_url の名前は % で書かれている。2 つ目は名前の欄がなく (attsafe=1: テキストの添付のように、開くリンクも disp=safe)、3 つ目は download_url がない
  // 保存は、iframe の src に添付の URL が入って始まり (fx.saves)、0.6 秒そのままなら終わる (fx.downloads)
  const saver = el('iframe', { style: 'display:none' });
  document.body.append(saver);
  new MutationObserver((list) => {
    for (const m of list)
      for (const f of m.type === 'attributes' ? [m.target] : m.addedNodes) {
        const u = f.tagName === 'IFRAME' && f.src && new URL(f.src);
        if (!u || u.searchParams.get('view') !== 'att' || u.searchParams.get('disp') !== 'safe') continue;
        const { src } = f;
        const n = u.searchParams.get('attid');
        (fx.saves ??= []).push(n);
        setTimeout(() => f.isConnected && f.src === src && (fx.downloads ??= []).push(n), 600);
      }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  function receivedFiles() {
    const at = (n, disp) => `${q.get('attbad') ? 'https://evil.example.com' : location.origin}/mail/u/0/?ui=2${q.get('attik') ? '&ik=0123456789' : ''}&attid=${n}&view=att&disp=${disp}`;
    const file = (name, size, url, n) => {
      const label = name || 'memo';
      const save = url && !q.get('nodl') && el('button', { 'aria-label': lang === 'ja' ? `添付ファイル ${label} をダウンロード` : `Download attachment ${label}` });
      // 実際の Gmail は、mouseover も座標もない press() では保存しない (mouseover に続けて、座標と detail: 1 を付けた click で保存した)。
      // 保存には 1 つの隠れた iframe を使い回す (続けて押すと、前の保存は消える)
      let over = false;
      save?.addEventListener?.('mouseover', () => (over = true));
      save?.addEventListener?.('click', (e) => {
        const r = save.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (over && inside && r.width && e.detail === 1) saver.src = at(n, 'safe');
      });
      const drive = el('button', { 'aria-label': lang === 'ja' ? `ドライブにファイル（${label}）を追加` : `Add ${label} to Drive` });
      drive.addEventListener('click', () => (fx.downloads ??= []).push('drive'));
      return el('span', { class: 'aZo', ...(url && { download_url: url }) }, name && el('span', { class: 'aV3', text: name }), el('div', { class: 'aYp' }, el('span', { text: size })), url && (n === 1 || q.get('attsafe')) ? el('a', { class: 'aQy', href: at(n, n === 1 ? 'inline' : 'safe') }) : null, drive, save || null);
    };
    if (q.get('att') === 'one') return el('div', { class: 'aQH' }, file('report.pdf', '120 KB', `application/pdf:report.pdf:${at(1, q.get('attinline') ? 'inline' : 'safe')}`, 1)); // attinline=1: 保存の URL が表示用
    return el(
      'div',
      { class: 'aQH' },
      file('report.pdf', '120 KB', `application/pdf:report.pdf:${at(1, 'safe')}`, 1),
      file('', '2 KB', `text/plain:memo%2010%3A30.txt:${at(2, 'safe')}`, 2),
      file('<b>odd</b>.bin', '', '', 3),
    );
  }

  function evilMail() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    img.setAttribute('href', 'javascript:alert(1)');
    svg.append(img);
    return el(
      'div',
      { class: 'a3s' },
      el('table', {}, el('tr', {}, el('td', {}, el('b', { text: 'EVIL-MAIL' })))),
      el('img', { id: 'evil-srcset', src: 'https://example.com/a.png', srcset: 'javascript:alert(1) 1x, https://example.com/b.png 2x' }),
      // 説明 (2x など) のない候補が続く srcset。2 つ目が危ない
      el('img', { id: 'evil-srcset2', src: 'https://example.com/f.png', srcset: 'https://example.com/f.png, javascript:alert(2)' }),
      el('picture', {}, el('img', { id: 'evil-pic', src: 'https://example.com/c.png' })),
      // URL の中にカンマがある画像 (画像の CDN でよくある形)。消してはいけない
      el('img', { id: 'good-srcset', src: 'https://example.com/d.png', srcset: 'https://example.com/cdn-cgi/image/width=600,quality=80/d.jpg 2x, https://example.com/e.jpg 3x' }),
      svg,
      el('a', { href: 'javascript:alert(1)', text: 'bad link' }),
    );
  }

  function setUnread(r, tr, on) {
    r.unread = on;
    tr.classList.toggle('zE', on);
    tr.querySelector('li.brr').setAttribute('data-tooltip', on ? L.read : L.unread);
  }
  // 宛先。実際の Gmail は、上には To と Cc を区別せずに並べ (.g2)、「詳細を表示」(.ajy) を押すとその場で表 (tr.ajv) を出す。
  // もう一度押すと隠れるが、表は残る。
  // 表が出ているときは mousedown だけで隠れ、続く click でまた出る (だから click だけを送る)。見出しは日本語の画面で「To:」「Cc:」、英語の画面で「to:」「cc:」(2026-12-28 に確かめた)
  function recipients(m) {
    const kind = q.get('rcpt');
    const bob = ['Bob', 'Bob@example.com'];
    const carol = ['Carol', 'carol@example.com'];
    const to = kind === 'ccall' ? [] : kind ? [...m.to, bob] : m.to;
    const cc = { cc: [carol], bcc: [carol], both: [carol, bob], ccall: [bob, carol] }[kind] || [];
    const bcc = kind === 'bcc' ? [['Dave', 'dave@example.com']] : [];
    const top = [...to, ...cc, ...bcc].map(([n, a]) => el('span', { class: 'g2', email: a, name: n, text: n }));
    const mode = q.get('details');
    if (mode === 'none' || !(m.body || m.html)) return top;
    const button = el('div', { class: 'ajy', role: 'button' });
    let table = null;
    const row = (label, list) => {
      const list2 = mode === 'mismatch' && /^cc/i.test(label) ? [] : mode === 'extra' && /^cc/i.test(label) ? [...list, ['Eve', 'eve@example.com']] : list;
      const tr = el('tr', { class: 'ajv' }, el('th', { text: mode === 'nolabel' ? '?' : lang === 'en' ? label.toLowerCase() : label }), el('td', {}, el('ol', {}, ...list2.map(([n, a]) => el('li', {}, el('span', { email: a.toLowerCase(), text: `${n} <${a}>` }))))));
      if (mode === 'throw') tr.querySelectorAll = () => { throw new Error('details'); };
      return tr;
    };
    const toggle = () => {
      if (table) {
        if (mode !== 'stuck') table.style.display = table.style.display ? '' : 'none';
        return;
      }
      table = el('table', {}, row('From:', [m.from]), ...(to.length ? [row('To:', to)] : []), ...(cc.length ? [row('Cc:', cc)] : []), ...(bcc.length ? [row('Bcc:', bcc)] : []));
      button.after(table);
    };
    button.addEventListener('mousedown', () => {
      if (table && !table.style.display) toggle();
    });
    button.addEventListener('click', () => {
      fx.firstDetail ??= { body: !!document.querySelector('.exm-message-buf .exm-text, .exm-message-buf .exm-html'), at: performance.now() };
      fx.detailClicks = (fx.detailClicks || 0) + 1;
      if (mode === 'focus') {
        button.tabIndex = -1;
        button.focus();
      }
      if (mode === 'late' && !table) setTimeout(toggle, 150);
      else if (mode !== 'dead') toggle();
    });
    return [...top, button];
  }
  function openThread(r, tr) {
    fx.opened = (fx.opened || 0) + 1;
    setUnread(r, tr, false);
    const th = D.threads[r.thread] || {
      subject: r.subject,
      messages: [{ from: [r.from, 'someone@example.com'], to: [[D.me.name, D.me.email]], at: r.at, body: r.snippet }],
    };
    const items = th.messages.map((m, i) =>
      el(
        'div',
        { role: 'listitem', class: 'adn', 'data-legacy-message-id': i === th.messages.length - 1 ? `${r.id}m` : `${r.id}m${i}`, 'data-message-id': `#msg-${q.get('msga') ? 'a:r' : 'f:'}${Number(r.id.replace(/\D/g, '')) * 10 + i}` },
        el('span', { class: 'gD', email: m.from[1], name: m.from[0], text: m.from[0] }),
        ...recipients(m),
        el('span', { class: 'g3', title: threadTitle(m.at), text: '' }),
        r.thread === 'evil' ? evilMail() : m.html ? newsletter(m.html) : m.body ? clipped(el('div', { class: 'a3s', text: m.body }), `${r.id}m${i}`) : el('span', { class: 'iA g6', text: m.snippet }),
        q.get('att') && i === th.messages.length - 1 ? receivedFiles() : null,
        q.get('att') === 'all' && !i ? el('div', { class: 'aQH' }, el('span', { class: 'aZo', download_url: 'text/plain:100%.txt:https://mail.example.com/d' })) : null,
      ),
    );
    const last = th.messages[th.messages.length - 1];
    const buttons = el(
      'div',
      {},
      ...[L.reply, L.replyAll, L.forward].map((x) => {
        const b = el('span', { class: 'ams bkH', role: 'link', text: x });
        b.addEventListener('click', () => {
          fx.lastReply = x;
          openCompose({ forward: x === L.forward, to: last.from, subject: `Re: ${th.subject}`, quote: last.body || last.snippet || '', attr: `${title(last.at)} ${last.from[0]}` });
        });
        return b;
      }),
    );
    // 件名と、その横のラベル (div.ha の .hN と .hO)。受信トレイも出る。ほかに、隠れた古いスレッドの画面 (.ha) も置く
    const chips = el('span', { class: 'mock-chips' });
    openRow = { r, chips };
    renderChips();
    const stale = el('div', { class: 'ha', style: 'display:none' }, el('h2', { class: 'hP', text: 'stale' }), el('div', { class: 'hN', role: 'button', text: 'stale-label' }));
    if (q.get('trimmed')) {
      const li = items.at(-1);
      li.querySelector('.a3s, .g6')?.remove();
      // 実際の Gmail は、中身を .h5 で包み、画面全体に効く CSS で隠す (複製した本文にも効く)
      const inner = el('div', { class: 'h5' }, el('div', { text: 'trimmed one' }), el('div', { text: 'trimmed two' }));
      const body = el('div', { class: 'a3s' }, el('div', {}, el('div', { class: 'HOEnZb' }, el('div', { class: 'adm' }), inner)));
      if (q.get('trimmed') === 'rich') inner.append(el('table', { bgcolor: '#eeeeee' }, el('tr', {}, el('td', {}, el('img', { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', width: '40', height: '40' })))));
      const dots = el('div', { class: 'ajR', role: 'button', 'aria-label': 'Show trimmed content', text: '…' });
      const ii = el('div', { class: 'ii gt adP' }, body);
      dots.addEventListener('click', () => ii.classList.toggle('adP'));
      // 実際の Gmail と同じく、要素の style ではなく CSS で隠す
      li.append(el('div', {}, el('style', { text: '.ii.adP > .a3s, .h5 { display: none }' }), el('div', { class: 'ajV' }, dots), ii));
    }
    let foldBtn = null;
    if (q.get('foldbtn') === '1' && items.length > 1) {
      const bodies = items.slice(0, -1).map((li, i) => {
        const have = li.querySelector('.a3s');
        if (have) return have;
        const b = el('div', { class: 'a3s', style: 'display:none', text: `body ${i}` });
        li.append(b);
        return b;
      });
      foldBtn = el('div', { role: 'button', class: 'T-I mock-fold' });
      const folded = () => bodies.some((b) => b.style.display === 'none');
      const label = () => {
        const s = folded() ? (lang === 'ja' ? 'すべて展開' : 'Expand all') : lang === 'ja' ? 'すべて折りたたむ' : 'Collapse all';
        foldBtn.setAttribute('aria-label', s);
        foldBtn.replaceChildren(s);
      };
      foldBtn.addEventListener('click', () => {
        const on = folded();
        (fx.folds ||= []).push(on ? 'expand' : 'collapse');
        for (const b of bodies) b.style.display = on ? '' : 'none';
        label();
      });
      label();
    }
    threadPane.replaceChildren(buttons, ...(foldBtn ? [foldBtn] : []), el('div', { class: 'ha' }, el('h2', { class: 'hP', 'data-legacy-thread-id': r.tid || r.id, text: th.subject }), chips), el('div', { class: 'hx' }, ...items), stale);
  }
  let openRow = null;
  function renderChips() {
    drawRows();
    if (!openRow) return;
    const names = [lang === 'ja' ? '受信トレイ' : 'Inbox', ...(fx.labels.get(openRow.r.id) || [])];
    openRow.chips.replaceChildren(...names.flatMap((n) => [el('div', { class: 'hN', role: 'button', text: n }), el('div', { class: 'hO', role: 'button' })]));
  }

  function newsletter(n) {
    const td = (style, ...kids) => el('td', { style }, ...kids);
    const stats = el('tr', {}, ...n.stats.map(([k, v]) => td('padding:12px;text-align:center;background:#f3f6fb', el('div', { style: 'font-size:26px;font-weight:bold;color:#1a73e8', text: v }), el('div', { style: 'font-size:12px;color:#5f6368', text: k }))));
    const list = el('ul', {}, ...n.items.map((x) => el('li', { text: x })));
    return el(
      'div',
      { class: 'a3s' },
      el(
        'table',
        { width: '560', style: 'background:#ffffff;color:#202124' },
        el('tr', {}, td('background:#1a73e8;color:#ffffff;padding:20px', el('div', { text: n.title }), el('div', { text: n.sub }))),
        el('tr', {}, td('padding:20px', el('p', { text: n.intro }), el('table', { width: '100%' }, stats), list, el('p', {}, el('a', { href: 'https://example.org/report', text: n.cta })))),
        el('tr', {}, td('padding:12px', n.foot)),
      ),
    );
  }

  // ---- 作成ウィンドウ ----
  //  宛先の欄は Gmail と同じく、Enter で宛先 (チップ) になる。同じアドレスは 1 つにまとめる。
  //  返信では宛先の欄が閉じていて、閉じている間はチップの × が効かない。
  //  .aoD.hl を押すと To が、span.aB.gQ.pE / pB を押すと Cc / Bcc が開く。
  composeBtn.addEventListener('click', () => openCompose());
  function recipientBox(name, initial, open) {
    const input = el('input', name === 'to' ? { 'aria-controls': 'mock-lb', 'aria-expanded': 'false' } : {});
    const box = el('div', { name }, input);
    box.dataset.open = open ? '1' : '';
    if (!open) input.style.display = 'none';
    const addChip = (addr, label = addr) => {
      if ([...box.querySelectorAll('[data-hovercard-id]')].some((c) => c.getAttribute('data-hovercard-id').toLowerCase() === addr.toLowerCase())) return;
      const x = el('span', { class: 'afX', text: '×' });
      const chip = el('span', { class: 'afV', 'data-hovercard-id': addr, text: label }, x);
      x.addEventListener('click', () => box.dataset.open && chip.remove());
      box.insertBefore(chip, input);
    };
    for (const [n, a] of initial) addChip(a, n);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const v = input.value.trim();
      const a = v.match(/<([^>]+)>/)?.[1] || v;
      if (a) addChip(a);
      input.value = '';
    });
    return box;
  }
  // 「下書き」の行を押したとき
  function openSaved(r, tr) {
    if (q.get('drafts') === 'thread') {
      openThread(r, tr);
      return openCompose({ to: [r.from, 'saved@example.com'], subject: `Re: ${r.subject}`, quote: 'old', attr: 'someone' });
    }
    openCompose();
    const box = [...document.querySelectorAll('.compose')].at(-1);
    const to = box.querySelector('[name="to"] input');
    to.value = 'saved@example.com';
    to.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    box.querySelector('input[name="subjectbox"]').value = r.subject;
    box.querySelector('.Am').replaceChildren(el('div', { text: 'saved body' }));
  }
  function openCompose(reply, popped = false) {
    const popdelay = !popped && reply ? Number(q.get('popdelay')) : 0;
    const lb = el('ul', { id: 'mock-lb', role: 'listbox' });
    const open = !reply;
    const toBox = recipientBox('to', reply ? [reply.to] : [], open);
    const ccBox = recipientBox('cc', reply && q.get('cc') ? [['Cc Person', 'cc@example.com']] : [], open);
    const bccBox = recipientBox('bcc', [], open);
    const to = toBox.querySelector('input');
    const suggest = () => {
      const v = to.value.trim().toLowerCase();
      const hits = v ? D.contacts.filter(([n, a]) => n.toLowerCase().startsWith(v) || n.split(/\s+/).some((w) => w.toLowerCase().startsWith(v)) || a.startsWith(v)) : [];
      lb.replaceChildren(...hits.map(([n, a]) => el('li', { role: 'option' }, el('div', { class: 'aL8', text: n }), el('div', { class: 'agM', text: a }))));
      to.setAttribute('aria-expanded', hits.length ? 'true' : 'false');
    };
    to.addEventListener('input', () => setTimeout(suggest, 150));
    const opener = reply ? el('div', { class: 'aoD hl', text: 'recipients' }) : null;
    const openBox = (b) => {
      b.dataset.open = '1';
      b.querySelector('input').style.display = '';
    };
    opener?.addEventListener('click', () => {
      openBox(toBox);
      opener.remove();
    });
    const ccOpener = el('span', { class: 'aB gQ pE', text: 'Cc' });
    const bccOpener = el('span', { class: 'aB gQ pB', text: 'Bcc' });
    ccOpener.addEventListener('click', () => openBox(ccBox));
    bccOpener.addEventListener('click', () => openBox(bccBox));
    const send = el('div', { class: 'T-I aoO', role: 'button', text: 'send' });
    const discard = el('div', { class: 'oh', role: 'button', text: 'discard' });
    const close = el('button', { class: 'Ha', text: 'close' });
    const dialog = el('div', { role: reply && (q.get('inline') || popdelay) ? 'region' : 'dialog', class: 'compose' }, opener, ccOpener, bccOpener, toBox, ccBox, bccBox, el('input', { name: 'subjectbox', value: reply ? reply.subject : '' }), editorEl(reply), discard, send, close, lb);
    send.addEventListener('click', () => {
      fx.sent++;
      if (q.get('deaf')) return;
      setTimeout(() => dialog.remove(), 100);
    });
    discard.addEventListener('click', () => {
      fx.discarded++;
      dialog.remove();
    });
    close.addEventListener('click', () => {
      fx.closed++;
      fx.closedText = dialog.querySelector('.Am').innerText; // 「下書き」に残る本文
      dialog.remove();
    });
    // 添付の「×」。押すと Gmail と同じく要素が消えて、本文にフォーカスが移る。stuckx: 押しても外れない、
    // racex: 1 度目は、外れる代わりにアップロードが終わって要素が作り直される
    let raced = false;
    let chip;
    const cross = (tag = 'div', cls = 'vq') => {
      const x = el(tag, { class: cls, role: 'button' });
      x.addEventListener('click', () => {
        if (q.get('stuckx')) return;
        const c = x.closest('.dL');
        if (q.get('racex') && !raced) {
          raced = true;
          return void setTimeout(() => c.replaceWith(chip({ name: c.querySelector('.vI').textContent, size: 1 })), 50);
        }
        (fx.detached ??= []).push(c.querySelector('.vI').textContent);
        setTimeout(() => {
          c.remove();
          dialog.querySelector('.Am')?.focus();
        }, 50);
      });
      return x;
    };
    // ファイルを選ぶ欄。Gmail と同じく、アップロードの途中と後で要素を作り直す。uploaddelay: かかる時間、nofile: 欄がない、deaffile: 効かない
    if (!q.get('nofile')) {
      const input = el('input', { type: 'file', name: 'Filedata', multiple: '', style: 'display:none' });
      chip = (f, ...rest) => el('div', { class: 'dL' }, el('div', { class: 'vI', text: f.name }), el('div', { class: 'vJ', text: `(${Math.max(1, Math.round(f.size / 1024))}K)` }), cross(), ...rest);
      input.addEventListener('change', () => {
        const got = [...input.files];
        input.value = '';
        if (q.get('deaffile')) return;
        for (const f of got) {
          (fx.uploaded ??= []).push(f);
          setTimeout(() => {
            if (f.name.endsWith('.exe')) return dialog.append(chip(f, el('div', { class: 'azq', text: 'blocked' })));
            const up = chip(f, el('div', { role: 'progressbar' }));
            dialog.append(up);
            dialog.querySelector('.Am').focus(); // Gmail がフォーカスを移しても、下書きに戻ること
            setTimeout(() => {
              if (!up.isConnected) return;
              // failupload: 失敗して消える、uploadgap: 前の要素が消えてから、新しい要素が出るまでの時間
              if (q.get('failupload') && !fx.failed) return void ((fx.failed = true), up.remove());
              const next = chip(f, el('input', { name: 'attach', type: 'hidden' }));
              if (!q.get('uploadgap')) return up.replaceWith(next);
              up.remove();
              setTimeout(() => dialog.append(next), Number(q.get('uploadgap')));
            }, Number(q.get('uploaddelay') || 100));
          }, 50);
        }
      });
      dialog.append(input);
    }
    const files = reply?.forward && q.get('att');
    const px = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/%3E';
    const img = (cls, size = 20) => el('img', { class: cls, src: px, width: size, height: size });
    if (reply && q.get('quoteimg')) {
      dialog.querySelector('.gmail_quote').append(img('photo'));
      dialog.querySelector('.Am').append(img('after'));
    }
    if (files) {
      const quote = dialog.querySelector('.gmail_quote');
      quote.style.display = '';
      if (q.get('att') === '1') quote.append(img('photo'));
      quote.append(img('beacon', 1));
      quote.before(el('div', { class: 'gmail_signature' }, img('logo')));
      const file = (name, size) => el('div', { class: 'dL' }, el('div', { class: 'vI', text: name }), el('div', { class: 'vJ', text: lang === 'ja' ? `（${size}） ` : `(${size})` }), cross());
      dialog.append(file('report.pdf', '120K'), file('memo.txt', '2K'));
    }
    if (reply && !files) {
      const tog = el('div', { class: 'ajR', role: 'button', 'aria-label': 'show trimmed' });
      tog.addEventListener('click', () => {
        dialog.querySelector('.gmail_quote').style.display = '';
        tog.remove();
      });
      dialog.append(tog);
    }
    if (popdelay) {
      const pop = el('div', { class: 'SB', role: 'button', text: 'pop out' });
      pop.addEventListener('click', () => {
        setTimeout(() => dialog.remove(), popdelay * 0.6);
        if (!q.get('nopop')) setTimeout(() => openCompose(reply, true), popdelay);
      });
      dialog.append(pop);
    }
    document.body.append(dialog);
  }
  function editorEl(reply) {
    const ed = reply
      ? el('div', { class: 'Am', role: 'textbox', contenteditable: 'true' }, el('div', { text: '\u00a0' }), el('div', { class: 'gmail_quote', style: 'display:none' }, el('div', { class: 'gmail_attr', text: `${reply.attr}:` }), el('blockquote', { class: 'gmail_quote' }, ...reply.quote.split('\n').map((l) => el('div', { text: l || '\u00a0' })))))
      : el('div', { class: 'Am', role: 'textbox', contenteditable: 'true', text: `\n\n-- \n${D.me.name}` });
    if (!reply) window.FX.composeHtml?.(ed); // テストが、本文の HTML を決める
    // Gmail と同じく、貼り付けは選んだ範囲を置き換える (合成した paste でも入るように、自分で入れる)
    ed.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData.getData('text/plain');
      const r = getSelection().getRangeAt(0);
      r.deleteContents();
      const frag = document.createDocumentFragment();
      for (const l of text.split('\n')) frag.append(el('div', { text: l || '\u00a0' }));
      r.insertNode(frag);
    });
    return ed;
  }

  if (q.get('oldbar')) {
    fx.decoy = [];
    const bar = el('div', { class: 'G-atb' }, ...['lR', 'nX', 'aFj', 'aFk', 'ns', 'nf', 'nv'].map((c) => el('div', { role: 'button', class: `T-I ${c}`, 'aria-label': '?', text: '?' })));
    bar.addEventListener('click', (e) => fx.decoy.push(e.target.className));
    if (q.get('oldbar') === 'main') main.prepend(bar);
    else document.body.append(bar);
  }
  document.body.append(composeBtn, nav, main);
  // 実際の Gmail のページにある、原文の URL に要る値 (ik)。noik=1: ない
  // ikref=1: 値を入れる script より前に、名前だけを使う script がある
  if (q.get('ikref')) document.head.append(el('script', { text: 'window.__hasIk = () => typeof GM_ID_KEY;' }));
  if (!q.get('noik')) document.head.append(el('script', { text: "var GM_ID_KEY = '0123456789';" }));

  // ---- 偽の chrome オブジェクトで elecxmail を読み込む ----
  const get = (p) => fetch(`/ext/${p}`, { cache: 'no-store' }).then((r) => r.text());
  // 読み込むスクリプトは manifest.json の content_scripts と同じ順に
  const manifest = JSON.parse(await get('manifest.json'));
  const scripts = await Promise.all(manifest.content_scripts[0].js.map(get));
  const [ja, en] = await Promise.all([get('_locales/ja/messages.json'), get('_locales/en/messages.json')]);
  fx.locales = { ja: JSON.parse(ja), en: JSON.parse(en) };
  const msgs = fx.locales[lang];
  const getMessage = (k, subs) => {
    const e = msgs[k];
    if (!e) return '';
    let s = e.message;
    for (const [n, p] of Object.entries(e.placeholders || {})) {
      const i = Number(p.content.slice(1)) - 1;
      s = s.split(`$${n.toUpperCase()}$`).join((subs || [])[i] ?? '');
    }
    return s;
  };
  fx.t = (k, ...subs) => getMessage(k, subs);
  const stored = {};
  for (const k of ['fontSize', 'theme']) if (q.get(k)) stored[k] = k === 'fontSize' ? Number(q.get(k)) : q.get(k);
  if (q.get('htmlDark')) stored.htmlDark = true;
  if (q.get('dw') !== 'default') stored.draftWindow = !!q.get('dw');
  if (q.get('nobuf')) stored.draftBuffer = false;
  fx.changeListeners = [];
  fx.messages = [];
  // 本物の documentPictureInPicture は読み取り専用なので、defineProperty で差し替える (pip=1 でないときは「ない」ことにする)
  if (q.get('pip')) {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: {
      requestWindow: async () => {
        const f = el('iframe', { class: 'fake-pip', style: 'position:fixed;right:0;top:0;width:480px;height:680px;z-index:2147483647' });
        document.body.append(f);
        const w = f.contentWindow;
        w.close = () => f.remove();
        return w;
      },
    } });
  } else Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
  // 専用ウィンドウの代わりの iframe。Port は、少し遅れて届く偽物でつなぐ。
  //  fx.win: いちばん新しいウィンドウ、fx.wins: 開いたもの全部、fx.fronted: 手前に出した順 ('tab' か 'win')、
  //  fx.wire(送り手 ('tab' か 'win'), メッセージ): 真を返すと、そのメッセージは届かない
  fx.wins = [];
  fx.fronted = [];
  fx.wire = null;
  // 専用ウィンドウの場所と大きさ。fx.sizes: 大きさや場所を変えた呼び出し、fx.sizeGate: 変えられないときに例外を投げる
  fx.bounds = { id: 9, state: 'normal', left: 1, top: 2, width: 760, height: 720 };
  fx.sizes = [];
  fx.sizeGate = null;
  // ウィンドウのページ (draftpage.html) は、スクリプトと CSS を中に入れた形で先に作っておき、開くときは通信を待たない。
  // そのつど読み込むと、並べて動かしたときに 3 秒を超え、画面内の下書きに切り替わることがある
  const winPage = q.get('dw') && (await (async () => {
    const page = await fetch('/draftpage.html').then((r) => r.text());
    const tags = [...page.matchAll(/<(?:script src|link rel="stylesheet" href)="\/ext\/([^"]+)">(?:<\/script>)?/g)];
    const texts = await Promise.all(tags.map(([, p]) => get(p)));
    return tags.reduce((s, [tag, p], i) => s.replace(tag, () => (p.endsWith('.css') ? `<style>${texts[i]}</style>` : `<script>${texts[i]}\n//# sourceURL=${p}\n</script>`)), page);
  })());
  fx.openWindow = (key) => {
    const f = el('iframe', { class: 'fake-win', style: 'position:fixed;right:0;bottom:0;width:760px;height:500px;z-index:2147483647' });
    f.closed = false;
    f.ports = [];
    fx.wins.push(f);
    document.body.append(f);
    fx.win = f.contentWindow;
    // 本物と同じく、少し遅れて開く
    setTimeout(() => {
      if (f.closed) return;
      const doc = f.contentDocument;
      doc.open();
      f.contentWindow.history.replaceState(null, '', `/draftpage.html?tab=1&key=${encodeURIComponent(key)}`);
      doc.write(winPage);
      doc.close();
    }, 50);
    return f;
  };
  // ウィンドウが閉じた (× を押した、window.close() した)
  fx.closeWindow = (f = fx.wins.at(-1)) => {
    f.closed = true;
    for (const p of f.ports) p.disconnect();
    f.remove();
  };
  fx.connect = (f) => {
    const sides = ['win', 'tab'].map((who) => ({ who, dead: false, message: [], gone: [] }));
    const port = (me, other) => ({
      name: 'exm-draft',
      onMessage: { addListener: (fn) => me.message.push(fn), removeListener: (fn) => me.message.splice(me.message.indexOf(fn), 1) },
      onDisconnect: { addListener: (fn) => me.gone.push(fn) },
      postMessage(m) {
        if (me.dead) throw new Error('disconnected port');
        const copy = JSON.parse(JSON.stringify(m));
        if (!fx.wire?.(me.who, copy)) setTimeout(() => !other.dead && [...other.message].forEach((fn) => fn(copy)));
      },
      disconnect() {
        me.dead = true;
        setTimeout(() => {
          if (other.dead) return;
          other.dead = true;
          other.gone.forEach((fn) => fn());
        });
      },
    });
    const win = port(sides[0], sides[1]);
    f.ports.push(win);
    fx.tabPort = port(sides[1], sides[0]);
    setTimeout(() => fx.onConnect(fx.tabPort));
    return win;
  };
  // draftpage.html に渡す chrome
  fx.windowChrome = (w) => {
    const f = fx.wins.find((x) => x.contentWindow === w);
    w.close = () => fx.closeWindow(f);
    return {
      runtime: { id: 'fixture', getManifest: () => ({ version: '9.8.7' }), sendMessage: (m) => Promise.resolve(void fx.messages.push(m)) },
      i18n: { getMessage },
      storage: { sync: fake.storage.sync, local: { set: async (v) => (fx.place = v) }, onChanged: { addListener() {} } },
      tabs: {
        connect: () => fx.connect(f),
        update: async () => {
          await fx.frontGate?.(); // タブを手前に出すのが遅い、できないとき
          fx.fronted.push('tab');
          return { windowId: 1 };
        },
      },
      windows: {
        getCurrent: async () => ({ id: 9 }),
        get: async () => ({ ...fx.bounds }),
        update: async (id, info) => {
          if (id !== 9) return;
          if (info.focused) return void fx.fronted.push('win');
          fx.sizes.push(info);
          fx.sizeGate?.(info);
          Object.assign(fx.bounds, info);
          fx.onBounds?.({ ...fx.bounds });
        },
        onBoundsChanged: { addListener: (fn) => (fx.onBounds = fn) },
      },
    };
  };
  const fake = {
    runtime: {
      id: 'fixture',
      getManifest: () => ({ version: '9.8.7' }),
      sendMessage: (m) => {
        fx.messages.push(m);
        if (m.type === 'exm-draft-open') {
          if (q.get('nowin')) return Promise.resolve({ ok: false });
          fx.openWindow(m.key);
          return Promise.resolve({ ok: true });
        }
        return Promise.resolve();
      },
      onMessage: { addListener: (fn) => (fx.listener = fn) },
      onConnect: { addListener: (fn) => (fx.onConnect = fn) },
    },
    extension: { inIncognitoContext: !!q.get('incognito') },
    i18n: { getMessage },
    storage: {
      sync: {
        get: (d, cb) => cb({ ...d, ...stored }),
        set: (v) => {
          fx.setCalls.push(v);
          return q.get('rejectSet') ? Promise.reject(new Error('MAX_WRITE_OPERATIONS_PER_MINUTE')) : Promise.resolve();
        },
      },
      onChanged: { addListener: (fn) => fx.changeListeners.push(fn) },
    },
  };
  fx.unhandled = [];
  addEventListener('unhandledrejection', (e) => fx.unhandled.push(String(e.reason)));
  fx.chrome = fake;
  new Function('chrome', scripts.join('\n'))(fake);
  // テストで使うキーの一覧 (help-keys.js の EXM_HELP)
  const keyData = new Function(`${await get('help-keys.js')}\nreturn { EXM_HELP, EXM_KEYMAP, exmHelpRows };`)();
  // 下書きの編集の部品 (edit-keys.js) の純粋な関数を、テストから直接呼べるようにする
  fx.exmEdit = new Function(`${await get('edit-keys.js')}\nreturn exmEdit;`)();
  window.EXM_KEYMAP = keyData.EXM_KEYMAP;
  window.EXM_HELP_CMDS = keyData.EXM_HELP;
  window.EXM_HELP_ROWS = keyData.exmHelpRows(false).map(([k, ks]) => (ks ? [k, ks] : [k]));
  await new Promise((r) => setTimeout(r, 500));
  window.__ready = true;
})();
