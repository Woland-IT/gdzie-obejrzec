#!/usr/bin/env python3
"""Buduje statyczny katalog „gdzie obejrzeć” z nieoficjalnego GraphQL JustWatch (kraj PL).
Nie wymaga żadnego klucza API. Wynik: data/index.json + data/d/NNN.json + data/providers.json."""
import json, os, sys, time, re, datetime, urllib.request, urllib.error

API = "https://apis.justwatch.com/graphql"
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data")
CAP = int(os.environ.get("CAP_PER_PROVIDER_TYPE", "1500"))   # maks. tytułów na (dostawca, typ)
GLOBAL_CAP = int(os.environ.get("GLOBAL_CAP", "2500"))       # maks. tytułów w rankingu globalnym na typ
CHUNKS = 128
PAUSE = float(os.environ.get('REQUEST_PAUSE', '0.5'))  # przerwa między stronami wyników
PAGE = 100
MIN_RATIO = 0.7                                              # zabezpieczenie przed „wyczyszczeniem” katalogu
SKIP_PACKAGES = {"cct", "hlo", "mko"}                        # kina – to nie jest „online”
ONLINE = ["FLATRATE", "FREE", "ADS", "RENT", "BUY"]
TCODE = {"FLATRATE": 0, "FREE": 1, "ADS": 2, "RENT": 3, "BUY": 4}
QUALITY = {"SD": 1, "HD": 2, "_4K": 3}
errors = 0

def gql(query, variables=None, tries=8):
    """Zapytanie GraphQL z cierpliwym ponawianiem (JustWatch potrafi zwracać 429 dla wspólnych adresów IP runnerów)."""
    global errors
    body = json.dumps({"query": query, "variables": variables or {}}).encode()
    for i in range(tries):
        wait = min(2 ** i, 20)
        try:
            req = urllib.request.Request(API, data=body, headers={"content-type": "application/json", "user-agent": "Mozilla/5.0 (gdzie-obejrzec catalog builder)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.load(r)
            if d.get("errors") and not d.get("data"):
                raise RuntimeError(str(d["errors"])[:300])
            return d["data"]
        except urllib.error.HTTPError as e:
            if e.code == 429:
                ra = e.headers.get("Retry-After") if e.headers else None
                wait = min(int(ra), 180) if ra and ra.isdigit() else min(30 * (i + 1), 180)
            print(f"  ! HTTP {e.code}; ponawiam za {wait}s", file=sys.stderr, flush=True)
            time.sleep(wait)
        except (urllib.error.URLError, RuntimeError, TimeoutError, ConnectionError, json.JSONDecodeError) as e:
            print(f"  ! błąd zapytania ({e}); ponawiam za {wait}s", file=sys.stderr, flush=True)
            time.sleep(wait)
    errors += 1
    if errors >= 6:
        sys.exit('JustWatch nie odpowiada (za dużo nieudanych zapytań) – przerywam bez zapisu')
    return None

Q_PACKAGES = "query{ packages(country: PL, platform: WEB){ clearName shortName monetizationTypes } }"

Q_TITLES = """query($after:String,$filter:TitleFilter){ popularTitles(country: PL, first: %d, after:$after, sortBy: POPULAR, filter:$filter){
 totalCount pageInfo{endCursor hasNextPage}
 edges{ node{ id objectType
  ... on Show { totalSeasonCount }
  content(country: PL, language: pl){ title originalTitle originalReleaseYear originalReleaseDate fullPath posterUrl shortDescription runtime ageCertification genres{shortName translation(language: pl)} scoring{imdbScore} externalIds{imdbId}}
  offers(country: PL, platform: WEB){ monetizationType presentationType retailPriceValue currency standardWebURL package{shortName} }
 } } } }""" % PAGE

def fetch_list(filt, cap):
    """Zwraca listę węzłów w kolejności popularności (do cap)."""
    out, after = [], None
    while len(out) < cap:
        d = gql(Q_TITLES, {"after": after, "filter": filt})
        if not d: break
        pt = d["popularTitles"]
        out += [e["node"] for e in pt["edges"]]
        if not pt["pageInfo"]["hasNextPage"]: break
        after = pt["pageInfo"]["endCursor"]
        time.sleep(PAUSE)
    return out[:cap]

def write_news(index_path):
    """Mały plik nowości (ostatnie 120 dni, abonament/za darmo) – do PWA, bez całego katalogu."""
    with open(index_path, encoding="utf-8") as f:
        idx = json.load(f)
    try:
        today = datetime.datetime.now(datetime.timezone.utc).astimezone(
            datetime.timezone(datetime.timedelta(hours=1))  # CET; w lecie CEST jest OK z przesunięciem dziennym
        ).date()
    except Exception:
        today = datetime.datetime.now(datetime.timezone.utc).date()
    # dokładniej: Europe/Warsaw, jeśli dostępne
    try:
        from zoneinfo import ZoneInfo
        today = datetime.datetime.now(ZoneInfo("Europe/Warsaw")).date()
    except Exception:
        pass
    recent = today - datetime.timedelta(days=120)
    def ymd(d):
        return d.year * 10000 + d.month * 100 + d.day
    lo, hi = ymd(recent), ymd(today)
    modes = ["sub", "free", "ads", "rent", "buy"]
    provs = idx["providers"]
    items, used = [], set()
    for a in idx["items"]:
        num, title, orig, year, typ, poster, imdb, date, offers = a
        if not date or date < lo or date > hi:
            continue
        if not any((o & 7) <= 2 for o in offers):
            continue
        offs, seen = [], set()
        for o in offers:
            p, t = o >> 3, o & 7
            if t > 2 or p in seen:
                continue
            seen.add(p); used.add(p)
            pr = provs[p]
            offs.append({"id": pr["id"], "name": pr["name"], "mode": modes[t]})
        y, m, d = date // 10000, (date // 100) % 100, date % 100
        items.append({
            "id": ("ts" if typ else "tm") + str(num), "title": title, "orig": orig or "",
            "year": year or 0, "type": "serial" if typ else "film", "poster": poster or 0,
            "imdb": imdb, "date": f"{y:04d}-{m:02d}-{d:02d}", "offers": offs,
        })
    news_path = os.path.join(os.path.dirname(index_path), "new.json")
    payload = {
        "updated": idx.get("updated"), "source": "JustWatch", "window_days": 120,
        "from": recent.isoformat(), "to": today.isoformat(), "count": len(items),
        "providers": [provs[i] for i in sorted(used)], "items": items,
    }
    with open(news_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Nowości: {len(items)} tytułów → {news_path}")
    meta_path = os.path.join(os.path.dirname(index_path), "providers.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump({"updated": idx.get("updated"), "chunks": idx.get("chunks"), "providers": idx["providers"]}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Dostawcy: {len(idx['providers'])} → {meta_path}")


def main():
    pk = gql(Q_PACKAGES)
    if not pk: sys.exit("Nie udało się pobrać listy dostawców z JustWatch")
    packages = [p for p in pk["packages"] if p["shortName"] not in SKIP_PACKAGES]
    names = {p["shortName"]: p["clearName"] for p in packages}
    nodes, order = {}, {}          # id -> node ; id -> najlepsza pozycja per dostawca
    glob = {}                      # id -> pozycja w rankingu globalnym
    for otype in ("MOVIE", "SHOW"):
        lst = fetch_list({"objectTypes": [otype], "monetizationTypes": ONLINE}, GLOBAL_CAP)
        print(f"global {otype}: {len(lst)}", flush=True)
        for i, n in enumerate(lst):
            glob.setdefault(n["id"], i); nodes.setdefault(n["id"], n)
    for p in packages:
        for otype in ("MOVIE", "SHOW"):
            lst = fetch_list({"objectTypes": [otype], "packages": [p["shortName"]]}, CAP)
            if not lst: continue
            print(f"{p['shortName']:4} {otype:5} {len(lst):5}", flush=True)
            for i, n in enumerate(lst):
                nodes.setdefault(n["id"], n)
                if n["id"] not in order or i < order[n["id"]]: order[n["id"]] = i
    if errors > 10: sys.exit(f"Za dużo błędów zapytań ({errors}) – przerywam bez zapisu")

    # --- normalizacja ---
    used = {}   # shortName -> indeks
    items = []
    for id_, n in nodes.items():
        c = n.get("content") or {}
        if not c.get("title"): continue
        best = {}   # (pkg, typ) -> (cena, jakość, url)
        for o in n.get("offers") or []:
            if o["package"]["shortName"] in SKIP_PACKAGES or o["monetizationType"] not in TCODE: continue
            if o["package"]["shortName"] not in names: continue
            k = (o["package"]["shortName"], o["monetizationType"])
            price = o.get("retailPriceValue")
            q = QUALITY.get(o.get("presentationType"), 0)
            cur = best.get(k)
            cand = [price, q, o.get("standardWebURL") or "", o.get("presentationType")]
            if cur is None:
                best[k] = cand
            else:
                # tańsza oferta wygrywa; gdy ta sama – lepsza jakość/URL
                if (price is not None and (cur[0] is None or price < cur[0])): best[k] = cand
                elif price == cur[0] and q > cur[1]: best[k] = cand
                if not best[k][2] and cand[2]: best[k][2] = cand[2]
        if not best: continue
        offers = []
        for (pkg, mt), v in best.items():
            if pkg not in used: used[pkg] = len(used)
            offers.append([used[pkg], TCODE[mt], v[0], v[2]])
        offers.sort(key=lambda o: (o[1], o[0]))
        poster = ""
        m = re.match(r"^/poster/(\d+)/", c.get("posterUrl") or "")
        if m: poster = m.group(1)   # sam numer – slug w adresie obrazka jest ignorowany przez CDN
        rank = glob.get(id_, GLOBAL_CAP + order.get(id_, CAP))
        date = (c.get("originalReleaseDate") or "").replace("-", "")
        items.append(dict(
            id=id_, t=0 if n["objectType"] == "MOVIE" else 1, title=c["title"], orig=c.get("originalTitle") or "",
            year=c.get("originalReleaseYear") or 0, date=int(date) if date.isdigit() else 0, poster=poster,
            imdb=(c.get("scoring") or {}).get("imdbScore"), rank=rank, offers=offers,
            path=c.get("fullPath") or "", desc=(c.get("shortDescription") or "").strip(), runtime=c.get("runtime"),
            age=c.get("ageCertification"), seasons=n.get("totalSeasonCount"),
            genres=[g.get("translation") or g["shortName"] for g in c.get("genres") or []], imdbId=(c.get("externalIds") or {}).get("imdbId")))
    items.sort(key=lambda x: (x["rank"], x["title"]))

    # --- zabezpieczenie ---
    idx_path = os.path.join(DATA, "index.json")
    if os.path.exists(idx_path):
        try:
            old = json.load(open(idx_path, encoding="utf-8"))["count"]
            if len(items) < old * MIN_RATIO:
                sys.exit(f"Nowy katalog ({len(items)}) jest znacznie mniejszy niż poprzedni ({old}) – nie nadpisuję")
        except Exception: pass
    if len(items) < 2000: sys.exit(f"Za mało tytułów ({len(items)}) – nie zapisuję")

    # --- zapis ---
    provs = [None] * len(used)
    for pkg, i in used.items():
        provs[i] = {"id": pkg, "name": names[pkg]}
    chunks = {}
    index_items = []
    for it in items:
        try: num = int(it["id"][2:])
        except ValueError: num = abs(hash(it["id"]))
        ch = num % CHUNKS
        det = {"path": it["path"], "desc": it["desc"], "runtime": it["runtime"], "age": it["age"],
               "seasons": it["seasons"], "genres": it["genres"], "imdbId": it["imdbId"], "offers": it["offers"]}
        chunks.setdefault(ch, {})[it["id"]] = {k: v for k, v in det.items() if v not in (None, "", [])}
        summary = sorted({o[0] * 8 + o[1] for o in it["offers"]})
        index_items.append([num, it["title"], it["orig"] if it["orig"] != it["title"] else "", it["year"], it["t"],
                            int(it["poster"]) if it["poster"] else 0, it["imdb"], it["date"], summary])
    os.makedirs(os.path.join(DATA, "d"), exist_ok=True)
    for f in os.listdir(os.path.join(DATA, "d")):
        os.remove(os.path.join(DATA, "d", f))
    for ch, d in chunks.items():
        with open(os.path.join(DATA, "d", f"{ch:03d}.json"), "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    now = datetime.datetime.now(datetime.timezone.utc)
    stats = {}
    for it in items:
        for pi in {o[0] for o in it["offers"]}:
            s = stats.setdefault(provs[pi]["id"], {"name": provs[pi]["name"], "movies": 0, "shows": 0})
            s["movies" if it["t"] == 0 else "shows"] += 1
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump({"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "count": len(items), "source": "JustWatch",
                   "providers": provs, "chunks": CHUNKS, "fields": ["num", "title", "orig", "year", "type", "poster", "imdb", "date", "offers"],
                   "items": index_items}, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(DATA, "stats.json"), "w", encoding="utf-8") as f:
        json.dump({"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "count": len(items), "per_provider": dict(sorted(stats.items(), key=lambda kv: -(kv[1]["movies"] + kv[1]["shows"])))}, f, ensure_ascii=False, indent=1)
    print(f"OK: {len(items)} tytułów, {len(provs)} dostawców, {len(chunks)} paczek szczegółów")
    write_news(idx_path)

if __name__ == "__main__":
    main()
