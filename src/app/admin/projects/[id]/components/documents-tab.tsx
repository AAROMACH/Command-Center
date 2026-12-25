'use client';

import type { Project, ProjectDocument, Phase, Task } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Upload,
  FileText,
  Image as ImageIcon,
  Eye,
  Archive,
  ArchiveRestore,
  LockKeyhole,
  Milestone,
  Plus,
  User,
  FileSpreadsheet,
  Check,
  X,
  Type,
  Loader2
} from 'lucide-react';
import React, { useState } from 'react';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { canManageDocumentArchive, documentArchiveBlock, isArchivedDocument } from '@/lib/project-document-retention';
import { useAuth } from '@/contexts/auth-context';
import { auth, db } from '@/lib/firebase';
import { NotificationService } from '@/lib/notification-service';
import { uploadFile } from '@/lib/upload';
import { DocumentViewer } from '@/components/document-viewer';
import { doc, setDoc } from 'firebase/firestore';
import { createDocId } from '@/lib/generateId';
import { ID_PREFIXES } from '@/lib/constants';
import { format } from 'date-fns';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

type DocumentsTabProps = {
    project: Project;
    documents: ProjectDocument[];
};

const DocIcon = ({ type }: { type: ProjectDocument['type'] }) => {
    if (type === 'pdf') return <FileText className="text-brand-red"/>;
    if (type === 'img') return <ImageIcon className="text-text-green"/>;
    if (type === 'doc') return <FileText className="text-text-secondary"/>;

    if (type === 'csv') return <FileSpreadsheet className="text-text-green"/>;
    return <FileText className="text-text-muted"/>;
};

export function DocumentsTab({ project, documents }: DocumentsTabProps) {
    const { toast } = useToast();
    const { user } = useAuth();
    const canArchive = canManageDocumentArchive(user, user?.id, project);
    const [archivingId, setArchivingId] = useState<string | null>(null);
    // Naming Dialog State
    const [isNamingOpen, setIsNamingOpen] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [customName, setCustomName] = useState("");
    const [pendingUpload, setPendingUpload] = useState<{
        file: File;
        phaseId?: string;
        taskId?: string;
    } | null>(null);

    const activeDocs = documents.filter(d => !isArchivedDocument(d));
    const archivedDocs = documents.filter(isArchivedDocument);
    const phaseIds = new Set((project.phases || []).map(p => p.id));
    const preSiteDocs = activeDocs.filter(d => !d.phaseId || !phaseIds.has(d.phaseId));

    const handleFileSelect = (file: File, phaseId?: string, taskId?: string) => {
        if (file.size > 10 * 1024 * 1024) {
            toast({
                variant: 'destructive',
                title: 'Payload Error',
                description: 'File size exceeds the 10MB security threshold.',
            });
            return;
        }
        setPendingUpload({ file, phaseId, taskId });
        setCustomName("");
        setIsNamingOpen(true);
    };

    const handleExecuteUpload = async () => {
        if (!pendingUpload) return;
        const { file, phaseId, taskId } = pendingUpload;

        const extension = file.name.split('.').pop()?.toLowerCase();
        let type: ProjectDocument['type'] = 'other';
        if (extension === 'pdf') type = 'pdf';
        else if (['jpg', 'jpeg', 'png', 'webp'].includes(extension || '')) type = 'img';
        else if (['doc', 'docx', 'txt'].includes(extension || '')) type = 'doc';
        else if (extension === 'csv') type = 'csv';

        const displayName = customName.trim() || file.name;
        setIsUploading(true);

        try {
            const storagePath = `projectDocuments/${project.id}/${Date.now()}-${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
            const { url, size } = await uploadFile(storagePath, file);

            const docData: any = {
                projectId: project.id,
                name: displayName,
                originalName: file.name,
                type: type,
                label: taskId ? 'Completion Evidence' : phaseId ? 'Phase Asset' : 'Pre-Site Document',
                uploader: auth.currentUser?.displayName || auth.currentUser?.email || 'Team member',
                uploadDate: format(new Date(), 'MM-dd-yyyy'),
                size,
                url,
            };

            if (phaseId) docData.phaseId = phaseId;
            if (taskId) docData.taskId = taskId;

            const docId = await createDocId(ID_PREFIXES.PROJECT_DOCUMENT);
            await setDoc(doc(db, 'projectDocuments', docId), { ...docData, id: docId });
            NotificationService.notifyProjectManagers(project.id, 'Document added', `${docData.uploader} added "${displayName}" to ${project.name}.`);
            toast({
                title: "Document uploaded",
                description: `${displayName} was added to the project.`,
            });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Upload Failed', description: e.message });
        } finally {
            setIsUploading(false);
            setIsNamingOpen(false);
            setPendingUpload(null);
        }
    };

    const handleArchiveDoc = async (document: ProjectDocument, action: 'archive' | 'restore') => {
        if (!canArchive || archivingId) return;
        if (action === 'archive' && documentArchiveBlock(document, project, [], activeDocs)) return;
        if (action === 'archive' && !confirm(`Archive "${document.name}"? It will move to Archived documents. The original file, history, permissions and existing links remain intact. You can restore it.`)) return;
        setArchivingId(document.id);
        try {
            const token = await auth.currentUser?.getIdToken();
            if (!token) throw new Error('Sign in again.');
            const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/documents/${encodeURIComponent(document.id)}/retention`, {
                method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ action })
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Document status could not be saved.');
            toast({ title: action === 'archive' ? 'Document archived' : 'Document restored',
                description: action === 'archive' ? 'File and existing links retained.' : 'File is back in active documents.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Document not changed', description: e.message });
        } finally { setArchivingId(null); }
    };

    // Opens the file in the in-app viewer (it has its own Download button),
    // so documents can be read without saving them to the device.
    const [viewing, setViewing] = useState<ProjectDocument | null>(null);
    const openPreview = (doc: ProjectDocument) => {
        setViewing(doc);
    };

    return (
        <div className="space-y-6">
            <div>
                <div className="flex items-center justify-between mb-2 px-1">
                    <h3 className="text-[10px] font-bold uppercase tracking-wider text-brand-red flex items-center gap-2">
                        <FileText size={14}/>
                        Pre-Site Documents
                    </h3>
                    <label className="cursor-pointer">
                        <Input 
                            type="file" 
                            className="hidden" 
                            onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
                        />
                        <div className="inline-flex h-6 items-center gap-1 rounded border border-border-sub bg-bg-secondary px-2 text-[10px] font-bold uppercase tracking-wider hover:bg-bg-tertiary transition-colors">
                            <Plus size={10} className="mr-1"/> Add Document
                        </div>
                    </label>
                </div>
                
                <div className="doc-list small border border-border-sub rounded-md bg-bg-secondary/30">
                    {preSiteDocs.length > 0 ? preSiteDocs.map(doc => {
                        const hasAlias = doc.originalName && doc.originalName !== doc.name;
                        return (
                            <div key={doc.id} className="doc-row small !py-2 !px-3 border-b border-border-sub last:border-none flex items-center justify-between">
                                <button type="button" className="flex items-center gap-3 overflow-hidden flex-1 min-w-0 text-left hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-red" aria-label={`Preview ${doc.name}`} onClick={() => openPreview(doc)}>
                                    <div className="doc-icon small !h-6 !w-6 !bg-bg-tertiary flex items-center justify-center rounded border border-border-sub">
                                        <DocIcon type={doc.type} />
                                    </div>
                                    <div className="min-w-0 text-left">
                                        <div className="text-[11px] font-bold text-text-primary truncate">{doc.name}</div>
                                        {hasAlias && (
                                            <div className="text-[10px] text-text-muted font-medium truncate opacity-60 ">{doc.originalName}</div>
                                        )}
                                        <div className="flex items-center gap-2 text-[10px] text-text-muted font-bold uppercase tracking-wider mt-0.5">
                                            <span>{doc.size}</span>
                                            <span className="flex items-center gap-0.5"><User size={7}/> {doc.uploader}</span>
                                            <span>{doc.uploadDate}</span>
                                        </div>
                                    </div>
                                </button>
                                <div className="flex items-center gap-0.5">
                                    <Button variant="ghost" size="icon" className="h-6 w-6 text-text-muted hover:text-text-primary" aria-label={`Preview ${doc.name}`} onClick={() => openPreview(doc)}><Eye size={12} /></Button>
                                    {canArchive && (documentArchiveBlock(doc, project, [], activeDocs)
                                        ? <span title="Referenced or evidence document — retained" aria-label="Protected evidence" className="text-text-muted px-2"><LockKeyhole size={12}/></span>
                                        : <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`Archive ${doc.name}`} disabled={!!archivingId} onClick={() => handleArchiveDoc(doc, 'archive')}><Archive size={12} /></Button>)}
                                </div>
                            </div>
                        )
                    }) : (
                        <div className="p-3 text-center">
                            <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider ">No pre-site documents yet</p>
                        </div>
                    )}
                </div>
            </div>

            <div className="space-y-3">
                 <h3 className="text-[10px] font-bold uppercase tracking-wider text-brand-red flex items-center gap-2 px-1">
                    <Milestone size={14}/>
                    Phase Verification
                 </h3>
                 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-left">
                    {(project.phases || []).map(phase => (
                        <MilestoneDocuments 
                            key={phase.id} 
                            phase={phase} 
                            documents={activeDocs}
                            onUpload={handleFileSelect} 
                            onDownload={openPreview}
                        />
                    ))}
                 </div>
            </div>

            {archivedDocs.length > 0 && (
                <details className="rounded-md border border-border-sub bg-bg-secondary/30 p-3">
                    <summary className="cursor-pointer text-sm font-semibold">Archived documents ({archivedDocs.length})</summary>
                    <p className="text-xs text-text-muted mt-2">Archived files are retained. Existing permissions and download links are unchanged.</p>
                    <div className="mt-2 space-y-2">
                        {archivedDocs.map(d => (
                            <div key={d.id} className="flex items-center gap-2 min-w-0 border-t border-border-sub pt-2">
                                <button type="button" onClick={() => openPreview(d)} className="min-w-0 flex-1 text-left" aria-label={`Preview archived ${d.name}`}>
                                    <div className="truncate font-medium text-sm">{d.name}</div>
                                    <div className="text-xs text-text-muted">Archived {d.archivedAt?.slice(0, 10)}</div>
                                </button>
                                {canArchive && <Button variant="outline" size="sm" disabled={!!archivingId} onClick={() => handleArchiveDoc(d, 'restore')} aria-label={`Restore ${d.name}`}><ArchiveRestore size={14} className="mr-1"/> Restore</Button>}
                            </div>
                        ))}
                    </div>
                </details>
            )}

            <DocumentViewer doc={viewing} onOpenChange={o => { if (!o) setViewing(null); }} />

            {/* ASSET NAMING TERMINAL */}
            <Dialog open={isNamingOpen} onOpenChange={setIsNamingOpen}>
                <DialogContent keepInput className="sm:max-w-[450px] bg-bg-elevated border-border-default shadow-2xl p-0 overflow-hidden">
                    <DialogHeader className="p-6 pb-2 border-b border-border-sub bg-bg-tertiary/30 text-left">
                        <div className="flex items-center gap-2 mb-1">
                            <Type className="text-brand-red h-5 w-5" />
                            <DialogTitle className="text-lg font-bold">Name this file</DialogTitle>
                        </div>
                        <DialogDescription className="text-xs font-bold text-text-muted">Optionally give this file a descriptive name.</DialogDescription>
                    </DialogHeader>
                    <div className="p-6 space-y-4 text-left">
                        <div className="space-y-2">
                            <Label className="text-[10px] font-bold text-text-muted ml-1">File name (optional)</Label>
                            <Input 
                                placeholder="e.g. Main Lobby Wiring Diagram" 
                                value={customName}
                                onChange={e => setCustomName(e.target.value)}
                                className="bg-bg-primary h-11 text-xs font-bold tracking-wide"
                                autoFocus
                            />
                        </div>
                        <div className="p-3 rounded-lg bg-bg-secondary border border-border-sub space-y-1">
                            <p className="text-[10px] font-bold text-text-muted">Original Filename</p>
                            <p className="text-[10px] font-mono text-text-primary truncate">{pendingUpload?.file.name}</p>
                        </div>
                    </div>
                    <DialogFooter className="p-6 border-t border-border-default bg-bg-tertiary/30 gap-3">
                        <Button variant="outline" onClick={() => setIsNamingOpen(false)} className="flex-1 uppercase font-bold text-[10px] tracking-wider h-11">Discard</Button>
                        <Button onClick={handleExecuteUpload} disabled={isUploading} className="flex-1 bg-brand-red hover:bg-brand-red-hover uppercase font-bold text-[10px] tracking-wider h-11 text-white">
                            {isUploading ? <Loader2 size={16} className="mr-2 animate-spin" /> : <Upload size={16} className="mr-2" />}
                            {isUploading ? 'Uploading...' : 'Upload'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

        </div>
    );
}

function MilestoneDocuments({ 
    phase, 
    documents, 
    onUpload,
    onDownload
}: { 
    phase: Phase, 
    documents: ProjectDocument[], 
    onUpload: (file: File, phaseId?: string, taskId?: string) => void,
    onDownload: (doc: ProjectDocument) => void
}) {
    const requiredPhotoTasks = (phase.tasks || []).filter(task => task.requiresPhoto);

    const findPhotosForTask = (taskId: string) => {
        return documents.filter(doc => doc.taskId === taskId && doc.type === 'img');
    };
    
    const otherPhaseDocs = documents.filter(doc => doc.phaseId === phase.id && !doc.taskId);

    return (
        <div className="field-group !p-0 overflow-hidden border border-border-sub bg-bg-secondary/50">
             <header className="bg-bg-tertiary/50 !py-1.5 !px-3 border-b border-border-sub flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <div className="h-3.5 w-3.5 rounded-full bg-brand-red text-[10px] font-bold text-white flex items-center justify-center">{phase.phaseNumber}</div>
                    <h4 className="text-[10px] font-bold text-text-primary uppercase tracking-wider truncate max-w-[120px]">{phase.name}</h4>
                </div>
                <span className="text-[10px] font-bold text-text-muted uppercase tracking-wider">{requiredPhotoTasks.length} Targets</span>
             </header>
             <div className="p-3 space-y-3">
                <div className="space-y-2">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-text-muted block border-b border-border-sub/30 pb-0.5">Field Documentation Feed</label>
                    {requiredPhotoTasks.length > 0 ? (
                        <div className="space-y-3">
                            {requiredPhotoTasks.map(task => {
                                const taskPhotos = findPhotosForTask(task.id);
                                return (
                                    <div key={task.id} className="space-y-1.5">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-1.5">
                                                <div className={cn("h-1 w-1 rounded-full", task.isCompleted ? "bg-text-green" : "bg-text-muted")} />
                                                <span className={cn("text-[10px] font-bold uppercase tracking-tight", task.isCompleted ? 'text-text-primary' : 'text-text-muted')}>{task.name}</span>
                                            </div>
                                            <label className="cursor-pointer">
                                                <Input 
                                                    type="file" 
                                                    className="hidden" 
                                                    onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0], phase.id, task.id)}
                                                    accept="image/*"
                                                />
                                                <div className="inline-flex h-5 items-center gap-1 rounded border border-border-sub bg-bg-primary px-1.5 text-[10px] font-bold uppercase tracking-wider hover:bg-bg-tertiary transition-colors">
                                                    <Plus size={8} className="mr-0.5"/> Photo
                                                </div>
                                            </label>
                                        </div>
                                        
                                        {taskPhotos.length > 0 ? (
                                            <div className="grid grid-cols-4 gap-1.5">
                                                {taskPhotos.map(photo => {
                                                    const hasAlias = photo.originalName && photo.originalName !== photo.name;
                                                    return (
                                                        <div key={photo.id} className="group relative aspect-video rounded border border-border-sub bg-bg-primary overflow-hidden">
                                                            <button type="button" aria-label={`Preview ${photo.name}`} onClick={() => onDownload(photo)} className="absolute inset-0 h-full w-full">
                                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                                <img src={photo.url || ''} alt={photo.name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover transition-transform group-hover:scale-110" />
                                                            </button>
                                                            <div className="absolute inset-0 bg-black/70 pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex flex-col justify-end p-1">
                                                                <p className="text-[10px] text-white font-bold truncate">{photo.name}</p>
                                                                {hasAlias && (
                                                                    <p className="text-[10px] text-white/60 truncate leading-none">{photo.originalName}</p>
                                                                )}
                                                                <p className="text-[10px] text-text-muted flex items-center gap-0.5 mt-0.5"><User size={6}/> {photo.uploader}</p>
                                                                <div className="pointer-events-auto flex gap-1 mt-0.5">
                                                                    <button className="p-0.5 rounded bg-white/10 hover:bg-white/20 text-white" aria-label={`Preview ${photo.name}`} onClick={() => onDownload(photo)}><Eye size={10}/></button>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        ) : (
                                            <div className="p-1.5 text-center border border-dashed border-border-sub rounded bg-bg-primary/20">
                                                <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider ">Awaiting evidence</p>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                         <div className="p-2 text-center border border-dashed border-border-sub rounded text-[10px] text-text-muted font-bold uppercase tracking-wider opacity-60">No documentation targets</div>
                    )}
                </div>

                <div className="pt-1.5 border-t border-border-sub/30">
                    <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Phase files</label>
                        <label className="cursor-pointer">
                            <Input 
                                type="file" 
                                className="hidden" 
                                onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0], phase.id)}
                            />
                            <div className="inline-flex h-5 items-center gap-1 rounded border border-border-sub bg-bg-primary px-1.5 text-[10px] font-bold uppercase tracking-wider hover:bg-bg-tertiary transition-colors">
                                Upload
                            </div>
                        </label>
                    </div>
                    <div className="space-y-1">
                        {otherPhaseDocs.length > 0 ? otherPhaseDocs.map(doc => {
                             const hasAlias = doc.originalName && doc.originalName !== doc.name;
                             return (
                                <div key={doc.id} className="flex items-center justify-between p-1.5 rounded bg-bg-primary border border-border-sub hover:border-text-muted transition-colors">
                                    <button type="button" aria-label={`Preview ${doc.name}`} onClick={() => onDownload(doc)} className="flex items-center gap-2 overflow-hidden flex-1 min-w-0 text-left">
                                        <div className="h-5 w-5 flex-shrink-0 flex items-center justify-center text-text-muted">
                                            <DocIcon type={doc.type} />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="text-[11px] font-bold text-text-primary truncate">{doc.name}</div>
                                            {hasAlias && (
                                                <div className="text-[10px] text-text-muted truncate opacity-60 leading-none">{doc.originalName}</div>
                                            )}
                                            <div className="text-[10px] text-text-muted font-bold flex items-center gap-1.5 mt-0.5">
                                                <span>{doc.size}</span>
                                                <span>•</span>
                                                <span className="truncate">{doc.uploader}</span>
                                            </div>
                                        </div>
                                    </button>
                                    <div className="flex gap-0.5">
                                        <Button variant="ghost" size="icon" className="h-5 w-5" aria-label={`Preview ${doc.name}`} onClick={() => onDownload(doc)}><Eye size={10} /></Button>
                                    </div>
                                </div>
                            )
                        }) : (
                             <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider mb-1 px-1">No phase assets</p>
                        )}
                    </div>
                </div>
             </div>
        </div>
    )
}