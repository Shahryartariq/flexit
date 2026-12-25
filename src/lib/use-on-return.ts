"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * Next.js keeps the last few pages alive in the background, with their state,
 * and shows them again when someone comes back. These two hooks are for state
 * that shouldn't simply be picked up where it was left.
 */

/** Runs when a page kept in the background is shown again, not the first time. */
export function useOnReturn(callback: () => void) {
  const latest = useRef(callback);
  const shown = useRef(false);
  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    if (shown.current) latest.current();
    shown.current = true;
  }, []);
}

/** Runs when the page is left, whether it's kept in the background or not. */
export function useOnLeave(callback: () => void) {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  useLayoutEffect(() => () => latest.current(), []);
}
