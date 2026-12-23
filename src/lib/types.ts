import type { ClientLaborRate } from './client-labor-rates';

// Subroles. Each value belongs to exactly one portal (see SUBROLE_DEFINITIONS
// in permissions.ts) and carries a preset permission set. The stored `roles`
// field on a user IS the subrole array. safety_officer / training_coordinator
// were removed — do not reintroduce them.
export type AppRole =
  | 'super_admin'
  | 'dispatch_admin'
  | 'payroll_admin'
  | 'project_manager'
  | 'project_lead'
  | 'field_technician'
  | 'client'
  | 'sales';

export type AdminMessage = {
  id: string;
  senderId: string;
  senderName: string;
  subject: string;
  body: string;
  timestamp: string;
  expiresAt?: string;
  isLocked?: boolean;
  type: 'critical' | 'warning' | 'info' | 'success';
  targetPortal: 'admin' | 'tech' | 'client' | 'all';
  /** How often the pop-up comes back after "Got it", until it expires
   *  (components/announcement-banner). Missing = 'once'. */
  repeat?: 'once' | 'open' | 'hourly' | 'daily';
};

export type ReliabilityTier = 'Elite' | 'Reliable' | 'Monitored' | 'Restricted' | 'Suspended Review';

export type ReliabilityEventCategory = 'critical_failure' | 'operational_friction' | 'positive_recovery';

export type ReliabilityEvent = {
  id: string;
  techId: string;
  eventType: string;
  scoreChange: number;
  reason: string;
  relatedAssignmentId?: string;
  relatedWeeklyLogId?: string;
  relatedTicketId?: string;
  createdAt: string;
  createdBy: string;
  eventSource: 'automatic' | 'manual';
  eventKey?: string;
  category: ReliabilityEventCategory;
};

export type NotificationPreferences = {
  email: boolean;
  sms: boolean;
  push: boolean;
  /** Phone notifications from the Android app (FCM). Missing = on. */
  phone?: boolean;
  /** Older per-event on/off switches; missing = on. Superseded by eventChannels. */
  events?: Record<string, boolean>;
  /** Per event, which outside channels it goes to (Settings grid). Missing =
   *  fall back to the channel switch and events[event]. The bell always gets it. */
  eventChannels?: Record<string, Partial<Record<'phone' | 'email' | 'sms', boolean>>>;
  /** Specific alerts (lib/notification-events ALERT_TYPES ids) switched off:
   *  they stay in the bell but never go to phone, email or text. */
  mutedAlerts?: string[];
};

export type Notification = {
  id: string;
  userId: string;
  type: 'email' | 'sms' | 'push';
  title: string;
  body: string;
  timestamp: string;
  status: 'sent' | 'failed' | 'pending';
  relatedEntityId?: string;
  relatedEntityType?: 'assignment' | 'project' | 'request' | 'lead' | 'weeklyLog' | 'message' | 'quote' | 'invoice' | 'user';
  /** In-app alert dismissed from the bell. */
  read?: boolean;
};

export type SlaStatus = 'on-track' | 'at-risk' | 'breached' | 'met';

/**
 * One row of a job's event history.
 *
 * `date` is the event's timestamp. New rows write a full ISO string; rows
 * written before that fix hold a date-only 'MM-dd-yyyy', which parses to local
 * midnight — the reason every older event rendered as 12:00 AM, and the reason
 * site-time location matching missed (lib/assignment-events). `at` has always
 * carried the true ISO instant, so readers prefer it and fall back to `date`.
 *
 * The declared `type` values are the ones the tech flow writes; several call
 * sites also write 'tech_swapped', 'helper_added' and 'helper_removed', which
 * lib/assignment-events classifies by wording.
 */
export type AssignmentHistoryEntry = {
  type: 'tech_swap' | 'tech_add' | 'tech_remove' | 'status_change' | 'note' | 'revisit' | (string & {});
  date: string;
  details: string;
  user: string;
  /** True ISO instant. Also makes each entry unique so arrayUnion can't collapse two real events. */
  at?: string;
  /** GPS fix taken on the tech's phone when the action happened. */
  lat?: number | null;
  lng?: number | null;
  /** Verdict against the job's own coordinates at the time (lib/site-presence). */
  onSite?: boolean | null;
  distanceMi?: number | null;
  /** Place name, when one could be resolved. Never a bare coordinate pair. */
  place?: string | null;
};

export type WorkOrder = {
  updatedAt?: string;
  id: string;
  workOrderId?: string;
  shortId?: string;
  techId?: string;
  title: string;
  description: string;
  location: string;
  locationText?: string;
  requiredSkills: string[];
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'unassigned' | 'assigned' | 'confirmed' | 'on-my-way' | 'in-progress' | 'checked-out' | 'completed' | 'archived' | 'cancelled';
  /** Tech-reported terminal outcome when a job won't be completed. */
  techOutcome?: 'cancelled' | 'did_not_do';
  /** Tech who recorded techOutcome (user id / display name / ISO time). */
  techOutcomeBy?: string;
  techOutcomeByName?: string;
  techOutcomeAt?: string;
  assignedTechnicianId?: string | null;
  assignedTechIds?: string[];
  additionalTechnicianIds?: string[];
  /** Each helper's own workflow on this job, keyed by helper uid (lib/helper-progress). */
  helperProgress?: Record<string, import('./helper-progress').HelperProgress>;
  clientName: string;
  projectType: 'Installation' | 'Troubleshooting' | 'Maintenance' | 'Survey' | 'Repair' | 'Decommission' | string;
  jobType?: string;
  scheduleDate: string;
  scheduleTime: string;
  /** What the TECH is paid. Payroll reads this (lib/payroll effectiveJobPay).
   *  It is not what the client is charged — that is `billRate`. */
  pay: number;
  payType: 'fixed' | 'hourly' | 'blended';
  blendedFixedPay?: number;
  blendedIncludedHours?: number;
  blendedHourlyRate?: number;
  /**
   * What the CLIENT is charged for labor on this job, pre-filled from their
   * rate card (lib/client-labor-rates) when the job is created.
   *
   * `pay` used to serve as both the tech's pay and the invoice price, so the
   * client was billed whatever the tech earned and a client rate rise would
   * have raised tech pay. Unset on older jobs, and jobPrice() then falls back
   * to `pay` exactly as before.
   */
  billRate?: number | null;
  billRateUnit?: 'hour' | 'flat' | null;
  /** The rate card entry this came from ('Standard', 'After hours'). */
  billRateLabel?: string | null;
  isAcknowledged?: boolean;
  isImported?: boolean;
  source?: 'Imported' | 'Manual' | 'Client';
  /**
   * Who the tech asks for at the building. Optional — plenty of jobs have no
   * named contact. Chosen from the client's stored CRM contacts where the
   * customer is on record, typed otherwise (lib/client-contacts).
   *
   * Before these existed, an extracted contact was appended as prose to the
   * scope of work, where nothing could dial it.
   */
  siteContactName?: string;
  siteContactPhone?: string;
  /**
   * The lead tech's own time on site (helpers keep theirs in helperProgress).
   * Both are ISO instants and drive the Site time card in lib/assignment-events.
   */
  checkInAt?: string;
  checkOutAt?: string;
  /** Admin corrections, separate from raw GPS and trip facts. */
  siteTimeCorrections?: Record<string, import('./site-time-corrections').SiteTimeCorrection>;
  /**
   * Set while the lead is on a break. A pause and a real check-out both leave
   * the job 'checked-out', so without this the app cannot tell whether the
   * next step is to resume or to mark the job complete.
   */
  breakStartedAt?: string | null;
  /** The trip record currently open for the lead, if any. */
  activeTripLogId?: string | null;
  history?: AssignmentHistoryEntry[];
  notes?: string;
  reimbursements?: FinancialRecord[];
  finalPay?: number;
  payChangeRequest?: {
    pay: number;
    payType: 'fixed' | 'hourly' | 'blended';
    requestedBy: string;
    requestedAt: string;
  };
  auditReimbursement?: number;
  auditOverhead?: number;
  isAudited?: boolean;
  auditedAt?: string | null;
  auditedBy?: string | null;
  gpsRequired?: boolean;
  revisitCount?: number;
  leadTechId?: string;
  externalWorkOrderId?: string;
  /** Field Nation fee rate for this job (e.g. 0.1635 when the buyer carries
   *  the 0.5% OAI charge). Missing = standard 15.85%. lib/payroll jobFeeRate. */
  fieldNationFeeRate?: number;
  lat?: number;
  lng?: number;
  geocodedAddress?: string;      // the address string lat/lng were resolved from (refresh when it changes)
  locationNeedsReview?: boolean; // address could not be confidently geocoded
  // SLA tracking
  slaResponseTarget?: number;   // minutes until first response required
  slaResolutionTarget?: number; // hours until resolution required
  firstResponseAt?: string;     // ISO timestamp of first tech acknowledgment
  slaStatus?: SlaStatus;
  slaBreachNotifiedAt?: string; // ISO timestamp when breach notification was sent
  // Soft-archive (delete moves to Archives instead of destroying the record)
  archived?: boolean;
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
  previousStatus?: string;
  /** Admin decided this completed job is not paid through a weekly log (e.g.
   *  force-completed without filing, or settled outside the app). The
   *  self-healing sync and the Unlogged audit skip it. */
  payrollExcluded?: boolean;
};

export type Assignment = {
  id: string;
  status: string;
  currentScheduledDate?: string;
  revisitCount?: number;
  techName?: string;
  assignedAt?: string;
  assignedBy?: string;
  acknowledgedAt?: string;
  acknowledgmentMissed?: boolean;
  confirmedStartAt?: string;
  latestOutcomeCode?: string;
  updatedAt?: string;
  removedAfterAcknowledgment?: boolean;
  removalReasonCode?: string;
  removedAt?: string;
  needsAdminReview?: boolean;
  acknowledgmentRequiredAt?: string;
  techId?: string;
};

/**
 * A batch-assign grouping in the Dispatch Hub Routes tab: jobs staged
 * together for one technician's day, built by dragging jobs between route
 * cards before committing them all to `assignments` at once.
 */
export type Route = {
  id: string;
  name: string;
  technicianId?: string;
  workOrderIds: string[];
  status?: 'draft' | 'ready' | 'dispatched';
  createdAt?: string;
  updatedAt?: string;
};

export type Technician = {
  id: string;
  userId?: string;
  name: string;
  role: string;
  roles?: AppRole[];
  accountStatus?: 'lead' | 'active' | 'inactive' | 'past_client' | 'on_hold' | 'do_not_service' | 'collections' | 'prospect' | 'vip';
  email: string;
  phone: string;
  address?: string;
  hourlyRate?: number;
  emergencyContact?: {
    name: string;
    relation: string;
    phone: string;
  };
  currentLocation: string;
  /** @deprecated Never recalculated after signup, so it was removed from the
   *  UI and tech ranking. Old documents still carry it; nothing reads it. */
  reliabilityScore?: number;
  /** @deprecated See reliabilityScore. */
  reliabilityTier?: ReliabilityTier;
  currentWorkload: number;
  skills: string[];
  avatarUrl: string;
  availability: Record<string, { start: string; end: string } | null>;
  clientCompany?: string; 
  businessType?: string;
  /** @deprecated Placeholder fields from the old Plans page — never real
   *  data, no longer read or written. Plans live in `subscriptions`
   *  (lib/billing.ts). */
  planId?: string;
  /** @deprecated See planId. */
  subscriptionStatus?: string;
  /** @deprecated See planId. */
  subscriptionStartDate?: string;
  /** @deprecated See planId. */
  subscriptionExpiryDate?: string;
  managedSites?: { id: string; name: string; location: string }[];
  workPreferences: {
    preferredRadius: number;
    maxTravelDistance: number;
    preferredJobTypes: string[];
    availabilityOverride: boolean;
  };
  payoutPreferences?: {
    method: 'ACH' | 'Check' | 'Zelle' | 'Venmo' | string;
    notes?: string;
  };
  /** Admin-only accounting profile — what QuickBooks needs to create this
   *  user as a Vendor (a paid tech) or a Customer (a client). See
   *  lib/accounting-readiness.ts. */
  accounting?: UserAccounting;
  /**
   * Client: what we charge THEM for labor — the first entry is the default a
   * new job for them starts on. Read through lib/client-labor-rates, never
   * raw: hand-entered rows hold strings and blanks.
   */
  clientLaborRates?: ClientLaborRate[];
  /** Client: where invoices are emailed (else their sign-in email).
   *  Read through clientBillingEmail() in lib/recipients — never on its own. */
  billingEmail?: string | null;
  /** Client: the contact in `users/{id}/contacts` that invoices go to, and
   *  the email on their QuickBooks customer. Unset = the best accounts
   *  payable / billing contact, else billingEmail (lib/client-contacts). */
  billingContactId?: string | null;
  /** Client: the contact quotes go to — often the buyer who asked for it,
   *  not accounts payable. Unset = the best decision maker / main contact. */
  quoteContactId?: string | null;
  /** Client: which of OUR people owns this relationship — the name and number
   *  the client sees in their portal when they have a question. Admin-set. */
  accountManagerId?: string | null;
  /** Display copy of accountManagerId's details. Denormalized on purpose:
   *  firestore.rules lets a client read only their own user doc, so they
   *  could never read the staff member's. Rewritten whenever an admin saves
   *  the client, so it can lag a staff phone change until then. */
  accountManager?: {
    id: string;
    name: string;
    jobTitle?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null;
  billingDetails?: {
    contactName: string;
    /** Read through clientBillingEmail() in lib/recipients, never on its own. */
    email: string;
    /** Accounts payable's own number, which is rarely the site contact's. */
    phone?: string;
    /** A PAYMENT_TERMS value ('net_30'). Older records hold the label
     *  ('Net 30') — read through normalizeTerms() in lib/quote-deposit. */
    terms: string;
    /** @deprecated Nothing ever read it, so a client set to "Portal" still got
     *  invoice emails. Removed from the editors rather than honoured: it
     *  defaulted to 'Portal' when unset, so honouring it would have silently
     *  stopped invoice emails for every client who never chose Email. The
     *  portal lists every invoice regardless, and recipients are chosen per
     *  send. Retained only so existing documents type-check on read. */
    deliveryMethod?: 'Email' | 'Portal' | 'Both' | string;
  };
  notificationPreferences?: NotificationPreferences;
  permissionOverrides?: Record<string, boolean>;
  /** @deprecated Portal access is derived from subroles (see getPortalAccess).
   *  No longer written; retained only so legacy documents type-check on read. */
  portalAccess?: { admin?: boolean; tech?: boolean; client?: boolean };
  primaryPortal?: 'admin' | 'tech' | 'client' | 'sales';
  messagingBlockedClientIds?: string[];
  messagingAllowedRoles?: 'all' | 'admins' | 'techs' | 'clients' | 'none';
  /** Broadcast ids this user has acknowledged/cleared — synced so a dismissal
   *  on one device clears the alert on all their devices. */
  acknowledgedBroadcastIds?: string[];
  googleCalendarSyncEnabled?: boolean;
  googleCalendarToken?: string;
  routePreference?: 'optimized' | 'by-time' | 'by-mileage';
  mileageUnit?: 'mi' | 'km';
  /** Per-account display font — synced via Firestore so it follows the user
   *  across devices, unlike the (device-only) dark/light theme toggle. */
  uiFontPreference?: 'default' | 'atkinson' | 'lexend' | 'plex';
  approvalStatus?: 'pending' | 'approved' | 'denied';
  requestedAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  deniedAt?: string;
  deniedBy?: string;
  denialReason?: string;
  photoURL?: string;
  createdVia?: string;
  // Extended profile fields
  preferredName?: string;
  jobTitle?: string;
  department?: string;
  certifications?: string[];
  adminNotes?: string;
  serviceArea?: string;
};

/** A record's link to its QuickBooks Online counterpart, written by the sync. */
export type QboLink = {
  id: string;
  syncToken?: string;
  syncedAt?: string;
  error?: string | null;
  /** Customers: the address last pushed to QuickBooks, so the sync can tell
   *  the billing email changed and patch it instead of leaving it stale. */
  email?: string | null;
};

export type WorkerType = '1099_contractor' | 'w2_employee' | 'not_paid';

/**
 * Accounting fields kept off billingDetails on purpose: clients edit
 * billingDetails from their own profile, while everything here is admin-only
 * (firestore.rules blocks self-writes to `accounting`).
 *
 * Never store a full SSN/EIN here — only the last 4 for matching. The full
 * number lives on the W-9 document and in QuickBooks.
 */
export type UserAccounting = {
  // ── Payee (tech → QuickBooks Vendor) ──
  workerType?: WorkerType | null;
  /** Name exactly as on W-9 line 1. */
  payeeLegalName?: string | null;
  /** W-9 line 2 (LLC / DBA), when the tech is paid as a business. */
  payeeBusinessName?: string | null;
  taxIdType?: 'SSN' | 'EIN' | null;
  taxIdLast4?: string | null;
  // ── Customer (client → QuickBooks Customer) ──
  /** Customer name in QuickBooks; defaults to clientCompany. */
  customerDisplayName?: string | null;
  billingAddress?: string | null;
  /** undefined = not decided yet (blocks invoicing readiness). */
  taxExempt?: boolean | null;
  taxExemptReason?: string | null;
  // ── Links (written by the QuickBooks sync, never by hand) ──
  qboVendor?: QboLink;
  qboCustomer?: QboLink;
};

export type Recommendation = {
  recommendedTechnicianId: string;
  reasoning: string;
  alternativeTechnicianIds?: string[];
};

export type ProjectTeamMember = {
  techId: string;
  role: string;
};

export type Project = {
  id: string;
  name: string;
  client: string;
  /** The client account, when the project was created from the client registry. */
  clientId?: string;
  location: string;
  lat?: number;
  lng?: number;
  status: 'active' | 'on-hold' | 'completed';
  startDate: string;
  startTime?: string;
  /** Explicit work dates and crew-specific exceptions; not attendance/pay records. */
  projectSchedule?: import("./project-schedule").ProjectSchedule;
  estimatedDuration: string;
  /** Crew ids, derived from `team` on every team change (lib/project-access crewFields). */
  assignedTechnicianIds: string[]; 
  team: ProjectTeamMember[];
  /** The named lead (team role "Project Lead"); derived from `team`. */
  projectLeadId?: string | null;
  phases: Phase[];
  scope: string;
  onsiteContactName?: string;
  onsiteContactPhone?: string;
  siteAccessInstructions?: string;
  siteHazardNotes: { id: string, text: string, type: 'info' | 'danger' }[];
  projectBudget?: number;
  estimatedHours?: number;
  actualBudget?: number;
  actualHours?: number;
  /** Set when the project came from a won CRM deal. */
  sourceLeadId?: string;
  sourceQuoteId?: string | null;
  /** Materials & parts added from the project page. Each is also a billed line
   *  on the linked quote (lineId); its cost counts in project costs. */
  addedParts?: ProjectPart[];
  /** Draft invoice created when the project was completed. */
  invoiceId?: string | null;
  soldBy?: string;
  handoffAt?: string;
  sourceSurveyIds?: string[];
};

export type Phase = {
  id: string;
  phaseNumber: number;
  name: string;
  tasks: Task[];
  notes?: string;
};

export type Task = {
  id: string;
  name: string;
  isCompleted: boolean;
  requiresPhoto: boolean;
  requiresText?: boolean;
  requiresNumeric?: boolean;
  requiresDropdown?: boolean;
  dropdownOptions?: string[];
  requiresSignature?: boolean;
  requiresFileUpload?: boolean;
  requiresOther?: boolean;
  otherRequirementLabel?: string;
  /** Values the tech filled in when completing the task. */
  dropdownValue?: string;
  otherValue?: string;
  completedBy?: string | null;
  completedAt?: string;
  estimatedHours?: number;
  /** Crew member this task is assigned to (set by the PM or project lead). */
  assignedTechId?: string | null;
  photoUrl?: string;
  textValue?: string;
  numericValue?: number;
  fileUrl?: string;
  signatureUrl?: string;
  /** Every photo / document added when completing (photoUrl / fileUrl hold
   *  the first, for older screens). Each keeps the name the tech gave it. */
  photos?: { url: string; name: string }[];
  files?: { url: string; name: string }[];
  /** The name typed when the tech typed their signature instead of drawing it. */
  signatureName?: string;
};

export type ProjectPart = {
  id: string;
  materialId?: string;
  name: string;
  quantity: number;
  /** Our cost per unit (price book standard cost). */
  unitCost: number;
  /** Sell price per unit (price book), billed to the client on the quote. */
  unitPrice: number;
  taxable: boolean;
  /** Material unit type (each, foot…). */
  unit?: string;
  /** The quote line this part became, so it can be removed again. */
  quoteLineId?: string | null;
  addedBy: string;
  addedAt: string;
};

export type ProjectDailyLog = {
  id: string;
  projectId: string;
  techId: string;
  date: string;
  hoursWorked: number;
  totalHours: string;
  checkInTime?: string;
  checkOutTime?: string;
  /** Explicit local end date and absolute instants for overnight sessions. */
  checkOutDate?: string;
  checkInAt?: string;
  checkOutAt?: string;
  timeZone?: string;
  checkInLat?: number;
  checkInLng?: number;
  checkOutLat?: number;
  checkOutLng?: number;
  workSummary: string;
  taskIdsProgressed: string[];
  taskIdsCompleted: string[];
  phaseIdsWorked: string[];
  materialsUsed: { item: string; quantity: number }[];
  photoUrls: string[];
};

export type ProjectDocument = {
  id: string;
  projectId: string;
  name: string;
  originalName?: string;
  type: 'pdf' | 'img' | 'doc' | 'csv' | 'other';
  label: string;
  uploader: string;
  uploadDate: string;
  size: string;
  phaseId?: string;
  taskId?: string;
  url?: string;
  /** Retention markers only — archival never deletes bytes or revokes URLs. */
  archivedAt?: string | null;
  archivedBy?: string | null;
  restoredAt?: string;
  restoredBy?: string;
};

export type TimesheetLog = {
  assignmentId: string;
  projectId: string;
  techId: string;
  date: string;
  checkInTime: string;
  checkOutTime: string;
  totalHours: string;
  totalMinutes: number;
  logSummary: string;
  completedTasks: string[];
  inProgressTasks: string[];
  photos: string[];
};

export type ServiceRequest = {
  id: string;
  title?: string;
  clientName: string;
  location: string;
  requestType: 'Installation' | 'Troubleshooting' | 'Maintenance' | 'Survey' | 'Repair' | 'Decommission';
  description: string;
  status: 'new' | 'reviewed' | 'approved' | 'rejected' | 'closed';
  submittedDate: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  imageUrls?: string[];
  documentUrls?: string[];
  rejectionReason?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  closedAt?: string;
  convertedId?: string;
  conversionType?: 'assignment' | 'project';
  /** Request tracker (lib/request-tracker). */
  clientId?: string | null;
  createdAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  /** Project track: the quote made from this request. */
  quoteId?: string | null;
  quotedAt?: string;
};

// New service request form (public-facing, saves to `serviceRequests` collection)
export type NewServiceRequest = {
  id: string;
  serviceRequestId: string;
  source: 'public_service_request' | 'app_service_request' | 'client_portal';
  status: 'pending_review' | 'contacted' | 'needs_more_info' | 'approved' | 'rejected' | 'converted_to_work_order' | 'converted_to_project' | 'closed';
  customerType: 'first_time' | 'returning_customer';
  clientId?: string | null;
  submittedByUserId?: string | null;
  fullName: string;
  email: string;
  phoneNumber: string;
  companyName?: string;
  preferredContactMethod?: 'email' | 'phone_call' | 'sms' | null;
  serviceTypes: string[];
  otherServiceDetails?: string | null;
  priorityLevel: 'low' | 'medium' | 'high' | 'critical';
  serviceLocation?: string;
  serviceMode?: 'onsite' | 'remote' | 'either';
  detailedDescription: string;
  hasSupportingDocuments: boolean;
  supportingFiles?: Array<{
    fileName: string;
    storagePath: string;
    downloadUrl: string | null;
    contentType: string | null;
    sizeBytes: number | null;
  }>;
  desiredStartDate?: string | null;
  desiredDeadlineTime?: string | null;
  bestAvailability?: string | null;
  formEaseRating?: number | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  internalNotes?: string | null;
  rejectionReason?: string | null;
  convertedWorkOrderId?: string | null;
  convertedProjectId?: string | null;
  createdAt: string;
  updatedAt: string;
};

// Client intake form (public-facing, saves to `clientRequests` collection)
export type ClientIntakeRequest = {
  id: string;
  clientRequestId: string;
  requestCode?: string;
  requestType?: 'client_partnership_request';
  source: 'app_client_intake' | 'public_client_intake' | 'client_intake_form';
  status: 'pending_review' | 'contacted' | 'needs_more_info' | 'approved' | 'rejected' | 'denied' | 'converted_to_client' | 'archived';
  // Section 1: Company Info
  email: string;
  companyName: string;
  primaryContactName: string;
  jobTitle: string;
  phoneNumber: string;
  companyWebsiteUrl?: string | null;
  // Section 2: Business Profile
  industryType: string;
  numberOfLocations: '1' | '2-5' | '6-15' | '16-50' | '50+';
  totalEmployeeCount?: '1-10' | '11-50' | '51-200' | '201-500' | '500+' | null;
  primaryOperatingRegion: string;
  existingItProviderOrInternalTeam?: string | null;
  currentPainPoints: string;
  // Section 3: Service Interests
  serviceInterests: string[];
  otherServiceInterest?: string | null;
  subscriptionTier: 'essential' | 'professional' | 'enterprise' | 'not_sure';
  typicalServiceNeeds?: string | null;
  // Section 4: Additional Details
  estimatedMonthlyServiceVolume?: 'under_500' | '500_2500' | '2501_7500' | '7501_15000' | '15000_plus' | null;
  emergencyResponseMandatory?: boolean | null;
  emergencyResponseRequired?: boolean | null;
  preferredCommunicationMethod?: 'email' | 'phone_call' | null;
  additionalNotes?: string | null;
  additionalNotesOrQuestions?: string | null;
  // Consent
  consentConfirmed?: boolean;
  informationAccuracyConfirmed?: boolean;
  contactAuthorizationConfirmed?: boolean;
  termsConsent?: boolean;
  // Admin fields
  contactedAt?: string | null;
  contactedBy?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  approvedClientId?: string | null;
  convertedClientId?: string | null;
  rejectionReason?: string | null;
  internalNotes?: string | null;
  adminNotes?: string | null;
  assignedAdminId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AssignmentTimeLog = {
  id: string;
  workOrderId: string;
  techId: string;
  checkInTime: string;
  checkOutTime?: string;
  minutesWorked?: number;
  location: string; 
};

/** The four things a tech can flag about a job — one yes/no card each (lib/disputes.ts). */
export type DisputeKind = 'missing' | 'duplicate' | 'not_mine' | 'pay_or_date' | 'removed_helper';

/** Payroll's answer to a flagged job's yes/no question. `note` is shown to the tech. */
export type DisputeResolution = {
  decision: 'yes' | 'no';
  note?: string;
  by: string;
  at: string;
};

/**
 * Payroll held this job's pay out of its week (e.g. waiting on the customer
 * to pay). Held = not in that week's total; released = paid later as a
 * held-job line on another week (lib/pay-holds).
 */
export type PayHold = {
  status: 'held' | 'released';
  /** Shown to the tech, e.g. "Waiting on customer payment". */
  reason: string;
  /** The job's pay when it was held — what's paid on release. */
  amount: number;
  heldAt: string;
  heldBy: string;
  releasedAt?: string | null;
  releasedBy?: string | null;
  /** The payrollAdjustments line that pays it, and the week it lands on. */
  adjustmentId?: string | null;
  releasedLogId?: string | null;
  releasedWeekOf?: string | null;
};

export type WeeklyLogItem = {
  id: string;
  workOrderId: string;
  /** Hours the tech says they worked (they often check in late or not at
   *  all). Shown to payroll next to the checked-in time on site. */
  hoursWorked?: number | null;
  hoursWorkedAt?: string | null;
  /** The tech's own guess at this job's pay, for an estimated weekly total
   *  before approval. Never used to pay — payroll's numbers are the real ones. */
  estimatedPay?: number | null;
  payHold?: PayHold | null;
  confirmationStatus?: 'confirmed' | 'disputed' | null;
  disputeReason?: string;
  disputeNotes?: string;
  /** Card type for a dispute. Older disputes derive it from disputeReason (disputeKindOf). */
  disputeKind?: DisputeKind;
  /** Payroll's decision on the dispute; cleared if the tech changes their answer. */
  resolution?: DisputeResolution | null;
  outcomeCode?: 'worked_completed' | 'worked_revisit' | 'other' | null;
  isComplete: boolean;
  isAdminReviewed: boolean;
  jobPay: number;
  source?: 'job_log' | 'project_payout' | 'manual';
  projectId?: string;
  projectPayoutId?: string;
  workDate?: string;
  // A job the tech assisted on as a helper (the lead tech owns the primary
  // entry). Helper entries start at $0 for payroll to price separately.
  isHelper?: boolean;
  helperLeadTechId?: string;
  /** Set when an admin took this tech off the job as a helper. The entry
   *  isn't paid and sits in its own section of the log until the tech confirms
   *  (it's removed) or says they worked it (a 'removed_helper' dispute payroll
   *  decides; Yes clears this and pays it). */
  helperRemoved?: { at: string; by: string } | null;
  /** Helper pay set from the lead's log in payroll review (already verified there). */
  approvedFromLeadLog?: { leadLogId: string; leadTechId: string; by: string; at: string } | null;
  /** The job's `source` when filed ('Imported' = Field Nation), so pay can
   *  be settled even where the job doc can't be read. */
  jobSource?: string;
  payoutAmount?: number;
  reimbursementAmount?: number;
  payNotes?: string;
  // Cross-week placement audit — set when a completed job could not go in its
  // scheduled week's log (that log was already closed) and was filed in the
  // reporting week instead.
  assignmentWeekId?: string;
  reportedWeekId?: string;
  wasMovedBetweenWeeks?: boolean;
  weekOverrideReason?: string;
  weekOverrideAt?: string;
  /** Which path filed this item — 'auto_sync' and 'admin_backfill' mark jobs
   *  that were completed without reaching a log and were picked up later. */
  filedVia?: 'completion' | 'auto_sync' | 'admin_backfill' | 'admin_force_complete' | 'admin_status_edit' | 'tech_swap';
};

export type MissingAssignmentReport = {
  id: string;
  assignmentId?: string;
  clientName?: string;
  date: string;
  time?: string;
  location: string;
  summary: string;
  // A missing job the tech adds to their own log. `jobType` decides how payroll
  // settles it: 'Imported' carries a Field Nation work order number (payroll
  // opens the FN link + the pay calculator); 'Manual' is a flat, tech-entered
  // pay. Either way it is flagged as manually added / originally missing.
  jobType?: 'Manual' | 'Imported';
  externalWorkOrderId?: string;
  pay?: number;
  // Payroll audit results, persisted back onto the report (there is no
  // assignment/workOrder doc for a manually-added missing job).
  auditReimbursement?: number;
  auditOverhead?: number;
  finalPay?: number;
  isAudited?: boolean;
  auditedAt?: string;
  auditedBy?: string;
  /** Always 'missing' — kept so both flagged shapes read the same. */
  disputeKind?: DisputeKind;
  /** Payroll's decision. Only a 'yes' (isAudited) counts toward pay. */
  resolution?: DisputeResolution | null;
};

export type FinancialRecord = {
  id: string;
  techId: string;
  date: string;
  type: 'reimbursement' | 'payout' | 'penalty';
  amount: number;
  description: string;
  // Reimbursements added from job verification attach to their work order and
  // carry a review status. Legacy records omit these (status undefined counts
  // as already-approved so payroll totals are unchanged).
  workOrderId?: string;
  assignmentId?: string;
  externalWorkOrderId?: string;
  status?: 'pending' | 'approved' | 'rejected';
  receiptUrl?: string;
  createdAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
};

export type WeeklyLog = {
  id: string;
  techId: string;
  weekOf: string;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected';
  /** Paid out (after approval). Shown as "Paid" (logDisplayStatus); reopening needs it cleared first. */
  paid?: boolean;
  paidAt?: string | null;
  paidByName?: string | null;
  items: WeeklyLogItem[];
  reimbursements: FinancialRecord[];
  missingAssignmentReports?: MissingAssignmentReport[];
  /** Pay corrections paid on this log (+ owed / − overpaid), usually for a job
   *  on an earlier approved week. Counted in the log's pay (lib/payroll). */
  payAdjustments?: PayAdjustment[];
  totalPayout?: number;
  /** Set when an approved log receives a duplicate-log merge; cleared on reapproval. */
  mergeReviewRequired?: boolean;
  /** Hides an acknowledged duplicate alert until the group's entries change. */
  duplicateAlertIgnoreSignature?: string;
  submittedAt?: string;
  submittedBy?: string;
  unsubmitRequested?: boolean;
  unsubmitReason?: string;
  unsubmitRequestedAt?: string;
};

/**
 * A tech's dispute filed after their weekly log has left Draft (Submitted,
 * Approved, or Rejected) — a separate, append-only ticket rather than a direct
 * edit to the (now locked) log, since payroll records shouldn't be mutable by
 * the tech once submitted.
 */
/**
 * A pay correction. Payroll enters what the tech was paid and what they
 * should have been paid; the difference is paid on the tech's next open log.
 * Kept in payrollAdjustments/{id} and copied onto that log's payAdjustments.
 */
export type PayAdjustment = {
  id: string;
  techId: string;
  /** Signed: + owed to the tech, − overpaid (deducted). */
  amount: number;
  /** Payroll's note — the tech sees it. */
  reason: string;
  paidAmount?: number | null;
  correctAmount?: number | null;
  /** The tech's dispute text, when it came from a dispute. */
  techNote?: string | null;
  disputeId?: string | null;
  /** Pay corrections on a job: the labor pay (FN full labor; manual: the pay) before and after.
   *  `paidAmount`/`correctAmount` are the tech's pay before/after; `amount` is the difference. */
  laborBefore?: number | null;
  laborAmount?: number | null;
  /** The job and week being corrected. */
  workOrderId?: string | null;
  jobLabel?: string | null;
  sourceLogId?: string | null;
  sourceWeekOf?: string | null;
  /** Where it's paid. queued = no open log yet; goes on the next one created. */
  status: 'applied' | 'queued';
  appliedLogId?: string | null;
  appliedWeekOf?: string | null;
  by: string;
  at: string;
  /** 'held_job' = a job held from an earlier week, paid on this one (lib/pay-holds). */
  kind?: 'adjustment' | 'held_job';
  heldLogId?: string | null;
  heldItemId?: string | null;
  /** Payroll confirmed it was actually paid out (in the payroll run). */
  paidOutAt?: string | null;
  paidOutBy?: string | null;
  /** Last edit (amount, reason or week). */
  editedAt?: string | null;
  editedBy?: string | null;
};

export type PayrollDispute = {
  id: string;
  techId: string;
  techName: string;
  weeklyLogId: string;
  weekOf: string;
  /** The job this dispute concerns, when known — absent for "missing job". */
  workOrderId?: string | null;
  reason: 'incorrect_pay' | 'missing_reimbursement' | 'missing_job';
  notes: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  /** Payroll's yes/no answer; `note` (required on 'no') is shown to the tech. */
  resolution?: DisputeResolution | null;
  /** On Yes: the correction payroll made (paid vs should have been paid). */
  adjustment?: Pick<PayAdjustment, 'id' | 'amount' | 'paidAmount' | 'correctAmount' | 'status' | 'appliedLogId' | 'appliedWeekOf'> | null;
};

export type TimeOffRequest = {
  id: string;
  techId: string;
  startDate: string;
  endDate: string;
  type: 'Vacation' | 'Sick' | 'Personal' | 'Other';
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
};

export type SiteRequest = {
  id: string;
  clientId: string;
  clientName: string;
  siteName: string;
  location: string;
  managerName?: string;
  managerPhone?: string;
  status: 'pending' | 'approved' | 'denied';
  submittedDate: string;
};

export type SiteNote = {
  id: string;
  text: string;
  author: string;
  createdAt: string;
};

export type Site = {
  id: string;
  name: string;
  clientId?: string;
  clientName: string;
  location: string;
  lat?: number;
  lng?: number;
  managerName?: string;
  managerPhone?: string;
  status: 'active' | 'inactive';
  createdAt: string;
  accessInstructions?: string;
  gateCode?: string;
  lockboxCode?: string;
};

export type PenaltyEvent = ReliabilityEvent;

export type Expense = {
  id: string;
  date: string;
  submittedBy: string;
  category: 'Travel' | 'Materials' | 'Meals' | 'Tools' | 'Other';
  description: string;
  amount: number;
  status: 'Pending' | 'Approved' | 'Rejected';
  projectId?: string;
  /** Set when a non-job purchase was added to Assets & Materials. */
  assetId?: string;
  assetName?: string;
  /** Set when a non-job purchase was added to A&M → Inventory. */
  inventoryItemId?: string;
  inventoryItemName?: string;
};

export type Reimbursement = {
  id: string;
  techId: string;
  techName: string;
  type: 'receipt' | 'mileage';
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  amount: number;
  notes?: string;
  relatedJobId?: string;
  relatedJobTitle?: string;
  relatedProjectId?: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedByName?: string;
  paidAt?: string;
  paidByName?: string;
  createdAt: string;
  updatedAt?: string;
  // Receipt fields
  /** personal = the tech's own work expense (usually for a job);
   *  company = bought for the company (shop stock, tools), no job.
   *  Admins can add company purchases to Assets & Materials.
   *  Unset on older receipts. Both are reimbursed to the tech. */
  purchaseType?: 'personal' | 'company';
  vendorName?: string;
  purchaseDate?: string;
  description?: string;
  receiptPhotoUrls?: string[];
  /** Set when a non-job purchase was added to Assets & Materials. */
  assetId?: string;
  assetName?: string;
  /** Set when a non-job purchase was added to A&M → Inventory. */
  inventoryItemId?: string;
  inventoryItemName?: string;
  // Mileage fields
  fromLocation?: string;
  toLocation?: string;
  distanceMiles?: number;
  mileageRate?: number;
  dateDriven?: string;
};

export type Report = {
  id: string;
  name: string;
  type: 'Financial' | 'Operational' | 'Compliance';
  generationDate: string;
  generatedBy: string;
};

export type InvoiceLineItem = {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  category: 'labor' | 'material';
  /** Job this charge belongs to on a batch invoice. */
  jobId?: string;
  isEmergencyProtocol?: boolean;
  /** Materials only. Older invoices have no value and tax every material. */
  taxable?: boolean;
  /** Price-book source, e.g. `mat:<materialId>` / `svc:<id>`. */
  itemRef?: string;
  adjustment?: 'deposit-credit' | 'approved-addon';
};

export type Invoice = {
  id: string;
  invoiceNumber: string;
  title?: string;
  clientId: string;
  clientName: string;
  projectId?: string;
  workOrderId?: string;
  issueDate: string;
  dueDate: string;
  /** 'partial' = some of it has been paid, not all (lib/invoice-balance). */
  status: 'draft' | 'sent' | 'partial' | 'paid' | 'overdue' | 'void';
  lineItems: InvoiceLineItem[];
  /** Set once the invoice's materials were taken out of stock (A&M →
   *  Inventory). Empty lines = nothing on it came from stock. */
  stockPull?: { at: string; by: string; lines: { itemId: string; itemName: string; qty: number }[] };
  notes?: string;
  /** Before any plan discount. */
  subtotal: number;
  tax: number;
  total: number;
  /** Service plan discount taken off this invoice (snapshot). */
  discountAmount?: number;
  planDiscount?: { planId: string; planName: string; laborPct: number; materialsPct: number } | null;
  /** The quote this invoice was created from. */
  quoteId?: string | null;
  /** Weekly/monthly roll-up: every job this invoice bills (lib/job-invoicing). */
  workOrderIds?: string[];
  batch?: boolean;
  /**
   * The jobs this invoice bills, in words the customer can check: they never
   * see our assignment numbers, so the PDF needs a title and the date the
   * work was done. Snapshotted at save, because a job retitled later must not
   * change what an invoice already sent says.
   */
  jobRefs?: { id: string; title: string; date?: string; location?: string; notes?: string }[];
  sentAt?: string | null;
  paidAt?: string | null;
  /** How it was paid — written by the QuickBooks sync when a payment lands. */
  paidVia?: 'quickbooks' | 'manual' | null;
  /** Money received so far. Set by the QuickBooks sync from the QuickBooks
   *  balance, or by hand for a part payment taken outside QuickBooks. Never
   *  read directly for a balance — use lib/invoice-balance, which handles
   *  invoices that predate this field. */
  amountPaid?: number | null;
  /** Link to the QuickBooks Invoice (lib/server/qbo-sync). `balance` is what
   *  QuickBooks says is still owed, as of `syncedAt`. */
  qbo?: QboLink & { link?: string | null; balance?: number; voided?: boolean };
  /** Outside customer (no client account). */
  customerEmail?: string | null;
  /** Payment terms carried from the quote (PAYMENT_TERMS value). */
  paymentTerms?: string | null;
  /** A deposit invoice made when a quote was approved. */
  isDeposit?: boolean;
  /** Super / Payroll Admin sign-off before it's sent (lib/approvals). */
  approval?: DocApproval | null;
  /** Who made it — set for Sales-made drafts, which only they may edit. */
  createdBy?: string;
  /** Each email send (server-written) with Resend's delivery status. */
  sendLog?: { at: string; to: string; by: string; emailId: string | null; status: string }[];
  sentTo?: string | null;
  /** Set when this invoice was split off a batch (lib/invoice-split), so the
   *  two can be traced to each other after the fact. */
  splitFromInvoiceId?: string | null;
  splitFromInvoiceNumber?: string | null;
  updatedAt?: string;
};

/** Internal sign-off before a quote or invoice goes to the client (lib/approvals). */
export type DocApproval = {
  status: 'pending' | 'approved' | 'returned';
  requestedBy?: string | null;
  requestedByName?: string | null;
  requestedAt?: string | null;
  decidedBy?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  /** Why it was sent back. */
  note?: string | null;
};

export type PlanTier = {
  id: string;
  name: string;
  clientName?: string;
  price: number;
  billingPeriod: 'monthly' | 'quarterly' | 'annual';
  features: string[];
  siteLimit: number;
  responseTime: string;
  type: 'standard' | 'custom';
  // Extended fields
  planType?: 'standard-tier' | 'subscription-tier' | 'custom-client-tier' | 'one-time-rate' | 'emergency-rate' | 'project-rate';
  description?: string;
  standardHourlyRate?: number;
  afterHoursHourlyRate?: number;
  emergencyHourlyRate?: number;
  travelFee?: number;
  minimumServiceCharge?: number;
  contractLength?: string;
  status?: 'active' | 'inactive';
  notes?: string;
};

export type TripLog = {
  id: string;
  technicianId: string;
  technicianName?: string;
  workOrderId?: string;
  assignmentId?: string;
  externalWorkOrderId?: string;
  projectId?: string;
  jobTitle?: string;
  date: string;
  startLocation: string;
  endLocation: string;
  miles: number;
  purpose: string;
  reimbursable: boolean;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  // Extended trip tracking (optional; older records omit these)
  source?: 'manual' | 'start_trip' | 'check_in_flow' | 'check_in' | 'daily_route';
  /** Daily route legs (lib/daily-route): order in the day, and voided when a rebuild drops it. */
  legIndex?: number;
  voided?: boolean;
  routeEstimated?: boolean;
  startTime?: string;
  endTime?: string;
  startLat?: number | null;
  startLng?: number | null;
  endLat?: number | null;
  endLng?: number | null;
  arrivedAt?: string;
  arrivalLocation?: string;
  /** GPS fix at check-in — what on-site/off-site is judged from. */
  arrivalLat?: number | null;
  arrivalLng?: number | null;
  startOdometer?: number;
  endOdometer?: number;
  calculatedMiles?: number;
  manualMiles?: number;
  notes?: string;
  updatedAt?: string;
};

export type LeadAttachment = {
  fileName: string;
  downloadUrl: string;
  storagePath: string;
  contentType?: string;
  sizeBytes?: number;
  uploadedAt?: string;
};

export type Lead = {
  id: string;
  companyName: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  source: 'referral' | 'website' | 'cold_call' | 'field_nation' | 'existing_client' | 'partner' | 'trade_show' | 'linkedin' | 'research_agent' | 'client_finder' | 'other';
  stage: 'new' | 'contacted' | 'qualified' | 'proposal_sent' | 'negotiating' | 'won' | 'lost';
  estimatedValue: number;
  assignedTo: string;
  notes: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  lostReason?: string;
  followUpDate?: string;
  /** Original files this lead was imported/extracted from (PDF/CSV/XLSX). */
  attachments?: LeadAttachment[];
  /** File name of the import source, when created by the lead importer. */
  importedFrom?: string;
  // ── Sales detail (all optional — older leads predate these) ──
  contactTitle?: string;
  website?: string;
  address?: string;
  industry?: string;
  /** Aaromach service lines in scope — see SERVICE_LINES in lib/crm. */
  serviceLines?: string[];
  /** Win probability 0–100. Falls back to the stage default when unset. */
  probability?: number;
  expectedCloseDate?: string;
  nextStep?: string;
  assignedToName?: string;
  lostReasonCategory?: string;
  /** Set whenever the stage changes — drives "days in stage". */
  stageChangedAt?: string;
  lastActivityAt?: string;
  convertedToClient?: boolean;
  /** Quotes written for this lead. */
  quoteIds?: string[];
  /** Account this deal belongs to (crmCompanies). */
  companyId?: string;
  /** Primary contact for this deal (crmContacts). */
  contactId?: string;
  /** Project ops runs once the deal is won. */
  projectId?: string;
};

// ── Sales lead research agent ──────────────────────────────────────────────
// The agent discovers opportunities and recommends them; people approve and
// contact. Candidates live apart from `leads` on purpose: an unapproved
// candidate must never reach the pipeline, the forecast or the stale-deal
// digest. Approving one creates a real Lead (source 'research_agent').

/** Which scout found this. Each track has its own cadence and rules. */
export type ResearchTrack = 'active_opportunity' | 'msp_partnership' | 'local_business';

/**
 * Intent 1–5. Kept separate from fit and confidence, and never mapped onto a
 * pipeline Stage: an evergreen vendor portal is 4, not 5, and an employee-only
 * job posting is 3 unless subcontracting is explicitly accepted.
 */
export type IntentLevel = 1 | 2 | 3 | 4 | 5;

/** Where a claim came from. Primary sources outrank aggregators. */
export type EvidenceSourceType =
  | 'company_site' | 'partner_page' | 'procurement_page' | 'careers_page'
  | 'bid_portal' | 'gov_api' | 'news' | 'planning_record' | 'grant_award'
  | 'directory' | 'job_board' | 'other';

/** Whether the supporting page was actually reachable and still open. */
export type EvidenceStatus = 'verified' | 'unverified' | 'inaccessible' | 'expired';

/** One supporting fact. No candidate is shown without at least one. */
export type ResearchEvidence = {
  /** The exact short statement from the page that supports the claim. */
  quote: string;
  /** The publisher's own URL — never a search-provider redirect. */
  sourceUrl: string;
  sourceType: EvidenceSourceType;
  /** Null when the page states no date; never guessed. */
  publishedAt?: string | null;
  checkedAt: string;
  status: EvidenceStatus;
};

/** Research status, distinct from the sales pipeline's Stage. */
export type CandidateStatus =
  | 'new' | 'under_review' | 'approved' | 'assigned'
  | 'rejected' | 'duplicate' | 'expired' | 'quarantined';

export type SalesLeadCandidate = {
  id: string;
  runId: string;
  track: ResearchTrack;
  status: CandidateStatus;

  // ── Company ──
  companyName: string;
  domain?: string | null;
  website?: string | null;
  address?: string | null;
  /** Independent vs franchise/chain — gates the local-business track only. */
  ownershipType?: 'independent' | 'franchise' | 'chain' | 'unknown';
  /** Public contact details only, and only as published. Never guessed. */
  publicContacts?: { name?: string; title?: string; email?: string; phone?: string }[];

  // ── Opportunity ──
  title: string;
  description?: string | null;
  /** Matched against SERVICE_LINES in lib/crm. */
  requestedServices?: string[];
  workLocation?: string | null;
  /** Whether the work overlaps the service territory, and why. */
  territoryNote?: string | null;
  intentLevel: IntentLevel;
  /** 0–100 territory + service match. Separate from intent. */
  fitScore: number;
  /** 0–100. Missing evidence lowers this; it is never inflated to compensate. */
  confidence: number;
  /** Licensing, certification, insurance or safety requirements, for a human. */
  eligibilityFlags?: string[];
  postedAt?: string | null;
  deadline?: string | null;
  applicationUrl?: string | null;
  paymentTerms?: string | null;
  nextAction?: string | null;

  evidence: ResearchEvidence[];
  /** Normalized company+opportunity key — makes repeat runs update, not duplicate. */
  dedupeKey: string;
  /** Set when this was quarantined or rejected, so the reason survives. */
  statusReason?: string | null;
  /** The lead created when a person approved this. */
  leadId?: string | null;
  assignedTo?: string | null;
  assignedToName?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
};

/** One research run, for audit and cost visibility. */
export type ResearchRun = {
  id: string;
  track: ResearchTrack;
  status: 'running' | 'complete' | 'failed';
  /** 'schedule' or the uid of the person who pressed the button. */
  triggeredBy: string;
  startedAt: string;
  finishedAt?: string | null;
  model: string;
  /** Which discovery sources ran, so a thin run is explainable. */
  sources: string[];
  /** Config as it stood for this run — settings change over time. */
  configSnapshot?: Record<string, unknown>;
  searchQueries?: number;
  promptTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  /** Sources that refused or required a login. Never silently dropped. */
  inaccessibleSources?: { source: string; reason: string }[];
  errors?: string[];
  counts?: {
    found: number;
    created: number;
    updated: number;
    rejected: number;
    quarantined: number;
  };
};

export type SurveyPhoto = { url: string; storagePath: string; caption?: string; uploadedAt: string };
export type SurveyCloset = { name: string; location: string; rackNeeded: boolean; powerAvailable: boolean; grounded: boolean; notes: string };

/** Pre-sale site walk for a deal — drives the quote and the ops project. */
export type SiteSurvey = {
  id: string;
  leadId: string;
  companyId?: string;
  title: string;
  status: 'draft' | 'complete';
  surveyDate: string;
  surveyedBy: string;
  site: {
    condition: string; squareFeet: number; floors: number; ceilingType: string; ceilingHeightFt: number;
    afterHoursOnly: boolean; liftNeeded: boolean; permitRequired: boolean; unionSite: boolean;
    accessNotes: string; hazardNotes: string;
  };
  cabling: {
    dataDrops: number; voiceDrops: number; wapDrops: number; cameraDrops: number; otherDrops: number;
    cableType: string; plenum: boolean; avgRunFt: number; pathways: string[]; removeExisting: boolean; notes: string;
  };
  closets: SurveyCloset[];
  cameras: { indoor: number; outdoor: number; ptz: number; nvrLocation: string; retentionDays: number; existingSystem: string; notes: string };
  access: { doors: number; readers: number; rex: number; existingSystem: string; notes: string };
  wireless: { aps: number; existingSystem: string; coverageNotes: string };
  av: { rooms: number; displays: number; notes: string };
  fiber: { runs: number; strands: number; notes: string };
  photos: SurveyPhoto[];
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

/** A CRM account — one company can have many contacts and many deals. */
export type CrmCompany = {
  id: string;
  name: string;
  industry?: string;
  website?: string;
  address?: string;
  phone?: string;
  notes?: string;
  ownerId?: string;
  ownerName?: string;
  /** Set once the account becomes a client in the app. */
  clientUserId?: string;
  createdAt: string;
  updatedAt: string;
};

export type CrmContactRole = 'decision_maker' | 'influencer' | 'technical' | 'billing' | 'site_contact' | 'other';

export type CrmContact = {
  id: string;
  companyId: string;
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  role?: CrmContactRole;
  isPrimary?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export type LeadActivity = {
  id: string;
  leadId: string;
  type: 'note' | 'call' | 'email' | 'meeting' | 'proposal' | 'follow_up' | 'site_walk' | 'task';
  description: string;
  createdBy: string;
  createdAt: string;
  scheduledAt?: string;
  /** Tasks only — when the task was checked off. */
  completedAt?: string;
  /** Calls only — connected / voicemail / no answer / etc. */
  outcome?: string;
};

export type ProjectPayout = {
  id: string;
  projectId: string;
  technicianId: string;
  technicianName?: string;
  role: 'lead' | 'crew';
  payType: 'fixed' | 'hourly' | 'percentage';
  payoutSource?: 'timesheet' | 'manual';
  amount: number;
  hoursWorked?: number;
  hourlyRate?: number;
  timesheetLogIds?: string[];
  totalPayout?: number;
  status: 'pending' | 'approved' | 'paid';
  weeklyLogId?: string;
  notes: string;
  createdAt: string;
  approvedAt?: string;
  approvedBy?: string;
  paidAt?: string;
  paidBy?: string;
};

export type QuoteLineItem = {
  id: string;
  name: string;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
  taxable: boolean;
  category: 'labor' | 'materials' | 'travel' | 'equipment' | 'service' | 'other';
  required: boolean;
};

export type QuoteOptionItem = {
  id: string;
  label: string;
  priceAdjustment: number;
  selected: boolean;
};

export type QuoteOptionalGroup = {
  id: string;
  title: string;
  description: string;
  options: QuoteOptionItem[];
  requiredSelection: boolean;
};

export type QuoteStatus =
  | 'draft' | 'sent' | 'viewed' | 'changes_requested'
  | 'approved' | 'rejected' | 'expired' | 'superseded'
  | 'converted_to_work_order' | 'converted_to_project'
  | 'converted_to_invoice' | 'archived';

export type Quote = {
  id: string;
  quoteNumber: string;
  customerType: 'in_app_client' | 'external_customer';
  clientId: string | null;
  customerName: string;
  customerCompany: string | null;
  customerEmail: string;
  customerPhone: string | null;
  title: string;
  description: string;
  scopeSummary: string;
  lineItems: QuoteLineItem[];
  optionalChoices: QuoteOptionalGroup[];
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  total: number;
  terms: string;
  expirationDate: string | null;
  publicToken: string | null;
  /** Payment terms (PAYMENT_TERMS value, e.g. 'net_30') — set in the quote's terms. */
  paymentTerms?: string | null;
  /** Deposit due when the customer approves — set in the quote's terms. */
  deposit?: QuoteDeposit | null;
  /** The deposit in dollars, worked out from `deposit` and the total when sent. */
  depositAmount?: number | null;
  /** The deposit invoice made on approval, and its QuickBooks pay link. */
  depositInvoiceId?: string | null;
  depositInvoiceNumber?: string | null;
  depositPayLink?: string | null;
  status: QuoteStatus;
  sentAt: string | null;
  viewedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  approvedByName: string | null;
  approvedByEmail: string | null;
  approvalNote: string | null;
  rejectionReason: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  originalQuoteId: string | null;
  revisionNumber: number;
  supersededByQuoteId: string | null;
  convertedToWorkOrderId: string | null;
  convertedToProjectId: string | null;
  convertedToInvoiceId: string | null;
  /** CRM lead this quote was written for — approval marks that lead Won. */
  leadId?: string | null;
  /** Internal sign-off before it goes to the client (lib/approvals). */
  internalApproval?: DocApproval | null;
};

export type AssetCategory = 'vehicle' | 'tool' | 'electronic' | 'inventory' | 'safety';

export type Asset = {
  id: string;
  name: string;
  category: AssetCategory;
  brand?: string;
  model?: string;
  subCategory?: string;
  condition: 'excellent' | 'good' | 'fair' | 'poor' | 'out-of-service';
  status: 'available' | 'assigned' | 'checked_out' | 'needs_repair' | 'lost' | 'retired';
  assignedUserId?: string;
  assignedUserName?: string;
  currentLocation?: string;
  serialNumber?: string;
  vin?: string;
  licensePlate?: string;
  mileage?: number;
  purchaseDate?: string;
  purchasePrice?: number;
  vendor?: string;
  warrantyExpiry?: string;
  lastMaintenanceDate?: string;
  nextMaintenanceDate?: string;
  checkedOutAt?: string;
  expectedReturnAt?: string;
  lastReturnedAt?: string;
  notes?: string;
  photoUrls?: string[];
  documents?: string[];
  /** The company-purchase receipt this asset was added from (Financials →
   *  Reimbursements → Add to A&M). */
  sourceReceipt?: { collection: 'reimbursements' | 'expenses'; id: string };
  createdAt: string;
  updatedAt?: string;
};

export type Material = {
  id: string;
  name: string;
  category: string;
  description?: string;
  unitType: 'each' | 'box' | 'pack' | 'foot' | 'roll' | 'hour' | 'set' | 'bag' | 'bundle';
  standardCost: number;
  /** Sell price. Snapshot when priced from the category markup (see priceOverride). */
  billablePrice: number;
  markupPercentage?: number;
  /** true = billablePrice is fixed by hand; false = cost × category markup
   *  (follows markup changes). Unset on older materials = billablePrice as entered. */
  priceOverride?: boolean;
  /** QuickBooks Item id once synced (Type = NonInventory). */
  qbItemId?: string;
  vendor?: string;
  sku?: string;
  /** Thumbnail shown in the price book (Storage: materialImages/{id}/…). */
  imageUrl?: string;
  /** Storage path of imageUrl, so a replaced or removed image can be deleted. */
  imagePath?: string;
  taxable: boolean;
  status: 'active' | 'inactive';
  notes?: string;
  createdAt: string;
  updatedAt?: string;
};

/** Inventory on hand (A&M → Inventory). Separate from the price book
 *  (`materials`), which only says what we charge for an item. */
export type InventoryItem = {
  id: string;
  name: string;
  category?: string;
  unitType: Material['unitType'];
  quantityOnHand: number;
  /** Latest cost per unit, from the most recent receipt or edit. */
  unitCost?: number;
  vendor?: string;
  sku?: string;
  location?: string;
  /** Price-book material this stock is billed as, remembered from the last
   *  invoice pull so the next one is pre-matched. */
  priceBookId?: string;
  /** Flag the item as low when on-hand drops to this or below. */
  reorderPoint?: number;
  notes?: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt?: string;
};

/** One change to an inventory item's quantity on hand. */
export type InventoryMovement = {
  id: string;
  itemId: string;
  itemName: string;
  /** + received, − used/removed. */
  change: number;
  reason: 'receipt' | 'purchase' | 'used' | 'adjustment';
  note?: string;
  /** Total cost of what was received, when known. */
  cost?: number;
  receipt?: { collection: 'reimbursements' | 'expenses'; id: string };
  byName: string;
  createdAt: string;
};

export type AssetAssignment = {
  id: string;
  assetId: string;
  assetName: string;
  assignedToUserId: string;
  assignedToName: string;
  assignedByName: string;
  checkedOutAt: string;
  expectedReturnAt?: string;
  returnedAt?: string;
  checkoutCondition: string;
  returnCondition?: string;
  /** Who checked it back in. */
  returnedByName?: string;
  /** Notes written at return; `notes` holds the check-out notes. */
  returnNotes?: string;
  status: 'active' | 'returned';
  notes?: string;
  relatedJobId?: string;
  relatedProjectId?: string;
  createdAt: string;
};

export type PersonnelDocument = {
  id: string;
  type: 'w9' | 'insurance' | 'license' | 'certification' | 'agreement' | 'id' | 'training' | 'other';
  name: string;
  url: string;
  uploadedAt: string;
  expiryDate?: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  approvedBy?: string;
};

export type ClientDocument = {
  id: string;
  name: string;
  documentType: 'contract' | 'blueprint' | 'compliance' | 'w9' | 'insurance' | 'agreement' | 'permit' | 'other';
  fileUrl: string;
  uploadedBy: string;
  uploadedAt: string;
  expirationDate?: string;
  notes?: string;
  siteId?: string;
  tags?: string[];
};

export type ClientContact = {
  id: string;
  clientId: string;
  siteId?: string;
  name: string;
  title?: string;
  phone?: string;
  email?: string;
  contactType: 'main' | 'billing' | 'site' | 'emergency' | 'decision_maker' | 'accounts_payable' | 'store_manager' | 'regional_manager';
  isPrimary?: boolean;
  /** Which of our people deals with this person. Informational, and it
   *  orders the send dialog's list — it never changes which address an
   *  invoice defaults to, so who is logged in can't move where money mail
   *  goes (see lib/client-contacts). */
  ownerId?: string | null;
  ownerName?: string | null;
  preferredContactMethod?: 'phone' | 'email' | 'text';
  notes?: string;
  createdAt: string;
};

export type SiteAccessInfo = {
  id: string;
  clientId: string;
  siteId?: string;
  checkInProcess?: string;
  securityDesk?: string;
  gateCode?: string;
  lockboxCode?: string;
  alarmInstructions?: string;
  parkingInstructions?: string;
  badgeRequired?: boolean;
  escortRequired?: boolean;
  afterHoursAccess?: string;
  emergencyContact?: string;
  specialSafetyRequirements?: string;
  updatedAt?: string;
};

export type ClientNote = {
  id: string;
  text: string;
  createdBy: string;
  createdAt: string;
  noteType: 'client' | 'site';
  relatedSiteId?: string;
  isPinned?: boolean;
  visibility?: 'internal' | 'shared';
};

export type MileageEntry = {
  id: string;
  techId: string;
  date: string;
  startLocation: string;
  endLocation: string;
  miles: number;
  assignmentId?: string;
  projectId?: string;
  note?: string;
  status: 'auto' | 'pending' | 'approved';
  createdAt: string;
};

/** A deposit on a quote: a percent of the total, or a fixed amount. */
export type QuoteDeposit = { kind: 'percent' | 'amount'; value: number };
