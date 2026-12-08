"use client";

import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useLinkedItem } from '@/hooks/use-linked-item';
import { OPEN_PARAM } from '@/lib/notification-links';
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
    workOrders?: WorkOrder[];
};

/** Which tab a request is listed under, by normalized status. */
const tabForStatus = (status: string): string =>
  ['new', 'pending_review'].includes(status) ? 'requested'
    : status === 'approved' ? 'approved' : 'closed';

export function RequestsTabs({ serviceRequests, workOrders = [] }: RequestsTabsProps) {
  const [tab, setTab] = useState('requested');
  const [openId, setOpenId] = useState<string | null>(null);

  /**
   * ?request=<id> opens that request, from a notification about it.
   *
   * Owned here rather than in RequestsClient: there are three of those, one
   * per tab, and whichever ran first without the request in its own list
   * would clear the parameter before the right one could use it.
   */
  useLinkedItem({
    param: OPEN_PARAM.request,
    items: serviceRequests,
    onOpen: req => {
      setTab(tabForStatus(normalizeRequestStatus(req.status, req)));
      setOpenId(req.id);
    },
  });

  // Bucket on normalized status so legacy ('new', 'reviewed', 'rejected') and
  // newer ('pending_review', 'denied') vocabularies land in the right tab.
  const requestedRequests = serviceRequests
    .filter(p => ['new', 'pending_review'].includes(normalizeRequestStatus(p.status, p)))
    .sort((a, b) => (priorityOrder[b.priority] ?? 0) - (priorityOrder[a.priority] ?? 0));

  const approvedRequests = serviceRequests.filter(p => normalizeRequestStatus(p.status, p) === 'approved');
  const closedRequests = serviceRequests.filter(p =>
    ['closed', 'denied', 'converted', 'archived'].includes(normalizeRequestStatus(p.status, p)));

  return (
    <Tabs value={tab} onValueChange={setTab} className="w-full">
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
          <RequestsClient requests={requestedRequests} workOrders={workOrders} openRequestId={openId} />
        </TabsContent>
        <TabsContent value="approved" className="mt-0">
          <RequestsClient requests={approvedRequests} workOrders={workOrders} openRequestId={openId} />
        </TabsContent>
        <TabsContent value="closed" className="mt-0">
          <RequestsClient requests={closedRequests} workOrders={workOrders} isHistory openRequestId={openId} />
        </TabsContent>
      </Tabs>
  );
}
