import type { ElementType, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The card language of the job detail panel, as shared parts.
 *
 * The dispatch pop-up and the assignment detail page showed the same job and
 * looked like two different products: the pop-up used bordered cards with a
 * header strip and hairline-divided fields, the page used flat `p-4` boxes
 * with a heading and a definition list. Both were hand-rolled from Tailwind
 * classes, so they drifted every time either was touched.
 *
 * These are those cards. Both screens use them now, so a change to the look
 * happens once.
 */

/** A card with a header strip: icon, title, and an optional actions slot. */
export function DetailCard({ icon: Icon, title, actions, children, className, bodyClassName }: {
  icon?: ElementType;
  title: ReactNode;
  /** Buttons on the right of the header strip. */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn('overflow-hidden rounded-xl border border-border-main bg-bg-secondary', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border-sub px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {Icon && <Icon size={13} className="shrink-0 text-text-muted" />}
          <p className="truncate text-[13px] font-semibold text-text-primary">{title}</p>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children != null && <div className={bodyClassName}>{children}</div>}
    </section>
  );
}

export type DetailFieldSpec = {
  icon?: ElementType;
  label: string;
  /** Missing or empty renders as an em dash, so a card never has a blank row. */
  value?: ReactNode;
  /** Colour for the value, e.g. 'text-text-green'. */
  cls?: string;
  /** Span both columns — for a value that needs the room. */
  wide?: boolean;
  mono?: boolean;
};

/**
 * Fields in a hairline grid. The 1px gaps show the card's own background
 * through, which is what draws the dividers — so the cells, not the grid,
 * carry the surface colour.
 */
export function DetailFields({ fields, columns = 2, className }: {
  fields: DetailFieldSpec[];
  columns?: 1 | 2 | 3;
  className?: string;
}) {
  const cols = columns === 1 ? 'grid-cols-1' : columns === 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2';
  return (
    <div className={cn('grid gap-px bg-border-sub', cols, className)}>
      {fields.map(({ icon: Icon, label, value, cls, wide, mono }) => (
        <div key={label} className={cn('flex min-w-0 items-start gap-3 bg-bg-secondary p-3', wide && 'sm:col-span-full')}>
          {Icon && <Icon size={13} className="mt-0.5 shrink-0 text-text-muted" />}
          <div className="min-w-0">
            <p className="mb-0.5 text-[11px] text-text-muted">{label}</p>
            <p className={cn('break-words text-[13px] font-semibold text-text-primary', mono && 'font-mono', cls)}>
              {value === '' || value == null ? '—' : value}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** A label with a rule running off to the right, for sections inside a tab. */
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-center gap-3', className)}>
      <p className="whitespace-nowrap text-[13px] font-semibold text-text-primary">{children}</p>
      <div className="h-px flex-1 bg-border-sub" />
    </div>
  );
}

/**
 * The `|`-separated facts under a job's title — location, date, time, pay,
 * client. The pop-up had this strip and the page did not, so the page made you
 * hunt three cards for what the pop-up said in one line.
 */
export function DetailMetaRow({ items, className }: {
  items: { icon: ElementType; value: ReactNode; cls?: string }[];
  className?: string;
}) {
  const shown = items.filter(i => i.value !== '' && i.value != null);
  if (!shown.length) return null;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      {shown.map(({ icon: Icon, value, cls }, i) => (
        <span key={i} className="flex items-center gap-1.5">
          {i > 0 && <span className="-ml-1.5 mr-1 select-none text-border-sub" aria-hidden>|</span>}
          <Icon size={13} className="shrink-0 text-text-muted" />
          <span className={cn('text-[12px] text-text-secondary', cls)}>{value}</span>
        </span>
      ))}
    </div>
  );
}

/** The underline tab bar the detail pop-up uses. */
export function DetailTabBar<T extends string>({ tabs, value, onChange, className, compact = false }: {
  tabs: readonly (readonly [T, string])[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  compact?: boolean;
}) {
  return (
    // Wraps rather than scrolls: five tabs don't fit a phone on one line, and
    // a tab you have to scroll to find is a tab you don't know is there.
    <div role="group" aria-label="Assignment sections" className={cn(compact ? 'grid grid-flow-col auto-cols-fr gap-x-1 border-b border-border-main' : 'flex flex-wrap gap-x-5 border-b border-border-main', className)}>
      {tabs.map(([v, label]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          data-state={value === v ? 'active' : 'inactive'} aria-pressed={value === v}
          aria-label={label} className={cn('tab-underline -mb-px', compact ? 'min-h-[44px] min-w-0 !px-0.5 !pb-1.5 !pt-1.5 text-center !text-[11px] sm:!text-[13px]' : 'whitespace-nowrap')}>
          {compact && (label === 'Pay history' || label === 'Admin review') ? <><span className="sm:hidden">{label === 'Pay history' ? 'Pay' : 'Review'}</span><span className="hidden sm:inline">{label}</span></> : label}
        </button>
      ))}
    </div>
  );
}
