import { useCallback, useState, type ReactNode } from "react";

export interface TipState { x: number; y: number; content: ReactNode }

/** Tooltip positioned relative to the chart container. */
export function useTooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const show = useCallback((e: React.PointerEvent | React.FocusEvent, content: ReactNode) => {
    const host = (e.currentTarget as Element).closest(".chart") as HTMLElement | null;
    if (!host) return;
    const r = host.getBoundingClientRect();
    let x: number, y: number;
    if ("clientX" in e && e.clientX) {
      x = e.clientX - r.left;
      y = e.clientY - r.top;
    } else {
      const t = (e.currentTarget as Element).getBoundingClientRect();
      x = t.left + t.width / 2 - r.left;
      y = t.top - r.top;
    }
    setTip({ x: Math.max(70, Math.min(r.width - 70, x)), y, content });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  const node = tip ? (
    <div className="tooltip" style={{ left: tip.x, top: tip.y }} role="status">
      {tip.content}
    </div>
  ) : null;
  return { show, hide, node };
}

export function TipRows({ title, rows }: { title?: ReactNode; rows: [ReactNode, ReactNode][] }) {
  return (
    <>
      {title && <div className="t-title">{title}</div>}
      {rows.map(([k, v], i) => (
        <div className="t-row" key={i}>
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
    </>
  );
}

export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [w, setW] = useState(0);
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setW(Math.floor(el.getBoundingClientRect().width));
  }, []);
  return [ref, w];
}

/** "Nice" tick values for a linear axis. */
export function ticks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min];
  const span = max - min;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const err = step0 / mag;
  const step = mag * (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1);
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}
