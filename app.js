'use strict';
const KEY = 'hikkoshi';
const $ = (q, e = document) => e.querySelector(q);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const yen = n => Number(n).toLocaleString('ja-JP') + '円';
const { jp, dueDate, diffDays } = L;
// 試すときだけ、?today=2027-02-10 で今日を変えられる
const today = () => {
  const q = new URLSearchParams(location.search).get('today');
  if (/^\d{4}-\d\d-\d\d$/.test(q)) return q;
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* ---------- 保存 ---------- */
let S = load();
function load() {
  const raw = localStorage.getItem(KEY);
  return L.migrate(raw ? JSON.parse(raw) : L.initial());
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); noteChange(); return true; }
  catch (e) { toast('保存できませんでした。端末の空きを確かめてください'); return false; }
}
// 控えの記録 {from: 最後に取った日(まだなら使い始めた日), made: 取ったことがあるか, dirty: そのあと変えたか}
const BACKUP = KEY + '-backup', BACKUP_DAYS = 7;
const backupInfo = () => JSON.parse(localStorage.getItem(BACKUP) || 'null');
function noteChange() {
  const b = backupInfo();
  if (!b || !b.dirty) localStorage.setItem(BACKUP, JSON.stringify({ made: false, ...(b || { from: today() }), dirty: true }));
}
const backupLate = () => { const b = backupInfo(), n = b && b.dirty ? diffDays(b.from, today()) : 0; return n >= BACKUP_DAYS ? n : 0; };
// 変える前の記録。画面には何も出さず、「設定・控え」から1つずつ戻せる
const past = [];
function remember(msg) { past.push({ msg, before: JSON.stringify(S) }); if (past.length > 20) past.shift(); }
function change(fn, msg = 'チェックや入力の変更') {
  remember(msg);
  fn();
  save();
  render();
}
let toastTimer;
// うまくいかなかったときだけ使う。できたことは知らせない
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.className = '', 4000);
}

/* ---------- 写真(大きいので別に保存) ---------- */
const photos = new Map();
const db = new Promise((ok, ng) => {
  const r = indexedDB.open(KEY, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ng(r.error);
});
const tx = async (mode, fn) => {
  const t = (await db).transaction('photos', mode);
  fn(t.objectStore('photos'));
  return new Promise((ok, ng) => { t.oncomplete = ok; t.onerror = t.onabort = () => ng(t.error); });
};
async function loadPhotos() {
  const used = new Set(S.rooms.flatMap(r => r.photos));
  await tx('readwrite', st => {
    st.openCursor().onsuccess = e => {
      const c = e.target.result;
      if (!c) return;
      if (used.has(c.key)) photos.set(c.key, c.value); else c.delete();
      c.continue();
    };
  });
}
async function shrink(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1400 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', .82);
}
function pickFile(accept, multiple, cb) {
  const i = document.createElement('input');
  i.type = 'file'; i.accept = accept; i.multiple = multiple;
  i.onchange = () => cb([...i.files]);
  i.click();
}
async function addPhotos(roomId, files) {
  const ids = [];
  try {
    for (const f of files) {
      const url = await shrink(f), id = uid();
      await tx('readwrite', st => st.put(url, id));
      photos.set(id, url); ids.push(id);
    }
  } catch (e) { toast('読み込めない写真がありました'); }
  if (ids.length) change(() => find('rooms', roomId).photos.push(...ids), `写真を${ids.length}枚入れました`);
}

/* ---------- 入力の窓 ---------- */
// 窓の外を押したとき、やめるを押したとき、Escのときは、どれも leaveDialog を通る
let leaveDialog = () => $('#dlg').close();
{
  const d = $('#dlg');
  const outside = e => { const b = d.getBoundingClientRect(); return e.target === d && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom); };
  let from = false; // 窓の中から文字を選んで外で離したときは閉じない
  d.addEventListener('pointerdown', e => { from = outside(e); });
  d.addEventListener('click', e => { if (from && outside(e)) leaveDialog(); });
  d.addEventListener('cancel', e => { e.preventDefault(); leaveDialog(); });
}
// fields: [{k, label, type, req, options, hint, show}]
const drafts = {}; // 窓の外を押して閉じた書きかけ。同じ窓をもう一度開くと続きから書ける
function openForm({ title, fields, value: given = {}, onSave, onDelete, saveLabel = '保存する' }) {
  const key = title + '|' + (given.id || ''), value = { ...given, ...drafts[key] };
  const d = $('#dlg');
  const input = f => {
    const v = value[f.k] ?? '';
    const a = `name="${f.k}"${f.req ? ' required' : ''}`;
    if (f.type === 'check') return `<label class="c" data-f="${f.k}"><input type="checkbox" ${a}${v ? ' checked' : ''}><span>${f.label}</span></label>`;
    const el = f.type === 'area' ? `<textarea ${a}>${esc(v)}</textarea>`
      : f.type === 'select' ? `<select ${a}>${f.options.map(([o, t]) => `<option value="${o}"${String(v) === o ? ' selected' : ''}>${t}</option>`).join('')}</select>`
      : `<input type="${f.type || 'text'}" ${a} value="${esc(v)}"${f.type === 'number' ? ' min="0" step="any" inputmode="decimal"' : ''}>`;
    return `<label class="f" data-f="${f.k}"><span>${f.label}</span>${el}${f.hint ? `<small>${f.hint}</small>` : ''}</label>`;
  };
  d.innerHTML = `<form><h2>${esc(title)}</h2><div class="fields">${fields.map(input).join('')}</div>
    <div class="acts"><button type="button" class="btn o" data-x>やめる</button><button class="btn">${saveLabel}</button>
    ${onDelete ? '<button type="button" class="btn red" data-del>消す</button>' : ''}</div></form>`;
  const form = $('form', d);
  const read = () => Object.fromEntries(fields.map(f => {
    const e = form.elements[f.k];
    return [f.k, f.type === 'check' ? e.checked : f.type === 'number' ? (e.value === '' ? null : Number(e.value)) : e.value.trim()];
  }));
  const sync = () => {
    const v = read();
    for (const f of fields) if (f.show) {
      const on = f.show(v);
      $(`[data-f="${f.k}"]`, form).hidden = !on;
      form.elements[f.k].required = !!f.req && on;
    }
  };
  form.oninput = sync; sync();
  const start = JSON.stringify(read());
  leaveDialog = () => {
    const v = read();
    d.close();
    if (JSON.stringify(v) !== start) drafts[key] = v;
  };
  form.onsubmit = e => {
    e.preventDefault();
    const v = read();
    const blank = fields.find(f => f.req && (!f.show || f.show(v)) && v[f.k] === '');
    if (blank) { form.elements[blank.k].value = ''; form.reportValidity(); return; }
    d.close(); delete drafts[key]; onSave(v);
  };
  $('[data-x]', form).onclick = () => { d.close(); delete drafts[key]; };
  if (onDelete) $('[data-del]', form).onclick = () => { d.close(); delete drafts[key]; onDelete(); };
  d.showModal();
  const first = $('input:not([type=checkbox]),select,textarea', form);
  if (!onDelete && first) first.focus(); else $('[data-x]', form).focus();
}

// 足す・直す・消すが同じ形のものは、項目の表だけで済ませる
const SIZES = [['', '選ばない'], ...['60', '80', '100', '120'].map(n => [n, n + 'サイズ'])];
const WHEN = { pack: '荷造りに使う', movein: '入居の日までに要る', later: '住んでから考える' };
const DEST = { think: '迷い中', take: '持っていく', sell: '売る', trash: '捨てる' };
const FORMS = {
  events: { name: '予定', fields: [
    { k: 'title', label: '予定の名前', req: 1 }, { k: 'date', label: '日付', type: 'date', req: 1 },
    { k: 'time', label: '時刻(なくてもよい)', type: 'time' }, { k: 'note', label: 'メモ', type: 'area' }] },
  items: { name: '荷物', fields: [
    { k: 'name', label: '荷物の名前', req: 1 }, { k: 'size', label: '大きさ', hint: '例:幅80 × 奥行30 × 高さ180cm' }, { k: 'note', label: 'メモ' },
    { k: 'dest', label: 'どうするか', type: 'select', options: Object.entries(DEST) },
    { k: 'bulky', label: '粗大ごみで出す', type: 'check', show: v => v.dest === 'trash' }] },
  buys: { name: '買う物', fields: [
    { k: 'name', label: '買う物の名前', req: 1 }, { k: 'price', label: 'だいたいの値段(円)', type: 'number' }, { k: 'note', label: 'メモ', hint: '寸法や色など' },
    { k: 'when', label: 'いつ要るか', type: 'select', options: Object.entries(WHEN) }] },
  boxes: { name: '箱', fields: [
    { k: 'no', label: '箱の番号', type: 'number' }, { k: 'content', label: '中身' }, { k: 'size', label: '段ボールの大きさ', type: 'select', options: SIZES }, { k: 'room', label: '置く場所', hint: '例:台所' },
    { k: 'first', label: '着いたらすぐ開ける', type: 'check' }] },
  rooms: { name: '部屋', fields: [
    { k: 'name', label: '部屋の名前', req: 1, hint: '例:駅前の2階' }, { k: 'rent', label: '家賃と管理費(円)', type: 'number' }, { k: 'initial', label: '初期費用(円)', type: 'number' },
    { k: 'walk', label: '駅から徒歩(分)', type: 'number' }, { k: 'window', label: '窓', hint: '例:南・幅180 × 高さ200cm' },
    { k: 'fridge', label: '冷蔵庫置き場の幅(cm)', type: 'number' }, { k: 'washer', label: '洗濯機置き場' }, { k: 'door', label: '玄関の幅' },
    { k: 'noise', label: '音・におい' }, { k: 'note', label: '感想', type: 'area' }, { k: 'chosen', label: 'ここに決めた', type: 'check' }] },
  memos: { name: 'メモ', fields: [
    { k: 'title', label: '見出し', req: 1 }, { k: 'text', label: '内容', type: 'area', hint: '行の頭に ☐ を付けると、押して消せる一覧になります' },
    { k: 'color', label: '色', type: 'select', options: [['y', '黄'], ['b', '青'], ['r', '赤'], ['g', '緑']] }] },
  checks: { name: '見る所', fields: [{ k: 'name', label: '見る所', req: 1 }, { k: 'note', label: '説明' }] },
  costs: { name: '費用', fields: [{ k: 'name', label: '何の費用か', req: 1 }, { k: 'amount', label: '金額(円)', type: 'number', hint: 'わかってからでもよい' }] },
};
const nextBox = () => Math.max(0, ...S.boxes.map(b => b.no)) + 1;
const labelOf = (list, x) => x.title || x.name || x.content || (list === 'boxes' ? `箱${x.no ?? ''}` : '');
const NEW = { items: () => ({ dest: ui.dest === 'all' ? 'think' : ui.dest }), rooms: () => ({ photos: [], seen: S.rooms.length ? [] : [...S.seen] }), buys: () => ({ when: 'movein', done: false }), memos: () => ({ color: 'y' }) };
const find = (list, id) => S[list].find(x => x.id === id);
const drop = (list, id) => { S[list] = S[list].filter(x => x.id !== id); };
function remove(list, id) { const name = labelOf(list, find(list, id)); change(() => drop(list, id), `「${name}」を消しました`); }
function edit(list, id, preset) {
  const f = FORMS[list];
  const value = id ? find(list, id) : { ...(NEW[list] ? NEW[list]() : {}), ...preset };
  const fix = v => { if (list !== 'rooms' || !v.chosen || value.chosen) return; S.rooms.forEach(r => { r.chosen = false; }); if (id) S.rooms.sort((a, b) => (b.id === id) - (a.id === id)); };
  openForm({
    title: id ? f.name + 'を直す' : f.name + 'を足す', fields: f.fields, value,
    onSave: v => change(() => { fix(v); id ? Object.assign(find(list, id), v) : S[list].push({ ...value, ...v, id: uid() }); if (list === 'rooms') S.seen = []; }, id ? '直しました' : `「${labelOf(list, v)}」を足しました`),
    onDelete: id && (() => remove(list, id)),
  });
}
const newTask = v => ({ id: uid(), note: '', due: null, auto: null, status: 'todo', contact: null, memo: '', ...v });
const stageOptions = () => S.stages.map(g => [g.id, g.head]);
function addTask() {
  openForm({
    title: 'やることを足す', value: { stage: ui.stage === 'all' ? S.stages[0].id : ui.stage, mode: 'none' },
    fields: [
      { k: 'title', label: 'やること', req: 1 }, { k: 'note', label: '説明', type: 'area' },
      { k: 'mode', label: '日付', type: 'select', options: [['none', '付けない'], ['fixed', '日を決める']] },
      { k: 'd', label: 'いつまでに', type: 'date', req: 1, show: v => v.mode === 'fixed' },
      { k: 'stage', label: '項目', type: 'select', options: stageOptions().map(([k, v]) => [k, esc(v)]) }],
    onSave: ({ mode, d, ...v }) => change(() => S.tasks.push(newTask({ ...v, due: mode === 'fixed' ? { type: 'fixed', d } : null })), `「${v.title}」を足しました`),
  });
}
function editStage(id) {
  const i = S.stages.findIndex(g => g.id === id), g = S.stages[i], n = S.tasks.filter(t => t.stage === id).length;
  const del = () => change(() => { drop('stages', id); S.tasks = S.tasks.filter(t => t.stage !== id); if (ui.stage === id) ui.stage = 'all'; }, `「${g.head}」を消しました`);
  openForm({
    title: '項目を直す', value: { head: g.head, after: i ? S.stages[i - 1].id : '' },
    fields: [{ k: 'head', label: '項目の名前', req: 1 },
      { k: 'after', label: '並ぶ場所', type: 'select', options: [['', 'いちばん上'], ...stageOptions().filter(([k]) => k !== id).map(([k, v]) => [k, `「${esc(v)}」の次`])] }],
    onSave: v => change(() => {
      const x = find('stages', id);
      if (x.head !== v.head) x.head = x.name = v.head;
      drop('stages', id);
      S.stages.splice(S.stages.findIndex(y => y.id === v.after) + 1, 0, x);
    }, '直しました'),
    onDelete: S.stages.length > 1 && (() => n ? openForm({ title: `「${g.head}」と、中のやること${n}件を消しますか`, fields: [], saveLabel: '消す', onSave: del }) : del()),
  });
}
// やることの中身。書いたそばから保存するので、閉じるときに何も押さなくてよい
function openTask(id) {
  const t = find('tasks', id), c = t.contact, d = $('#dlg');
  const rule = t.auto && (t.auto.type === 'notice' ? '解約予告の期間から自動で決める' : t.auto.from === 'leave' ? '退去日に合わせる' : `引っ越し日の${Math.abs(t.auto.days)}日${t.auto.days < 0 ? '前' : '後'}に合わせる`);
  const mode = !t.due ? 'none' : t.due.type === 'fixed' ? 'fixed' : 'auto';
  const opts = (l, cur) => l.map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const inp = (k, label, type = 'text', hint = '') => `<label class="f"><span>${label}</span><input type="${type}" data-c="${k}" value="${esc(c[k])}">${hint ? `<small>${hint}</small>` : ''}</label>`;
  const meet = k => `<label class="f"><span>立ち会い</span><select data-c="${k}">${opts(['まだ聞いていない', '必要', 'いらない'].map(o => [o, o]), c[k] || 'まだ聞いていない')}</select></label>`;
  d.innerHTML = `<div class="fields" data-task="${id}">
    <div class="top"><h2>やること</h2><button class="x" data-act="close" aria-label="閉じる" autofocus>×</button></div>
    <div class="seg">${[['todo', 'まだ'], ['wait', '返事待ち'], ['done', '済み']].map(([k, v]) => `<button data-act="tstatus" data-id="${id}" data-v="${k}" aria-pressed="${t.status === k}">${v}</button>`).join('')}</div>
    <label class="f"><span>やること</span><input data-t="title" value="${esc(t.title)}"></label>
    <div class="pair"><label class="f"><span>日付</span><select data-t="mode">${opts([['none', '付けない'], ['fixed', '日を決める'], ...(rule ? [['auto', rule]] : [])], mode)}</select></label>
      <label class="f" data-d${mode === 'fixed' ? '' : ' hidden'}><span>いつまでに</span><input type="date" data-t="d" value="${mode === 'fixed' ? t.due.d : ''}"></label><p data-due${mode === 'auto' ? '' : ' hidden'}></p></div>
    <label class="f"><span>説明</span><textarea data-t="note" rows="2">${esc(t.note)}</textarea></label>
    ${c ? `<section class="card fields"><b>今の部屋を止める</b><div class="pair">${inp('stop', '止める日', 'date')}${meet('stopMeet')}</div></section>
      <section class="card green fields"><b>新しい部屋で使い始める</b><div class="pair">${inp('start', '使い始める日', 'date')}${meet('startMeet')}</div></section>
      <p class="s">日を入れると「日程」にも出ます。</p>${inp('tel', '電話番号・サイト')}${inp('no', 'お客様番号', 'text', '検針票や会員ページにあります')}` : ''}
    <label class="f"><span>メモ</span><textarea data-t="memo">${esc(t.memo)}</textarea></label>
    <label class="f"><span>項目</span><select data-t="stage">${opts(stageOptions(), t.stage)}</select></label>
    ${c && t.status === 'todo' ? `<button class="btn" data-act="tstatus" data-id="${id}" data-v="wait">連絡した(返事待ちにする)</button>` : ''}
    <div class="acts"><button class="btn o" data-act="close">閉じる</button><button class="btn red" style="grid-column:auto" data-act="deltask" data-id="${id}">消す</button></div>
    <p class="s">書いた内容は自動で保存されます。</p></div>`;
  leaveDialog = () => d.close();
  showDue(t);
  if (!d.open) { taskKept = false; d.showModal(); }
}
function showDue(t) {
  const p = $('#dlg [data-due]'), d = dueDate(t.due, S.dates);
  p.innerHTML = `<b>${dueText(t)}</b>${d ? `<br><small>${left(d)}${t.due.soft ? '・目安の日です' : ''}</small>` : ''}`;
}
let taskKept; // 窓を開いてから、変える前の記録を取ったか
function keepTask() { if (!taskKept) { remember('やることの書き直し'); taskKept = true; } }
function taskInput(e) {
  keepTask();
  const t = find('tasks', $('#dlg [data-task]').dataset.task), { c, t: k } = e.dataset, v = e.value;
  if (c) t.contact[c] = v;
  else if (k === 'title') { if (v.trim()) t.title = v.trim(); }
  else if (k === 'mode') {
    $('#dlg [data-d]').hidden = v !== 'fixed'; $('#dlg [data-due]').hidden = v !== 'auto';
    const day = $('#dlg [data-t=d]').value;
    t.due = v === 'none' ? null : v === 'auto' ? t.auto : day ? { type: 'fixed', d: day } : t.due;
    showDue(t);
  } else if (k === 'd') { if (v) t.due = { type: 'fixed', d: v }; }
  else t[k] = v;
  save(); render();
}

/* ---------- 部品 ---------- */
const ui = { sort: false, stage: 'all', dest: 'think', month: null, draft: null, add: null, addVals: {}, q: '', room: null };
const del = (list, id, name) => `<button class="x" data-act="del" data-list="${list}" data-id="${id}" aria-label="「${esc(name)}」を消す" title="消す">×</button>`;
// 見出しの右端の + を押すと、その下に入力の枠が開く。鍵は「一覧|入れる先」
const field = (k, label, more = '') => `<input name="${k}" placeholder="${label}" aria-label="${label}" ${more}>`;
const ADD = {
  tasks: { html: () => field('title', 'やること', 'required'), make: (v, p) => newTask({ title: v.title, stage: p }) },
  stages: { html: () => field('head', '項目の名前(例:庭の片づけ)', 'required'), make: v => ({ head: v.head, name: v.head }) },
  events: { html: () => field('title', '予定の名前', 'required') + field('date', '日付', `type="date" required value="${today()}"`) + field('time', '時刻', 'type="time"'), make: v => ({ ...v, note: '' }) },
  buys: { html: () => field('name', '買う物', 'required') + field('price', '値段(なくてもよい)', 'type="number" min="0" inputmode="numeric"'), make: (v, p) => ({ name: v.name, price: v.price === '' ? null : +v.price, when: p, note: '', done: false }) },
  boxes: { html: () => field('content', '中身(あとでもよい)') + field('room', '置く場所') + `<select name="size" aria-label="段ボールの大きさ">${SIZES.map(([k, t]) => `<option value="${k}">${k ? t : '大きさ'}</option>`).join('')}</select>`, make: v => ({ ...v, no: nextBox(), first: false }) },
  costs: { html: () => field('name', '何の費用か', 'required') + field('amount', '金額(あとでもよい)', 'type="number" min="0" inputmode="numeric"'), make: v => ({ name: v.name, amount: v.amount === '' ? null : +v.amount }) },
  checks: { html: () => field('name', '見る所', 'required'), make: v => ({ name: v.name, note: '' }) },
  memos: { html: () => field('title', '見出し', 'required') + '<textarea name="text" placeholder="内容" aria-label="内容"></textarea>', make: v => ({ ...v, color: 'y' }) },
};
const adder = key => ui.add !== key ? '' : `<form class="adder" data-add="${key}">${ADD[key.split('|')[0]].html()}<button class="btn">足す</button></form>`;
const head = (title, key, cls = '') => `<h2 class="${cls}"><span>${title}</span><button class="plus" data-act="plus" data-id="${key}" aria-expanded="${ui.add === key}" aria-label="ここに足す" title="ここに足す">${ui.add === key ? '−' : '+'}</button></h2>${adder(key)}`;
const dueText = t => {
  const d = dueDate(t.due, S.dates);
  if (!d) return !t.due ? '' : t.due.type === 'notice' ? (S.dates.leave ? '予告の期間が未定' : '退去日が未定') : t.due.from === 'leave' ? '退去日が未定' : '引っ越し日が未定';
  return jp(d) + (t.due.soft ? 'ごろ' : t.due.type === 'rel' && t.due.from === 'leave' ? '' : 'まで');
};
const left = iso => { const n = diffDays(today(), iso); return n < 0 ? `${-n}日過ぎています` : n === 0 ? '今日' : `あと${n}日`; };
const near = iso => iso && diffDays(today(), iso) <= 7;
const box = (on, act, id, label) => `<button class="ck" data-act="${act}" data-id="${id}" aria-pressed="${!!on}" aria-label="${esc(label)}">${on ? '✓' : ''}</button>`;
function taskRow(t) {
  const d = dueDate(t.due, S.dates), done = t.status === 'done';
  return `<div class="row${done ? ' done' : ''}">${box(done, 'check', t.id, t.title + 'を済みにする')}
    <button class="body" data-act="opentask" data-id="${t.id}"><b>${esc(t.title)}</b>${t.note && !done ? `<small>${esc(t.note)}</small>` : ''}</button>
    ${t.status === 'wait' ? '<span class="tag">返事待ち</span>' : ''}${done ? '' : `<span class="d${near(d) ? ' w' : d ? '' : ' s'}">${dueText(t)}</span>`}${del('tasks', t.id, t.title)}</div>`;
}
const seg = (items, cur) => `<div class="seg">${items.map(([h, t]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</div>`;
const goodsSeg = c => seg([['goods', '仕分け'], ['buy', '買う物'], ['box', '箱']], c);
const memoSeg = c => seg([['memo', 'メモ'], ['rooms', '内見'], ['cost', '費用']], c);
const sortDue = list => {
  const key = t => dueDate(t.due, S.dates) || '9999';
  return [...list].sort((a, b) => key(a).localeCompare(key(b)));
};
// 印を付けたものは欄のいちばん下へ。あとに付けたものほど下
const doneLast = (list, done = x => x.done) => [...list.filter(x => !done(x)), ...list.filter(done).sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0))];
const roomNow = () => find('rooms', ui.room) || S.rooms[S.rooms.length - 1];
const seenNow = () => (roomNow() || S).seen;
const foldName = (act, id, shut, title, n) => `<button class="fold" data-act="${act}" data-id="${id}" aria-expanded="${!shut}"><i>${shut ? '▶' : '▼'}</i>${title}<small class="n">${n}件</small></button>`;
const buyTotal = () => S.buys.filter(b => !b.done).reduce((n, b) => n + (b.price || 0), 0);

const HERO = `<svg viewBox="0 0 332 92" preserveAspectRatio="xMidYMax meet" aria-hidden="true"><path d="M-900 84h2200v8H-900z" fill="#b5d3c7"/><path d="M20 84V42l27-22 27 22v42z" fill="#fffaf0"/><path d="M12 47l35-30 35 30" fill="none" stroke="#a5532c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M40 60h15v24H40z" fill="#2c7560"/><circle cx="51.500" cy="73" r="1.500" fill="#fff"/><path d="M134 60h26v24h-26z" fill="#d3a16a"/><path d="M144 60h6v10h-6z" fill="#f0d5ae"/><path d="M163 66h22v18h-22z" fill="#c48f56"/><path d="M171 66h5v8h-5z" fill="#f0d5ae"/><path d="M139 42h20v18h-20z" fill="#c48f56"/><path d="M146 42h5v8h-5z" fill="#f0d5ae"/><path d="M238 84V36h70v48z" fill="#fffaf0"/><path d="M232 29h82v9h-82z" fill="#2c7560"/><path d="M247 47h15v13h-15zM284 47h15v13h-15z" fill="#a9cfe0"/><path d="M265 62h16v22h-16z" fill="#a5532c"/></svg>`;

const titleBar = t => `<div class="top"><h1>${t}</h1><button class="sortb" data-act="sort" aria-pressed="${ui.sort}">${ui.sort ? '並べ替えを終える' : '並べ替え'}</button></div>`;
const stageChips = () => [['all', 'すべて'], ...stageOptions()].map(([k, v]) => `<button data-act="cat" data-id="${k}" aria-pressed="${ui.stage === k}">${esc(v)}</button>`).join('');

/* ---------- 並べ替え ----------
   画面ごとに [見出し, 一覧の名前, 並べるもの] を返す。印を付けたものは欄の一番下に固定なので入れない */
const nameRows = (list, l) => l.map(x => [x.id, labelOf(list, x)]);
const SORTS = {
  tasks: () => ['やること', `<div class="chips">${stageChips()}</div>`, [
    ui.stage === 'all' && ['項目の順番', 'stages', S.stages.map(g => [g.id, g.head])],
    ...S.stages.filter(g => ui.stage === 'all' || ui.stage === g.id).map(g => [g.head, 'tasks', nameRows('tasks', S.tasks.filter(t => t.stage === g.id && t.status !== 'done'))])]],
  goods: () => ['荷物', goodsSeg('goods'), Object.keys(DEST).map(k => [DEST[k], 'items', nameRows('items', S.items.filter(i => i.dest === k && !i.done))])],
  buy: () => ['荷物', goodsSeg('buy'), [['欄の順番', 'groups', S.groups.map(g => [g.id, WHEN[g.id]])],
    ...S.groups.map(g => [WHEN[g.id], 'buys', nameRows('buys', S.buys.filter(b => b.when === g.id && !b.done))])]],
  box: () => ['荷物', goodsSeg('box'), [['箱の一覧', 'boxes', S.boxes.map(b => [b.id, `${b.no ?? '―'}番　${b.content || '中身はまだ'}`])]]],
  memo: () => ['メモ', memoSeg('memo'), [['メモの順番', 'memos', nameRows('memos', S.memos)], ...S.memos.map(m => [m.title, 'lines|' + m.id, m.text ? m.text.split('\n').map((l, i) => [i, l]) : []])]],
  rooms: () => ['メモ', memoSeg('rooms'), [['部屋の順番', 'rooms', nameRows('rooms', S.rooms)], ['内見で見る所', 'checks', nameRows('checks', S.checks.filter(c => !seenNow().includes(c.id)))]]],
  cost: () => ['メモ', memoSeg('cost'), [['費用の一覧', 'costs', nameRows('costs', S.costs)]]],
};
function sortView(v) {
  const [title, nav, groups] = SORTS[v](), l = groups.filter(g => g && g[2].length > 1);
  return `${titleBar(title)}${nav}${l.length ? '<p class="s">右の ≡ を押したまま、上か下へ動かします。</p>' : '<p class="empty">ここには、並べ替えるものがまだありません。2つ以上あると並べ替えられます。</p>'}
    ${l.map(([h, list, rows]) => `<section class="sec"><h2>${esc(h)}</h2><div data-sort="${list}">${rows.map(([id, name]) => `<div class="row" data-id="${id}"><span class="body"><b>${esc(name) || '(空の行)'}</b></span><button class="grip" aria-label="「${esc(name)}」を動かす。上下の矢印キーでも動かせます">≡</button></div>`).join('')}</div></section>`).join('')}`;
}
// 画面に並んだ順番を記録に移す。ほかの欄のものの位置は変えない
function saveOrder(box) {
  const ids = [...box.children].map(e => e.dataset.id), [list, memo] = box.dataset.sort.split('|');
  change(() => {
    if (memo) { const m = find('memos', memo), l = m.text.split('\n'); m.text = ids.map(i => l[i]).join('\n'); return; }
    const by = new Map(S[list].map(x => [x.id, x])), queue = ids.filter(i => by.has(i));
    S[list] = S[list].map(x => ids.includes(x.id) ? by.get(queue.shift()) : x);
  }, '並べ替え');
}
let drag = null;
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.grip');
  if (!grip || drag || e.button) return;
  const row = grip.closest('.row');
  drag = { row, box: row.parentNode, y: e.clientY, grab: e.clientY - row.getBoundingClientRect().top, id: e.pointerId, start: [...row.parentNode.children].indexOf(row) };
  row.classList.add('drag');
  // 指が画面の端にあるあいだは、画面も一緒に動かす
  drag.timer = setInterval(() => { const s = drag.y < 70 ? -9 : drag.y > innerHeight - 120 ? 9 : 0; if (s) { scrollBy(0, s); dragTo(); } }, 16);
});
// 指で持っている行はそのままにし、まわりの行をよける。持っている行を付け替えると、iPhoneで指の動きが途切れるため
function dragTo() {
  const { row, box, y, grab } = drag;
  row.style.transform = '';
  const mid = e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
  const at = y - grab + row.offsetHeight / 2;
  while (row.nextElementSibling && at > mid(row.nextElementSibling)) box.insertBefore(row.nextElementSibling, row);
  while (row.previousElementSibling && at < mid(row.previousElementSibling)) row.after(row.previousElementSibling);
  row.style.transform = `translateY(${y - grab - row.getBoundingClientRect().top}px)`;
}
document.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) { drag.y = e.clientY; dragTo(); } });
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, e => {
  if (!drag || e.pointerId !== drag.id) return;
  const { row, box, start, timer } = drag;
  clearInterval(timer); drag = null;
  if (type === 'pointerup' && [...box.children].indexOf(row) !== start) saveOrder(box); else render();
});
document.addEventListener('keydown', e => {
  const row = e.target.closest('.grip') && e.target.closest('.row');
  if (!row || drag || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const box = row.parentNode, other = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
  if (!other) return;
  if (e.key === 'ArrowUp') row.after(other); else row.before(other);
  const g = [...document.querySelectorAll('[data-sort]')].indexOf(box), i = [...box.children].indexOf(row);
  saveOrder(box);
  $('.grip', document.querySelectorAll('[data-sort]')[g].children[i]).focus();
});

/* ---------- 画面 ---------- */
const VIEWS = {
  home() {
    const mv = S.dates.move, n = mv && diffDays(today(), mv), cur = L.currentStage(S);
    const open = S.tasks.filter(t => t.status !== 'done');
    const soon = L.schedule(S).filter(e => diffDays(today(), e.date) <= 14 && (e.kind === 'limit' || e.date >= today())).slice(0, 4);
    const next = cur < 0 ? [] : open.filter(t => t.stage === S.stages[cur].id && t.status === 'todo').slice(0, 3);
    const wait = open.filter(t => t.status === 'wait');
    const st = S.status[0], late = backupLate();
    return `<div class="hero"><a class="gear" href="#settings">設定・控え</a><b>${!mv || n === 0 ? '引っ越しは' : n > 0 ? '引っ越しまで あと' : '引っ越しから'}</b>
      <strong>${!mv ? '未定' : n === 0 ? '今日' : `${Math.abs(n)}<span>日</span>`}</strong>
      <a class="dt" href="#dates">${mv ? `${jp(mv)}<u>${S.dates.moveTentative ? '仮の日付・' : ''}変える</u>` : '<u style="margin:0">引っ越し日を入れる</u>'}</a>${HERO}</div>
      <div class="step">${S.stages.map((g, i) => { const f = S.tasks.some(t => t.stage === g.id) && !open.some(t => t.stage === g.id); return `<button data-act="stage" data-id="${g.id}" class="${f ? 'f' : i === cur ? 'n' : ''}"><i>${f ? '✓' : ''}</i>${esc(g.name)}</button>`; }).join('')}</div>
      ${!mv ? `<a class="warn" href="#dates"><b class="w">まず、引っ越し日と退去日を入れてください</b><br>仮の日付でかまいません。入れると、届け出などの日付が自動で決まります。</a>` : S.dates.notice ? '' : `<a class="warn" href="#dates"><b class="w">解約予告の期間がまだ入っていません</b><br>契約書で「何か月前までに伝えるか」を見て入れると、解約を伝える期限が出ます。</a>`}
      ${late ? `<div class="warn stack"><p><b class="w">控えを${late}日間取っていません</b><br>スマホが壊れると、入れた内容が消えます。</p><button class="btn" data-act="backup">控えを書き出す</button></div>` : ''}
      <a class="find" href="#search">入れたものを探す</a>
      <section class="card green" data-act="status"><h2>今の状況${st ? `<small>${jp(st.date)}</small>` : ''}</h2><p class="pre">${st ? esc(st.text) : '<span class="s">まだ書いていません</span>'}</p><button class="link" data-act="status">今の状況を書く</button></section>
      ${soon.length ? `<section class="sec"><h2>日付が近いもの</h2>${soon.map(schedRow).join('')}</section>` : ''}
      <section class="sec"><h2>次にやること<button class="link" data-act="stage" data-id="all">全部見る</button></h2>${next.length ? next.map(taskRow).join('') : `<p class="empty">${cur < 0 ? '全部終わりました。おつかれさまでした。' : '今の段階は返事を待つだけです。'}</p>`}</section>
      ${wait.length ? `<section class="sec"><h2>返事を待っているもの</h2>${wait.map(taskRow).join('')}</section>` : ''}`;
  },
  tasks() {
    if (ui.stage !== 'all' && !find('stages', ui.stage)) ui.stage = 'all';
    const all = ui.stage === 'all', open = S.tasks.filter(t => t.status !== 'done');
    const hot = all ? sortDue(open.filter(t => near(dueDate(t.due, S.dates)))) : [];
    return `${titleBar('やること')}<small class="sub">${S.tasks.length}件のうち ${S.tasks.filter(t => t.status === 'done').length}件が済み</small>
      <div class="chips">${stageChips()}<button class="new" data-act="plus" data-id="stages" aria-expanded="${ui.add === 'stages'}">+ 項目を足す</button></div>
      ${adder('stages')}
      <button class="btn" data-act="newtask">+ 日付や説明もつけて足す</button>
      ${hot.length ? `<section class="sec hot"><h2>期限が近い</h2>${hot.map(taskRow).join('')}</section>` : ''}
      ${all ? `<button class="link" data-act="foldall">${S.stages.every(g => g.closed) ? '全部開く' : '全部閉じる'}</button>` : ''}
      ${S.stages.filter(g => all || g.id === ui.stage).map(g => {
        const l = open.filter(t => t.stage === g.id && !hot.includes(t));
        const rows = [...l, ...doneLast(S.tasks.filter(t => t.stage === g.id && t.status === 'done'), () => true)];
        const none = hot.some(t => t.stage === g.id) ? '残りは「期限が近い」にあります' : '右の + で足せます';
        // 1つだけに絞り込んでいるときは、いつも開いておく
        const shut = all && g.closed;
        const name = (all ? foldName('fold', g.id, shut, esc(g.head), l.length) : `${esc(g.head)}<small class="n">${l.length}件</small>`) + `<button class="fix" data-act="editstage" data-id="${g.id}">直す</button>`;
        return `<section class="sec">${head(name, 'tasks|' + g.id)}${shut ? '' : rows.map(taskRow).join('') || `<p class="s none">${none}</p>`}</section>`;
      }).join('')}`;
  },
  cal() {
    const m = ui.month || (ui.month = today().slice(0, 7)), list = L.schedule(S), first = m + '-01';
    const days = +L.addDays(L.addMonths(first, 1), -1).slice(8);
    const cells = Array.from({ length: days }, (_, i) => {
      const iso = `${m}-${String(i + 1).padStart(2, '0')}`, ev = list.filter(e => e.date === iso);
      return `<button data-act="day" data-id="${iso}" class="${iso === today() ? 'to' : ''}" aria-label="${jp(iso)} ${ev.map(e => esc(e.title)).join('、')}">${i + 1}<span class="mks">${['event', 'limit'].filter(k => ev.some(e => e.kind === k)).map(k => `<i class="mk ${k}"></i>`).join('')}</span></button>`;
    }).join('');
    const late = list.filter(e => e.date < today() && e.kind === 'limit'), rest = list.filter(e => e.date >= today());
    return `<div class="top"><h1>${+m.slice(0, 4)}年${+m.slice(5)}月</h1><div class="mnav"><button data-act="month" data-id="-1">前の月</button><button data-act="month" data-id="1">次の月</button></div></div>
      <div class="card cal">${[...'日月火水木金土'].map(d => `<div class="h">${d}</div>`).join('')}${'<div></div>'.repeat(L.weekday(first))}${cells}</div>
      <p class="s"><i class="mk"></i> 予定　　<i class="mk limit"></i> 期限　　日を押すと予定を足せます</p>
      ${late.length ? `<section class="sec hot"><h2>過ぎている期限</h2>${late.map(schedRow).join('')}</section>` : ''}
      <a class="btn o" href="#dates">引っ越し日と退去日を変える</a>
      <section class="sec">${head('このあとの日程', 'events')}${rest.length ? rest.map(schedRow).join('') : '<p class="empty">このあとの日程はありません。</p>'}</section>
      <button class="btn o" data-act="ics">スマホのカレンダー用に書き出す</button>
      <p class="s">書き出したあとに日付を変えたときは、もう一度書き出して入れ直してください。</p>`;
  },
  dates() {
    const v = ui.draft || (ui.draft = { ...S.dates });
    return `<h1>引っ越し日と退去日</h1><form id="dates" class="fields">
      <div class="card fields"><label class="f"><span>引っ越し日</span><input type="date" name="move" value="${v.move || ''}"></label><label class="c"><input type="checkbox" name="moveTentative"${v.moveTentative ? ' checked' : ''}>まだ仮の日付</label></div>
      <div class="card fields"><label class="f"><span>今の部屋の退去日</span><input type="date" name="leave" value="${v.leave || ''}"></label><label class="c"><input type="checkbox" name="leaveTentative"${v.leaveTentative ? ' checked' : ''}>まだ仮の日付</label></div>
      <label class="f"><span>解約は退去日の何か月前までに伝えるか</span><select name="notice">${[['', 'まだ調べていない'], [1, '1か月前'], [2, '2か月前'], [3, '3か月前']].map(([k, t]) => `<option value="${k}"${(v.notice || '') === k ? ' selected' : ''}>${t}</option>`).join('')}</select><small>今の部屋の契約書の「解約予告」の欄にあります</small></label>
      <div id="preview" class="stack"></div>
      <div class="acts"><button type="button" class="btn o" data-act="back">やめる</button><button class="btn">この日付にする</button></div></form>`;
  },
  goods() {
    const D = Object.entries(DEST);
    const list = doneLast(S.items.filter(i => i.dest === ui.dest)), bulky = S.items.filter(i => i.dest === 'trash' && i.bulky).length;
    return `${titleBar('荷物')}${goodsSeg('goods')}
      <div class="four">${D.map(([k, v]) => `<button data-act="dest" data-id="${k}" aria-pressed="${ui.dest === k}"><b>${S.items.filter(i => i.dest === k).length}</b>${v}</button>`).join('')}</div>
      <form class="quick" data-quick="items"><input name="name" placeholder="荷物の名前(例:本棚)" aria-label="荷物の名前" required><button class="btn">足す</button></form>
      ${list.length ? `<section class="sec">${list.map(i => `<div class="row${i.done ? ' done' : ''}">${box(i.done, 'packed', i.id, i.name + 'を済みにする')}<button class="body" data-act="edit" data-list="items" data-id="${i.id}"><b>${esc(i.name)}</b></button>${del('items', i.id, i.name)}</div>`).join('')}</section>` : `<p class="empty">${S.items.length ? 'ここに入っている荷物はありません。' : 'まず、本棚や冷蔵庫など大きな物から足してください。'}</p>`}
      ${bulky ? `<div class="warn"><b>捨てる物のうち、${bulky}件は粗大ごみ</b><br><small>回収日が決まったら「日程」に入れてください</small></div>` : ''}`;
  },
  buy() {
    const rest = S.buys.filter(b => !b.done), noPrice = rest.filter(b => b.price == null).length;
    return `${titleBar('荷物')}${goodsSeg('buy')}
      <div class="card top"><span>まだ買っていない物</span><b>${rest.length}点　約${yen(buyTotal())}</b></div>${noPrice ? `<p class="s" style="margin-top:6px">${noPrice}点は値段がまだ入っていません。</p>` : ''}
      ${S.groups.map(({ id: k }) => { const v = WHEN[k], l = doneLast(S.buys.filter(b => b.when === k)), shut = S.folded[k]; return `<section class="sec">${head(foldName('foldbuy', k, shut, v, l.filter(b => !b.done).length), 'buys|' + k)}${shut ? '' : l.map(b => `<div class="row${b.done ? ' done' : ''}">${box(b.done, 'bought', b.id, b.name + 'を買った')}<button class="body" data-act="edit" data-list="buys" data-id="${b.id}"><b>${esc(b.name)}</b>${b.note ? `<small>${esc(b.note)}</small>` : ''}</button><span class="d s">${b.price == null ? '' : yen(b.price)}</span>${del('buys', b.id, b.name)}</div>`).join('') || '<p class="s none">右の + で足せます</p>'}</section>`; }).join('')}`;
  },
  box() {
    return `${titleBar('荷物')}${goodsSeg('box')}
      <section class="sec">${head('箱の一覧', 'boxes')}${S.boxes.map(b => `<div class="row"><b class="no">${b.no ?? '―'}</b><button class="body" data-act="edit" data-list="boxes" data-id="${b.id}"><b>${esc(b.content) || '中身はまだ書いていません'}</b>${b.room ? `<small>${esc(b.room)}</small>` : ''}</button>${b.first ? '<span class="tag g">すぐ開ける</span>' : ''}${b.size ? `<span class="tag">${esc(b.size)}サイズ</span>` : ''}${del('boxes', b.id, labelOf('boxes', b))}</div>`).join('') || '<p class="s none">右の + で箱を足せます。箱に同じ番号を書いておくと、新居で探さずに済みます。</p>'}</section>`;
  },
  memo() {
    const st = S.status;
    const line = (m, l, i) => /^[☐☑]/.test(l) ? `<button class="l${l[0] === '☑' ? ' ticked' : ''}" data-act="line" data-id="${m.id}" data-v="${i}" aria-pressed="${l[0] === '☑'}">${esc(l)}</button>` : `<span class="l">${esc(l) || '&nbsp;'}</span>`;
    return `${titleBar('メモ')}${memoSeg('memo')}
      <section class="card green" data-act="status"><h2>今の状況${st[0] ? `<small>${jp(st[0].date)}</small>` : ''}</h2><p class="pre">${st[0] ? esc(st[0].text) : '<span class="s">まだ書いていません</span>'}</p><button class="link" data-act="status">今の状況を書く</button></section>
      ${st.length > 1 ? `<details class="card"><summary class="link">前の状況を見る(${st.length - 1}件)</summary>${st.slice(1).map((x, i) => `<div class="row"><span class="body"><small>${jp(x.date)}</small><span class="pre">${esc(x.text)}</span></span><button class="x" data-act="delstatus" data-id="${i + 1}" aria-label="この状況を消す" title="消す">×</button></div>`).join('')}</details>` : ''}
      <section class="sec">${head('メモの一覧', 'memos')}<div class="memos">${S.memos.map(m => `<div class="memo ${m.color}"><button class="body" data-act="edit" data-list="memos" data-id="${m.id}">${esc(m.title)}</button>${m.text ? m.text.split('\n').map((l, i) => line(m, l, i)).join('') : ''}${del('memos', m.id, m.title)}</div>`).join('')}</div></section>`;
  },
  rooms() {
    const room = roomNow(), seen = seenNow();
    const checks = [...S.checks.filter(c => !seen.includes(c.id)), ...seen.map(id => find('checks', id)).filter(Boolean)];
    const R = S.rooms;
    const v = (x, f) => x == null || x === '' ? '<span class="s">―</span>' : f(x);
    const ROWS = [['家賃', 'rent', x => `<b>${yen(x)}</b>`], ['初期費用', 'initial', yen], ['駅から', 'walk', x => `徒歩${x}分`], ['窓', 'window', esc],
      ['冷蔵庫置き場', 'fridge', x => `<span class="${S.fridge && x < S.fridge ? 'w' : ''}">幅${x}cm</span>`], ['洗濯機置き場', 'washer', esc], ['玄関の幅', 'door', esc], ['音・におい', 'noise', esc], ['感想', 'note', x => `<span class="pre">${esc(x)}</span>`]];
    const bad = R.filter(r => S.fridge && r.fridge != null && r.fridge < S.fridge);
    return `${titleBar('メモ')}${memoSeg('rooms')}<button class="btn" data-act="add" data-list="rooms">+ 部屋を足す</button>
      ${R.length ? `<div class="card scroll"><table><tr><td></td>${R.map(r => `<th><button data-act="edit" data-list="rooms" data-id="${r.id}">${esc(r.name)}</button>${del('rooms', r.id, r.name)}<br>${r.chosen ? '<span class="tag g">ここに決めた</span>' : ''}</th>`).join('')}</tr>
        ${ROWS.map(([t, k, f]) => `<tr><td>${t}</td>${R.map(r => `<td data-act="edit" data-list="rooms" data-id="${r.id}">${v(r[k], f)}</td>`).join('')}</tr>`).join('')}
        <tr><td>見た所</td>${R.map(r => `<td>${S.checks.filter(c => r.seen.includes(c.id)).length} / ${S.checks.length}</td>`).join('')}</tr>
        <tr><td>写真</td>${R.map(r => `<td><div class="ph">${r.photos.filter(p => photos.has(p)).map(p => `<button data-act="photo" data-id="${r.id}" data-v="${p}" aria-label="写真を大きく見る"><img src="${photos.get(p)}" alt=""></button>`).join('')}</div><button class="link" data-act="addphoto" data-id="${r.id}">写真を足す</button></td>`).join('')}</tr>
        <tr><td></td>${R.map(r => `<td><button class="link" data-act="edit" data-list="rooms" data-id="${r.id}">直す</button></td>`).join('')}</tr></table></div>` : '<p class="empty">見た部屋を足すと、家賃や寸法を並べて比べられます。</p>'}
      ${bad.length ? `<div class="warn"><b class="w">今の冷蔵庫が入らない部屋:${bad.map(r => esc(r.name)).join('、')}</b></div>` : ''}
      <label class="f"><span>今の冷蔵庫の幅(cm)</span><input type="number" min="0" step="any" data-fridge value="${S.fridge ?? ''}"><small>入れておくと、置き場に入らない部屋を知らせます</small></label>
      <section class="sec">${head('内見で見る所', 'checks')}
        ${room ? `<div class="chips which">${S.rooms.map(r => `<button data-act="room" data-id="${r.id}" aria-pressed="${r === room}">${esc(r.name)}</button>`).join('')}</div>` : ''}
        ${checks.map(c => { const on = seen.includes(c.id); return `<div class="row${on ? ' done' : ''}">${box(on, 'seen', c.id, c.name + 'を見た')}<button class="body" data-act="edit" data-list="checks" data-id="${c.id}"><b>${esc(c.name)}</b>${c.note ? `<small>${esc(c.note)}</small>` : ''}</button>${del('checks', c.id, c.name)}</div>`; }).join('')}</section>`;
  },
  cost() {
    const chosen = S.rooms.find(r => r.chosen && r.initial != null), b = buyTotal();
    const auto = [chosen && [`初期費用(${chosen.name})`, chosen.initial, 'rooms'], b && ['まだ買っていない物', b, 'buy']].filter(Boolean);
    const sum = [...auto.map(a => a[1]), ...S.costs.map(c => c.amount || 0)].reduce((x, y) => x + y, 0);
    return `${titleBar('メモ')}${memoSeg('cost')}<div class="card top"><span>合計</span><b style="font-size:24px">${yen(sum)}</b></div>
      <section class="sec">${head('費用の一覧', 'costs')}${auto.map(([t, n, h]) => `<a class="row" href="#${h}"><span class="body"><b>${esc(t)}</b><small>自動で入ります</small></span><span class="d">${yen(n)}</span></a>`).join('')}${S.costs.map(c => `<div class="row"><button class="body" data-act="edit" data-list="costs" data-id="${c.id}"><b>${esc(c.name)}</b></button><span class="d${c.amount == null ? ' s' : ''}">${c.amount == null ? '金額はまだ' : yen(c.amount)}</span>${del('costs', c.id, c.name)}</div>`).join('')}</section>
      ${auto.length ? '' : '<p class="s">「ここに決めた」部屋の初期費用と、買う物の値段は自動で足されます。</p>'}`;
  },
  search() {
    return `<h1>探す</h1><input type="search" data-q placeholder="例:カーテン" aria-label="探す言葉" value="${esc(ui.q)}"><div id="hits">${hits()}</div>`;
  },
  settings() {
    const b = backupInfo();
    return `<h1>設定・控え</h1><section class="card stack"><h2>控え</h2><p>記録はこの端末のこのブラウザの中だけにあります。控えを書き出しておくと、消えたときや別の端末に移すときに読み込めます。写真も入ります。</p>
      <p><b>${b && b.made ? `最後に取った日 ${jp(b.from)}` : 'まだ控えを取っていません'}</b></p>
      <p class="s">iPhoneでは、次の画面で「"ファイル"に保存」を選びます。iCloud Driveに入れると、iPhoneが壊れても残ります。</p>
      <button class="btn" data-act="backup">控えを書き出す</button><button class="btn o" data-act="restore">控えを読み込む</button></section>
      <section class="card stack"><h2>元に戻す</h2>${past.length ? `<p>最後の変更:${esc(past[past.length - 1].msg)}</p><button class="btn o" data-act="undo">1つ前に戻す</button>` : '<p>まちがえて消したときなどに、1つずつ戻せます。アプリを開き直すと戻せなくなります。今は戻せる変更がありません。</p>'}</section>
      <section class="card stack"><h2>最初の状態に戻す</h2><p>試しに入れたものを全部消して、最初からやり直します。</p><button class="btn red" data-act="reset">全部消して最初に戻す</button></section>`;
  },
};
// 探す先の表 [一覧, 見出し, 探す文字, 下に出す文字]
const PLACES = [
  ['tasks', 'やること', t => [t.title, t.note, t.memo, ...Object.values(t.contact || {})], t => t.memo || t.note],
  ['events', '予定', e => [e.title, e.note], e => jp(e.date)],
  ['items', '荷物', i => [i.name, i.size, i.note], i => [i.size, i.note].filter(Boolean).join('　')],
  ['boxes', '箱', b => [b.content, b.room, `箱${b.no ?? ''}`], b => `${b.no ?? '―'}番の箱${b.room ? '　' + b.room : ''}`],
  ['buys', '買う物', b => [b.name, b.note], b => b.note],
  ['memos', 'メモ', m => [m.title, m.text], m => m.text],
  ['rooms', '内見した部屋', r => [r.name, r.window, r.washer, r.door, r.noise, r.note], r => r.note],
  ['costs', '費用', c => [c.name], c => c.amount == null ? '' : yen(c.amount)],
];
// 全角と半角、大文字と小文字、カタカナとひらがなの違いは気にしない
const plain = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
function hits() {
  const words = plain(ui.q).split(/\s+/).filter(Boolean);
  if (!words.length) return '<p class="empty">やること、予定、荷物、箱、買う物、メモ、部屋、費用をまとめて探します。</p>';
  const match = texts => { const all = texts.map(plain).join('\n'); return words.every(w => all.includes(w)); };
  const found = PLACES.map(([list, name, texts, sub]) => {
    const l = S[list].filter(x => match(texts(x)));
    return l.length ? `<section class="sec"><h2>${name}<small>${l.length}件</small></h2>${l.map(x => `<div class="row"><button class="body" data-act="${list === 'tasks' ? 'opentask' : 'edit'}" data-list="${list}" data-id="${x.id}"><b>${esc(labelOf(list, x))}</b><small>${esc(String(sub(x) ?? '').slice(0, 200))}</small></button>${list === 'tasks' && x.status === 'done' ? '<span class="tag g">済み</span>' : ''}</div>`).join('')}</section>` : '';
  }).join('');
  const st = S.status.filter(x => match([x.text]));
  return (found + (st.length ? `<section class="sec"><h2>今の状況<small>${st.length}件</small></h2>${st.map(x => `<a class="row" href="#memo"><span class="body"><small>${jp(x.date)}</small><b>${esc(x.text)}</b></span></a>`).join('')}</section>` : '')) || '<p class="empty">見つかりませんでした。短い言葉でも試してください。</p>';
}
function schedRow(e) {
  const hot = e.kind === 'limit' && near(e.date);
  const body = `<i class="mk ${e.kind}"></i><span class="body"><b>${esc(e.title)}${e.tentative ? '<small style="display:inline">(仮)</small>' : ''}</b><small>${[e.time, e.note].filter(Boolean).map(esc).join('　') || left(e.date)}</small></span><span class="d${hot ? ' w' : ''}">${jp(e.date)}${e.kind === 'limit' ? (e.soft ? 'ごろ' : 'まで') : ''}</span>`;
  const [kind, id] = e.link.split('/');
  if (kind === 'dates') return `<a class="row" href="#dates">${body}</a>`;
  return `<div class="row"><button class="body wide" data-act="${kind === 'event' ? 'edit' : 'opentask'}" data-list="events" data-id="${id}">${body}</button>${kind === 'event' ? del('events', id, e.title) : ''}</div>`;
}
const PARENT = { home: 0, search: 0, settings: 0, tasks: 1, cal: 2, dates: 2, goods: 3, buy: 3, box: 3, memo: 4, rooms: 4, cost: 4 };
const TABS = [['home', 'ホーム', 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6'], ['tasks', 'やること', 'M4 6l2 2 3-4M4 15l2 2 3-4M13 6h8M13 15h8'], ['cal', '日程', 'M4 5h16v16H4zM4 10h16M8 2v5M16 2v5'], ['goods', '荷物', 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10'], ['memo', 'メモ', 'M5 3h10l4 4v14H5zM9 10h6M9 14h6']];
const route = () => { const v = location.hash.slice(1); return Object.hasOwn(VIEWS, v) ? v : 'home'; };
function render() {
  const v = route(), a = document.activeElement, m = $('#app');
  const had = a && m.contains(a) && a.dataset.act ? `[data-act="${a.dataset.act}"][data-id="${a.dataset.id || ''}"]` : null;
  if (v !== 'dates') ui.draft = null;
  m.innerHTML = ui.sort && SORTS[v] ? sortView(v) : VIEWS[v]();
  const f = $('.adder', m);
  if (f) for (const k in ui.addVals) f.elements[k].value = ui.addVals[k];
  $('#tabs').innerHTML = TABS.map(([h, t, p], i) => `<a href="#${h}"${PARENT[v] === i ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>${t}</a>`).join('');
  if (v === 'dates') preview();
  if (had) $(had, m)?.focus({ preventScroll: true });
}
function preview() {
  const f = $('#dates').elements;
  const v = ui.draft = { move: f.move.value || null, leave: f.leave.value || null, notice: +f.notice.value || null, moveTentative: f.moveTentative.checked, leaveTentative: f.leaveTentative.checked };
  const all = L.shifts(S.tasks, S.dates, v), moved = all.filter(x => x.before !== x.after), stay = all.filter(x => x.before === x.after);
  const rows = (l, f) => l.map(x => `<div class="row"><span class="body"><b>${esc(x.title)}</b></span><span class="d">${f(x)}</span></div>`).join('');
  const d = x => x ? jp(x) : 'なし';
  $('#preview').innerHTML = L.dateWarnings(v, today()).map(w => `<div class="warn w">${esc(w)}</div>`).join('') +
    (moved.length ? `<section><h2>一緒に変わる日程</h2>${rows(moved, x => `${d(x.before)}<span class="ar">→</span><b>${d(x.after)}</b>`)}</section>` : '') +
    (stay.length ? `<section><h2>変わらない日程</h2>${rows(stay, x => d(x.after))}</section>` : '');
}

/* ---------- 操作 ---------- */
function download(name, text, type) {
  // スマホでは共有の画面を出し、「ファイルに保存」などを選べるようにする
  const file = new File([text], name, { type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    return navigator.share({ files: [file] }).then(() => true, e => { if (e.name !== 'AbortError') toast('書き出せませんでした'); return false; });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return Promise.resolve(true);
}
const adderFocus = () => { const f = $('.adder'); if (f) { f.scrollIntoView({ block: 'nearest' }); f.elements[0].focus(); } };
const mark = (t, v) => { t.status = v; t.doneAt = v === 'done' ? Date.now() : 0; };
const tick = (list, id) => change(() => { const x = find(list, id); x.done = !x.done; x.doneAt = x.done ? Date.now() : 0; });
const ACT = {
  sort: () => { ui.sort = !ui.sort; ui.add = null; render(); scrollTo(0, 0); },
  check: d => change(() => { const t = find('tasks', d.id); mark(t, t.status === 'done' ? 'todo' : 'done'); }),
  opentask: d => openTask(d.id),
  tstatus: d => { keepTask(); mark(find('tasks', d.id), d.v); save(); render(); const y = $('#dlg').scrollTop; openTask(d.id); $('#dlg').scrollTop = y; },
  deltask: d => { $('#dlg').close(); remove('tasks', d.id); },
  close: () => leaveDialog(),
  del: d => remove(d.list, d.id),
  delstatus: d => change(() => S.status.splice(d.id, 1), '前の状況を消しました'),
  fold: d => { const g = find('stages', d.id); g.closed = !g.closed; if (g.closed && ui.add === 'tasks|' + g.id) ui.add = null; save(); render(); },
  foldall: () => { const shut = !S.stages.every(g => g.closed); S.stages.forEach(g => { g.closed = shut; }); if (shut) ui.add = null; save(); render(); },
  plus: d => { const w = d.id.startsWith('buys|') && d.id.slice(5); if (w && S.folded[w]) { S.folded[w] = false; save(); } const g = d.id.startsWith('tasks|') && find('stages', d.id.slice(6)); if (g && g.closed) { g.closed = false; save(); } ui.add = ui.add === d.id ? null : d.id; ui.addVals = {}; render(); adderFocus(); },
  editstage: d => editStage(d.id),
  cat: d => { ui.stage = d.id; ui.add = null; render(); },
  stage: d => { ui.stage = d.id; location.hash = 'tasks'; },
  newtask: () => addTask(),
  add: d => edit(d.list), edit: d => edit(d.list, d.id),
  month: d => { ui.month = L.addMonths(ui.month + '-01', +d.id).slice(0, 7); render(); },
  day: d => edit('events', null, { date: d.id }),
  room: d => { ui.room = d.id; render(); },
  seen: d => change(() => { const l = seenNow(), i = l.indexOf(d.id); if (i < 0) l.push(d.id); else l.splice(i, 1); }),
  dest: d => { ui.dest = d.id; render(); },
  bought: d => tick('buys', d.id),
  packed: d => tick('items', d.id),
  foldbuy: d => { S.folded[d.id] = !S.folded[d.id]; if (S.folded[d.id] && ui.add === 'buys|' + d.id) ui.add = null; save(); render(); },
  undo: () => { S = JSON.parse(past.pop().before); save(); render(); },
  line: d => change(() => { const m = find('memos', d.id), l = m.text.split('\n'); l[d.v] = (l[d.v][0] === '☐' ? '☑' : '☐') + l[d.v].slice(1); m.text = l.join('\n'); }),
  status: () => openForm({ title: '今の状況', fields: [{ k: 'text', label: '今どうなっているか、次に何をするか', type: 'area', req: 1 }], onSave: v => change(() => S.status.unshift({ date: today(), text: v.text }), '今の状況を書きました') }),
  back: () => { ui.draft = null; location.hash = 'home'; },
  ics: () => { download('引っ越しの日程.ics', L.toICS(S), 'text/calendar'); },
  addphoto: d => pickFile('image/*', true, f => addPhotos(d.id, f)),
  photo: d => { const g = $('#dlg'); g.innerHTML = `<img class="big" src="${photos.get(d.v)}" alt="部屋の写真"><div class="acts"><button class="btn o" data-x>閉じる</button><button class="btn red" style="grid-column:auto" data-del>消す</button></div>`; $('[data-x]', g).onclick = () => g.close(); $('[data-del]', g).onclick = () => { g.close(); change(() => { const r = find('rooms', d.id); r.photos = r.photos.filter(p => p !== d.v); }, '写真を消しました'); }; g.showModal(); },
  backup: () => { const used = new Set(S.rooms.flatMap(r => r.photos)); return download(`引っ越しの控え_${today()}.json`, JSON.stringify({ app: KEY, state: S, photos: [...photos].filter(([k]) => used.has(k)) }), 'application/json').then(ok => {
    if (!ok) return; // 途中でやめたときは、取ったことにしない
    localStorage.setItem(BACKUP, JSON.stringify({ from: today(), made: true, dirty: false }));
    render();
  }); },
  restore: () => pickFile('.json,application/json', false, async ([f]) => {
    let b;
    try { b = JSON.parse(await f.text()); } catch (e) { b = null; }
    try { L.migrate(b.state); } catch (e) { b = null; }
    if (!b || b.app !== KEY || !Array.isArray(b.photos)) return toast('このアプリの控えではないようです');
    openForm({ title: '今の記録を控えの内容に置き換えますか', fields: [], saveLabel: '置き換える', onSave: async () => {
      try { await tx('readwrite', st => b.photos.forEach(([k, v]) => st.put(v, k))); } catch (e) { return toast('写真を保存できなかったので、読み込みをやめました'); }
      b.photos.forEach(([k, v]) => photos.set(k, v));
      change(() => { S = b.state; }, '控えを読み込みました');
    } });
  }),
  reset: () => openForm({ title: '入れたものを全部消しますか', fields: [], saveLabel: '全部消す', onSave: () => change(() => { S = L.initial(); }, '最初の状態に戻しました') }),
};
document.addEventListener('click', e => { const b = e.target.closest('#app [data-act], #dlg [data-act]') || $('.body[data-act]', e.target.closest('#app .row, #app .memo') || document.createElement('i')); if (b) ACT[b.dataset.act](b.dataset); });
document.addEventListener('input', e => {
  const t = e.target, f = t.closest('.adder');
  if (t.closest('#dates')) preview();
  else if (t.closest('#dlg [data-task]')) taskInput(t);
  else if ('q' in t.dataset) { ui.q = t.value; $('#hits').innerHTML = hits(); }
  else if (f) ui.addVals[t.name] = t.value;
});
document.addEventListener('change', e => { if ('fridge' in e.target.dataset) change(() => { S.fridge = e.target.value === '' ? null : Number(e.target.value); }); });
document.addEventListener('submit', e => {
  if (e.target.id === 'dates') { e.preventDefault(); const v = ui.draft; change(() => { S.dates = v; }, '日付を変えました'); location.hash = 'home'; }
  if (e.target.dataset.add) {
    e.preventDefault();
    const [list, to] = e.target.dataset.add.split('|'), id = uid();
    const v = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, x.trim()]));
    if ([...e.target.elements].some(x => x.required && !x.value.trim())) return;
    ui.addVals = {};
    if (list === 'stages') { ui.stage = 'all'; ui.add = 'tasks|' + id; } // 項目を作ったら、そのまま中身を書ける
    change(() => S[list].push({ ...ADD[list].make(v, to), id }), `「${labelOf(list, v) || v.head || '箱'}」を足しました`);
    adderFocus();
  }
  if (e.target.dataset.quick) { e.preventDefault(); const name = e.target.elements.name.value.trim(); if (name) { change(() => S.items.push({ id: uid(), name, size: '', note: '', dest: ui.dest, bulky: false })); $('[data-quick] input').focus(); } }
});
addEventListener('hashchange', () => { ui.add = null; ui.sort = false; render(); scrollTo(0, 0); });
// 別のタブで変えたときも同じ内容にそろえる
addEventListener('storage', e => { if (e.key === KEY && !drag) { past.length = 0; S = load(); render(); } });
render();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
loadPhotos().then(() => { if (route() === 'rooms') render(); }, () => {});
