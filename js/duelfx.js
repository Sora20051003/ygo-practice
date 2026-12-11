// 召喚・攻撃・破壊の演出（マスターデュエル風）。ゲームの画像・音は使わず、CSS と SVG で描く。
// 召喚：EXデッキ・儀式・ペンデュラム・レベル7以上は画面の真ん中に大きく出す（召喚方法ごとの門・光と「FUSION SUMMON」などの文字）。
//       それ以外はゾーンに光の柱と衝撃の輪。
// 攻撃：構えて光る → 残像を残して突進 → 当たったところに衝撃の輪・火花・画面の揺れ（直接攻撃は大きく揺れて、画面の端が赤く光る）。
// 破壊：場のカードが赤く光ってから、破片に割れて飛び散る。
// 演出のあいだは DuelFx.busyUntil まで CPU の次の行動・発動の表示を待たせる（重なって見えなくならないように）

const DuelFx = { busyUntil: 0 };
const FX_BIG_MS = 1700;            // 大きな召喚演出の長さ
const FX_SMALL_MS = 600;           // ゾーンの召喚演出の長さ
const FX_BIG_LEVEL = 7;            // このレベル以上は、EXデッキ以外からでも大きく出す
const FX_SHATTER_MS = 800;         // 破壊の演出の長さ
const FX_ATTACK_MS = 820;          // 攻撃1回の演出の長さ
const FX_SHARD_COLS = 3, FX_SHARD_ROWS = 4;
const SUMMON_LOOK = {
  fusion: { title: 'FUSION SUMMON', ja: '融合召喚' },
  synchro: { title: 'SYNCHRO SUMMON', ja: 'シンクロ召喚' },
  xyz: { title: 'XYZ SUMMON', ja: 'エクシーズ召喚' },
  link: { title: 'LINK SUMMON', ja: 'リンク召喚' },
  ritual: { title: 'RITUAL SUMMON', ja: '儀式召喚' },
  pendulum: { title: 'PENDULUM SUMMON', ja: 'ペンデュラム召喚' },
  advance: { title: 'ADVANCE SUMMON', ja: 'アドバンス召喚' },
  special: { title: 'SPECIAL SUMMON', ja: '特殊召喚' },
  normal: { title: 'SUMMON', ja: '召喚' },
};
// リンクマーカー（カードデータの def のビット）と、サーキットの矢印の向き（度。上が 0）
const FX_LINK_ARROWS = [[0x80, 0], [0x100, 45], [0x20, 90], [0x4, 135], [0x2, 180], [0x1, 225], [0x8, 270], [0x40, 315]];
const REASON_DESTROY = 0x1, REASON_BATTLE = 0x20;

const duelFxBusy = () => performance.now() < DuelFx.busyUntil;
function markFxBusy(ms) { DuelFx.busyUntil = Math.max(DuelFx.busyUntil, performance.now() + ms); }
const fxCenter = () => ({ x: viewW() / 2, y: viewH() * 0.45 });
const rectCenter = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const samePlace = (a, b) => a && b && a.con === b.con && (a.loc & ~LOC.OVERLAY) === (b.loc & ~LOC.OVERLAY) && a.seq === b.seq;

// 場のモンスターのカードの要素（自分・相手）
function fieldCardNode(p) {
  if (p.con === Auto.duel.me) return document.querySelector(`.bcard[data-uid="${autoKey(p.con, p.loc, p.seq)}"]`);
  const zone = p.loc & LOC.MZONE ? (p.seq >= 5 ? 'emz' : 'm') : 's';
  const idx = zone === 'emz' ? p.seq - 5 : p.seq;
  return document.querySelector(`#field [data-ozone="${zone}"][data-oidx="${idx}"] .bcard`);
}
// 一時的な演出の要素を置いて、ms 後に消す
function fxNode(cls, ms, parent = document.body) {
  const n = el('div', { class: cls });
  parent.append(n);
  if (ms) setTimeout(() => n.remove(), ms);
  return n;
}
function placeAt(n, p, w, h) {
  n.style.left = (p.x - w / 2) + 'px'; n.style.top = (p.y - h / 2) + 'px';
  n.style.width = w + 'px'; if (h) n.style.height = h + 'px';
}

// ---------- 召喚 ----------
// 召喚したカードがどこから来たか（同じ出来事の中の、そのゾーンへの移動から探す）
function summonSource(ev, events) {
  const mv = events.find(e => e.t === 'move' && e.code === ev.code && samePlace(e.to, ev));
  return mv ? mv.from : null;
}
function summonKind(ev, events) {
  const card = DB.byId.get(ev.code) || {};
  const from = summonSource(ev, events);
  const fromLoc = from ? from.loc : 0;
  if (fromLoc === LOC.EXTRA) {
    if (has(card, T.LINK)) return 'link';
    if (has(card, T.XYZ)) return 'xyz';
    if (has(card, T.SYNCHRO)) return 'synchro';
    if (has(card, T.FUSION)) return 'fusion';
    if (has(card, T.PENDULUM)) return 'pendulum';   // 表側のペンデュラムモンスター（EXデッキから）
  }
  if (!ev.special) return (card.level || 0) >= 5 ? 'advance' : 'normal';
  if (has(card, T.RITUAL)) return 'ritual';
  // 手札から2体以上のペンデュラムモンスターを一度に出したら、ペンデュラム召喚とみなす
  if (has(card, T.PENDULUM) && fromLoc === LOC.HAND && events.filter(e => e.t === 'summon' && e.special && has(DB.byId.get(e.code) || {}, T.PENDULUM)).length >= 2) return 'pendulum';
  return 'special';
}
const isBigSummon = (kind, ev) => ['fusion', 'synchro', 'xyz', 'link', 'ritual', 'pendulum'].includes(kind) || ((DB.byId.get(ev.code) || {}).level || 0) >= FX_BIG_LEVEL;

// 召喚の演出の予定：大きく出すもの（召喚方法ごとにまとめる）と、ゾーンだけのもの。
// skip：大きく出すときは、召喚したカードと素材の「飛んでいく」演出を出さない（こちらで描く）
function planSummonFx(events) {
  const plan = { big: [], small: [], skip: new Set() };
  let lastSummon = -1;
  events.forEach((ev, i) => {
    if (ev.t !== 'summon') return;
    const kind = summonKind(ev, events);
    if (!isBigSummon(kind, ev)) { plan.small.push(ev); lastSummon = i; return; }
    // 素材：前の召喚のあとから、この召喚までのあいだに場・手札から墓地・除外・エクシーズ素材などへ動いたカード
    const mats = events.slice(lastSummon + 1, i).filter(e => e.t === 'move' && (e.from.loc & (LOC.MZONE | LOC.SZONE | LOC.HAND)) && (e.to.loc & (LOC.GRAVE | LOC.REMOVED | LOC.OVERLAY | LOC.DECK | LOC.EXTRA)));
    const group = plan.big.find(g => g.kind === kind && kind === 'pendulum');
    if (group) group.cards.push(ev); else plan.big.push({ kind, cards: [ev], mats });
    mats.forEach(m => plan.skip.add(m));
    const mv = events.find(e => e.t === 'move' && e.code === ev.code && samePlace(e.to, ev));
    if (mv) plan.skip.add(mv);
    lastSummon = i;
  });
  return plan;
}
function playSummonFx(plan, before, after) {
  let delay = 0;
  for (const g of plan.big) { setTimeout(() => playBigSummon(g, before, after), delay); delay += FX_BIG_MS; }
  if (delay) markFxBusy(delay);
  plan.small.forEach((ev, i) => setTimeout(() => zoneSummonFx(ev, after, (DB.byId.get(ev.code) || {}).level >= 5), delay + i * 120));
  if (plan.small.length) markFxBusy(delay + FX_SMALL_MS);
}
// ゾーンの召喚演出：カードが上から降りてきて、光の柱と衝撃の輪
function zoneSummonFx(ev, after, strong) {
  const r = rectAt(after, ev);
  if (!r) return;
  const c = rectCenter(r);
  const pillar = fxNode('sfx-pillar' + (strong ? ' strong' : ''), FX_SMALL_MS + 200);
  placeAt(pillar, { x: c.x, y: c.y - r.height * 0.9 }, r.width * 1.1, r.height * 2.2);
  const ring = fxNode('sfx-land', FX_SMALL_MS + 200);
  placeAt(ring, c, r.width * 1.6, r.width * 1.6);
  const node = fieldCardNode(ev);
  if (node) node.animate([{ transform: 'translateY(-40%) scale(1.35)', opacity: 0, filter: 'brightness(2.5)' }, { transform: 'translateY(0) scale(1)', opacity: 1, filter: 'brightness(1.6)', offset: 0.55 }, { transform: 'none', filter: 'none' }], { duration: FX_SMALL_MS, easing: 'cubic-bezier(.3,.8,.3,1)' });
}

// 大きな召喚演出
function playBigSummon(g, before, after) {
  const center = fxCenter();
  const root = el('div', { class: `sfx sfx-${g.kind}` });
  root.append(el('div', { class: 'sfx-dim' }));
  const portal = el('div', { class: 'sfx-portal' }, ...portalParts(g));
  placeAt(portal, center, 320, 320);
  root.append(portal);
  document.body.append(root);
  // 召喚したカードは、降りてくるまで隠しておく
  const nodes = g.cards.map(ev => fieldCardNode(ev));
  nodes.forEach(n => { if (n) n.style.visibility = 'hidden'; });
  const finish = () => { root.remove(); nodes.forEach(n => { if (n) n.style.visibility = ''; }); };
  root.addEventListener('pointerdown', () => { finish(); DuelFx.busyUntil = performance.now(); });
  flyMaterials(root, g, before, center);
  setTimeout(() => showSummonedCards(root, g, center), 650);
  setTimeout(() => dropToZones(root, g, after, nodes), 1250);
  setTimeout(finish, FX_BIG_MS);
}
// 召喚方法ごとの門（融合の渦・シンクロの輪・エクシーズの銀河・リンクのサーキット・儀式の魔法陣・ペンデュラムの振り子・光の柱）
function portalParts(g) {
  const svg = (inner, cls) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '-100 -100 200 200'); s.setAttribute('class', cls); s.innerHTML = inner; return s; };
  switch (g.kind) {
    case 'fusion': return [el('div', { class: 'sfx-swirl' }), el('div', { class: 'sfx-swirl b' })];
    case 'synchro': return [el('div', { class: 'sfx-beam' }), ...[0, 1, 2].map(i => el('div', { class: 'sfx-ring r' + i }))];
    case 'xyz': return [el('div', { class: 'sfx-galaxy' }), el('div', { class: 'sfx-galaxy b' })];
    case 'link': {
      const markers = (DB.byId.get(g.cards[0].code) || {}).def || 0;
      const arrows = FX_LINK_ARROWS.map(([bit, deg]) => `<polygon class="${markers & bit ? 'on' : ''}" points="0,-92 -11,-76 11,-76" transform="rotate(${deg})"/>`).join('');
      return [svg(`<rect x="-62" y="-62" width="124" height="124" rx="6"/><rect x="-48" y="-48" width="96" height="96" rx="4" class="in"/>${arrows}`, 'sfx-circuit')];
    }
    case 'ritual': return [svg('<circle r="88"/><circle r="72" class="in"/><polygon points="0,-72 62,36 -62,36"/><polygon points="0,72 62,-36 -62,-36"/>', 'sfx-magic')];
    case 'pendulum': return [el('div', { class: 'sfx-streaks' }), el('div', { class: 'sfx-swinger' }, el('i'))];
    default: return [el('div', { class: 'sfx-beam gold' })];
  }
}
// 素材が門へ吸い込まれる（光の玉になって消える）
function flyMaterials(root, g, before, center) {
  g.mats.slice(0, 6).forEach((m, i) => {
    const r = rectAt(before, m.from);
    if (!r) return;
    const card = DB.byId.get(m.code);
    const w = Math.min(r.width, 80);
    const ghost = el('div', { class: 'sfx-mat' }, cardFace(card || null, { faceDown: !card }));
    ghost.style.width = w + 'px';
    root.append(ghost);
    const a = rectCenter(r), h = w * 1.46;
    const at = (p, k) => `translate(${p.x - w / 2}px, ${p.y - h / 2}px) scale(${k})`;
    // 素材ごとに少しずつ違う角度から渦に入る
    const side = { x: center.x + Math.cos(i * 2.1) * 90, y: center.y + Math.sin(i * 2.1) * 60 };
    ghost.animate([
      { transform: at(a, 1), opacity: 1, filter: 'brightness(1)' },
      { transform: at(side, 0.7), opacity: 1, filter: 'brightness(2.2)', offset: 0.5 },
      { transform: at(center, 0.05), opacity: 0, filter: 'brightness(4)' },
    ], { duration: 620, delay: i * 70, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'both' });
  });
}
// 門から召喚したカードが大きく現れ、召喚方法の文字が出る
function showSummonedCards(root, g, center) {
  root.append(fxNode('sfx-flash'));
  const n = g.cards.length, w = n > 1 ? 110 : 150, gap = 16;
  g.cards.slice(0, 5).forEach((ev, i) => {
    const card = DB.byId.get(ev.code);
    const box = el('div', { class: 'sfx-card' }, cardFace(card || null, { faceDown: !card }));
    const x = center.x + (i - (Math.min(n, 5) - 1) / 2) * (w + gap);
    placeAt(box, { x, y: center.y }, w, w * 1.46);
    box.dataset.i = i;
    root.append(box);
    box.animate([{ transform: 'scale(.2)', opacity: 0, filter: 'brightness(4)' }, { transform: 'scale(1.12)', opacity: 1, filter: 'brightness(1.8)', offset: 0.6 }, { transform: 'scale(1)', opacity: 1, filter: 'brightness(1)' }], { duration: 450, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'both' });
  });
  const look = SUMMON_LOOK[g.kind] || SUMMON_LOOK.special;
  const name = g.cards.length > 1 ? `${cardName(g.cards[0].code)} ほか${g.cards.length - 1}体` : cardName(g.cards[0].code);
  root.append(el('div', { class: 'sfx-title' }, el('b', { text: look.title }), el('small', { text: `${look.ja}：${name}` })));
}
// カードが自分のゾーンへ降りて、衝撃の輪
function dropToZones(root, g, after, nodes) {
  root.querySelectorAll('.sfx-card').forEach(box => {
    const ev = g.cards[+box.dataset.i];
    const r = rectAt(after, ev);
    if (!r) return;
    const from = box.getBoundingClientRect(), to = localRect(r), cur = localRect(from);
    const dx = (to.left + to.width / 2) - (cur.left + cur.width / 2), dy = (to.top + to.height / 2) - (cur.top + cur.height / 2);
    const k = to.width / cur.width;
    box.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${k})` }], { duration: 300, easing: 'cubic-bezier(.6,0,.9,.6)', fill: 'forwards' });
  });
  root.querySelector('.sfx-dim').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' });
  root.querySelectorAll('.sfx-portal, .sfx-title').forEach(n => n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }));
  setTimeout(() => {
    g.cards.forEach((ev, i) => { if (nodes[i]) nodes[i].style.visibility = ''; zoneSummonFx(ev, after, true); });
    shakeField(6);
  }, 300);
}

// ---------- 攻撃 ----------
// 攻撃するモンスターが構えて光り、残像を残して突進して戻る。当たったところに衝撃
function attackFx(ev, a, b, direct) {
  const f = ev.from, node = fieldCardNode(f);
  const w = Math.min(a.width, 90), h = w * 1.46;
  const face = node && node.firstElementChild ? () => node.firstElementChild.cloneNode(true) : () => cardFace(null, { faceDown: true });
  const at = (r, k = 1, rot = 0) => `translate(${r.left + r.width / 2 - w / 2}px, ${r.top + r.height / 2 - h / 2}px) scale(${k}) rotate(${rot}deg)`;
  const back = { left: a.left - (b.left - a.left) * 0.08, top: a.top - (b.top - a.top) * 0.08, width: a.width, height: a.height };
  const hit = { left: a.left + (b.left - a.left) * 0.82, top: a.top + (b.top - a.top) * 0.82, width: a.width, height: a.height };
  const frames = [
    { transform: at(a), filter: 'brightness(1)' },
    { transform: at(back, 1.22, -4), filter: 'brightness(1.5) drop-shadow(0 0 14px #ff6a3d)', offset: 0.3 },
    { transform: at(hit, 1.15), filter: 'brightness(1.8) drop-shadow(0 0 18px #ff6a3d)', offset: 0.5 },
    { transform: at(hit, 1.1), offset: 0.6 },
    { transform: at(a), filter: 'brightness(1)' },
  ];
  const make = (cls, opacity) => { const g = el('div', { class: 'ap-ghost ' + cls }, face()); g.style.width = w + 'px'; g.style.opacity = opacity; document.body.append(g); return g; };
  // 残像（少し遅れてついてくる薄いカード）
  const trails = [0.45, 0.25].map(o => make('fx-trail', o));
  const ghost = make('fx-attacker', 1);
  if (node) node.style.visibility = 'hidden';
  const done = () => { ghost.remove(); trails.forEach(t => t.remove()); if (node) node.style.visibility = ''; };
  trails.forEach((t, i) => t.animate(frames, { duration: FX_ATTACK_MS - 120, delay: 40 * (i + 1), easing: 'ease-in-out', fill: 'both' }));
  ghost.animate(frames, { duration: FX_ATTACK_MS - 120, easing: 'ease-in-out', fill: 'both' }).finished.then(done, done);
  setTimeout(() => impactFx(b, direct), (FX_ATTACK_MS - 120) * 0.5);
}
// 衝撃：輪・火花・光と、画面の揺れ
function impactFx(r, big) {
  const c = rectCenter(r), size = Math.max(r.width, 60) * (big ? 2.6 : 2);
  placeAt(fxNode('fx-shock', 700), c, size, size);
  placeAt(fxNode('fx-burst', 500), c, size * 0.8, size * 0.8);
  for (let i = 0; i < 10; i++) {
    const s = fxNode('fx-spark', 600);
    placeAt(s, c, 4, 4);
    const ang = (i / 10) * Math.PI * 2 + Math.random() * 0.4, dist = size * (0.5 + Math.random() * 0.4);
    s.animate([{ transform: `rotate(${ang}rad) translateX(0) scaleX(1)`, opacity: 1 }, { transform: `rotate(${ang}rad) translateX(${dist}px) scaleX(.3)`, opacity: 0 }], { duration: 450, easing: 'cubic-bezier(.1,.8,.3,1)', fill: 'both' });
  }
  if (big) fxNode('fx-vignette', 700);
  shakeField(big ? 14 : 7);
}
function shakeField(px) {
  const f = $('#field');
  if (!f) return;
  f.animate([{ translate: '0 0' }, { translate: `${-px}px ${px / 2}px` }, { translate: `${px}px ${-px / 2}px` }, { translate: `${-px / 2}px 0` }, { translate: '0 0' }], { duration: 320, easing: 'ease-out' });
}

// ---------- 破壊 ----------
// 場から破壊されて離れたカード：元の場所で赤く光ってから、破片に割れて飛び散る
function playDestroyFx(events, before, battleDelay) {
  let n = 0;
  for (const ev of events) {
    if (ev.t !== 'move' || !(ev.reason & REASON_DESTROY) || !(ev.from.loc & LOC.ONFIELD_ALL) || n >= 8) continue;
    const r = rectAt(before, ev.from);
    if (!r) continue;
    const delay = (ev.reason & REASON_BATTLE ? battleDelay : 0) + n * 90;
    setTimeout(() => shatterFx(ev, r), delay);
    markFxBusy(delay + FX_SHATTER_MS);
    n++;
  }
}
function shatterFx(ev, r) {
  const card = DB.byId.get(ev.code);
  const showFace = !!card;   // 破壊されたカードは墓地などで公開されるので、表で見せる
  const w = Math.min(r.width, 90), h = w * 1.46, c = rectCenter(r);
  const root = el('div', { class: 'fx-shatter' });
  placeAt(root, c, w, h);
  document.body.append(root);
  // 割れる前：赤く光って小さく震える
  const whole = el('div', { class: 'fx-whole' }, cardFace(showFace ? card : null, { faceDown: !showFace }));
  root.append(whole);
  whole.animate([{ filter: 'brightness(1)', transform: 'none' }, { filter: 'brightness(1.8) drop-shadow(0 0 12px #ff3b3b)', transform: 'translateX(-3px)' }, { filter: 'brightness(2.4) drop-shadow(0 0 16px #ff3b3b)', transform: 'translateX(3px)' }], { duration: 220, fill: 'forwards' });
  setTimeout(() => {
    whole.remove();
    // 破片：カードの絵をタイル状に切り分け、少しずらした多角形で割れたように見せる
    for (let y = 0; y < FX_SHARD_ROWS; y++) for (let x = 0; x < FX_SHARD_COLS; x++) {
      const j = () => (Math.random() - 0.5) * 12;
      const x0 = x * 100 / FX_SHARD_COLS, x1 = (x + 1) * 100 / FX_SHARD_COLS, y0 = y * 100 / FX_SHARD_ROWS, y1 = (y + 1) * 100 / FX_SHARD_ROWS;
      const shard = el('div', { class: 'fx-shard' }, cardFace(showFace ? card : null, { faceDown: !showFace }));
      shard.style.clipPath = `polygon(${x0 + j()}% ${y0 + j()}%, ${x1 + j()}% ${y0 + j()}%, ${x1 + j()}% ${y1 + j()}%, ${x0 + j()}% ${y1 + j()}%)`;
      root.append(shard);
      const dx = ((x + 0.5) / FX_SHARD_COLS - 0.5) * 2, dy = ((y + 0.5) / FX_SHARD_ROWS - 0.5) * 2;
      const dist = 40 + Math.random() * 50;
      shard.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx * dist}px, ${dy * dist + 30}px) rotate(${(Math.random() - 0.5) * 120}deg) scale(.7)`, opacity: 0 }], { duration: FX_SHATTER_MS - 220, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' });
    }
    placeAt(fxNode('fx-burst red', 400), c, w * 1.4, w * 1.4);
  }, 220);
  setTimeout(() => root.remove(), FX_SHATTER_MS + 50);
}
