/**
 * askConfirm / askText: the app's own version of the browser's confirm() and
 * prompt(). Same one-line use (`if (!(await askConfirm('Delete this?'))) return;`)
 * but drawn by the app: on brand, readable on a phone, and it names the action
 * on the button instead of "OK". <AskHost /> in the root layout shows them.
 */
export type Ask = {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
  /** Set for askText: the box's starting text and label. */
  input?: { value: string; label: string };
};
type Pending = Ask & { resolve: (answer: string | null) => void };

const DESTRUCTIVE = /^(delete|remove|disconnect|archive|clear|unlink|void)\b/i;

/** "Delete X? This can't be undone." → a title, an explanation and a "Delete" button. */
export function askFromMessage(message: string, options: Partial<Ask> = {}): Ask {
  const text = message.trim();
  const cut = text.indexOf('?');
  const title = options.title ?? (cut >= 0 ? text.slice(0, cut + 1) : text);
  const rest = options.title ? text : cut >= 0 ? text.slice(cut + 1).trim() : '';
  const verb = title.match(/^[A-Za-z]+/)?.[0] || '';
  const destructive = options.destructive ?? DESTRUCTIVE.test(title);
  return {
    title,
    description: options.description ?? (rest || undefined),
    confirmLabel: options.confirmLabel ?? (destructive && verb ? verb : 'Continue'),
    cancelLabel: options.cancelLabel ?? 'Cancel',
    destructive,
    input: options.input,
  };
}

let show: ((p: Pending) => void) | null = null;
/** The host registers itself; returns its clean-up. */
export function registerAskHost(fn: (p: Pending) => void) {
  show = fn;
  return () => { if (show === fn) show = null; };
}

function open(ask: Ask): Promise<string | null> {
  return new Promise(resolve => {
    // No host on screen: refuse rather than do something nobody agreed to.
    if (!show) { resolve(null); return; }
    show({ ...ask, resolve });
  });
}

/** True only when the person presses the action button. */
export async function askConfirm(message: string, options?: Partial<Ask>): Promise<boolean> {
  return (await open(askFromMessage(message, options))) !== null;
}

/** The typed text, or null when cancelled. */
export async function askText(title: string, options: { value?: string; label: string; description?: string; confirmLabel?: string }): Promise<string | null> {
  return open({ title, description: options.description, confirmLabel: options.confirmLabel ?? 'Save', cancelLabel: 'Cancel', destructive: false,
    input: { value: options.value ?? '', label: options.label } });
}
export type { Pending as PendingAsk };
