import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';

export type AsyncState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'success'; data: T; error?: undefined }
  | { status: 'error'; data?: undefined; error: unknown };

/**
 * Runs an async loader, ignoring stale results; exposes `reload` for retry buttons.
 * `keepPrevious` keeps showing the last data while refreshing the SAME view (polling, after an action).
 * Never use it when the dependencies switch to a different patient or record.
 */
export function useAsync<T>(load: () => Promise<T>, deps: DependencyList, options: { keepPrevious?: boolean } = {}): AsyncState<T> & { reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const keep = options.keepPrevious ?? false;

  useEffect(() => {
    let active = true;
    setState((prev) => (keep && prev.status === 'success' ? prev : { status: 'loading' }));
    loadRef.current().then(
      (data) => active && setState({ status: 'success', data }),
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}
