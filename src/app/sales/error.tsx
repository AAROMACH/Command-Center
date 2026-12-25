'use client';

import { ErrorScreen } from '@/components/error-screen';

export default function SalesError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen {...props} area="Sales" />;
}
