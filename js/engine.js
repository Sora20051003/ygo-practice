// 効果の自動処理：EDOPro のルール処理（ocgcore を WebAssembly にしたもの）を使う。
// カードの効果は ProjectIgnis/CardScripts の Lua スクリプト（カードごとの効果の書き方）をネットから読み込む。
// 1回の処理はすべて同期（sync 版）。スクリプトは使う前にまとめて読み込んでおく。
const ENGINE_URL = 'https://cdn.jsdelivr.net/npm/ocgcore-wasm@0.1.4/dist/index.js';
const SCRIPT_BASES = [
  'https://raw.githubusercontent.com/ProjectIgnis/CardScripts/master/',
  'https://cdn.jsdelivr.net/gh/ProjectIgnis/CardScripts@master/',
];
// 起動時に読む共通スクリプト（ルールの手順：融合・シンクロなど）
const CORE_SCRIPTS = ['constant.lua', 'utility.lua', 'archetype_setcode_constants.lua', 'card_counter_constants.lua',
  'cards_specific_functions.lua', 'chain.lua', 'debug_utility.lua', 'deprecated_functions.lua', 'proc_equip.lua',
  'proc_fusion.lua', 'proc_fusion_spell.lua', 'proc_gemini.lua', 'proc_link.lua', 'proc_maximum.lua', 'proc_normal.lua',
  'proc_pendulum.lua', 'proc_persistent.lua', 'proc_ritual.lua', 'proc_rush.lua', 'proc_skill.lua', 'proc_spirit.lua',
  'proc_synchro.lua', 'proc_union.lua', 'proc_workaround.lua', 'proc_xyz.lua'];
const STRINGS_URL = 'https://raw.githubusercontent.com/mycard/ygopro-database/master/locales/ja-JP/strings.conf';
const SCRIPT_TTL = 24 * 3600 * 1000;
const OPP_FILLER = 46986414;   // 相手のデッキ（何もしない通常モンスター。ブラック・マジシャン）

const Engine = { ocg: null, lib: null, scripts: new Map(), sys: new Map(), loading: null };

// 定数（ocgcore-wasm と同じ値）
const LOC = { DECK: 1, HAND: 2, MZONE: 4, SZONE: 8, GRAVE: 16, REMOVED: 32, EXTRA: 64, OVERLAY: 128, FZONE: 256, PZONE: 512, ONFIELD_ALL: 12 };
const POS = { FU_ATK: 1, FD_ATK: 2, FU_DEF: 4, FD_DEF: 8 };
const MSG = {
  RETRY: 1, HINT: 2, WIN: 5, SELECT_BATTLECMD: 10, SELECT_IDLECMD: 11, SELECT_EFFECTYN: 12, SELECT_YESNO: 13,
  SELECT_OPTION: 14, SELECT_CARD: 15, SELECT_CHAIN: 16, SELECT_PLACE: 18, SELECT_POSITION: 19, SELECT_TRIBUTE: 20,
  SORT_CHAIN: 21, SELECT_COUNTER: 22, SELECT_SUM: 23, SELECT_DISFIELD: 24, SORT_CARD: 25, SELECT_UNSELECT_CARD: 26,
  CONFIRM_DECKTOP: 30, CONFIRM_CARDS: 31, SHUFFLE_DECK: 32, NEW_TURN: 40, NEW_PHASE: 41, MOVE: 50, POS_CHANGE: 53, SET: 54,
  SUMMONING: 60, SUMMONED: 61, SPSUMMONING: 62, SPSUMMONED: 63, FLIPSUMMONING: 64, FLIPSUMMONED: 65, CHAINING: 70, CHAIN_SOLVING: 72, CHAIN_SOLVED: 73, CHAIN_END: 74, CHAIN_NEGATED: 75,
  CHAIN_DISABLED: 76, DRAW: 90, DAMAGE: 91, RECOVER: 92, LPUPDATE: 94, PAY_LPCOST: 100, ATTACK: 110, BATTLE: 111, ATTACK_DISABLED: 112, DAMAGE_STEP_START: 113, DAMAGE_STEP_END: 114,
  TOSS_COIN: 130, TOSS_DICE: 131, ROCK_PAPER_SCISSORS: 132, ANNOUNCE_RACE: 140, ANNOUNCE_ATTRIB: 141,
  ANNOUNCE_CARD: 142, ANNOUNCE_NUMBER: 143, CARD_HINT: 160, PLAYER_HINT: 165,
};
const RES = {
  SELECT_BATTLECMD: 0, SELECT_IDLECMD: 1, SELECT_EFFECTYN: 2, SELECT_YESNO: 3, SELECT_OPTION: 4, SELECT_CARD: 5,
  SELECT_UNSELECT_CARD: 7, SELECT_CHAIN: 8, SELECT_DISFIELD: 9, SELECT_PLACE: 10, SELECT_POSITION: 11,
  SELECT_TRIBUTE: 12, SELECT_COUNTER: 13, SELECT_SUM: 14, SORT_CARD: 15, ANNOUNCE_RACE: 16, ANNOUNCE_ATTRIB: 17,
  ANNOUNCE_CARD: 18, ANNOUNCE_NUMBER: 19, ROCK_PAPER_SCISSORS: 20,
};
const IDLE = { SUMMON: 0, SPSUMMON: 1, REPOS: 2, MSET: 3, SSET: 4, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };
const BATTLE = { CHAIN: 0, ATTACK: 1, TO_M2: 2, TO_EP: 3 };
const PHASE_NAME = { 1: 'ドローフェイズ', 2: 'スタンバイフェイズ', 4: 'メインフェイズ1', 8: 'バトルフェイズ', 16: 'バトルフェイズ', 32: 'ダメージステップ', 64: 'ダメージ計算', 128: 'バトルフェイズ', 256: 'メインフェイズ2', 512: 'エンドフェイズ' };
const LOC_NAME = { 1: 'デッキ', 2: '手札', 4: 'モンスターゾーン', 8: '魔法・罠ゾーン', 16: '墓地', 32: '除外', 64: 'EXデッキ', 128: 'X素材', 256: 'フィールドゾーン', 512: 'Pゾーン' };

// ---------- 読み込み ----------
async function idbScript(name) {
  try { return await idbGet('script:' + name); } catch { return null; }
}
// スクリプトを1つ取る（ブラウザに1日保存）。無ければ null
// このアプリで書いたスクリプト（EDOPro にまだ無い発売前のカード、data/pre-scripts/）。
// 直したらすぐ反映させたいので、ブラウザに保存せず毎回読む（無いカードは 404 ですぐ終わる）
async function fetchOwnScript(name) {
  try {
    const r = await fetch(`data/pre-scripts/${name}`, { cache: 'no-cache' });
    return r.ok ? await r.text() : null;
  } catch { return null; }
}
// このアプリで書いたスクリプトの「--str番号:文」の行（aux.Stringid(id,番号) の文）。
// EDO_STRS はあとから読み込まれて置き換わることがあるので、別に持つ
const OWN_STRS = {};
function addOwnStrings(code, text) {
  const strs = [];
  for (const m of text.matchAll(/^--str(\d+):(.+)$/gm)) strs[+m[1]] = m[2].trim();
  if (strs.length) OWN_STRS[code] = strs;
}
async function fetchScript(name, path) {
  const saved = await idbScript(name);
  if (saved && Date.now() - saved.t < SCRIPT_TTL) return saved.text;
  for (const base of SCRIPT_BASES) {
    try {
      const r = await fetch(base + path);
      if (r.status === 404) break;
      if (!r.ok) continue;
      const text = await r.text();
      idbSet('script:' + name, { t: Date.now(), text }).catch(() => {});
      return text;
    } catch { /* 次の取得先へ */ }
  }
  return saved ? saved.text : null;   // 通信できないときは古いものでも使う
}

async function loadSystemStrings() {
  if (Engine.sys.size) return;
  let text = null;
  try { const s = await idbGet('ja-strings'); if (s && Date.now() - s.t < 7 * SCRIPT_TTL) text = s.text; } catch { /* 取り直す */ }
  if (!text) {
    try { const r = await fetch(STRINGS_URL); if (r.ok) { text = await r.text(); idbSet('ja-strings', { t: Date.now(), text }).catch(() => {}); } } catch { /* 無くても動く */ }
  }
  for (const line of (text || '').split(/\r?\n/)) {
    const m = line.match(/^!system (\d+) (.*)$/);
    if (m) Engine.sys.set(+m[1], m[2]);
  }
}

// エンジン本体と共通スクリプトを読み込む（2回目以降は何もしない）
// エンジン（ocgcore-wasm）を読み込む。
// 「伏せたカードを混ぜる」メッセージ（MSG_SHUFFLE_SET_CARD＝36）の読み方がエンジン本体と合っておらず、
// さまようミイラ・砂塵の大ハリケーンなどで止まってしまうので、その部分だけ直してから読み込む。
// カードの移動（MSG_MOVE）の「理由」も読み捨てられているので、読むように直す（破壊の演出に使う）
async function importEngine() {
  try {
    const src = await (await fetch(ENGINE_URL)).text();
    const base = ENGINE_URL.replace(/[^/]*$/, '');
    const patches = [
      // 場所（1バイト）・枚数（1バイト）のあとに、カードの位置（10バイトずつ）が残りの長さの分だけ並ぶ
      ['case 36:return{type:t,location:e.u8(),cards:Array.from({length:e.u32()},()=>({from:p(e),to:p(e)}))};',
        'case 36:{let l=e.u8(),n=e.u8(),a=[];for(;e.avail>=10;)a.push(p(e));return{type:t,location:l,count:n,cards:a.slice(0,n).map(x=>({from:x,to:x}))}}'],
      // カードの移動（MSG_MOVE＝50）：最後の「理由」（破壊・戦闘など。4バイト）も読む（破壊の演出に使う）
      ['case 50:return{type:t,card:e.u32(),from:p(e),to:p(e)};',
        'case 50:return{type:t,card:e.u32(),from:p(e),to:p(e),reason:e.avail>=4?e.u32():0};'],
    ].filter(([bad]) => src.includes(bad));
    if (!patches.length) return await import(ENGINE_URL);
    // 同じフォルダのファイルの読み込み（import … from "./…"・import("./…")）は、元の場所を指すように書き換える
    const fixed = patches.reduce((s, [bad, good]) => s.split(bad).join(good), src).replace(/(from\s*|import\s*\(\s*|import\s*)(["'])\.\//g, `$1$2${base}`);
    const url = URL.createObjectURL(new Blob([fixed], { type: 'text/javascript' }));
    return await import(url);
  } catch (e) {
    console.warn('エンジンの修正版を読み込めませんでした', e);
    return import(ENGINE_URL);
  }
}

function engineLoad(onStatus) {
  if (Engine.loading) return Engine.loading;
  Engine.loading = (async () => {
    onStatus && onStatus('自動処理の準備中…（ルール処理を読み込んでいます）');
    Engine.ocg = await importEngine();
    Engine.lib = await Engine.ocg.default({ sync: true });
    // EDOPro のカードデータ（カテゴリ番号が YGOPro と違うので、エンジンにはこちらを渡す。毎日作り直されるので日付を付けて読む）
    if (typeof EDO_CARDS === 'undefined') {
      try { await loadScript('data/edo-cards.js?d=' + new Date().toISOString().slice(0, 10)); } catch (e) { console.warn('EDOPro のカードデータを読めませんでした', e); }
    }
    // 効果の説明（選択肢の文）。EDOPro の番号順にそろえたもの
    if (typeof EDO_STRS === 'undefined') {
      try { await loadScript('data/edo-strs.js?h=' + new Date().toISOString().slice(0, 13)); } catch (e) { console.warn('効果の説明のデータを読めませんでした', e); }
    }
    onStatus && onStatus('自動処理の準備中…（共通スクリプトを読み込んでいます）');
    const texts = await Promise.all(CORE_SCRIPTS.map(n => fetchScript(n, n)));
    CORE_SCRIPTS.forEach((n, i) => { if (texts[i]) Engine.scripts.set(n, texts[i]); });
    // アニメのカード用の共通の処理（utility.lua が最後に読み込む。EDOPro では unofficial フォルダにある）
    { const t = await fetchScript('proc_unofficial.lua', 'unofficial/proc_unofficial.lua'); if (t) Engine.scripts.set('proc_unofficial.lua', t); }
    // ライディングデュエルで使うスクリプト（対戦の途中で作られるカードもあるので、先に読んでおく）
    try { await loadCardScripts(SPEED_CODES, null, 'post', true); } catch (e) { console.warn('ライディングデュエルのスクリプトを読めませんでした', e); }
    if (!Engine.scripts.has('utility.lua')) throw new Error('共通スクリプトを読み込めませんでした');
    await loadSystemStrings();
  })();
  Engine.loading.catch(() => { Engine.loading = null; });
  return Engine.loading;
}

// ---------- エラッタ（効果の変更）前の効果 ----------
// 今のカード（パスワード）→ EDOPro の pre-errata フォルダにある「エラッタ前の効果」のスクリプト
// （レッドアイズ・ダークネスメタルドラゴンは pre-errata にあるものが今の OCG の効果なので、ここには入れない）
const ERRATA = {
  16226786: 16226796, 17412721: 17412731, 21593977: 21593987, 25862681: 25862691, 33900648: 33900658, 3784434: 3784444,
  39188539: 39188549, 5043010: 5043020, 61665245: 61665255, 63394872: 63394882, 70583986: 70583996, 71525232: 71525242,
  7563579: 7563589, 76573247: 76573257, 96782886: 96782896, 9995766: 9995776,
  95727991: 511000228, 32646477: 511000229, 8131171: 511000818, 82301904: 511000819, 17484499: 511000820, 29762407: 511000821,
  57728570: 511000822, 83555666: 511000824, 43586926: 511000868, 40737112: 511001039, 26202165: 511002631, 23265594: 511002851,
  65622692: 511002852, 64500000: 511002853, 96300057: 511002901, 16227556: 511002982, 96316857: 511002983, 10248389: 511002991,
  14878871: 511002992, 50321796: 511002993, 7391448: 511002994, 87910978: 511002995, 61740673: 511002996, 77565204: 511002997,
  47355498: 511002998, 45894482: 511003006, 21502796: 511003007, 12923641: 511003008, 15894048: 511003009, 78010363: 511003012,
  28563545: 511003018, 58996430: 511003020, 99173029: 511003021, 13955608: 511003022, 80604091: 511003023, 15800838: 511003026,
  75043725: 511003027, 80168720: 511003028, 5645210: 511003054, 67159705: 511003055, 61468779: 511003062, 22446869: 511003071,
  56570271: 511003116, 15259703: 511004007, 68540058: 511006005, 79853073: 511006006, 23995346: 511006007, 55821894: 511006010,
};
const ERRATA_MODES = { post: 'エラッタ後の効果（今の効果）', pre: 'エラッタ前の効果' };
const hasErrata = id => !!ERRATA[id];
// 対戦で使うスクリプト。errata が 'pre' なら、エラッタのあったカードは「エラッタ前」のものにする
// エラッタの設定：{ mode: 全体の設定（'pre'／'post'）, pre: エラッタ前にするカード, post: エラッタ後にするカード }
// カードごとの設定（デッキ作成で選ぶ）が全体の設定より優先。古い形（'pre'／'post' の文字）も受け付ける
function errataSpec(x) {
  if (x && typeof x === 'object') return { mode: x.mode === 'pre' ? 'pre' : 'post', pre: (x.pre || []).map(Number), post: (x.post || []).map(Number) };
  return { mode: x === 'pre' ? 'pre' : 'post', pre: [], post: [] };
}
const usePre = (spec, code) => !!ERRATA[code] && (spec.pre.includes(code) || (spec.mode === 'pre' && !spec.post.includes(code)));
// デッキ（いくつでも）の、カードごとの設定（deck.errata = { カード: 'pre'／'post' }）をまとめる。同じカードで分かれたらエラッタ前
// （2人の対戦では、同じカードの効果を人ごとに変えられないため）
function errataOfDecks(mode, ...decks) {
  const pre = new Set(), post = new Set();
  for (const d of decks) for (const [id, v] of Object.entries((d && d.errata) || {})) (v === 'pre' ? pre : post).add(+id);
  for (const id of pre) post.delete(id);
  return { mode: mode === 'pre' ? 'pre' : 'post', pre: [...pre], post: [...post] };
}
function scriptFor(name, errata) {
  const m = name.match(/^c(\d+)\.lua$/);
  if (m && usePre(errataSpec(errata), +m[1]) && Engine.scripts.get('pre:' + name)) return Engine.scripts.get('pre:' + name);
  return Engine.scripts.get(name) || null;
}

// デッキのカードのスクリプトを読み込む。スクリプト内で読み込む別スクリプトも追いかける
async function loadCardScripts(codes, onStatus, errata = 'post', quiet = false) {
  // エラッタ前の効果で遊ぶときは、そのカードの「エラッタ前」のスクリプトも読む（'pre:c番号.lua' に入れる）
  const spec = errataSpec(errata);
  {
    const pre = [...new Set(codes)].filter(c => usePre(spec, c) && !Engine.scripts.has(`pre:c${c}.lua`));
    await Promise.all(pre.map(async c => { const t = await fetchScript(`c${ERRATA[c]}.lua`, `pre-errata/c${ERRATA[c]}.lua`); Engine.scripts.set(`pre:c${c}.lua`, t || ''); }));
  }
  // オリジナルカード：選んだ効果からスクリプトを作る（直したときに作り直すので、毎回作る）
  for (const code of new Set(codes)) {
    const cc = DB.byId.get(code);
    if (cc && cc.custom && typeof customLua === 'function') Engine.scripts.set(`c${code}.lua`, customLua(cc.def0));
    if (cc && cc.luaInline) Engine.scripts.set(`c${code}.lua`, cc.luaInline);   // EDOPro に無いアニメ版（data.js の EXTRA_ANIME）
  }
  const want = [...new Set(codes)].filter(c => !Engine.scripts.has(`c${c}.lua`));
  let done = 0;
  const one = async code => {
    const name = `c${code}.lua`;
    let text = await fetchScript(name, `official/${name}`);
    if (!text) text = await fetchScript(name, `pre-release/${name}`);
    // OCG でエラッタ（効果の変更）があったカードの一部は、今の OCG 版が pre-errata フォルダにある（レッドアイズ・ダークネスメタルドラゴンなど）
    if (!text) text = await fetchScript(name, `pre-errata/${name}`);
    // アニメ・漫画のカード（と、それが使う共通の処理 c420.lua など）は unofficial フォルダにある
    if (!text) text = await fetchScript(name, `unofficial/${name}`);
    // アプリのカードデータでは仮の番号のカード：EDOPro の発売前のデータの番号・正式な番号のスクリプトを使う
    for (const alt of engineAltCodes(code)) {
      if (text) break;
      text = (await fetchScript(`c${alt}.lua`, `official/c${alt}.lua`)) || (await fetchScript(`c${alt}.lua`, `pre-release/c${alt}.lua`));
    }
    // EDOPro にまだ無い発売前のカード：このアプリで書いたスクリプト（data/pre-scripts/）。効果の説明は「--str番号:文」の行に書いてある
    if (!text) { text = await fetchOwnScript(name); if (text) addOwnStrings(code, text); }
    Engine.scripts.set(name, text || '');
    onStatus && onStatus(`カードの効果を読み込み中…（${++done}／${want.length}）`);
    // 別のスクリプトの読み込み（Duel.LoadScript / Duel.LoadCardScript）
    for (const m of (text || '').matchAll(/Duel\.Load(?:Card)?Script\(\s*"([^"]+)"/g)) {
      const n = m[1];
      if (Engine.scripts.has(n)) continue;
      const cm = n.match(/^c(\d+)\.lua$/);
      if (cm) await one(+cm[1]);
      else { Engine.scripts.set(n, ''); const t = (await fetchScript(n, n)) || (await fetchScript(n, `unofficial/${n}`)) || (await fetchOwnScript(n)); Engine.scripts.set(n, t || ''); }
    }
  };
  // 同時に取りすぎないよう 8 件ずつ
  for (let i = 0; i < want.length; i += 8) await Promise.all(want.slice(i, i + 8).map(one));
  // 効果の処理（スクリプト）が見つからなかったカードを知らせる（通常モンスターなど、効果の無いカードは除く）
  const missing = want.filter(code => {
    if (Engine.scripts.get(`c${code}.lua`)) return false;
    const c = DB.byId.get(code);
    return c && !(isMonster(c) && has(c, T.NORMAL) && !has(c, T.EFFECT)) && !isToken(c);
  });
  if (!quiet && missing.length && typeof toast === 'function') {
    const names = missing.slice(0, 5).map(cardName).join('、') + (missing.length > 5 ? ` ほか${missing.length - 5}枚` : '');
    setTimeout(() => toast(`効果の処理が見つからなかったカード：${names}（このカードの効果は自動処理されません）`), 1500);
  }
}

// ---------- 表示用の文字 ----------
// ---------- 練習ツール（効果を自動処理するときの「1枚ドロー」などのボタン用） ----------
// エンジンは返答でしか進まないので、除外ゾーンに見えないカードを1枚置き、その「起動効果」としてドローなどを行う。
// こうすると「1手戻す」や保存からの再開でも、ほかの操作と同じように流し直せる。画面にはこのカードを出さない
// ---------- マスタールール（ルールだけ。禁止・制限は別） ----------
// エンジン（ocgcore）の MODE_MR1〜MODE_MR5 をそのまま使う。emz：EXモンスターゾーンがある、pzone：ペンデュラムゾーンがある（sep：魔法・罠ゾーンとは別）
const MASTER_RULES = {
  mr5: { label: 'マスタールール2020（今のルール）', short: 'MR2020', note: '2020年4月〜。EXデッキから出すリンク・ペンデュラムモンスターだけ、EXモンスターゾーンかリンク先に出します。', emz: true, pzone: true },
  mr4: { label: '新マスタールール（2017〜2020）', short: '新MR', note: '2017年3月〜2020年3月。EXデッキから出すモンスターは、すべてEXモンスターゾーンかリンク先に出します。ペンデュラムゾーンは魔法・罠ゾーンの両端です。', emz: true, pzone: true },
  mr3: { label: 'マスタールール3（2014〜2017）', short: 'MR3', note: '2014年4月〜2017年3月。EXモンスターゾーンはありません。ペンデュラムゾーンは魔法・罠ゾーンとは別（両端）です。', emz: false, pzone: true, sep: true },
  mr2: { label: 'マスタールール2（2011〜2014）', short: 'MR2', note: '2011年3月〜2014年3月。EXモンスターゾーン・ペンデュラムゾーンはありません。先攻1ターン目もドローします。', emz: false, pzone: false },
  mr1: { label: 'マスタールール（2008〜2011）', short: 'MR1', note: '2008年3月〜2011年2月。EXモンスターゾーン・ペンデュラムゾーンはありません。先攻1ターン目もドローするなど、当時の処理になります。', emz: false, pzone: false },
};

// EXモンスターゾーンの無いルール（マスタールール1〜3）にはリンクモンスターが無かったので、EXデッキに入れない（出せないようにする）
const isLinkCode = code => { const c = DB.byId.get(code); return !!(c && has(c, T.LINK)); };
const ruleExtra = (extra, rule) => (MASTER_RULES[rule] && !MASTER_RULES[rule].emz ? extra.filter(code => !isLinkCode(code)) : extra);
// 外したことを知らせる
function noteLinkRemoved(extra, rule) {
  const n = extra.length - ruleExtra(extra, rule).length;
  if (n && typeof toast === 'function') toast(`${MASTER_RULES[rule].label}にはリンクモンスターが無いので、EXデッキのリンクモンスター${n}枚は使えません（EXデッキから外して始めました）`);
}

const TOOL_CODE = 999990001;
const TOOL_LABELS = ['1枚ドロー', 'デッキから手札に加える', 'デッキから墓地へ送る', '手札をデッキに戻す', 'デッキをシャッフル', '相手の場にカードを置く', '表側で置く', '裏側でセットする'];
const TOOL_LUA = `local s,id=GetID()
function s.initial_effect(c)
	s.add(c,0,s.drtg,s.drop)
	s.add(c,1,s.decktg,s.thop)
	s.add(c,2,s.decktg,s.tgop)
	s.add(c,3,s.handtg,s.tdop)
	s.add(c,4,s.decktg,s.shop)
	s.add(c,5,s.opptg,s.oppop)
end
function s.add(c,n,tg,op)
	local e=Effect.CreateEffect(c)
	e:SetDescription(aux.Stringid(id,n))
	e:SetType(EFFECT_TYPE_IGNITION)
	e:SetRange(LOCATION_REMOVED)
	e:SetProperty(EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_CANNOT_NEGATE+EFFECT_FLAG_UNCOPYABLE+EFFECT_FLAG_CANNOT_INACTIVATE)
	e:SetTarget(tg)
	e:SetOperation(op)
	c:RegisterEffect(e)
end
function s.drtg(e,tp,eg,ep,ev,re,r,rp,chk) if chk==0 then return Duel.IsPlayerCanDraw(tp,1) end end
function s.decktg(e,tp,eg,ep,ev,re,r,rp,chk) if chk==0 then return Duel.GetFieldGroupCount(tp,LOCATION_DECK,0)>0 end end
function s.handtg(e,tp,eg,ep,ev,re,r,rp,chk) if chk==0 then return Duel.GetFieldGroupCount(tp,LOCATION_HAND,0)>0 end end
function s.drop(e,tp) Duel.Draw(tp,1,REASON_RULE) end
function s.thop(e,tp)
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_ATOHAND)
	local g=Duel.SelectMatchingCard(tp,nil,tp,LOCATION_DECK,0,1,1,nil)
	if #g>0 then Duel.SendtoHand(g,nil,REASON_RULE) Duel.ShuffleDeck(tp) end
end
function s.tgop(e,tp)
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_TOGRAVE)
	local g=Duel.SelectMatchingCard(tp,nil,tp,LOCATION_DECK,0,1,1,nil)
	if #g>0 then Duel.SendtoGrave(g,REASON_RULE) Duel.ShuffleDeck(tp) end
end
function s.tdop(e,tp)
	Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_TODECK)
	local g=Duel.SelectMatchingCard(tp,nil,tp,LOCATION_HAND,0,1,1,nil)
	if #g>0 then Duel.SendtoDeck(g,nil,SEQ_DECKSHUFFLE,REASON_RULE) end
end
function s.shop(e,tp) Duel.ShuffleDeck(tp) end
-- 相手の場に好きなカードを置く（カード名を宣言 → モンスターは相手の場に特殊召喚・魔法罠は相手の魔法罠ゾーンに置く。置く場所は自分で選ぶ）
function s.opptg(e,tp,eg,ep,ev,re,r,rp,chk) if chk==0 then return Duel.GetLocationCount(1-tp,LOCATION_MZONE,tp)>0 or Duel.GetLocationCount(1-tp,LOCATION_SZONE,tp)>0 end end
function s.oppop(e,tp)
	local code=Duel.AnnounceCard(tp)
	local tc=Duel.CreateToken(1-tp,code)
	if not tc then return end
	if tc:IsType(TYPE_MONSTER) then
		if Duel.GetLocationCount(1-tp,LOCATION_MZONE,tp)<=0 then return end
		Duel.SpecialSummon(tc,0,tp,1-tp,true,true,POS_FACEUP_ATTACK+POS_FACEUP_DEFENSE+POS_FACEDOWN_DEFENSE)
	elseif tc:IsType(TYPE_FIELD) then
		Duel.MoveToField(tc,tp,1-tp,LOCATION_FZONE,POS_FACEUP,true)
	else
		if Duel.GetLocationCount(1-tp,LOCATION_SZONE,tp)<=0 then return end
		local op=Duel.SelectOption(tp,aux.Stringid(id,6),aux.Stringid(id,7))
		Duel.MoveToField(tc,tp,1-tp,LOCATION_SZONE,op==0 and POS_FACEUP or POS_FACEDOWN,true)
		if op==1 then
			-- 置いたターンでも発動できるようにする（相手が伏せていた想定）
			local e1=Effect.CreateEffect(tc)
			e1:SetType(EFFECT_TYPE_SINGLE)
			e1:SetCode(EFFECT_TRAP_ACT_IN_SET_TURN)
			e1:SetProperty(EFFECT_FLAG_SET_AVAILABLE)
			e1:SetReset(RESET_EVENT+RESETS_STANDARD)
			tc:RegisterEffect(e1)
			local e2=e1:Clone()
			e2:SetCode(EFFECT_QP_ACT_IN_SET_TURN)
			tc:RegisterEffect(e2)
		end
	end
end
`;
// ---------- ライディングデュエル（アニメのルール） ----------
// 5D's：両方のフィールドゾーンに「スピード・ワールド２（アニメ）」（EDOPro の「ライディングデュエル」のルールカードの処理を、聞かずに使う）
// ARC-V：アクションデュエルとして、両方のフィールドゾーンにアクションフィールド「クロス・オーバー・アクセル」
// 対戦の初めに、見えないルール用のカード（除外ゾーン）が準備をする
const RULE_CODE = 999990002;
const SPEED_MODES = { '': '通常のデュエル', turbo: "スピードデュエル（5D's版：スピード・ワールド２）", action: 'スピードデュエル（ARC-V版：クロス・オーバー・アクセル）' };
const SPEED_WORLD2 = 511600374, CROSSOVER_ACCEL = 151000013;
const SPEED_FIELDS = new Set([511600371, 511600372, 511600373, 511600374, 151000013]);
// アクションデュエルの処理（c151000000）の説明の文
const ACTION_LABELS = { 0: 'アクションカードを拾う', 1: 'アクションカードを取り合う（じゃんけん）', 2: 'アクションカードを見つけられなかった', 7: '手札のアクション魔法を発動する' };
// 前もって読み込んでおくスクリプト（ルールカード・フィールド・アクションカード）
const SPEED_CODES = [110000000, 511600371, 511600372, 511600373, SPEED_WORLD2, 151000000, CROSSOVER_ACCEL,
  150000001, 150000005, 150000020, 150000021, 150000022, 150000024, 150000068, 150000033, 150000047, 150000042, 150000011, 150000044];
const ruleLua = mode => `local s,id=GetID()
function s.initial_effect(c)
	local e1=Effect.CreateEffect(c)
	e1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)
	e1:SetCode(EVENT_ADJUST)
	e1:SetRange(LOCATION_REMOVED)
	e1:SetProperty(EFFECT_FLAG_UNCOPYABLE+EFFECT_FLAG_CANNOT_DISABLE)
	e1:SetOperation(s.op)
	c:RegisterEffect(e1)
end
function s.op(e,tp)
	local c=e:GetHandler()
	e:Reset()
${mode === 'turbo' ? `	-- EDOPro の「ライディングデュエル」の処理で、2人とも「スピード・ワールド２（アニメ）」を選んだことにする
	local turbo=Duel.LoadCardScript("c110000000.lua")
	local yn,rnd=Duel.SelectYesNo,Duel.GetRandomNumber
	Duel.SelectYesNo=function() return false end
	Duel.GetRandomNumber=function() return 4 end
	turbo.op(c)
	Duel.SelectYesNo,Duel.GetRandomNumber=yn,rnd` : `	-- アクションデュエル：アクションフィールドに「クロス・オーバー・アクセル」を選んだことにする
	Duel.LoadCardScript("c151000000.lua")
	local orig=ActionDuel.op
	ActionDuel.op=function(...)
		local yn,ann=Duel.SelectYesNo,Duel.AnnounceCard
		local asked=false
		Duel.SelectYesNo=function() if asked then return false end asked=true return true end
		Duel.AnnounceCard=function() return ${CROSSOVER_ACCEL} end
		orig(...)
		Duel.SelectYesNo,Duel.AnnounceCard=yn,ann
		ActionDuel.op=orig
	end
	ActionDuel.Start()`}
end
`;
const isToolCode = code => code === TOOL_CODE || code === RULE_CODE;
const cardName = code => { if (code === TOOL_CODE) return '練習ツール'; if (code === RULE_CODE) return 'ルール'; const c = DB.byId.get(code); return c ? c.name : `カード${code}`; };
function descText(desc) {
  const d = BigInt(desc || 0);
  const code = Number(d >> 20n), idx = Number(d & 0xfffffn);
  if (code === TOOL_CODE) return TOOL_LABELS[idx] || '練習ツール';
  if (code === 151000000) return ACTION_LABELS[idx] || 'アクションデュエル';
  if (code) {
    const c = DB.byId.get(code);
    if (c && c.custom) return (c.jaStrs || [])[idx] || `「${c.name}」の効果${idx + 1}`;   // オリジナルカード
    if (c && c.anime) return (c.strs || [])[idx] || `「${c.name}」の効果${idx + 1}`;   // アニメのカード（説明は英語）
    // EDOPro の番号順の説明があればそれを使う（YGOPro 用の日本語の説明は番号の並びが違うことが多く、別の効果の説明になってしまう）
    if (OWN_STRS[code] && OWN_STRS[code][idx]) return OWN_STRS[code][idx];   // このアプリで書いたスクリプトのカード
    const s = typeof EDO_STRS !== 'undefined' ? (EDO_STRS[code] || [])[idx] : (c && c.jaStrs && c.jaStrs[idx]);
    return s || `「${cardName(code)}」の効果${idx + 1}`;
  }
  const s = Engine.sys.get(idx) || '';
  return s.includes('%') ? '' : s;   // 「[%ls]の…」のような埋め込み前提の文は使わない
}
const placeText = (con, loc, seq) => {
  const side = con === Engine.me ? '' : '相手の';
  if (loc === LOC.MZONE) return side + (seq >= 5 ? 'EXモンスターゾーン' : `モンスターゾーン${seq + 1}`);
  if (loc === LOC.SZONE) return side + (seq === 5 ? 'フィールドゾーン' : seq === 6 ? 'ペンデュラムゾーン（左）' : seq === 7 ? 'ペンデュラムゾーン（右）' : `魔法・罠ゾーン${seq + 1}`);
  return side + (LOC_NAME[loc & ~LOC.OVERLAY] || '') + (loc & LOC.OVERLAY ? 'のX素材' : '');
};

// ---------- 1回の対戦 ----------
// main/extra：自分のデッキ（カードid）。handIds：初手に入れるカード（省略時はランダムに引く）
// opp：相手のデッキ {main, extra}（省略時は何もしない相手）。chainMode：チェーン確認（'auto' / 'always' / 'off'）
class AutoDuel {
  constructor({ main, extra, handIds, handSize = 5, seed, opp = null, chainMode = 'auto', autoTrigger = false, firstDraw = false, net = null, tools = false, rule = 'mr5', speed = '', errata = 'post', sv = 2 }) {
    this.speed = SPEED_MODES[speed] && speed ? speed : '';   // ライディングデュエル（'turbo'＝5D's／'action'＝ARC-V）
    // デッキの混ぜ方の版：2＝プレイヤーごとに別の乱数で混ぜる。1＝前の版（2人のデッキを1つの乱数で続けて混ぜる。前に保存した盤面・記録用）
    this.sv = sv === 1 ? 1 : 2;
    this.errata = errataSpec(errata);   // エラッタのあったカードを、エラッタ前の効果で処理するか（全体の設定とカードごとの設定）
    this.rule = MASTER_RULES[rule] ? rule : 'mr5';   // マスタールール mr1〜mr5（mr3 はペンデュラムゾーンが別＝魔法・罠ゾーンの6・7番）
    this.tools = tools && !net;   // 練習ツール（ドローなどのボタン）を使う。前に保存した盤面（ツールなし）と並びが変わらないよう、新しく始めたときだけ
    // net：対戦（2人がそれぞれ同じエンジンを動かす）。{ me: 自分の番号（0＝先攻）, decks: [[先攻のmain, extra], [後攻のmain, extra]] }
    this.net = net;
    // 観戦：どちらのプレイヤーの選択も自分では答えず、2人の画面から届く返答（applyRemote）だけで進める
    this.spectate = !!(net && net.spectate);
    this.firstDraw = firstDraw;   // 先攻1ターン目もドローする（昔のルールなど）
    this.autoTrigger = autoTrigger;   // オンなら、召喚・特殊召喚したカード自身の任意の効果も聞かずに発動する（強制の効果はいつも自動）
    this.main = main; this.extra = extra; this.handIds = handIds || null; this.handSize = handSize;
    this.opp = opp && opp.main && opp.main.length ? opp : null;
    this.chainMode = chainMode;
    this.me = net ? net.me : handSize === 6 ? 1 : 0;   // 後攻なら相手が先に動く
    this.seed = seed || [...crypto.getRandomValues(new Uint32Array(4))].map(BigInt);
    this.responses = [];     // これまでの返答（元に戻すときは最初からやり直して、ここを途中まで流し直す）
    this.userMarks = [];     // 自分が選んだ返答の位置
    this.labels = {};        // 自分の行動の説明（巻き戻しの一覧用）。返答の位置 → 文
  }

  create() {
    if (this.net) return this.netCreate();
    const L = Engine.lib, O = Engine.ocg;
    if (this.h) L.destroyDuel(this.h);
    this.log = []; this.pending = null; this.drawWait = false; this.attacking = null; this.knownSets = new Map(); this.hint = 0; this.ended = null; this.turn = 0; this.turnPlayer = 0; this.phase = 0;
    this.lp = [8000, 8000]; this.chain = []; this.events = []; this.retries = 0; this.locks = []; this.oppAdded = 0; this.oppAddedAsked = 0;
    this.justSummoned = new Set();   // 召喚・特殊召喚したばかりのカードの位置（誘発効果を自動で発動するため）
    this.justMoved = new Set();      // 直前に動いたカードの行き先（墓地へ送られた場合などの誘発を聞くため）
    this.used = new Map();   // このターンに自分が使った効果（カードid → Stringid の番号の集合。'proc'＝自分の方法での特殊召喚）
    this.rng = seededRandom(Number(BigInt(this.seed[1]) & 0xffffffffn) || 7);   // 相手の判断用（やり直しで同じになるように）
    const team = n => ({ drawCountPerTurn: 1, startingDrawCount: n, startingLP: 8000 });
    this.h = L.createDuel({
      flags: O.OcgDuelMode['MODE_' + this.rule.toUpperCase()] | (this.firstDraw ? O.OcgDuelMode.FIRST_TURN_DRAW : 0n),
      seed: this.seed,
      team1: team(this.me === 0 ? (this.handIds ? 0 : this.handSize) : this.oppDraw()),
      team2: team(this.me === 1 ? (this.handIds ? 0 : 5) : this.oppDraw()),
      cardReader: code => engineCardData(code),
      scriptReader: name => scriptFor(name, this.errata),
      errorHandler: (type, text) => { if (type === 0) console.warn('ocgcore', text); },
    });
    if (!this.h) throw new Error('対戦を作れませんでした');
    L.loadScript(this.h, 'constant.lua', Engine.scripts.get('constant.lua'));
    L.loadScript(this.h, 'utility.lua', Engine.scripts.get('utility.lua'));
    const me = this.me; Engine.me = me;
    const add = (team, code, location, position = POS.FD_ATK) =>
      L.duelNewCard(this.h, { team, duelist: 0, code, controller: team, location, sequence: 2, position });
    const rest = [...this.main];
    if (this.handIds) for (const id of this.handIds) { const i = rest.indexOf(id); if (i >= 0) { rest.splice(i, 1); add(me, id, LOC.HAND, POS.FD_ATK); } }
    // デッキはこちらで混ぜる（エンジンは混ぜない）。やり直しで同じ順になるよう seed から作る乱数を使う
    const shared = seededRandom(Number(BigInt(this.seed[0]) & 0xffffffffn) || 1);
    for (const id of this.deckShuffler(me, shared)(rest)) add(me, id, LOC.DECK);
    for (const id of ruleExtra(this.extra, this.rule)) add(me, id, LOC.EXTRA);
    if (this.tools) { Engine.scripts.set(`c${TOOL_CODE}.lua`, TOOL_LUA); add(me, TOOL_CODE, LOC.REMOVED, POS.FU_ATK); }
    if (this.speed) { Engine.scripts.set(`c${RULE_CODE}.lua`, ruleLua(this.speed)); add(0, RULE_CODE, LOC.REMOVED, POS.FU_ATK); }
    if (this.opp) {
      const rest = [...this.opp.main];
      // 相手の初手を指定したとき（誘発練習）：そのカードを手札に置き、残りを引く
      for (const id of this.opp.handIds || []) { const i = rest.indexOf(id); if (i >= 0) rest.splice(i, 1); add(1 - me, id, LOC.HAND); }
      for (const id of this.deckShuffler(1 - me, shared)(rest)) add(1 - me, id, LOC.DECK);
      for (const id of ruleExtra(this.opp.extra || [], this.rule)) add(1 - me, id, LOC.EXTRA);
    } else {
      for (let i = 0; i < 40; i++) add(1 - me, OPP_FILLER, LOC.DECK);
    }
    L.startDuel(this.h);
  }

  // 試しに発動してみて、何か起きるか（効果が使える・サーチなどの処理がある）を調べる。
  // 今の対戦をそのまま複製して試すので、本当の盤面は変わらない。index は今の SELECT_IDLECMD の activates の番号
  // デッキを混ぜる関数。プレイヤー（0・1）ごとに別の乱数（seed の1つ目・4つ目から作る）。前の版（sv 1）は2人で1つの乱数を続けて使う
  deckShuffler(p, shared) {
    const rand = this.sv === 1 ? shared : seededRandom(Number(BigInt(this.seed[p === 0 ? 0 : 3]) & 0xffffffffn) || p + 1);
    return a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  }

  // kind：'idle'＝メインフェイズの行動の選択の activates[index]。'chain'＝チェーンの確認（SELECT_CHAIN）の selects[index]
  probeActivate(index, kind = 'idle') {
    const chainKind = kind === 'chain';
    const t = new this.constructor({ main: this.main, extra: this.extra, handIds: this.handIds, handSize: this.handSize, seed: this.seed, opp: this.opp, chainMode: chainKind ? 'always' : 'off', autoTrigger: true, net: this.net, tools: this.tools, rule: this.rule, speed: this.speed, errata: this.errata, sv: this.sv });
    try {
      t.noUselessCheck = true;   // 複製の中では、この確認をもう一度しない
      t.create();
      t.run(this.history());
      const p = t.pending;
      const list = !p ? null : chainKind ? (p.type === MSG.SELECT_CHAIN ? p.selects : null) : (p.type === MSG.SELECT_IDLECMD ? p.activates : null);
      if (!list || !list[index]) return true;   // うまく試せないときは止めない
      const code = list[index].code;
      const stats = () => { const q = t.query(); return [0, 1].map(pl => q[pl].m.map(c => (c && c.code ? `${c.code}:${c.attack}:${c.defense}:${c.level}` : '-')).join(',')).join('|'); };
      const before = stats();
      t.probing = code; t.probeHits = 0; t.events = []; t.probeChain = chainKind;
      t.respond(chainKind ? { type: RES.SELECT_CHAIN, index } : { type: RES.SELECT_IDLECMD, action: IDLE.ACTIVATE, index }, false, true);
      t.run();
      // ほかのカードが動いた（サーチ・特殊召喚など）／LPが変わった
      if (t.events.some(e => (e.t === 'move' && e.code !== code) || (e.t === 'chain' && e.code !== code) || e.t === 'summon')) return true;
      if (t.probeHits > 0) return true;
      if (t.lp[0] !== this.lp[0] || t.lp[1] !== this.lp[1]) return true;
      if (stats() !== before) return true;   // 攻撃力などが変わった（ずっと続く効果が働いた）
      if (chainKind) return false;   // チェーンの確認では、発動したときに起きることだけを見る（あとで使える効果は、メインフェイズで発動すればよい）
      // 発動したあと、そのカードの効果がすぐ使える
      const q = t.pending;
      // （同じ名前のカードがほかにもあるときは、前から発動できたものは数えない）
      const key = a => `${a.code}@${a.location}:${a.sequence}:${a.description}`;
      const had = new Set(list.filter((_, j) => j !== index).map(key));
      if (q && q.type === MSG.SELECT_IDLECMD && q.activates.some(a => a.code === code && !had.has(key(a)))) return true;
      // 発動したあと、できることが増えた（「このターン、もう1度召喚できる」など）
      const n = (x, k) => (x && x[k] ? x[k].length : 0);
      if (q && q.type === MSG.SELECT_IDLECMD && ['summons', 'special_summons', 'monster_sets', 'spell_sets'].some(k => n(q, k) > n(p, k))) return true;
      return false;
    } catch (e) {
      console.warn('試し発動に失敗', e);
      return true;
    } finally {
      if (t.h) Engine.lib.destroyDuel(t.h);
    }
  }

  // 対戦：両方の画面で同じになるよう、先攻（0番）→後攻（1番）の順に、同じ乱数でデッキを混ぜて並べる
  netCreate() {
    const L = Engine.lib, O = Engine.ocg;
    if (this.h) L.destroyDuel(this.h);
    this.log = []; this.pending = null; this.remoteAsk = null; this.cpuWait = null; this.cpuThink = null; this.drawWait = false; this.attacking = null; this.knownSets = new Map(); this.leaving = 0; this.phaseWin = false; this.hint = 0; this.ended = null; this.turn = 0; this.turnPlayer = 0; this.phase = 0;
    this.lp = [8000, 8000]; this.chain = []; this.events = []; this.retries = 0; this.locks = []; this.oppAdded = 0; this.oppAddedAsked = 0;
    this.justSummoned = new Set(); this.justMoved = new Set(); this.used = new Map();
    this.rng = seededRandom(Number(BigInt(this.seed[1]) & 0xffffffffn) || 7);
    const team = { drawCountPerTurn: 1, startingDrawCount: 5, startingLP: 8000 };
    this.h = L.createDuel({
      flags: O.OcgDuelMode['MODE_' + this.rule.toUpperCase()] | (this.firstDraw ? O.OcgDuelMode.FIRST_TURN_DRAW : 0n),
      seed: this.seed, team1: team, team2: team,
      cardReader: code => engineCardData(code),
      scriptReader: name => scriptFor(name, this.errata),
      errorHandler: (type, text) => { if (type === 0) console.warn('ocgcore', text); },
    });
    if (!this.h) throw new Error('対戦を作れませんでした');
    L.loadScript(this.h, 'constant.lua', Engine.scripts.get('constant.lua'));
    L.loadScript(this.h, 'utility.lua', Engine.scripts.get('utility.lua'));
    Engine.me = this.me;
    const shared = seededRandom(Number(BigInt(this.seed[0]) & 0xffffffffn) || 1);
    this.net.decks.forEach(([main, extra], p) => {
      for (const code of this.deckShuffler(p, shared)([...main])) L.duelNewCard(this.h, { team: p, duelist: 0, code, controller: p, location: LOC.DECK, sequence: 2, position: POS.FD_ATK });
      for (const code of ruleExtra(extra, this.rule)) L.duelNewCard(this.h, { team: p, duelist: 0, code, controller: p, location: LOC.EXTRA, sequence: 2, position: POS.FD_ATK });
    });
    if (this.speed) { Engine.scripts.set(`c${RULE_CODE}.lua`, ruleLua(this.speed)); L.duelNewCard(this.h, { team: 0, duelist: 0, code: RULE_CODE, controller: 0, location: LOC.REMOVED, sequence: 2, position: POS.FU_ATK }); }
    L.startDuel(this.h);
  }
  // 対戦：相手の画面から届いた返答を流す（相手が選ぶ番のときだけ）
  applyRemote(res) {
    if (!this.remoteAsk) return false;
    this.lastAsk = this.remoteAsk; this.remoteAsk = null;
    this.respond(res, true);
    return true;
  }

  // ドローフェイズで止めていたところから、ドローして続きを進める（画面をタッチしたとき）
  resumeDraw() {
    if (!this.drawWait) return false;
    this.drawWait = false;
    this.run();
    return true;
  }

  // 止めていた CPU の考える選択（cpuThink）を考えて答え、続きを進める
  resumeThink() {
    const ask = this.cpuThink;
    if (!ask) return false;
    this.cpuThink = null;
    const auto = cpuAnswer(ask, this);
    if (!auto) { this.pending = ask; return true; }
    // 目に見える行動は、いつもどおり一度止めて画面に見せてから行う
    if (this.cpuSlow && cpuVisible(ask, auto)) { this.cpuWait = auto; return true; }
    this.respond(auto, true);
    return true;
  }

  // 止めていた CPU の行動を行って、続きを進める
  resumeCpu() {
    const res = this.cpuWait;
    if (!res) return false;
    this.cpuWait = null;
    this.respond(res, true);
    return true;
  }

  // 相手が最初に引く枚数（初手を指定したら、その分だけ減らす）
  oppDraw() { return Math.max(0, 5 - ((this.opp && this.opp.handIds) || []).length); }

  start() { this.create(); this.run(); }

  // 自分の入力が必要になるまで進める。replay：前に記録した返答（{res, user}）を順に流し直す
  run(replay) {
    const L = Engine.lib;
    for (let guard = 0; guard < 100000; guard++) {
      const status = L.duelProcess(this.h);
      const msgs = L.duelGetMessage(this.h);
      let ask = null;
      for (const m of msgs) {
        // 答えが通らなかった（RETRY）：エンジンは同じ選択を送り直さないので、直前の選択をもう一度聞く
        if (m.type === MSG.RETRY) { if (!this.retry && ++this.retries > 400) throw new Error('処理が先に進めなくなりました'); this.retry = true; ask = this.lastAsk; continue; }
        // 新しい選択が来たら、答えが通らなかった回数を数え直す（対戦全体で数えると、長い対戦で止まってしまう）
        if (isSelectMsg(m)) { ask = m; this.retries = 0; } else this.onInfo(m);
        // 自分のドローフェイズになったら、画面をタッチするまでドローしない（drawTap：一人回し・対戦の画面の対戦だけ。記録の流し直し中は止めない）
        if (this.drawTap && m.type === MSG.NEW_PHASE && m.phase === 1 && this.turnPlayer === this.me && (this.turn > 1 || this.firstDraw) && !(replay && replay.length)) this.drawWait = true;
      }
      if (status === 0 || this.ended) { this.pending = null; return; }   // 対戦終了（勝ち負けが決まったら、それ以上は進めない）
      if (this.drawWait) { this.pending = null; return; }
      if (status === 2) continue;
      if (!ask) continue;
      // 自分が次の行動を選ぶ時点で、召喚したばかりのカードの記録は消す（誘発の機会は終わっている）
      if (ask.player === this.me && (ask.type === MSG.SELECT_IDLECMD || ask.type === MSG.SELECT_BATTLECMD)) { this.justSummoned.clear(); this.justMoved.clear(); this.summonWin = false; }
      this.lastAsk = ask;
      if (replay && replay.length) { const r = replay.shift(); this.replaying = true; try { this.respond(r.res, !r.user, true); } finally { this.replaying = false; } continue; }
      // 記録の再生：記録した返答が終わったら、そこで止める（CPU や自動の返答で先へ進めない）
      if (this.replayOnly) { this.pending = ask; return; }
      // チェーンの確認での試し発動：チェーンの解決が終わったら、そこで止める（その先のフェイズ・ターンの出来事を混ぜない）
      if (this.probeDone) { this.pending = ask; return; }
      // 試し発動中（probeActivate）：自分の選択は自動で答え、意味のある選択が出たかを数える
      if (this.probing && ask.player === this.me && ask.type !== MSG.SELECT_IDLECMD && ask.type !== MSG.SELECT_BATTLECMD) {
        if (probeMeaningful(ask, this.probing)) this.probeHits++;
        let pa = probeAnswer(ask, this.me);
        if (this.retry && this.lastWasAuto) { if (!this.altTry || this.altTry.type !== ask.type) this.altTry = { type: ask.type, list: altAnswers(ask), n: 0 }; pa = this.altTry.list[this.altTry.n++]; if (!pa) throw new Error('処理が先に進めなくなりました'); }
        this.respond(pa, true, true); continue;
      }
      // 先読み用の複製：相手（CPU）の番で一度止まる（ここから候補の手を試す）
      if (this.stopAtCpu && ask.player !== this.me) { this.stopAtCpu = false; this.pending = ask; return; }
      // 対戦：相手が選ぶ番は、相手の画面から返答が届くのを待つ
      if (this.net && (this.spectate || ask.player !== this.me)) { this.pending = null; this.remoteAsk = ask; return; }
      // 相手の番の入力と、聞くまでもない確認は自動で返す
      // CPU の先読み（noThink の複製）の中では、練習する人の答えも決める：分かっている伏せカードは使ってくるものとして考える
      // CPU が時間をかけて考える選択（妨害の判断・展開の計画など）：押したボタンの反応を先に画面へ出すため、一度止める。
      // 画面の側が描き直してから resumeThink を呼んで考える（考えている間は画面が止まるので、その前に「考えています」と出す）
      if (this.deferThink && !this.noThink && this.opp && ask.player !== this.me && !(this.retry && this.lastWasAuto) && cpuThinksLong(ask, this)) { this.cpuThink = ask; this.pending = null; return; }
      let auto = ask.player !== this.me ? (this.opp ? cpuAnswer(ask, this) : autoAnswer(ask)) : this.noThink ? humanSimAnswer(ask, this) : skippable(ask, this);
      // 自動の答えが通らなかった（同じ選択をもう一度聞かれた）：別の答えを順に試す。自分の選択で試し尽くしたら、画面で選んでもらう
      if (auto && this.retry && this.lastWasAuto) {
        if (!this.altTry || this.altTry.type !== ask.type) this.altTry = { type: ask.type, list: altAnswers(ask), n: 0 };
        auto = this.altTry.list[this.altTry.n++] || null;
        if (!auto && ask.player !== this.me) throw new Error('処理が先に進めなくなりました');
      } else this.altTry = null;
      // CPU が目に見える行動（召喚・発動・攻撃など）をするときは、一度止めて画面に見せてから進める（cpuSlow のときだけ）
      if (auto && this.cpuSlow && !this.probing && ask.player !== this.me && this.opp && cpuVisible(ask, auto)) { this.cpuWait = auto; this.pending = null; return; }
      if (auto) { this.respond(auto, true, true); continue; }
      this.pending = ask;
      return;
    }
  }

  markUsed(code, key) { if (!this.used.has(code)) this.used.set(code, new Set()); this.used.get(code).add(key); }

  respond(res, auto, inner) {
    // フェイズを進める返答：次のフェイズになるまで「今のフェイズを終わろうとしている」と覚えておく（チェーンの確認で使う）
    if ((res.type === RES.SELECT_IDLECMD && (res.action === IDLE.TO_BP || res.action === IDLE.TO_EP)) || (res.type === RES.SELECT_BATTLECMD && (res.action === BATTLE.TO_M2 || res.action === BATTLE.TO_EP))) this.leaving = this.phase;
    // フェイズの変わり目（フェイズを終えるとき・新しいフェイズに入ったとき）かどうか。召喚・発動など別の行動をしたら外す
    if (this.leaving) this.phaseWin = true;
    else if (res.type === RES.SELECT_IDLECMD || res.type === RES.SELECT_BATTLECMD || (res.type === RES.SELECT_CHAIN && res.index != null)) this.phaseWin = false;
    // 手札などから自分の方法で特殊召喚するとき（「①の方法による特殊召喚は1ターンに1度」の記録用）
    const src = this.pending || this.lastAsk;
    // 攻撃するモンスターの攻撃力を覚えておく（CPU が攻撃の対象を選ぶときに使う）
    if (res.type === RES.SELECT_BATTLECMD && res.action === BATTLE.ATTACK && src && src.attacks && src.attacks[res.index]) {
      const a = src.attacks[res.index];
      try { const c = this.query()[a.controller].m[a.sequence]; this.attacker = c ? c.attack : null; } catch { this.attacker = null; }
    }
    if (!auto && res.type === RES.SELECT_IDLECMD && res.action === IDLE.SPSUMMON && src && src.special_summons) { const c = src.special_summons[res.index]; this.procCode = c && c.location !== LOC.EXTRA ? c.code : 0; }
    if (!auto && (res.type === RES.SELECT_IDLECMD || res.type === RES.SELECT_BATTLECMD)) this.labels[this.responses.length] = describeAction(res, src, this);
    if (!auto) this.userMarks.push(this.responses.length);
    this.responses.push(res);
    // 対戦：自分が選ぶ番の返答は、相手の画面にも送る（流し直し中は送らない）
    if (this.net && this.onSend && !this.replaying && src && src.player === this.me) this.onSend(res, this.responses.length - 1);
    this.retry = false;
    this.lastWasAuto = !!auto;
    if (!auto) { this.retries = 0; this.altTry = null; }
    Engine.lib.duelSetResponse(this.h, res);
    if (!inner) { this.pending = null; this.run(); }
  }

  // これまでの返答（自分が選んだものかどうか付き）
  history(upto = this.responses.length) {
    const mine = new Set(this.userMarks);
    return this.responses.slice(0, upto).map((res, i) => ({ res, user: mine.has(i) }));
  }

  // 自分の操作を1つ戻す（最後に「召喚する」「発動する」などを選ぶ前まで）。最初から返答を流し直す
  undo() {
    const acts = this.actions();
    if (!acts.length) return false;
    return this.rewindTo(acts[acts.length - 1].at);
  }

  // これまでの自分の行動（召喚・発動・フェイズ移動など）の一覧。at＝その行動の返答の位置
  actions() {
    const isAction = r => r.type === RES.SELECT_IDLECMD || r.type === RES.SELECT_BATTLECMD;
    return this.userMarks.filter(i => isAction(this.responses[i])).map(i => ({ at: i, label: this.labels[i] || '操作' }));
  }

  // 巻き戻し：指定した行動の直前の状態に戻す（最初から返答を流し直す）
  rewindTo(at) {
    const items = this.history(at);
    this.responses = []; this.userMarks = []; this.labels = {};
    this.create();
    this.run(items);
    return true;
  }
  restart() { this.responses = []; this.userMarks = []; this.labels = {}; this.start(); }

  addLog(text) { this.log.push(`[T${this.turn || 1}] ${text}`); }
  who(con) { return con === this.me ? '' : '相手の'; }

  onInfo(m) {
    switch (m.type) {
      case MSG.HINT: if (m.hint_type === 3) { if (m.player === this.me) this.hint = m.hint; else this.cpuHint = m.hint; } break;   // 選ぶときの説明（相手（CPU）の分は cpuHint）
      case MSG.NEW_TURN: this.used = new Map(); this.turn++; this.turnPlayer = m.player; this.addLog(`---- ${m.player === this.me ? '自分' : '相手'}のターン ----`); this.events.push({ t: 'turn', player: m.player, turn: this.turn }); break;
      case MSG.NEW_PHASE: this.phase = m.phase; this.phaseWin = true; if (this.turnPlayer === this.me) this.addLog(PHASE_NAME[m.phase] || 'フェイズ'); this.leaving = 0; this.events.push({ t: 'phase', phase: m.phase, player: this.turnPlayer, turn: this.turn }); break;
      case MSG.DRAW:
        if (m.player === this.me) this.addLog(`ドロー：${m.drawn.map(d => cardName(d.code & 0x7fffffff)).join('、')}`);
        this.events.push({ t: 'draw', player: m.player, n: m.drawn.length });   // ドローの演出用
        // ドローしたカードも「動いたばかり」として覚える（「このカードをドローした時」の効果を聞くため。レイズ・ムーンなど）
        if (m.player === this.me) for (const x of m.drawn) this.justMoved.add(`${this.me}-${LOC.HAND}-c${x.code & 0x7fffffff}`);
        // 相手がドローフェイズ以外でドローした（ドロール＆ロックバードなどを使える）。最初の手札・ドローフェイズのドローは数えない
        if (m.player !== this.me && this.turn > 0 && this.phase !== 1) this.oppAdded = (this.oppAdded || 0) + 1;
        break;
      case MSG.SUMMONING: this.justSummoned.add(locKey(m.controller, m.location, m.sequence)); this.addLog(`${this.who(m.controller)}${cardName(m.code)} を通常召喚`); this.events.push({ t: 'summon', code: m.code, con: m.controller, loc: m.location, seq: m.sequence }); break;
      case MSG.SPSUMMONING: if (this.procCode === m.code && !this.chain.length) { this.markUsed(m.code, 'proc'); this.procCode = 0; } this.justSummoned.add(locKey(m.controller, m.location, m.sequence)); this.addLog(`${this.who(m.controller)}${cardName(m.code)} を特殊召喚`); this.events.push({ t: 'summon', code: m.code, con: m.controller, loc: m.location, seq: m.sequence, special: true }); break;
      case MSG.FLIPSUMMONING: this.justSummoned.add(locKey(m.controller, m.location, m.sequence)); this.addLog(`${this.who(m.controller)}${cardName(m.code)} を反転召喚`); break;
      case MSG.CHAINING: {
        const link = { code: m.code, con: m.controller, loc: m.location, seq: m.sequence, desc: descText(m.description), n: m.chain_size };
        if (m.code === TOOL_CODE) { this.chain.push(link); this.addLog(`練習の操作：${link.desc}`); break; }   // 練習ツール：演出やチェーンの表示には出さない
        this.chain.push(link); this.events.push({ t: 'chain', ...link });
        if (m.controller === this.me) { const dc = Number(BigInt(m.description || 0) >> 20n); this.markUsed(m.code, dc && (dc === m.code || dc === (DB.byId.get(m.code) || {}).alias) ? Number(BigInt(m.description) & 0xfffffn) : '?'); }
        this.addLog(`チェーン${m.chain_size}：${this.who(m.controller)}${cardName(m.code)} の効果を発動（${link.desc || '効果'}）`); break;
      }
      case MSG.CHAIN_SOLVING: this.solving = m.chain_size; break;   // チェーンの解決中（何番目を解決しているか）
      case MSG.CHAIN_SOLVED: this.chain.pop(); break;
      case MSG.CHAIN_END: this.chain = []; this.solving = 0; this.summonWin = false; if (this.probeChain) this.probeDone = true; break;   // チェーンの解決後は「召喚・特殊召喚に成功した時」の場面ではない
      // 召喚・特殊召喚・反転召喚に成功した：その直後の場面（奈落の落とし穴・神の宣告などで反応できる）。チェーン確認「自動」でも聞く
      case MSG.SUMMONED: case MSG.SPSUMMONED: case MSG.FLIPSUMMONED: this.summonWin = true; break;
      case MSG.CHAIN_NEGATED: case MSG.CHAIN_DISABLED: {
        // 無効になったチェーン（演出用に、どのカードかを残す）
        const link = this.chain.find(l => l.n === m.chain_size) || this.chain[this.chain.length - 1];
        if (link) this.events.push({ t: 'negate', code: link.code, con: link.con, loc: link.loc, seq: link.seq, what: m.type === MSG.CHAIN_NEGATED ? '発動を無効' : '効果を無効' });
        this.addLog(link ? `${this.who(link.con)}${cardName(link.code)} の${m.type === MSG.CHAIN_NEGATED ? '発動' : '効果'}が無効になった` : 'チェーンの効果が無効になった'); break;
      }
      // 攻撃の演出は、ダメージステップが終わってから出す（攻撃宣言の時点では覚えておくだけ）。
      // 攻撃が無効になった・ダメージステップまで進まなかった（巻き戻しなど）ときは出さない
      case MSG.ATTACK: {
        const a = m.card, tg = m.target;
        this.attacking = { t: 'attack', from: { con: a.controller, loc: a.location, seq: a.sequence }, to: tg ? { con: tg.controller, loc: tg.location, seq: tg.sequence } : null, con: a.controller };
        break;
      }
      case MSG.ATTACK_DISABLED: this.attacking = null; break;
      case MSG.DAMAGE_STEP_END: {
        const ev = this.attacking;
        this.attacking = null;
        if (!ev) break;
        // この戦闘のダメージの演出（まだ出していないもの）は、攻撃の演出のあとに出す
        const i = this.events.findIndex(e => e.t === 'damage' && e.battle);
        if (i < 0) this.events.push(ev); else this.events.splice(i, 0, ev);
        break;
      }
      case MSG.MOVE: {
        const code = m.card;
        // 何のカードか分かっている伏せカード（墓地・除外・デッキ・フィールドから効果でセットされたもの。例：烙印竜アルビオン、オルフェゴール・ガラテア）。
        // 手札からセットしたものは分からない。動いたら・表になったら忘れる（CPU の先読みで、相手がこれを使ってくるものとして考える）
        if (this.knownSets) {
          this.knownSets.delete(locKey(m.from.controller, m.from.location, m.from.sequence));
          if (code && (m.to.location & (LOC.SZONE | LOC.MZONE)) && !(m.to.position & 5) && m.from.location && m.from.location !== LOC.HAND) this.knownSets.set(locKey(m.to.controller, m.to.location, m.to.sequence), code);
        }
        if (m.from.location === LOC.DECK && m.to.location === LOC.HAND && m.to.controller !== this.me && this.turn > 0 && this.phase !== 1) this.oppAdded = (this.oppAdded || 0) + 1;
        if (!code || m.from.location === m.to.location && m.from.controller === m.to.controller) break;
        if (m.from.controller !== this.me && m.to.controller !== this.me && !(m.from.location & LOC.ONFIELD_ALL) && !(m.to.location & LOC.ONFIELD_ALL)) break;   // 相手の手札・デッキ・墓地の間の移動（手札調整など）は省く
        if (m.to.location === LOC.HAND && m.from.location === LOC.DECK && m.from.controller === this.me && this.drawing) break;
        this.justMoved.add(locKey(m.to.controller, m.to.location, m.to.sequence));
        this.justMoved.add(`${m.to.controller}-${m.to.location}-c${code}`);   // 手札などは位置の番号がずれるので、カードの種類でも覚える
        this.events.push({ t: 'move', code, from: { con: m.from.controller, loc: m.from.location, seq: m.from.sequence }, to: { con: m.to.controller, loc: m.to.location, seq: m.to.sequence }, faceUp: !!(m.to.position & 5), reason: m.reason || 0 });
        const secret = m.to.controller !== this.me && !(m.to.position & 5) && (m.to.location & (LOC.ONFIELD_ALL | LOC.HAND | LOC.DECK));   // 相手が裏向きにしたカードは名前を伏せる
        this.addLog(m.from.location ? `${secret ? 'カード' : cardName(code)}：${placeText(m.from.controller, m.from.location, m.from.sequence)} → ${placeText(m.to.controller, m.to.location, m.to.sequence)}` : `${secret ? 'カード' : cardName(code)}を${placeText(m.to.controller, m.to.location, m.to.sequence)}に置いた${SPEED_FIELDS.has(code) ? "（ライディングデュエルのルール）" : tokenCode(code) ? "" : "（練習の操作）"}`);
        break;
      }
      case MSG.DAMAGE: this.addLog(`${m.player === this.me ? '自分' : '相手'}に ${m.amount} ダメージ`); this.events.push({ t: 'damage', player: m.player, amount: m.amount, battle: !!this.attacking }); break;
      case MSG.RECOVER: this.addLog(`${m.player === this.me ? '自分' : '相手'}が ${m.amount} 回復`); break;
      case MSG.PAY_LPCOST: this.addLog(`${m.player === this.me ? '自分' : '相手'}が ${m.amount} LPを払った`); break;
      case MSG.LPUPDATE: this.lp[m.player] = Math.max(0, m.lp); break;
      case MSG.PLAYER_HINT: {
        // 「このターン、〇〇しか特殊召喚できない」などの制限（縛り）が付いた・外れた
        if (m.player !== this.me) break;
        const code = Number(BigInt(m.description) >> 20n);
        const text = (code ? `「${cardName(code)}」：` : '') + (descText(m.description) || '効果による制限');
        if (m.player_hint === 6) { this.locks.push({ desc: String(m.description), text }); this.addLog('制限が付いた ' + text); }
        else if (m.player_hint === 7) { const i = this.locks.findIndex(l => l.desc === String(m.description)); if (i >= 0) this.locks.splice(i, 1); }
        break;
      }
      // カードを見せる・確認する（相手の手札を確認する、手札のカードを見せる、デッキの上を確認する など）。m.player が見る人
      case MSG.CONFIRM_CARDS: case MSG.CONFIRM_DECKTOP:
        if (m.cards.length) {
          this.addLog(`${m.player === this.me ? '' : '相手が'}確認：${m.cards.map(c => cardName(c.code)).join('、')}`);
          this.events.push({ t: 'confirm', player: m.player, top: m.type === MSG.CONFIRM_DECKTOP, cards: m.cards.map(c => ({ code: c.code, con: c.controller, loc: c.location, seq: c.sequence })) });
        }
        break;
      case MSG.TOSS_COIN: this.addLog(`コイン：${m.results.map(r => (r ? '表' : '裏')).join('・')}`); break;
      case MSG.TOSS_DICE: this.addLog(`サイコロ：${m.results.join('・')}`); break;
      case MSG.WIN: {
        // 勝ち負けの理由（エンジンの番号）。0x10 からはカードの効果による特殊勝利（封印されしエクゾディアなど）
        const why = { 0: '降参', 1: 'ライフが0', 2: 'デッキ切れ（ドローできない）', 3: '時間切れ', 4: '通信切れ' }[m.reason] ?? (m.reason >= 0x10 ? 'カードの効果による特殊勝利' : '');
        this.endReason = why;
        this.ended = (m.player === this.me ? '自分の勝ち' : '相手の勝ち') + (why ? '・' + why : '');
        this.addLog(`対戦終了（${this.ended}）`); break;
      }
      default: break;
    }
    if (m.type === MSG.DAMAGE || m.type === MSG.RECOVER || m.type === MSG.PAY_LPCOST) {
      // ライフは0より下にしない（0以下になったら0）
      this.lp[m.player] = Math.max(0, this.lp[m.player] + (m.type === MSG.RECOVER ? m.amount : -m.amount));
    }
  }

  // 盤面を読み取る
  query() {
    const L = Engine.lib;
    const F = Engine.ocg.OcgQueryFlags;
    const flags = F.CODE | F.POSITION | F.LEVEL | F.RANK | F.ATTACK | F.DEFENSE | F.OVERLAY_CARD | F.COUNTERS | F.LINK | F.IS_PUBLIC;
    const out = {};
    for (const p of [0, 1]) {
      out[p] = {};
      for (const [k, loc] of [['hand', LOC.HAND], ['m', LOC.MZONE], ['s', LOC.SZONE], ['gy', LOC.GRAVE], ['ban', LOC.REMOVED], ['extra', LOC.EXTRA], ['deck', LOC.DECK]]) {
        out[p][k] = L.duelQueryLocation(this.h, { flags, controller: p, location: loc });
      }
    }
    return out;
  }
}

// トークンか（効果で作られたトークンは、どこからでもなく場に出るが、練習の操作ではない）
const tokenCode = code => { const c = DB.byId.get(code); return !!(c && isToken(c)); };

// カードの情報（ocgcore 用）
// アプリのカードデータの仮の番号に対応する、EDOPro の番号（発売前のデータの番号 PRE_MAP・正式な番号 IMG_IDS）
const engineAltCodes = code => [typeof PRE_MAP !== 'undefined' && PRE_MAP[code], typeof IMG_IDS !== 'undefined' && IMG_IDS[code]].filter(x => x && x !== code);
function engineCardData(code) {
  if (code === TOOL_CODE || code === RULE_CODE) return { code, alias: 0, setcodes: [], type: 0x2, level: 0, attribute: 0, race: 0n, attack: 0, defense: 0, lscale: 0, rscale: 0, link_marker: 0 };   // 練習ツール（魔法カードとして扱う）
  const has0 = typeof EDO_CARDS !== 'undefined';
  // アニメのカード（data/anime-cards.js）は、そのデータに EDOPro の値が入っている
  const ac = DB.byId.get(code);
  const e = (has0 && (EDO_CARDS.d[code] || engineAltCodes(code).map(a => EDO_CARDS.d[a]).find(Boolean))) || (ac && ac.anime && ac.edo);
  if (e) {
    const [alias, setcodes, type, lv, race, attribute, atk, def] = e;
    const link = (type & T.LINK) !== 0;
    return {
      code, alias, setcodes: setcodes || [], type, level: lv & 0xff, attribute, race: BigInt(race),
      attack: atk, defense: link ? 0 : def, lscale: (lv >>> 24) & 0xff, rscale: (lv >>> 16) & 0xff, link_marker: link ? def : 0,
    };
  }
  // EDOPro のデータに無いカード（ごく新しいカードなど）は、アプリのカードデータで代用する（カテゴリ番号は合わないことがある）
  const c = DB.byId.get(code);
  if (!c) return null;
  const setcodes = [];
  if (c.edoSet) setcodes.push(...c.edoSet);   // オリジナルカード：エンジン用のテーマの番号
  else for (let s = c.setcode || 0; s > 0; s = Math.floor(s / 65536)) setcodes.push(s % 65536);
  const link = has(c, T.LINK);
  return {
    code, alias: c.alias || 0, setcodes, type: c.type, level: c.level, attribute: c.attr, race: BigInt(c.race),
    attack: c.atk, defense: link ? 0 : c.def, lscale: c.ls || 0, rscale: c.rs || 0, link_marker: link ? c.def : 0,
  };
}

const SELECT_TYPES = new Set([MSG.SELECT_BATTLECMD, MSG.SELECT_IDLECMD, MSG.SELECT_EFFECTYN, MSG.SELECT_YESNO, MSG.SELECT_OPTION,
  MSG.SELECT_CARD, MSG.SELECT_CHAIN, MSG.SELECT_PLACE, MSG.SELECT_POSITION, MSG.SELECT_TRIBUTE, MSG.SORT_CHAIN, MSG.SELECT_COUNTER,
  MSG.SELECT_SUM, MSG.SELECT_DISFIELD, MSG.SORT_CARD, MSG.SELECT_UNSELECT_CARD, MSG.ROCK_PAPER_SCISSORS, MSG.ANNOUNCE_RACE,
  MSG.ANNOUNCE_ATTRIB, MSG.ANNOUNCE_CARD, MSG.ANNOUNCE_NUMBER]);
const isSelectMsg = m => SELECT_TYPES.has(m.type);

// 自分の入力でも、聞くまでもないもの（発動できるものが無いチェーン確認・並び替え）は自動で返す
// チェーン確認（マスターデュエルと同じ考え方）
//   always（オン）：召喚・発動などすべての行動のあと、発動できるものがあれば聞く
//   auto（自動）：効果が発動したときに、それに対して発動できるものがあれば聞く（召喚・移動したカードの誘発も聞く）
//   off（オフ）：チェーンの確認はしない（必ず答える場面と、自分のカードの誘発効果だけ聞く）
const locKey = (con, loc, seq) => `${con}-${loc}-${seq}`;

// 場に表側で置いてある魔法・罠の効果で、試しに発動しても何も起きないもの（サーチ・特殊召喚・選択なども無い）。戻り値：番号の集合
function noEffectActivations(d, list) {
  const out = new Set();
  let field = null;
  list.forEach((a, i) => {
    if (a.controller !== d.me) return;
    const c = DB.byId.get(a.code);
    if (!c || !(a.location & (LOC.SZONE | LOC.FZONE)) || !(has(c, T.SPELL) || has(c, T.TRAP))) return;
    field = field || d.query()[d.me];
    const s = field.s[a.location === LOC.FZONE ? 5 : a.sequence];
    if (s && s.position & 5 && !d.probeActivate(i)) out.add(i);
  });
  return out;
}

// 発動しても今は何も起きない、永続魔法・永続罠のカード自体の発動（手札から、または裏側でセットしたもの）を調べる。
// list：行動の選択の activates（kind 'idle'）か、チェーンの確認の selects（'chain'）。戻り値：何も起きない番号の集合。
// 「発動できる」効果や発動時の処理が無いカード（ずっと効果が続くだけのカード）は、発動に意味があるので調べない
function uselessCardActivations(d, list, kind) {
  const out = new Set();
  let field = null;
  list.forEach((a, i) => {
    if (a.controller !== d.me) return;
    const c = DB.byId.get(a.code);
    if (!c || !((has(c, T.SPELL) || has(c, T.TRAP)) && has(c, T.CONTINUOUS))) return;
    if (a.location !== LOC.HAND) {
      if (!(a.location & (LOC.SZONE | LOC.FZONE))) return;
      field = field || d.query()[d.me];
      const s = field.s[a.location === LOC.FZONE ? 5 : a.sequence];
      if (!s || s.position & 5) return;   // 表側のカードの効果はエンジンが条件を見ている
    }
    if (!/発動できる|発動時の効果処理|発動時に/.test(c.jaText || '')) return;
    if (!d.probeActivate(i, kind)) out.add(i);
  });
  return out;
}

function skippable(m, duel) {
  // 召喚・特殊召喚したカード自身の「召喚・特殊召喚した場合」の効果は、聞かずに発動する（対象などは自分で選ぶ）
  if (duel && duel.autoTrigger && duel.justSummoned.size) {
    const fresh = c => duel.justSummoned.has(locKey(c.controller, c.location, c.sequence));
    if (m.type === MSG.SELECT_EFFECTYN && fresh(m)) return { type: RES.SELECT_EFFECTYN, yes: true };
    if (m.type === MSG.SELECT_CHAIN && !m.forced && m.spe_count > 0 && m.selects.length && m.selects.every(fresh)) return { type: RES.SELECT_CHAIN, index: 0 };
  }
  // 強制効果（必ず発動する効果）は、聞かずにそのまま処理する（対象などの選択は、このあと自分で選ぶ）
  if (m.type === MSG.SELECT_CHAIN && m.forced && m.selects.length) return { type: RES.SELECT_CHAIN, index: 0 };
  if (m.type === MSG.SELECT_CHAIN && !m.forced) {
    if (!m.selects.length) return { type: RES.SELECT_CHAIN, index: null };
    // チェーン確認「オフ」（遊んでいる対戦）：強制効果以外は聞かずに使わない（召喚した場合・ドローした時などの任意の誘発効果も）
    if (duel && duel.offStrict && duel.chainMode === 'off') return { type: RES.SELECT_CHAIN, index: null };
    // 相手がデッキから手札に加えた（ドロー・サーチ）あと：チェーンの有無にかかわらず、自分の手札のカード（ドロール＆ロックバードなど）を使うか聞く。チェーン確認がオフなら聞かない
    if (duel && duel.oppAdded && duel.oppAdded !== duel.oppAddedAsked && duel.chainMode !== 'off' && m.selects.some(c => c.controller === duel.me && c.location === LOC.HAND)) { duel.oppAddedAsked = duel.oppAdded; return null; }
    if (duel && duel.chain.length && duel.chain[duel.chain.length - 1].code === TOOL_CODE) return { type: RES.SELECT_CHAIN, index: null };   // 練習ツールには聞かない
    const mode = duel ? duel.chainMode : 'always';
    const last = duel && duel.chain[duel.chain.length - 1];
    // 召喚したばかり・動いたばかりの自分のカードの誘発効果（「〜した場合に発動できる」）は、チェーン確認の設定に関係なく聞く
    const freshTrigger = !!duel && !last && m.selects.some(c => duel.justSummoned.has(locKey(c.controller, c.location, c.sequence)) || duel.justMoved.has(locKey(c.controller, c.location, c.sequence)) || duel.justMoved.has(`${c.controller}-${c.location}-c${c.code}`));
    let ask = mode === 'always' || freshTrigger;
    // 誘発効果（何かが起きたことがきっかけで発動できる効果。ほかのカードの召喚・相手の召喚・リバース・戦闘・フェイズなど）があれば、
    // チェーンが無くても聞く（エンジンの spe_count：誘発効果の数。いつでも使える速攻魔法などは数えない）
    if (mode === 'auto' && !last && m.spe_count > 0 && duel && m.selects.some(c => c.controller === duel.me)) ask = true;
    // 召喚・特殊召喚に成功した直後（チェーンの解決後ではない）に、反応できるカードがあれば聞く（「自動」。「オン」は解決後も聞く）
    if (mode === 'auto' && !last && duel && duel.summonWin && m.selects.some(c => c.controller === duel.me)) ask = true;
    // エンドフェイズ（自分のターン）：チェーン確認がオン・自動なら、ここで止まって発動できるようにする。
    // オフでも、前もって発動しておいたカードの効果（「エンドフェイズに〜できる」など、その時に発動する誘発効果）は聞く
    //  チェーンが組まれている途中（チェーン2・3…）も、発動できるものがあれば毎回聞く
    const myEP = !!duel && duel.phase === 512 && duel.turnPlayer === duel.me;
    if (duel && mode === 'off' && (duel.phase === 512 || (duel.phase === 2 && !last)) && m.spe_count > 0) ask = true;
    if (myEP && mode !== 'off') ask = true;
    else if (mode === 'auto' && last) {
      // 効果が発動したときだけ聞く（相手の発動、または自分の発動に自分で重ねられるとき）
      ask = last.con !== duel.me || !m.selects.every(c => c.location === LOC.HAND && isHandTrap(c.code));
    }
    // フェイズの変わり目で聞くのは、チェーン確認が「オン」のときだけ（オンはもともと、発動できるものがあれば毎回聞く）
    if (!ask) return { type: RES.SELECT_CHAIN, index: null };
    // 発動しても何も起きない永続魔法・永続罠しか無ければ、止まらない（光らせもしない）
    if (duel && !duel.noUselessCheck && !duel.probing) {
      duel.chainUseless = uselessCardActivations(duel, m.selects, 'chain');
      if (m.selects.every((c, i) => c.controller !== duel.me || isToolCode(c.code) || duel.chainUseless.has(i))) return { type: RES.SELECT_CHAIN, index: null };
    }
  }
  if (m.type === MSG.SORT_CHAIN) return { type: RES.SORT_CARD, order: null };
  if (m.type === MSG.ROCK_PAPER_SCISSORS) return { type: RES.ROCK_PAPER_SCISSORS, value: 1 + Math.floor(Math.random() * 3) };
  return null;
}

// 決まった種から作る乱数（やり直しても同じ結果になる）
function seededRandom(seed) {
  let r = seed | 0;
  return () => { r = (r + 0x6D2B79F5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 相手（CPU）の返答。妨害（手札誘発・伏せカード）は使えるときに使い、自分のターンは簡単に動く
// 「デッキで対戦」の相手（CPU）：自分のターンにデッキを回す。
// 発動できる効果 → 特殊召喚 → 通常召喚 → 罠を伏せる → 攻撃できるならバトル → 終わり の順に試す。
// 同じ効果を何度も繰り返さないよう、1ターンの回数に上限をつける
function cpuPlayIdle(m, duel) {
  if (!duel.noThink && !duel.probing) { const best = cpuThink(m, duel, 'idle'); if (best) return best; }
  const t = duel.cpuTurn && duel.cpuTurn.turn === duel.turn ? duel.cpuTurn : (duel.cpuTurn = { turn: duel.turn, n: 0, count: new Map(), bp: false });
  const key = (kind, c) => kind + ':' + c.code + ':' + (c.description || '');
  const tryList = (list, kind, action, max) => {
    for (let i = 0; i < (list || []).length; i++) {
      const k = key(kind, list[i]);
      if ((t.count.get(k) || 0) >= max) continue;
      t.count.set(k, (t.count.get(k) || 0) + 1); t.n++;
      return { type: RES.SELECT_IDLECMD, action, index: i };
    }
    return null;
  };
  if (t.n < 25) {
    // 手札誘発は自分のターンには使わない（相手の行動への妨害用に残す）
    const acts = (m.activates || []).map((c, i) => ({ c, i })).filter(({ c }) => !(c.location === LOC.HAND && isHandTrap(c.code)));
    for (const { c, i } of acts) {
      const k = key('a', c);
      if ((t.count.get(k) || 0) >= 2) continue;
      t.count.set(k, (t.count.get(k) || 0) + 1); t.n++;
      return { type: RES.SELECT_IDLECMD, action: IDLE.ACTIVATE, index: i };
    }
    const sp = tryList(m.special_summons, 's', IDLE.SPSUMMON, 2);
    if (sp) return sp;
    if (m.summons.length) {
      let best = 0;
      m.summons.forEach((c, i) => { if ((DB.byId.get(c.code) || {}).atk > (DB.byId.get(m.summons[best].code) || {}).atk) best = i; });
      t.n++;
      return { type: RES.SELECT_IDLECMD, action: IDLE.SUMMON, index: best };
    }
    const traps = (m.spell_sets || []).map((c, i) => ({ c, i })).filter(({ c }) => { const d = DB.byId.get(c.code); return d && (has(d, T.TRAP) || has(d, T.QUICKPLAY)); });
    if (traps.length) { t.n++; return { type: RES.SELECT_IDLECMD, action: IDLE.SSET, index: traps[0].i }; }
  }
  // 攻撃できるモンスターがいればバトルフェイズへ（1ターンに1回）
  if (m.to_bp && !t.bp && duel.turn > 1) { t.bp = true; return { type: RES.SELECT_IDLECMD, action: IDLE.TO_BP, index: null }; }
  return { type: RES.SELECT_IDLECMD, action: m.to_ep ? IDLE.TO_EP : IDLE.TO_BP, index: null };
}
// 「デッキで対戦」の相手：バトルフェイズでは、攻撃できるモンスターで順に攻撃する
function cpuPlayBattle(m, duel) {
  if (duel && !duel.noThink && !duel.probing) { const best = cpuThink(m, duel, 'battle'); if (best) return best; }
  if (m.attacks && m.attacks.length) return { type: RES.SELECT_BATTLECMD, action: BATTLE.ATTACK, index: 0 };
  return { type: RES.SELECT_BATTLECMD, action: m.to_m2 ? BATTLE.TO_M2 : BATTLE.TO_EP, index: null };
}

// 先読みの中で、CPU が自分のターンに発動する効果（チェーンの確認の何番目か）。発動しないなら null。
// 手札誘発（相手への妨害用）と、今のチェーンにもう乗っているカードは選ばない
function cpuOwnTurnChainIndex(m, duel) {
  const cpu = 1 - duel.me;
  const inChain = c => duel.chain.some(l => l.code === c.code && l.con === c.controller && l.loc === c.location && l.seq === c.sequence);
  // 何でも発動させると、伏せた魔法・罠を自分の効果へのチェーンで使ってしまうなど、損な発動が混ざって読みが悪くなる。
  // 試した結果、チェーンが空のとき（何かが起きた直後）の、モンスターの効果だけにしたのがいちばん良かった
  if (duel.chain.length) return null;
  const isMonsterEffect = c => { const d = DB.byId.get(c.code); return d && isMonster(d) && !(c.location & LOC.SZONE); };
  const i = m.selects.findIndex(c => c.controller === cpu && c.code !== TOOL_CODE && !(c.location === LOC.HAND && isHandTrap(c.code)) && !inChain(c) && isMonsterEffect(c));
  return i >= 0 ? i : null;
}

// CPU が答えるのに時間がかかる選択か（先読みをする選択）。すぐ答えられる選択は止めずにそのまま進める（画面の描き直しを増やさない）
function cpuThinksLong(m, duel) {
  switch (m.type) {
    case MSG.SELECT_CHAIN:
      if (!m.forced && duel.chain.length && duel.chain[duel.chain.length - 1].code === TOOL_CODE) return false;
      return m.selects.some(c => c.code !== TOOL_CODE);
    case MSG.SELECT_IDLECMD: case MSG.SELECT_BATTLECMD: return !!(duel.opp && duel.opp.plays);
    case MSG.SELECT_EFFECTYN: case MSG.SELECT_YESNO: return true;
    default: return false;
  }
}

function cpuAnswer(m, duel) {
  const me = duel.me;            // 練習する人（CPU から見た相手）
  const rnd = duel.rng;
  const theirs = c => c.controller === me;
  // 選ぶカード：相手（練習する人）のフィールドのカードを優先
  const prefer = list => {
    const idx = list.map((c, i) => i);
    // 自分のカードを選ぶ（サーチなど）ときは、手札にまだ無いカード・攻撃力の高いモンスターを優先する
    let inHand = null;
    const fresh = c => { if (!inHand) { try { inHand = new Set(duel.query()[1 - me].hand.filter(x => x && x.code).map(x => x.code)); } catch { inHand = new Set(); } } return !inHand.has(c.code); };
    const score = c => (theirs(c) ? 10 : 0) + (c.location & LOC.ONFIELD_ALL ? 5 : 0) + (!theirs(c) && c.location & (LOC.DECK | LOC.GRAVE | LOC.REMOVED) && fresh(c) ? 2 : 0) + ((DB.byId.get(c.code) || {}).atk || 0) / 10000;
    return idx.sort((a, b) => score(list[b]) - score(list[a]));
  };
  switch (m.type) {
    case MSG.SELECT_IDLECMD: {
      if (duel.opp && duel.opp.plays) return cpuPlayIdle(m, duel);
      // 罠などを伏せる → 一番攻撃力の高いモンスターを召喚 → 終わり
      const traps = m.spell_sets.filter(c => { const d = DB.byId.get(c.code); return d && has(d, T.TRAP); });
      if (traps.length) return { type: RES.SELECT_IDLECMD, action: IDLE.SSET, index: m.spell_sets.indexOf(traps[0]) };
      if (m.summons.length) {
        let best = 0;
        m.summons.forEach((c, i) => { if ((DB.byId.get(c.code) || {}).atk > (DB.byId.get(m.summons[best].code) || {}).atk) best = i; });
        return { type: RES.SELECT_IDLECMD, action: IDLE.SUMMON, index: best };
      }
      return { type: RES.SELECT_IDLECMD, action: m.to_ep ? IDLE.TO_EP : IDLE.TO_BP, index: null };
    }
    case MSG.SELECT_CHAIN:
      // 練習ツール（ドローなどのボタン）には何もしない
      if (!m.forced && duel.chain.length && duel.chain[duel.chain.length - 1].code === TOOL_CODE) return { type: RES.SELECT_CHAIN, index: null };
      if (!m.selects.length) return { type: RES.SELECT_CHAIN, index: null };
      // 先読み：発動する／しない、どれを発動するかを試して、いちばん得になるものを選ぶ（先読みの中では簡単に決める）
      if (!duel.noThink && !duel.probing) { const best = cpuChainThink(m, duel); if (best) return best; }
      if (m.forced) return { type: RES.SELECT_CHAIN, index: 0 };
      // 先読みの中：CPU の自分のターンは、自分のカードの任意の効果（手札誘発以外）を発動する。
      // 実際の対戦では発動しているので、複製の中で発動しないと展開の読みが実際とずれる（破械の「破壊して特殊召喚」など）。
      // 相手のターンは温存する（読みがぶれないように）
      if (duel.noThink) return { type: RES.SELECT_CHAIN, index: duel.turnPlayer !== me ? cpuOwnTurnChainIndex(m, duel) : null };
      // 先読みできないとき：相手（練習する人）が発動したものへの妨害としてだけ使う
      if (duel.chain.length && duel.chain[duel.chain.length - 1].con === me) return { type: RES.SELECT_CHAIN, index: Math.floor(rnd() * m.selects.length) };
      return { type: RES.SELECT_CHAIN, index: null };
    case MSG.SELECT_BATTLECMD: if (duel.opp && duel.opp.plays) return cpuPlayBattle(m, duel); return autoAnswer(m);
    // 「〜する？」・選択肢・1枚だけ選ぶ選択は、それぞれ試して良いほうを選ぶ（先読みの中では簡単に決める）
    case MSG.SELECT_EFFECTYN: case MSG.SELECT_YESNO: {
      const R = m.type === MSG.SELECT_EFFECTYN ? RES.SELECT_EFFECTYN : RES.SELECT_YESNO;
      // 同じフェイズで同じ「〜する？」を何度も聞かれる（はいと答えても同じ確認に戻ってくる）ときは、いいえにして先へ進める
      if (cpuRepeated(m, duel) > 6) return { type: R, yes: false };
      return cpuChoiceThink(m, duel, [{ type: R, yes: true }, { type: R, yes: false }]) || { type: R, yes: true };
    }
    case MSG.SELECT_CARD: {
      // 調和ノ天救竜の処理中か（見せるのは発動のコストなので、まだチェーンに乗っていないこともある：手札にあるかでも見る）
      const fromExtra = m.selects.length && m.selects.every(c => c.location === LOC.EXTRA && c.controller !== me);
      let harmonia = duel.chain.length && duel.chain[duel.chain.length - 1].code === 70088809 && duel.chain[duel.chain.length - 1].con !== me;
      if (!harmonia && fromExtra) { try { harmonia = duel.query()[1 - me].hand.some(c => c && c.code === 70088809); } catch { /* 分からなければ普通に選ぶ */ } }
      // 調和ノ天救竜：EXデッキのSモンスターは見せられるだけ見せる（6体で相手のモンスターを破壊できる）
      if (harmonia && fromExtra && m.max > m.min) return { type: RES.SELECT_CARD, indicies: [...Array(m.max).keys()] };
      // 調和ノ天救竜：墓地へ送るSモンスター。相手（練習する人）の場に破壊できるカードが2枚以上なら金雲獣－馬龍・エニグマスター・パックビット、1枚ならウィンドペガサス＠イグニスター
      if (harmonia && fromExtra && m.min === 1 && m.max === 1) {
        let mine = 0;
        try { const q = duel.query()[me]; mine = [...q.m, ...q.s].filter(c => c && c.code).length; } catch { /* 数えられなければ多いとみなす */ mine = 2; }
        const order = mine >= 2 ? [93125329, 72444406, 98506199] : [98506199, 93125329, 72444406];
        for (const code of order) { const i = m.selects.findIndex(c => c.code === code); if (i >= 0) return { type: RES.SELECT_CARD, indicies: [i] }; }
      }
      const attackTarget = Number(BigInt(duel.cpuHint || 0) & 0xfffffn) === 549;   // 攻撃の対象を選ぶ
      if (m.min === 1 && m.max === 1) {
        const best = cpuChoiceThink(m, duel, cpuSingleAnswers(m.selects, i => ({ type: RES.SELECT_CARD, indicies: [i] })));
        if (best) return best;
        if (attackTarget) return { type: RES.SELECT_CARD, indicies: [cpuAttackTarget(m, duel)] };
      }
      return { type: RES.SELECT_CARD, indicies: prefer(m.selects).slice(0, m.min).sort((a, b) => a - b) };
    }
    case MSG.SELECT_TRIBUTE: return { type: RES.SELECT_TRIBUTE, indicies: [...Array(m.min).keys()] };
    case MSG.SELECT_UNSELECT_CARD: {
      // 調和ノ天救竜：EXデッキのSモンスターは見せられるだけ見せる（墓地へ送る候補の金雲獣－馬龍・エニグマスター・パックビット・ウィンドペガサス＠イグニスターから先に）
      if (m.select_cards.length && m.select_cards.every(c => c.location === LOC.EXTRA && c.controller !== me)) {
        let harm = duel.chain.length && duel.chain[duel.chain.length - 1].code === 70088809;
        if (!harm) { try { harm = duel.query()[1 - me].hand.some(c => c && c.code === 70088809); } catch { /* 分からなければ普通に選ぶ */ } }
        if (harm) {
          for (const code of [93125329, 72444406, 98506199]) { const i = m.select_cards.findIndex(c => c.code === code); if (i >= 0) return { type: RES.SELECT_UNSELECT_CARD, index: i }; }
          return { type: RES.SELECT_UNSELECT_CARD, index: 0 };
        }
      }
      if (m.can_finish || !m.select_cards.length) return { type: RES.SELECT_UNSELECT_CARD, index: null };
      return { type: RES.SELECT_UNSELECT_CARD, index: prefer(m.select_cards)[0] };
    }
    case MSG.SELECT_POSITION: return { type: RES.SELECT_POSITION, position: cpuPosition(m, duel) };
    case MSG.SELECT_OPTION: return cpuChoiceThink(m, duel, m.options.map((_, i) => ({ type: RES.SELECT_OPTION, index: i }))) || { type: RES.SELECT_OPTION, index: Math.floor(rnd() * m.options.length) };
    case MSG.ANNOUNCE_CARD: { const hit = [...duel.main, ...DB.cards.map(c => c.id)].find(id => Engine.ocg.cardMatchesOpcode(engineCardData(id), m.opcodes)); return { type: RES.ANNOUNCE_CARD, card: hit || duel.main[0] }; }
    default: return autoAnswer(m);
  }
}

// 相手（何もしない）の返答
function autoAnswer(m) {
  switch (m.type) {
    case MSG.SELECT_IDLECMD: return { type: RES.SELECT_IDLECMD, action: m.to_ep ? IDLE.TO_EP : IDLE.TO_BP, index: null };
    case MSG.SELECT_BATTLECMD: return { type: RES.SELECT_BATTLECMD, action: m.to_ep ? BATTLE.TO_EP : BATTLE.TO_M2, index: null };
    case MSG.SELECT_CHAIN: return { type: RES.SELECT_CHAIN, index: m.forced ? 0 : null };
    case MSG.SELECT_EFFECTYN: return { type: RES.SELECT_EFFECTYN, yes: false };
    case MSG.SELECT_YESNO: return { type: RES.SELECT_YESNO, yes: false };
    case MSG.SELECT_OPTION: return { type: RES.SELECT_OPTION, index: 0 };
    case MSG.SELECT_CARD: return { type: RES.SELECT_CARD, indicies: [...Array(m.min).keys()] };
    case MSG.SELECT_TRIBUTE: return { type: RES.SELECT_TRIBUTE, indicies: [...Array(m.min).keys()] };
    case MSG.SELECT_UNSELECT_CARD: return { type: RES.SELECT_UNSELECT_CARD, index: m.can_finish || !m.select_cards.length ? null : 0 };
    case MSG.SELECT_POSITION: return { type: RES.SELECT_POSITION, position: [1, 2, 4, 8].find(p => m.positions & p) };
    case MSG.SELECT_PLACE: return { type: RES.SELECT_PLACE, places: placeOrder(freePlaces(m.field_mask, m.player), m.player).slice(0, m.count) };
    case MSG.SELECT_DISFIELD: return { type: RES.SELECT_DISFIELD, places: freePlaces(m.field_mask, m.player).slice(0, m.count) };
    case MSG.SELECT_SUM: { const ok = sumAnswers(m, 1)[0]; return { type: RES.SELECT_SUM, indicies: ok || [...Array(Math.max(m.min, 1)).keys()] }; }
    case MSG.ANNOUNCE_RACE: case MSG.ANNOUNCE_ATTRIB: return altAnswers(m)[0] || null;
    case MSG.SORT_CARD: case MSG.SORT_CHAIN: return { type: RES.SORT_CARD, order: null };
    case MSG.SELECT_COUNTER: return counterGreedy(m);
    case MSG.ANNOUNCE_NUMBER: return { type: RES.ANNOUNCE_NUMBER, value: 0 };   // 答えは「何番目の数か」：1つ目
    case MSG.ANNOUNCE_CARD: return altAnswers(m)[0] || null;   // 宣言できるカード名の1つ目
    default: return skippable(m);
  }
}


// ---------- 自動の答えが通らなかったときの予備 ----------
// 選べる番号の組み合わせ（少ない枚数から順に、多すぎない数まで）
function idxCombos(n, min, max, cap = 300) {
  const out = [], cur = [];
  min = Math.max(0, min | 0); max = Math.min(n, Math.max(min, max | 0));
  for (let k = Math.max(min, 1); k <= max && out.length < cap; k++) {
    const rec = s => {
      if (out.length >= cap) return;
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let i = s; i <= n - (k - cur.length); i++) { cur.push(i); rec(i + 1); cur.pop(); }
    };
    rec(0);
  }
  return out;
}
// 「合計が〜になるように選ぶ」（シンクロ素材など）：合計が合う組み合わせを探す
function sumAnswers(m, cap = 300) {
  const vals = c => { const a = c.amount & 0xffff, b = c.amount >>> 16; return b && b !== a ? [a, b] : [a]; };
  const addAll = (set, c) => { const out = new Set(); for (const s of set) for (const v of vals(c)) out.add(s + v); return out; };
  let base = new Set([0]);
  for (const c of m.selects_must || []) base = addAll(base, c);
  const ok = sums => m.select_max ? [...sums].some(s => s >= m.amount) : sums.has(m.amount);
  const min = Math.max(m.min || 0, (m.selects_must || []).length ? 0 : 1), max = m.max || m.selects.length;
  const out = [], tryN = Math.min(20000, cap * 50);
  let tried = 0;
  for (const idx of idxCombos(m.selects.length, min, max, tryN)) {
    if (++tried > tryN || out.length >= cap) break;
    let sums = base;
    for (const i of idx) sums = addAll(sums, m.selects[i]);
    if (ok(sums)) out.push(idx);
  }
  return out;
}
// カウンターを取り除く：前のカードから順に、乗っている数だけ取る（1枚に足りないときも合計が合うように）
function counterGreedy(m) {
  let left = m.count;
  return { type: RES.SELECT_COUNTER, counters: (m.cards || []).map(c => { const k = Math.min(left, c.count != null ? c.count : left); left -= k; return k; }) };
}
// 自動の答えが通らなかったときに、順に試す別の答え
function altAnswers(m) {
  const list = [];
  const push = r => list.push(r);
  switch (m.type) {
    case MSG.SELECT_IDLECMD:
      if (m.to_ep) push({ type: RES.SELECT_IDLECMD, action: IDLE.TO_EP, index: null });
      if (m.to_bp) push({ type: RES.SELECT_IDLECMD, action: IDLE.TO_BP, index: null });
      break;
    case MSG.SELECT_BATTLECMD:
      if (m.to_ep) push({ type: RES.SELECT_BATTLECMD, action: BATTLE.TO_EP, index: null });
      if (m.to_m2) push({ type: RES.SELECT_BATTLECMD, action: BATTLE.TO_M2, index: null });
      // 「攻撃可能な場合は攻撃しなければならない」モンスター（カラクリなど）がいると、フェイズを進められない：攻撃する
      (m.attacks || []).forEach((_, i) => push({ type: RES.SELECT_BATTLECMD, action: BATTLE.ATTACK, index: i }));
      break;
    case MSG.SELECT_CHAIN:
      if (!m.forced) push({ type: RES.SELECT_CHAIN, index: null });
      (m.selects || []).forEach((_, i) => push({ type: RES.SELECT_CHAIN, index: i }));
      break;
    case MSG.SELECT_EFFECTYN: push({ type: RES.SELECT_EFFECTYN, yes: true }); push({ type: RES.SELECT_EFFECTYN, yes: false }); break;
    case MSG.SELECT_YESNO: push({ type: RES.SELECT_YESNO, yes: true }); push({ type: RES.SELECT_YESNO, yes: false }); break;
    case MSG.SELECT_OPTION: (m.options || []).forEach((_, i) => push({ type: RES.SELECT_OPTION, index: i })); break;
    case MSG.SELECT_CARD: case MSG.SELECT_TRIBUTE:
      for (const idx of idxCombos(m.selects.length, m.min, m.max)) push({ type: m.type === MSG.SELECT_CARD ? RES.SELECT_CARD : RES.SELECT_TRIBUTE, indicies: idx });
      if (m.can_cancel) push({ type: m.type === MSG.SELECT_CARD ? RES.SELECT_CARD : RES.SELECT_TRIBUTE, indicies: null });
      break;
    case MSG.SELECT_SUM: for (const idx of sumAnswers(m)) push({ type: RES.SELECT_SUM, indicies: idx }); break;
    case MSG.SELECT_UNSELECT_CARD:
      if (m.can_finish) push({ type: RES.SELECT_UNSELECT_CARD, index: null });
      (m.select_cards || []).forEach((_, i) => push({ type: RES.SELECT_UNSELECT_CARD, index: i }));
      if (m.can_cancel && !m.can_finish) push({ type: RES.SELECT_UNSELECT_CARD, index: null });
      break;
    case MSG.SELECT_POSITION: [1, 2, 4, 8].filter(p => m.positions & p).forEach(p => push({ type: RES.SELECT_POSITION, position: p })); break;
    case MSG.SELECT_PLACE: case MSG.SELECT_DISFIELD: {
      const free = MSG.SELECT_PLACE === m.type ? placeOrder(freePlaces(m.field_mask, m.player), m.player) : freePlaces(m.field_mask, m.player);
      const t = m.type === MSG.SELECT_PLACE ? RES.SELECT_PLACE : RES.SELECT_DISFIELD;
      for (const idx of idxCombos(free.length, m.count || 1, m.count || 1)) push({ type: t, places: idx.map(i => free[i]) });
      break;
    }
    case MSG.ANNOUNCE_NUMBER: (m.options || []).forEach((_, i) => push({ type: RES.ANNOUNCE_NUMBER, value: i })); break;   // 何番目の数か
    case MSG.ANNOUNCE_RACE: case MSG.ANNOUNCE_ATTRIB: {
      const avail = BigInt(m.available || 0), bits = [];
      for (let i = 0; i < 40; i++) if (avail & (1n << BigInt(i))) bits.push(1n << BigInt(i));
      for (const idx of idxCombos(bits.length, m.count || 1, m.count || 1, 100)) {
        const picked = idx.map(i => bits[i]);
        push(m.type === MSG.ANNOUNCE_RACE ? { type: RES.ANNOUNCE_RACE, races: picked } : { type: RES.ANNOUNCE_ATTRIB, attributes: picked.map(Number) });
      }
      break;
    }
    case MSG.ANNOUNCE_CARD: {
      let n = 0;
      for (const c of DB.cards) {
        if (n >= 50) break;
        try { if (Engine.ocg.cardMatchesOpcode(engineCardData(c.id), m.opcodes)) { push({ type: RES.ANNOUNCE_CARD, card: c.id }); n++; } } catch { /* 調べられないカードは飛ばす */ }
      }
      break;
    }
    case MSG.SORT_CARD: case MSG.SORT_CHAIN: push({ type: RES.SORT_CARD, order: null }); break;
    case MSG.SELECT_COUNTER:
      // カウンターを取り除くカードの組み合わせ：1枚から全部取る → 前から順に取れるだけ取る
      (m.cards || []).forEach((_, i) => push({ type: RES.SELECT_COUNTER, counters: m.cards.map((c, j) => (j === i ? m.count : 0)) }));
      push(counterGreedy(m));
      break;
    case MSG.ROCK_PAPER_SCISSORS: [1, 2, 3].forEach(v => push({ type: RES.ROCK_PAPER_SCISSORS, value: v })); break;
  }
  return list;
}
// 自動で置く場所を決めるときの順番：真ん中から外へ（「中央のゾーンに召喚した場合」の効果を使えるように）
const PLACE_PREF = [2, 1, 3, 0, 4, 5, 6, 7];
function placeOrder(places, player) {
  const rank = p => (p.player === player ? 0 : 100) + (p.location === LOC.MZONE ? 0 : 10) + PLACE_PREF.indexOf(p.sequence);
  return places.slice().sort((a, b) => rank(a) - rank(b));
}

// field_mask（1＝選べない）から選べる場所の一覧。自分から見た向き（下位16ビットが自分）
function freePlaces(mask, player) {
  const out = [];
  for (const [base, owner] of [[0, player], [16, 1 - player]]) {
    for (let i = 0; i < 7; i++) if (!(mask & (1 << (base + i)))) out.push({ player: owner, location: LOC.MZONE, sequence: i });
    for (let i = 0; i < 8; i++) if (!(mask & (1 << (base + 8 + i)))) out.push({ player: owner, location: LOC.SZONE, sequence: i });
  }
  return out;
}

// 手札誘発（自分のターンに何も起きていないときは、発動するか聞かない）。autoplay.js の一覧から作る
let handTrapIds = null;
function isHandTrap(code) {
  if (!handTrapIds) {
    handTrapIds = new Set(typeof HANDTRAP_SET !== 'undefined' ? HANDTRAP_SET.map(([id]) => id) : []);
    if (typeof HANDTRAP_NAMES !== 'undefined') for (const n of HANDTRAP_NAMES) { const c = DB.cards.find(x => x.name === n); if (c) handTrapIds.add(c.id); }
  }
  const c = DB.byId.get(code);
  return handTrapIds.has(code) || (c && c.alias && handTrapIds.has(c.alias));
}

// 試し発動の中で出た選択が「効果で何かを選ぶ」ものか（置く場所・表示形式・チェーン確認は数えない）
function probeMeaningful(m, code) {
  switch (m.type) {
    case MSG.SELECT_CARD: case MSG.SELECT_UNSELECT_CARD: case MSG.SELECT_SUM: case MSG.SELECT_TRIBUTE:
    case MSG.SELECT_YESNO: case MSG.SELECT_OPTION: case MSG.ANNOUNCE_CARD: case MSG.ANNOUNCE_NUMBER:
    case MSG.ANNOUNCE_RACE: case MSG.ANNOUNCE_ATTRIB: case MSG.SELECT_COUNTER:
      return true;
    case MSG.SELECT_EFFECTYN: return m.code === code;
    default: return false;
  }
}
// 試し発動の中での自分の答え（できるだけ効果を使う方へ）
function probeAnswer(m, me) {
  switch (m.type) {
    case MSG.SELECT_YESNO: return { type: RES.SELECT_YESNO, yes: true };
    case MSG.SELECT_EFFECTYN: return { type: RES.SELECT_EFFECTYN, yes: true };
    case MSG.SELECT_CHAIN: return { type: RES.SELECT_CHAIN, index: m.forced ? 0 : null };
    case MSG.SELECT_PLACE: return { type: RES.SELECT_PLACE, places: placeOrder(freePlaces(m.field_mask, me), me).slice(0, m.count) };
    case MSG.SELECT_DISFIELD: return { type: RES.SELECT_DISFIELD, places: freePlaces(m.field_mask, me).slice(0, m.count) };
    default: return autoAnswer(m);
  }
}

// 行動の説明（巻き戻しの一覧に出す文）
function describeAction(res, src, duel) {
  const t = `T${duel.turn || 1}`;
  const nameOf = list => { const c = src && list && list[res.index]; return c ? cardName(c.code) : ''; };
  if (res.type === RES.SELECT_IDLECMD) {
    switch (res.action) {
      case IDLE.SUMMON: return `${t} ${nameOf(src.summons)} を通常召喚`;
      case IDLE.SPSUMMON: { const c = src && src.special_summons && src.special_summons[res.index]; return `${t} ${nameOf(src.special_summons)} を${c && typeof summonLabel === 'function' ? summonLabel(c) : '特殊召喚'}`; }
      case IDLE.MSET: return `${t} ${nameOf(src.monster_sets)} をセット`;
      case IDLE.SSET: return `${t} ${nameOf(src.spell_sets)} をセット`;
      case IDLE.REPOS: return `${t} ${nameOf(src.pos_changes)} の表示形式を変更`;
      case IDLE.ACTIVATE: return `${t} ${nameOf(src.activates)} の効果を発動`;
      case IDLE.TO_BP: return `${t} バトルフェイズへ`;
      case IDLE.TO_EP: return `${t} ターン終了`;
    }
  } else if (res.type === RES.SELECT_BATTLECMD) {
    switch (res.action) {
      case BATTLE.CHAIN: return `${t} ${nameOf(src.chains)} の効果を発動`;
      case BATTLE.ATTACK: return `${t} ${nameOf(src.attacks)} で攻撃`;
      case BATTLE.TO_M2: return `${t} メインフェイズ2へ`;
      case BATTLE.TO_EP: return `${t} ターン終了`;
    }
  }
  return `${t} 操作`;
}

// ---------- 「デッキで対戦」の相手の先読み ----------
// 今できる手を1つずつ、裏で複製した対戦で試す（そのあとのターンの残りは簡単な動きで進める）。
// 進めたあとの盤面を点数にして、一番よくなる手を選ぶ。どの手も今より良くならなければ null（簡単な動きに任せる）
// 今の場面で打てる手の一覧
function cpuCandidates(m, kind) {
  const cands = [];
  const desc = (list, i) => ({ code: list[i].code, loc: list[i].location, d: String(list[i].description || '') });
  if (kind === 'idle') {
    (m.activates || []).forEach((c, i) => { if (!(c.location === LOC.HAND && isHandTrap(c.code))) cands.push({ res: { type: RES.SELECT_IDLECMD, action: IDLE.ACTIVATE, index: i }, id: { list: 'activates', ...desc(m.activates, i) } }); });
    (m.special_summons || []).forEach((c, i) => cands.push({ res: { type: RES.SELECT_IDLECMD, action: IDLE.SPSUMMON, index: i }, id: { list: 'special_summons', ...desc(m.special_summons, i) } }));
    (m.summons || []).forEach((c, i) => cands.push({ res: { type: RES.SELECT_IDLECMD, action: IDLE.SUMMON, index: i }, id: { list: 'summons', ...desc(m.summons, i) } }));
    // 伏せるのは罠と速攻魔法だけ（通常魔法などを伏せても意味がない）
    (m.spell_sets || []).forEach((c, i) => { const d = DB.byId.get(c.code); if (d && (has(d, T.TRAP) || has(d, T.QUICKPLAY))) cands.push({ res: { type: RES.SELECT_IDLECMD, action: IDLE.SSET, index: i }, id: { list: 'spell_sets', ...desc(m.spell_sets, i) } }); });
  } else {
    (m.attacks || []).forEach((c, i) => cands.push({ res: { type: RES.SELECT_BATTLECMD, action: BATTLE.ATTACK, index: i }, id: { list: 'attacks', ...desc(m.attacks, i) } }));
  }
  return cands;
}
// 予定していた手を、今の場面の一覧の中から探す（見つからなければ null）
function cpuFindPlanned(m, id) {
  const list = m[id.list] || [];
  const i = list.findIndex(c => c.code === id.code && c.location === id.loc && String(c.description || '') === id.d);
  if (i < 0) return null;
  const action = { activates: IDLE.ACTIVATE, special_summons: IDLE.SPSUMMON, summons: IDLE.SUMMON, spell_sets: IDLE.SSET, attacks: BATTLE.ATTACK }[id.list];
  return { type: id.list === 'attacks' ? RES.SELECT_BATTLECMD : RES.SELECT_IDLECMD, action, index: i };
}

// ---------- 自分のターンの計画：最終盤面から逆算する ----------
// 手順の候補を、それぞれ裏の複製でターンの終わり（相手のメインフェイズ）まで動かし、その最終盤面の点数で比べる。
// 途中の盤面ではなく最終盤面で比べるのは、途中で得をする手より、最後に強い盤面になる展開を選ばせるため。
// いちばん良い最終盤面になった手順をまるごと予定にして、その順に打つ（妨害されて予定の手が打てなくなったら考え直す）
const PLAN_TIME = 8000, PLAN_WIDTH = 4, PLAN_MAXCANDS = 10, PLAN_DEPTH = 12, PLAN_ROLLOUT_STEPS = 300;
const PLAN_MIN_GAIN = 0.5;                       // 何もしないより、これだけ良くならなければ動かない
const PLAN_TURN_TIME = 12000, PLAN_SHORT_TIME = 1500;   // 1ターンに考える時間の合計の目安・それを使い切ったあとに1回で考える時間
const INTERRUPT_VALUE = 6, RESIST_VALUE = 3;     // 相手ターンに使える妨害1つ・耐性のあるモンスター1体の価値
const RESIST_WORDS = ['効果を受けない', '対象にならない', '破壊されない'];
const resistCache = new Map();
function cpuHasResist(code) {
  if (!resistCache.has(code)) { const desc = (DB.byId.get(code) || {}).desc || ''; resistCache.set(code, RESIST_WORDS.some(w => desc.includes(w))); }
  return resistCache.get(code);
}
// 今の対戦の複製を作り、今の判断の場面（CPU の番）まで流し直す。CPU の番で止まらなければ null
function cpuClone(duel, hist, cpu) {
  const t = new duel.constructor({ main: duel.main, extra: duel.extra, handIds: duel.handIds, handSize: duel.handSize, seed: duel.seed, opp: duel.opp, chainMode: 'off', autoTrigger: true, tools: duel.tools, rule: duel.rule, speed: duel.speed, errata: duel.errata, sv: duel.sv });
  t.noThink = true;
  t.create();
  t.stopAtCpu = true;
  t.run(hist.slice());   // run は渡した一覧を使い切るので写しを渡す
  if (t.pending && t.pending.player === cpu) return t;
  Engine.lib.destroyDuel(t.h);
  return null;
}
const cpuAtIdle = (t, cpu) => !t.ended && t.pending && t.pending.player === cpu && t.pending.type === MSG.SELECT_IDLECMD;
// メインフェイズの返答を、予定として覚える形（cpuFindPlanned で探せる形）にする。フェイズを進める返答などは null
function cpuIdOf(p, res) {
  const list = { [IDLE.ACTIVATE]: 'activates', [IDLE.SPSUMMON]: 'special_summons', [IDLE.SUMMON]: 'summons', [IDLE.SSET]: 'spell_sets' }[res.action];
  const c = list && (p[list] || [])[res.index];
  return c ? { list, code: c.code, loc: c.location, d: String(c.description || '') } : null;
}
// 複製の残りのターンを簡単な動きで最後まで進め、相手のメインフェイズで止める。
// 同じフェイズのうちに CPU が打った手（予定の続き）と、相手ターンに CPU が発動できたカードの数（妨害の数）を返す
function cpuRollout(t, cpu, turn0, phase0) {
  const steps = [], interrupts = new Set();
  let recording = true;
  for (let i = 0; i < PLAN_ROLLOUT_STEPS && t.pending && !t.ended; i++) {
    const p = t.pending;
    if (p.player !== cpu) break;   // 練習する人のメイン・バトル（相手のターンまで進んだ）
    let res;
    if (p.type === MSG.SELECT_CHAIN && t.turnPlayer !== cpu) {
      // 相手のターンに発動できるもの＝妨害。数えるだけで、ここでは使わない
      for (const c of p.selects || []) if (c.code !== TOOL_CODE) interrupts.add(`${c.code}:${c.location}:${c.sequence}`);
      res = { type: RES.SELECT_CHAIN, index: p.forced ? 0 : null };
    } else res = cpuAnswer(p, t);
    if (recording && p.type === MSG.SELECT_IDLECMD) {
      const id = t.turn === turn0 && t.phase === phase0 ? cpuIdOf(p, res) : null;
      if (id) steps.push(id); else recording = false;
    }
    t.stopAtCpu = true;
    t.respond(res);
  }
  return { steps, interrupts: interrupts.size };
}
// 最終盤面の点数：いつもの盤面の点数に、相手ターンの妨害の数と、耐性のあるモンスターを足す
function cpuEndBoardScore(t, cpu, interrupts) {
  const score = cpuScore(t, cpu);
  if (t.ended) return score;
  let resist = 0;
  try { for (const c of t.query()[cpu].m) if (c && c.code && (c.position & 5) && cpuHasResist(c.code)) resist++; } catch { /* 数えられなければ足さない */ }
  return score + interrupts * INTERRUPT_VALUE + resist * RESIST_VALUE;
}
// 手順 path を打ち、そのあとを最後まで進めたときの最終盤面の点数。path のあとに打てる手（next）と、予定の続き（tail）も返す
function cpuEvalLine(ctx, path) {
  let t = null;
  try {
    t = cpuClone(ctx.duel, ctx.hist, ctx.cpu);
    if (!t) return null;
    for (const step of path) { if (!t.pending || t.pending.player !== ctx.cpu) break; cpuStep(t, step.res, ctx.cpu); }
    const next = cpuAtIdle(t, ctx.cpu) && t.turn === ctx.turn && t.phase === ctx.phase ? cpuCandidates(t.pending, 'idle') : [];
    const roll = cpuRollout(t, ctx.cpu, ctx.turn, ctx.phase);
    return { path, next, tail: roll.steps, score: cpuEndBoardScore(t, ctx.cpu, roll.interrupts), stop: !!(path.length && path[path.length - 1].stop) };
  } catch (e) { return null; }   // 試せない手順は使わない
  finally { if (t && t.h) Engine.lib.destroyDuel(t.h); }
}
function cpuPlanIdle(m, duel, fallback) {
  const plan = duel.cpuPlan;
  if (plan && plan.kind === 'idle' && plan.turn === duel.turn && plan.phase === duel.phase) {
    if (!plan.steps.length) return fallback();   // 予定の手順を打ち終えた：ここで止めるのがいちばん良い最終盤面
    const res = cpuFindPlanned(m, plan.steps[0]);
    if (res) { plan.steps.shift(); return res; }
  }
  duel.cpuPlan = null;
  // 1ターンに考える時間の合計（PLAN_TURN_TIME）を使い切ったら、そのあとは短く考える（CPU のターンが長くなりすぎないように）
  const spent = duel.cpuPlanSpent && duel.cpuPlanSpent.turn === duel.turn ? duel.cpuPlanSpent : (duel.cpuPlanSpent = { turn: duel.turn, ms: 0 });
  const budget = Math.min(PLAN_TIME, Math.max(PLAN_SHORT_TIME, PLAN_TURN_TIME - spent.ms));
  const started = performance.now();
  try { return cpuPlanSearch(m, duel, fallback, budget); } finally { spent.ms += performance.now() - started; }
}
// 手順の候補を広げて、最終盤面がいちばん良い手順を探す（budget ミリ秒まで）
function cpuPlanSearch(m, duel, fallback, budget) {
  const first = cpuCandidates(m, 'idle');
  if (!first.length) return fallback();
  const t0 = performance.now(), cpu = 1 - duel.me;
  const ctx = { duel, cpu, hist: duel.history(), turn: duel.turn, phase: duel.phase };
  // 比べる基準：今すぐ動くのをやめたときの最終盤面（fallback は覚えごとを書き換えるので、同じ返答をここで作る）
  const canAttack = m.to_bp && duel.turn > 1 && duel.cpuBattled !== duel.turn;
  const stopRes = { type: RES.SELECT_IDLECMD, action: canAttack || !m.to_ep ? IDLE.TO_BP : IDLE.TO_EP, index: null };
  const base = cpuEvalLine(ctx, [{ res: stopRes, id: null }]);
  if (!base) return null;
  let best = null;
  let level = first.slice(0, PLAN_MAXCANDS).map(c => [c]);
  const timeUp = () => performance.now() - t0 > budget;   // 考えすぎない（画面が止まらないように）
  for (let depth = 1; depth <= PLAN_DEPTH && level.length && !timeUp(); depth++) {
    const evaluated = [];
    for (const path of level) {
      if (timeUp()) break;
      const r = cpuEvalLine(ctx, path);
      if (!r) continue;
      evaluated.push(r);
      if (!best || r.score > best.score) best = r;
    }
    // 最終盤面の良い順に PLAN_WIDTH 本だけ、もう1手打った手順に広げる。
    // 「そこで展開をやめる」手順も比べる（増殖するG を受けたときなど、続けると相手に得をさせるとき。続きを簡単な動きで進めた点数とは別に見る）
    level = [];
    // 「やめる」で終わった手順はそれ以上広げられないので、残す枠に入れない
    for (const r of evaluated.filter(r => !r.stop && r.next.length).sort((a, b) => b.score - a.score).slice(0, PLAN_WIDTH)) {
      level.push([...r.path, { res: stopRes, id: null, stop: true }]);
      for (const c of r.next.slice(0, PLAN_MAXCANDS)) level.push([...r.path, c]);
    }
  }
  if (!best || best.score <= base.score + PLAN_MIN_GAIN) return fallback();
  // 「やめる」で終わる手順なら、そこまでの手だけを予定にする（予定を打ち終えたら fallback で終わる）
  const stops = best.path[best.path.length - 1].stop;
  duel.cpuPlan = { kind: 'idle', turn: duel.turn, phase: duel.phase, steps: stops ? best.path.slice(1, -1).map(c => c.id) : [...best.path.slice(1).map(c => c.id), ...best.tail] };
  return best.path[0].res;
}

// 先読み：2〜3手先まで（良い候補だけを残して広げていく）。一番良い手順の最初の手を返し、残りは予定として覚える
const CPU_DEPTH = 3, CPU_WIDTH = 3, CPU_MAXCANDS = 12, CPU_TIME = 4000;
// CPU の返答が、画面で見せたい行動か（フェイズを進めるだけ・発動しないだけのときは止めない）
function cpuVisible(ask, res) {
  switch (ask.type) {
    case MSG.SELECT_IDLECMD: return res.action !== IDLE.TO_BP && res.action !== IDLE.TO_EP;
    case MSG.SELECT_BATTLECMD: return res.action === BATTLE.CHAIN || res.action === BATTLE.ATTACK;
    case MSG.SELECT_CHAIN: return res.index != null;
    case MSG.SELECT_EFFECTYN: return !!res.yes;
    default: return false;
  }
}

function cpuThink(m, duel, kind) {
  const t0 = performance.now();
  const cpu = 1 - duel.me;
  // 何もしないとき（メイン：攻撃できるならバトルへ、なければ終わり。バトル：メイン2かエンドへ）
  const fallback = () => {
    duel.cpuPlan = null;
    if (kind === 'idle') {
      const canAttack = m.to_bp && duel.turn > 1 && duel.cpuBattled !== duel.turn;
      if (canAttack) { duel.cpuBattled = duel.turn; return { type: RES.SELECT_IDLECMD, action: IDLE.TO_BP, index: null }; }
      return { type: RES.SELECT_IDLECMD, action: m.to_ep ? IDLE.TO_EP : IDLE.TO_BP, index: null };
    }
    return { type: RES.SELECT_BATTLECMD, action: m.to_m2 ? BATTLE.TO_M2 : BATTLE.TO_EP, index: null };
  };
  // メインフェイズは、ターン終了時の盤面から逆算して手順を決める
  if (kind === 'idle') return cpuPlanIdle(m, duel, fallback);
  // 前に立てた予定があり、その手が今も打てるなら、考え直さずに打つ
  const plan = duel.cpuPlan;
  if (plan && plan.turn === duel.turn && plan.kind === kind && plan.steps.length) {
    const res = cpuFindPlanned(m, plan.steps[0]);
    if (res) { plan.steps.shift(); return res; }
  }
  duel.cpuPlan = null;
  const first = cpuCandidates(m, kind);
  if (!first.length) return fallback();
  const hist = duel.history();
  // 手順 path を打ったあとの複製（CPU が次の手を選ぶ場面、または相手の番まで進めたもの）
  const play = path => {
    const t = new duel.constructor({ main: duel.main, extra: duel.extra, handIds: duel.handIds, handSize: duel.handSize, seed: duel.seed, opp: duel.opp, chainMode: 'off', autoTrigger: true, tools: duel.tools, rule: duel.rule, speed: duel.speed, errata: duel.errata, sv: duel.sv });
    t.noThink = true;
    t.create();
    t.stopAtCpu = true;   // 流し直したあと、今の判断の場面（CPU の番）で止める
    t.run(hist.slice());  // run は渡した一覧を使い切るので、複製ごとに写しを渡す
    if (!t.pending || t.pending.player !== cpu) { Engine.lib.destroyDuel(t.h); return null; }
    for (const step of path) {
      if (!t.pending || t.pending.player !== cpu) break;
      cpuStep(t, step.res, cpu);
    }
    return t;
  };
  let base = null;
  try { const t = play([]); if (t) { base = cpuScore(t, cpu); Engine.lib.destroyDuel(t.h); } } catch (e) { /* 比べられない */ }
  if (base == null) return null;
  // 1段目
  let beam = [], bestPath = null, bestScore = -Infinity;
  const consider = (path, t) => {
    const s = cpuScore(t, cpu);
    if (s > bestScore) { bestScore = s; bestPath = path; }
    return s;
  };
  let level = first.slice(0, CPU_MAXCANDS).map(c => [c]);
  for (let depth = 1; depth <= CPU_DEPTH && level.length; depth++) {
    const scored = [];
    for (const path of level) {
      if (performance.now() - t0 > CPU_TIME) break;   // 考えすぎない（画面が止まらないように）
      let t = null;
      try {
        t = play(path);
        if (!t) continue;
        const s = consider(path, t);
        // 次の手を広げられる場面（CPU のメインで、同じターン）なら、候補として残す
        const p = t.pending;
        const next = p && p.player === cpu && p.type === MSG.SELECT_IDLECMD && kind === 'idle' ? cpuCandidates(p, 'idle') : [];
        scored.push({ path, s, next });
      } catch (e) { /* 試せない手順は使わない */ }
      finally { if (t && t.h) Engine.lib.destroyDuel(t.h); }
    }
    // 良い順に CPU_WIDTH 個だけ残して、次の段を作る
    beam = scored.sort((a, b) => b.s - a.s).slice(0, CPU_WIDTH);
    level = [];
    for (const b of beam) for (const c of b.next.slice(0, CPU_MAXCANDS)) level.push([...b.path, c]);
  }
  // 今より良くなる手順があれば、その最初の手を打つ（残りは予定にする）
  if (!bestPath || bestScore <= base + 0.5) return fallback();
  duel.cpuPlan = { turn: duel.turn, kind, steps: bestPath.slice(1).map(c => c.id) };
  return bestPath[0].res;
}
// ---------- チェーンの判断（手札誘発・速攻効果・任意の誘発） ----------
// 「発動しない」と、発動できるそれぞれを複製の中で試し、チェーンを解決して次に誰かが行動を選ぶところまで進めて点数を比べる。
// 相手（練習する人）の効果を無効にできたら、その分を高く見る（サーチ・展開を止めた価値）
const LASTING_TRAPS = new Set(['増殖するG', 'ドロール＆ロックバード', 'マルチャミー・フワロス', 'マルチャミー・プルリア']);   // 使ったあと、そのターンの間ずっと効くカード
// ---------- 相手（練習する人）のターンの妨害：相手の最終盤面を予測して決める ----------
// 選び方（今撃つ・撃たない・あとの場面で撃つ）ごとに、複製の中で相手のターンの残りを進め、相手の最終盤面がいちばん弱くなるものを選ぶ。
// 相手の手札はのぞかない：判断した時点で手札にあったカードは、予測の中で相手に使わせない（今の効果で手札に加わったカードなど、見えているものだけで展開させる）。
// （サーチ先など効果の処理の中の選択は、エンジンの都合で実際のデッキの中から選ばれる）
const DISRUPT_TIME = 2500, DISRUPT_STEPS = 200, DISRUPT_MAX_LATER = 2, LASTING_VALUE = 3;
const DISRUPT_WIDTH = 2, DISRUPT_DEPTH = 8, DISRUPT_MAXCANDS = 6;   // 相手の展開の予測：良い手順を何本残すか・何手先まで・1つの場面で試す手の数
const DISRUPT_MIN_GAIN = 0.8;   // 撃つ・あとで撃つのが、撃たないよりこれだけ良くなければ温存する
const DISRUPT_DECK_VALUE = 3.5;   // 相手がデッキから引き出したカード1枚の価値（手札1枚より高い：たいてい展開の続きにつながる）
// 手札のカードの番号ごとの枚数
function handCounts(hand) {
  const counts = new Map();
  for (const c of hand) if (c && c.code) counts.set(c.code, (counts.get(c.code) || 0) + 1);
  return counts;
}
// 予測の中の相手が打てる手：見えているカードだけ（判断した時点で手札にあったカードは使わせない）
function oppVisibleCands(p, t, hidden) {
  const inHand = handCounts(t.query()[t.me].hand);
  const isVisible = c => c.location !== LOC.HAND || (inHand.get(c.code) || 0) > (hidden.get(c.code) || 0);
  return cpuCandidates(p, 'idle').filter(c => isVisible(p[c.id.list][c.res.index]));
}
// 予測の中の相手が、自分のターンのチェーンの確認で発動する効果（何番目か）。発動しないなら null。
// CPU の先読み（cpuOwnTurnChainIndex）と同じく、チェーンが空のときのモンスターの効果だけ。手札にあったカード（見えていない）と手札誘発は使わない
function oppVisibleChainIndex(p, t, hidden) {
  if (t.turnPlayer !== t.me || t.chain.length) return null;
  const inHand = handCounts(t.query()[t.me].hand);
  const isVisible = c => c.location !== LOC.HAND || (inHand.get(c.code) || 0) > (hidden.get(c.code) || 0);
  const isMonsterEffect = c => { const d = DB.byId.get(c.code); return d && isMonster(d) && !(c.location & LOC.SZONE); };
  const i = (p.selects || []).findIndex(c => c.controller === t.me && c.code !== TOOL_CODE && isVisible(c) && !(c.location === LOC.HAND && isHandTrap(c.code)) && isMonsterEffect(c));
  return i >= 0 ? i : null;
}
// 今のチェーンの確認に index で答え、相手（練習する人）に手順 path を打たせて、そこで展開をやめたときの盤面の点数（CPU から見て）。
// fire：{ code, at } なら、撃たずに待って、そのカードを at 回目に撃てる場面で撃つ。seen：あとで撃てた場面の数。
// next：手順を打ち終えた場面で、相手が次に打てる手（見えているカードだけ）。done：手順を最後まで打てたか
function cpuOppLine(ctx, index, fire, path) {
  let t = null;
  try {
    t = cpuClone(ctx.duel, ctx.hist, ctx.cpu);
    if (!t || t.pending.type !== MSG.SELECT_CHAIN) return null;
    t.simHidden = ctx.hidden;   // 相手の展開の途中の効果を、見えているカードだけで発動させる（humanSimAnswer）
    t.stopAtCpu = true;
    t.respond({ type: RES.SELECT_CHAIN, index });
    let k = 0, seen = 0, fired = false, next = [];
    for (let step = 0; step < DISRUPT_STEPS && t.pending && !t.ended && t.turn === ctx.turn; step++) {
      const p = t.pending;
      let res = null;
      if (p.player === t.me) {
        if (p.type === MSG.SELECT_BATTLECMD) break;
        if (p.type === MSG.SELECT_IDLECMD) {
          if (k >= path.length) { next = oppVisibleCands(p, t, ctx.hidden); break; }   // 手順を打ち終えた：ここで展開をやめる
          res = cpuFindPlanned(p, path[k].id);
          if (!res) break;   // 手順の手が打てなくなった
          k++;
        } else res = humanSimAnswer(p, t) || autoAnswer(p);
      } else if (p.type === MSG.SELECT_CHAIN) {
        const i = fire && !fired ? (p.selects || []).findIndex(c => c.code === fire.code && c.controller === ctx.cpu) : -1;
        if (i >= 0 && ++seen === fire.at) { fired = true; res = { type: RES.SELECT_CHAIN, index: i }; }
        else res = { type: RES.SELECT_CHAIN, index: p.forced ? 0 : null };
      } else res = cpuAnswer(p, t);
      if (!res) res = altAnswers(p)[0];   // 決められない選択は、選べる答えのどれか
      if (!res) break;
      t.stopAtCpu = true;
      t.respond(res);
    }
    // 相手がデッキから引き出したカード（特殊召喚・サーチ・墓地へ送るなど）は、相手が得たものとして引く
    const pulled = Math.max(0, ctx.oppDeck0 - t.query()[t.me].deck.length);
    return { path, score: cpuScore(t, ctx.cpu, 'opp') - pulled * DISRUPT_DECK_VALUE, seen, next, done: k >= path.length };
  } catch (e) { return null; }   // 試せない選び方は使わない
  finally { if (t && t.h) Engine.lib.destroyDuel(t.h); }
}
// 相手の最終盤面の予測：相手（練習する人）にとっていちばん良い展開の手順を探す（CPU の自分のターンの計画と同じ探し方）。
// 途中でやめる手順も比べるので、増殖するG などで展開を続けると損になるときは、相手はそこで止まるものとして予測する。
// 返すのは、その手順の最終盤面の点数（CPU から見て）と、そのあいだに CPU があとで撃てた場面の数
function cpuPredictOpp(ctx, index, fire, deadline) {
  const root = cpuOppLine(ctx, index, fire, []);
  if (!root) return null;
  let best = root;
  let level = root.next.slice(0, DISRUPT_MAXCANDS).map(c => [c]);
  for (let depth = 1; depth <= DISRUPT_DEPTH && level.length && performance.now() < deadline; depth++) {
    const evaluated = [];
    for (const path of level) {
      if (performance.now() >= deadline) break;
      const r = cpuOppLine(ctx, index, fire, path);
      if (!r || !r.done) continue;
      evaluated.push(r);
      if (r.score < best.score) best = r;   // 相手は CPU の点数がいちばん低くなる（相手がいちばん強くなる）手順を選ぶ
    }
    level = [];
    for (const r of evaluated.sort((a, b) => a.score - b.score).slice(0, DISRUPT_WIDTH)) for (const c of r.next.slice(0, DISRUPT_MAXCANDS)) level.push([...r.path, c]);
  }
  return { score: best.score, seen: best.seen };
}
function cpuDisruptChoice(m, duel) {
  const t0 = performance.now(), cpu = 1 - duel.me;
  const pass = () => ({ type: RES.SELECT_CHAIN, index: null });
  // 前の判断で「あとの場面で撃つ」と決めていたら、その予定どおりに撃つ（その場面で考え直して、また見送らないように）
  const dp = duel.cpuDisruptPlan;
  if (dp && dp.turn === duel.turn) {
    const i = m.selects.findIndex(c => c.code === dp.code && c.controller === cpu);
    if (i >= 0) {
      if (--dp.left <= 0) { duel.cpuDisruptPlan = null; return { type: RES.SELECT_CHAIN, index: i }; }
      if (!m.forced) return pass();
    }
  } else duel.cpuDisruptPlan = null;
  const mine = duel.query()[duel.me];
  const ctx = { duel, cpu, hist: duel.history(), turn: duel.turn, hidden: handCounts(mine.hand), oppDeck0: mine.deck.length };
  // 考える時間（DISRUPT_TIME）を、比べる選び方（撃たない・それぞれ撃つ・あとで撃つ）に分ける
  const options = m.selects.filter(c => c.code !== TOOL_CODE).length + (m.forced ? 0 : 1 + DISRUPT_MAX_LATER);
  const slice = DISRUPT_TIME / Math.max(1, options);
  const deadline = () => Math.min(t0 + DISRUPT_TIME, performance.now() + slice);
  // 撃たない（強制なら撃つしかない）
  const passR = m.forced ? null : cpuPredictOpp(ctx, null, null, deadline());
  let best = null;
  m.selects.forEach((c, i) => {
    if (performance.now() - t0 > DISRUPT_TIME || c.code === TOOL_CODE) return;
    const r = cpuPredictOpp(ctx, i, null, deadline());
    if (!r) return;
    // 増殖するG のように、そのターンの間あとから効くカード：相手が見えていない手札で展開を続ける分の価値を少し足す
    const lasting = LASTING_TRAPS.has(cardName(c.code)) && (duel.phase === 4 || duel.phase === 256) ? LASTING_VALUE : 0;
    if (!best || r.score + lasting > best.score) best = { index: i, score: r.score + lasting };
  });
  if (m.forced) return { type: RES.SELECT_CHAIN, index: best ? best.index : 0 };
  if (!passR) return null;   // 予測できなければ、今までの判断に任せる
  if (!best || best.score < passR.score + DISRUPT_MIN_GAIN) return pass();
  // 今撃つより、待ってあとの効果に撃つほうが相手の最終盤面が弱くなるなら、今は撃たずに予定として覚える
  const fireNow = m.selects[best.index];
  let wait = null;
  for (let at = 1; at <= DISRUPT_MAX_LATER && performance.now() - t0 < DISRUPT_TIME; at++) {
    const later = cpuPredictOpp(ctx, null, { code: fireNow.code, at }, deadline());
    if (!later || later.seen < at) break;   // そのあとに撃てる場面が無い
    if (later.score > (wait ? wait.score : best.score) + DISRUPT_MIN_GAIN) wait = { at, score: later.score };
  }
  if (wait) { duel.cpuDisruptPlan = { turn: duel.turn, code: fireNow.code, left: wait.at }; return pass(); }
  return { type: RES.SELECT_CHAIN, index: best.index };
}

function cpuChainThink(m, duel) {
  // 相手（練習する人）のターンは、相手の最終盤面を予測して妨害を決める
  if (duel.turnPlayer === duel.me) { const r = cpuDisruptChoice(m, duel); if (r) return r; }
  return cpuChainThinkShallow(m, duel);
}
// 自分（CPU）のターンのチェーン、または予測できなかったとき：チェーンの処理が終わるところまでで比べる
function cpuChainThinkShallow(m, duel) {
  const cpu = 1 - duel.me, hist = duel.history(), t0 = performance.now();
  const opts = [...(m.forced ? [] : [-1]), ...m.selects.map((_, i) => i)];
  if (opts.length < 2 && !m.forced) return null;
  let best = null, bestS = -Infinity, passS = null, passGain = null;
  for (const o of opts) {
    if (performance.now() - t0 > 3500) break;   // 考えすぎない
    let t = null;
    try {
      t = new duel.constructor({ main: duel.main, extra: duel.extra, handIds: duel.handIds, handSize: duel.handSize, seed: duel.seed, opp: duel.opp, chainMode: 'off', autoTrigger: true, tools: duel.tools, rule: duel.rule, speed: duel.speed, errata: duel.errata, sv: duel.sv });
      t.noThink = true;
      t.create();
      t.stopAtCpu = true;
      t.run(hist.slice());
      const p = t.pending;
      if (!p || p.player !== cpu || p.type !== MSG.SELECT_CHAIN) continue;
      t.events = [];
      t.stopAtCpu = true;
      t.respond({ type: RES.SELECT_CHAIN, index: o < 0 ? null : o });
      for (let i = 0; i < 80 && t.pending && !t.ended; i++) {
        const q = t.pending;
        if (q.type === MSG.SELECT_IDLECMD || q.type === MSG.SELECT_BATTLECMD) break;
        t.stopAtCpu = true;
        t.respond(q.player === cpu ? cpuAnswer(q, t) : autoAnswer(q));
      }
      const denied = t.events.filter(e => e.t === 'negate' && e.con === duel.me).length;
      // 発動しなかったとき、練習する人の展開がどれだけ伸びるか（デッキから手札・場・墓地へ動いたカード、EXデッキからの特殊召喚）
      if (o < 0) passGain = t.events.filter(e => (e.t === 'move' && e.code && e.from && e.from.con === duel.me && ((e.from.loc === LOC.DECK && (e.to.loc & (LOC.HAND | LOC.MZONE | LOC.SZONE | LOC.GRAVE))) || (e.from.loc === LOC.EXTRA && e.to.loc === LOC.MZONE))) || (e.t === 'summon' && e.con === duel.me)).length;   // トークンなどの特殊召喚も数える
      // 増殖するG のように、効果がそのターンの間あとから効くカード：相手のメインフェイズに使う価値を足す
      const lasting = o >= 0 && LASTING_TRAPS.has(cardName(m.selects[o].code)) && duel.turnPlayer === duel.me && (duel.phase === 4 || duel.phase === 256);
      const s = cpuScore(t, cpu, true) + denied * 4 + (lasting ? 6 : 0);
      if (o < 0) passS = s;
      if (s > bestS) { bestS = s; best = o; }
    } catch (e) { /* 試せない選び方は使わない */ }
    finally { if (t && t.h) Engine.lib.destroyDuel(t.h); }
  }
  if (best === null) return null;
  // 発動しても大して得にならないなら、温存する
  if (best >= 0 && passS != null && bestS < passS + 0.8) best = -1;
  // マストカウンター：手札誘発は、そのまま通すと相手（練習する人）の展開が伸びる効果（サーチ・デッキからの特殊召喚・EXデッキからの特殊召喚など）にだけ使い、それ以外は温存する
  // （増殖するGなど、あとから効くカードは別）
  if (best >= 0 && passGain === 0) {
    const c = m.selects[best];
    if (c && c.location === LOC.HAND && isHandTrap(c.code) && !LASTING_TRAPS.has(cardName(c.code))) best = -1;
  }
  // さらに、今撃つのと、このあとの場面まで待って撃つのを比べる（先まで動かして、相手の最後の盤面がいちばん弱くなるところで撃つ）
  if (best >= 0) {
    const c = m.selects[best];
    if (c && c.location === LOC.HAND && isHandTrap(c.code) && !LASTING_TRAPS.has(cardName(c.code)) && !cpuMustCounter(duel, best, c.code)) best = -1;
  }
  return { type: RES.SELECT_CHAIN, index: best < 0 ? null : best };
}

// ---------- 効果の処理の途中の選択（サーチするカード・選択肢・「〜する？」・攻撃の対象など） ----------
// それぞれの答えを複製の中で試し、CPU が次に行動を選ぶところ（メイン・バトル）まで進めて点数を比べる。いちばん良い答えを返す（試せなければ null）
const CPU_CHOICE_TIME = 2500, CPU_CHOICE_MAX = 10;
// 同じターン・同じフェイズで、同じカードの同じ確認を聞かれた回数
function cpuRepeated(m, duel) {
  const key = `${duel.turn}:${duel.phase}:${m.type}:${m.code || 0}:${m.description || 0}`;
  if (!duel.askSeen || duel.askSeenTurn !== duel.turn) { duel.askSeen = new Map(); duel.askSeenTurn = duel.turn; }
  const n = (duel.askSeen.get(key) || 0) + 1;
  duel.askSeen.set(key, n);
  return n;
}
function cpuChoiceThink(m, duel, answers) {
  if (duel.noThink || duel.probing || answers.length < 2) return null;
  const cpu = 1 - duel.me, hist = duel.history(), t0 = performance.now();
  let best = null, bestS = -Infinity;
  for (const res of answers.slice(0, CPU_CHOICE_MAX)) {
    if (performance.now() - t0 > CPU_CHOICE_TIME) break;   // 考えすぎない
    let t = null;
    try {
      t = new duel.constructor({ main: duel.main, extra: duel.extra, handIds: duel.handIds, handSize: duel.handSize, seed: duel.seed, opp: duel.opp, chainMode: 'off', autoTrigger: true, tools: duel.tools, rule: duel.rule, speed: duel.speed, errata: duel.errata, sv: duel.sv });
      t.noThink = true;
      t.create();
      t.stopAtCpu = true;
      t.run(hist.slice());
      const p = t.pending;
      if (!p || p.player !== cpu || p.type !== m.type) continue;
      t.retry = false;
      cpuStep(t, res, cpu);
      if (t.retry) continue;   // その答えはできない
      const s = cpuScore(t, cpu);
      if (s > bestS) { bestS = s; best = res; }
    } catch (e) { /* 試せない答えは使わない */ }
    finally { if (t && t.h) Engine.lib.destroyDuel(t.h); }
  }
  return best;
}
// 1枚だけ選ぶ選択の答えの候補（同じカード（同じ番号・同じ場所）は1つにまとめる）
function cpuSingleAnswers(list, make) {
  const seen = new Set(), out = [];
  list.forEach((c, i) => { const k = `${c.code}-${c.controller}-${c.location}`; if (!seen.has(k)) { seen.add(k); out.push(make(i)); } });
  return out;
}
// CPU の先読みの中での、練習する人の答え。分かっている伏せカード（knownSets）は、発動できるならすぐ発動するものとして考え、
// その効果の対象などは CPU のフィールドのカードを選ぶ。メイン・バトルの行動は選ばない（null：そこで止まる）。それ以外は何もしない答え
function humanSimAnswer(m, t) {
  const cpu = 1 - t.me;
  switch (m.type) {
    case MSG.SELECT_IDLECMD: case MSG.SELECT_BATTLECMD: return null;
    case MSG.SELECT_CHAIN: {
      const i = (m.selects || []).findIndex(c => t.knownSets && t.knownSets.has(locKey(c.controller, c.location, c.sequence)));
      if (i >= 0) return { type: RES.SELECT_CHAIN, index: i };
      // 妨害の判断のための予測（simHidden がある）：相手の展開の途中で発動できる効果（特殊召喚したときの効果など）も発動する
      if (t.simHidden && !m.forced) { const j = oppVisibleChainIndex(m, t, t.simHidden); if (j != null) return { type: RES.SELECT_CHAIN, index: j }; }
      return skippable(m, t) || { type: RES.SELECT_CHAIN, index: m.forced ? 0 : null };
    }
    case MSG.SELECT_CARD: {
      const score = c => (c.controller === cpu ? 10 : 0) + (c.location & LOC.ONFIELD_ALL ? 5 : 0) + ((DB.byId.get(c.code) || {}).atk || 0) / 10000;
      const idx = m.selects.map((c, i) => i).sort((a, b) => score(m.selects[b]) - score(m.selects[a]));
      return { type: RES.SELECT_CARD, indicies: idx.slice(0, m.min).sort((a, b) => a - b) };
    }
    case MSG.SELECT_EFFECTYN: case MSG.SELECT_YESNO: return { type: m.type === MSG.SELECT_EFFECTYN ? RES.SELECT_EFFECTYN : RES.SELECT_YESNO, yes: true };
    default: return autoAnswer(m);
  }
}

// 攻撃の対象：倒せる相手モンスターのうち、いちばん価値の高いもの（倒せるものが無ければ、いちばん弱いもの）
function cpuAttackTarget(m, duel) {
  const atk = duel.attacker != null ? duel.attacker : 0;
  const val = c => { const d = DB.byId.get(c.code) || {}; return (d.atk || 0) + (isExtraType(d) ? 1500 : 0); };
  const defOf = c => (c.position & 0xc ? (c.position & 0x8 ? 1500 : (DB.byId.get(c.code) || {}).def || 0) : (DB.byId.get(c.code) || {}).atk || 0);
  const idx = m.selects.map((c, i) => i);
  const beatable = idx.filter(i => defOf(m.selects[i]) < atk);
  if (beatable.length) return beatable.sort((a, b) => val(m.selects[b]) - val(m.selects[a]))[0];
  return idx.sort((a, b) => defOf(m.selects[a]) - defOf(m.selects[b]))[0];
}

// 表示形式：相手の場にいちばん強いモンスターより攻撃力が低く、守備力のほうが高いなら守備表示
function cpuPosition(m, duel) {
  const d = DB.byId.get(m.code) || {};
  const can = p => m.positions & p;
  let oppMax = 0;
  try { for (const c of duel.query()[duel.me].m) if (c && c.code && (c.position & 1)) oppMax = Math.max(oppMax, c.attack || 0); } catch { /* 分からなければ攻撃表示 */ }
  const wantDef = (d.atk || 0) < oppMax && (d.def || 0) > (d.atk || 0);
  const order = wantDef ? [4, 8, 1, 2] : [1, 4, 2, 8];
  return order.find(can) || [1, 2, 4, 8].find(can);
}

// 複製の中で1手打って、その処理が終わるところ（CPU が次の手を選ぶ場面、または相手の番）まで進める
function cpuStep(t, res, cpu) {
  t.stopAtCpu = true;
  t.respond(res);
  for (let i = 0; i < 60 && t.pending && !t.ended; i++) {
    const p = t.pending;
    if (p.type === MSG.SELECT_IDLECMD || p.type === MSG.SELECT_BATTLECMD) break;
    // 処理の途中の選択：CPU はいつもの答え、練習する人は「しない」で進める
    t.stopAtCpu = true;
    t.respond(p.player === cpu ? cpuAnswer(p, t) : autoAnswer(p));
  }
}
// 手を打って、その先（CPU のターンの残り）を簡単な動きで進めてから、盤面の点数を出す
// 盤面の点数（CPU から見て）。モンスターの強さ・数、伏せカード、手札、相手のライフを数える
function cpuScore(t, cpu, chain = false) {
  if (t.ended) return t.ended.startsWith(cpu === t.me ? '自分の勝ち' : '相手の勝ち') ? 1e6 : -1e6;
  const q = t.query(), you = 1 - cpu;
  const monVal = c => {
    if (!c || !c.code) return 0;
    const d = DB.byId.get(c.code) || {};
    const faceUp = c.position & 5;
    let v = 6 + (faceUp ? (c.attack || 0) / 250 : 3);
    if (d.type && has(d, T.LINK)) v += (d.level || 1) * 2;
    if (d.type && isExtraType(d)) v += 4;   // EXデッキのモンスターは効果も強いことが多い
    return v;
  };
  const side = p => {
    const s = q[p];
    let v = 0;
    for (const c of s.m) v += monVal(c);
    for (const c of s.s) if (c && c.code) v += 3;
    // 相手のターンの妨害の判断（'opp'）では、相手（練習する人）の手札は数えない（中身を見ない約束なので、予測の中で使い道が分からない。
    // 手札が減ったのを相手の損と数えると、展開のために手札を使う動きを止めないほうが得に見えてしまう）
    if (!(chain === 'opp' && p === you)) v += s.hand.filter(c => c && c.code).length * 2.2;
    // 手札誘発は手札にあるほうが強い（自分のターンに使わないように）。チェーンの判断でも、むだ撃ちしないよう少し残す価値を見る
    // 相手のターンの妨害の判断（'opp'）では、持っている価値を小さく見る（このターンに撃たないと、次は CPU のターンで使えない）
    if (p === cpu) v += s.hand.filter(c => c && c.code && isHandTrap(c.code)).length * (chain === 'opp' ? 0.5 : chain ? 2 : 4);
    v += s.gy.filter(c => c && c.code).length * 0.2;
    return v;
  };
  // チェーンの判断では、相手が得るもの（サーチ・展開）を重く見る
  return side(cpu) - side(you) * (chain ? 1.3 : 0.9) + (8000 - t.lp[you]) / 120 - (8000 - t.lp[cpu]) / 200;
}

// ---------- マストカウンター（一人回しのCPUの手札誘発） ----------
// 今この効果に撃つのと、撃たずに待って、このあと同じ誘発を撃てる場面（k 回目）で撃つのを比べる。
// それぞれ練習する人のターンの残りを簡単な動き（発動 → 特殊召喚 → 通常召喚）で進め、最後の盤面の点数（CPU から見て）がいちばん良いところを選ぶ。
// 今撃つのがいちばん良い（か、差が小さい）なら true
const MUST_PLAYOUT_STEPS = 24, MUST_MAX_LATER = 4, MUST_TIME = 4000;
function cpuMustCounter(duel, nowIndex, code) {
  const cpu = 1 - duel.me, hist = duel.history(), t0 = performance.now();
  // fireAt：0＝今撃つ、k＝撃たずに待って k 回目の場面で撃つ、-1＝撃たない
  const playout = fireAt => {
    let t = null;
    try {
      t = new duel.constructor({ main: duel.main, extra: duel.extra, handIds: duel.handIds, handSize: duel.handSize, seed: duel.seed, opp: duel.opp, chainMode: 'off', autoTrigger: true, tools: duel.tools, rule: duel.rule, speed: duel.speed, errata: duel.errata, sv: duel.sv });
      t.noThink = true;
      t.create();
      t.stopAtCpu = true;
      t.run(hist.slice());
      const p0 = t.pending;
      if (!p0 || p0.player !== cpu || p0.type !== MSG.SELECT_CHAIN) { if (typeof window !== 'undefined' && window.__mcLog) window.__mcLog.push({ bad: p0 ? p0.type + '/' + p0.player : 'none' }); return null; }
      let seen = 0, fired = fireAt === 0;
      t.stopAtCpu = true;
      t.respond({ type: RES.SELECT_CHAIN, index: fireAt === 0 ? nowIndex : null });
      const count = new Map();
      for (let step = 0; step < 120 && t.pending && !t.ended; step++) {
        const p = t.pending;
        let res = null;
        if (p.player === t.me) {
          if (p.type === MSG.SELECT_IDLECMD) {
            const key = (a, c) => a + ':' + c.code + ':' + (c.description || '');
            const acts = [...(p.activates || []).map((c, i) => [IDLE.ACTIVATE, i, c]), ...(p.special_summons || []).map((c, i) => [IDLE.SPSUMMON, i, c]), ...(p.summons || []).map((c, i) => [IDLE.SUMMON, i, c])]
              .filter(([a, , c]) => (count.get(key(a, c)) || 0) < 2);
            if (!acts.length || [...count.values()].reduce((s, v) => s + v, 0) >= MUST_PLAYOUT_STEPS) break;
            const [a, i, c] = acts[0];
            count.set(key(a, c), (count.get(key(a, c)) || 0) + 1);
            res = { type: RES.SELECT_IDLECMD, action: a, index: i };
          } else if (p.type === MSG.SELECT_BATTLECMD) break;
          else res = humanSimAnswer(p, t) || autoAnswer(p);
        } else if (p.type === MSG.SELECT_CHAIN) {
          // 同じ誘発を撃てる場面：数えて、決めた回目で撃つ
          const i = (p.selects || []).findIndex(c => c.code === code && c.location === LOC.HAND);
          if (i >= 0 && !fired) { seen++; if (seen === fireAt) { fired = true; res = { type: RES.SELECT_CHAIN, index: i }; } }
          if (!res) res = { type: RES.SELECT_CHAIN, index: p.forced ? 0 : null };
        } else res = cpuAnswer(p, t);
        if (!res) res = altAnswers(p)[0];   // 決められない選択は、選べる答えのどれか
        if (!res) break;
        t.stopAtCpu = true;
        t.respond(res);
      }
      return { score: cpuScore(t, cpu), seen };
    } catch (e) { if (typeof window !== 'undefined' && window.__mcLog) window.__mcLog.push({ err: String(e) }); return null; }
    finally { if (t && t.h) Engine.lib.destroyDuel(t.h); }
  };
  const now = playout(0);
  if (!now) return true;
  const wait = playout(-1);   // 撃たなかったとき：あとで撃てる場面が何回あるか
  if (!wait || !wait.seen) return true;
  let bestLater = -Infinity;
  for (let k = 1; k <= Math.min(wait.seen, MUST_MAX_LATER); k++) {
    if (performance.now() - t0 > MUST_TIME) break;
    const r = playout(k);
    if (r && r.score > bestLater) bestLater = r.score;
  }
  if (typeof window !== 'undefined' && window.__mcLog) window.__mcLog.push({ last: duel.chain.length ? cardName(duel.chain[duel.chain.length - 1].code) : '', now: Math.round(now.score * 10) / 10, later: Math.round(bestLater * 10) / 10, seen: wait.seen });
  return now.score >= bestLater - 0.5;
}
