// Dummy data for store screenshots. All names and addresses are made up (example.com / .org / .net).
window.MOCK_DATA = {
  en: {
    me: { name: 'Taro Example', email: 'taro@example.com' },
    folders: [
      ['#inbox', 4], ['#starred', 0], ['#snoozed', 0], ['#sent', 0], ['#drafts', 1], ['#all', 0], ['#spam', 0], ['#trash', 0],
      ['#label/Work', 2], ['#label/Work%2FReports', 0], ['#label/Family', 0], ['#label/Travel', 1], ['#label/Newsletters', 3],
    ],
    rows: [
      { id: 't01', from: 'Alice Example', subject: 'Lunch next week?', snippet: 'Hi Taro, are you free on Tuesday?', at: [12, 20, 18, 44], unread: true, thread: 'lunch' },
      { id: 't02', from: 'Build Bot', subject: '[demo-app] Build #128 passed', snippet: 'All 214 tests passed in 3m 12s.', at: [12, 20, 17, 2], unread: true },
      { id: 't03', from: 'Bob Sample', subject: 'Re: Design review notes', snippet: 'Thanks, I updated the mockups.', at: [12, 20, 15, 31], starred: true, attach: true, count: 3 },
      { id: 't04', from: 'Carol Lee', subject: 'Photos from the trip', snippet: 'Here are the best shots from Kyoto.', at: [12, 20, 11, 8], attach: true },
      { id: 't05', from: 'Team Updates', subject: 'Weekly report: Dec 14-20', snippet: 'Highlights of the week.', at: [12, 19, 21, 15], unread: true, thread: 'weekly' },
      { id: 't06', from: 'Dave Kim', subject: 'Re: Quarterly planning', snippet: 'Agreed on the timeline.', at: [12, 19, 16, 40], count: 5 },
      { id: 't07', from: 'This Week in Emacs', subject: 'Issue #42: keyboard macros', snippet: 'Record once, replay forever.', at: [12, 19, 9, 0], unread: true },
      { id: 't08', tid: 't02', from: 'Erin Wood', subject: 'Invoice #2041', snippet: 'Please find the invoice attached.', at: [12, 18, 14, 22], attach: true },
      { id: 't09', from: 'Frank Moore', subject: 'Conference tickets', snippet: 'Your tickets for January are ready.', at: [12, 18, 10, 5], starred: true },
      { id: 't10', from: 'Grace Hall', subject: 'Re: Book club', snippet: 'See you on Friday!', at: [12, 17, 20, 30], count: 2 },
      { id: 't11', from: 'Hiro Tanaka', subject: 'Welcome aboard!', snippet: 'Glad to have you on the team.', at: [12, 17, 9, 12] },
      { id: 't12', from: 'Ivy Chen', subject: 'The recipe you asked for', snippet: 'Miso soup, the easy way.', at: [12, 16, 19, 48] },
      { id: 't13', from: 'Jack Brown', subject: 'Re: Weekend hiking', snippet: 'Weather looks great.', at: [12, 16, 8, 3], count: 4 },
      { id: 't14', from: 'Kate Davis', subject: 'Library books due', snippet: 'Two items are due next week.', at: [12, 15, 12, 0] },
    ],
    threads: {
      weekly: {
        subject: 'Weekly report: Dec 14-20',
        messages: [
          {
            from: ['Team Updates', 'updates@example.org'],
            to: [['Taro Example', 'taro@example.com']],
            at: [12, 19, 21, 15],
            html: {
              title: 'Weekly report',
              sub: 'Dec 14 - Dec 20, 2026',
              intro: 'Here is what the team shipped this week.',
              stats: [['Releases', '3'], ['Issues closed', '42'], ['New members', '2']],
              items: ['Faster search in the demo app', 'New onboarding guide', 'Dark mode for the dashboard'],
              cta: 'Read the full report',
              foot: 'You are receiving this because you joined the example team.',
            },
          },
        ],
      },
      lunch: {
        subject: 'Lunch next week?',
        messages: [
          { from: ['Taro Example', 'taro@example.com'], to: [['Alice Example', 'alice@example.com']], at: [12, 19, 12, 10], snippet: 'Let us catch up after the holidays.' },
          {
            from: ['Alice Example', 'alice@example.com'],
            to: [['Taro Example', 'taro@example.com']],
            at: [12, 20, 18, 44],
            body:
              'Hi Taro,\n\nAre you free for lunch next Tuesday? The new soba place near the station\nfinally opened, and I would love to try it.\n\nNoon works best for me, but I can do 1 pm too.\n\nCheers,\nAlice\n\nOn Sat, Dec 19, 2026 at 12:10 PM Taro Example <taro@example.com> wrote:\n> Let us catch up after the holidays.\n> Any day next week is fine with me.',
          },
        ],
      },
    },
    contacts: [
      ['Alice Example', 'alice@example.com'],
      ['Alan Smith', 'alan.smith@example.org'],
      ['Alex Morgan', 'alex@example.net'],
      ['Bob Sample', 'bob@example.com'],
    ],
    draft: {
      token: 'al',
      subject: 'Lunch next week',
      body: 'Hi Alice,\n\nTuesday at noon sounds great. See you at the station!\n\nTaro',
    },
  },
  ja: {
    me: { name: '山田 太郎', email: 'taro@example.com' },
    folders: [
      ['#inbox', 4], ['#starred', 0], ['#snoozed', 0], ['#sent', 0], ['#drafts', 1], ['#all', 0], ['#spam', 0], ['#trash', 0],
      ['#label/仕事', 2], ['#label/仕事%2F報告', 0], ['#label/家族', 0], ['#label/旅行', 1], ['#label/ニュースレター', 3],
    ],
    rows: [
      { id: 't01', from: '佐藤 花子', subject: '来週ランチどうですか?', snippet: '太郎さん、火曜日は空いていますか?', at: [12, 20, 18, 44], unread: true, thread: 'lunch' },
      { id: 't02', from: 'ビルド通知', subject: '[demo-app] ビルド #128 成功', snippet: '214 件のテストがすべて通りました。', at: [12, 20, 17, 2], unread: true },
      { id: 't03', from: '鈴木 一郎', subject: 'Re: デザインレビューのメモ', snippet: 'モックを更新しました。', at: [12, 20, 15, 31], starred: true, attach: true, count: 3 },
      { id: 't04', from: '高橋 美咲', subject: '旅行の写真', snippet: '京都のベストショットです。', at: [12, 20, 11, 8], attach: true },
      { id: 't05', from: 'チーム通信', subject: '週報: 12/14〜12/20', snippet: '今週のハイライト', at: [12, 19, 21, 15], unread: true, thread: 'weekly' },
      { id: 't06', from: '田中 健', subject: 'Re: 四半期の計画', snippet: 'スケジュールに合意しました。', at: [12, 19, 16, 40], count: 5 },
      { id: 't07', from: 'Emacs 週刊', subject: '第 42 号: キーボードマクロ', snippet: '一度記録すれば、何度でも。', at: [12, 19, 9, 0], unread: true },
      { id: 't08', from: '伊藤 恵', subject: '請求書 #2041', snippet: '請求書を添付します。', at: [12, 18, 14, 22], attach: true },
      { id: 't09', from: '渡辺 誠', subject: 'カンファレンスのチケット', snippet: '1 月のチケットをご用意しました。', at: [12, 18, 10, 5], starred: true },
      { id: 't10', from: '小林 由美', subject: 'Re: 読書会', snippet: '金曜日にお会いしましょう!', at: [12, 17, 20, 30], count: 2 },
      { id: 't11', from: '加藤 大輔', subject: 'ようこそ!', snippet: 'チームへの参加を歓迎します。', at: [12, 17, 9, 12] },
      { id: 't12', from: '吉田 彩', subject: 'お願いされたレシピ', snippet: 'かんたんお味噌汁の作り方', at: [12, 16, 19, 48] },
      { id: 't13', from: '山本 翔', subject: 'Re: 週末のハイキング', snippet: '天気は良さそうです。', at: [12, 16, 8, 3], count: 4 },
      { id: 't14', from: '中村 結衣', subject: '図書館の返却日', snippet: '来週が返却日の本が 2 冊あります。', at: [12, 15, 12, 0] },
    ],
    threads: {
      weekly: {
        subject: '週報: 12/14〜12/20',
        messages: [
          {
            from: ['チーム通信', 'updates@example.org'],
            to: [['山田 太郎', 'taro@example.com']],
            at: [12, 19, 21, 15],
            html: {
              title: '週報',
              sub: '2026年12月14日〜12月20日',
              intro: '今週チームでリリースしたものをお知らせします。',
              stats: [['リリース', '3'], ['完了した課題', '42'], ['新メンバー', '2']],
              items: ['デモアプリの検索を高速化', '新しいオンボーディング ガイド', 'ダッシュボードのダーク モード'],
              cta: '週報をすべて読む',
              foot: 'このメールは、サンプル チームに参加している方にお送りしています。',
            },
          },
        ],
      },
      lunch: {
        subject: '来週ランチどうですか?',
        messages: [
          { from: ['山田 太郎', 'taro@example.com'], to: [['佐藤 花子', 'hanako@example.com']], at: [12, 19, 12, 10], snippet: '年明けにでもゆっくり話しましょう。' },
          {
            from: ['佐藤 花子', 'hanako@example.com'],
            to: [['山田 太郎', 'taro@example.com']],
            at: [12, 20, 18, 44],
            body:
              '太郎さん\n\n来週の火曜日、ランチはいかがですか? 駅前に新しいお蕎麦屋さんが\nやっと開店したので、行ってみたいと思っています。\n\n12 時が一番都合がいいですが、13 時でも大丈夫です。\n\n花子\n\n2026年12月19日(土) 12:10 山田 太郎 <taro@example.com>:\n> 年明けにでもゆっくり話しましょう。\n> 来週ならいつでも大丈夫です。',
          },
        ],
      },
    },
    contacts: [
      ['佐藤 花子', 'hanako@example.com'],
      ['佐藤 健一', 'kenichi.sato@example.org'],
      ['佐々木 翼', 'tsubasa@example.net'],
      ['鈴木 一郎', 'ichiro@example.com'],
    ],
    draft: {
      token: '佐',
      subject: '来週のランチ',
      body: '花子さん\n\n火曜日の 12 時、ぜひ行きましょう。駅で待ち合わせで!\n\n太郎',
    },
  },
};
