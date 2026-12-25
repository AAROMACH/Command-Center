import type { ReactNode } from 'react';
import { type LucideIcon } from 'lucide-react';
import { BackLink } from '@/components/nav-history';
import { DocumentTitle } from '@/components/document-title';
import { cn } from '@/lib/utils';

/**
 * The top of every page: small eyebrow, title, one-line description and an
 * actions slot (buttons, search, filters). Optional back link for detail
 * pages. Uses the shared .page-* classes in globals.css.
 */
export function PageHeader({ eyebrow, icon: Icon, title, subtitle, actions, back, className }: {
    eyebrow?: string;
    icon?: LucideIcon;
    title: ReactNode;
    subtitle?: ReactNode;
    actions?: ReactNode;
    back?: { href: string; label: string };
    className?: string;
}) {
    return (
        <header className={cn('page-header', className)}>
            {typeof title === 'string' && title && <DocumentTitle title={title} />}
            <div className="min-w-0 text-left">
                {/* Goes to the page you came from, not a fixed parent — see
                    lib/nav-history. `back` is the fallback for a deep link. */}
                {back && <BackLink href={back.href} label={back.label} />}
                {eyebrow && (
                    <p className="page-eyebrow flex items-center gap-1.5">
                        {Icon && <Icon size={12} />}
                        {eyebrow}
                    </p>
                )}
                <h1 className="page-title">{title}</h1>
                {subtitle && <p className="page-subtitle">{subtitle}</p>}
            </div>
            {actions && <div className="page-header-right">{actions}</div>}
        </header>
    );
}
