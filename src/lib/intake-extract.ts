/**
 * Reading a customer's emailed request out of a screenshot.
 *
 * A direct customer emails scope, a site contact, an address and a time; the
 * office screenshots it and retypes it into a new assignment or project. This
 * extracts those fields so they can be reviewed and applied instead.
 *
 * Every field carries the verbatim text it came from. That is the check against
 * a confident wrong answer: the reviewer compares the value to the quote beside
 * it rather than trusting the extraction.
 */

export type ExtractField = {
  value: string | null;
  /** The exact words from the image this came from. Null when not found. */
  evidence: string | null;
};

export const EXTRACT_FIELDS = [
  'title', 'scope', 'clientName', 'contactName', 'contactPhone', 'contactEmail',
  'address', 'date', 'time', 'reference',
] as const;

export type ExtractFieldName = typeof EXTRACT_FIELDS[number];

export type ExtractResult = Record<ExtractFieldName, ExtractField> & {
  questions: string[];
};

export const FIELD_LABEL: Record<ExtractFieldName, string> = {
  title: 'Title',
  scope: 'Scope of work',
  clientName: 'Client',
  contactName: 'Site contact',
  contactPhone: 'Contact phone',
  contactEmail: 'Contact email',
  address: 'Site address',
  date: 'Date',
  time: 'Time',
  reference: 'PO / reference',
};

export const MAX_IMAGES = 4;
/** Per image, after the client downscales. Comfortably under the route limit. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const ACCEPTED_MIME = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];

export const EXTRACT_INSTRUCTIONS = `You read a screenshot or photo of a customer's emailed service request for a low-voltage / IT field services contractor (structured cabling, cameras, AV, fiber, network racks, VoIP, access control).

You pull out the facts the office needs to open a job. You are a transcriber, not an author.

THE RULE THAT MATTERS MOST — never invent:
- If a field is not in the image, return null for it. Do not guess, do not infer from context, do not fill in a plausible value.
- Never complete a partial value. A phone number missing digits is null, not a guessed number.
- Never convert a relative date you cannot resolve. "Next Tuesday" with no sent-date visible is null, and you ask about it in questions.
- If the image is unreadable, blurred or is not a service request at all, return null for every field and say so in questions.

EVIDENCE:
- For every field you fill, evidence must be the exact words from the image, copied character for character. Do not paraphrase it, do not clean it up.
- If you cannot quote it, you cannot claim it: return null for that field.

FIELD RULES:
- title: a short sentence-case summary of the work, at most 70 characters, leading with what is being done. No client name, no address. This is the one field you may compose rather than copy — evidence is the line it is based on.
- scope: what the customer is asking for, in their meaning but tidied into plain sentences or short bullets. Keep every concrete fact: counts, rooms, buildings, equipment. Drop greetings, signatures, disclaimers and email footers.
- clientName: the company being served. Prefer the company name over the individual's name.
- contactName: the person to meet or call on site.
- contactPhone: digits as written, formatted (313) 555-0142 when it is clearly a US number.
- contactEmail: lowercase.
- address: the SITE address where the work happens. If the email shows both a billing and a site address, take the site one and note the other in questions.
- date: ISO yyyy-mm-dd. Only if an actual calendar date is determinable from the image.
- time: 24-hour HH:mm. A window like "8-10am" takes the start, 08:00, and you note the window in questions.
- reference: a PO number, work order number, ticket or quote number if shown.

QUESTIONS:
- Specific things the office must confirm: an unresolved relative date, a time window, two addresses, an unclear count, a missing contact.
- At most 6. Zero is a fine answer.`;

const FIELD_SCHEMA = {
  type: 'object',
  properties: {
    value: { type: ['string', 'null'] },
    evidence: {
      type: ['string', 'null'],
      description: 'Exact words from the image, copied character for character.',
    },
  },
  required: ['value', 'evidence'],
};

export const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    ...Object.fromEntries(EXTRACT_FIELDS.map(f => [f, FIELD_SCHEMA])),
    questions: { type: 'array', items: { type: 'string' } },
  },
  required: [...EXTRACT_FIELDS, 'questions'],
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Guards on the model's output.
 *
 * A field whose evidence is missing is dropped, except `title`, which the model
 * is allowed to compose. That one rule does most of the work: a hallucinated
 * phone number rarely arrives with a quotable source attached.
 */
export function clampExtract(raw: unknown): ExtractResult {
  const r = (raw || {}) as Record<string, unknown>;
  const out = {} as ExtractResult;

  for (const name of EXTRACT_FIELDS) {
    const f = (r[name] || {}) as Partial<ExtractField>;
    let value = typeof f.value === 'string' ? f.value.trim() : null;
    const evidence = typeof f.evidence === 'string' ? f.evidence.trim().slice(0, 400) : null;

    if (value === '') value = null;
    if (value && name === 'title') value = value.slice(0, 70);
    if (value && name === 'scope') value = value.slice(0, 4000);
    if (value && name !== 'title' && name !== 'scope') value = value.slice(0, 300);

    // Format guards: a malformed date or time is worse than none, because it
    // silently schedules the wrong day.
    if (value && name === 'date' && !ISO_DATE.test(value)) value = null;
    if (value && name === 'time' && !HHMM.test(value)) value = null;
    if (value && name === 'contactEmail' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) value = null;

    // No quotable source means we do not carry the claim (title excepted).
    if (value && name !== 'title' && !evidence) value = null;

    out[name] = { value, evidence: value ? evidence : null };
  }

  out.questions = Array.isArray(r.questions)
    ? r.questions.filter(q => typeof q === 'string' && q.trim())
      .map(q => String(q).trim().slice(0, 300)).slice(0, 6)
    : [];

  return out;
}

/** "14:30" → "02:30 PM", matching the scheduleTime field's existing format. */
export function to12Hour(hhmm: string): string {
  const m = HHMM.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const period = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${m[2]} ${period}`;
}

export function anyExtracted(r: ExtractResult | null): boolean {
  return !!r && EXTRACT_FIELDS.some(f => r[f].value);
}
