'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { registerAskHost, type PendingAsk } from '@/lib/ask';

/** Draws every askConfirm() / askText() in the app. Mounted once, in the root layout. */
export function AskHost() {
  const [ask, setAsk] = useState<PendingAsk | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const current = useRef<PendingAsk | null>(null);

  useEffect(() => registerAskHost(next => {
    current.current?.resolve(null);
    current.current = next;
    setText(next.input?.value ?? '');
    setAsk(next);
    setOpen(true);
  }), []);

  const answer = (value: string | null) => {
    current.current?.resolve(value);
    current.current = null;
    setOpen(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={o => { if (!o) answer(null); }}>
      {ask && (
        <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl border-border-main bg-bg-elevated sm:max-w-md">
          <AlertDialogHeader className="text-left">
            <AlertDialogTitle className="break-words text-base font-semibold text-text-primary">{ask.title}</AlertDialogTitle>
            <AlertDialogDescription className={ask.description ? 'max-h-[45vh] overflow-y-auto whitespace-pre-line break-words text-[13px] leading-relaxed text-text-secondary' : 'sr-only'}>
              {ask.description || 'Confirm to continue, or cancel.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {ask.input && (
            <div className="space-y-1.5">
              <Label htmlFor="ask-text">{ask.input.label}</Label>
              <Textarea id="ask-text" autoFocus rows={3} value={text} onChange={e => setText(e.target.value)} />
            </div>
          )}
          <AlertDialogFooter className="gap-2 sm:space-x-0">
            <AlertDialogCancel className="mt-0">{ask.cancelLabel}</AlertDialogCancel>
            <AlertDialogAction className={ask.destructive ? buttonVariants({ variant: 'destructive' }) : undefined} onClick={() => answer(text)}>{ask.confirmLabel}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
