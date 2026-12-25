import type { ServiceRequest } from '@/lib/types';
import { parseLocalDate } from '@/lib/jobs';
import { normalizeRequestStatus, toDateSafe } from '@/lib/request-intake';

/**
 * When a client request came in. New requests store `createdAt` (ISO string or
 * Firestore Timestamp); older ones only have `submittedDate` (YYYY-MM-DD or
 * MM-DD-YYYY). Null when neither parses.
 */
export function requestDate(r: ServiceRequest): Date | null {
    const raw = r as ServiceRequest & { createdAt?: unknown };
    return toDateSafe(raw.createdAt) ?? parseLocalDate(r.submittedDate);
}

export function requestMillis(r: ServiceRequest): number {
    return requestDate(r)?.getTime() ?? 0;
}

export function formatRequestDate(r: ServiceRequest): string {
    const d = requestDate(r);
    return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date';
}

/** Request type for display (older docs use `category`). */
export function requestKind(r: ServiceRequest): string {
    return r.requestType || (r as ServiceRequest & { category?: string }).category || 'Request';
}

/**
 * Where a request stands, for the client. The office's own status can't be
 * shown as is: turning a request into a job or project marks it "closed" for
 * the office, while for the client the work is only starting.
 *   review  we haven't agreed to it yet
 *   active  approved, or its job / project isn't finished
 *   done    finished, declined or closed
 */
export type RequestStage = 'review' | 'active' | 'done';
export type RequestStanding = { stage: RequestStage; /** For StatusBadge kind="request". */ value: string; label: string };

type WorkState = { id: string; status?: string; workOrderId?: string };

const JOB_LABEL: Record<string, [string, string]> = {
    unassigned: ['approved', 'Being scheduled'],
    assigned: ['approved', 'Scheduled'], confirmed: ['approved', 'Scheduled'],
    'on-my-way': ['new', 'On the way'], 'in-progress': ['new', 'In progress'], 'checked-out': ['new', 'In progress'],
    // projects
    active: ['new', 'In progress'], 'on-hold': ['closed', 'On hold'],
};

export function requestStanding(r: ServiceRequest, jobs: readonly WorkState[], projects: readonly WorkState[]): RequestStanding {
    const raw = String(r.status || '');
    const status = normalizeRequestStatus(raw, r);
    if (status === 'denied') return { stage: 'done', value: 'denied', label: 'Declined' };
    if (status === 'archived') return { stage: 'done', value: 'closed', label: 'Closed' };
    if (status === 'new') return { stage: 'review', value: 'new', label: 'Waiting for review' };
    if (status === 'pending_review') return { stage: 'review', value: 'reviewed', label: raw === 'pending' || raw === 'pending_review' ? 'Waiting for review' : 'Under review' };

    // The job keeps the request's id reference when it moves from the open
    // pool to a technician, under a new id that remembers the first one.
    const ref = r.convertedId;
    const work = !ref ? undefined
        : r.conversionType === 'project' ? projects.find(p => p.id === ref)
        : jobs.find(j => j.workOrderId === ref && j.id !== ref) || jobs.find(j => j.id === ref);
    if (work?.status === 'completed') return { stage: 'done', value: 'converted', label: 'Complete' };
    if (work?.status === 'cancelled') return { stage: 'done', value: 'closed', label: 'Cancelled' };
    const open = work?.status ? JOB_LABEL[work.status] : undefined;
    if (open) return { stage: 'active', value: open[0], label: open[1] };
    if (status === 'approved') return { stage: 'active', value: 'approved', label: 'Approved' };
    return { stage: 'done', value: 'closed', label: 'Closed' };
}
