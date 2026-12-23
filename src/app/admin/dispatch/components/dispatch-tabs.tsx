
"use client";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { WorkOrdersClient } from "./work-orders-client";
import { ReviewQueueView } from "./review-queue-view";
import { RoutesView } from "./routes-view";
import type { WorkOrder, Technician, Route } from "@/lib/types";
import { useSearchParams } from 'next/navigation';
import { useState, useEffect } from 'react';
import { NewArrivalPing } from '@/components/new-arrival-ping';

type DispatchTabsProps = {
  workOrders: WorkOrder[];
  technicians: Technician[];
  onWorkOrdersChange: (orders: WorkOrder[]) => void | Promise<void>;
  reviewQueueJobs: WorkOrder[];
  onReviewSendToDispatch: (wo: WorkOrder) => void;
  onReviewArchive: (wo: WorkOrder) => void;
  routes: Route[];
  onRoutesChange: (routes: Route[]) => void;
  allJobPool: WorkOrder[];
  /** Techs' current jobs — for route tech suggestions. */
  assignments?: WorkOrder[];
  dateAsc?: boolean;
  isDateSortActive?: boolean;
  onToggleDateSort?: () => void;
  /** Reports the active sub-tab so the parent can clear "new" indicators. */
  onActiveTabChange?: (tab: string) => void;
  newCounts?: { unassigned: number; review: number };
  newIds?: { unassigned: Set<string>; review: Set<string> };
  filterKey?: string;
};

export function DispatchTabs({
  workOrders,
  technicians,
  onWorkOrdersChange,
  reviewQueueJobs,
  onReviewSendToDispatch,
  onReviewArchive,
  routes,
  onRoutesChange,
  allJobPool,
  assignments,
  dateAsc,
  isDateSortActive,
  onToggleDateSort,
  filterKey,
  onActiveTabChange,
  newCounts,
  newIds,
}: DispatchTabsProps) {
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState(searchParams.get('subtab') || 'unassigned');

  useEffect(() => {
    const subtab = searchParams.get('subtab');
    if (subtab && (subtab === 'unassigned' || subtab === 'routes' || subtab === 'review')) {
      setActiveTab(subtab);
    }
  }, [searchParams]);

  useEffect(() => { onActiveTabChange?.(activeTab); }, [activeTab, onActiveTabChange]);

  const unassignedWorkOrders = workOrders.filter(wo => wo.status === 'unassigned' || !wo.assignedTechnicianId);

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab}>
      <TabsList className="tabs">
        <TabsTrigger value="unassigned" className="tab">
          Unassigned <span className="tab-count">({unassignedWorkOrders.length})</span>
          <NewArrivalPing count={newCounts?.unassigned ?? 0} className="ml-1.5" />
        </TabsTrigger>
        <TabsTrigger value="routes" className="tab">
          Routes <span className="tab-count">({routes.length})</span>
        </TabsTrigger>
        <TabsTrigger value="review" className="tab">
          Review Queue <span className="tab-count">({reviewQueueJobs.length})</span>
          <NewArrivalPing count={newCounts?.review ?? 0} className="ml-1.5" />
        </TabsTrigger>
      </TabsList>

      <TabsContent value="unassigned" className="mt-0">
          <WorkOrdersClient
              workOrders={unassignedWorkOrders}
              allWorkOrders={workOrders}
              technicians={technicians}
              onWorkOrdersChange={onWorkOrdersChange}
              mode="unassigned"
              dateAsc={dateAsc}
              isDateSortActive={isDateSortActive}
              onToggleDateSort={onToggleDateSort}
              filterKey={filterKey}
          />
      </TabsContent>

      <TabsContent value="routes" className="mt-0">
          <RoutesView
              routes={routes}
              allJobPool={allJobPool}
              assignments={assignments}
              technicians={technicians}
              onWorkOrdersChange={onWorkOrdersChange}
              onRoutesChange={onRoutesChange}
          />
      </TabsContent>

      <TabsContent value="review" className="mt-0">
          <ReviewQueueView
            jobs={reviewQueueJobs}
            newIds={newIds?.review}
            technicians={technicians}
            onSendToDispatch={onReviewSendToDispatch}
            onArchive={onReviewArchive}
          />
      </TabsContent>
    </Tabs>
  );
}
