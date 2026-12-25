import Link from 'next/link';
import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const metadata = { title: 'Page not found · Aaromach' };

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-bg-primary px-6 text-center">
      <div className="rounded-full border border-border-sub bg-bg-secondary p-4">
        <Compass size={32} className="text-text-muted" aria-hidden />
      </div>
      <div className="space-y-2">
        <h1 className="text-lg font-semibold text-text-primary">We can't find that page</h1>
        <p className="max-w-sm text-sm text-text-muted">The link may be old, or the address may have a typo.</p>
      </div>
      <Button asChild><Link href="/portal-select">Go to the start page</Link></Button>
    </main>
  );
}
