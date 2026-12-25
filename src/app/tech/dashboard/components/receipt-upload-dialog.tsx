'use client';

import { useState, useMemo, useRef } from 'react';
import Image from 'next/image';
import type { WorkOrder, Project } from '@/lib/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Receipt,
  Loader2,
  Sparkles,
  Check,
  X,
  Camera,
  Search,
  FileText,
  Briefcase,
  Upload,
  Eye
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { db } from '@/lib/firebase';
import { collection, addDoc } from 'firebase/firestore';
import { uploadFile } from '@/lib/upload';
import { NotificationService } from '@/lib/notification-service';
import { cents } from '@/lib/display-money';

type ReceiptUploadDialogProps = {
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    workOrders: WorkOrder[];
    projects: Project[];
    techId: string;
    techName: string;
};

export function ReceiptUploadDialog({ isOpen, setIsOpen, workOrders, projects, techId, techName }: ReceiptUploadDialogProps) {
    const [step, setStep] = useState<'upload' | 'extracting' | 'review'>('upload');
    const [extractionProgress, setExtractionProgress] = useState(0);
    const [isSaving, setIsSaving] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);
    const uploadedFileRef = useRef<File | null>(null);
    const [receiptImage, setReceiptImage] = useState<string | null>(null);
    const [extractedData, setExtractedData] = useState({
        merchant: '',
        date: '',
        amount: '',
        relatedId: '',
        relatedName: '',
        relatedType: '' as 'Assignment' | 'Project' | ''
    });
    const [purchaseType, setPurchaseType] = useState<'personal' | 'company'>('personal');
    const [description, setDescription] = useState('');
    const isCompany = purchaseType === 'company';
    const { toast } = useToast();

    const handleFileClick = () => {
        fileInputRef.current?.click();
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        uploadedFileRef.current = file;
        const reader = new FileReader();
        reader.onloadend = () => {
            setReceiptImage(reader.result as string);
            setStep('extracting');
            runExtractionAnimation();
        };
        reader.readAsDataURL(file);
    };

    const runExtractionAnimation = () => {
        let progress = 0;
        const today = new Date().toISOString().split('T')[0];
        const interval = setInterval(() => {
            progress += 20;
            setExtractionProgress(progress);
            if (progress >= 100) {
                clearInterval(interval);
                setExtractedData(prev => ({ ...prev, date: today }));
                setStep('review');
            }
        }, 200);
    };

    const handleSave = async () => {
        if (!extractedData.merchant || !extractedData.amount || (isCompany ? !description.trim() : !extractedData.relatedId)) {
            toast({
                variant: 'destructive',
                title: 'Missing details',
                description: isCompany ? 'Enter the vendor, amount and what was purchased.' : 'Enter the vendor and amount, and pick a job or project.',
            });
            return;
        }
        const amount = parseFloat(extractedData.amount);
        if (isNaN(amount) || amount <= 0) {
            toast({ variant: 'destructive', title: 'Invalid amount', description: 'Enter a valid dollar amount.' });
            return;
        }

        setIsSaving(true);
        try {
            let receiptPhotoUrl: string | undefined;
            if (uploadedFileRef.current) {
                const ext = uploadedFileRef.current.name.split('.').pop() || 'jpg';
                const path = `receipts/${techId}/${Date.now()}.${ext}`;
                const result = await uploadFile(path, uploadedFileRef.current, { contentType: uploadedFileRef.current.type });
                receiptPhotoUrl = result.url;
            }

            const now = new Date().toISOString();
            const reimbursementDoc: Record<string, unknown> = {
                techId,
                techName,
                type: 'receipt',
                status: 'pending',
                amount,
                vendorName: extractedData.merchant,
                purchaseDate: extractedData.date,
                purchaseType,
                ...(description.trim() && { description: description.trim() }),
                submittedAt: now,
                createdAt: now,
            };

            if (receiptPhotoUrl) {
                reimbursementDoc.receiptPhotoUrls = [receiptPhotoUrl];
            }

            if (isCompany) {
                // Company stock / tools: no job.
            } else if (extractedData.relatedType === 'Assignment') {
                reimbursementDoc.relatedJobId = extractedData.relatedId;
                reimbursementDoc.relatedJobTitle = extractedData.relatedName;
            } else if (extractedData.relatedType === 'Project') {
                reimbursementDoc.relatedProjectId = extractedData.relatedId;
            }

            await addDoc(collection(db, 'reimbursements'), reimbursementDoc);
            NotificationService.notifyPayrollAdmins(isCompany ? 'Company purchase submitted' : 'Reimbursement requested',
                `${techName || 'A technician'} submitted a $${cents(amount)} ${isCompany ? 'company purchase' : 'receipt'} from ${extractedData.merchant}${description.trim() ? `: ${description.trim().slice(0, 120)}` : ''}.`).catch(() => {});

            toast({
                title: 'Receipt submitted',
                description: `$${cents(amount)} sent for review.`,
            });
            resetAndClose();
        } catch (err) {
            console.error('Receipt save error:', err);
            toast({ variant: 'destructive', title: 'Could not submit receipt', description: 'Could not submit receipt. Please try again.' });
        } finally {
            setIsSaving(false);
        }
    };

    const resetAndClose = () => {
        setStep('upload');
        setExtractionProgress(0);
        setSearchQuery('');
        setReceiptImage(null);
        uploadedFileRef.current = null;
        setExtractedData({ merchant: '', date: '', amount: '', relatedId: '', relatedName: '', relatedType: '' });
        setPurchaseType('personal');
        setDescription('');
        setIsOpen(false);
    };

    const searchableItems = useMemo(() => {
        const woItems = workOrders.map(wo => ({
            id: wo.id,
            name: `${wo.id.toUpperCase()} - ${wo.description}`,
            type: 'Assignment' as const,
            icon: FileText
        }));
        const projItems = projects.map(p => ({
            id: p.id,
            name: p.name,
            type: 'Project' as const,
            icon: Briefcase
        }));
        return [...woItems, ...projItems];
    }, [workOrders, projects]);

    const filteredItems = useMemo(() => {
        if (!searchQuery) return searchableItems;
        const lowerQuery = searchQuery.toLowerCase();
        return searchableItems.filter(item =>
            item.name.toLowerCase().includes(lowerQuery) ||
            item.type.toLowerCase().includes(lowerQuery)
        );
    }, [searchQuery, searchableItems]);

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogContent keepInput className="sm:max-w-[550px] bg-bg-elevated border-border-default max-h-[90vh] overflow-hidden flex flex-col p-0 shadow-2xl">
                <DialogHeader className="p-6 pb-2 text-left">
                    <div className="flex items-center gap-2 mb-1">
                        <Receipt className="text-brand-red h-5 w-5" />
                        <DialogTitle className="text-lg font-semibold">Add a receipt</DialogTitle>
                    </div>
                    <DialogDescription className="text-[12px] text-text-muted">Every expense needs a photo of the receipt. Personal reimbursements go with a job; company purchases are stock or tools the company keeps.</DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto px-6 py-4">
                    {step === 'upload' && (
                        <div className="space-y-4">
                            <input
                                type="file"
                                ref={fileInputRef}
                                className="hidden"
                                accept="image/*"
                                capture="environment"
                                onChange={handleFileChange}
                            />
                            <div
                                className="border-2 border-dashed border-border-main rounded-lg p-16 text-center hover:border-brand-red hover:bg-brand-red-dim/5 transition-all cursor-pointer group"
                                onClick={handleFileClick}
                            >
                                <div className="flex justify-center mb-6">
                                    <div className="p-6 bg-bg-secondary rounded-full group-hover:bg-brand-red group-hover:text-white transition-colors">
                                        <Camera size={48} />
                                    </div>
                                </div>
                                <p className="text-[14px] font-semibold mb-1 text-text-primary">Take a receipt photo</p>
                                <p className="text-[12px] text-text-muted">Take a photo or select from your device</p>
                            </div>

                            <div className="p-4 rounded-lg bg-bg-secondary/50 border border-border-sub text-center">
                                <p className="text-[12px] text-text-muted leading-relaxed">
                                    Add the photo first — the other fields open after that.
                                </p>
                            </div>
                        </div>
                    )}

                    {step === 'extracting' && (
                        <div className="text-center py-16 space-y-8">
                            <div className="flex justify-center">
                                <Loader2 size={56} className="animate-spin text-brand-red" />
                            </div>
                            <div className="space-y-3">
                                <div className="flex items-center justify-center gap-2 text-accent-gold">
                                    <Sparkles size={18} />
                                    <p className="text-[14px] font-semibold">Processing receipt</p>
                                </div>
                                <p className="text-[12px] text-text-muted max-w-[300px] mx-auto">Getting the form ready…</p>
                            </div>
                            <div className="px-12">
                                <Progress value={extractionProgress} className="h-1 bg-bg-secondary" />
                            </div>
                        </div>
                    )}

                    {step === 'review' && (
                        <div className="space-y-6">
                            {receiptImage && (
                                <div className="relative aspect-[4/3] w-full rounded-lg overflow-hidden border border-border-sub bg-bg-primary">
                                    <div className="absolute top-2 left-2 z-10">
                                        <div className="flex items-center gap-1.5 bg-black/60 backdrop-blur-md px-2 py-1 rounded border border-white/10 text-[10px] font-semibold uppercase text-white tracking-wider">
                                            <Eye size={10} /> Your photo
                                        </div>
                                    </div>
                                    <Image
                                        src={receiptImage}
                                        alt="Receipt original"
                                        fill
                                        className="object-contain"
                                    />
                                </div>
                            )}

                            <div className="space-y-1.5 text-left">
                                <Label className="text-[12px] font-semibold text-text-muted">Type *</Label>
                                <Select value={purchaseType} onValueChange={v => setPurchaseType(v as 'personal' | 'company')}>
                                    <SelectTrigger className="h-10 text-xs bg-bg-primary border-border-sub"><SelectValue /></SelectTrigger>
                                    <SelectContent className="bg-bg-elevated border-border-main">
                                        <SelectItem value="personal" className="text-xs">Personal reimbursement</SelectItem>
                                        <SelectItem value="company" className="text-xs">Company purchase (shop stock / tools)</SelectItem>
                                    </SelectContent>
                                </Select>
                                {isCompany && <p className="text-[12px] text-text-muted">Stock or tools the company keeps, not for a specific job. You still get reimbursed.</p>}
                            </div>

                            <div className="space-y-1.5 text-left">
                                <Label className="text-[12px] font-semibold text-text-muted">What was purchased{isCompany ? ' *' : ''}</Label>
                                <Input
                                    placeholder={isCompany ? 'e.g. 2 boxes Cat6 RJ45 pass-through' : 'e.g. Anchors and zip ties'}
                                    value={description}
                                    onChange={(e) => setDescription(e.target.value)}
                                    className="h-10 text-xs bg-bg-primary border-border-sub focus:border-brand-red"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1.5 text-left">
                                    <Label className="text-[12px] font-semibold text-text-muted">Vendor</Label>
                                    <Input
                                        placeholder="e.g. Home Depot"
                                        value={extractedData.merchant}
                                        onChange={(e) => setExtractedData({...extractedData, merchant: e.target.value})}
                                        className="h-10 text-xs bg-bg-primary border-border-sub focus:border-brand-red font-bold"
                                    />
                                </div>
                                <div className="space-y-1.5 text-left">
                                    <Label className="text-[12px] font-semibold text-text-muted">Total amount ($)</Label>
                                    <Input
                                        placeholder="0.00"
                                        value={extractedData.amount}
                                        onChange={(e) => setExtractedData({...extractedData, amount: e.target.value})}
                                        className="h-10 text-xs bg-bg-primary border-border-sub font-mono focus:border-brand-red text-text-green font-bold"
                                    />
                                </div>
                            </div>

                            <div className="space-y-1.5 text-left">
                                <Label className="text-[12px] font-semibold text-text-muted">Date</Label>
                                <Input
                                    type="date"
                                    value={extractedData.date}
                                    onChange={(e) => setExtractedData({...extractedData, date: e.target.value})}
                                    className="h-10 text-xs bg-bg-primary border-border-sub focus:border-brand-red"
                                />
                            </div>

                            {!isCompany && <div className="space-y-2 text-left">
                                <Label className="text-[12px] font-semibold text-text-muted">Job or project</Label>
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
                                    <Input
                                        placeholder="Search jobs and projects"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="h-10 pl-9 text-xs bg-bg-primary border-border-sub focus:border-brand-red font-bold"
                                    />
                                </div>

                                <div className="border border-border-sub rounded-md overflow-hidden bg-bg-primary mt-2">
                                    <ScrollArea className="h-[120px]">
                                        <div className="p-1 space-y-1">
                                            {filteredItems.length > 0 ? filteredItems.map(item => {
                                                const isSelected = extractedData.relatedId === item.id;
                                                return (
                                                    <button
                                                        key={item.id}
                                                        onClick={() => setExtractedData({...extractedData, relatedId: item.id, relatedName: item.name, relatedType: item.type})}
                                                        className={cn(
                                                            'w-full flex items-center justify-between p-2 rounded text-left transition-colors',
                                                            isSelected ? 'bg-brand-red text-white' : 'hover:bg-bg-secondary text-text-secondary'
                                                        )}
                                                    >
                                                        <div className="flex items-center gap-3">
                                                            <item.icon size={14} className={isSelected ? 'text-white' : 'text-text-muted'} />
                                                            <div>
                                                                <p className={cn('text-[13px] font-medium', isSelected ? 'text-white' : 'text-text-primary')}>{item.name}</p>
                                                                <p className={cn('text-[11px]', isSelected ? 'text-white/80' : 'text-text-muted')}>{item.type}</p>
                                                            </div>
                                                        </div>
                                                        {isSelected && <Check size={14} />}
                                                    </button>
                                                );
                                            }) : (
                                                <div className="text-center py-8 text-[12px] text-text-muted">No matches</div>
                                            )}
                                        </div>
                                    </ScrollArea>
                                </div>
                            </div>}
                        </div>
                    )}
                </div>

                <DialogFooter className="border-t border-border-default p-6 bg-bg-secondary/30">
                    <Button variant="outline" onClick={resetAndClose} disabled={isSaving} className="h-10 flex-1">
                        <X size={16} className="mr-2" /> Cancel
                    </Button>
                    {step === 'review' && (
                        <Button
                            onClick={handleSave}
                            className="h-10 bg-brand-red hover:bg-brand-red-hover flex-1"
                            disabled={(isCompany ? !description.trim() : !extractedData.relatedId) || isSaving}
                        >
                            {isSaving ? <Loader2 size={14} className="mr-2 animate-spin" /> : <Upload size={16} className="mr-2" />}
                            {isSaving ? 'Uploading...' : 'Submit receipt'}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
