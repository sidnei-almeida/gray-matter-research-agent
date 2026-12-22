import { useEffect, useState } from 'react';
import { checkHealth } from '../services/researchAgent';

let request = null; // shared, so the header, sidebar and vitals make one call

/** @returns {{ status: 'checking'|'online'|'degraded'|'offline', model: string|null, toolCount: number|null }} */
export function useLabHealth() {
  const [health, setHealth] = useState({ status: 'checking', model: null, toolCount: null });

  useEffect(() => {
    let cancelled = false;
    request ??= checkHealth();

    request.then(({ online, data }) => {
      if (cancelled) return;
      setHealth({
        status: !online ? 'offline' : data?.agent_initialized ? 'online' : 'degraded',
        model: data?.model || null,
        toolCount: Array.isArray(data?.available_tools) ? data.available_tools.length : null,
      });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return health;
}

export const HEALTH_LABELS = {
  checking: 'Checking lab…',
  online: 'Lab Online',
  degraded: 'Model unavailable',
  offline: 'Lab Offline',
};
