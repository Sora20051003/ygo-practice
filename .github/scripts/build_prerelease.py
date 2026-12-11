"""発売前（情報が出ている）のカードの表 data/prerelease-cards.js を作り直す（GitHub Actions で毎日実行）。

カードの値（種類・攻守など）と効果の処理（スクリプト）は EDOPro の発売前のデータ（ProjectIgnis/BabelCDB の prerelease-*.cdb）から。
日本語の名前・読み・効果文は ocg-card.com の収録リストから取る。
  ・収録パックの番号（例：RV02-JP026）と EDOPro の仮の番号（例：100460026 の下3桁）が同じものを対応させる
  ・パックの分からないカード（prerelease-others など）は、発売予定の商品の収録リストから、属性・レベル・種族・攻守が同じカードを探す
EDOPro のデータにもまだ無いカードは、ocg-card.com の収録リストの値と日本語の文だけで足す（効果の処理は無い）。
  ・番号は収録番号（例：PASO-JP010）から決める仮の番号（毎日同じ番号になる）
  ・正式なデータが来て消えたあとも、保存したデッキを名前で置き換えられるよう、PRE_NAMES に「仮の番号 → 名前」を残す
アプリのカードデータ（ygocdb）にもう入っているカード（同じ名前）は入れない。
ただし番号がちがうとき（ygocdb の仮の番号）は、効果の処理に EDOPro の番号のスクリプトを使えるよう PRE_MAP に対応を書く。
中身が変わったときだけファイルを書き換える。
"""
import html
import io
import json
import pathlib
import re
import sqlite3
import tempfile
import urllib.request
import zipfile
import zlib

UA = "Mozilla/5.0 (ygo-practice; daily prerelease card data; github actions)"
OUT = pathlib.Path(__file__).resolve().parents[2] / "data" / "prerelease-cards.js"
API = "https://api.github.com/repos/ProjectIgnis/BabelCDB/contents/"
RAW = "https://raw.githubusercontent.com/ProjectIgnis/BabelCDB/master/"
LIST = "https://ocg-card.com/list/{}/"
LATEST = "https://ocg-card.com/latest/"

ATTR = {1: "地", 2: "水", 4: "炎", 8: "風", 16: "光", 32: "闇", 64: "神"}
RACES = ["戦士族", "魔法使い族", "天使族", "悪魔族", "アンデット族", "機械族", "水族", "炎族", "岩石族", "鳥獣族", "植物族", "昆虫族",
         "雷族", "ドラゴン族", "獣族", "獣戦士族", "恐竜族", "魚族", "海竜族", "爬虫類族", "サイキック族", "幻神獣族", "創造神族",
         "幻竜族", "サイバース族", "幻想魔族"]
TYPE_MONSTER, TYPE_LINK = 0x1, 0x4000000

# ocg-card.com の「種類」の書き方 → カードの種類の値（YGOPro の TYPE_*）
TYPE_SPELL, TYPE_TRAP, TYPE_NORMAL, TYPE_EFFECT = 0x2, 0x4, 0x10, 0x20
MONSTER_KIND = {"通常": 0x10, "効果": 0x20, "融合": 0x40, "儀式": 0x80, "スピリット": 0x200, "ユニオン": 0x400, "デュアル": 0x800,
                "チューナー": 0x1000, "シンクロ": 0x2000, "リバース": 0x200000, "トゥーン": 0x400000, "エクシーズ": 0x800000,
                "ペンデュラム": 0x1000000, "特殊召喚": 0x2000000, "リンク": TYPE_LINK}
SPELL_KIND = {"通常魔法": TYPE_SPELL, "速攻魔法": TYPE_SPELL | 0x10000, "永続魔法": TYPE_SPELL | 0x20000, "装備魔法": TYPE_SPELL | 0x40000,
              "フィールド魔法": TYPE_SPELL | 0x80000, "儀式魔法": TYPE_SPELL | 0x80,
              "通常罠": TYPE_TRAP, "永続罠": TYPE_TRAP | 0x20000, "カウンター罠": TYPE_TRAP | 0x100000}
# リンクマーカーの矢印 → ビット（YGOPro の LINK_MARKER_*）
LINK_ARROW = {"↙": 0x1, "↓": 0x2, "↘": 0x4, "←": 0x8, "→": 0x20, "↖": 0x40, "↑": 0x80, "↗": 0x100}
# ocg-card.com から足すカードの仮の番号の範囲。OCG のカードとして扱われるよう 101000000 未満にし、
# EDOPro の発売前の番号（100 + 商品3桁 + 収録3桁、商品の番号はまだ 900 より小さい）と重ならないところを使う
OCG_PRE_BASE, OCG_PRE_SPAN = 100900000, 100000
NEW_ART = "（新イラスト）"   # 今あるカードの絵違い（新しいカードではない）
# 収録リストから足すカードのカテゴリ（名前に含む言葉 → エンジンのカテゴリの番号）。
# EDOPro がまだ番号を決めていないテーマなので、EDOPro の番号（今は 0x208 まで）と重ならない大きい番号を使う。
# data/pre-scripts/ の自作スクリプトも同じ番号を使う
PRE_SETS = {"ピィニャ": 0xFE0}
# 効果文に書かれたトークン：「名前」（種族・属性・星N・攻／守N）
TOKEN_RE = re.compile(r"「([^「」]+トークン)」（([^・（）]+族)・(.)・星(\d+)・攻／守(\d+)）")
TYPE_TOKEN_MONSTER = 0x4011   # モンスター＋通常＋トークン


def fetch(url, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def strip(s):
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    return html.unescape(s).strip()


# ocg-card.com の収録リスト：番号 → { name, ruby, attr, star, race, atk, def, text }
def parse_list(page):
    out = {}
    rows = re.split(r'<td class="card-number"[^>]*>', page)[1:]
    for row in rows:
        m = re.match(r"\s*([A-Z0-9]+-[A-Z]{2}\d+)\s*</td>", row)
        if not m:
            continue
        num = m.group(1)
        nm = re.search(r'<td class="[^"]*" rowspan="2">(?:<div class="card-ruby">(.*?)</div>)?(.*?)</td>', row, re.S)
        if not nm or num in out:
            continue
        get = lambda cls: (lambda x: strip(x.group(1)) if x else "")(re.search(rf'<td class="{cls}"[^>]*>(.*?)</td>', row, re.S))
        forces = [strip(x) for x in re.findall(r'<td class="card-force"[^>]*>(.*?)</td>', row, re.S)]
        text = re.search(r'<td class="card-text"[^>]*>(.*?)</td>', row, re.S)
        out[num] = {
            "name": re.sub(r"NEW$", "", strip(nm.group(2))).strip(), "ruby": strip(nm.group(1) or ""),   # 「NEW」は新規カードの印
            "attr": get("card-attr"), "star": get("card-star"), "race": get("card-type"),
            "atk": forces[0] if forces else "", "def": forces[1] if len(forces) > 1 else "",
            "text": strip(text.group(1)) if text else "",
        }
    return out


# ocg-card.com の収録リストの1行から、カードの値をすべて読む（EDOPro のデータに無いカードを足すため）
def parse_full(page):
    out = {}
    for row in re.split(r'<td class="card-number"[^>]*>', page)[1:]:
        m = re.match(r"\s*([A-Z0-9]+-[A-Z]{2}\d+)\s*</td>", row)
        nm = re.search(r'<td class="[^"]*" rowspan="2">(?:<div class="card-ruby">(.*?)</div>)?(.*?)</td>', row, re.S)
        if not m or not nm or m.group(1) in out:
            continue
        row = row.split('<div class="ad">')[0]   # 表の後ろ（広告・集計）は読まない
        get = lambda cls: (lambda x: strip(x.group(1)) if x else "")(re.search(rf'<td class="{cls}"[^>]*>(.*?)</td>', row, re.S))
        forces = [strip(x) for x in re.findall(r'<td class="card-force"[^>]*>(.*?)</td>', row, re.S)]
        texts = [strip(x) for x in re.findall(r'<td class="card-text"[^>]*>(.*?)</td>', row, re.S)]
        out[m.group(1)] = {
            "name": re.sub(r"NEW$", "", strip(nm.group(2))).strip(), "ruby": strip(nm.group(1) or ""),
            "category": get("card-category"), "attr": get("card-attr"), "star": get("card-star"), "race": get("card-type"),
            "atk": forces[0] if forces else "", "def": forces[1] if len(forces) > 1 else "",
            "scale": get("card-p-scale"), "link": get("card-link"), "texts": texts,
        }
    return out


def to_int(v):
    return -2 if v == "?" else int(v) if re.fullmatch(r"\d+", v or "") else 0


# 収録リストの1枚 → PRE_CARDS の1行（種類が読めなければ None）
def ocg_card(cid, x, code):
    kinds = x["category"].split("／")
    if len(kinds) == 1 and kinds[0] in SPELL_KIND:
        typ, lv, race, attr, atk, df = SPELL_KIND[kinds[0]], 0, 0, 0, 0, 0
        text = x["texts"][0] if x["texts"] else ""
    elif kinds and all(k in MONSTER_KIND for k in kinds):
        typ = TYPE_MONSTER
        for k in kinds:
            typ |= MONSTER_KIND[k]
        if not typ & (TYPE_NORMAL | TYPE_EFFECT):
            typ |= TYPE_EFFECT
        attr = next((b for b, n in ATTR.items() if n == x["attr"]), 0)
        race = 1 << RACES.index(x["race"]) if x["race"] in RACES else 0
        atk, df = to_int(x["atk"]), to_int(x["def"])
        lv = to_int(x["star"])
        if typ & TYPE_LINK:
            ln = re.search(r"LINK-(\d+)", x["link"])
            lv = int(ln.group(1)) if ln else 0
            df = sum(bit for a, bit in LINK_ARROW.items() if a in x["link"].split("：")[-1])
        text = x["texts"][-1] if x["texts"] else ""
        sc = to_int(x["scale"])
        if typ & 0x1000000 and len(x["texts"]) >= 2:
            lv |= (sc << 24) | (sc << 16)
            head = "モンスター効果" if typ & TYPE_EFFECT else "フレーバーテキスト"
            text = f"【Pスケール：青{sc}／赤{sc}】\n{x['texts'][0]}\n【{head}】\n{text}"
    else:
        return None
    return [cid, typ, lv, race, attr, atk, df, x["name"], x["ruby"], "", text, code.upper(), 0, set_of(x["name"])]


# 名前からカテゴリの番号（無ければ 0）
def set_of(name):
    return next((v for k, v in PRE_SETS.items() if k in name), 0)


# 効果文に書かれたトークン（まだどこにも無いもの）の PRE_CARDS の1行
def token_rows(rows, known, used, by_name):
    out = []
    for r in rows:
        for name, race, attr, lv, force in TOKEN_RE.findall(r[10]):
            key = re.sub(r"\s", "", name)
            if key in known or race not in RACES:
                continue
            cid = by_name.get(key) or ocg_pre_id(name, used)
            used.add(cid)
            known.add(key)
            a = next((b for b, n in ATTR.items() if n == attr), 0)
            out.append([cid, TYPE_TOKEN_MONSTER, int(lv), 1 << RACES.index(race), a, int(force), int(force), name, "", "",
                        f"（{r[7]}などの効果で特殊召喚されるトークン）", r[11], 0, set_of(name)])
    return out


# 収録番号 → 仮の番号（毎日同じになる。重なったら次の番号）
def ocg_pre_id(num, used):
    n = zlib.crc32(num.encode()) % OCG_PRE_SPAN
    while OCG_PRE_BASE + n in used:
        n = (n + 1) % OCG_PRE_SPAN
    return OCG_PRE_BASE + n


SCRIPT = "https://raw.githubusercontent.com/ProjectIgnis/CardScripts/master/pre-release/c{}.lua"


# EDOPro の発売前のスクリプトの1行目（「--日本語の名前」）。日本語でなければ None
def script_name(cid):
    try:
        first = fetch(SCRIPT.format(cid), 30).decode("utf-8", "replace").split("\n", 1)[0]
    except Exception:
        return None
    m = re.match(r"--\s*(.+?)\s*$", first)
    return m.group(1) if m and re.search(r"[^\x00-\x7f]", m.group(1)) else None


def race_ja(race):
    for i, n in enumerate(RACES):
        if race == 1 << i:
            return n
    return ""


def num_ja(v):
    return "?" if v == -2 else str(v)


def main():
    files = [x["name"] for x in json.loads(fetch(API))]
    files = [n for n in files if n.startswith("prerelease-") and n.endswith(".cdb") and "rush" not in n]
    # 発売予定の商品の収録リスト（パックの分からないカードを探すため）
    latest = fetch(LATEST).decode("utf-8", "replace")
    codes = sorted(set(c for c in re.findall(r"ocg-card\.com/latest/([a-z0-9]+)/", latest) if not re.fullmatch(r"\d{4}", c) and c not in ("feed", "page")))
    lists = {}

    def list_of(code):
        if code not in lists:
            try:
                lists[code] = parse_list(fetch(LIST.format(code)).decode("utf-8", "replace"))
            except Exception as e:
                print(f"収録リストを読めませんでした（{code}）：{e}")
                lists[code] = {}
        return lists[code]

    # アプリのカードデータ（ygocdb）：日本語の名前 → 番号
    z = zipfile.ZipFile(io.BytesIO(fetch("https://ygocdb.com/api/v0/cards.zip", 180)))
    ycdb = json.loads(z.read(z.namelist()[0]))
    # 同じカードを見分ける：日本語の名前・英語の名前・新しいカードのモンスターの値（種類・レベル・種族・属性・攻守）
    have, have_en, stats = {}, {}, {}
    for e in ycdb.values():
        if e.get("jp_name"):
            have[re.sub(r"\s", "", e["jp_name"])] = e.get("id")
        if e.get("en_name"):
            have_en[e["en_name"].lower()] = e.get("id")
        d = e.get("data") or {}
        if (e.get("cid") or 0) >= 23000 and d.get("type", 0) & TYPE_MONSTER:
            k = (d.get("type"), d.get("level"), d.get("race"), d.get("attribute"), d.get("atk"), d.get("def"))
            stats.setdefault(k, []).append(e.get("id"))

    cards, pre_map, done = [], {}, set()
    for f in files:
        code = f[len("prerelease-"):-len(".cdb")]
        own = list_of(code) if re.fullmatch(r"[a-z0-9]+", code) and code != "others" else {}
        with tempfile.NamedTemporaryFile(suffix=".cdb", delete=False) as tmp:
            tmp.write(fetch(RAW + f))
            path = tmp.name
        db = sqlite3.connect(path)
        rows = db.execute("select d.id, d.alias, d.type, d.level, d.race, d.attribute, d.atk, d.def, t.name, t.desc "
                          "from datas d join texts t on d.id = t.id").fetchall()
        db.close()
        for cid, alias, typ, lv, race, attr, atk, df, en, desc in rows:
            if alias or cid in done:
                continue   # 絵違い（別の番号の同じカード）は入れない
            done.add(cid)
            ja = None
            # 収録パックの番号で対応させる（EDOPro の仮の番号の下3桁 ＝ パックの中の番号）
            for num, x in own.items():
                if int(re.sub(r"\D", "", num.split("-")[1]) or -1) == cid % 1000:
                    ja = x
                    break
            # パックの分からないカード：発売予定の商品の収録リストから、モンスターの値が同じカードを探す
            if not ja and typ & TYPE_MONSTER:
                key = (ATTR.get(attr, ""), str(lv & 0xFF), race_ja(race), num_ja(atk), "-" if typ & TYPE_LINK else num_ja(df))
                hits = [x for c in codes for x in list_of(c).values()
                        if (x["attr"], x["star"], x["race"], x["atk"], x["def"] if x["def"] else "-") == key]
                if len({h["name"] for h in hits}) == 1:
                    ja = hits[0]
            name = ja["name"] if ja else en
            key = re.sub(r"\s", "", name)
            # アプリのカードデータにもう入っているカード（名前・英語名・新しいカードで値が同じモンスター）は入れない
            same = have.get(key) or have_en.get((en or "").lower())
            # スクリプトの1行目に書いてある日本語の名前でも見分ける（収録リストから日本語の名前が取れなかったカード）
            lua_ja = None
            if not same:
                lua_ja = script_name(cid)
                if lua_ja:
                    same = have.get(re.sub(r"\s", "", lua_ja))
            if not same and not ja and typ & TYPE_MONSTER:   # 日本語の名前が分かったカードは、名前だけで見分ける
                s = stats.get((typ, lv, race, attr, atk, df)) or []
                same = s[0] if len(s) == 1 else None
            if same:
                if same != cid:
                    pre_map[same] = cid   # アプリのデータでは別の仮の番号：効果の処理はこちらの番号のスクリプトを使う
                continue
            if not ja and lua_ja:
                name = lua_ja   # 日本語の名前はスクリプトの1行目から（効果文は英語のまま）
            cards.append([cid, typ, lv, race, attr, atk, df, name, ja["ruby"] if ja else "", en,
                          ja["text"] if ja else desc, code.upper(), 0 if ja else 1])
    # 発売前のデータ（cdb）に入っていないが、スクリプトだけあるカード（発売済みで正式な番号になったカードなど）：
    # スクリプトの1行目の日本語の名前で、アプリのカードデータのカードに対応させる
    try:
        listing = json.loads(fetch("https://api.github.com/repos/ProjectIgnis/CardScripts/contents/pre-release"))
        for x in listing:
            m = re.fullmatch(r"c(\d+)\.lua", x.get("name", ""))
            if not m or int(m.group(1)) in done:
                continue
            cid = int(m.group(1))
            ja_name = script_name(cid)
            same = have.get(re.sub(r"\s", "", ja_name)) if ja_name else None
            if same and same != cid and same not in pre_map:
                pre_map[same] = cid
    except Exception as e:
        print(f"スクリプトの一覧を読めませんでした：{e}")
    # EDOPro のデータにもまだ無いカード：発売予定の商品の収録リストから、値と日本語の文だけで足す
    old = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
    om = re.search(r"const PRE_NAMES = (\{.*?\});", old)
    pre_names = {int(k): v for k, v in json.loads(om.group(1)).items()} if om else {}
    known = set(have) | {re.sub(r"\s", "", c[7]) for c in cards}
    used = {c[0] for c in cards} | set(pre_names)
    by_name = {re.sub(r"\s", "", v): k for k, v in pre_names.items()}   # 前に付けた番号を使い続ける
    added = 0
    for code in codes:
        try:
            full = parse_full(fetch(LIST.format(code)).decode("utf-8", "replace"))
        except Exception as e:
            print(f"収録リストを読めませんでした（{code}）：{e}")
            continue
        for num, x in sorted(full.items()):
            key = re.sub(r"\s", "", x["name"])
            if NEW_ART in x["name"] or key in known:
                continue
            cid = by_name.get(key) or ocg_pre_id(num, used)
            row = ocg_card(cid, x, code)
            if not row:
                print(f"種類を読めませんでした：{num} {x['name']}（{x['category']}）")
                continue
            used.add(cid)
            known.add(key)
            pre_names[cid] = x["name"]
            cards.append(row)
            added += 1
    tokens = token_rows([c for c in cards if c[0] in pre_names], known, used, by_name)
    for t in tokens:
        pre_names[t[0]] = t[7]
    cards += tokens
    print(f"収録リストから足したカード {added}枚・トークン {len(tokens)}種類")
    cards.sort()
    if not cards and not pre_map:
        print("発売前のカードがありませんでした")
    js = (
        "// 発売前（情報が出ている）のカード（GitHub Actions が毎日作り直す .github/scripts/build_prerelease.py。手で書き換えない）\n"
        "// PRE_CARDS：[番号, 種類, レベル, 種族, 属性, 攻撃力, 守備力, 名前, 読み, 英語名, 効果文, 収録（EDOPro のデータの名前）, 日本語が無い(1), カテゴリ（収録リストから足したカードだけ）]\n"
        "// PRE_MAP：アプリのカードデータの仮の番号 → EDOPro の発売前のデータの番号（効果の処理に使う）\n"
        "// PRE_NAMES：収録リストから足したカードの仮の番号 → 名前（正式なデータが来て消えたら、保存したデッキを名前で置き換える）\n"
        f"const PRE_CARDS = {json.dumps(cards, ensure_ascii=False, separators=(',', ':'))};\n"
        f"const PRE_MAP = {json.dumps({str(k): v for k, v in sorted(pre_map.items())}, separators=(',', ':'))};\n"
        f"const PRE_NAMES = {json.dumps({str(k): v for k, v in sorted(pre_names.items())}, ensure_ascii=False, separators=(',', ':'))};\n"
    )
    if old == js:
        print("変更なし")
        return
    OUT.write_text(js, encoding="utf-8")
    print(f"更新しました（発売前のカード {len(cards)}枚・番号の対応 {len(pre_map)}枚）")


if __name__ == "__main__":
    main()
