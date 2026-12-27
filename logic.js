// 日付の計算と最初のデータ。画面には触らない(作成用/確認.js から試せる)
(function (root) {
'use strict';

const toISO = d => d.toISOString().slice(0, 10);
const utc = iso => new Date(iso + 'T00:00:00Z');
const addDays = (iso, n) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return toISO(d); };
const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
const weekday = iso => utc(iso).getUTCDay();
const jp = iso => { const [, m, d] = iso.split('-'); return `${+m}/${+d}(${'日月火水木金土'[weekday(iso)]})`; };
// 3/31 の1か月前は 2/28 のように、ない日は月末に寄せる
function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return toISO(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}

/* 日付の持ち方(due)は次の4つだけ
   null                         日付なし
   {type:'fixed', d}            自分で決めた日。引っ越し日を変えても動かない
   {type:'rel', from, days}     引っ越し日(move)か退去日(leave)から数える
   {type:'notice'}              退去日から解約予告の月数をさかのぼる */
function dueDate(due, dates) {
  if (!due) return null;
  if (due.type === 'fixed') return due.d;
  if (due.type === 'rel') return dates[due.from] ? addDays(dates[due.from], due.days) : null;
  if (due.type === 'notice') return dates.leave && dates.notice ? addMonths(dates.leave, -dates.notice) : null;
  throw new Error('知らない日付の種類: ' + due.type);
}

const STAGES = [
  { id: 'find', name: '部屋探し', head: '部屋を探す' },
  { id: 'contract', name: '契約', head: '契約する' },
  { id: 'proc', name: '手続き', head: '手続きをする' },
  { id: 'pack', name: '荷造り', head: '荷物を片づける' },
  { id: 'day', name: '当日', head: '引っ越し当日と退去' },
  { id: 'after', name: '新居', head: '引っ越したあと' },
];

const move = (days, soft) => ({ type: 'rel', from: 'move', days, soft: !!soft });
const leave = { type: 'rel', from: 'leave', days: 0 };
// [項目, 題名, 説明, 日付, 連絡先などを書く欄が要るか]
const TASKS = [
  ['find', '契約書で解約予告の期間を見る', '1か月前までが多いが、2〜3か月前の契約もある。わかったら「日付を変える」に入れる'],
  ['find', '条件と予算を決める', ''],
  ['find', '内見を予約する', ''],
  ['find', '内見に行く', '窓、冷蔵庫と洗濯機の置き場、玄関の幅を測る'],
  ['contract', '入居を申し込む(審査)', ''],
  ['contract', '新しい部屋を契約する', '必要な書類と、鍵を受け取る日を聞く'],
  ['contract', '今の部屋の解約を伝える', '伝え方(電話、書類、サイト)も契約書で見る', { type: 'notice' }],
  ['contract', '火災保険を確かめる', '今の保険の解約か住所変更、新しい部屋の加入'],
  ['proc', '電気の連絡', '', null, true],
  ['proc', 'ガスの連絡', '使い始めるときは立ち会いが要る', null, true],
  ['proc', '水道の連絡', '', null, true],
  ['proc', 'ネットの移転か解約', '工事が要るか聞く', null, true],
  ['proc', '転出届を出す', '別の市区町村へ移るときだけ。同じ市区町村の中なら要らない', move(-14, true)],
  ['proc', '郵便局に転居届を出す', '登録に3〜7営業日かかる。転送は届け出た日から1年間', move(-10, true)],
  ['pack', '大きな荷物を書き出す', '「荷物」の画面に入れる'],
  ['pack', '持っていく・売る・捨てるを決める', ''],
  ['pack', '粗大ごみの回収を申し込む', '回収日が決まったら「日程」に入れる'],
  ['pack', 'カーテンと照明を用意する', '新しい部屋の窓の寸法を見て選ぶ'],
  ['pack', '普段使わない物を箱に入れる', ''],
  ['day', '冷蔵庫を空にして電源を抜く', '前の日までに'],
  ['day', '手で持つ物を分ける', '「メモ」に一覧がある'],
  ['day', '新しい部屋の傷を写真に撮る', '荷物を入れる前に'],
  ['day', 'ガスの立ち会い', ''],
  ['day', '今の部屋を掃除する', '', leave],
  ['day', '今の部屋の立ち会い', '部屋の状態を一緒に確かめる', leave],
  ['day', '今の部屋の鍵を返す', '', leave],
  ['after', '転入届を出す', '住み始めてから14日以内。同じ市区町村の中なら転居届。マイナンバーカードも持っていく', move(14)],
  ['after', '免許証の住所を変える', '', move(14, true)],
  ['after', '銀行とカードの住所を変える', '', move(14, true)],
  ['after', '携帯の住所を変える', '', move(14, true)],
  ['after', '通販の届け先を変える', '', move(14, true)],
  ['after', '勤務先に新しい住所を伝える', '', move(14, true)],
];

// 版3で足したもの。前からの記録にも、新しく始める記録にも、同じ表から足す
const MORE = {
  // [項目, 題名, 説明, 日付, どれの前に置くか]
  tasks: [
    ['find', '内見の持ち物をそろえる', 'メジャー、スマホの充電、間取り図、メモ', null, '内見に行く'],
    ['contract', '契約に要る書類を聞いてそろえる', '住民票や収入の証明は、取るのに日数がかかることがある', null, '新しい部屋を契約する'],
    ['pack', '粗大ごみの出し方と料金を調べる', '時期によって混むので早めに。何を出すかも決める', null, '粗大ごみの回収を申し込む'],
    ['pack', 'パソコンと写真の控えを取る', '壊れたときに備える'],
    ['after', 'ごみの曜日と分け方を確かめる', '地域で違う', move(0, true)],
    ['after', '国民健康保険の手続き', '入っている人だけ。市区町村が変わると、やめる届けと入る届けが要る', move(14, true)],
    ['after', 'マイナンバーカードの住所を変える', '転入届と一緒に済ませる。暗証番号が要る', move(14, true)],
    ['after', '国民年金の住所を確かめる', '会社の厚生年金ではない人だけ', move(14, true)],
    ['after', '車やバイクの住所を変える', '持っている人だけ', move(14, true)],
    ['after', 'サブスクと会員カードの住所を変える', '商品が届くものを先にする', move(14, true)],
  ],
  buys: [['延長コード', 'コンセントの場所を見てから長さを決める'], ['ごみ袋(新しい地域のもの)', '指定の袋がある地域がある'], ['掃除道具', '床を拭く布と洗剤'], ['床の傷防止シート', '家具の下に敷く']],
  memos: [['契約書の要点', '契約の期間\n更新料\n解約の決まり\n禁止されていること'], ['家具の置き場所', '']],
  costs: ['粗大ごみと家電の処分代', 'ネットの工事代と解約代'],
  checks: [['窓の幅と高さ', ''], ['冷蔵庫と洗濯機の置き場', '幅と奥行き'], ['玄関と廊下の幅', ''], ['コンセントの場所と数', ''], ['ブレーカーのアンペア数', '電気をいくつ同時に使えるか'],
    ['照明の取り付け口', ''], ['収納の奥行き', ''], ['エアコンの有無と年数', '置いていった物か、部屋の設備かも聞く'], ['水まわりのにおいと水の勢い', '台所、風呂、トイレを全部流す'], ['カビや湿気の跡', '押し入れの中、窓の周り、北側の壁'],
    ['日当たり', ''], ['音とにおい', ''], ['スマホの電波', ''], ['ごみ置き場', '']],
};
function addMore(s) {
  let n = 0;
  const id = () => 'm' + (++n);
  const put = (list, x, key, before) => {
    if (list.some(y => y[key] === x[key])) return; // 自分で同じものを足していたら増やさない
    const at = before ? list.findIndex(y => y[key] === before) : -1;
    list.splice(at < 0 ? list.length : at, 0, x);
  };
  for (const [stage, title, note, due = null, before] of MORE.tasks) {
    // 項目を消していたら、いちばん最後の項目に入れる
    const to = s.stages.some(g => g.id === stage) ? stage : s.stages[s.stages.length - 1].id;
    put(s.tasks, { id: id(), stage: to, title, note, due, auto: due, status: 'todo', contact: null, memo: '' }, 'title', before);
  }
  for (const [name, note] of MORE.buys) put(s.buys, { id: id(), name, when: 'movein', note, price: null, done: false }, 'name');
  for (const [title, text] of MORE.memos) put(s.memos, { id: id(), title, text, color: 'b' }, 'title');
  for (const name of MORE.costs) put(s.costs, { id: id(), name, amount: null }, 'name');
  s.checks = MORE.checks.map(([name, note]) => ({ id: id(), name, note }));
  s.rooms.forEach(r => { r.seen = []; }); // 見終わった所の id
}

const initial = () => migrate(base());
function base() {
  let n = 0;
  const id = () => 'd' + (++n);
  return {
    v: 2,
    stages: STAGES.map(g => ({ ...g })),
    // 引っ越し日と退去日は、使う人が入れるまで空(null)
    dates: { move: null, leave: null, notice: null, moveTentative: true, leaveTentative: true },
    tasks: TASKS.map(([stage, title, note, due = null, contact = false]) =>
      ({ id: id(), stage, title, note, due, auto: due, status: 'todo', contact: contact ? {} : null, memo: '' })),
    events: [],
    items: [],
    buys: [['ガムテープ', 'pack'], ['太いペン', 'pack'], ['ごみ袋(大)', 'pack'], ['カーテン', 'movein'], ['照明', 'movein'], ['トイレットペーパー', 'movein']]
      .map(([name, when]) => ({ id: id(), name, when, note: '', price: null, done: false })),
    boxes: [],
    rooms: [],
    fridge: null,
    status: [],
    memos: [
      ['管理会社に聞くこと', '☐ 鍵はいつ受け取れるか\n☐ ごみを出す曜日', 'y'],
      ['新居の寸法', '窓\n冷蔵庫置き場\n洗濯機置き場\n玄関', 'b'],
      ['連絡先', '管理会社\n大家さん', 'b'],
      ['当日、手で持つ物', '☐ 財布\n☐ 鍵\n☐ 契約書\n☐ 充電器\n☐ 薬\n☐ 着替え\n☐ トイレットペーパー', 'r'],
    ].map(([title, text, color]) => ({ id: id(), title, text, color })),
    costs: [],
  };
}

// 前の版の記録と控えを今の形にそろえる
function migrate(s) {
  if (s.v === 1) {
    s.stages = STAGES.map(g => ({ ...g }));
    s.tasks.forEach(t => { delete t.cat; });
    s.v = 2;
  }
  if (s.v === 2) { addMore(s); s.v = 3; }
  if (s.v !== 3) throw new Error('読めない版の記録: ' + s.v);
  s.folded = s.folded || {}; // 閉じている「買う物」の欄
  s.groups = s.groups || ['pack', 'movein', 'later'].map(id => ({ id })); // 「買う物」の欄の順番
  if (!s.ordered) {
    // 前は日付順などで自動に並べていた。その見た目のまま、手で並べ替えられる形にする
    const due = t => dueDate(t.due, s.dates) || '9999';
    s.tasks.sort((a, b) => due(a).localeCompare(due(b)));
    s.boxes.sort((a, b) => (a.no || 0) - (b.no || 0));
    s.rooms.sort((a, b) => !!b.chosen - !!a.chosen);
    s.ordered = true;
  }
  s.seen = s.seen || [];     // 部屋を足す前に、内見で見る所に付けた印
  return s;
}

// 日程に出すものを1つの並びにする。kind は event(予定)か limit(期限)
function schedule(s) {
  const out = [];
  const add = (date, title, kind, link, extra) => { if (date) out.push({ date, title, kind, link, key: '', time: '', note: '', ...extra }); };
  add(s.dates.move, '引っ越し', 'event', 'dates', { key: 'move', tentative: s.dates.moveTentative });
  add(s.dates.leave, '今の部屋の退去日', 'event', 'dates', { key: 'leave', tentative: s.dates.leaveTentative });
  for (const e of s.events) add(e.date, e.title, 'event', 'event/' + e.id, { time: e.time || '', note: e.note || '' });
  for (const t of s.tasks) {
    if (t.status !== 'done') add(dueDate(t.due, s.dates), t.title, 'limit', 'task/' + t.id, { soft: !!(t.due && t.due.soft) });
    if (t.contact) {
      const name = t.title.replace(/の(連絡|移転か解約)$/, '');
      add(t.contact.stop, name + 'を止める', 'event', 'task/' + t.id, { key: 'stop' });
      add(t.contact.start, name + 'を使い始める', 'event', 'task/' + t.id, { key: 'start' });
    }
  }
  return out.sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
}

// 日付を変えたとき、どのやることがどう動くか。済んだものは数えない
function shifts(tasks, from, to) {
  return tasks.filter(t => t.status !== 'done' && t.due)
    .map(t => ({ title: t.title, type: t.due.type, before: dueDate(t.due, from), after: dueDate(t.due, to) }))
    .filter(x => x.before || x.after);
}

function dateWarnings(dates, today) {
  const w = [];
  if (dates.leave && dates.move && dates.move > dates.leave) w.push(`引っ越し日が、今の部屋の退去日 ${jp(dates.leave)} より後になります`);
  const n = dueDate({ type: 'notice' }, dates);
  if (n && n < today) w.push(`解約を伝える期限 ${jp(n)} を過ぎています。退去日を遅らせる必要があるか、管理会社に確かめてください`);
  return w;
}

// 今の段階は、終わっていないやることが残る最初の項目
const currentStage = s => s.stages.findIndex(g => s.tasks.some(t => t.stage === g.id && t.status !== 'done'));

function toICS(s) {
  const esc = t => t.replace(/[\\;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
  // 1行は75バイトまで。日本語は1文字3〜4バイトとして折り返す
  const fold = l => {
    let out = '', len = 0;
    for (const c of l) { const n = c < '\x80' ? 1 : c.length > 1 ? 4 : 3; if (len + n > 74) { out += '\r\n '; len = 1; } out += c; len += n; }
    return out;
  };
  const day = iso => iso.replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//hikkoshi//JA'];
  for (const e of schedule(s)) {
    const title = (e.kind === 'limit' ? '【期限】' : '') + e.title + (e.tentative ? '(仮)' : '');
    L.push('BEGIN:VEVENT', `UID:${e.link.replace('/', '-')}-${e.key}@hikkoshi`, 'DTSTAMP:' + stamp);
    if (e.time) L.push(`DTSTART:${day(e.date)}T${e.time.replace(':', '')}00`, 'DURATION:PT1H');
    else L.push('DTSTART;VALUE=DATE:' + day(e.date), 'DTEND;VALUE=DATE:' + day(addDays(e.date, 1)));
    L.push('SUMMARY:' + esc(title));
    if (e.note) L.push('DESCRIPTION:' + esc(e.note));
    // 終日は前日の朝9時、時刻つきは1日前に知らせる
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(title), 'TRIGGER:' + (e.time ? '-P1D' : '-PT15H'), 'END:VALARM', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

const api = { addDays, addMonths, diffDays, weekday, jp, dueDate, base, initial, migrate, schedule, shifts, dateWarnings, currentStage, toICS };
if (typeof module !== 'undefined') module.exports = api; else root.L = api;
})(this);
