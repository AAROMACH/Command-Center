
'use client';

import { localInstant } from '@/lib/project-time';
import { useState, useRef } from 'react';
import type { Technician, TimesheetLog } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { format } from 'date-fns';
import { isTech } from '@/lib/permissions';
import { isInactiveTechnician } from '@/lib/utils';

type LogAssignmentDialogProps = {
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    technicians: Technician[];
    projectId: string;
    onLogAdded: (newLog: any) => Promise<void>;
};

const defaultLogState = {
    techId: '',
    date: format(new Date(), 'yyyy-MM-dd'),
    checkOutDate: format(new Date(), 'yyyy-MM-dd'),
    checkInTime: '09:00',
    checkOutTime: '17:00',
    logSummary: '',
};

export function LogAssignmentDialog({ isOpen, setIsOpen, technicians, projectId, onLogAdded }: LogAssignmentDialogProps) {
    const [logData, setLogData] = useState(defaultLogState);
    const { toast } = useToast();

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { name, value } = e.target;
        setLogData(prev => ({ ...prev, [name]: value, ...(name === 'date' && prev.checkOutDate === prev.date ? { checkOutDate: value } : {}) }));
    };

    const handleSelectChange = (name: string, value: string) => {
        setLogData({ ...logData, [name]: value });
    };
    
    const [saving, setSaving] = useState(false);
    const entryId = useRef<string | null>(null);
    const handleSubmit = async () => {
        if (saving) return;
        try {
            if (!logData.techId) throw new Error('Choose a technician.');
            const checkInAt = localInstant(logData.date, logData.checkInTime);
            const checkOutAt = localInstant(logData.checkOutDate, logData.checkOutTime);
            if (Date.parse(checkOutAt) < Date.parse(checkInAt)) throw new Error('Set the actual check-out date and time.');
            setSaving(true);
            entryId.current ||= 'manual_' + crypto.randomUUID();
            await onLogAdded({ ...logData, entryId: entryId.current, checkInAt, checkOutAt, workSummary: logData.logSummary || 'Manual entry' });
            entryId.current = null;
            setIsOpen(false);
            setLogData(defaultLogState);
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Session not saved', description: e.message });
        } finally { setSaving(false); }
    };

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogContent keepInput className="sm:max-w-[550px] bg-bg-elevated border-border-default shadow-2xl p-0 overflow-hidden flex flex-col">
                <DialogHeader className="text-left border-b border-border-sub bg-bg-tertiary/30 p-6">
                    <DialogTitle className="text-lg font-semibold">Log a work session</DialogTitle>
                    <DialogDescription className="text-xs font-bold text-text-muted">Add a work session for project <span className="text-text-primary">{projectId.toUpperCase()}</span>.</DialogDescription>
                </DialogHeader>
                <div className="p-6 space-y-6 text-left flex-1 overflow-y-auto">
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2 text-left">
                             <Label htmlFor="techId" className="text-[10px] font-bold text-text-muted">Technician</Label>
                            <Select value={logData.techId} onValueChange={(value) => handleSelectChange('techId', value)}>
                                <SelectTrigger id="techId" className="bg-bg-primary h-10 text-xs font-bold">
                                    <SelectValue placeholder="Select technician" />
                                </SelectTrigger>
                                <SelectContent>
                                    {/* Field staff only (techs and PMs), active — no admins, clients or sales. */}
                                    {technicians.filter(t => isTech(t as any) && !isInactiveTechnician(t)).map(tech => (
                                        <SelectItem key={tech.id} value={tech.id} className="text-xs font-bold">{tech.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2 text-left">
                             <Label htmlFor="date" className="text-[10px] font-bold text-text-muted">Date</Label>
                             <Input id="date" name="date" type="date" value={logData.date} onChange={handleInputChange} className="bg-bg-primary h-10 text-xs" />
                        </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2 text-left">
                             <Label htmlFor="checkInTime" className="text-[10px] font-bold text-text-muted">Check-in</Label>
                             <Input id="checkInTime" name="checkInTime" type="time" value={logData.checkInTime} onChange={handleInputChange} className="bg-bg-primary h-10 text-xs" />
                        </div>
                        <div className="space-y-2 text-left">
                             <Label htmlFor="checkOutDate">Check-out date</Label>
                             <Input id="checkOutDate" name="checkOutDate" type="date" value={logData.checkOutDate} onChange={handleInputChange} />
                             <Label htmlFor="checkOutTime" className="text-[10px] font-bold text-text-muted">Check-out</Label>
                             <Input id="checkOutTime" name="checkOutTime" type="time" value={logData.checkOutTime} onChange={handleInputChange} className="bg-bg-primary h-10 text-xs" />
                        </div>
                    </div>
                     <div className="space-y-2 text-left">
                         <Label htmlFor="logSummary" className="text-[10px] font-bold text-text-muted">Work summary</Label>
                        <Textarea id="logSummary" name="logSummary" value={logData.logSummary} onChange={handleInputChange} className="bg-bg-primary min-h-[120px] text-xs font-medium leading-relaxed" placeholder="What was done on site, results and any problems…"/>
                    </div>
                </div>
                <DialogFooter className="p-6 border-t border-border-sub bg-bg-tertiary/30">
                    <Button variant="outline" onClick={() => setIsOpen(false)} className="h-11 px-8 font-bold uppercase text-[10px] tracking-wider">Discard</Button>
                    <Button disabled={saving} onClick={handleSubmit} className="bg-brand-red hover:bg-brand-red-hover h-11 px-10 font-bold uppercase text-[10px] tracking-wider text-white">Save session</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
