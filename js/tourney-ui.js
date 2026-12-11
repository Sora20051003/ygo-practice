// 大会の画面（「対戦」タブ）。計算は tourney.js、通信は tourney-net.js。
// ・「🏆 大会」欄：大会を作る・大会コードで参加・参加した大会の一覧
// ・大会の画面：受付中は参加者の一覧と開始。開催中は自分の次の試合・総当たりの表と順位・トーナメント表
// ・全自動：自分の試合の「対戦する」を押すと、試合ごとに決まった部屋で対戦し、終わると結果が自動で記録される
// ・手動：主催者が試合の結果を入力する（全自動でも主催者は結果を直せる）

const Tourney = {
  view: null,          // 見ている大会コード
  info: null,          // 大会の情報
  entries: new Map(),  // uid → { name, at }（受付中の申し込み）
  results: {},         // 試合ID → 結果
  gone: false,         // 主催者が大会を消した
  renderTimer: null,
  playing: false,      // 対戦の部屋を開いている途中
};
const myTourneys = () => store.get('ygo.tourneys', []);
function rememberTourney(code, name) {
  const list = myTourneys().filter(x => x.code !== code);
  list.unshift({ code, name, at: Date.now() });
  store.set('ygo.tourneys', list.slice(0, 20));
}
function forgetTourney(code) { store.set('ygo.tourneys', myTourneys().filter(x => x.code !== code)); }
const isTourneyOwner = () => !!(Tourney.info && Tourney.info.owner === duelMe().uid);

// ---------- 開く・閉じる ----------
async function openTourney(code) {
  code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) { toast('大会コードは6文字です'); return; }
  Object.assign(Tourney, { view: code, info: null, entries: new Map(), results: {}, gone: false });
  renderDuelLobby();
  try {
    await tourneyWatch(code, { info: onTourneyInfo, entry: onTourneyEntry, result: onTourneyResult });
  } catch (e) { toast('大会に接続できませんでした：' + e.message); }
  // 少し待っても情報が届かなければ、ない大会
  setTimeout(() => { if (Tourney.view === code && !Tourney.info) { Tourney.gone = true; scheduleTourneyRender(); } }, 4000);
}
function closeTourney() {
  tourneyUnwatch();
  Object.assign(Tourney, { view: null, info: null, entries: new Map(), results: {}, gone: false });
  renderDuelLobby();
}
function onTourneyInfo(v) {
  if (!v) { Tourney.info = null; Tourney.gone = true; scheduleTourneyRender(); return; }
  Tourney.info = v; Tourney.gone = false;
  rememberTourney(v.code, v.name);
  scheduleTourneyRender();
}
function onTourneyEntry(uid, v) {
  if (v) Tourney.entries.set(uid, v); else Tourney.entries.delete(uid);
  scheduleTourneyRender();
}
function onTourneyResult(id, v) {
  if (!v) delete Tourney.results[id];
  else if (Tourney.info && Tourney.info.status === 'running' && !resultAllowed(Tourney.info, Tourney.results, id, v)) return;   // その試合と関係ない人が書いた結果は使わない
  else Tourney.results[id] = v;
  scheduleTourneyRender();
}
// 届くたびに描き直すと重いので、まとめて描く
function scheduleTourneyRender() {
  if (Tourney.renderTimer) return;
  Tourney.renderTimer = setTimeout(() => { Tourney.renderTimer = null; if (!Duel.code) renderDuelLobby(); }, 120);
}

// ---------- 対戦タブの「🏆 大会」欄 ----------
function tourneyLobbyPanel() {
  const codeIn = el('input', { type: 'text', placeholder: '例：AB3CDE', maxlength: 8, class: 'room-input', autocomplete: 'off' });
  codeIn.addEventListener('keydown', e => { if (e.key === 'Enter') openTourney(codeIn.value); });
  const mine = myTourneys();
  return el('div', { class: 'panel duel-card' },
    el('h2', { text: '🏆 大会' }),
    el('p', { class: 'muted small-note', text: `総当たりかトーナメントで、${TOURNEY_MAX}人まで。全自動なら組み合わせ・対戦の部屋・勝ち負けの記録まで自動で進みます。` }),
    el('button', { class: 'btn primary', text: '＋ 大会を作る', onclick: openCreateTourney }),
    el('div', { class: 'row' }, codeIn, el('button', { class: 'btn', text: '大会コードで開く', onclick: () => openTourney(codeIn.value) })),
    mine.length ? el('div', { class: 'stack' }, el('h3', { text: '参加した大会' }),
      mine.map(x => el('div', { class: 'row tourney-mine' },
        el('button', { class: 'btn small', text: `${x.name || '大会'}（${x.code}）`, onclick: () => openTourney(x.code) }),
        el('button', { class: 'btn small', text: '一覧から消す', onclick: () => { forgetTourney(x.code); renderDuelLobby(); } })))) : null);
}

// ---------- 大会のルール（通常の対戦の部屋と同じ項目。大会の全試合をこのルールで固定する） ----------
function defaultTourneyRules() {
  return { reg: { fmt: 'ocg', reg: 'latest' }, rule: 'mr5', speed: '', errata: 'post', timeLimit: typeof timeLimit === 'function' ? timeLimit() : 0, matchTime: false };
}
// 禁止・制限の選択肢（各形式の最新・過去のリスト、自分のオリジナル、制限なし）
function regSelectFor(c) {
  const sel = el('select', { class: 'full' });
  const today = new Date().toISOString().slice(0, 10);
  for (const fmt of Object.keys(FORMATS)) {
    const f = FORMATS[fmt], g = el('optgroup', { label: f.label });
    g.append(el('option', { value: `${fmt}|latest`, text: regLabel({ fmt, reg: 'latest' }) }));
    const latest = DB.banlists[fmt] && DB.banlists[fmt].date;
    for (const d of (DB.regDates[fmt] || []).filter(d => d !== latest && d <= today)) g.append(el('option', { value: `${fmt}|${d}`, text: `${f.label}・${d.replace(/-/g, '/')}〜（過去のリスト）` }));
    sel.append(g);
  }
  const mine = customRegs();
  if (mine.length) {
    const g = el('optgroup', { label: 'オリジナル（中身を参加者と共有します）' });
    for (const cr of mine) g.append(el('option', { value: 'custom|' + cr.id, text: `★ ${cr.name}` }));
    sel.append(g);
  }
  sel.append(el('option', { value: 'ocg|none', text: regLabel({ reg: 'none' }) }));
  sel.value = c.reg.reg === 'none' ? 'ocg|none' : c.reg.reg === 'custom' ? 'custom|' + c.reg.custom.id : `${c.reg.fmt}|${c.reg.reg}`;
  sel.addEventListener('change', () => {
    const [a, b] = sel.value.split('|'), cutoff = c.reg.cutoff || null;
    if (a !== 'custom') { c.reg = { fmt: a, reg: b, cutoff }; return; }
    const cr = customReg(b);
    if (cr) c.reg = { fmt: cr.base ? cr.base.fmt : 'ocg', reg: 'custom', custom: { id: cr.id, name: cr.name, base: cr.base || null, overrides: cr.overrides || {} }, cutoff };
  });
  return sel;
}
function tourneyRulesForm(c) {
  const pick = (map, key, labelOf) => {
    const sel = el('select', { class: 'full' }, Object.entries(map).map(([k, v]) => el('option', { value: k, text: labelOf(v), selected: k === c[key] })));
    sel.addEventListener('change', () => { c[key] = sel.value; });
    return sel;
  };
  const cut = el('input', { type: 'date', class: 'cutoff-input', value: c.reg.cutoff || '' });
  cut.addEventListener('change', () => { c.reg = { ...c.reg, cutoff: cut.value || null }; });
  const timeText = el('b', { text: timeLabel(c.timeLimit) });
  const range = el('input', { type: 'range', min: 30, max: 930, step: 30, value: c.timeLimit || 930, class: 'full' });
  range.addEventListener('input', () => { c.timeLimit = +range.value > 900 ? 0 : +range.value; timeText.textContent = timeLabel(c.timeLimit); });
  const matchTime = el('input', { type: 'checkbox', checked: !!c.matchTime, onchange: e => { c.matchTime = e.target.checked; } });
  return el('details', { class: 'duel-more tourney-rules', open: true }, el('summary', { text: 'ルール（全試合このルールで対戦します）' }),
    el('div', { class: 'stack' },
      el('label', { class: 'auth-field' }, '禁止・制限', regSelectFor(c)),
      el('div', { class: 'row wrap' }, el('span', { class: 'muted', text: '発売日の区切り' }), cut, el('span', { class: 'muted small-note', text: 'この日までに発売されたカードだけ（空欄＝区切りなし）' })),
      el('label', { class: 'auth-field' }, 'ルール（マスタールール）', pick(MASTER_RULES, 'rule', x => x.label)),
      el('label', { class: 'auth-field' }, 'デュエルの種類', pick(SPEED_MODES, 'speed', x => x)),
      el('label', { class: 'auth-field' }, 'エラッタのあったカード', pick(ERRATA_MODES, 'errata', x => x)),
      el('div', { class: 'duel-time' }, el('label', { class: 'muted' }, '1人ずつの持ち時間：', timeText), range,
        el('p', { class: 'muted small-note', text: '自分のターンの間だけ減ります。なくなったら負けです。右端は無限（時間制限なし）。' })),
      el('label', { class: 'check' }, matchTime, ' マッチ戦のときは「OCGマッチ戦」（1マッチ40分）にする')));
}
// 大会のルールの説明（大会の画面に出す）
function tourneyRulesText(t) {
  const rule = MASTER_RULES[t.rule] ? t.rule : 'mr5', speed = SPEED_MODES[t.speed] ? t.speed : '';
  const reg = t.reg || { fmt: 'ocg', reg: 'latest' };
  const time = t.match && t.matchTime ? 'OCGマッチ戦（1マッチ40分）' : `持ち時間 ${timeLabel(t.timeLimit || 0)}`;
  return [MASTER_RULES[rule].label, SPEED_MODES[speed], regLabel(reg) + (reg.cutoff ? `・${reg.cutoff.replace(/-/g, '/')}までに発売` : ''),
    `エラッタ：${ERRATA_MODES[t.errata === 'pre' ? 'pre' : 'post']}`, time].filter(Boolean).join('・');
}
// 試合の部屋に入れる設定（前の版で作った大会は、決めていない項目を入れない＝部屋の初期値のまま）
function tourneyRoomPatch(t) {
  const p = { match: !!t.match, matchTime: !!(t.match && t.matchTime), reg: t.reg };
  for (const k of ['rule', 'speed', 'errata', 'timeLimit']) if (t[k] !== undefined) p[k] = t[k];
  return p;
}

// ---------- 大会を作る ----------
function openCreateTourney() {
  const me = duelMe();
  const nameIn = el('input', { type: 'text', class: 'full', maxlength: 30, value: `${me.name}の大会` });
  const choice = { format: 'se', progress: 'auto', match: false, join: true, ...defaultTourneyRules() };
  const seg = (key, opts) => {
    const box = el('div', { class: 'seg full' });
    const draw = () => { box.innerHTML = ''; for (const [v, t] of opts) box.append(el('button', { type: 'button', class: choice[key] === v ? 'on' : '', text: t, onclick: () => { choice[key] = v; draw(); } })); };
    draw();
    return box;
  };
  const joinBox = el('input', { type: 'checkbox', checked: true });
  const body = el('div', { class: 'stack' },
    el('label', { class: 'auth-field' }, '大会の名前', nameIn),
    el('div', null, el('label', { class: 'muted', text: '形式' }), seg('format', [['se', 'トーナメント'], ['rr', '総当たり']])),
    el('div', null, el('label', { class: 'muted', text: '対戦カードの抽選' }), seg('progress', [['auto', '全自動（ランダム）'], ['manual', '手動（主催者が決める）']])),
    el('div', null, el('label', { class: 'muted', text: '試合' }), seg('match', [[false, '1デュエル'], [true, 'マッチ戦（2本先取）']])),
    tourneyRulesForm(choice),
    el('label', { class: 'check' }, joinBox, ' 自分も参加する'),
    el('p', { class: 'muted small-note', text: '全自動：対戦カードをランダムで決めます。手動：主催者が参加者を並べた順で対戦カードを決めます（トーナメントは1番と2番、3番と4番…が1回戦で当たります）。どちらも、相手が決まった試合は「対戦する」を押すとその試合の部屋で対戦でき、勝ち負けはデュエルの結果から自動で記録されます。' }));
  showModal({
    title: '🏆 大会を作る', body,
    buttons: [{ label: '作る', primary: true, onClick: () => { createTourney({ ...choice, name: nameIn.value.trim() || '大会', join: joinBox.checked }); } }, { label: 'やめる', onClick: () => {} }],
  });
}
async function createTourney(c) {
  const me = duelMe();
  try {
    let code = null;
    for (let i = 0; i < 5 && !code; i++) { const x = newRoomCode(); if (!(await tourneyExists(x))) code = x; }
    if (!code) throw new Error('大会コードを決められませんでした');
    const info = {
      code, name: c.name.slice(0, 30), format: c.format, progress: c.progress, match: !!c.match,
      reg: c.reg, rule: c.rule, speed: c.speed, errata: c.errata, timeLimit: c.timeLimit, matchTime: !!(c.match && c.matchTime),
      owner: me.uid, ownerName: me.name, status: 'entry', players: [], order: [], seed: crypto.getRandomValues(new Uint32Array(1))[0], createdAt: Date.now(), updatedAt: Date.now(),
    };
    await tourneyPublish(code, 'info', info);
    if (c.join) await tourneyPublish(code, 'entry/' + me.uid, { name: me.name, at: Date.now() });
    rememberTourney(code, info.name);
    await openTourney(code);
    toast(`大会を作りました（大会コード ${code}）。参加する人にコードかリンクを送ってください`);
  } catch (e) { toast('大会を作れませんでした：' + e.message); }
}

// ---------- 受付中 ----------
// 参加者の並び：主催者が並べた順（order）→ まだ並べていない人は申し込んだ順
function entryList() {
  const t = Tourney.info;
  const all = [...Tourney.entries].map(([uid, v]) => ({ uid, name: v.name, at: v.at || 0 }));
  const order = t.order || [];
  all.sort((a, b) => {
    const ia = order.indexOf(a.uid), ib = order.indexOf(b.uid);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    return a.at - b.at;
  });
  return all;
}
const updateInfo = patch => { const t = { ...Tourney.info, ...patch, updatedAt: Date.now() }; Tourney.info = t; scheduleTourneyRender(); return tourneyPublish(t.code, 'info', t).catch(e => toast('大会を更新できませんでした：' + e.message)); };

function entryView(t) {
  const me = duelMe(), owner = isTourneyOwner();
  const list = entryList();
  const joined = Tourney.entries.has(me.uid);
  const full = list.length >= TOURNEY_MAX;
  const moveTo = (i, d) => { const ids = list.map(p => p.uid); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; updateInfo({ order: ids }); };
  return el('div', { class: 'stack' },
    el('h3', { text: `参加者（${list.length} / ${TOURNEY_MAX}人）` }),
    list.length ? el('ol', { class: 'tourney-entries' }, list.map((p, i) => el('li', null,
      el('span', { text: p.name + (p.uid === me.uid ? '（あなた）' : '') + (p.uid === t.owner ? '・主催' : '') }),
      owner && t.progress === 'manual' ? el('span', { class: 'row tourney-move' },
        el('button', { class: 'btn small', text: '▲', title: '上へ', disabled: i === 0, onclick: () => moveTo(i, -1) }),
        el('button', { class: 'btn small', text: '▼', title: '下へ', disabled: i === list.length - 1, onclick: () => moveTo(i, 1) })) : null,
      owner ? el('button', { class: 'btn small', text: '外す', onclick: () => tourneyPublish(t.code, 'entry/' + p.uid, null) }) : null))) : el('p', { class: 'muted', text: 'まだだれもいません' }),
    t.progress === 'manual' && list.length >= TOURNEY_MIN ? pairingPreview(t, list) : null,
    joined ? el('button', { class: 'btn', text: '参加を取り消す', onclick: () => tourneyPublish(t.code, 'entry/' + me.uid, null) })
      : el('button', { class: 'btn primary', text: full ? '満員です' : '参加する', disabled: full, onclick: () => tourneyPublish(t.code, 'entry/' + me.uid, { name: me.name, at: Date.now() }) }),
    owner ? el('div', { class: 'stack' },
      el('button', { class: 'btn primary', text: `大会を始める（${list.length}人）`, disabled: list.length < TOURNEY_MIN, onclick: () => startTourney(list) }),
      el('p', { class: 'muted small-note', text: '始めると参加の受付は締め切られます。' }))
      : el('p', { class: 'muted', text: `主催者（${t.ownerName}）が始めるのを待っています。` }));
}
// 手動：今の並び順で決まる対戦カードの見本（トーナメントは1回戦、総当たりは第1回戦）
function pairingPreview(t, list) {
  const players = list.slice(0, TOURNEY_MAX).map(p => ({ uid: p.uid, name: p.name }));
  const tmp = { ...t, players, status: 'running' };
  const name = uid => (uid ? tourneyName(tmp, uid) : '（不戦勝）');
  const games = t.format === 'se' ? seBracket(tmp, {}).rounds[0] : rrRounds(players)[0];
  return el('div', { class: 'tourney-preview' },
    el('b', { text: t.format === 'se' ? 'この並びの1回戦' : 'この並びの第1回戦' }),
    games.map(g => el('div', { class: 'muted', text: `${name(g.a)} vs ${name(g.b)}` })),
    t.format === 'rr' ? el('p', { class: 'muted small-note', text: '総当たりは全員と1回ずつ当たります。並び順で、各回戦で誰と当たるかが決まります。' }) : null);
}
function startTourney(list) {
  const t = Tourney.info;
  const players = list.slice(0, TOURNEY_MAX).map(p => ({ uid: p.uid, name: p.name }));
  // 手動：主催者が並べた順のまま（この順で対戦カードが決まる）。全自動：ランダムに並べ替える
  const ordered = t.progress === 'manual' ? players : tourneyShuffle(players, t.seed);
  updateInfo({ status: 'running', players: ordered, startedAt: Date.now() });
}

// ---------- 開催中 ----------
function runningView(t) {
  const me = duelMe(), res = Tourney.results;
  const done = tourneyFinished(t, res);
  const parts = [];
  if (done) parts.push(championView(t, res));
  if (!done && t.players.some(p => p.uid === me.uid)) parts.push(myNextView(t, res, me.uid));
  parts.push(t.format === 'rr' ? rrView(t, res) : seView(t, res));
  return el('div', { class: 'stack' }, parts);
}
function championView(t, res) {
  if (t.format === 'se') return el('div', { class: 'tourney-champ' }, el('b', { text: '🏆 優勝' }), el('span', { text: tourneyName(t, seBracket(t, res).champion) }));
  const top = rrStandings(t, res).filter(r => r.rank === 1);
  return el('div', { class: 'tourney-champ' }, el('b', { text: '🏆 優勝' }), el('span', { text: top.map(r => r.name).join('・') + (top.length > 1 ? '（同率）' : '') }));
}
function myNextView(t, res, uid) {
  const next = myNextGames(t, res, uid);
  if (!next.length) return el('p', { class: 'muted', text: t.format === 'se' && !tourneyGames(t, res).some(g => (g.a === uid || g.b === uid) && !g.res) ? '試合はありません（敗退しました）' : '次の試合の相手が決まるのを待っています…' });
  return el('div', { class: 'tourney-next' }, el('h3', { text: 'あなたの次の試合' }), next.slice(0, 3).map(g => {
    const opp = g.a === uid ? g.b : g.a;
    const label = gameLabel(t, g);
    return el('div', { class: 'row between tourney-next-row' },
      el('span', null, el('b', { text: `vs ${tourneyName(t, opp)}` }), el('span', { class: 'muted', text: `　${label}${g.attempt ? `（再試合${g.attempt}回目）` : ''}` })),
      el('button', { class: 'btn primary', text: '⚔ 対戦する', disabled: Tourney.playing, onclick: () => playTourneyGame(t, g) }));
  }));
}
const gameLabel = (t, g) => (t.format === 'rr' ? `第${g.round}回戦` : seRoundName(g.round, Math.ceil(Math.log2(Math.max(2, t.players.length)))));

// 結果の表示（例：「〇〇の勝ち 2-1」）
function resultText(t, g) {
  const r = g.res;
  if (!r) return '';
  const score = r.score ? ` ${r.score[g.a] || 0}-${r.score[g.b] || 0}` : '';
  if (r.draw || !r.winner) return `引き分け${score}` + (t.format === 'se' ? '（再試合）' : '');
  return `${tourneyName(t, r.winner)}の勝ち${score}`;
}
// 主催者の結果の手直し（ふだんは畳んでおく。来なかった人の不戦敗や、通信切れで記録できなかったとき用。勝ち負けはふつうデュエルの結果から自動で記録される）
function ownerResultButtons(t, g) {
  if (!isTourneyOwner() || !g.a || !g.b) return null;
  const put = v => tourneyPublish(t.code, 'result/' + g.id, v ? { ...v, by: duelMe().uid, at: Date.now(), attempt: g.res ? g.res.attempt || 0 : 0, manual: true } : null);
  const box = el('span', { class: 'row tourney-owner' },
    el('button', { class: 'btn small', text: `${tourneyName(t, g.a)}の勝ち`, onclick: () => put({ winner: g.a, draw: false, score: null }) }),
    el('button', { class: 'btn small', text: `${tourneyName(t, g.b)}の勝ち`, onclick: () => put({ winner: g.b, draw: false, score: null }) }),
    t.format === 'rr' ? el('button', { class: 'btn small', text: '引き分け', onclick: () => put({ winner: null, draw: true, score: null }) }) : null,
    g.res ? el('button', { class: 'btn small', text: '取り消し', onclick: () => put(null) }) : null);
  return el('details', { class: 'tourney-fix' }, el('summary', { text: g.res ? '結果を直す' : '結果を入力（不戦勝など）' }), box);
}

function rrView(t, res) {
  const rows = rrStandings(t, res);
  const table = el('table', { class: 'tourney-table' },
    el('thead', null, el('tr', null, ['順位', '名前', '勝', '分', '負', '勝ち点', t.match ? '取った差' : '差'].map((h, i) => el('th', { class: i === 1 ? '' : 'num', text: h })))),
    el('tbody', null, rows.map(r => el('tr', { class: r.uid === duelMe().uid ? 'me' : '' },
      [r.rank, r.name, r.win, r.draw, r.loss, r.points, (r.gameDiff > 0 ? '+' : '') + r.gameDiff].map((v, i) => el('td', { class: i === 1 ? '' : 'num', text: String(v) }))))));
  const rounds = rrRounds(t.players);
  return el('div', { class: 'stack' },
    el('h3', { text: '順位表' }), el('div', { class: 'scroll' }, table),
    el('h3', { text: '対戦表' }),
    rounds.map((games, i) => el('div', { class: 'tourney-round' }, el('b', { text: `第${i + 1}回戦` }),
      games.map(g0 => { const g = { ...g0, res: res[g0.id] || null }; return el('div', { class: 'tourney-game' + (g.res ? ' done' : '') },
        el('span', { text: `${tourneyName(t, g.a)} vs ${tourneyName(t, g.b)}` }),
        el('span', { class: g.res ? '' : 'muted', text: g.res ? resultText(t, g) : '未対戦' }),
        ownerResultButtons(t, g)); }))));
}

function seView(t, res) {
  const { rounds } = seBracket(t, res);
  const total = rounds.length;
  const name = uid => (uid ? tourneyName(t, uid) : '—');
  return el('div', { class: 'stack' }, el('h3', { text: 'トーナメント表' }),
    el('div', { class: 'tourney-bracket' }, rounds.map((games, i) => el('div', { class: 'tourney-col' },
      el('b', { class: 'tourney-col-head', text: seRoundName(i + 1, total) }),
      games.map(g => el('div', { class: 'tourney-match' + (g.winner ? ' done' : '') + (g.a === duelMe().uid || g.b === duelMe().uid ? ' mine' : '') },
        el('div', { class: 'tm-side' + (g.winner && g.winner === g.a ? ' win' : '') }, el('span', { text: name(g.a) }), g.res && g.res.score ? el('span', { class: 'num', text: String(g.res.score[g.a] || 0) }) : null),
        el('div', { class: 'tm-side' + (g.winner && g.winner === g.b ? ' win' : '') }, el('span', { text: g.bye && !g.b ? '（不戦勝）' : name(g.b) }), g.res && g.res.score ? el('span', { class: 'num', text: String(g.res.score[g.b] || 0) }) : null),
        g.res && (g.res.draw || !g.res.winner) ? el('div', { class: 'muted small-note', text: '引き分け → 再試合' }) : null,
        g.bye ? null : ownerResultButtons(t, { ...g, playable: true })))))));
}

// ---------- 大会の画面 ----------
function tourneyScreen() {
  const t = Tourney.info;
  const back = el('button', { class: 'btn small', text: '← 対戦に戻る', onclick: closeTourney });
  if (!t) return el('div', { class: 'panel duel-card' }, back,
    el('p', { text: Tourney.gone ? `大会コード ${Tourney.view} の大会は見つかりませんでした（主催者が消したか、コードが違います）。` : '大会を読み込んでいます…' }),
    Tourney.gone ? el('button', { class: 'btn small', text: '参加した大会の一覧から消す', onclick: () => { forgetTourney(Tourney.view); closeTourney(); } }) : null);
  const shareUrl = location.protocol.startsWith('http') ? `${location.origin}${location.pathname}#tourney=${t.code}` : null;
  const status = t.status === 'entry' ? '参加受付中' : tourneyFinished(t, Tourney.results) ? '終了' : '開催中';
  const settings = `${t.format === 'rr' ? '総当たり' : 'トーナメント'}・抽選：${t.progress === 'auto' ? '全自動（ランダム）' : '手動（主催者が決める）'}・${t.match ? 'マッチ戦（2本先取）' : '1デュエル'}`;
  return el('div', { class: 'panel duel-card tourney' },
    back,
    el('h2', null, `🏆 ${t.name}`, el('span', { class: 'tourney-status', text: status })),
    el('p', { class: 'muted', text: `${settings}　主催：${t.ownerName}` }),
    el('p', { class: 'muted tourney-rules-text', text: `ルール：${tourneyRulesText(t)}` }),
    el('div', { class: 'row' },
      el('span', null, '大会コード ', el('span', { class: 'room-code', text: t.code })),
      el('button', { class: 'btn small', text: 'コードをコピー', onclick: () => navigator.clipboard.writeText(t.code).then(() => toast('コピーしました')) }),
      shareUrl ? el('button', { class: 'btn small', text: '📨 リンクをコピー', onclick: () => navigator.clipboard.writeText(`遊戯王 展開練習の大会「${t.name}」に参加しよう！ 大会コード：${t.code}\n${shareUrl}`).then(() => toast('大会のリンクをコピーしました')) }) : null),
    t.status === 'entry' ? entryView(t) : runningView(t),
    isTourneyOwner() ? el('details', { class: 'duel-more' }, el('summary', { text: '主催者の操作' }),
      el('button', { class: 'btn small danger', text: '大会を消す', onclick: () => {
        if (!confirm('この大会を消しますか？（参加者からも見えなくなります）')) return;
        tourneyPublish(t.code, 'info', null).then(() => { forgetTourney(t.code); closeTourney(); toast('大会を消しました'); });
      } })) : null);
}

// ---------- 試合をする（全自動） ----------
// 試合ごとに決まった部屋コードを使う。上の人（a）が部屋を作り、下の人（b）は部屋ができるまで待って入る
async function playTourneyGame(t, g) {
  if (Tourney.playing) return;
  Tourney.playing = true;
  const me = duelMe();
  const code = tourneyRoomCode(t.code, g.id, g.attempt);
  const tour = { code: t.code, id: g.id, attempt: g.attempt, name: t.name, label: gameLabel(t, g) };
  try {
    if (g.a === me.uid) {
      await duelCreate(code);
      if (Duel.code !== code || !Duel.t || !Duel.t.room || Duel.t.room.host !== me.uid) throw new Error('対戦の部屋を作れませんでした');
      // 部屋の設定は大会の設定どおり（変えられない）
      Duel.t.updateRoom({ ...tourneyRoomPatch(t), tourney: tour });
      toast(`${tourneyName(t, g.b)} が来るのを待っています`);
    } else {
      await joinWhenReady(code, tourneyName(t, g.a));
    }
  } catch (e) { toast(e.message); }
  finally { Tourney.playing = false; scheduleTourneyRender(); }
}
// 相手が部屋を作るまで、数秒おきに入ってみる（最大3分）
async function joinWhenReady(code, oppName) {
  let cancel = false;
  const close = showModal({ title: '相手を待っています', body: el('div', { class: 'stack' }, el('div', { class: 'spinner' }), el('p', { class: 'muted', text: `${oppName} が「対戦する」を押すと、部屋に入ります。` })), buttons: [{ label: 'やめる', onClick: () => { cancel = true; } }] });
  const until = Date.now() + 180000;
  try {
    while (!cancel && Date.now() < until) {
      if (await duelJoin(code, { quiet: true })) return;
      await new Promise(r => setTimeout(r, 3000));
    }
    if (!cancel) toast('相手が来ませんでした。もう一度「対戦する」を押してください');
  } finally { close(); }
}

// 対戦の部屋の画面に出す大会の案内
function tourneyRoomNote(r) {
  if (!r || !r.tourney) return null;
  return el('p', { class: 'tourney-room-note', text: `🏆 大会「${r.tourney.name}」${r.tourney.label}　設定は大会のとおりです。終わると結果が自動で記録されます。` });
}
