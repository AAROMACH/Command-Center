# Sales Lead Research Agent

Finds evidence-backed sales opportunities, scores them, and puts them in a
review queue. People approve and contact; the agent never does either.

Lives in the CRM: **Admin → CRM → Research** (and the Sales Portal for reps
with `admin.crm.review_research`).

## Why Gemini's Google Search grounding is not used

The obvious build would be Gemini's Grounding with Google Search. Its terms
forbid this use. From the Gemini API terms, *Grounding with Google Search →
Use Restrictions*:

> You will only use Grounding with Google Search in an application that is
> owned and operated by you and will only display the Grounded Results with
> the associated Search Suggestion(s) **to the end user who submitted the
> prompt**.

> You will not … **cache**, frame, syndicate, resell, analyze, train on, or
> otherwise learn from Grounded Results or Search Suggestions. … it is a
> violation of these terms to use Grounding with Google Search to extract or
> collect one or more of these components for another purpose (for example,
> **using programmatic or automated means to collect Links, using Links to
> build an index** …).

> You may allow end user(s) to copy and store individual Grounded Results …
> as long as you do not allow Grounded Results to be accessed or collected by
> automated or programmatic means or **to be used to create a database**.

A scheduled run has no end user. A rep reviewing the queue tomorrow did not
submit the prompt. The queue is a database built from automatically collected
links. The permitted storage carve-outs — display optimization, end-user chat
history, transient multi-step refinement, legal compliance — do not cover
sales prospecting.

So grounding is not the discovery engine. Gemini is still used, for what it is
actually good at here: reading retrieved text and turning it into structured,
classified records. It is given documents and may quote nothing else.

**If you ever add the `googleSearch` tool to this route, re-read those terms
first.** The same caution applies to `api/assistant` and
`api/site-walk/gap-check`.

## How a run works

```
  SCHEDULE                          ON DEMAND
  Bearer SALES_AGENT_SECRET         Firebase ID token
                                    + admin.crm.run_research
          └───────────────┬───────────────┘
                          ▼
   1. run lock per track — an overlapping run is refused (§10)
                          ▼
   2. DISCOVERY — official APIs, then web search
      • SAM.gov: federal solicitations by NAICS. Public API, built for this.
      • Web search: provider returns candidate URLs ONLY. Those rows are
        used to decide what to open and then DISCARDED. Each page is then
        fetched from the publisher directly, honoring robots.txt. Gated,
        paywalled or 401/403 pages are recorded as inaccessible, never
        worked around.
                          ▼
   3. no documents? the run FAILS and says why.
      It is never reported as "0 opportunities" (§10).
                          ▼
   4. EXTRACTION — one Gemini call, responseJsonSchema, no tools.
      Input is the retrieved text plus the exact URL set.
                          ▼
   5. VALIDATE — every citation must be in that URL set.
      Outside it → the model invented it → quarantined, not stored as fact.
      No evidence, intent 1, out of territory, passed deadline → rejected.
                          ▼
   6. UPSERT on dedupeKey — repeat runs update, never duplicate (§12).
      A person's decision is never overwritten by a later run.
                          ▼
   7. REVIEW QUEUE — New → Under review → Approved → Assigned
                           └→ Rejected / Duplicate / Expired / Quarantined
                          ▼
   8. APPROVE → creates a Lead, stage `new`, source `research_agent`,
      with every quote and source URL copied into the lead's timeline.
```

Step 5 is the same guard `api/site-walk/gap-check` uses when it drops catalog
codes the model invented — here it drops citations the run never retrieved.

## Intent, fit and confidence are three different numbers

Deliberately not collapsed into one score:

| | Means | Example |
|---|---|---|
| **Intent** 1–5 | How real the demand is | Evergreen vendor portal = 4, not 5 |
| **Fit** 0–100 | How well it matches what we sell | — |
| **Confidence** 0–100 | How well the evidence supports it | Unreachable page drops it hard |

Rank weights intent, territory, fit, freshness and deadline, then **scales the
result by confidence** — so an attractive opportunity we cannot substantiate
ranks low rather than averaging out to the middle. Missing evidence lowers
confidence; it is never filled in with a guess.

Intent is never mapped onto a pipeline `Stage`. `STAGES` drives probability
and forecasting, and research status is a separate axis (§9).

## Why candidates are not written to `leads`

If unapproved candidates landed in `leads`:
- `isStale()` would flag every one at 14 days,
- the morning digest would email reps about leads nobody claimed,
- `weightedValue()` would put machine guesses into the revenue forecast.

They live in `salesLeadCandidates` and only become leads when a person
approves. Firestore rules let reviewers change status and ownership but **not**
evidence, intent, scores or the dedupe key — so an approved lead's provenance
still means something.

## Configuration

| Variable | Required | What it does |
|---|---|---|
| `GEMINI_API_KEY` | yes | Extraction. Already used by the help assistant, already in `apphosting.yaml`. |
| `SALES_AGENT_SECRET` | for scheduling | Bearer token the scheduler sends. Without it, only signed-in users with `admin.crm.run_research` can start a run. |
| `SAM_GOV_API_KEY` | for federal bids | Free key from api.data.gov. |
| `RESEARCH_SEARCH_PROVIDER` | for web search | `brave`, `serper` or `tavily`. Unset = official APIs only. |
| `RESEARCH_SEARCH_API_KEY` | with a provider | That provider's key. |

### These are NOT in `apphosting.yaml`, on purpose

App Hosting resolves every `secret:` reference at rollout and **fails the
entire deploy** when one is missing from Secret Manager or the compute service
account cannot read it. Listing a key before creating it therefore takes the
whole app down — for a feature that does nothing until the key exists.

So the agent degrades honestly instead. Each source reports itself
unconfigured with the reason, and a run with no usable source fails loudly
saying which sources were unavailable, rather than returning zero
opportunities as though it had looked.

To switch it on, create the secret first, grant access, then add the entry:

```bash
printf '%s' "YOUR_VALUE" | gcloud secrets create SAM_GOV_API_KEY --data-file=-
```

```bash
firebase apphosting:secrets:grantaccess SAM_GOV_API_KEY --backend <backend-id>
```

Then add to `apphosting.yaml` and redeploy:

```yaml
  - variable: SAM_GOV_API_KEY
    secret: SAM_GOV_API_KEY
    availability:
      - RUNTIME
```

`RESEARCH_SEARCH_PROVIDER` is a plain value, not a secret, so it takes
`value: brave` rather than a `secret:` line. Do not give it `value: ''` —
an empty value is worth nothing and only adds a way for the config to be
wrong.

Tunables in Firestore at `adminConfig/salesResearch` — territory, radius,
score weights, per-track queries, document and candidate limits, lookback
days, search-request budget. Defaults are in `src/lib/sales-research.ts`.

### Before switching on a web search provider

Most consumer search APIs restrict storing their result data. Brave's terms,
for instance, bar caching or building a database from results. That is why
discovery is split in two: the provider's rows pick which pages to open and
are then thrown away, and evidence quotes come from the publisher's own page,
fetched directly under that site's terms and robots rules.

That split is a materially better position than storing SERP rows, but it is
not a legal opinion. **Confirm the provider's current terms cover retrieving
pages and storing quotes from them before enabling one.** Running on SAM.gov
alone is fully supported and needs no such call.

## Scheduling

There is no scheduler in this repo. `api/crm/digest` is also fired by
something external, and as of this writing it may not be running at all.

Until a scheduler exists the agent works from the **Run now** buttons in the
Research tab. To schedule it, POST to `/api/sales-agent/run` with
`Authorization: Bearer $SALES_AGENT_SECRET` and a track:

```bash
curl -X POST https://<host>/api/sales-agent/run \
  -H "Authorization: Bearer $SALES_AGENT_SECRET" \
  -H "content-type: application/json" \
  -d '{"track":"active_opportunity"}'
```

Proposed cadence (America/Detroit): `active_opportunity` daily at 8am,
`msp_partnership` and `local_business` Mondays at 8am.

## Cost

Token cost for extraction is small. The real driver is search requests, and
`maxSearchRequests` caps each run. Every run records its search count, token
counts and any inaccessible sources on `salesLeadRuns`, shown at the top of
the Research tab.

For reference, had grounding been usable: billed per search query on Gemini 3+
models, 5,000 free requests/month, then $14 per 1,000, with a 1,500/day
default cap — and the billed count can exceed the queries shown in the
response, because uncited intermediate queries still bill.

## No lead quota

The spec proposed 10–20 qualified leads per week. That is deliberately not a
config value: a quota invites padding, which §4 of the spec forbids in the
same breath. Treat the number as an observed output of the first few weeks.

## Honest limits

- **Gated portals stay gated.** MITN/BidNet, PlanHub, BuildingConnected,
  ConstructConnect, LinkedIn and Indeed need logins. They are listed as
  inaccessible on each run rather than quietly skipped. Real coverage is
  public partner/procurement/career pages, SAM.gov, news and planning records.
- **Script-rendered pages yield nothing.** The fetcher reads HTML, not a
  browser. Those pages are reported as unreadable.
- **`SAM_NAICS` and `ptype` need confirming** against the official parameter
  table at <https://open.gsa.gov/api/get-opportunities-public-api/> on the
  first run with a real key.
- **Structured output plus built-in tools is a Preview feature** on Gemini 3/4
  (including `gemini-3.8-flash`). This route does not rely on it — it uses a
  schema with no tools — but that is worth knowing if the design changes.
