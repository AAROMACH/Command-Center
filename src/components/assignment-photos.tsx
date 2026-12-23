'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '@/lib/firebase';
import { ASSIGNMENT_PHOTO_TYPES, photoUploadError, type AssignmentPhoto } from '@/lib/assignment-photos';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Camera, Image as ImageIcon, RefreshCw, X } from 'lucide-react';

function endpoint(assignmentId: string, photoId?: string) {
  return '/api/assignment-photos?' + new URLSearchParams({ assignmentId, ...(photoId ? { photoId } : {}) });
}

async function photoRequest(url: string, init?: RequestInit): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to access job photos.');
  const response = await fetch(url, { ...init, cache: 'no-store', headers: {
    ...init?.headers, Authorization: 'Bearer ' + await user.getIdToken(),
  } });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || 'Photo request failed. Try again.');
  }
  return response;
}

function PhotoTile({ photo, assignmentId }: { photo: AssignmentPhoto; assignmentId: string }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [visible, setVisible] = useState(false);
  const [open, setOpen] = useState(false);
  const tile = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = tile.current;
    if (!target || visible) return;
    if (!('IntersectionObserver' in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let objectUrl = '';
    void photoRequest(endpoint(assignmentId, photo.id), { signal: controller.signal })
      .then(response => response.blob()).then(blob => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setFailed(false);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assignmentId, photo.id, retry, visible]);
  const date = photo.uploadedAt ? new Date(photo.uploadedAt).toLocaleString() : '';
  return (
    <div ref={tile} className="min-w-0 overflow-hidden rounded-xl border border-border-sub bg-bg-primary">
      {url ? (
        <button type="button" className="block w-full bg-bg-tertiary focus-visible:outline focus-visible:outline-2" aria-label={'Preview ' + photo.name} onClick={() => setOpen(true)}>
          {/* Authenticated object URL, not a public or externally hosted image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={photo.name} onError={() => { setFailed(true); setUrl(''); }} className="aspect-square w-full object-cover" />
        </button>
      ) : (
        <div className="flex aspect-square flex-col items-center justify-center gap-2 p-2 text-center text-xs text-text-muted">
          <ImageIcon size={24} aria-hidden />
          {failed ? <Button size="sm" variant="outline" onClick={() => { setFailed(false); setRetry(n => n + 1); }}>Retry preview</Button> : <span>Loading photo…</span>}
        </div>
      )}
      <div className="p-2">
        <p className="truncate text-xs font-semibold text-text-primary" title={photo.name}>{photo.name}</p>
        <p className="text-[11px] text-text-muted">{date || 'Uploaded photo'}</p>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-auto">
          <DialogHeader><DialogTitle className="break-all">{photo.name}</DialogTitle></DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {url && <img src={url} alt={photo.name} className="max-h-[70vh] w-full object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type PendingPhoto = { id: string; file: File; error?: string };

export function AssignmentPhotos({ assignmentId, canUpload, active }: { assignmentId: string; canUpload: boolean; active: boolean }) {
  const [photos, setPhotos] = useState<AssignmentPhoto[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selectionError, setSelectionError] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(24);
  const uploadedOrPending = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const uploadRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoadError('');
    try {
      const response = await photoRequest(endpoint(assignmentId), { signal: controller.signal });
      const data: { photos: AssignmentPhoto[] } = await response.json();
      if (!controller.signal.aborted) setPhotos(data.photos);
    } catch (error) {
      if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Could not load photos.');
    }
  }, [assignmentId]);

  useEffect(() => { if (active) void refresh(); }, [active, refresh]);
  useEffect(() => () => { requestRef.current?.abort(); uploadRef.current?.abort(); }, []);

  function choose(files: FileList | null) {
    if (!files || busy || !canUpload) return;
    const valid: PendingPhoto[] = [];
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      const error = photoUploadError(file);
      if (error) errors.push(file.name + ': ' + error);
      else if (pending.length + valid.length < 20) valid.push({ id: crypto.randomUUID(), file });
      else errors.push(file.name + ': upload up to 20 at a time.');
    }
    setSelectionError(errors.join(' '));
    setPending(old => [...old, ...valid]);
    setMessage('');
  }

  async function upload() {
    if (uploadedOrPending.current || !pending.length || !canUpload) return;
    uploadedOrPending.current = true;
    setBusy(true);
    setMessage('');
    const controller = new AbortController();
    uploadRef.current = controller;
    let successes = 0;
    let failures = 0;
    try {
      for (const item of pending) {
        if (controller.signal.aborted) break;
        try {
          const data = new FormData();
          data.append('photo', item.file);
          data.append('uploadId', item.id);
          await photoRequest(endpoint(assignmentId), { method: 'POST', body: data, signal: controller.signal });
          successes++;
          setPending(old => old.filter(p => p.id !== item.id));
        } catch (error) {
          if (controller.signal.aborted) break;
          failures++;
          setPending(old => old.map(p => p.id === item.id ? { ...p, error: error instanceof Error ? error.message : 'Upload failed.' } : p));
        }
      }
      if (!controller.signal.aborted) {
        setMessage(`${successes} uploaded${failures ? `; ${failures} failed. Retry the remaining images.` : '.'}`);
        await refresh();
      }
    } finally {
      uploadedOrPending.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border-main bg-bg-secondary p-4" aria-label="Job photos">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><Camera size={16} /> Job photos {photos && <span className="text-text-muted">({photos.length})</span>}</h3>
          <p className="mt-1 text-xs text-text-muted">Site, before-and-after, and closeout photos for this manual work order.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void refresh()} aria-label="Refresh job photos"><RefreshCw size={14} className="mr-1" /> Refresh</Button>
      </div>
      {canUpload && <div className="space-y-3 rounded-lg border border-border-sub bg-bg-primary/40 p-3">
        <label className="block text-xs font-semibold text-text-primary" htmlFor={'job-photo-input-' + assignmentId}>Add photos</label>
        <input id={'job-photo-input-' + assignmentId} type="file" accept={ASSIGNMENT_PHOTO_TYPES.join(',')} multiple disabled={busy}
          onChange={event => { choose(event.target.files); event.target.value = ''; }} className="block w-full text-xs text-text-secondary file:mr-2 file:rounded-md file:border file:border-border-main file:bg-bg-secondary file:px-3 file:py-2 file:text-text-primary" />
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border-main bg-bg-secondary px-3 py-2 text-xs font-medium text-text-primary focus-within:outline focus-within:outline-2">
          <Camera size={14} aria-hidden /> Take photo
          <input type="file" accept="image/*" capture="environment" disabled={busy} className="sr-only"
            onChange={event => { choose(event.target.files); event.target.value = ''; }} />
        </label>
        <p className="text-xs text-text-muted">JPG, PNG, WebP and GIF; up to 10 MB each. For unsupported formats, choose a compatible copy.</p>
        {selectionError && <p role="alert" className="break-words text-xs text-brand-red">{selectionError}</p>}
        {pending.length > 0 && <>
          <ul className="space-y-2">{pending.map(item => <li key={item.id} className="flex items-center justify-between gap-2 text-xs text-text-secondary">
            <div className="min-w-0"><p className="truncate">{item.file.name}</p>{item.error && <p role="alert" className="break-words text-brand-red">{item.error}</p>}</div>
            <Button size="icon" variant="ghost" disabled={busy} aria-label={'Remove ' + item.file.name} onClick={() => setPending(old => old.filter(p => p.id !== item.id))}><X size={15} /></Button>
          </li>)}</ul>
          <Button disabled={busy} onClick={() => void upload()}>{busy ? 'Uploading…' : `Upload ${pending.length} photo${pending.length === 1 ? '' : 's'}`}</Button>
        </>}
        {message && <p role="status" className="text-xs text-text-secondary">{message}</p>}
      </div>}
      {loadError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-text-muted"><span>{loadError}</span><Button variant="outline" size="sm" onClick={() => void refresh()}>Retry</Button></div>
       : !photos ? <p role="status" className="text-xs text-text-muted">Loading photos…</p>
       : !photos.length ? <p className="py-8 text-center text-sm text-text-muted">No photos have been uploaded for this work order.</p>
       : <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {photos.slice(0, limit).map(photo => <PhotoTile key={photo.id} photo={photo} assignmentId={assignmentId} />)}
          </div>
          {photos.length > limit && <Button variant="outline" onClick={() => setLimit(n => n + 24)}>Show more photos</Button>}
       </>}
    </section>
  );
}
