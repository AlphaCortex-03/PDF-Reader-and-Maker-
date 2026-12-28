import { useEffect, useRef } from 'react';

const stack: Array<{ run: () => void }> = [];

/** While `active`, the phone's back button (or Escape) calls `onBack`. The most recently opened layer goes first. */
export function useBack(active: boolean, onBack: () => void) {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    if (!active) return;
    const entry = { run: () => latest.current() };
    stack.push(entry);
    return () => { stack.splice(stack.indexOf(entry), 1); };
  }, [active]);
}

export function goBack(): boolean {
  const top = stack[stack.length - 1];
  top?.run();
  return Boolean(top);
}

window.addEventListener('keydown', (e) => { if (e.key === 'Escape') goBack(); });
