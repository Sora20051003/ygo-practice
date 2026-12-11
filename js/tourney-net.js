// 大会の通信（対戦と同じ公開の中継サーバー MQTT）。中継サーバーに「残しておくメッセージ」で置くので、あとから開いた人にも届く。
//   <base>/tourney/<大会コード>/info          ：大会の情報（主催者が書く）
//   <base>/tourney/<大会コード>/entry/<uid>   ：参加の申し込み（本人が書く。取り消すと空）
//   <base>/tourney/<大会コード>/result/<試合ID>：試合の結果（その試合の2人か主催者が書く）
// 開始したあとは、各端末が info と result から同じ表を計算するので、主催者がいなくても全自動の大会は進む。
// 中継サーバーは2つ（MQTT_BROKERS）の両方につなぎ、両方に書いて両方を読む。
// 片方につながらない人がいても、もう片方で話が通じるようにするため（人によって違うサーバーにつながると、お互いが見えなくなる）

const TourneyNet = {
  clients: [],      // つながっている中継サーバー
  connecting: null,
  watching: null,   // 今見ている大会コード
  handlers: null,   // { info, entry, result }
  stamps: new Map(),   // 話題 → 一番新しい時刻（2つのサーバーから古い内容が遅れて届いても使わない）
  reported: new Set(),
};
const tourneyTopic = (code, rest) => `${MQTT_BASE}/tourney/${code}/${rest}`;
const TOURNEY_CONNECT_MS = 10000;

// 1つの中継サーバーにつなぐ（だめなら null）
function connectTourneyBroker(url) {
  return new Promise(resolve => {
    const c = mqtt.connect(url, { clientId: 'ygot_' + Math.random().toString(36).slice(2, 12), clean: true, keepalive: 30, reconnectPeriod: 3000, connectTimeout: 9000 });
    const timer = setTimeout(() => { c.end(true); resolve(null); }, TOURNEY_CONNECT_MS);
    c.once('connect', () => {
      clearTimeout(timer);
      c.on('message', onTourneyMessage);
      // つなぎ直したら、見ている大会を読み直す
      c.on('connect', () => { if (TourneyNet.watching) c.subscribe(tourneyTopic(TourneyNet.watching, '#'), { qos: 1 }); });
      TourneyNet.clients.push(c);
      if (TourneyNet.watching) c.subscribe(tourneyTopic(TourneyNet.watching, '#'), { qos: 1 });
      resolve(c);
    });
  });
}
// 両方のサーバーにつなぎ始め、どちらか1つにつながったら先へ進む（もう片方は後からつながれば使う）
function tourneyConnect() {
  if (TourneyNet.clients.some(c => c.connected)) return Promise.resolve();
  if (TourneyNet.connecting) return TourneyNet.connecting;
  TourneyNet.connecting = (async () => {
    if (typeof mqtt === 'undefined') await loadScript(MQTT_URL);
    const tries = MQTT_BROKERS.map(connectTourneyBroker);
    const first = await Promise.any(tries.map(p => p.then(c => c || Promise.reject(new Error('no connection'))))).catch(() => null);
    if (!first) throw new Error('中継サーバーにつながりませんでした');
  })().finally(() => { TourneyNet.connecting = null; });
  return TourneyNet.connecting;
}
const liveClients = () => TourneyNet.clients.filter(c => c.connected);

// つながっているサーバー全部に書く（どれか1つに届けば成功）
async function tourneyPublish(code, rest, obj, retain = true) {
  await tourneyConnect();
  const body = obj == null ? '' : JSON.stringify(obj);
  const sends = liveClients().map(c => new Promise((resolve, reject) => c.publish(tourneyTopic(code, rest), body, { qos: 1, retain }, e => (e ? reject(e) : resolve()))));
  await Promise.any(sends).catch(() => { throw new Error('中継サーバーに書けませんでした'); });
}

// 大会を見る（info・申し込み・結果が届くたびに handlers が呼ばれる）。前に見ていた大会はやめる
async function tourneyWatch(code, handlers) {
  await tourneyConnect();
  for (const c of liveClients()) if (TourneyNet.watching && TourneyNet.watching !== code) c.unsubscribe(tourneyTopic(TourneyNet.watching, '#'));
  TourneyNet.watching = code;
  TourneyNet.handlers = handlers;
  TourneyNet.stamps = new Map();
  await Promise.any(liveClients().map(c => new Promise((resolve, reject) => c.subscribe(tourneyTopic(code, '#'), { qos: 1 }, e => (e ? reject(e) : resolve())))));
}
function tourneyUnwatch() {
  if (TourneyNet.watching) for (const c of liveClients()) c.unsubscribe(tourneyTopic(TourneyNet.watching, '#'));
  TourneyNet.watching = null; TourneyNet.handlers = null;
}

function onTourneyMessage(topic, buf) {
  const h = TourneyNet.handlers, code = TourneyNet.watching;
  if (!h || !code) return;
  const prefix = `${MQTT_BASE}/tourney/${code}/`;
  if (!topic.startsWith(prefix)) return;
  const rest = topic.slice(prefix.length);
  let v = null;
  try { v = buf.length ? JSON.parse(buf.toString()) : null; } catch { return; }
  // 同じ話題で、もう新しい内容を受け取っていれば使わない（片方のサーバーに古い内容が残っていたとき）
  const stamp = v ? v.updatedAt || v.at || 0 : 0;
  if (v && stamp && stamp < (TourneyNet.stamps.get(rest) || 0)) return;
  if (v && stamp) TourneyNet.stamps.set(rest, stamp);
  if (rest === 'info') h.info(v);
  else if (rest.startsWith('entry/')) h.entry(rest.slice(6), v);
  else if (rest.startsWith('result/')) h.result(rest.slice(7), v);
}

// 大会コードがもう使われているか（どれかのサーバーに info が残っていれば使われている）
async function tourneyExists(code) {
  await tourneyConnect();
  const t = tourneyTopic(code, 'info');
  return new Promise(resolve => {
    const clients = liveClients();
    const off = (tp, buf) => { if (tp === t && buf.length) done(true); };
    const done = v => { clearTimeout(timer); for (const c of clients) { c.removeListener('message', off); c.unsubscribe(t); } resolve(v); };
    const timer = setTimeout(() => done(false), 1500);
    for (const c of clients) { c.on('message', off); c.subscribe(t, { qos: 1 }); }
  });
}

// 対戦の部屋から結果を記録する（2人とも同じ内容を書くので、どちらかが先に部屋を出ても記録される）
function tourneyReportFromRoom(r) {
  const tr = r && r.tourney;
  if (!tr) return;
  const key = `${tr.code}/${tr.id}/${tr.attempt || 0}`;
  if (TourneyNet.reported.has(key)) return;
  TourneyNet.reported.add(key);
  const winner = r.match ? r.matchWinner || null : r.winner || null;
  const res = { winner, draw: !winner, score: r.match ? { ...(r.wins || {}) } : null, by: Duel.me.uid, at: Date.now(), attempt: tr.attempt || 0 };
  tourneyPublish(tr.code, 'result/' + tr.id, res).catch(e => { TourneyNet.reported.delete(key); toast('大会の結果を記録できませんでした：' + e.message); });
  Tourney.view = tr.code;   // 部屋を出たら大会の画面に戻る
}
