import { auth } from './firebase';

type Input = {
  techId: string;
  source: 'timesheet';
  sessionIds: string[];
  approve?: boolean;
  rate?: number;
} | {
  techId: string;
  source: 'manual';
  projectId: string;
  requestId: string;
  workDate: string;
  amount: number;
  role: 'lead' | 'crew';
  payType: 'fixed' | 'hourly' | 'percentage';
  notes: string;
};

export type PayoutRequest = Input;
export type PayoutResult = { created: number; alreadyClaimed: number; hours: number; weeks: string[] };

export async function createProjectPayout(input: Input): Promise<PayoutResult> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sign in again to continue.');
  const response = await fetch('/api/project-payouts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not create payouts.');
  return data.result;
}
