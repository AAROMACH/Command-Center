/**
 * House style for assignment and project writing.
 *
 * The point is consistency: a title written by dispatch at 6am and one written
 * by the office on Friday should read the same way, and a client reading a
 * scope should see the same shape every time.
 *
 * This file is shared by the client (for the preview UI) and the server route.
 * The rules live here rather than in the prompt so they can be shown to the
 * user, tested, and overridden per company without a deploy.
 */

export type PolishKind = 'assignment' | 'project';

export type PolishField = 'title' | 'scope';

export type PolishContext = {
  clientName?: string;
  location?: string;
  jobType?: string;
  projectType?: string;
};

export type PolishResult = {
  title: string | null;
  scope: string | null;
  /** One short line per change, so the user can see what was done and why. */
  changes: string[];
  /** Facts the write-up is missing. Never guessed at — asked about. */
  questions: string[];
};

export const TITLE_MAX = 70;
export const SCOPE_MAX_WORDS = 220;

/** Shown in the UI so the house style is visible, not hidden in a prompt. */
export const STYLE_SUMMARY = {
  title: [
    'Sentence case — not ALL CAPS, not Title Case.',
    'Lead with the work performed, then the distinguishing detail.',
    `At most ${TITLE_MAX} characters.`,
    'No filler words: "job", "work", "misc", "stuff", "etc".',
    'No client name — it is already its own field.',
    'No trailing punctuation, no exclamation marks.',
  ],
  scope: [
    'Opens with one sentence stating the objective.',
    '"Work included:" as short bullets, one task each.',
    '"Not included:" only when the source actually states exclusions.',
    '"Site conditions:" only when the source states access or site notes.',
    'Plain language. No sales copy, no filler, no restating the client name.',
    `At most ${SCOPE_MAX_WORDS} words.`,
  ],
};

/**
 * The instruction sent to the model.
 *
 * The hard rule is the second block: this rewrites, it does not invent. Counts,
 * equipment, dates and conditions that are not in the source must not appear in
 * the output — a scope is a commitment to a client, and a hallucinated "12
 * drops" is a job we have to eat.
 */
export function buildInstructions(kind: PolishKind, override?: string): string {
  const noun = kind === 'assignment' ? 'work assignment' : 'project';
  return `You are an editor for a low-voltage / IT field services contractor in Metro Detroit (structured cabling, cameras, AV, fiber, network racks, VoIP, access control, industrial automation).

You rewrite the title and scope of a ${noun} so every record reads the same professional way.

DO NOT INVENT. This is the rule that matters most:
- Never add a count, measurement, part number, manufacturer, date, price or site condition that is not in the source text.
- Never resolve an ambiguity by guessing. If the source says "run some drops", the output says "run drops" and you add a question asking how many.
- Never promise work the source does not describe.
- If the source is too thin to rewrite, return null for that field and explain what is missing in questions.
- Expand an abbreviation only when it is unambiguous in this trade (cat6, AP, IDF, MDF, PoE, CCTV, NVR, VoIP). If it could mean two things, leave it as written.

TITLE RULES:
${STYLE_SUMMARY.title.map(r => `- ${r}`).join('\n')}

SCOPE RULES:
${STYLE_SUMMARY.scope.map(r => `- ${r}`).join('\n')}
- Keep every concrete fact from the source. Reorganising is fine; dropping a requirement is not.

CHANGES:
- One short line per substantive change, e.g. "Expanded 'cams' to 'cameras'" or "Split the scope into work included and exclusions".
- Do not list trivia like capitalisation unless that was the only change.

QUESTIONS:
- Specific facts the office should fill in before this goes to a tech or a client: missing counts, unstated building or floor, who supplies hardware, unclear access.
- At most 5. Zero is a fine answer.${override ? `\n\nCOMPANY OVERRIDES (these win over the rules above):\n${override}` : ''}`;
}

export const POLISH_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: ['string', 'null'],
      description: 'The rewritten title, or null if the source is too thin to rewrite.',
    },
    scope: {
      type: ['string', 'null'],
      description: 'The rewritten scope, or null if the source is too thin to rewrite.',
    },
    changes: { type: 'array', items: { type: 'string' } },
    questions: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'scope', 'changes', 'questions'],
};

/** Guards applied to whatever the model returns, before it reaches the UI. */
export function clampResult(raw: unknown): PolishResult {
  const r = (raw || {}) as Partial<Record<keyof PolishResult, unknown>>;
  const str = (v: unknown, max: number): string | null => {
    if (typeof v !== 'string') return null;
    const s = v.trim().replace(/\s+$/gm, '');
    return s ? s.slice(0, max) : null;
  };
  const list = (v: unknown, n: number, max: number): string[] =>
    Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim())
      .map(x => String(x).trim().slice(0, max)).slice(0, n) : [];

  let title = str(r.title, TITLE_MAX * 2);
  if (title) {
    // The model occasionally returns a trailing period or quotes despite the rule.
    title = title.replace(/^["'`]+|["'`.]+$/g, '').trim().slice(0, TITLE_MAX);
  }
  return {
    title: title || null,
    scope: str(r.scope, 4000),
    changes: list(r.changes, 8, 200),
    questions: list(r.questions, 5, 300),
  };
}
