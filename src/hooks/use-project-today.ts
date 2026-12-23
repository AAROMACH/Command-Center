'use client';
import { useEffect, useState } from 'react';
import { projectDateKey } from '@/lib/project-schedule';

/** Keep date badges current when a technician leaves a screen open overnight. */
export function useProjectToday() {
  const [today, setToday] = useState(() => projectDateKey());
  useEffect(() => {
    const refresh = () => setToday(projectDateKey());
    refresh();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  return today;
}
