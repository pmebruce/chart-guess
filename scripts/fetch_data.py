#!/usr/bin/env python3
"""Download daily OHLCV history and write gzipped JSON for the static site.

Primary source: Yahoo Finance chart API (query2.finance.yahoo.com).
Fallbacks: FinMind (TaiwanStockPrice / USStockPrice), then TWSE STOCK_DAY for Taiwan.
Prices are split/dividend adjusted when the source provides an adjusted close.
"""

from __future__ import annotations

import gzip
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from http.cookiejar import CookieJar
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UNIVERSE_PATH = Path(__file__).resolve().parent / "universe.json"
DATA_DIR = ROOT / "data"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)
START = date(2014, 1, 1)
MIN_BARS = 180


class FetchError(RuntimeError):
    pass


def http_get(url: str, opener: urllib.request.OpenerDirector, timeout: int = 40) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "application/json,text/plain,*/*",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    with opener.open(req, timeout=timeout) as resp:
        return resp.read()


def yahoo_opener() -> urllib.request.OpenerDirector:
    jar = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    try:
        http_get("https://fc.yahoo.com", opener, timeout=20)
    except Exception:
        pass
    return opener


def round_px(value: float) -> float:
    if value >= 100:
        return round(value, 2)
    if value >= 1:
        return round(value, 3)
    return round(value, 4)


def clean_bars(rows: list[dict]) -> list[dict]:
    out = []
    seen = set()
    for row in rows:
        day = row["t"]
        if day in seen:
            continue
        o, h, l, c = row["o"], row["h"], row["l"], row["c"]
        v = row["v"]
        if None in (o, h, l, c):
            continue
        if not all(math.isfinite(x) for x in (o, h, l, c)):
            continue
        if c <= 0 or h <= 0 or l <= 0 or o <= 0:
            continue
        if v is None or not math.isfinite(v) or v < 0:
            v = 0
        # Yahoo sometimes inserts zero-volume filler bars on holidays.
        if v == 0:
            continue
        high = max(h, o, c)
        low = min(l, o, c)
        seen.add(day)
        out.append(
            {
                "t": day,
                "o": round_px(o),
                "h": round_px(high),
                "l": round_px(low),
                "c": round_px(c),
                "v": int(round(v)),
            }
        )
    out.sort(key=lambda r: r["t"])
    return out


def adjust_ohlc(o, h, l, c, adj):
    if adj is None or c in (None, 0) or not math.isfinite(adj) or adj <= 0:
        return o, h, l, c, 1.0
    factor = adj / c
    if not math.isfinite(factor) or factor <= 0:
        return o, h, l, c, 1.0
    return o * factor, h * factor, l * factor, adj, factor


def fetch_yahoo(stock: dict, opener: urllib.request.OpenerDirector) -> list[dict]:
    period1 = int(datetime(START.year, START.month, START.day, tzinfo=timezone.utc).timestamp())
    period2 = int(time.time()) + 86400
    symbol = urllib.parse.quote(stock["yahoo"])
    url = (
        "https://query2.finance.yahoo.com/v8/finance/chart/"
        f"{symbol}?interval=1d&period1={period1}&period2={period2}"
        "&events=div%2Csplit&includeAdjustedClose=true"
    )
    last_err = None
    for attempt in range(5):
        try:
            raw = http_get(url, opener)
            payload = json.loads(raw.decode("utf-8"))
            result = (payload.get("chart") or {}).get("result") or []
            if not result:
                err = (payload.get("chart") or {}).get("error")
                raise FetchError(f"Yahoo empty result for {stock['yahoo']}: {err}")
            block = result[0]
            meta = block.get("meta") or {}
            offset = int(meta.get("gmtoffset") or 0)
            tz = timezone(timedelta(seconds=offset))
            ts = block.get("timestamp") or []
            quote = ((block.get("indicators") or {}).get("quote") or [{}])[0]
            adj_block = ((block.get("indicators") or {}).get("adjclose") or [{}])
            adj = (adj_block[0] or {}).get("adjclose") if adj_block else None
            rows = []
            for i, stamp in enumerate(ts):
                day = datetime.fromtimestamp(stamp, tz).date().isoformat()
                o = (quote.get("open") or [None])[i]
                h = (quote.get("high") or [None])[i]
                l = (quote.get("low") or [None])[i]
                c = (quote.get("close") or [None])[i]
                v = (quote.get("volume") or [None])[i]
                a = adj[i] if adj and i < len(adj) else None
                if None in (o, h, l, c):
                    continue
                o, h, l, c, factor = adjust_ohlc(o, h, l, c, a)
                if factor != 1.0 and v:
                    v = v / factor
                rows.append({"t": day, "o": o, "h": h, "l": l, "c": c, "v": v or 0})
            bars = clean_bars(rows)
            if len(bars) < MIN_BARS:
                raise FetchError(f"Yahoo too few bars for {stock['yahoo']}: {len(bars)}")
            return bars
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            wait = 2.5 * (attempt + 1)
            if isinstance(exc, urllib.error.HTTPError) and exc.code == 429:
                wait = 8 * (attempt + 1)
            print(f"  Yahoo retry {attempt + 1} {stock['yahoo']}: {exc}", flush=True)
            time.sleep(wait)
    raise FetchError(f"Yahoo failed for {stock['yahoo']}: {last_err}")


def fetch_finmind(stock: dict, opener: urllib.request.OpenerDirector) -> list[dict]:
    if stock["market"] == "TW":
        dataset = "TaiwanStockPrice"
    else:
        dataset = "USStockPrice"
    params = urllib.parse.urlencode(
        {
            "dataset": dataset,
            "data_id": stock["id"],
            "start_date": START.isoformat(),
            "end_date": date.today().isoformat(),
        }
    )
    url = f"https://api.finmindtrade.com/api/v4/data?{params}"
    raw = http_get(url, opener)
    payload = json.loads(raw.decode("utf-8"))
    if payload.get("status") != 200:
        raise FetchError(f"FinMind error for {stock['id']}: {payload.get('msg')}")
    rows = []
    for item in payload.get("data") or []:
        if stock["market"] == "TW":
            o, h, l, c = item.get("open"), item.get("max"), item.get("min"), item.get("close")
            v = item.get("Trading_Volume") or 0
            adj = None
        else:
            o, h, l, c = item.get("Open"), item.get("High"), item.get("Low"), item.get("Close")
            v = item.get("Volume") or 0
            adj = item.get("Adj_Close")
        if None in (o, h, l, c):
            continue
        o, h, l, c, factor = adjust_ohlc(float(o), float(h), float(l), float(c), None if adj is None else float(adj))
        if factor != 1.0 and v:
            v = float(v) / factor
        rows.append({"t": item["date"], "o": o, "h": h, "l": l, "c": c, "v": v})
    bars = clean_bars(rows)
    if stock["market"] == "TW":
        bars = back_adjust_splits(bars)
    if len(bars) < MIN_BARS:
        raise FetchError(f"FinMind too few bars for {stock['id']}: {len(bars)}")
    return bars


def back_adjust_splits(bars: list[dict]) -> list[dict]:
    """Back-adjust obvious split gaps when only unadjusted Taiwan prices exist."""
    if len(bars) < 2:
        return bars
    factors = [1.0] * len(bars)
    running = 1.0
    for i in range(len(bars) - 1, 0, -1):
        prev = bars[i - 1]["c"]
        cur = bars[i]["c"]
        if prev > 0 and cur > 0:
            ratio = cur / prev
            split = None
            for n in (2, 3, 4, 5, 8, 10):
                if abs(ratio - 1 / n) < 0.08:
                    split = 1 / n
                    break
                if abs(ratio - n) < 0.08 * n:
                    split = float(n)
                    break
            if split:
                running *= split
        factors[i - 1] = running
    if all(abs(f - 1.0) < 1e-9 for f in factors):
        return bars
    out = []
    for bar, factor in zip(bars, factors):
        out.append(
            {
                "t": bar["t"],
                "o": round_px(bar["o"] * factor),
                "h": round_px(bar["h"] * factor),
                "l": round_px(bar["l"] * factor),
                "c": round_px(bar["c"] * factor),
                "v": int(round(bar["v"] / factor)) if factor else bar["v"],
            }
        )
    return out


def roc_to_iso(text: str) -> str:
    # 113/12/02 -> 2024-12-02
    parts = text.strip().split("/")
    year = int(parts[0]) + 1911
    return f"{year:04d}-{int(parts[1]):02d}-{int(parts[2]):02d}"


def parse_twse_number(text: str) -> float | None:
    cleaned = str(text).replace(",", "").replace("--", "").strip()
    if not cleaned:
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def fetch_twse(stock: dict, opener: urllib.request.OpenerDirector) -> list[dict]:
    if stock["market"] != "TW":
        raise FetchError("TWSE fallback is Taiwan-only")
    rows = []
    cursor = date(START.year, START.month, 1)
    today = date.today()
    while cursor <= today:
        params = urllib.parse.urlencode(
            {
                "response": "json",
                "date": cursor.strftime("%Y%m%d"),
                "stockNo": stock["id"],
            }
        )
        url = f"https://www.twse.com.tw/exchangeReport/STOCK_DAY?{params}"
        try:
            raw = http_get(url, opener, timeout=30)
            payload = json.loads(raw.decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            print(f"  TWSE {stock['id']} {cursor}: {exc}", flush=True)
            time.sleep(1.2)
            cursor = (cursor.replace(day=28) + timedelta(days=8)).replace(day=1)
            continue
        for item in payload.get("data") or []:
            try:
                day = roc_to_iso(item[0])
            except Exception:
                continue
            o = parse_twse_number(item[3])
            h = parse_twse_number(item[4])
            l = parse_twse_number(item[5])
            c = parse_twse_number(item[6])
            v = parse_twse_number(item[1]) or 0
            if None in (o, h, l, c):
                continue
            rows.append({"t": day, "o": o, "h": h, "l": l, "c": c, "v": v})
        time.sleep(0.35)
        cursor = (cursor.replace(day=28) + timedelta(days=8)).replace(day=1)
    bars = back_adjust_splits(clean_bars(rows))
    if len(bars) < MIN_BARS:
        raise FetchError(f"TWSE too few bars for {stock['id']}: {len(bars)}")
    return bars


def trim_collapsed_tail(bars: list[dict]) -> list[dict]:
    """Drop post-collapse penny quotes so a failed name stays usable as history."""
    if len(bars) < MIN_BARS:
        return bars
    peak = max(bar["c"] for bar in bars)
    if peak < 5 or bars[-1]["c"] >= 1:
        return bars
    last_good = None
    for i, bar in enumerate(bars):
        if bar["c"] >= 1:
            last_good = i
    if last_good is None:
        return bars
    trimmed = bars[: last_good + 1]
    return trimmed if len(trimmed) >= MIN_BARS else bars


def write_stock(stock: dict, bars: list[dict], source: str) -> dict:
    payload = {
        "id": stock["id"],
        "yahoo": stock["yahoo"],
        "name": stock["name"],
        "market": stock["market"],
        "currency": stock["currency"],
        "source": source,
        "benchmarkOnly": bool(stock.get("benchmarkOnly")),
        "adjusted": True,
        "t": [b["t"] for b in bars],
        "o": [b["o"] for b in bars],
        "h": [b["h"] for b in bars],
        "l": [b["l"] for b in bars],
        "c": [b["c"] for b in bars],
        "v": [b["v"] for b in bars],
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path = DATA_DIR / f"{stock['id']}.json.gz"
    with gzip.open(path, "wb", compresslevel=9) as fh:
        fh.write(raw)
    return {
        "id": stock["id"],
        "yahoo": stock["yahoo"],
        "name": stock["name"],
        "market": stock["market"],
        "currency": stock["currency"],
        "file": path.name,
        "bars": len(bars),
        "from": bars[0]["t"],
        "to": bars[-1]["t"],
        "source": source,
        "benchmarkOnly": bool(stock.get("benchmarkOnly")),
    }


def main() -> int:
    universe = json.loads(UNIVERSE_PATH.read_text(encoding="utf-8"))
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    yahoo = yahoo_opener()
    plain = urllib.request.build_opener()
    index = []
    failures = []
    for i, stock in enumerate(universe["stocks"], start=1):
        print(f"[{i}/{len(universe['stocks'])}] {stock['id']} {stock['name']}", flush=True)
        bars = None
        source = None
        try:
            bars = fetch_yahoo(stock, yahoo)
            source = "Yahoo Finance chart API"
        except Exception as exc:  # noqa: BLE001
            print(f"  Yahoo failed: {exc}", flush=True)
            try:
                bars = fetch_finmind(stock, plain)
                source = "FinMind"
            except Exception as exc2:  # noqa: BLE001
                print(f"  FinMind failed: {exc2}", flush=True)
                if stock["market"] == "TW":
                    try:
                        bars = fetch_twse(stock, plain)
                        source = "TWSE STOCK_DAY"
                    except Exception as exc3:  # noqa: BLE001
                        print(f"  TWSE failed: {exc3}", flush=True)
        if not bars:
            failures.append(stock["id"])
            continue
        bars = trim_collapsed_tail(bars)
        meta = write_stock(stock, bars, source)
        index.append(meta)
        print(f"  {meta['bars']} bars {meta['from']} → {meta['to']} ({source})", flush=True)
        time.sleep(1.15)

    playable = [row for row in index if not row.get("benchmarkOnly")]
    if len(playable) < 24:
        print(f"Too few stocks downloaded: {len(playable)}; failures={failures}", file=sys.stderr)
        return 1

    index_payload = {
        "updated": date.today().isoformat(),
        "start": START.isoformat(),
        "source": "Yahoo Finance chart API, with FinMind and TWSE as fallbacks",
        "note": "Daily OHLCV, split/dividend adjusted when the source provides it. For practice only.",
        "benchmarks": universe.get("benchmarks") or {"TW": "0050", "US": "SPY"},
        "stocks": index,
    }
    (DATA_DIR / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(index)} stocks; failures={failures}")
    return 0 if not failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
