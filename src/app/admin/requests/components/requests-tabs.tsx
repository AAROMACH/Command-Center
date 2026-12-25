"use client";

import { useCallback, useState } from "react";
import { useRecordLink } from "@/hooks/use-record-link";
import { useToast } from "@/hooks/use-toast";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { RequestsClient } from "./requests-client";
import { normalizeRequestStatus } from '@/lib/request-intake';
import type { ServiceRequest, WorkOrder } from '@/lib/types';

const priorityOrder: Record<ServiceRequest['priority'], number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

type RequestsTabsProps = {
    serviceRequests: ServiceRequest[];
    /** Every request, ignoring Dispatch's search and filters. */
    allRequests?: ServiceRequest[];
    workOrders?: WorkOrder[];
};

export function RequestsTabs({ serviceRequests, allRequests = serviceRequests, workOrders = [] }: RequestsTabsProps) {
  const { toast } = useToast();
  const [tab, setTab] = useState('requested');
  const [linked, setLinked] = useState<ServiceRequest | null>(null);
  // ?request= from the Requests page. Looked up in every request, so a filter
  // left on in Dispatch can't hide it.
  const openLinked = useCallback((r: ServiceRequest) => {
    const status = normalizeRequestStatus(r.status, r);
    setTab(['new', 'pending_review'].includes(status) ? 'requested' : status === 'approved' ? 'approved' : 'closed');
    setLinked(r);
  }, []);
  const linkUnavailable = useCallback(() => toast({ title: 'Request unavailable', description: 'This request is no longer available to your account.' }), [toast]);
  useRecordLink('request', allRequests, allRequests.length > 0, openLinked, linkUnavailable);

  // Bucket on normalized status so legacy ('new', 'reviewed', 'rejected') and
  // newer ('pending_review', 'denied') vocabularies land in the right tab.
  const requestedRequests = serviceRequests
    .filter(p => ['new', 'pending_review'].includes(normalizeRequestStatus(p.status, p)))
    .sort((a, b) => (priorityOrder[b.priority] ?? 0) - (priorityOrder[a.priority] ?? 0));

  const approvedRequests = serviceRequests.filter(p => normalizeRequestStatus(p.status, p) === 'approved');
  const closedRequests = serviceRequests.filter(p =>
    ['closed', 'denied', 'converted', 'archived'].includes(normalizeRequestStatus(p.status, p)));

  return (
    <Tabs value={tab} onValueChange={v => { setTab(v); setLinked(null); }} className="w-full">
        <TabsList className="tabs">
          <TabsTrigger value="requested" className="tab">
            Requested <span className="tab-count">({requestedRequests.length})</span>
          </TabsTrigger>
          <TabsTrigger value="approved" className="tab">
            Approved <span className="tab-count">({approvedRequests.length})</span>
          </TabsTrigger>
           <TabsTrigger value="closed" className="tab">
            Closed <span className="tab-count">({closedRequests.length})</span>
          </TabsTrigger>
        </TabsList>
        
        <TabsContent value="requested" className="mt-0">
          <RequestsClient requests={requestedRequests} workOrders={workOrders} openRequest={linked} />
        </TabsContent>
        <TabsContent value="approved" className="mt-0">
          <RequestsClient requests={approvedRequests} workOrders={workOrders} openRequest={linked} />
        </TabsContent>
        <TabsContent value="closed" className="mt-0">
          <RequestsClient requests={closedRequests} workOrders={workOrders} openRequest={linked} isHistory />
        </TabsContent>
      </Tabs>
  );
}
