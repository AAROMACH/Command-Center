'use client';

import { useEffect, useState } from 'react';
import { Eye, Loader2, FileDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { buildInvoicePdf, invoicePdfData, quotePdfData, type InvoicePdfData } from '@/lib/invoice-pdf';
import { withPriceBookUnits } from '@/components/invoice-pdf-button';
import type { Invoice, Quote } from '@/lib/types';

/**
 * See the document before it goes out.
 *
 * Checking a quote or an invoice meant downloading it, opening it, and
 * downloading it again after every edit — a pile of near-identical files in
 * Downloads just to answer "does this read right?". This renders the same PDF
 * the customer gets, in a dialog, from the same builder the download and the
 * email attachment use. If the three ever disagree it is a bug in one place,
 * not three.
 */
export function DocPreviewButton({
  invoice, quote, data: suppliedData, className = '', label = 'Preview', iconOnly = false,
}: {
  invoice?: Invoice;
  quote?: Quote;
  data?: InvoicePdfData;
  className?: string;
  label?: string;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const data = suppliedData ?? (invoice ? invoicePdfData(invoice) : quote ? quotePdfData(quote) : null);
  const isQuote = data?.kind === 'quote';
  const number = data?.invoiceNumber || 'draft';

  useEffect(() => {
    if (!open || !data) return;
    let cancelled = false;
    let objectUrl = '';
    setBusy(true); setError('');
    (async () => {
      try {
        const pdf = await buildInvoicePdf(await withPriceBookUnits(data));
        if (cancelled) return;
        objectUrl = URL.createObjectURL(pdf.output('blob'));
        setUrl(objectUrl);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not build the preview.');
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      // Revoked on close: a blob left attached holds the whole file in memory.
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
    // data is rebuilt each render from the same doc; the doc is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice, quote, suppliedData]);

  if (!data) return null;

  return (
    <>
      <Button
        type="button" size={iconOnly ? 'icon-sm' : 'sm'} variant="outline" className={className}
        onClick={e => { e.stopPropagation(); setOpen(true); }}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : `See the ${isQuote ? 'quote' : 'invoice'} as the customer gets it`}
      >
        <Eye size={13} aria-hidden="true" className={iconOnly ? undefined : 'mr-1.5'} />
        {!iconOnly && label}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[90vh] w-[calc(100vw-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden bg-bg-elevated p-0">
          {/* Wraps on a phone: the title and the download button cannot share
              one line at 360px, and the dialog's own close button needs room. */}
          <DialogHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border-sub p-4 pr-12">
            <DialogTitle className="min-w-0 text-[15px]">
              <span className="truncate">{isQuote ? 'Quote' : 'Invoice'} {number}</span>
              <span className="ml-2 hidden text-[11px] font-normal text-text-muted sm:inline">as the customer sees it</span>
            </DialogTitle>
            {url && (
              <a
                href={url}
                download={`Aaromach-${isQuote ? 'Quote' : 'Invoice'}-${number.replace(/[^\w-]+/g, '_')}.pdf`}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border-sub px-3 text-[12px] font-medium text-text-secondary hover:text-text-primary"
              >
                <FileDown size={13} /> Download
              </a>
            )}
          </DialogHeader>

          <div className="min-h-0 flex-1 bg-bg-primary">
            {busy && (
              <div className="flex h-full items-center justify-center gap-2 text-[12px] text-text-muted">
                <Loader2 size={14} className="animate-spin" /> Building the preview…
              </div>
            )}
            {!busy && error && (
              <div className="flex h-full items-center justify-center p-6 text-center text-[12px] text-text-red">
                {error}
              </div>
            )}
            {!busy && !error && url && (
              <iframe src={url} title={`${isQuote ? 'Quote' : 'Invoice'} ${number}`} className="h-full w-full border-0" />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Preview for an invoice row. */
export const InvoicePreviewButton = ({ invoice, className }: { invoice: Invoice; className?: string }) =>
  <DocPreviewButton invoice={invoice} className={className} label="Preview invoice PDF" iconOnly />;

/** Preview for a quote row. */
export const QuotePreviewButton = ({ quote, className }: { quote: Quote; className?: string }) =>
  <DocPreviewButton quote={quote} className={className} />;
