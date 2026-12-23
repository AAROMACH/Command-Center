'use client';
import { auth } from './firebase';

export async function mutateProject(projectId: string, action: Record<string, unknown>) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sign in again before saving.');
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/lifecycle`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...action, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Unable to save project.');
  return data;
}
