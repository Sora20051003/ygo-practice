// 大会の計算（画面・通信は持たない）。総当たりの日程・トーナメント表・勝ち上がり・順位・試合ごとの部屋コード。
// 大会の情報 t と、試合の結果 results（試合ID → 結果）から、どの端末でも同じ表になるように計算する。
//
// t = { code, name, format: 'rr'（総当たり）| 'se'（トーナメント）, progress: 'auto'（全自動）| 'manual'（手動）,
//       match: マッチ戦か, reg: { fmt, reg }, owner: 主催者の uid, ownerName, status: 'entry'（受付中）| 'running'（開催中）,
//       players: [{ uid, name }]（開始したときの並び。トーナメントはこの順がシード）, seed }
// 結果 = { winner: uid | null, draw: 引き分けか, score: { uid: 取ったデュエル数 } | null, by: 記録した人, at: 時刻, attempt: 何回目の試合か }

const TOURNEY_MAX = 16;          // 参加できる人数の上限
const TOURNEY_MIN = 2;
const RR_POINTS = { win: 3, draw: 1, loss: 0 };

// 大会の乱数で並べ替える（同じ seed なら同じ並び）
function tourneyShuffle(list, seed) {
  const out = [...list];
  let a = (seed >>> 0) || 1;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let x = Math.imul(a ^ (a >>> 15), a | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// 試合ごとの部屋コード（大会コード・試合ID・何回目かから決まる6文字）。2人とも同じコードを計算して同じ部屋に入る
function tourneyRoomCode(code, matchId, attempt) {
  let h = 2166136261;
  for (const ch of `${code}/${matchId}/${attempt || 0}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let out = '';
  for (let i = 0; i < 6; i++) { h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0; out += ROOM_CHARS[h % ROOM_CHARS.length]; }
  return out;
}

// ---------- 総当たり ----------
// 円の並べ方（1人を固定して残りを回す）で、全員が1回ずつ当たる日程を作る。奇数なら毎回1人がお休み
function rrRounds(players) {
  const list = players.map(p => p.uid);
  if (list.length % 2) list.push(null);
  const n = list.length, rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const games = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i], b = list[n - 1 - i];
      if (a && b) games.push({ id: `r${r + 1}-${games.length + 1}`, round: r + 1, a, b });
    }
    rounds.push(games);
    list.splice(1, 0, list.pop());   // 先頭は固定して、残りを1つずらす
  }
  return rounds;
}

// 順位表：勝ち点 → 同点の2人なら直接の対戦 → 取ったデュエルの差 → 参加順
function rrStandings(t, results) {
  const rows = new Map(t.players.map((p, i) => [p.uid, { uid: p.uid, name: p.name, order: i, played: 0, win: 0, draw: 0, loss: 0, points: 0, gameDiff: 0 }]));
  const games = rrRounds(t.players).flat();
  for (const g of games) {
    const res = results[g.id];
    if (!res) continue;
    const a = rows.get(g.a), b = rows.get(g.b);
    a.played++; b.played++;
    if (res.draw || !res.winner) { a.draw++; b.draw++; }
    else { const [w, l] = res.winner === g.a ? [a, b] : [b, a]; w.win++; l.loss++; }
    const sa = gamesWon(res, g.a), sb = gamesWon(res, g.b);
    a.gameDiff += sa - sb; b.gameDiff += sb - sa;
  }
  for (const r of rows.values()) r.points = r.win * RR_POINTS.win + r.draw * RR_POINTS.draw;
  const headToHead = (x, y) => {
    const g = games.find(m => (m.a === x.uid && m.b === y.uid) || (m.a === y.uid && m.b === x.uid));
    const res = g && results[g.id];
    if (!res || !res.winner) return 0;
    return res.winner === x.uid ? -1 : 1;
  };
  const list = [...rows.values()];
  list.sort((x, y) => {
    if (y.points !== x.points) return y.points - x.points;
    const tied = list.filter(r => r.points === x.points);
    if (tied.length === 2) { const h = headToHead(x, y); if (h) return h; }
    if (y.gameDiff !== x.gameDiff) return y.gameDiff - x.gameDiff;
    return x.order - y.order;
  });
  let rank = 0;
  list.forEach((r, i) => { const prev = list[i - 1]; rank = prev && prev.points === r.points && prev.gameDiff === r.gameDiff ? rank : i + 1; r.rank = rank; });
  return list;
}
// その人が取ったデュエルの数（マッチ戦なら score、1デュエルなら勝ちで1）
function gamesWon(res, uid) {
  if (res.score) return res.score[uid] || 0;
  return res.winner === uid ? 1 : 0;
}

// ---------- トーナメント ----------
// シード順の対戦の並び（1位と最下位、2位と下から2番目…が、決勝まで当たらない並び）
function seedPositions(size) {
  let pos = [1];
  while (pos.length < size) {
    const n = pos.length * 2 + 1;
    pos = pos.flatMap(p => [p, n - p]);
  }
  return pos;
}

// 手動（主催者が対戦カードを決める）：並べた順のまま、1番と2番、3番と4番…が1回戦で当たる。
// 人数が2のべき乗でないときは、後ろの人から不戦勝（1回戦の相手がいない）にする（どの試合にも1人はいるように）
function orderSlots(players, size) {
  const pairs = size / 2, full = players.length - pairs;   // 2人そろう試合の数
  const out = [];
  let k = 0;
  for (let i = 0; i < pairs; i++) {
    out.push(players[k++] || null);
    out.push(i < full ? players[k++] || null : null);
  }
  return out;
}

// トーナメント表を作り、結果から勝ち上がりを決める。
// 戻り値：{ rounds: [[{ id, round, a, b, winner, bye, res, from: [前の試合ID, 前の試合ID] }]], champion }
// 人数が2のべき乗でないときは、上のシードの人が1回戦お休み（不戦勝）
function seBracket(t, results) {
  const size = Math.max(2, 2 ** Math.ceil(Math.log2(t.players.length)));
  const seeds = t.progress === 'manual' ? orderSlots(t.players, size) : seedPositions(size).map(s => (t.players[s - 1] || null));
  const rounds = [];
  let prev = null;
  for (let r = 1; size >> r >= 1; r++) {
    const count = size >> r, games = [];
    for (let i = 0; i < count; i++) {
      const id = `s${r}-${i + 1}`;
      let a, b, from = null;
      if (r === 1) { a = seeds[i * 2] && seeds[i * 2].uid; b = seeds[i * 2 + 1] && seeds[i * 2 + 1].uid; }
      else { const x = prev[i * 2], y = prev[i * 2 + 1]; a = x.winner; b = y.winner; from = [x.id, y.id]; }
      const g = { id, round: r, a: a || null, b: b || null, from, winner: null, bye: false, res: results[id] || null };
      if (r === 1 && (!g.a || !g.b)) { g.bye = true; g.winner = g.a || g.b || null; }
      else if (g.res && g.res.winner && g.a && g.b && (g.res.winner === g.a || g.res.winner === g.b)) g.winner = g.res.winner;
      games.push(g);
    }
    rounds.push(games);
    prev = games;
  }
  const last = rounds[rounds.length - 1][0];
  return { rounds, champion: last.winner };
}

// 何回戦かの名前（決勝・準決勝…）
function seRoundName(round, total) {
  const left = total - round;
  if (left === 0) return '決勝';
  if (left === 1) return '準決勝';
  if (left === 2) return '準々決勝';
  return `${round}回戦`;
}

// ---------- 共通 ----------
// すべての試合（総当たり・トーナメントとも）：[{ id, round, a, b, res, playable, attempt }]
// playable：2人とも決まっていて、まだ結果がない（トーナメントの引き分けはやり直し）
function tourneyGames(t, results) {
  const list = t.format === 'rr' ? rrRounds(t.players).flat().map(g => ({ ...g, res: results[g.id] || null })) : seBracket(t, results).rounds.flat().filter(g => !g.bye);
  for (const g of list) {
    const drawAgain = t.format === 'se' && g.res && (g.res.draw || !g.res.winner);
    g.playable = !!(g.a && g.b) && (!g.res || drawAgain);
    g.attempt = g.res ? (drawAgain ? (g.res.attempt || 0) + 1 : g.res.attempt || 0) : 0;
  }
  return list;
}
// 大会が終わったか
function tourneyFinished(t, results) {
  if (t.status !== 'running') return false;
  if (t.format === 'se') return !!seBracket(t, results).champion;
  return rrRounds(t.players).flat().every(g => results[g.id]);
}
// その人の、これから戦う試合（早い回戦から）
function myNextGames(t, results, uid) {
  return tourneyGames(t, results).filter(g => g.playable && (g.a === uid || g.b === uid));
}
// 結果を受け入れてよいか：その試合の2人か主催者が書いたもの
function resultAllowed(t, results, matchId, res) {
  if (!res || !res.by) return false;
  if (res.by === t.owner) return true;
  const g = tourneyGames(t, results).find(x => x.id === matchId);
  return !!g && (res.by === g.a || res.by === g.b);
}
const tourneyName = (t, uid) => ((t.players || []).find(p => p.uid === uid) || {}).name || '？';
