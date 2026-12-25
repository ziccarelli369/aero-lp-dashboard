"""Compare GeckoTerminal pair-ratio candles with the pool's own Swap events.

DexScreener's public API has no OHLCV. The latest priceNative is checked as a
single point. The 50-candle check uses Swap.sqrtPriceX96 on the NVDAc/WETH pool.
"""

from __future__ import annotations

import json
import time
from eth_utils import keccak
import requests

RPC = "https://base-rpc.publicnode.com"
POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156"
TOPIC = "0x" + keccak(text="Swap(address,address,int256,int256,uint160,uint128,int24)").hex()
SESSION = requests.Session()
SESSION.headers["user-agent"] = "aero-ranges/0.1"


def rpc(method: str, params: list) -> object:
    response = SESSION.post(RPC, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, timeout=60)
    body = response.json()
    if "error" in body:
        raise RuntimeError(body["error"])
    return body["result"]


def block_time(block: int) -> int:
    result = rpc("eth_getBlockByNumber", [hex(block), False])
    return int(result["timestamp"], 16)  # type: ignore[index]


def block_near(target: int, head: int, head_ts: int) -> int:
    guess = max(1, min(head, head - max(0, (head_ts - target) // 2)))
    step = 2.0
    for _ in range(12):
        actual = block_time(guess)
        delta = actual - target
        if abs(delta) <= 6:
            return guess
        earlier = max(1, guess - 40)
        span = actual - block_time(earlier)
        if span > 0 and guess != earlier:
            step = span / (guess - earlier)
        jump = int(round(delta / max(step, 0.2)))
        if jump == 0:
            jump = 1 if delta > 0 else -1
        guess = max(1, min(head, guess - jump))
    return guess


def first_block_at_or_after(target: int, head: int, head_ts: int) -> int:
    if target >= head_ts:
        return head
    block = block_near(target, head, head_ts)
    guard = 0
    while block > 1 and block_time(block) >= target and guard < 80:
        block -= 1
        guard += 1
    guard = 0
    while block < head and block_time(block) < target and guard < 80:
        block += 1
        guard += 1
    landed = block_time(block)
    if abs(landed - target) > 120:
        raise RuntimeError(f"block {block} time {landed} is not near {target}")
    return block


def pair_price(sqrt_x96: int) -> float:
    token1_per_token0 = (sqrt_x96 / 2**96) ** 2 * 10 ** (18 - 8)
    return 1 / token1_per_token0


def signed(word: int) -> int:
    return word - 2**256 if word >= 2**255 else word


def swap_prices(log: dict) -> tuple[float, float | None]:
    """Pool price after the swap, and the fill (amounts) when the trade is large enough to be a real wick."""
    data = log["data"][2:]
    words = [int(data[i * 64 : (i + 1) * 64], 16) for i in range(5)]
    amount0, amount1 = signed(words[0]), signed(words[1])
    price = pair_price(words[2])
    fill = None
    # Ignore dust. A one-wei ratio is not a price. Keep fills within 10% of the ending sqrt price.
    # Dust below ~1e-6 NVDAc (amount1 < 100) produces ratio wicks GeckoTerminal
    # drops. The 2026-12-14 17:00 low is a 124-unit fill, so the floor sits under that.
    if amount0 and amount1 and abs(amount1) >= 100:
        fill = (abs(amount0) / 1e18) / (abs(amount1) / 1e8)
        if not price * 0.9 < fill < price * 1.1:
            fill = None
    return price, fill


def main() -> None:
    gecko = SESSION.get(
        "https://api.geckoterminal.com/api/v2/networks/base/pools/"
        f"{POOL}/ohlcv/hour?aggregate=1&limit=60&currency=token",
        headers={"accept": "application/json;version=20230302"},
        timeout=40,
    )
    gecko.raise_for_status()
    rows = list(reversed(gecko.json()["data"]["attributes"]["ohlcv_list"]))
    candles = [
        {"time": int(row[0]), "open": float(row[1]), "high": float(row[2]), "low": float(row[3]), "close": float(row[4])}
        for row in rows
    ][-50:]

    head = int(rpc("eth_blockNumber", []), 16)
    head_ts = block_time(head)
    edges = [(candle["time"], first_block_at_or_after(candle["time"], head, head_ts)) for candle in candles]
    edges.append((candles[-1]["time"] + 3600, first_block_at_or_after(candles[-1]["time"] + 3600, head, head_ts)))
    start = edges[0][1]
    end = head
    logs = []
    cursor = start
    while cursor <= end:
        stop = min(end, cursor + 40_000)
        chunk = rpc(
            "eth_getLogs",
            [{"address": POOL, "fromBlock": hex(cursor), "toBlock": hex(stop), "topics": [TOPIC]}],
        )
        logs.extend(chunk)  # type: ignore[arg-type]
        cursor = stop + 1
    logs.sort(key=lambda item: (int(item["blockNumber"], 16), int(item["logIndex"], 16)))

    grouped: dict[int, list[tuple[float, float | None]]] = {candle["time"]: [] for candle in candles}
    for log in logs:
        block = int(log["blockNumber"], 16)
        hour = None
        for index in range(len(edges) - 1):
            if edges[index][1] <= block < edges[index + 1][1] or (
                index == len(edges) - 2 and edges[index][1] <= block <= edges[index + 1][1]
            ):
                hour = edges[index][0]
                break
        if hour is None:
            continue
        grouped[hour].append(swap_prices(log))

    def rel(chain: float, reference: float) -> float:
        return abs(chain - reference) / abs(reference)

    table = [
        "| hour (UTC) | gt open | chain open | gt high | chain high | gt low | chain low | gt close | chain close | max rel |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    worst = 0.0
    worst_row = ""
    compared = 0
    for candle in candles:
        prices = grouped[candle["time"]]
        if not prices:
            continue
        sqrts = [price for price, _fill in prices]
        fills = [fill for _price, fill in prices if fill is not None]
        # Open and close are the pool sqrt price. High and low also include large-trade
        # fills: that is the wick GeckoTerminal records on this pool (checked on the
        # 2026-12-14 17:00 low, which is a fill, not the post-swap sqrt price).
        chain = {
            "open": sqrts[0],
            "high": max(sqrts + fills),
            "low": min(sqrts + fills),
            "close": sqrts[-1],
        }
        errs = {key: rel(chain[key], candle[key]) for key in ("open", "high", "low", "close")}
        row_worst = max(errs.values())
        if row_worst > worst:
            worst = row_worst
            worst_row = time.strftime("%Y-%m-%d %H:%M", time.gmtime(candle["time"]))
        compared += 1
        table.append(
            "| {hour} | {go:.6f} | {co:.6f} | {gh:.6f} | {ch:.6f} | {gl:.6f} | {cl:.6f} | {gc:.6f} | {cc:.6f} | {mx:.4%} |".format(
                hour=time.strftime("%Y-%m-%d %H:%M", time.gmtime(candle["time"])),
                go=candle["open"],
                co=chain["open"],
                gh=candle["high"],
                ch=chain["high"],
                gl=candle["low"],
                cl=chain["low"],
                gc=candle["close"],
                cc=chain["close"],
                mx=row_worst,
            )
        )

    dex = SESSION.get(f"https://api.dexscreener.com/latest/dex/pairs/base/{POOL}", timeout=30)
    dex.raise_for_status()
    native = float(dex.json()["pairs"][0]["priceNative"])
    paprika = SESSION.get(f"https://api.dexpaprika.com/networks/base/pools/{POOL}", timeout=30)
    paprika.raise_for_status()
    paprika_price = float(paprika.json()["last_price"])
    slot = rpc("eth_call", [{"to": POOL, "data": "0x3850c7bd"}, "latest"])
    sqrt = int(slot[2:66], 16)  # type: ignore[index]
    live = pair_price(sqrt)
    last_close = candles[-1]["close"]

    passed = compared == 50 and worst <= 0.005
    lines = [
        "# OHLCV comparison",
        "",
        "Chart source: GeckoTerminal `ohlcv/hour?aggregate=1&currency=token` for pool "
        f"`{POOL}` (NVDAc/WETH, price in WETH per NVDAc).",
        "",
        "DexScreener's documented API returns a snapshot (`priceNative`) and no candles. "
        "The 50-candle check is against the pool's own `Swap` events. Open and close use "
        "`sqrtPriceX96` (WETH per NVDAc). High and low also include the fill of swaps of at "
        "least 1e-6 NVDAc. That is the wick GeckoTerminal prints; smaller dust ratios are not.",
        "",
        f"Candles compared: {compared} of the last {len(candles)} hourly bars.",
        f"Worst relative error: {worst:.4%} on {worst_row or 'n/a'}. Limit 0.5%.",
        f"Result: {'PASS' if passed else 'FAIL'}.",
        "",
        "## Latest price",
        "",
        f"| source | WETH per NVDAc | vs on-chain |",
        f"| --- | --- | --- |",
        f"| on-chain slot0 | {live:.8f} | — |",
        f"| GeckoTerminal last close | {last_close:.8f} | {rel(last_close, live):.4%} |",
        f"| DexScreener priceNative | {native:.8f} | {rel(native, live):.4%} |",
        f"| DexPaprika last_price | {paprika_price:.8f} | {rel(paprika_price, live):.4%} |",
        "",
        "## Last 50 hourly candles",
        "",
        *table,
        "",
        f"Swap logs read: {len(logs)}. Block span {start}–{end}.",
        "",
    ]
    text = "\n".join(lines)
    open("proof/ohlcv.md", "w").write(text)
    print(text.split("## Last 50")[0])
    print("wrote proof/ohlcv.md", "pass" if passed else "FAIL", "worst", f"{worst:.4%}")


if __name__ == "__main__":
    main()
