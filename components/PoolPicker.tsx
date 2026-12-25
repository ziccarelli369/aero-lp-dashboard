import { useEffect, useRef } from "react";
import { CHAINS } from "../lib/chains";
import type { SavedPool } from "../lib/saved";

const LISTS = [
  { id: "used", label: "Featured" },
  { id: "watch", label: "Watchlist" },
] as const;

export default function PoolPicker({
  pools,
  selected,
  openCount,
  onSelect,
}: {
  pools: SavedPool[];
  selected: string | null;
  openCount: number | null;
  onSelect: (pool: string | null) => void;
}) {
  const nav = useRef<HTMLElement>(null);
  // On a phone each list is one row that scrolls sideways.
  useEffect(() => {
    const row = nav.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    const list = row?.parentElement;
    if (!row || !list) return;
    if (row.offsetLeft < list.scrollLeft || row.offsetLeft + row.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = row.offsetLeft - (list.clientWidth - row.offsetWidth) / 2;
    }
  }, [selected]);

  return (
    <nav ref={nav} className="pools" aria-label="Pools">
      <div className="pool-list">
        <button type="button" data-pool="positions" className={selected === null ? "on" : ""} aria-pressed={selected === null} onClick={() => onSelect(null)}>
          Open positions{openCount === null ? "" : ` (${openCount})`}
        </button>
      </div>
      {LISTS.map((group) => (
        <div className="pool-list" key={group.id}>
          <span>{group.label}</span>
          {pools
            .filter((pool) => pool.list === group.id)
            .map((pool) => (
              <button
                key={pool.pool}
                type="button"
                data-pool={pool.pool}
                className={selected === pool.pool ? "on" : ""}
                aria-pressed={selected === pool.pool}
                title={[CHAINS[pool.chain].name, ...pool.notes].join(". ")}
                onClick={() => onSelect(pool.pool)}
              >
                {pool.token0.symbol}/{pool.token1.symbol}
                {pool.chain === "robinhood" ? <small> RH</small> : null}
                {pool.notes.length ? " !" : ""}
              </button>
            ))}
        </div>
      ))}
    </nav>
  );
}
