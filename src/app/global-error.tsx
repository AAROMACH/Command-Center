'use client';

import './globals.css';
import { ErrorScreen } from '@/components/error-screen';

/** Last resort: the root layout itself failed, so this supplies its own <html>. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" className="dark">
      <body className="bg-bg-primary font-sans antialiased">
        <title>Something went wrong · Aaromach</title>
        <ErrorScreen {...props} area="App" />
      </body>
    </html>
  );
}
