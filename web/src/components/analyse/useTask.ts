import { useEffect, useRef, useState } from "react";
import { runTask } from "../../engine/analyse";

/**
 * Run an engine task whenever `key` changes, after a short pause so quick
 * edits run once. Older answers are dropped when a newer one is on its way.
 */
export function useTask<T>(file: File | null, task: string, spec: unknown, key: string, enabled = true) {
  const [res, setRes] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  useEffect(() => {
    if (!file || !enabled) return;
    const id = ++run.current;
    const t = setTimeout(() => {
      setBusy(true);
      setError(null);
      runTask<T>(file, task, spec)
        .then((r) => { if (id === run.current) setRes(r); })
        .catch((e: Error) => { if (id === run.current) { setError(e.message); setRes(null); } })
        .finally(() => { if (id === run.current) setBusy(false); });
    }, 180);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, file, enabled]);
  return { res, busy, error };
}
