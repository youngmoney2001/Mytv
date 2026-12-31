#!/usr/bin/env python3
"""
Build the bundled channel datasets for Yazzy TV from the iptv-org/iptv streams.

Source: https://github.com/iptv-org/iptv  (streams/*.m3u)
Usage:
    python3 scripts/build-channels-data.py /path/to/iptv/streams src/data

Outputs:
    src/data/sports.json  - channels identified as sport, with a `cat` (discipline)
    src/data/tv.json      - free general-interest TV channels from iptv-org

iptv-org supplies the free TV and sport catalogues. Paid TV/media still require
the user's own Fluxora/Xtream account or M3U playlist.

The generated file is committed so the app works offline / without CORS issues.
Re-run this script occasionally to refresh the streams. Existing logo URLs are
preserved when the same channel names are regenerated.
"""
import glob
import json
import os
import re
import sys
import unicodedata

# ---------------------------------------------------------------- patterns ---
SPORT_PATTERNS = [
    r"\bsports?\b", r"\bsport\d", r"\bsport\s?tv\b", r"\bsportdigital\b", r"\bsportstribal\b",
    r"\bsportskanalen\b", r"\bsportytv\b", r"\bsportplus\b", r"\bsportiva\b", r"\bsporten\b",
    r"\bsporti\b", r"\bsport\s?total\b", r"\bsport\s?extra\b", r"\bsport\s?xtra\b", r"\bsports\s?xtra\b",
    r"\bsport\s?news\b", r"\bsports\s?news\b", r"\bsport\s?fishing\b", r"\bsport\s?first\b",
    r"\bsports\s?first\b", r"\bsport\s?now\b", r"\bsports\s?now\b", r"\bsport\s?bureau\b",
    r"\bsports\s?bureau\b", r"\bsport\s?klan\b", r"\bsportsgrid\b", r"\bsports24\b", r"\bsports\s?24\b",
    r"\bsports18\b", r"\bsport\s?max\b", r"\bs\s?sport\b", r"\bs-sport\b", r"\bsuno\s?sports\b",
    r"\bsupersport\b", r"\bstar\s?sports?\b", r"\bptv\s?sports\b", r"\bary\s?sports\b",
    r"\bten\s?sports\b", r"\bsony\s?sports?\b", r"\bsony\s?ten\b", r"\bgeo\s?super\b",
    r"\bespn\b", r"\bbein\b", r"\bdazn\b", r"\bnba\b", r"\bnfl\b", r"\bnhl\b", r"\bmlb\b",
    r"\bufc\b", r"\bwwe\b", r"\btna\b", r"\baew\b", r"\bpfl\b", r"\bmma\b", r"\bbellator\b",
    r"\bfight", r"\bboxing\b", r"\bboxeo\b", r"\bwrestling\b", r"\bsnooker\b", r"\bbilliards\b",
    r"\bdarts\b", r"\bchess\b", r"\bpoker\b", r"\beurosport\b", r"\btsn\b", r"\bsportsnet\b",
    r"\bziggo\s?sport", r"\barena\s?sport", r"\bv\s?sport\b", r"\bviasat\s?sport",
    r"\bcanal\+\s?sport", r"\brmc\s?sport", r"\bmcs\s?sport", r"\bmultisport\b", r"\bgolazo\b",
    r"\btudn\b", r"\btyc\s?sports?\b", r"\bdeporte", r"\bdeportes\b", r"\besporte", r"\besport3\b",
    r"\besport\b", r"\bmotor", r"\bformula\s?1\b", r"\bf1\b", r"\bracing\b", r"\brace\s?tv\b",
    r"\bfloracing\b", r"\bgolf\b", r"\btennis\b", r"\bcricket\b", r"\brugby\b", r"\bcbs\s?sports?\b",
    r"\bnbc\s?sports?\b", r"\bfox\s?sports?\b", r"\bacc\s?network\b", r"\baccn\b", r"\bbig\s?ten\b",
    r"\bbig\s?12\b", r"\bsec\s?network\b", r"\bpac-?12\b", r"\blonghorn\b", r"\bstadium\b",
    r"\bsoccer\b", r"\bfootball\b", r"\bfutbol\b", r"\bfutebol\b", r"\bcalcio\b", r"\bsolocalcio\b", r"\bbundesliga\b",
    r"\bmatch!\s+(?:premier|strana|ultra)\b",
    r"\bpremier\s+(?:league|sports?|football)\b", r"\bligue\s?1\b", r"\bserie\s?a\b", r"\beredivisie\b", r"\bla\s?liga\b",
    r"\blaliga\b", r"\bchampions?\s+league\b", r"\bolympique\b", r"\bfifa\b", r"\buefa\b", r"\bconmebol\b",
    r"\bwimbledon\b", r"\btour\s?de\s?france\b", r"\bdakar\b", r"\bsurf\b", r"\bskate\b",
    r"\bsnowboard\b", r"\bski\b", r"\bfitness\b", r"\bgymnastic\b", r"\bvolley\b", r"\bbasket\b",
    r"\bhandball\b", r"\bhockey\b", r"\bbaseball\b", r"\bsoftball\b", r"\blacrosse\b",
    r"\bredzone\b", r"\bgolf\s?channel\b", r"\btennis\s?channel\b", r"\bmotorsport\b",
    r"\bmoto\s?gp\b", r"\bwsbk\b", r"\bsuperbike\b", r"\brally\b", r"\bextreme\s?sports?\b",
    r"\bfite\b", r"\btvc\s?sports?\b", r"\bwillow\s?sports?\b", r"\ba\s?sports\b",
    r"\bwin\s?sports?\b", r"\bdirectv\s?sports?\b", r"\btnt\s?sports?\b", r"\bespn\s?premium\b",
    r"\bgol\s?tv\b", r"\bbarca\s?tv\b", r"\breal\s?madrid\s?tv\b", r"\bman\s?city\b",
    r"\bliverpool\s?fc\b", r"\bchelsea\s?tv\b", r"\barsenal\s?tv\b", r"\bspurs\s?tv\b",
    r"\bbayern\b", r"\bpsg\s?tv\b", r"\bjuventus\s?tv\b", r"\bac\s?milan\b", r"\binter\s?milan\b",
    r"\bas\s?roma\b", r"\bmls\b", r"\bnwsl\b", r"\blibertadores\b", r"\bsudamericana\b",
    r"\bmlb\s?network\b", r"\bnba\s?tv\b", r"\bnfl\s?network\b", r"\bnhl\s?network\b",
    r"\btsn\s?the\s?ocho\b", r"\bmsg\s?sports\b", r"\bmsg\s?sportszone\b", r"\bmsg\s?network\b",
    r"\bstrongman\b", r"\bcricket\s?gold\b", r"\bcaccia\b", r"\bpesca\b", r"\btrt\s?spor\b",
    r"\btivibu\s?spor\b", r"\bntv\s?spor\b", r"\bworld\s?poker\b", r"\bpokergo\b",
]

NON_SPORT_PATTERNS = [
    r"\bstingray\b", r"\banthems?\b", r"\bchef\s+champion\b", r"\bgolden\s+premier\b",
    r"\bchampion\s+tv\b", r"\bcuriosity\s+motores?\b",
]

DISCIPLINES = [
    ("combat", r"ufc|wwe|boxing|boxeo|fight|mma\b|aew\b|tna\b|pfl\b|bellator|wrestling|strongman"),
    ("football", r"football|soccer|calcio|futebol|futbol|bundesliga|premier\s+(?:league|football)|solocalcio|ligue|laliga|la\s?liga|serie\s?a|eredivisie|champions?\s+league|uefa|conmebol|copa|libertadores|sudamericana|mls|nwsl|olympique|ligues?|liga|barclays|super\s?liga|ekstraklasa|ligapro|lfl"),
    ("tennis", r"tennis|wimbledon|atp|wta"),
    ("golf", r"golf"),
    ("motorsport", r"motor|formula|f1\b|racing|race\s?tv|floracing|moto\s?gp|wsbk|superbike|rally|dakar|nascar|indy"),
    ("americain", r"\bnba\b|\bnfl\b|\bnhl\b|\bmlb\b|ncaa|acc\s?network|accn|big\s?ten|big\s?12|sec\s?network|pac-?12|longhorn|redzone|msg\s?sports|msg\s?network"),
    ("cricket-rugby", r"cricket|rugby|willow"),
    ("sport-mecanique", r"moto|auto|kv?art|kart|drift"),
]

# Catégories pour la TV gratuite. Les flux restent ceux du dépôt iptv-org.
TV_PATTERNS = [
    ("news", [r"\bnews\b", r"\bbbc\b", r"\bcnn\b", r"\bfox\s?news\b", r"\bsky\s?news\b", r"al\s?jazeera", r"france\s?24", r"euronews", r"\bcnbc\b", r"bloomberg", r"\blci\b", r"\bbfm\b"]),
    ("kids", [r"\bkids\b", r"toon", r"gulli", r"piwi", r"teletoon", r"boing\b", r"tiiji", r"disney", r"nickelodeon", r"cartoon", r"boomerang", r"cbeebies", r"mangas?\b", r"anime"]),
    ("cinema", [r"cinema", r"\bmovies?\b", r"films?\b", r"\bhbo\b", r"showtime", r"starz", r"paramount\s?movie", r"polar\b", r"action\b"]),
    ("documentaire", [r"discovery", r"history", r"national\s?geographic", r"nat\s?geo", r"animal\s?planet", r"science", r"travel", r"planete", r"\barte\b", r"document", r"investigation"]),
    ("musique", [r"music", r"\bmtv\b", r"trace", r"\bnrj\b", r"\bmcm\b", r"stingray", r"qello", r"vevo", r"radio\b", r"m6\s?music"]),
    ("divertissement", [r"\bbc\b", r"\bnbc\b", r"\bcbs\b", r"\bfox\b", r"\bcw\b", r"\btnt\b", r"\btbs\b", r"\busa\b", r"\bfx\b", r"bravo", r"comedy", r"amc\b", r"paramount", r"\bseries?\b", r"novelas", r"telenovela", r"\btf1\b", r"\bm6\b", r"divertissement"]),
]

def norm(s):
    s = unicodedata.normalize("NFKD", s)
    s = s.encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().lower()


def clean_name(raw):
    name = raw.split(",")[-1].strip()
    name = re.sub(r"\s*\(\d+p\)\s*$", "", name)
    name = re.sub(r"\s*\[[^\]]*\]\s*$", "", name)
    name = re.sub(r"\s*\(.*?\)\s*", "", name)
    return name.strip()


def parse(fn):
    base = os.path.basename(fn).split(".")[0].split("_")[0]
    out, cur = [], None
    with open(fn, encoding="utf-8", errors="ignore") as fh:
        for line in fh:
            line = line.strip()
            if line.startswith("#EXTINF"):
                m = re.search(r",(.*)$", line)
                cur = {"name": clean_name(m.group(1)) if m else "", "url": "", "logo": "", "tvg": "", "country": base}
                ml = re.search(r'tvg-logo="([^"]*)"', line)
                if ml:
                    cur["logo"] = ml.group(1)
                mt = re.search(r'tvg-id="([^"]*)"', line)
                if mt:
                    cur["tvg"] = mt.group(1)
            elif line and not line.startswith("#") and cur is not None:
                cur["url"] = line
                out.append(cur)
                cur = None
    return out


def any_match(patterns, text):
    return any(re.search(p, text) for p in patterns)


def discipline(text):
    for label, pat in DISCIPLINES:
        if re.search(pat, text):
            return label
    return "autres"


def tv_category(text):
    for label, patterns in TV_PATTERNS:
        if any_match(patterns, text):
            return label
    return None


def load_existing_logos(out_dir):
    """Keep enriched logo URLs when refreshing the same bundled channels."""
    preserved = {}
    for filename in ("sports.json", "tv.json"):
        path = os.path.join(out_dir, filename)
        if not os.path.exists(path):
            continue
        try:
            with open(path, encoding="utf-8") as handle:
                items = json.load(handle)
        except (OSError, ValueError):
            continue
        for item in items:
            if item.get("logo"):
                key = (norm(item.get("name", "")), item.get("country", "").lower())
                preserved[key] = item["logo"]
    return preserved


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    streams_dir, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)

    channels = []
    for fn in sorted(glob.glob(os.path.join(streams_dir, "*.m3u"))):
        channels.extend(parse(fn))

    seen = set()
    unique = []
    for c in channels:
        key = (norm(c["name"]), c["country"])
        if not c["name"] or not c["url"] or key in seen:
            continue
        seen.add(key)
        unique.append(c)

    sports, tv = [], []
    preserved_logos = load_existing_logos(out_dir)
    for c in unique:
        n = norm(c["name"])
        if any_match(NON_SPORT_PATTERNS, n):
            continue
        base = {
            "name": c["name"], "url": c["url"], "country": c["country"],
            "logo": c["logo"] or preserved_logos.get((norm(c["name"]), c["country"].lower()), ""),
            "tvgId": c["tvg"], "source": "iptv-org",
        }
        if any_match(SPORT_PATTERNS, n):
            sports.append({**base, "cat": discipline(n)})
        else:
            category = tv_category(n)
            if category:
                tv.append({**base, "cat": category})

    sports.sort(key=lambda c: (c["country"], c["name"]))
    tv.sort(key=lambda c: (c["cat"], c["country"], c["name"]))
    with open(os.path.join(out_dir, "sports.json"), "w", encoding="utf-8") as output:
        json.dump(sports, output, ensure_ascii=False, indent=0)
    with open(os.path.join(out_dir, "tv.json"), "w", encoding="utf-8") as output:
        json.dump(tv, output, ensure_ascii=False, indent=0)

    print(f"unique channels : {len(unique)}")
    print(f"sports          : {len(sports)}")
    print(f"tv              : {len(tv)}")
    from collections import Counter
    print("sports by cat   :", Counter(c["cat"] for c in sports).most_common())
    print("tv by cat       :", Counter(c["cat"] for c in tv).most_common())


if __name__ == "__main__":
    main()
