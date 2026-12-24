import { useCallback, useEffect, useState } from 'react';

// Loads data and reloads it every `ms`. Simple polling is enough for a desk tool.
export function usePolling(load, ms, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer;
    const run = async () => {
      try {
        const result = await load();
        if (alive) {
          setData(result);
          setError('');
        }
      } catch (err) {
        if (alive) setError(err.message);
      }
      if (alive) timer = setTimeout(run, ms);
    };
    run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload };
}
