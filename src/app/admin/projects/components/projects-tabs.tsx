"use client";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ProjectsClient } from "./projects-client";
import type { Project, Technician } from "@/lib/types";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Badge } from "@/components/ui/badge";
import { Calendar as CalendarIcon, X } from "lucide-react";
import { format } from "date-fns";
import { DateRange } from "react-day-picker";
import { cn } from "@/lib/utils";

type SortOption = 'name' | 'date' | 'progress' | 'client';

type ProjectsTabsProps = {
    projects: Project[];
    technicians: Technician[];
    dateRange?: DateRange;
    setDateRange: (range: DateRange | undefined) => void;
    sortBy?: SortOption;
    viewMode?: 'list' | 'grid';
};

export function ProjectsTabs({ projects, technicians, dateRange, setDateRange, sortBy, viewMode = 'list' }: ProjectsTabsProps) {
    const activeProjects = projects.filter(p => p.status === 'active');
    const onHoldProjects = projects.filter(p => p.status === 'on-hold');
    const completedProjects = projects.filter(p => p.status === 'completed');

    return (
        <Tabs defaultValue="active" className="w-full">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 mb-6 bg-bg-secondary/50 p-4 rounded-lg border border-border-sub">
                <TabsList className="tabs !mb-0">
                  <TabsTrigger value="active" className="tab">
                    Active Projects <span className="tab-count">({activeProjects.length})</span>
                  </TabsTrigger>
                  <TabsTrigger value="on-hold" className="tab">
                    On Hold <span className="tab-count">({onHoldProjects.length})</span>
                  </TabsTrigger>
                  <TabsTrigger value="completed" className="tab">
                    Completed <span className="tab-count">({completedProjects.length})</span>
                  </TabsTrigger>
                </TabsList>

                <div className="flex items-center gap-1.5">
                    <Popover>
                        <PopoverTrigger asChild>
                            <div role="button" tabIndex={0} aria-label="Filter by date" className={cn(
                                "flex items-center h-8 rounded-md border border-border-main bg-bg-secondary px-3 cursor-pointer hover:bg-bg-tertiary transition-all group relative pr-8",
                                dateRange?.from && "border-brand-red ring-1 ring-brand-red"
                            )}>
                                <CalendarIcon size={12} className={cn("mr-2", dateRange?.from ? "text-brand-red" : "text-text-muted")} />
                                <span className={cn(
                                    "text-[12px] font-medium whitespace-nowrap",
                                    dateRange?.from ? "text-text-primary" : "text-text-muted"
                                )}>
                                    {dateRange?.from ? (
                                        dateRange.to ? <>{format(dateRange.from, "MMM d")} – {format(dateRange.to, "MMM d, yyyy")}</> : format(dateRange.from, "MMM d, yyyy")
                                    ) : "Any date"}
                                </span>
                                {dateRange?.from && (
                                    <button aria-label="Clear dates" 
                                        className="absolute right-2 p-0.5 rounded-full hover:bg-brand-red/20 text-text-muted hover:text-brand-red transition-colors"
                                        onClick={(e) => { e.stopPropagation(); setDateRange(undefined); }}
                                    >
                                        <X size={10} />
                                    </button>
                                )}
                            </div>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0 bg-bg-elevated border-border-main shadow-2xl" align="end">
                            <Calendar
                                initialFocus
                                mode="range"
                                selected={dateRange}
                                onSelect={setDateRange}
                                numberOfMonths={1}
                            />
                        </PopoverContent>
                    </Popover>
                </div>
            </div>
            
            <TabsContent value="active" className="mt-0">
              <ProjectsClient projects={activeProjects} technicians={technicians} sortBy={sortBy} statusLabel="Active" viewMode={viewMode} />
            </TabsContent>
            <TabsContent value="on-hold" className="mt-0">
              <ProjectsClient projects={onHoldProjects} technicians={technicians} sortBy={sortBy} statusLabel="On-Hold" viewMode={viewMode} />
            </TabsContent>
            <TabsContent value="completed" className="mt-0">
              <ProjectsClient projects={completedProjects} technicians={technicians} sortBy={sortBy} statusLabel="Completed" viewMode={viewMode} />
            </TabsContent>
      </Tabs>
    );
}
