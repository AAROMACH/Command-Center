'use client';

import { useState, useMemo } from 'react';
import { parseLocalDate } from '@/lib/jobs';
import type { WorkOrder } from '@/lib/types';
import { entryOverlaps, type ProjectScheduleEntry } from '@/lib/project-schedule';
import { useProjectToday } from '@/hooks/use-project-today';
import { ScheduledProjectCard } from '@/components/scheduled-project-card';
import { displayWorkOrderNumber, isImported } from '@/lib/work-order-identity';
import { canResume } from '@/lib/trip-flow';
import type { TechJobAction } from '@/lib/tech-job-actions';
import { 
  addMonths, 
  subMonths, 
  startOfMonth, 
  endOfMonth, 
  startOfWeek, 
  endOfWeek, 
  eachDayOfInterval,
  addDays,
  subDays,
  format, 
  isSameDay, 
  isSameMonth, 
  isToday
} from 'date-fns';
import { 
  ChevronLeft, 
  ChevronRight, 
  Calendar as CalendarIcon, 
  LayoutGrid, 
  List, 
  MapPin, 
  Clock, 
  CircleCheck,
  Building2,
  Briefcase,
  Wrench
} from 'lucide-react';
import { cn, formatCityState } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { JobDetailDialog } from '@/components/job-detail-dialog';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import { formatClock } from '@/lib/time-on-site';

type ViewMode = 'week' | 'month';

type ScheduleBoxProps = {
    workOrders: WorkOrder[];
    projectEntries?: ProjectScheduleEntry[];
    projectLoading?: boolean;
    projectError?: boolean;
    onStatusTransition?: (woId: string, status: WorkOrder['status']) => void;
    /** A break and a check-out share a status, so those name their action. */
    onJobAction?: (woId: string, action: TechJobAction) => void;
};

/**
 * Tactical Operational Schedule.
 * Hardened date parsing for cross-registry format synchronization.
 */
export function ScheduleBox({ workOrders, projectEntries = [], projectLoading, projectError, onStatusTransition, onJobAction }: ScheduleBoxProps) {
    const todayKey = useProjectToday();
    const [viewMode, setViewMode] = useState<ViewMode>('week');
    const [currentDate, setCurrentDate] = useState(new Date());
    const [selectedDates, setSelectedDates] = useState<Date[]>([new Date()]);
    const [selectedMission, setSelectedMission] = useState<WorkOrder | null>(null);
    const [isDetailOpen, setIsDetailOpen] = useState(false);

    const weekDays = useMemo(() => eachDayOfInterval({
        start: startOfWeek(currentDate, { weekStartsOn: 0 }),
        end: endOfWeek(currentDate, { weekStartsOn: 0 }),
    }), [currentDate]);

    const monthDays = useMemo(() => eachDayOfInterval({
        start: startOfWeek(startOfMonth(currentDate), { weekStartsOn: 0 }),
        end: endOfWeek(endOfMonth(currentDate), { weekStartsOn: 0 }),
    }), [currentDate]);

    /**
     * System-wide Session Monitor.
     * Ensures only one assignment can be "In Progress" at any time.
     */
    const activeSession = useMemo(() => {
        return workOrders.find(wo => wo.status === 'in-progress');
    }, [workOrders]);

    const isAllSelected = useMemo(() => {
        const currentDays = viewMode === 'week' 
            ? weekDays 
            : monthDays.filter(day => isSameMonth(day, currentDate));
        return currentDays.every(day => selectedDates.some(sd => isSameDay(sd, day)));
    }, [viewMode, weekDays, monthDays, selectedDates, currentDate]);

    const handleDayClick = (day: Date) => {
        const isAlreadySelected = selectedDates.some(d => isSameDay(d, day));
        if (isAlreadySelected) {
            setSelectedDates(selectedDates.filter(d => !isSameDay(d, day)));
        } else {
            setSelectedDates([...selectedDates, day]);
        }
    };

    const handleSeeAllToggle = () => {
        if (isAllSelected) {
            setSelectedDates([new Date()]);
        } else {
            const daysToSelect = viewMode === 'week' 
                ? weekDays 
                : monthDays.filter(day => isSameMonth(day, currentDate));
            setSelectedDates(daysToSelect);
        }
    };

    const eventsByDate = useMemo(() => {
      return workOrders.reduce((acc, wo) => {
        const woDate = parseLocalDate(wo.scheduleDate);
        if (woDate) {
            const dateStr = format(woDate, 'yyyy-MM-dd');
            if (!acc[dateStr]) acc[dateStr] = [];
            acc[dateStr].push(wo);
        }
        return acc;
      }, {} as Record<string, WorkOrder[]>);
    }, [workOrders]);

    const projectDates = useMemo(() => new Set([...weekDays, ...monthDays].map(d => format(d, 'yyyy-MM-dd')).filter(date => projectEntries.some(entry => entryOverlaps(entry, date)))), [projectEntries, weekDays, monthDays]);
    const selectedProjects = useMemo(() => projectEntries.filter(entry => selectedDates.some(day => entryOverlaps(entry, format(day, 'yyyy-MM-dd')))), [projectEntries, selectedDates]);

    const assignmentsForSelectedDays = useMemo(() =>
        selectedDates.flatMap(day => eventsByDate[format(day, 'yyyy-MM-dd')] || []),
    [eventsByDate, selectedDates]);

    const handlePrev = () => {
        if (viewMode === 'week') {
            setCurrentDate(subDays(currentDate, 7));
        } else {
            setCurrentDate(subMonths(currentDate, 1));
        }
    };

    const handleNext = () => {
        if (viewMode === 'week') {
            setCurrentDate(addDays(currentDate, 7));
        } else {
            setCurrentDate(addMonths(currentDate, 1));
        }
    };
    
    const handleCheckIn = (e: React.MouseEvent, workOrderId: string) => {
      e.stopPropagation();
      if (onStatusTransition) onStatusTransition(workOrderId, 'in-progress');
    };

    const handleCheckOut = (e: React.MouseEvent, workOrderId: string) => {
      e.stopPropagation();
      onJobAction?.(workOrderId, 'checkOut');
    };

    const handlePause = (e: React.MouseEvent, workOrderId: string) => {
      e.stopPropagation();
      onJobAction?.(workOrderId, 'pause');
    };

    const handleResume = (e: React.MouseEvent, workOrderId: string) => {
      e.stopPropagation();
      onJobAction?.(workOrderId, 'resume');
    };

    // Imported jobs check out off-app, so they finalize straight from on-site.
    const handleComplete = (e: React.MouseEvent, workOrderId: string) => {
      e.stopPropagation();
      if (onStatusTransition) onStatusTransition(workOrderId, 'completed');
    };

    const handleCardClick = (wo: WorkOrder) => {
        setSelectedMission(wo);
        setIsDetailOpen(true);
    };

    return (
        <>
            <div className="rounded-xl border border-border-main bg-bg-secondary p-4 sm:p-5 overflow-hidden shadow-sm">
                 <div className="flex items-center justify-between mb-4 pb-4 border-b border-border-main">
                    <div>
                        <h2 className="text-[14px] font-semibold text-text-primary flex items-center gap-2 text-left">
                            <CalendarIcon size={14} className="text-brand-red"/>
                            My schedule
                        </h2>
                    </div>
                    <div className="view-toggle">
                        <button className={cn("view-btn", { active: viewMode === 'week' })} onClick={() => setViewMode('week')}>
                            <List size={11}/> Week
                        </button>
                        <button className={cn("view-btn", { active: viewMode === 'month' })} onClick={() => setViewMode('month')}>
                            <LayoutGrid size={11}/> Month
                        </button>
                    </div>
                </div>

                <div className="cal-controls !mb-4 !flex-wrap gap-y-2">
                    <div className="cal-nav max-w-full !gap-1 sm:!gap-2">
                        <button className="nav-btn h-10 w-10 sm:h-8 sm:w-8" aria-label="Previous" onClick={handlePrev}><ChevronLeft size={16}/></button>
                        <span className="cal-period !min-w-0 px-1 !text-[12px] whitespace-nowrap text-center font-semibold sm:!min-w-[120px] sm:!text-[13px]">
                            {viewMode === 'week' 
                                ? `${format(startOfWeek(currentDate, { weekStartsOn: 0 }), 'MMM d')} – ${format(endOfWeek(currentDate, { weekStartsOn: 0 }), 'MMM d')}`
                                : format(currentDate, 'MMMM yyyy')
                            }
                        </span>
                        <button className="nav-btn h-10 w-10 sm:h-8 sm:w-8" aria-label="Next" onClick={handleNext}><ChevronRight size={16}/></button>
                        <Button 
                            variant="ghost" 
                            size="sm" 
                            onClick={handleSeeAllToggle} 
                            className={cn(
                                "h-10 sm:h-8 ml-1 px-2 sm:px-3 border border-border-main hover:bg-bg-tertiary transition-all",
                                isAllSelected && "bg-brand-red text-white border-brand-red hover:bg-brand-red-hover"
                            )}
                        >
                            {isAllSelected ? 'Reset' : 'See all'}
                        </Button>
                    </div>
                    <div className="w-full text-[12px] font-medium text-text-muted sm:w-auto">
                       {selectedDates.length === 1 ? format(selectedDates[0], 'EEEE, MMM d') : `${selectedDates.length} days selected`}
                    </div>
                </div>

                {viewMode === 'week' ? (
                    <div className="week-grid !mb-6">
                        {weekDays.map((day, idx) => {
                            const isSelected = selectedDates.some(sd => isSameDay(sd, day));
                            return (
                                <button type="button" aria-pressed={isSelected}
                                  key={`${day.toISOString()}-${idx}`} 
                                  className={cn("day-pill", {
                                    'selected': isSelected,
                                    'today': isToday(day)
                                  })}
                                  onClick={() => handleDayClick(day)}
                                >
                                    <span className="day-name">{format(day, 'EEE')}</span>
                                    <span className="day-num">{format(day, 'd')}</span>
                                    {(eventsByDate[format(day, 'yyyy-MM-dd')] || projectDates.has(format(day, 'yyyy-MM-dd'))) && <span className="day-dot" />}
                                </button>
                            )
                        })}
                    </div>
                ) : (
                    <div className="month-grid-wrap !mb-6">
                        <div className="month-header">
                            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((dayName, idx) => (
                                <div key={`${dayName}-${idx}`} className="month-header-cell">{dayName}</div>
                            ))}
                        </div>
                        <div className="month-days">
                            {monthDays.map((day, idx) => {
                                const isSelected = selectedDates.some(sd => isSameDay(sd, day));
                                return (
                                    <div 
                                      key={`${day.toISOString()}-${idx}`}
                                      className={cn("month-day !h-10 !text-xs", {
                                        'selected': isSelected,
                                        'today': isToday(day),
                                        'other-month': !isSameMonth(day, currentDate)
                                      })}
                                      onClick={() => handleDayClick(day)}
                                    >
                                        {format(day, 'd')}
                                        {(eventsByDate[format(day, 'yyyy-MM-dd')] || projectDates.has(format(day, 'yyyy-MM-dd'))) && <div className="month-day-dot"></div>}
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                )}

                <div className="space-y-3 mt-4">
                    {projectError && <p role="alert" className="text-xs text-text-red">Project schedule could not load. Refresh to retry.</p>}
                    {projectLoading && <p className="text-xs text-text-muted">Loading project schedule…</p>}
                    {selectedProjects.map(entry => <ScheduledProjectCard key={entry.projectId + ':' + entry.windowId} entry={entry} today={todayKey}/>)}
                    {assignmentsForSelectedDays.length > 0 ? (
                        assignmentsForSelectedDays.map(wo => (
                            <div key={wo.id} 
                                className={cn("job-card !mb-0 cursor-pointer group hover:border-border-main", { 'active': wo.status === 'in-progress'})}
                                onClick={() => handleCardClick(wo)}
                            >
                                <div className="job-card-inner min-w-0">
                                    <div className={cn("job-accent", { 'active-accent': wo.status === 'in-progress' })}></div>
                                    {/* Phones stack: details, then a full-width action. The row
                                        layout pushed Check in past the right edge on a long
                                        title or client name, and the card clips its overflow,
                                        so the button was unreachable instead of just tight. */}
                                    <div className="job-body !p-3 min-w-0 !flex-col !items-stretch sm:!flex-row sm:!items-center">
                                        <div className="job-left text-left min-w-0 w-full !items-stretch">
                                            <div className="flex items-center gap-2 mb-1 w-full justify-start text-left">
                                                <Badge variant="outline" className="text-[10px] uppercase tracking-wide px-1.5 bg-bg-tertiary">
                                                    {wo.projectType === 'Project' ? <Briefcase size={10} className="mr-1"/> : <Wrench size={10} className="mr-1"/>}
                                                    {wo.projectType}
                                                </Badge>
                                                <span className="job-wo !text-[11px] !px-1.5">{displayWorkOrderNumber(wo)}</span>
                                            </div>
                                            <div className="job-title-row !mb-1 !justify-start text-left w-full min-w-0">
                                                <span className="job-title !text-[13px] !font-semibold !normal-case !tracking-normal text-left w-full min-w-0 line-clamp-2 sm:line-clamp-1">{wo.title || wo.description}</span>
                                            </div>
                                            <div className="job-meta !gap-x-3 !gap-y-1 flex-wrap !justify-start text-left w-full min-w-0">
                                                <div className="job-meta-item !text-[12px] text-left font-medium text-text-secondary"><CalendarIcon size={11} className="text-brand-blue"/> {(() => { const d = parseLocalDate(wo.scheduleDate); return d ? format(d, 'EEE, MMM d') : (wo.scheduleDate || 'TBD'); })()}</div>
                                                <div className="job-meta-item !text-[12px] text-left min-w-0 max-w-full"><Building2 size={11} className="text-text-muted"/> <span className="truncate">{wo.clientName}</span></div>
                                                <div className="job-meta-item !text-[12px] text-left"><Clock size={11} className="text-accent-gold"/> {formatClock(wo.scheduleTime)}</div>
                                                <div className="job-meta-item !text-[12px] text-left min-w-0 max-w-full"><MapPin size={11} className="text-brand-red"/> <span className="truncate">{formatCityState(wo.location)}</span></div>
                                            </div>
                                        </div>
                                        <div className="job-right shrink-0 w-full sm:w-auto mt-2.5 sm:mt-0 pt-2.5 sm:pt-0 border-t border-border-sub sm:border-t-0">
                                            {wo.status === 'completed' ? (
                                                <div className="flex h-11 items-center justify-center gap-1 text-[12px] font-semibold text-text-green sm:h-auto sm:justify-start"><CircleCheck size={14}/> Done</div>
                                            ) : wo.status === 'in-progress' ? (
                                                isImported(wo) ? (
                                                    <button className="h-11 w-full sm:h-10 sm:w-auto px-3 rounded-md bg-text-green text-on-positive text-[13px] font-medium hover:bg-text-green/90" onClick={(e) => handleComplete(e, wo.id)}>
                                                        Complete
                                                    </button>
                                                ) : (
                                                    <div className="flex gap-2">
                                                        <button className="h-11 w-full sm:h-10 sm:w-auto px-3 rounded-md bg-bg-primary border border-accent-gold text-[13px] text-accent-gold font-medium hover:bg-accent-gold/10" onClick={(e) => handlePause(e, wo.id)}>
                                                            Break
                                                        </button>
                                                        <button className="h-11 w-full sm:h-10 sm:w-auto px-3 rounded-md bg-bg-primary border border-border-main text-[13px] text-text-red font-medium hover:bg-brand-red-dim" onClick={(e) => handleCheckOut(e, wo.id)}>
                                                            Check out
                                                        </button>
                                                    </div>
                                                )
                                            ) : canResume(wo) ? (
                                                // A paused job refuses a check-in, so offering
                                                // one here made checking in look broken.
                                                <button
                                                    className="h-11 w-full sm:h-10 sm:w-auto px-3 rounded-md bg-text-green text-on-positive text-[13px] font-medium hover:bg-text-green/90"
                                                    onClick={(e) => handleResume(e, wo.id)}
                                                >
                                                    Back from break
                                                </button>
                                            ) : (
                                                <button 
                                                    className="h-11 w-full sm:h-10 sm:w-auto px-3 rounded-md bg-brand-red text-white text-[13px] font-medium hover:bg-brand-red-hover disabled:opacity-50 disabled:cursor-not-allowed"
                                                    disabled={!!activeSession}
                                                    onClick={(e) => handleCheckIn(e, wo.id)}
                                                >
                                                    Check in
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))
                    ) : !selectedProjects.length && !projectError && !projectLoading ? (
                        <EmptyState compact icon={CalendarIcon} title="No jobs or projects on these days" description="Pick another day, or tap See all." />
                    ) : null}
                </div>
            </div>

            <JobDetailDialog 
                isOpen={isDetailOpen} 
                setIsOpen={setIsDetailOpen} 
                mission={selectedMission} 
            />
        </>
    );
}