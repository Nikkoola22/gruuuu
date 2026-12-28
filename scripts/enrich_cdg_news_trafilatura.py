#!/usr/bin/env python3
"""
Enrichissement des actualités CDG & CIG (src/data/cdg-news.json) via Trafilatura.

- Passe 1 (locale, sans réseau) : nettoie les résidus RSS/CDATA/HTML et pieds WordPress.
- Passe 2 (réseau concurrent) : extrait titre, date de publication et résumé propre
  pour les articles incomplets (sans résumé > 40 car., sans date valide ou titre cassé).

Usage :
  python scripts/enrich_cdg_news_trafilatura.py [--dry] [--only=DEPT] [--limit=N] [--workers=10] [--timeout=12] [--force]
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

try:
    import trafilatura
    from trafilatura.settings import use_config
except ImportError:
    print(
        "ERREUR : trafilatura n'est pas installé. Lancez : pip install 'trafilatura>=2.0.0'",
        file=sys.stderr,
    )
    sys.exit(1)


ROOT = Path(__file__).resolve().parent.parent
NEWS_PATH = ROOT / "src" / "data" / "cdg-news.json"
USER_AGENT = "Mozilla/5.0 (compatible; ATLAS-VeilleCFDT/1.1; +veille CDG/CIG)"

NON_HTML_EXT_RE = re.compile(
    r"\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|jpe?g|png|webp|gif|svg|mp[34]|avi|mov)(?:$|[?#])",
    re.IGNORECASE,
)
CDATA_RE = re.compile(r"<!\[CDATA\[|\]\]>", re.IGNORECASE)
TAG_RE = re.compile(r"<[^>]+>")
WP_TAIL_RE = re.compile(
    r"(?:\s*(?:The post|L['’]article)\s+.+?(?:appeared first on|est apparu en premier sur|a été publié en premier sur)\s+.*$)",
    re.IGNORECASE,
)
ELLIPSIS_WS_RE = re.compile(r"\s+")
GENERIC_TITLES = {
    "accueil",
    "actualites",
    "actualités",
    "actualite",
    "actualité",
    "erreur",
    "error",
    "404",
    "403",
    "page introuvable",
    "page non trouvee",
    "page non trouvée",
    "forbidden",
    "access denied",
    "not found",
}
DATE_YYYYMMDD_RE = re.compile(r"\b(202[0-9]|2030)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b")


def norm_cmp(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()


def clean_text(raw: str | None) -> str:
    if not raw:
        return ""
    s = html.unescape(str(raw))
    s = CDATA_RE.sub(" ", s)
    s = TAG_RE.sub(" ", s)
    s = WP_TAIL_RE.sub("", s)
    s = html.unescape(s)
    s = ELLIPSIS_WS_RE.sub(" ", s).strip()
    return s


def is_broken_title(title: str | None) -> bool:
    t = (title or "").strip()
    if not t or len(t) < 12:
        return True
    tl = t.lower()
    if "[aucun titre" in tl or tl in GENERIC_TITLES:
        return True
    return False


def is_valid_date_str(value: str | None) -> bool:
    if not value or not isinstance(value, str):
        return False
    v = value.strip()
    if not v:
        return False
    if DATE_YYYYMMDD_RE.fullmatch(v):
        return True
    # Accepter formats RFC 2822 / ISO déjà présents dans cdg-news.json
    for fmt in (
        "%a, %d %b %Y %H:%M:%S %Z",
        "%a, %d %b %Y %H:%M:%S %z",
        "%Y-%m-%dT%H:%M:%S%z",
        "%Y-%m-%dT%H:%M:%SZ",
    ):
        try:
            dt = datetime.strptime(v, fmt)
            return 2020 <= dt.year <= 2030
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
        return 2020 <= dt.year <= 2030
    except ValueError:
        return False


def is_fetchable_html_url(url: str | None) -> bool:
    if not url or not isinstance(url, str):
        return False
    u = url.strip()
    if not (u.startswith("http://") or u.startswith("https://")):
        return False
    if NON_HTML_EXT_RE.search(u):
        return False
    parsed = urlparse(u)
    if not parsed.netloc:
        return False
    return True


def build_summary(raw_text: str, title: str = "", max_len: int = 320) -> str:
    txt = clean_text(raw_text)
    if not txt:
        return ""
    if title:
        nt = norm_cmp(title)
        if nt and norm_cmp(txt[: len(title) + 10]).startswith(nt):
            # Retirer la répétition exacte du titre en tout début de texte
            stripped = txt[len(title) :].lstrip(" :-–—|.,·")
            if len(stripped) >= 40:
                txt = stripped
    if len(txt) <= max_len:
        return txt
    window = txt[:max_len]
    # Préférer une coupure propre sur fin de phrase
    sentence_cuts = [m.end() for m in re.finditer(r"[.!?]\s+", window)]
    if sentence_cuts and sentence_cuts[-1] >= int(max_len * 0.55):
        return window[: sentence_cuts[-1]].strip()
    sp = window.rfind(" ")
    if sp >= int(max_len * 0.6):
        return window[:sp].rstrip(" ,;:-–—") + "…"
    return window.rstrip(" ,;:-–—") + "…"


def doc_get(doc: Any, key: str) -> Any:
    if doc is None:
        return None
    if isinstance(doc, dict):
        return doc.get(key)
    return getattr(doc, key, None)


def fetch_and_extract(url: str, timeout: int) -> dict[str, Any] | None:
    try:
        cfg = use_config()
        cfg.set("DEFAULT", "DOWNLOAD_TIMEOUT", str(timeout))
        cfg.set("DEFAULT", "USER_AGENT", USER_AGENT)
        cfg.set("DEFAULT", "MAX_REDIRECTS", "4")
        downloaded = trafilatura.fetch_url(url, config=cfg)
        if not downloaded:
            return None
        doc = trafilatura.bare_extraction(
            downloaded,
            url=url,
            with_metadata=True,
            include_comments=False,
            include_tables=False,
            favor_precision=True,
        )
        if doc is None:
            return None
        if hasattr(doc, "as_dict") and callable(doc.as_dict):
            data = doc.as_dict()
        elif isinstance(doc, dict):
            data = doc
        else:
            data = {
                "title": doc_get(doc, "title"),
                "date": doc_get(doc, "date"),
                "description": doc_get(doc, "description"),
                "text": doc_get(doc, "text"),
            }
        return data
    except Exception:
        return None


def compute_stats(cdgs: list[dict[str, Any]]) -> dict[str, int]:
    total = 0
    no_desc = 0
    no_date = 0
    bad_title = 0
    cdata_dirty = 0
    for c in cdgs:
        for item in c.get("news", []) or []:
            total += 1
            desc = str(item.get("description") or "")
            if len(desc.strip()) <= 30:
                no_desc += 1
            if not is_valid_date_str(item.get("pubDate")):
                no_date += 1
            if is_broken_title(item.get("title")):
                bad_title += 1
            if "]]>" in desc or "<![CDATA[" in desc or "appeared first on" in desc.lower():
                cdata_dirty += 1
    return {
        "total": total,
        "no_desc": no_desc,
        "no_date": no_date,
        "bad_title": bad_title,
        "cdata_dirty": cdata_dirty,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Enrichit cdg-news.json via Trafilatura")
    parser.add_argument("--dry", action="store_true", help="N'écrit pas le fichier JSON")
    parser.add_argument("--only", default="", help="Filtrer par code département (ex: 92)")
    parser.add_argument("--limit", type=int, default=0, help="Limiter le nombre d'URLs téléchargées")
    parser.add_argument("--workers", type=int, default=10, help="Nombre de threads réseau")
    parser.add_argument("--timeout", type=int, default=12, help="Timeout HTTP en secondes")
    parser.add_argument("--force", action="store_true", help="Re-télécharger même les articles complets")
    args = parser.parse_args()

    t0 = time.monotonic()
    cdgs = json.loads(NEWS_PATH.read_text(encoding="utf-8"))
    before = compute_stats(cdgs)
    cleaned_existing = 0

    # Passe 1 : nettoyage local (sans réseau)
    targets: list[dict[str, Any]] = []
    for entry in cdgs:
        if args.only and str(entry.get("dept", "")).strip() != args.only.strip():
            continue
        for item in entry.get("news", []) or []:
            raw_desc = item.get("description")
            if isinstance(raw_desc, str) and raw_desc:
                cleaned = clean_text(raw_desc)
                if cleaned != raw_desc:
                    cleaned_existing += 1
                if len(cleaned) < 20 or norm_cmp(cleaned) == norm_cmp(item.get("title", "")):
                    item.pop("description", None)
                else:
                    item["description"] = cleaned

            need_title = is_broken_title(item.get("title"))
            need_desc = len(str(item.get("description") or "").strip()) < 40
            need_date = not is_valid_date_str(item.get("pubDate"))
            if (args.force or need_title or need_desc or need_date) and is_fetchable_html_url(
                item.get("link")
            ):
                targets.append(item)

    if args.limit and args.limit > 0:
        targets = targets[: args.limit]

    # Dédupliquer les URLs à télécharger
    unique_urls = list(dict.fromkeys(it["link"] for it in targets))
    print(
        f"Passe 1 : {cleaned_existing} descriptions RSS nettoyées. "
        f"Passe 2 : {len(unique_urls)} URLs HTML à enrichir (workers={args.workers}, timeout={args.timeout}s)…"
    )

    extracted_by_url: dict[str, dict[str, Any] | None] = {}
    ok_fetches = 0
    failed_fetches = 0

    if unique_urls:
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            future_map = {
                pool.submit(fetch_and_extract, url, args.timeout): url for url in unique_urls
            }
            done_count = 0
            for fut in as_completed(future_map):
                url = future_map[fut]
                done_count += 1
                try:
                    data = fut.result()
                except Exception:
                    data = None
                extracted_by_url[url] = data
                if data:
                    ok_fetches += 1
                else:
                    failed_fetches += 1
                if done_count % 50 == 0 or done_count == len(unique_urls):
                    print(
                        f"  ... {done_count}/{len(unique_urls)} URLs traitées (ok={ok_fetches}, échecs={failed_fetches})"
                    )

    updated_titles = 0
    updated_dates = 0
    updated_descs = 0

    for item in targets:
        data = extracted_by_url.get(item.get("link", ""))
        if not data:
            continue

        # 1. Titre (uniquement si cassé/trop court)
        ext_title = clean_text(data.get("title"))
        if is_broken_title(item.get("title")) and len(ext_title) >= 12:
            if ext_title.lower() not in GENERIC_TITLES:
                item["title"] = ext_title[:220]
                updated_titles += 1

        # 2. Date (uniquement si absente ou invalide)
        ext_date = str(data.get("date") or "").strip()
        if not is_valid_date_str(item.get("pubDate")) and ext_date:
            m = DATE_YYYYMMDD_RE.search(ext_date)
            if m:
                item["pubDate"] = m.group(0)
                updated_dates += 1

        # 3. Description / résumé (uniquement si absente ou < 40 car.)
        cur_desc = str(item.get("description") or "").strip()
        if args.force or len(cur_desc) < 40:
            title_ref = str(item.get("title") or "")
            cand_desc = clean_text(data.get("description"))
            if len(cand_desc) >= 50 and norm_cmp(cand_desc) != norm_cmp(title_ref):
                summary = build_summary(cand_desc, title=title_ref, max_len=320)
            else:
                summary = build_summary(str(data.get("text") or ""), title=title_ref, max_len=320)
            if len(summary) >= 40 and norm_cmp(summary) != norm_cmp(title_ref):
                item["description"] = summary
                updated_descs += 1

    after = compute_stats(cdgs)
    elapsed = time.monotonic() - t0

    if not args.dry:
        NEWS_PATH.write_text(json.dumps(cdgs, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("\n=== Bilan Trafilatura (cdg-news.json) ===")
    print(f"Articles total         : {after['total']} (avant={before['total']})")
    print(f"Descriptions nettoyées : {cleaned_existing} (résidus sales restants: {after['cdata_dirty']})")
    print(f"Sans résumé (>30c)     : {before['no_desc']} -> {after['no_desc']} (+{updated_descs} résumés ajoutés)")
    print(f"Sans date valide       : {before['no_date']} -> {after['no_date']} (+{updated_dates} dates ajoutées)")
    print(f"Titres cassés (<12c)   : {before['bad_title']} -> {after['bad_title']} (+{updated_titles} titres réparés)")
    print(f"Téléchargements        : ok={ok_fetches}, échecs={failed_fetches} en {elapsed:.1f}s")
    if args.dry:
        print("Mode --dry : aucune écriture sur disque.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
