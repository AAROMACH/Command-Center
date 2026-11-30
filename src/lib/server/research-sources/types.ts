import 'server-only';

/**
 * Discovery sources for the sales research agent.
 *
 * Every source returns the same shape so the run route does not care where a
 * document came from. Two kinds exist today:
 *
 *   • Official APIs built for programmatic access (SAM.gov and friends).
 *     These carry their own terms, which permit retrieving and storing the
 *     records they serve.
 *   • A general web search provider, used only to find candidate pages.
 *
 * What is NOT here, deliberately: Gemini's own Grounding with Google Search.
 * Its terms bar caching or storing Grounded Results and explicitly bar using
 * programmatic means to collect Links or build a database from them, which is
 * exactly what this agent does. See docs/sales-research-agent.md.
 */

/** One retrieved document a candidate can cite. */
export type SourceDocument = {
  /** The publisher's own URL. Never a provider redirect. */
  url: string;
  title: string;
  /** Text actually retrieved from this URL — the only thing quotable. */
  text: string;
  /** Where it came from, for evidence provenance. */
  sourceType: import('@/lib/types').EvidenceSourceType;
  /** Publication date when the source states one. Never inferred. */
  publishedAt?: string | null;
  /** A stable id from the upstream system, when it has one. */
  externalId?: string | null;
  /** Bid close date and similar, when the source states one. */
  deadline?: string | null;
  /** Which adapter produced this. */
  source: string;
};

/** A source that could not be reached — surfaced, never silently dropped. */
export type InaccessibleSource = { source: string; reason: string };

export type DiscoveryResult = {
  documents: SourceDocument[];
  inaccessible: InaccessibleSource[];
  /** Billable searches/requests this adapter made, for cost reporting. */
  requestCount: number;
};

export type DiscoveryQuery = {
  /** Free-text queries, for providers that take them. */
  queries: string[];
  /** Only consider postings at or after this date. */
  postedSince: Date;
  /** Hard cap on documents returned, so one run cannot run away. */
  limit: number;
};

export interface DiscoverySource {
  /** Stable identifier recorded on each run. */
  readonly id: string;
  readonly label: string;
  /** False when the required key or config is missing — reported, not thrown. */
  isConfigured(): boolean;
  /** Why it is not configured, for the run's inaccessible list. */
  unconfiguredReason(): string;
  discover(q: DiscoveryQuery): Promise<DiscoveryResult>;
}
