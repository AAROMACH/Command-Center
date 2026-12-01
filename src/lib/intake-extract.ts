/**
 * Reading a customer's emailed request out of a screenshot.
 *
 * A direct customer emails scope, contacts, an address and times; the office
 * retypes it into a new assignment or project. This extracts those fields so
 * they can be checked and applied instead.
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
  'title', 'scope', 'clientName',
  'siteContactName', 'siteContactPhone', 'siteContactEmail',
  'supportContactName', 'supportContactPhone',
  'address', 'unit',
  'date', 'startTime', 'endTime',
  'accessNotes', 'reference',
] as const;

export type ExtractFieldName = typeof EXTRACT_FIELDS[number];

export type ExtractResult = Record<ExtractFieldName, ExtractField> & {
  questions: string[];
};

export const FIELD_LABEL: Record<ExtractFieldName, string> = {
  title: 'Title',
  scope: 'Scope of work',
  clientName: 'Client',
  siteContactName: 'Site contact',
  siteContactPhone: 'Site contact phone',
  siteContactEmail: 'Site contact email',
  supportContactName: 'Tech support contact',
  supportContactPhone: 'Tech support phone',
  address: 'Site address',
  unit: 'Suite / apt / floor',
  date: 'Date',
  startTime: 'Start time',
  endTime: 'End time',
  accessNotes: 'Site access and restrictions',
  reference: 'PO / reference',
};

/** Grouping for the review panel, so related fields read together. */
export const FIELD_GROUPS: { label: string; fields: ExtractFieldName[] }[] = [
  { label: 'Work', fields: ['title', 'scope', 'reference'] },
  { label: 'Where', fields: ['clientName', 'address', 'unit'] },
  { label: 'When', fields: ['date', 'startTime', 'endTime'] },
  { label: 'Who', fields: ['siteContactName', 'siteContactPhone', 'siteContactEmail', 'supportContactName', 'supportContactPhone'] },
  { label: 'Access', fields: ['accessNotes'] },
];

export const MAX_IMAGES = 4;
/** Per image, after the client downscales. Comfortably under the route limit. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const ACCEPTED_MIME = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
/** Pasted scope text. Long enough for a forwarded thread, short of a novel. */
export const MAX_TEXT_CHARS = 12_000;

export const EXTRACT_INSTRUCTIONS = `You read a customer's service request for a low-voltage / IT field services contractor (structured cabling, cameras, AV, fiber, network racks, VoIP, access control).

The request reaches you as a screenshot or photo of an email, as pasted text, or as both. "The input" below means whichever you were given. When you get both, they are the same request: prefer the image for anything the text contradicts, since the text may have been retyped.

You pull out the facts the office needs to open a job. You are a transcriber, not an author.

THE RULE THAT MATTERS MOST — never invent:
- If a field is not in the input, return null for it. Do not guess, do not infer, do not fill in a plausible value.
- Never complete a partial value. A phone number missing digits is null, not a guessed number.
- Never convert a relative date you cannot resolve. "Next Tuesday" with no sent-date visible is null, and you ask about it in questions.
- If the input is unreadable or is not a service request, return null for every field and say so in questions.

EVIDENCE:
- For every field you fill, evidence must be the exact words from the input, copied character for character. Do not paraphrase or tidy it.
- If you cannot quote it, you cannot claim it: return null for that field.

TELLING TIMES APART — this is where most mistakes happen:
- startTime is when the tech is expected to ARRIVE or begin. "Be on site at 8", "arrival window 7-9am" (take 07:00), "first thing Monday" is not a time, it is null.
- endTime is a hard stop or expected finish: "out by 4pm", "work must be complete by 16:00", "building closes at 5".
- A duration is NOT an end time. "4 hours on site" goes in accessNotes, not endTime.
- A break, a blackout window or a quiet period is NEVER startTime or endTime. These go in accessNotes, verbatim in meaning:
  · lunch and break windows — "no work 12-1", "crew breaks 11:30-12:00"
  · site inactivity or quiet hours — "no drilling during business hours", "store closed 2-4, work then", "no loud work while patients are in"
  · after-hours or weekend-only requirements
- If a single time is given and you cannot tell whether it is arrival or completion, put it in startTime only if the wording implies arriving; otherwise leave both null and ask in questions.

TELLING CONTACTS APART:
- siteContact is the person physically at the location: who to meet, who lets you in, the store manager, the facilities lead, the onsite POC.
- supportContact is remote help, not at the site: a help desk, NOC, dispatch line, "call this number on arrival to open a ticket", an IT support number, a vendor's technical line, an 800 number.
- An 800 or 888 number is almost never a site contact.
- If the input names one person with no indication which they are, treat them as the site contact.
- If a role is given with no name (for example "ask for the store manager"), put that in siteContactName as written.

ADDRESS AND UNIT:
- address is the street address, city, state and ZIP. Do NOT put the suite, apartment, floor, building or dock in it.
- unit is that sub-location on its own: "Suite 400", "Apt 3B", "Floor 2", "Building C", "Dock 4", "Rm 118". Copy the label the customer used.
- If the input shows both a billing and a site address, take the site one and note the other in questions.

OTHER FIELD RULES:
- title: a short sentence-case summary of the work, at most 70 characters, leading with what is being done. No client name, no address. This is the one field you may compose rather than copy — evidence is the line it is based on.
- scope: WHAT IS LEFT once every other field has been lifted out, in the customer's meaning, tidied into plain sentences or short bullets.
  · Keep every concrete fact about the work: counts, rooms, buildings, floors, equipment, make and model.
  · Take OUT anything that now has its own field and do not repeat it here: the title, the client, the address and unit, the date, the times, the contacts and their numbers, the PO or reference, and the access restrictions. A fact that moved to a field must not also stay in the scope.
  · Drop greetings, sign-offs, signatures, disclaimers, footers, quoted reply chains and pleasantries entirely.
  · Do NOT put access restrictions or break windows here — those belong in accessNotes.
  · If nothing is left that describes the work, return null rather than padding it.
- accessNotes: how to get in and when work may happen. Badge, escort, check-in desk, parking, loading dock, gate code, keys, lunch and quiet windows, after-hours rules. Short lines, one restriction each.
- clientName: the company being served, preferred over an individual's name.
- phones: digits as written, formatted (313) 555-0142 when clearly a US number.
- contactEmail: lowercase.
- date: ISO yyyy-mm-dd, only if an actual calendar date is determinable from the image.
- startTime / endTime: 24-hour HH:mm.
- reference: a PO, work order, ticket or quote number if shown.

QUESTIONS:
- Specific things the office must confirm: an unresolved relative date, an ambiguous single time, two addresses, an unclear count, a missing contact, a time that might be arrival or completion.
- At most 6. Zero is a fine answer.`;

/** Appended when the caller also pasted the scope box's current contents. */
export const SCOPE_TEXT_PREAMBLE = `The text below was pasted into the scope box of a job form. Read it exactly as you would an email: pull out every field it contains, and return in the scope field only what genuinely describes the work once the rest has been lifted out.`;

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
const LONG_FIELDS: ExtractFieldName[] = ['scope', 'accessNotes'];

/**
 * Guards on the model's output.
 *
 * A field whose evidence is missing is dropped, except `title`, which the model
 * is allowed to compose. That rule does most of the work: a hallucinated phone
 * number rarely arrives with a quotable source attached.
 */
export function clampExtract(raw: unknown): ExtractResult {
  const r = (raw || {}) as Record<string, unknown>;
  const out = {} as ExtractResult;

  for (const name of EXTRACT_FIELDS) {
    const f = (r[name] || {}) as Partial<ExtractField>;
    let value = typeof f.value === 'string' ? f.value.trim() : null;
    const evidence = typeof f.evidence === 'string' ? f.evidence.trim().slice(0, 400) : null;

    if (value === '') value = null;
    if (value) {
      if (name === 'title') value = value.slice(0, 70);
      else if (LONG_FIELDS.includes(name)) value = value.slice(0, 4000);
      else value = value.slice(0, 300);
    }

    // Format guards: a malformed date or time is worse than none, because it
    // silently schedules the wrong day.
    if (value && name === 'date' && !ISO_DATE.test(value)) value = null;
    if (value && (name === 'startTime' || name === 'endTime') && !HHMM.test(value)) value = null;
    if (value && name === 'siteContactEmail' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) value = null;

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

const val = (r: ExtractResult, f: ExtractFieldName) => r[f].value || '';

/** Street address plus the unit, which is captured separately. */
function fullAddress(r: ExtractResult): string {
  const a = val(r, 'address');
  const u = val(r, 'unit');
  if (!a) return u;
  if (!u) return a;
  // "123 Main St, Warren MI" + "Suite 400" → "123 Main St, Suite 400, Warren MI"
  const parts = a.split(',');
  if (parts.length >= 2) {
    return [parts[0].trim(), u, ...parts.slice(1).map(p => p.trim())].join(', ');
  }
  return `${a}, ${u}`;
}

/**
 * Everything that has no field of its own, as labelled lines. Used for the
 * assignment's description, where there is nowhere else for it to go.
 */
function extras(r: ExtractResult, include: {
  access: boolean; siteContact: boolean; support: boolean; siteContactEmail?: boolean;
}): string {
  const lines: string[] = [];
  if (include.siteContact) {
    const site = [val(r, 'siteContactName'), val(r, 'siteContactPhone'), val(r, 'siteContactEmail')]
      .filter(Boolean).join(' · ');
    if (site) lines.push(`Site contact: ${site}`);
  } else if (include.siteContactEmail && val(r, 'siteContactEmail')) {
    // The name and phone went to their own fields; the job has nowhere to put
    // an email, so it would otherwise be silently lost.
    lines.push(`Site contact email: ${val(r, 'siteContactEmail')}`);
  }
  if (include.support) {
    const sup = [val(r, 'supportContactName'), val(r, 'supportContactPhone')]
      .filter(Boolean).join(' · ');
    if (sup) lines.push(`Tech support: ${sup}`);
  }
  if (val(r, 'endTime')) lines.push(`Expected end: ${to12Hour(val(r, 'endTime'))}`);
  if (val(r, 'reference')) lines.push(`Reference: ${val(r, 'reference')}`);
  if (include.access && val(r, 'accessNotes')) {
    lines.push('', 'Site access and restrictions:', val(r, 'accessNotes'));
  }
  return lines.join('\n').trim();
}

export type AssignmentPatch = {
  title?: string; description?: string; clientName?: string;
  location?: string; scheduleDate?: string; scheduleTime?: string;
  siteContactName?: string; siteContactPhone?: string;
};

/**
 * The site contact now has real fields on an assignment, so it goes there and
 * is no longer mixed into the scope — a number in prose is a number nobody can
 * dial from a job card.
 *
 * What still has nowhere else to live is appended under its own headings
 * rather than dropped: the site contact's EMAIL (the job keeps a name and a
 * phone only), tech support, the expected end time, the PO reference and the
 * access restrictions.
 */
export function routeToAssignment(r: ExtractResult, existingDescription = ''): AssignmentPatch {
  const patch: AssignmentPatch = {};
  if (val(r, 'title')) patch.title = val(r, 'title');
  if (val(r, 'clientName')) patch.clientName = val(r, 'clientName');

  const addr = fullAddress(r);
  if (addr) patch.location = addr;
  if (val(r, 'date')) patch.scheduleDate = val(r, 'date');
  if (val(r, 'startTime')) patch.scheduleTime = to12Hour(val(r, 'startTime'));

  if (val(r, 'siteContactName')) patch.siteContactName = val(r, 'siteContactName');
  if (val(r, 'siteContactPhone')) patch.siteContactPhone = val(r, 'siteContactPhone');

  const body = val(r, 'scope') || existingDescription;
  // The name and phone are fields now; only the email still needs the tail.
  const tail = extras(r, {
    access: true,
    // Name and phone have fields now; only the email still needs the tail.
    siteContact: false,
    siteContactEmail: true,
    support: true,
  });
  const description = [body, tail].filter(Boolean).join('\n\n').trim();
  if (description) patch.description = description;

  return patch;
}

export type ProjectPatch = {
  name?: string; scope?: string; client?: string; location?: string;
  startDate?: string; startTime?: string;
  onsiteContactName?: string; onsiteContactPhone?: string;
  siteAccessInstructions?: string;
};

/**
 * A project has real homes for most of this: the site contact has its own
 * fields, and access restrictions go to siteAccessInstructions rather than
 * being mixed into the scope.
 */
export function routeToProject(r: ExtractResult): ProjectPatch {
  const patch: ProjectPatch = {};
  if (val(r, 'title')) patch.name = val(r, 'title');
  if (val(r, 'scope')) patch.scope = val(r, 'scope');
  if (val(r, 'clientName')) patch.client = val(r, 'clientName');

  const addr = fullAddress(r);
  if (addr) patch.location = addr;
  if (val(r, 'date')) patch.startDate = val(r, 'date');
  if (val(r, 'startTime')) patch.startTime = to12Hour(val(r, 'startTime'));

  if (val(r, 'siteContactName')) patch.onsiteContactName = val(r, 'siteContactName');
  if (val(r, 'siteContactPhone')) patch.onsiteContactPhone = val(r, 'siteContactPhone');

  const access = [
    val(r, 'accessNotes'),
    extras(r, { access: false, siteContact: false, support: false }),
    val(r, 'supportContactName') || val(r, 'supportContactPhone')
      ? `Tech support: ${[val(r, 'supportContactName'), val(r, 'supportContactPhone')].filter(Boolean).join(' · ')}`
      : '',
    val(r, 'siteContactEmail') ? `Site contact email: ${val(r, 'siteContactEmail')}` : '',
  ].filter(Boolean).join('\n').trim();
  if (access) patch.siteAccessInstructions = access;

  return patch;
}

// ── Correcting where a value landed ───────────────────────────────────────

/**
 * Move an extracted value to a different field.
 *
 * The model mostly gets this right, but when it misreads a layout the whole
 * job goes wrong quietly: a client name sitting in `title` means the Client
 * box stays empty and nobody notices until dispatch. The reviewer can see
 * both the value and the words it came from, so they are better placed to
 * decide than a second model pass would be.
 *
 * Moving onto an occupied field SWAPS the two, because that is almost always
 * what happened — the model transposed a pair, and correcting one half should
 * not silently discard the other.
 */
export function reassignField(
  result: ExtractResult,
  from: ExtractFieldName,
  to: ExtractFieldName,
): ExtractResult {
  if (from === to) return result;
  return {
    ...result,
    [from]: result[to],
    [to]: result[from],
  };
}

/** Drop a value the reviewer does not want applied, keeping the rest. */
export function clearField(result: ExtractResult, field: ExtractFieldName): ExtractResult {
  return { ...result, [field]: { value: null, evidence: null } };
}

/**
 * Fields a value could plausibly be moved to, given what it looks like.
 *
 * Offering all fifteen for every value makes the common fix slow, so the
 * shape of the value narrows the list: a date can only sensibly become a
 * date, something with an @ is an email, a run of ten digits is a phone.
 * The full list is still reachable — this orders and filters a menu, it does
 * not decide anything.
 */
export function plausibleFields(value: string): ExtractFieldName[] {
  const v = (value || '').trim();
  if (!v) return [...EXTRACT_FIELDS];

  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return ['siteContactEmail'];
  if (ISO_DATE.test(v)) return ['date'];
  if (HHMM.test(v)) return ['startTime', 'endTime'];

  const digits = v.replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 11 && /^[\d\s()+.-]+$/.test(v)) {
    return ['siteContactPhone', 'supportContactPhone'];
  }

  // Long prose is a scope or an access note, never a name or a unit.
  if (v.length > 120) return ['scope', 'accessNotes', 'description' as ExtractFieldName]
    .filter(f => (EXTRACT_FIELDS as readonly string[]).includes(f)) as ExtractFieldName[];

  const short: ExtractFieldName[] = [
    'title', 'clientName', 'address', 'unit',
    'siteContactName', 'supportContactName', 'reference', 'scope', 'accessNotes',
  ];
  return short;
}
