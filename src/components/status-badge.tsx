import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { statusLabel, statusTone, TONE_BADGE, type StatusKind } from '@/lib/status-styles';

/** A status chip colored by the shared status map (lib/status-styles.ts). */
export function StatusBadge({ kind, value, label, className, as }: { kind: StatusKind; value: string | null | undefined; label?: string; className?: string; as?: 'span' }) {
    return (
        <Badge as={as} variant={TONE_BADGE[statusTone(kind, value)]} className={cn('text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap', className)}>
            {label ?? statusLabel(value)}
        </Badge>
    );
}
