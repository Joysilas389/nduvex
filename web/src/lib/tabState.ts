/** Safe localStorage persistence for active navigation tabs across page refreshes. */

export function readTab<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    if (raw && (allowed as readonly string[]).includes(raw)) return raw as T;
  } catch {
    // Ignore storage access failures in restricted environments.
  }
  return fallback;
}

export function writeTab(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota/access failures.
  }
}
