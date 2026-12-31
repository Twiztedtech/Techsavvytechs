import { DragEvent, Fragment, FormEvent, lazy, Suspense, useContext, useEffect, useMemo, useState } from "react";
import { clearSurveyCache } from "../features/surveys/api";
import {
  Activity,
  AlertTriangle,
  Archive,
  BarChart3,
  Boxes,
  BriefcaseBusiness,
  Building2,
  Calculator,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Clock3,
  FileText,
  HardHat,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  Menu,
  MessagesSquare,
  Plus,
  ReceiptText,
  Search,
  Settings,
  ShieldCheck,
  Upload,
  Users,
  Wrench,
  X,
  Newspaper,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { auth, db, storage } from "../lib/firebase";
import { assignmentIds, approvedLabor, customerFor, isClosedJob, laborSummary, localDate, needsDispatch } from "../features/crm/record-links";
import { buildLaborLines } from "../features/billing/laborLines";
import { DEFAULT_PAYMENT_TERMS, PAYMENT_TERM_OPTIONS, dueDateFor } from "../features/billing/terms";
import { jobMargin } from "../features/crm/job-margin";
import { saveJob } from "../features/jobs/saveJob";
import { buildJobRecord } from "../features/jobs/buildJobRecord";
import { SupportTicketsAdmin } from "../features/admin/SupportTicketsAdmin";
import { ContractorRosterAdmin } from "../features/admin/ContractorRosterAdmin";
import { DispatchDemoContext, type DispatchDemoApi } from "../features/admin/demoContext";
import { TechAvatar } from "../features/admin/techPhoto";
import { TimecardApprovalAdmin } from "../features/admin/TimecardApprovalAdmin";
import { PayrollAdmin } from "../features/admin/PayrollAdmin";
import { ClientRequestsAdmin } from "../features/client/ClientRequestsAdmin";
import { StaffAccessAdmin } from "../features/admin/StaffAccessAdmin";
import { CommunityAdmin } from "../features/admin/CommunityAdmin";
import { CrmJobMessagesPanel } from "../features/crm/JobMessagesPanel";
import { buildImportPlan, detectColumns, parseCsv, type ColumnMap, type ImportField, type ParsedCsv } from "../features/catalog/importPriceList";
import { JobFileLink } from "../features/jobs/JobFileLink";
import { creditToApply, depositAmount, depositBlocksClockIn, isDepositInvoice, isDepositPaid } from "../../api/_lib/deposit-policy.js";
import { agreementBlocksRequests, agreementStatusLabel } from "../../api/_lib/agreement-policy.js";
import { MAX_EXTRA_RECIPIENTS, parseEmailList } from "../../api/_lib/email-recipients.js";
import { jobsNeedingCloseout, jobsNeedingInvoice } from "../../api/_lib/job-alerts.js";
import { describeDays, expandRange, isMultiDay, jobOnDay, normalizeSchedule, scheduleDays, techDaysFor, techOnDay } from "../../api/_lib/schedule-days.js";
import { requestDeposit } from "../features/billing/requestDeposit";
import { DEFAULT_MINIMUM_HOURS, DEFAULT_NIGHT_RATE, DEFAULT_STANDARD_RATE } from "../features/contracts/serviceAgreementTemplate";
import { getEntryTotals } from "../features/contractor/timesheets/calculations";
import { JobProfitPanel, type JobExpense } from "../features/crm/JobProfitPanel";
import { JobEstimator } from "../features/crm/JobEstimator";
import { QuotePhotosPanel, loadQuotePhotosForPdf } from "../features/crm/QuotePhotosPanel";
import { QuoteQuickBooksPanel, syncQuoteToQuickBooks, type QuoteQboSync } from "../features/crm/QuoteQuickBooksPanel";
import { profitHeadline, resolveSettings, type ProfitHeadline } from "../features/crm/job-profit-inputs";
import type { CostPlan } from "../features/crm/job-profit";
import { CrmThemeToggle } from "../features/crm/ui";
import { useCrmTheme } from "../features/crm/theme";
import { TimeSelect } from "../components/TimeSelect";
import { JOB_STAGE_TABS, jobLastDay, jobStage, nextPaidStatus, type JobStage } from "../features/crm/job-stage";

const TechnicianWorkOrderPreview = lazy(() =>
  import("../features/contractor/workOrders/TechnicianWorkOrderPreview").then(({ TechnicianWorkOrderPreview }) => ({ default: TechnicianWorkOrderPreview })),
);

type Module =
  | "dashboard"
  | "schedule"
  | "customers"
  | "quotes"
  | "estimator"
  | "jobs"
  | "invoices"
  | "catalog"
  | "assets"
  | "reports"
  | "reminders"
  | "audit"
  | "tickets"
  | "contractors"
  | "timecards"
  | "payroll"
  | "requests"
  | "community"
  | "team";
const modules: {
  id: Module;
  label: string;
  icon: typeof LayoutDashboard;
}[] = [
  { id: "dashboard", label: "Operations", icon: LayoutDashboard },
  { id: "schedule", label: "Schedule & Dispatch", icon: CalendarDays },
  { id: "customers", label: "Customers & Sites", icon: Users },
  { id: "quotes", label: "Quotes", icon: FileText },
  { id: "estimator", label: "Job Estimator", icon: Calculator },
  { id: "jobs", label: "Jobs", icon: BriefcaseBusiness },
  { id: "invoices", label: "Invoices", icon: ReceiptText },
  { id: "catalog", label: "Materials & Stock", icon: Boxes },
  { id: "assets", label: "Customer Assets", icon: Wrench },
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "reminders", label: "Reminders", icon: Clock3 },
  { id: "audit", label: "Audit Trail", icon: ClipboardCheck },
  { id: "tickets", label: "Support Tickets", icon: LifeBuoy },
  { id: "contractors", label: "Contractor Roster", icon: HardHat },
  { id: "timecards", label: "Timecard Approval", icon: CheckCircle2 },
  { id: "payroll", label: "Payroll", icon: Wallet },
  { id: "requests", label: "Client Requests", icon: Inbox },
  { id: "community", label: "Community & Training", icon: MessagesSquare },
  { id: "team", label: "Team & Access", icon: ShieldCheck },
];

// Groups the flat `modules` list above into labeled sidebar sections
// (audited: a flat 15-item list had no visual hierarchy at all).
// Each id must exist in `modules`; order within a group is preserved.
const moduleGroups: { label: string; ids: Module[] }[] = [
  { label: "Operations", ids: ["dashboard", "schedule", "jobs"] },
  { label: "Sales & Billing", ids: ["quotes", "estimator", "invoices", "customers", "assets"] },
  { label: "Inventory", ids: ["catalog"] },
  { label: "Team", ids: ["contractors", "timecards", "payroll", "community", "team"] },
  { label: "Client", ids: ["requests"] },
  { label: "Insights & Admin", ids: ["reports", "reminders", "audit", "tickets"] },
];

// Staff roles below Admin — see the RBAC plan's module permission matrix.
// Admin always has full access to every module regardless of this table.
type StaffRole = "assistant_admin" | "dispatcher" | "office_billing";
type Access = "checking" | "signed-out" | "denied" | "admin" | StaffRole;
const MODULE_ACCESS: Record<Module, StaffRole[]> = {
  dashboard: ["assistant_admin", "dispatcher", "office_billing"],
  schedule: ["assistant_admin", "dispatcher"],
  customers: ["assistant_admin", "dispatcher", "office_billing"],
  quotes: ["assistant_admin", "office_billing"],
  estimator: ["assistant_admin", "office_billing"], // Office/Billing can estimate but not create jobs
  jobs: ["assistant_admin", "dispatcher", "office_billing"], // office_billing is view-only, see canCreateNew()
  invoices: ["assistant_admin", "office_billing"],
  catalog: ["assistant_admin", "office_billing"],
  assets: ["assistant_admin", "dispatcher"],
  reports: ["assistant_admin", "office_billing"], // assistant_admin is view-only
  reminders: ["assistant_admin", "office_billing"],
  audit: [], // Admin only
  team: [], // Admin only — role assignment stays Admin-only, per the plan's explicit answer
  tickets: ["assistant_admin"],
  contractors: ["assistant_admin"], // view-only, write stays Admin-only (see firestore.rules)
  timecards: ["assistant_admin"],
  payroll: ["assistant_admin"], // same access as Timecard Approval; the server enforces it too
  requests: ["assistant_admin", "dispatcher"], // dispatcher is view-only
  community: ["assistant_admin"], // moderation; categories are Admin/Assistant Admin, enforced by the handler
};
const hasModuleAccess = (access: Access, moduleId: Module) =>
  access === "admin" || MODULE_ACCESS[moduleId].includes(access as StaffRole);

// The header/sidebar "Create new" button dispatches to the one action that
// actually matches the module you're looking at, instead of silently
// defaulting to "create a job" everywhere except Customers (the bug this
// fixes: clicking it on Invoices used to open a job-creation modal).
// Modules not listed here already have their own dedicated create control
// inside the view itself (e.g. Materials & Stock's "+ Add catalog item"),
// or have nothing to create (Reports, Audit Trail, Timecard Approval) — the
// generic button is hidden for those rather than guessing.
const createActionByModule: Partial<Record<Module, { label: string }>> = {
  dashboard: { label: "Add job" },
  jobs: { label: "Add job" },
  customers: { label: "New customer" },
  quotes: { label: "New quote" },
  assets: { label: "New asset" },
};
const tones: Record<string, string> = {
  sky: "border-crm-accent/20 bg-crm-accent/10 text-crm-accent",
  orange: "border-crm-warning/20 bg-crm-warning/10 text-crm-warning",
  green: "border-crm-success/20 bg-crm-success/10 text-crm-success",
  violet: "border-crm-badge-violet/20 bg-crm-badge-violet/10 text-crm-badge-violet",
  red: "border-crm-error/20 bg-crm-error/10 text-crm-error",
  blue: "border-crm-accent/30 bg-crm-accent/20 text-crm-accent",
  purple: "border-crm-badge-violet/30 bg-crm-badge-violet/20 text-crm-badge-violet",
  slate: "border-crm-hairline bg-crm-surface-card text-crm-muted",
};

// Canonical job-status vocabulary. Case-insensitive lookup so a status
// written in any casing (older records, a future bug) still displays
// correctly instead of dumping the raw stored string; the app's own writes
// use these exact labels, this is the display-side safety net.
const JOB_STATUS_LABELS: Record<string, string> = {
  new: "New",
  scheduled: "Scheduled",
  assigned: "Assigned",
  "in progress": "In Progress",
  onsite: "On Site",
  "on site": "On Site",
  completed: "Completed",
  complete: "Complete",
  "field complete": "Completed",
  "ready to invoice": "Ready to Invoice",
  invoiced: "Invoiced",
  paid: "Paid",
  "partially paid": "Partially Paid",
  voided: "Voided",
  cancelled: "Cancelled",
  canceled: "Canceled",
  closed: "Closed",
};
function formatJobStatus(status?: string): string {
  const raw = status || "New";
  return JOB_STATUS_LABELS[raw.toLowerCase()] || raw.replace(/\b\w/g, (c) => c.toUpperCase());
}
const JOB_STATUS_TONE: Record<string, string> = {
  new: "bg-crm-surface-card text-crm-muted",
  scheduled: "bg-crm-accent-soft-bg text-crm-accent-soft-text",
  assigned: "bg-crm-accent-soft-bg text-crm-accent-soft-text",
  "in progress": "bg-crm-warning-soft-bg text-crm-warning-soft-text",
  onsite: "bg-crm-warning-soft-bg text-crm-warning-soft-text",
  "on site": "bg-crm-warning-soft-bg text-crm-warning-soft-text",
  completed: "bg-crm-success-soft-bg text-crm-success-soft-text",
  complete: "bg-crm-success-soft-bg text-crm-success-soft-text",
  "field complete": "bg-crm-success-soft-bg text-crm-success-soft-text",
  "ready to invoice": "bg-crm-warning-soft-bg text-crm-warning-soft-text",
  invoiced: "bg-crm-accent-soft-bg text-crm-accent-soft-text",
  paid: "bg-crm-success-soft-bg text-crm-success-soft-text",
  "partially paid": "bg-crm-accent-soft-bg text-crm-accent-soft-text",
  voided: "bg-crm-error-soft-bg text-crm-error-soft-text",
  cancelled: "bg-crm-error-soft-bg text-crm-error-soft-text",
  canceled: "bg-crm-error-soft-bg text-crm-error-soft-text",
};
function jobStatusTone(status?: string): string {
  return JOB_STATUS_TONE[(status || "New").toLowerCase()] || "bg-crm-surface-card text-crm-muted";
}

type CatalogItem = {
  id: string;
  name: string;
  sku?: string;
  category?: string;
  unitPrice?: number;
  quantityOnHand?: number;
  reorderThreshold?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
};
type CustomerPersonnel = { id?: string; name: string; email: string; role: string; active?: boolean };
type LiveCustomer = {
  id: string;
  name: string;
  contact?: string;
  email?: string;
  phone?: string;
  sites?: string[];
  assets?: number;
  lifetimeValue?: number;
  portalDelivery?: { status: string; email: string; sentAt: string; expiresAt?: string; revokedAt?: string };
  portalInvites?: { email: string; sentAt: string; emailId?: string; subject?: string }[];
  serviceAgreement?: { status: string; email: string; sentAt: string; expiresAt?: string; signedAt?: string; signerName?: string };
  rateAgreement?: { standardRate: number; nightRate: number; minimumHours: number; agreedAt: string };
  depositPolicy?: "required" | "waived";
  agreementPolicy?: "required" | "waived";
  depositHours?: number;
  depositEstablishedAt?: string;
  creditBalance?: number;
  reminderPreferences?: { enabled?: boolean; appointment?: boolean; quote?: boolean; invoice?: boolean; maintenance?: boolean };
  qboCustomerId?: string;
  personnel?: CustomerPersonnel[];
  billingRecipientEmails?: string[];
  invoiceCcEmails?: string[];
  approvedDomains?: string[];
  referencePrefixes?: string[];
  defaultContactPolicy?: string;
};
export { DispatchDemoContext };
export type { DispatchDemoApi };

export type LiveJob = {
  sourceRequestId?: string;
  id: string;
  customerId?: string;
  workOrderNumber?: string;
  clientReference?: string;
  clientProjectManager?: string;
  depositWaived?: boolean;
  name?: string;
  vendorName?: string;
  address?: string;
  status?: string;
  assignedTechName?: string;
  assignedTechId?: string;
  assignedTechIds?: string[];
  assignedTechNames?: string[];
  targetCompletion?: string;
  quotedValue?: number;
  margin?: number;
  notes?: string;
  hourlyRate?: number;
  customerBillRate?: number;
  customerNightBillRate?: number;
  estimatedHours?: number;
  actualHours?: number;
  equipment?: { description: string; quantity?: string; unitPrice?: number; providedBy?: string; fulfillmentSource?: string; notes?: string }[];
  scopeTasks?: string[];
  schedule?: { date?: string; start?: string; end?: string; days?: string[]; techDays?: Record<string, string[]> };
  workOrderTemplate?: string;
  travelRate?: number;
  technicianLeadId?: string;
  siteContact?: string;
  qaChecklist?: string[];
  signatureRequired?: boolean;
  attachments?: Array<{ name: string; url?: string; storagePath?: string; size?: number; contentType?: string; uploadedAt?: string }>;
  reviewRequest?: { sentAt: string; email: string; count?: number; receivedAt?: string; rating?: number };
};
type LiveQuote = {
  id: string;
  customerId?: string;
  quoteNumber?: string;
  customer: string;
  site: string;
  title: string;
  status: string;
  lineItems: { description: string; quantity: number; unitPrice: number }[];
  total: number;
  stipulations?: string[];
  createdAt?: unknown;
  customerDelivery?: { status: string; email: string; sentAt: string };
  sourceSurveyId?: string;
  sourceSurveyNumber?: string;
  photos?: { id: string; caption?: string }[];
  qboSync?: QuoteQboSync;
};
export type Technician = {
  id: string;
  name?: string;
  companyName?: string;
  specialty?: string;
  authUid?: string;
  profilePhotoUrl?: string;
  accessStatus?: "Pending" | "Active" | "Suspended" | "Offboarded";
  active?: boolean;
};
type InvoiceLine = {
  description: string;
  quantity: number;
  unitPrice: number;
  kind?: "labor" | "material" | "service" | "credit";
};
export type LiveInvoice = {
  id: string;
  invoiceNumber?: string;
  jobId?: string;
  workOrderNumber?: string;
  clientReference?: string;
  clientProjectManager?: string;
  type?: string;
  depositCredit?: { status: "held" | "applied" | "credit"; appliedToInvoiceId?: string };
  customer: string;
  site?: string;
  status: string;
  issueDate: string;
  dueDate: string;
  serviceDate?: string;
  paymentTerms?: string;
  customerMessage?: string;
  discount?: number;
  lineItems: InvoiceLine[];
  subtotal: number;
  taxRate: number;
  tax: number;
  total: number;
  amountPaid: number;
  balance: number;
  payments?: {
    amount: number;
    method: string;
    reference?: string;
    receivedAt: string;
  }[];
  qboSync?: {
    status: string;
    id?: string;
    syncToken?: string;
    lastSyncedAt?: string;
    lastReconciledAt?: string;
    reconciliationStatus?: string;
    error?: string;
  };
  customerDelivery?: { status: string; email: string; sentAt: string };
};
type BillingTimeEntry = {
  active?: boolean; date?: string; clockIn?: string; clockOut?: string; jobSite?: string;
  id: string; jobId?: string; technicianUid?: string; technicianName?: string; totalHours?: string | number; rate?: number;
  suppliesCost?: string | number; suppliesItems?: Array<{ description?: string; amount?: number; cost?: number }>;
  travelCost?: string | number; bonusCost?: string | number; laborStatus?: string; suppliesStatus?: string; travelStatus?: string; status?: string; qboReadyAt?: string;
};
type CustomerAsset = {
  id: string;
  jobId?: string;
  workOrderNumber?: string;
  customerId: string;
  customerName: string;
  site: string;
  name: string;
  category: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  installDate?: string;
  warrantyExpiration?: string;
  status: "Active" | "Out of Service" | "Retired";
  maintenance?: {
    enabled: boolean;
    frequencyMonths: number;
    nextServiceDate: string;
    description: string;
    estimatedHours: number;
  };
  lastGeneratedDueDate?: string;
  serviceHistory?: {
    date: string;
    jobId?: string;
    workOrderNumber?: string;
    notes?: string;
  }[];
};

type AuditLog = {
  id: string;
  actorUid?: string;
  actorEmail?: string;
  actorLabel?: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  source?: string;
  createdAt?: unknown;
};
type ReminderDelivery = { id: string; type: string; entityId: string; email: string; status: string; manual?: boolean; sentAt?: string; createdAt?: string; error?: string; escalation?: "gentle" | "firm" | "urgent" };

async function recordAudit(action: string, entityType: string, entityId: string, summary: string, details: Record<string, unknown> = {}) {
  const user = auth.currentUser;
  try {
    await addDoc(collection(db, "audit_logs"), {
      actorUid: user?.uid || null,
      actorEmail: user?.email || "Administrator",
      actorLabel: user?.email || "Administrator",
      action,
      entityType,
      entityId,
      summary,
      details,
      source: "crm",
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.error("Audit log write failed:", error);
  }
}

export default function CRM() {
  const { theme: crmTheme, toggle: toggleCrmTheme } = useCrmTheme();
  const [module, setModule] = useState<Module>(() => {
    // Lets a notification email/redirect (e.g. "new client request", "new
    // portal access request") deep-link straight to the relevant module
    // instead of always landing on the dashboard.
    const requested = new URLSearchParams(window.location.search).get("module");
    const match = modules.find((item) => item.id === requested);
    return match ? match.id : "dashboard";
  });
  const [mobileNav, setMobileNav] = useState(false);
  const [query, setQuery] = useState("");
  const [access, setAccess] = useState<Access>("checking");
  const [login, setLogin] = useState({ email: "", password: "" });
  const [loginError, setLoginError] = useState("");
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [liveCustomers, setLiveCustomers] = useState<LiveCustomer[]>([]);
  const [rawJobs, setLiveJobs] = useState<LiveJob[]>([]);
  const [liveQuotes, setLiveQuotes] = useState<LiveQuote[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [liveInvoices, setLiveInvoices] = useState<LiveInvoice[]>([]);
  const [billingTimeEntries, setBillingTimeEntries] = useState<BillingTimeEntry[]>([]);
  // Job profit planning (Admin, Assistant Admin, Office/Billing only).
  const [costPlans, setCostPlans] = useState<Record<string, CostPlan>>({});
  const [jobExpenses, setJobExpenses] = useState<JobExpense[]>([]);
  const [costingSettings, setCostingSettings] = useState<Record<string, unknown> | null>(null);
  const [profitJob, setProfitJob] = useState<LiveJob | null>(null);
  const [assets, setAssets] = useState<CustomerAsset[]>([]);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [reminderDeliveries, setReminderDeliveries] = useState<ReminderDelivery[]>([]);
  const [createType, setCreateType] = useState<"customer" | "job" | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [scheduleJob, setScheduleJob] = useState<LiveJob | null>(null);
  const [selectedJob, setSelectedJob] = useState<LiveJob | null>(null);
  const [previewJob, setPreviewJob] = useState<LiveJob | null>(null);
  const [invoiceJob, setInvoiceJob] = useState<LiveJob | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<LiveInvoice | null>(
    null,
  );
  const [assetOpen, setAssetOpen] = useState(false);
  const liveJobs = useMemo(() => rawJobs.map((job) => {
    const ids = assignmentIds(job);
    const names = ids.map((id) => {
      const tech = technicians.find((item) => item.id === id);
      return tech?.name || tech?.companyName || (id === 'ALL' ? 'All technicians' : `Unknown technician (${id})`);
    });
    return { ...job, assignedTechIds: ids, assignedTechName: names.length ? names.join(', ') : job.assignedTechName, vendorName: customerFor(job, liveCustomers)?.name || job.vendorName };
  }), [rawJobs, technicians, liveCustomers]);
  const assignableTechnicians = technicians.filter(
    (technician) =>
      technician.active !== false && (!technician.accessStatus || technician.accessStatus === "Active"),
  );
  const canProfit = access === "admin" || access === "assistant_admin" || access === "office_billing";
  const canEditProfit = access === "admin" || access === "assistant_admin";
  const profitSettings = useMemo(() => resolveSettings(costingSettings as never), [costingSettings]);
  // One headline margin per job for the Jobs list: the plan's projection when there is one,
  // otherwise what has happened so far (including work not yet invoiced).
  const profitByJob = useMemo(() => {
    if (!canProfit) return {} as Record<string, ProfitHeadline>;
    const settings = { mileageRate: profitSettings.mileageRate, overheadPerLaborHour: profitSettings.overheadPerLaborHour, contingencyPct: profitSettings.contingencyPct, targetMarginPct: profitSettings.targetMarginPct };
    return Object.fromEntries(liveJobs.filter((job) => job.status !== "voided").map((job) => [job.id, profitHeadline({
      job,
      customer: customerFor(job, liveCustomers) as never,
      plan: costPlans[job.id],
      entries: billingTimeEntries.filter((entry) => entry.jobId === job.id) as never,
      invoices: liveInvoices.filter((invoice) => invoice.jobId === job.id) as never,
      expenses: jobExpenses.filter((expense) => expense.jobId === job.id) as never,
      settings,
    })]));
  }, [canProfit, liveJobs, liveCustomers, costPlans, billingTimeEntries, liveInvoices, jobExpenses, profitSettings]);
  const currentLabel = modules.find((item) => item.id === module)?.label;
  const unlinkedJobs = liveJobs.filter((job) => !customerFor(job, liveCustomers));
  useEffect(
    () =>
      onAuthStateChanged(auth, async (user) => {
        if (!user) {
          setAccess("signed-out");
          return;
        }
        let token = await user.getIdTokenResult();
        if (token.claims.admin !== true) {
          const response = await fetch("/api/admin/bootstrap", {
            method: "POST",
            headers: { Authorization: `Bearer ${await user.getIdToken()}` },
          });
          if (response.ok) token = await user.getIdTokenResult(true);
        }
        if (token.claims.admin === true) return setAccess("admin");
        const staffRole = token.claims.staffRole;
        if (staffRole === "assistant_admin" || staffRole === "dispatcher" || staffRole === "office_billing") {
          return setAccess(staffRole);
        }
        setAccess("denied");
      }),
    [],
  );
  // Deep-link/devtools guard: if a restricted role's `module` state somehow
  // points at a module it can't see, bounce back to the always-accessible
  // dashboard rather than rendering (and issuing Firestore reads for) it.
  useEffect(() => {
    if (access === "checking" || access === "signed-out" || access === "denied") return;
    if (!hasModuleAccess(access, module)) setModule("dashboard");
  }, [access, module]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qboConnect = params.get("qbo_connect");
    if (qboConnect === "success") {
      alert(`QuickBooks Online connected successfully! (Realm ID: ${params.get("realmId")})`);
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (qboConnect === "error") {
      alert(`QuickBooks connection failed: ${params.get("details")}`);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);
  useEffect(() => {
    if (access === "checking" || access === "signed-out" || access === "denied") return;
    // Each listener is gated to match its collection's firestore.rules read
    // condition, so a restricted role never issues a doomed onSnapshot call.
    const isAdmin = access === "admin";
    const can = (roles: StaffRole[]) => isAdmin || roles.includes(access as StaffRole);
    const stops: Array<() => void> = [];

    if (can(["assistant_admin", "dispatcher", "office_billing"])) {
      stops.push(onSnapshot(collection(db, "customers"), (snapshot) =>
        setLiveCustomers(
          snapshot.docs.map(
            (item) => ({ id: item.id, ...item.data() }) as LiveCustomer,
          ),
        ),
      ));
      stops.push(onSnapshot(collection(db, "jobs"), (snapshot) =>
        setLiveJobs(
          snapshot.docs
            .map((item) => ({ id: item.id, ...item.data() }) as LiveJob)
            .filter((item) => item.status !== "voided"),
        ),
      ));
    }
    if (can(["assistant_admin", "office_billing"])) {
      stops.push(onSnapshot(collection(db, "quotes"), (snapshot) =>
        setLiveQuotes(
          snapshot.docs.map(
            (item) => ({ id: item.id, ...item.data() }) as LiveQuote,
          ),
        ),
      ));
      stops.push(onSnapshot(collection(db, "invoices"), (snapshot) =>
        setLiveInvoices(
          snapshot.docs.map(
            (item) => ({ id: item.id, ...item.data() }) as LiveInvoice,
          ),
        ),
      ));
      stops.push(onSnapshot(collection(db, "catalog_items"), (snapshot) =>
        setCatalogItems(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as CatalogItem)),
      ));
      stops.push(onSnapshot(collection(db, "reminder_deliveries"), (snapshot) =>
        setReminderDeliveries(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as ReminderDelivery)),
      ));
      stops.push(onSnapshot(collection(db, "job_cost_plans"), (snapshot) =>
        setCostPlans(Object.fromEntries(snapshot.docs.map((item) => [item.id, item.data() as CostPlan]))),
      ));
      stops.push(onSnapshot(collection(db, "job_expenses"), (snapshot) =>
        setJobExpenses(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as JobExpense)),
      ));
      stops.push(onSnapshot(doc(db, "costing_settings", "default"), (snapshot) =>
        setCostingSettings(snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null),
      ));
    }
    if (can(["assistant_admin", "dispatcher"])) {
      stops.push(onSnapshot(collection(db, "contractors"), (snapshot) =>
        setTechnicians(
          snapshot.docs.map(
            (item) => ({ id: item.id, ...item.data() }) as Technician,
          ),
        ),
      ));
    }
    if (can(["assistant_admin"])) {
      stops.push(onSnapshot(collection(db, "time_entries"), (snapshot) => setBillingTimeEntries(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as BillingTimeEntry))));
    }
    if (can(["assistant_admin", "dispatcher"])) {
      stops.push(onSnapshot(collection(db, "customer_assets"), (snapshot) =>
        setAssets(
          snapshot.docs.map(
            (item) => ({ id: item.id, ...item.data() }) as CustomerAsset,
          ),
        ),
      ));
    }
    if (isAdmin) {
      stops.push(onSnapshot(
        firestoreQuery(collection(db, "audit_logs"), orderBy("createdAt", "desc"), limit(500)),
        (snapshot) =>
          setAuditLogs(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as AuditLog)),
      ));
    }
    return () => stops.forEach((stop) => stop());
  }, [access]);
  const liveLifecycle = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // A first-job deposit invoice shares the job's id but doesn't mean the job has been billed.
    const invoicedJobs = new Set(liveInvoices.filter((invoice) => invoice.type !== "deposit").map((invoice) => invoice.jobId).filter(Boolean));
    const newJobs = liveJobs.filter((job) => (job.status || "New") === "New");
    const pendingQuotes = liveQuotes.filter((quote) => !["Accepted", "Converted", "Rejected"].includes(quote.status));
    const activeJobs = liveJobs.filter((job) => !isClosedJob(job));
    const readyToInvoice = liveJobs.filter((job) => job.status === "Ready to Invoice" && !invoicedJobs.has(job.id));
    const overdue = liveInvoices.filter((invoice) => invoice.balance > 0 && invoice.dueDate && new Date(`${invoice.dueDate}T00:00:00`) < today);
    const currency = (value: number) => value.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
    return [
      { label: "New requests", target: "jobs" as Module, value: newJobs.length, icon: Inbox, tone: "sky", sub: `${newJobs.filter(needsDispatch).length} unassigned` },
      { label: "Quotes pending", target: "quotes" as Module, value: pendingQuotes.length, icon: FileText, tone: "orange", sub: currency(pendingQuotes.reduce((sum, quote) => sum + Number(quote.total || 0), 0)) },
      { label: "Jobs in progress", target: "jobs" as Module, value: activeJobs.length, icon: HardHat, tone: "green", sub: `${activeJobs.filter((job) => job.schedule?.date).length} scheduled` },
      { label: "Ready to invoice", target: "invoices" as Module, value: readyToInvoice.length, icon: ReceiptText, tone: "violet", sub: currency(readyToInvoice.reduce((sum, job) => sum + Number(job.quotedValue || 0), 0)) },
      { label: "Overdue", target: "invoices" as Module, value: overdue.length, icon: AlertTriangle, tone: "red", sub: currency(overdue.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0)) },
    ];
  }, [liveInvoices, liveJobs, liveQuotes]);
  const go = (target: Module) => {
    setModule(target);
    setMobileNav(false);
  };

  // Dispatches "Create new" to whatever the current module actually means by
  // it (see createActionByModule above) instead of always opening the job
  // modal. No-ops for modules with no mapped action -- those hide the button.
  // Office/Billing sees the Jobs module (and the job list embedded in
  // Dashboard) read-only — they can't create/reassign jobs, only bill them —
  // so the "Add job" create action is hidden for that combination even
  // though createActionByModule otherwise maps both modules to it.
  const canCreateNew = (target: Module) => {
    if (!createActionByModule[target]) return false;
    if (access === "admin") return true;
    if ((target === "jobs" || target === "dashboard") && access === "office_billing") return false;
    return hasModuleAccess(access, target);
  };

  const handleCreateNew = () => {
    if (!canCreateNew(module)) return;
    if (module === "customers") return setCreateType("customer");
    if (module === "quotes") return setQuoteOpen(true);
    if (module === "assets") return setAssetOpen(true);
    if (createActionByModule[module]) return setCreateType("job");
  };

  const confirmSignOut = () => {
    if (confirm("Sign out of the CRM?")) { void clearSurveyCache(); void signOut(auth); }
  };

  const submitLogin = async (event: FormEvent) => {
    event.preventDefault();
    setIsSigningIn(true);
    setLoginError("");
    try {
      await signInWithEmailAndPassword(
        auth,
        login.email.trim(),
        login.password,
      );
    } catch {
      setLoginError(
        "The email or password is incorrect, or this account does not have CRM access.",
      );
    } finally {
      setIsSigningIn(false);
    }
  };
  if (access === "checking" || access === "signed-out" || access === "denied")
    return (
      <AccessGate
        access={access}
        login={login}
        setLogin={setLogin}
        error={loginError}
        pending={isSigningIn}
        onSubmit={submitLogin}
      />
    );
  return (
    <div className={`min-h-screen bg-crm-surface-soft text-crm-body ${crmTheme === "dark" ? "dark" : ""}`}>
      <header className="sticky top-0 z-40 flex h-16 items-center border-b border-crm-hairline bg-crm-canvas px-3 text-crm-ink shadow-sm lg:px-5">
        <button
          onClick={() => setMobileNav(!mobileNav)}
          className="mr-2 rounded-lg p-2 text-crm-muted lg:hidden"
          aria-label="Toggle CRM navigation"
        >
          {mobileNav ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <div className="flex items-center gap-3 border-r border-crm-hairline pr-4">
          <img
            src={crmTheme === "dark" ? "/logo-dark.png" : "/logo-light.png"}
            alt="TechSavvy LLC"
            className="h-11 w-auto"
          />
          <p className="hidden text-[10px] uppercase tracking-[.18em] text-crm-muted sm:block">
            Field Operations
          </p>
        </div>
        <div className="hidden flex-1 items-center px-5 md:flex">
          <label className="flex w-full max-w-xl items-center gap-2 rounded-lg border border-crm-hairline bg-crm-surface-soft px-3 py-2">
            <Search className="h-4 w-4 text-crm-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-transparent text-sm text-crm-ink outline-none placeholder:text-crm-muted-soft"
              placeholder="Search jobs…"
            />
          </label>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <a
            href="/surveys"
            className="hidden items-center gap-2 rounded-lg border border-crm-hairline px-3 py-2 text-xs font-semibold text-crm-body hover:bg-crm-surface-soft sm:flex"
          >
            <ClipboardCheck className="h-3.5 w-3.5" /> Site surveys
          </a>
          {access === "admin" && (
            <a
              href="https://techsavvy-content.sanity.studio"
              target="_blank"
              rel="noopener noreferrer"
              title="Write and publish blog posts, and approve comments (opens the Sanity Studio)"
              aria-label="Blog Studio"
              className="flex items-center gap-2 rounded-lg border border-crm-hairline px-2.5 py-2 text-xs font-semibold text-crm-body hover:bg-crm-surface-soft sm:px-3"
            >
              <Newspaper className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Blog Studio</span>
            </a>
          )}
          {canCreateNew(module) && (
            <button
              onClick={handleCreateNew}
              className="hidden items-center gap-2 rounded-lg border border-crm-hairline px-3 py-2 text-xs font-semibold text-crm-body hover:bg-crm-surface-soft sm:flex"
            >
              <Plus className="h-3.5 w-3.5" /> {createActionByModule[module]!.label}
            </button>
          )}
          <a href="/crm" title="Back to admin dashboard" aria-label="Back to admin dashboard" className="rounded-lg p-2 text-crm-muted hover:bg-crm-surface-soft">
            <Settings className="h-4 w-4" />
          </a>
          <CrmThemeToggle theme={crmTheme} onToggle={toggleCrmTheme} />
          <button
            onClick={confirmSignOut}
            className="grid h-8 w-8 place-items-center rounded-full bg-crm-primary text-[10px] font-bold text-crm-on-primary"
            title="Sign out"
            aria-label="Sign out"
          >
            TT
          </button>
        </div>
      </header>
      <div className="flex min-h-[calc(100vh-4rem)]">
        <aside
          className={`${mobileNav ? "fixed inset-y-16 left-0 z-30 flex" : "hidden"} w-64 flex-col border-r border-crm-hairline bg-crm-canvas shadow-xl lg:static lg:flex lg:shadow-none`}
        >
          {canCreateNew(module) && (
            <div className="border-b border-crm-hairline-soft p-3">
              <button
                onClick={handleCreateNew}
                className="flex w-full items-center justify-between rounded-lg bg-crm-primary px-3 py-2.5 text-xs font-semibold text-crm-on-primary hover:bg-crm-primary-active"
              >
                <span className="flex items-center gap-2">
                  <Plus className="h-4 w-4" /> {createActionByModule[module]!.label}
                </span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <nav className="flex-1 space-y-4 overflow-y-auto p-3">
            {moduleGroups.map((group) => {
              const visibleIds = group.ids.filter((id) => hasModuleAccess(access, id));
              if (visibleIds.length === 0) return null;
              return (
              <div key={group.label}>
                <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-crm-muted-soft">
                  {group.label}
                </p>
                <div className="space-y-1">
                  {visibleIds.map((id) => {
                    const item = modules.find((m) => m.id === id);
                    if (!item) return null;
                    const Icon = item.icon;
                    const count = id === 'jobs' ? liveJobs.length : id === 'quotes' ? liveQuotes.length : id === 'invoices' ? liveInvoices.length : undefined;
                    return (
                      <button
                        key={id}
                        onClick={() => go(id)}
                        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium ${module === id ? "bg-crm-surface-card text-crm-ink" : "text-crm-muted hover:bg-crm-surface-soft"}`}
                      >
                        <Icon className="h-4 w-4" />
                        <span className="flex-1">{item.label}</span>
                        {count ? (
                          <span className="rounded-full bg-crm-surface-strong px-2 py-0.5 text-[10px] text-crm-muted">
                            {count}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                  {group.label === "Sales & Billing" && (access === "admin" || ["assistant_admin", "dispatcher", "office_billing"].includes(access as string)) && (
                    <a
                      href="/surveys"
                      target="_blank"
                      rel="noopener"
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-crm-muted hover:bg-crm-surface-soft"
                    >
                      <ClipboardCheck className="h-4 w-4" />
                      <span className="flex-1">Site Surveys</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
              );
            })}
          </nav>
          <div className="border-t border-crm-hairline-soft p-4">
            <div className="flex items-center gap-2 text-[11px] text-crm-muted">
              <span className="h-2 w-2 rounded-full bg-crm-success" /> Live
              operations sync
            </div>
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-hidden">
          <div className="border-b border-crm-hairline bg-crm-canvas px-4 py-4 lg:px-6">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-crm-muted">
                  <span>Field Operations</span>
                  <ChevronRight className="h-3 w-3" />
                  <span className="text-crm-ink">{currentLabel}</span>
                </div>
                <h1 className="crm-display-sm mt-1 text-crm-ink">
                  {currentLabel}
                </h1>
              </div>
              <div className="flex gap-2">
                <button onClick={() => go('reports')} className="flex items-center gap-2 rounded-lg border border-crm-hairline px-3 py-2 text-xs font-semibold text-crm-body hover:bg-crm-surface-soft">
                  <Archive className="h-3.5 w-3.5" /> Export
                </button>
                {canCreateNew(module) && (
                  <button
                    onClick={handleCreateNew}
                    className="flex items-center gap-2 rounded-lg bg-crm-primary px-3 py-2 text-xs font-semibold text-crm-on-primary hover:bg-crm-primary-active"
                  >
                    <Plus className="h-3.5 w-3.5" /> {createActionByModule[module]!.label}
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="space-y-5 p-4 lg:p-6">
            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {liveLifecycle.map(({ label, target, value, icon: Icon, tone, sub }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setModule(target)}
                  className="rounded border border-crm-hairline bg-crm-canvas p-4 text-left shadow-sm hover:shadow-md"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-crm-muted">
                      {label}
                    </span>
                    <span className={`rounded border p-1.5 ${tones[tone as keyof typeof tones]}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                  </div>
                  <div className="mt-3 flex items-end justify-between">
                    <span className="crm-display-md">{value}</span>
                    <span className="text-[10px] text-crm-muted">{sub}</span>
                  </div>
                </button>
              ))}
            </section>
            {unlinkedJobs.length > 0 && <div role="status" className="mb-4 rounded border border-crm-warning/30 bg-crm-warning-soft-bg p-3 text-xs text-crm-warning-soft-text">Customer link needs review: {unlinkedJobs.map((job) => <button key={job.id} onClick={() => setSelectedJob(job)} className="ml-2 underline">{job.name || job.id}</button>)}. No customer was guessed.</div>}
            {module === "schedule" ? (
              <>
                <LiveSchedulingQueue
                  jobs={liveJobs}
                  onSchedule={setScheduleJob}
                />
                <TechWorkloadSummary jobs={liveJobs} technicians={technicians} />
                <LiveScheduleBoard
                  jobs={liveJobs}
                  technicians={technicians}
                  onSchedule={setScheduleJob}
                />
              </>
            ) : module === "customers" ? (
              <CustomersView
                customers={liveCustomers}
                jobs={liveJobs}
                quotes={liveQuotes}
                invoices={liveInvoices}
                assets={assets}
                onCreate={() => setCreateType("customer")}
              />
            ) : module === "quotes" ? (
              <QuotesView
                quotes={liveQuotes}
                customers={liveCustomers}
                onCreate={() => setQuoteOpen(true)}
              />
            ) : module === "jobs" ? (
              <LiveJobsView
                jobs={liveJobs.filter((job) => [job.name, job.vendorName, job.address, job.workOrderNumber, job.assignedTechName].join(' ').toLowerCase().includes(query.toLowerCase()))}
                onOpen={setSelectedJob}
                onSchedule={setScheduleJob}
                profit={canProfit ? profitByJob : undefined}
                onProfit={canProfit ? setProfitJob : undefined}
                invoices={liveInvoices}
              />
            ) : module === "catalog" ? (
              <CatalogView items={catalogItems} jobs={liveJobs} onOpenJob={setSelectedJob} />
            ) : module === "invoices" ? (
              <InvoicesView
                invoices={liveInvoices}
                jobs={liveJobs}
                timeEntries={billingTimeEntries}
                onCreate={setInvoiceJob}
                onPayment={setPaymentInvoice}
              />
            ) : module === "assets" ? (
              <AssetsView assets={assets} jobs={liveJobs} customers={liveCustomers} onOpenJob={setSelectedJob} onCreate={() => setAssetOpen(true)} />
            ) : module === "reports" ? (
              <ReportsView
                jobs={liveJobs}
                quotes={liveQuotes}
                invoices={liveInvoices}
                assets={assets}
                technicians={technicians}
                timeEntries={billingTimeEntries}
              />
            ) : module === "estimator" ? (
              <JobEstimator
                customers={liveCustomers}
                settings={costingSettings}
                canCreate={canEditProfit}
                canEditSettings={canEditProfit}
                onOpenJob={(job) => setProfitJob(job as unknown as LiveJob)}
              />
            ) : module === "audit" ? (
              <AuditTrailView logs={auditLogs} />
            ) : module === "tickets" ? (
              <SupportTicketsAdmin />
            ) : module === "contractors" ? (
              <ContractorRosterAdmin contractors={technicians} jobs={liveJobs} />
            ) : module === "timecards" ? (
              <TimecardApprovalAdmin contractors={technicians} />
            ) : module === "payroll" ? (
              <PayrollAdmin contractors={technicians} jobs={liveJobs} />
            ) : module === "requests" ? (
              <ClientRequestsAdmin contractors={technicians as unknown as { id: string; name: string; email: string }[]} />
            ) : module === "community" ? (
              <CommunityAdmin isAdminTier={access === "admin" || access === "assistant_admin"} />
            ) : module === "team" ? (
              <StaffAccessAdmin />
            ) : module === "reminders" ? (
              <RemindersView customers={liveCustomers} jobs={liveJobs} quotes={liveQuotes} invoices={liveInvoices} assets={assets} deliveries={reminderDeliveries} onOpenJob={(job) => { setSelectedJob(job); go("jobs"); }} />
            ) : module === "dashboard" ? (
              <><LiveJobsView jobs={liveJobs.filter((job) => [job.name, job.vendorName, job.workOrderNumber].join(' ').toLowerCase().includes(query.toLowerCase()))} onOpen={setSelectedJob} onSchedule={setScheduleJob} invoices={liveInvoices} />{access === "admin" && <AuditTrailView logs={auditLogs} />}</>
            ) : (
              <MaterialAllocations jobs={liveJobs} onOpen={setSelectedJob} />
            )}
          </div>
        </main>
      </div>
      {createType && (
        <CreateRecordModal
          type={createType}
          customers={liveCustomers}
          onClose={() => setCreateType(null)}
        />
      )}
      {quoteOpen && (
        <QuoteModal
          customers={liveCustomers}
          onClose={() => setQuoteOpen(false)}
        />
      )}
      {scheduleJob && (
        <div key={scheduleJob.id}>
        <ScheduleModal
          job={liveJobs.find((job) => job.id === scheduleJob.id) || scheduleJob}
          jobs={liveJobs}
          technicians={assignableTechnicians}
          onClose={() => setScheduleJob(null)}
          onOpenJob={(job) => setSelectedJob(job)}
        />
        </div>
      )}
      {selectedJob && (
        <JobDetailModal
          job={liveJobs.find((job) => job.id === selectedJob.id) || selectedJob}
          customers={liveCustomers}
          technicians={technicians}
          assignableTechnicians={assignableTechnicians}
          timeEntries={billingTimeEntries.filter((entry) => entry.jobId === selectedJob.id)}
          onClose={() => setSelectedJob(null)}
          onPreview={(job) => setPreviewJob(job)}
          canMessage={access === "admin" || access === "assistant_admin" || access === "dispatcher"}
          canSendClientVisible={access === "admin" || access === "assistant_admin"}
          depositInvoices={liveInvoices.filter((invoice) => invoice.jobId === selectedJob.id)}
          canBill={access === "admin" || access === "assistant_admin" || access === "office_billing"}
          canWaive={access === "admin" || access === "assistant_admin"}
          canLogHours={access === "admin" || access === "assistant_admin"}
          onOpenProfit={canProfit ? () => setProfitJob(selectedJob) : undefined}
        />
      )}
      {profitJob && canProfit && (
        <JobProfitPanel
          job={liveJobs.find((job) => job.id === profitJob.id) || profitJob}
          customer={customerFor(profitJob, liveCustomers) as never}
          technicians={technicians}
          entries={billingTimeEntries.filter((entry) => entry.jobId === profitJob.id) as never}
          invoices={liveInvoices.filter((invoice) => invoice.jobId === profitJob.id) as never}
          plan={costPlans[profitJob.id] || null}
          expenses={jobExpenses}
          settings={costingSettings}
          canEdit={canEditProfit}
          canSeeActuals={canEditProfit}
          onAssignTechs={canEditProfit ? async (techIds) => {
            const current = liveJobs.find((job) => job.id === profitJob.id) || profitJob;
            await saveJob({ id: current.id, name: current.name || "", assignedTechIds: techIds }, current as unknown as Record<string, unknown>);
            await recordAudit("updated", "job", current.id, `Assigned ${techIds.length} technician${techIds.length === 1 ? "" : "s"} from the profit plan`, { assignedTechIds: techIds });
          } : undefined}
          onClose={() => setProfitJob(null)}
        />
      )}
      {previewJob && (
        <Suspense fallback={null}>
          <TechnicianWorkOrderPreview
            job={previewJob}
            technicianName={technicians.find((tech) => tech.id === previewJob.technicianLeadId)?.name || "Assigned Technician"}
            onClose={() => setPreviewJob(null)}
          />
        </Suspense>
      )}
      {invoiceJob && (
        <InvoiceModal job={invoiceJob} timeEntries={billingTimeEntries.filter((entry)=>entry.jobId===invoiceJob.id)} customers={liveCustomers} invoices={liveInvoices} onClose={() => setInvoiceJob(null)} />
      )}
      {paymentInvoice && (
        <PaymentModal
          invoice={paymentInvoice}
          onClose={() => setPaymentInvoice(null)}
        />
      )}
      {assetOpen && (
        <AssetModal
          customers={liveCustomers}
          onClose={() => setAssetOpen(false)}
        />
      )}
    </div>
  );
}

function CustomersView({
  customers: records,
  jobs,
  quotes,
  invoices,
  assets,
  onCreate,
}: {
  customers: LiveCustomer[];
  jobs: LiveJob[];
  quotes: LiveQuote[];
  invoices: LiveInvoice[];
  assets: CustomerAsset[];
  onCreate: () => void;
}) {
  const [managing, setManaging] = useState("");
  const [editingCustomer, setEditingCustomer] = useState<LiveCustomer | null>(null);
  const [inviteCustomer, setInviteCustomer] = useState<LiveCustomer | null>(null);
  const [clientUsers, setClientUsers] = useState<
    { customerId: string; email: string; status: string; displayName: string }[]
  >([]);
  useEffect(() => {
    (async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        const response = await fetch("/api/contact?operation=list-client-users", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const result = await response.json();
        if (response.ok) setClientUsers(result.users || []);
      } catch {
        // Non-critical: portal-invite acceptance status just won't show.
      }
    })();
  }, []);
  const [agreementCustomer, setAgreementCustomer] = useState<LiveCustomer | null>(null);
  const [viewingAgreement, setViewingAgreement] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LiveCustomer | null>(null);
  const [syncingCustomers, setSyncingCustomers] = useState(false);
  const syncFromQuickBooks = async () => {
    setSyncingCustomers(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/admin/quickbooks/status?operation=sync-customers", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "QuickBooks customer sync failed.");
      const ambiguousNote = result.ambiguous.length ? ` ${result.ambiguous.length} name(s) matched more than one CRM customer and were left unresolved -- check the Audit Trail for details.` : "";
      alert(`QuickBooks customer sync complete: ${result.linked.length} linked to existing customers, ${result.created.length} new customers created.${ambiguousNote}`);
    } catch (error) {
      alert(error instanceof Error ? error.message : "QuickBooks customer sync failed.");
    } finally {
      setSyncingCustomers(false);
    }
  };
  const viewAgreement = async (customer: LiveCustomer) => {
    setViewingAgreement(customer.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/contact?operation=agreement-pdf-link", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ customerId: customer.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The signed agreement could not be opened.");
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      alert(error instanceof Error ? error.message : "The signed agreement could not be opened.");
    } finally {
      setViewingAgreement("");
    }
  };
  const managePortal = async (customer: LiveCustomer, action: "preview" | "revoke") => {
    if (action === "revoke" && !confirm(`Revoke portal access for ${customer.name}? Their current link will stop working immediately.`)) return;
    setManaging(`${action}-${customer.id}`);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/contact?operation=manage-customer-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ customerId: customer.id, action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Portal access could not be updated.");
      if (action === "preview") window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Portal access could not be updated.");
    } finally {
      setManaging("");
    }
  };
  return (
    <section className="rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <header className="flex flex-col justify-between gap-3 border-b border-crm-hairline-soft p-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-sm font-bold">Customer card files</h2>
          <p className="text-[10px] text-crm-muted">
            Live contacts, sites, assets and transaction history
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void syncFromQuickBooks()} disabled={syncingCustomers} className="rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-[9px] font-bold uppercase text-crm-ink disabled:opacity-40">{syncingCustomers ? "Syncing…" : "Sync from QuickBooks"}</button>
        </div>
      </header>
      {records.length ? (
        <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
          {records.map((c) => {
            const openJobs = jobs.filter(
              (job) => customerFor(job, records)?.id === c.id && !isClosedJob(job),
            ).length;
            return (
              <article
                key={c.id}
                className="rounded border border-crm-hairline p-4 transition-colors hover:border-crm-success hover:bg-crm-success-soft-bg/40"
              >
                <div className="flex items-start justify-between">
                  <span className="grid h-9 w-9 place-items-center rounded bg-crm-surface-card text-crm-ink">
                    <Building2 className="h-4 w-4" />
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setEditingCustomer(c)}
                      className="text-[9px] font-bold uppercase text-crm-muted hover:text-crm-ink"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => setDeleteTarget(c)}
                      className="text-[9px] font-bold uppercase text-crm-muted hover:text-crm-error"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                <h3 className="mt-4 text-xs font-bold">{c.name}</h3>
                <p className="text-[10px] text-crm-muted">
                  Primary: {c.personnel?.find((p) => p.role === "primary_contact" && p.active !== false)?.name || c.contact || "Not set"}
                </p>
                {(() => {
                  const invites = c.portalInvites || [];
                  if (!invites.length)
                    return (
                      <div className="mt-3 rounded bg-crm-surface-soft px-2.5 py-2">
                        <span className="text-[8px] font-bold uppercase text-crm-muted">No portal invites sent yet</span>
                      </div>
                    );
                  return (
                    <div className="mt-3 space-y-1.5 rounded bg-crm-surface-soft px-2.5 py-2">
                      <span className="text-[8px] font-bold uppercase text-crm-muted">Portal invites</span>
                      {invites.map((invite, index) => {
                        const match = clientUsers.find(
                          (u) => u.customerId === c.id && u.email === invite.email.toLowerCase(),
                        );
                        const statusLabel =
                          match?.status === "active"
                            ? "Active"
                            : match?.status === "pending"
                              ? "Pending approval"
                              : "Not registered yet";
                        const statusClass =
                          match?.status === "active"
                            ? "text-crm-success"
                            : match?.status === "pending"
                              ? "text-crm-warning"
                              : "text-crm-muted";
                        return (
                          <div
                            key={`${invite.email}-${invite.sentAt}-${index}`}
                            className="flex items-center justify-between gap-2 text-[9px]"
                          >
                            <span className="truncate text-crm-body" title={invite.email}>
                              {invite.email}
                            </span>
                            <span className={`shrink-0 font-bold uppercase ${statusClass}`}>{statusLabel}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
                <div className="mt-4 grid grid-cols-3 border-y border-crm-hairline-soft py-3 text-center">
                  <div>
                    <b className="block text-xs">{c.sites?.length || 0}</b>
                    <span className="text-[8px] text-crm-muted">SITES</span>
                  </div>
                  <div>
                    <b className="block text-xs">{openJobs}</b>
                    <span className="text-[8px] text-crm-muted">JOBS</span>
                  </div>
                  <div>
                    <b className="block text-xs">{assets.filter((asset) => customerFor(asset, records)?.id === c.id).length}</b>
                    <span className="text-[8px] text-crm-muted">ASSETS</span>
                  </div>
                </div>
                <div className="mt-3 flex justify-between text-[9px]">
                  <span className="text-crm-muted">Lifetime value</span>
                  <b className="text-crm-ink">
                    ${(c.lifetimeValue || 0).toLocaleString()}
                  </b>
                </div>
                {c.depositPolicy === "required" && !c.depositEstablishedAt && (
                  <p className="mt-2 text-[9px] font-bold uppercase text-crm-warning">Deposit required before first job</p>
                )}
                {(c.creditBalance || 0) > 0 && (
                  <div className="mt-2 flex justify-between text-[9px]">
                    <span className="text-crm-muted">Credit on account</span>
                    <b className="text-crm-success">${(c.creditBalance || 0).toLocaleString()}</b>
                  </div>
                )}
                <button
                  onClick={() => setInviteCustomer(c)}
                  disabled={!c.email}
                  className="mt-3 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-[9px] font-bold uppercase tracking-wide text-crm-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Invite to customer portal
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button onClick={() => void managePortal(c, "preview")} disabled={managing === `preview-${c.id}`} className="rounded border border-crm-hairline px-2 py-2 text-[8px] font-bold uppercase text-crm-body disabled:opacity-40">{managing === `preview-${c.id}` ? "Opening…" : "Admin preview"}</button>
                  <button onClick={() => void managePortal(c, "revoke")} disabled={managing === `revoke-${c.id}` || c.portalDelivery?.status !== "sent"} className="rounded border border-crm-error/30 px-2 py-2 text-[8px] font-bold uppercase text-crm-error disabled:opacity-30">{managing === `revoke-${c.id}` ? "Revoking…" : "Revoke access"}</button>
                </div>
                <div className="mt-3 flex items-center justify-between rounded bg-crm-surface-soft px-2.5 py-2">
                  <span className={`text-[8px] font-bold uppercase ${c.serviceAgreement?.status === "signed" ? "text-crm-success" : agreementBlocksRequests(c) ? "text-crm-error" : c.serviceAgreement?.status === "sent" ? "text-crm-warning" : "text-crm-muted"}`}>
                    {agreementStatusLabel(c)}
                  </span>
                  <span className="text-[8px] text-crm-muted">
                    {c.serviceAgreement?.status === "signed" && c.serviceAgreement.signedAt ? new Date(c.serviceAgreement.signedAt).toLocaleDateString() : ""}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button onClick={() => setAgreementCustomer(c)} disabled={!c.email} className="rounded border border-crm-hairline bg-crm-surface-card px-2 py-2 text-[8px] font-bold uppercase text-crm-ink disabled:cursor-not-allowed disabled:opacity-40">
                    {c.serviceAgreement?.status ? "Resend agreement" : "Send agreement"}
                  </button>
                  <button onClick={() => void viewAgreement(c)} disabled={viewingAgreement === c.id || c.serviceAgreement?.status !== "signed"} className="rounded border border-crm-hairline px-2 py-2 text-[8px] font-bold uppercase text-crm-body disabled:opacity-30">
                    {viewingAgreement === c.id ? "Opening…" : "View signed PDF"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          label="No customers yet"
          detail="Create your first customer card to begin building sites and jobs."
          onCreate={onCreate}
        />
      )}
      {editingCustomer && (
        <CustomerEditModal customer={editingCustomer} onClose={() => setEditingCustomer(null)} />
      )}
      {agreementCustomer && (
        <SendAgreementModal
          customer={agreementCustomer}
          onClose={() => setAgreementCustomer(null)}
        />
      )}
      {deleteTarget && (
        <DeleteCustomerModal
          customer={deleteTarget}
          jobCount={jobs.filter((job) => customerFor(job, records)?.id === deleteTarget.id).length}
          quoteCount={quotes.filter((quote) => customerFor(quote, records)?.id === deleteTarget.id).length}
          invoiceCount={invoices.filter((invoice) => customerFor(invoice, records)?.id === deleteTarget.id).length}
          assetCount={assets.filter((asset) => customerFor(asset, records)?.id === deleteTarget.id).length}
          onClose={() => setDeleteTarget(null)}
        />
      )}
      {inviteCustomer && (
        <PortalInviteModal
          customer={inviteCustomer}
          onClose={() => setInviteCustomer(null)}
        />
      )}
    </section>
  );
}

function SendAgreementModal({
  customer,
  onClose,
}: {
  customer: LiveCustomer;
  onClose: () => void;
}) {
  const [standardRate, setStandardRate] = useState(
    String(customer.rateAgreement?.standardRate || DEFAULT_STANDARD_RATE),
  );
  const [nightRate, setNightRate] = useState(
    String(customer.rateAgreement?.nightRate || DEFAULT_NIGHT_RATE),
  );
  const [minimumHours, setMinimumHours] = useState(
    String(customer.rateAgreement?.minimumHours || DEFAULT_MINIMUM_HOURS),
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    if (!standardRate || !nightRate) {
      setError("Enter both the standard and night hourly rates before sending.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/contact?operation=send-customer-agreement", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          customerId: customer.id,
          standardRate: Number(standardRate),
          nightRate: Number(nightRate),
          minimumHours: Number(minimumHours || 2),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The agreement could not be sent.");
      alert(`Service agreement sent to ${result.email}.`);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The agreement could not be sent.");
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/70 p-4">
      <div className="w-full max-w-lg rounded border border-crm-hairline bg-crm-canvas p-6 shadow-2xl">
        <h2 className="text-sm font-bold text-crm-ink">Send service agreement</h2>
        <p className="mt-1 text-[10px] text-crm-muted">
          Sends a secure signing link to {customer.email || "this customer's email"} for a
          general service agreement (independent contractor status, covering all TechSavvy
          field services) with the billing rates below. Standard hours are fixed company-wide
          at 7:00 AM-5:00 PM; anything outside that window bills at the night rate.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="block text-[10px] font-bold uppercase text-crm-muted">
            Standard rate ($/hr)
            <input
              type="number"
              value={standardRate}
              onChange={(event) => setStandardRate(event.target.value)}
              placeholder="e.g. 95"
              className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
            />
          </label>
          <label className="block text-[10px] font-bold uppercase text-crm-muted">
            Night rate ($/hr)
            <input
              type="number"
              value={nightRate}
              onChange={(event) => setNightRate(event.target.value)}
              placeholder="e.g. 140"
              className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
            />
          </label>
          <label className="col-span-2 block text-[10px] font-bold uppercase text-crm-muted">
            Minimum billable hours per dispatch
            <input
              type="number"
              value={minimumHours}
              onChange={(event) => setMinimumHours(event.target.value)}
              className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
            />
          </label>
        </div>
        {error && <p className="mt-3 text-[10px] font-bold text-crm-error">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={sending} className="rounded px-4 py-2 text-xs font-bold text-crm-muted hover:bg-crm-surface-soft">
            Cancel
          </button>
          <button onClick={() => void send()} disabled={sending} className="rounded bg-crm-success px-4 py-2 text-xs font-bold text-white disabled:opacity-60">
            {sending ? "Sending…" : "Send for signature"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DeleteCustomerModal({
  customer,
  jobCount,
  quoteCount,
  invoiceCount,
  assetCount,
  onClose,
}: {
  customer: LiveCustomer;
  jobCount: number;
  quoteCount: number;
  invoiceCount: number;
  assetCount: number;
  onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const blockers = [
    jobCount && `${jobCount} job${jobCount === 1 ? "" : "s"}`,
    quoteCount && `${quoteCount} quote${quoteCount === 1 ? "" : "s"}`,
    invoiceCount && `${invoiceCount} invoice${invoiceCount === 1 ? "" : "s"}`,
    assetCount && `${assetCount} asset${assetCount === 1 ? "" : "s"}`,
  ].filter(Boolean) as string[];
  const canDelete = blockers.length === 0;
  const remove = async () => {
    setDeleting(true);
    setError("");
    try {
      await deleteDoc(doc(db, "customers", customer.id));
      await recordAudit("deleted", "customer", customer.id, `Deleted customer ${customer.name}`, {});
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete this customer.");
    } finally {
      setDeleting(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/70 p-4">
      <div className="w-full max-w-md rounded border border-crm-hairline bg-crm-canvas p-6 shadow-2xl">
        <h2 className="text-sm font-bold text-crm-ink">Delete customer</h2>
        {canDelete ? (
          <p className="mt-2 text-xs text-crm-body">
            Permanently delete <strong>{customer.name}</strong>? This cannot be undone.
          </p>
        ) : (
          <p className="mt-2 text-xs text-crm-body">
            <strong>{customer.name}</strong> can't be deleted yet -- it still has{" "}
            {blockers.join(", ")} attached. Remove or reassign those first.
          </p>
        )}
        {error && <p className="mt-3 text-[10px] font-bold text-crm-error">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={deleting} className="rounded px-4 py-2 text-xs font-bold text-crm-muted hover:bg-crm-surface-soft">
            {canDelete ? "Cancel" : "Close"}
          </button>
          {canDelete && (
            <button onClick={() => void remove()} disabled={deleting} className="rounded bg-crm-error px-4 py-2 text-xs font-bold text-white disabled:opacity-60">
              {deleting ? "Deleting…" : "Delete permanently"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const PORTAL_INVITE_DEFAULT_SUBJECT = "Next steps to get started with TechSavvy";
const PORTAL_SIGNUP_LINK = "https://techsavvytechs.com/client";
const buildPortalInviteDefaultMessage = (companyName: string, contactName = "") => {
  const firstName = contactName.trim().split(/\s+/)[0];
  return `Hi ${firstName || "there"},

Welcome to TechSavvy. To get ${companyName} set up, please complete these steps:

1. Create your portal login
- Go to ${PORTAL_SIGNUP_LINK} and choose "Create account."
- Use your ${companyName} business email address and choose a password, then verify your email from the message we send.
- Enter your mobile number and verify it by text code, or choose to continue with email only.
- We'll approve your access and send you a confirmation email (and a text, if you opted in). Then sign in at the same link.

2. Submit your job requests
- In the portal, open "Book a job." Enter the full site address, your preferred date and time, the site contact, the scope of work and tasks, and the equipment (mark what is already on site). Attach any diagrams or files.
- To send several jobs at once, use "Bulk import" and its spreadsheet template.
- We review every request before confirming an appointment.

3. Review and sign the service agreement
- You will receive a separate email, "Please review & sign your TechSavvy service agreement." Open the link, initial each section, then sign and date. A signed PDF copy is emailed to you.

Questions or trouble signing in? Reply to this email or call (707) 653-6702.

Thank you,
Will Jackson
TechSavvy LLC`;
};

type DocumentEmailPreview = {
  to: string;
  cc?: string[];
  validRecipient: boolean;
  from: string;
  replyTo: string;
  subject: string;
  html: string;
  attachment: { filename: string; sizeKb: number } | null;
};

function DocumentEmailModal({
  type,
  documentId,
  label,
  onClose,
}: {
  type: "invoice" | "quote";
  documentId: string;
  label: string;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<DocumentEmailPreview | null>(null);
  const [recipient, setRecipient] = useState("");
  const [extraCc, setExtraCc] = useState("");
  const [loadError, setLoadError] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sent, setSent] = useState<{ email: string; cc: string[]; pdfAttached: boolean; quickbooksSynced: boolean } | null>(null);
  const call = async (operation: string, body: Record<string, unknown>) => {
    const token = await auth.currentUser?.getIdToken();
    const response = await fetch(`/api/contact?operation=${operation}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Request failed.");
    return result;
  };
  useEffect(() => {
    let cancelled = false;
    call("preview-customer-document", { type, documentId })
      .then((result) => {
        if (cancelled) return;
        setPreview(result);
        setRecipient(result.to || "");
      })
      .catch((reason) => {
        if (!cancelled) setLoadError(reason instanceof Error ? reason.message : "Could not load the preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [type, documentId]);
  const send = async () => {
    setSending(true);
    setSendError("");
    try {
      const result = await call("send-customer-document", { type, documentId, email: to, cc: extras });
      setSent({ email: result.email, cc: Array.isArray(result.cc) ? result.cc : [], pdfAttached: result.pdfAttached === true, quickbooksSynced: result.quickbooksSynced === true });
    } catch (reason) {
      setSendError(reason instanceof Error ? reason.message : "The email could not be sent.");
    } finally {
      setSending(false);
    }
  };
  // Several addresses typed in "Send to": the first is the recipient, the rest are copied.
  const toList = parseEmailList(recipient);
  const ccList = parseEmailList(extraCc);
  const to = toList.valid[0] || "";
  const extras = [...toList.valid.slice(1), ...ccList.valid].filter(
    (email, index, all) => email !== to && all.indexOf(email) === index,
  );
  const invalidAddresses = [...toList.invalid, ...ccList.invalid];
  const tooMany = extras.length > MAX_EXTRA_RECIPIENTS;
  const validRecipient = Boolean(to) && !invalidAddresses.length && !tooMany;
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/70 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded border border-crm-hairline bg-crm-canvas p-6 shadow-2xl">
        <h2 className="text-sm font-bold text-crm-ink">
          {sent ? "Email sent" : `Email ${type} ${label}`}
        </h2>
        {sent ? (
          <div className="mt-4 space-y-2 text-xs text-crm-body">
            <p>
              Sent to <strong>{sent.email}</strong>
              {sent.cc.length ? <>, copied to <strong>{sent.cc.join(", ")}</strong></> : null}.
            </p>
            <p className="text-crm-muted">
              {type === "invoice"
                ? sent.pdfAttached
                  ? "The invoice PDF was attached."
                  : "The PDF could not be generated this time, so the email went out without it."
                : "The customer can approve or decline from the link in the email."}
            </p>
            {sent.quickbooksSynced && (
              <p className="text-crm-muted">It was sent to QuickBooks first, so the customer can pay online from the link.</p>
            )}
          </div>
        ) : loadError ? (
          <p className="mt-4 rounded border border-crm-error/30 bg-crm-error-soft-bg p-3 text-xs text-crm-error-soft-text">{loadError}</p>
        ) : !preview ? (
          <p className="mt-4 text-xs text-crm-muted">Building the preview…</p>
        ) : (
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-[10px] text-crm-muted">
              This is exactly what the customer receives. Nothing is sent until you click Send.
            </p>
            <label className="block text-[10px] font-bold uppercase text-crm-muted">
              Send to
              <input
                type="text"
                inputMode="email"
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
                placeholder="name@company.com"
                className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
              />
            </label>
            <label className="block text-[10px] font-bold uppercase text-crm-muted">
              Also send to (Cc)
              <input
                type="text"
                inputMode="email"
                value={extraCc}
                onChange={(event) => setExtraCc(event.target.value)}
                placeholder="Optional: separate several addresses with commas"
                className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
              />
            </label>
            {invalidAddresses.length > 0 && (
              <p className="text-[11px] font-semibold text-crm-error">
                Not a valid email address: {invalidAddresses.join(", ")}
              </p>
            )}
            {tooMany && (
              <p className="text-[11px] font-semibold text-crm-error">
                Add at most {MAX_EXTRA_RECIPIENTS} extra recipients.
              </p>
            )}
            {validRecipient && extras.length > 0 && (
              <p className="text-[11px] text-crm-muted">
                Goes to <strong>{to}</strong>, copied to <strong>{extras.join(", ")}</strong>.
              </p>
            )}
            <dl className="grid grid-cols-[80px_1fr] gap-x-3 gap-y-1 text-[11px]">
              {!!preview.cc?.length && (
                <>
                  <dt className="font-bold uppercase text-crm-muted">Cc</dt>
                  <dd className="text-crm-body">{preview.cc.join(", ")}</dd>
                </>
              )}
              <dt className="font-bold uppercase text-crm-muted">From</dt>
              <dd className="text-crm-body">{preview.from}</dd>
              <dt className="font-bold uppercase text-crm-muted">Reply to</dt>
              <dd className="text-crm-body">{preview.replyTo}</dd>
              <dt className="font-bold uppercase text-crm-muted">Subject</dt>
              <dd className="font-semibold text-crm-ink">{preview.subject}</dd>
              {type === "invoice" && (
                <>
                  <dt className="font-bold uppercase text-crm-muted">Attached</dt>
                  <dd className="text-crm-body">
                    {preview.attachment
                      ? `${preview.attachment.filename} (${preview.attachment.sizeKb} KB)`
                      : "No PDF (it could not be generated)"}
                  </dd>
                </>
              )}
            </dl>
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={preview.html}
              className="h-[440px] w-full shrink-0 rounded border border-crm-hairline bg-white"
            />
            <p className="text-[10px] text-crm-muted">
              The secure link in the real email is unique to this send and expires automatically.
            </p>
          </div>
        )}
        {sendError && <p className="mt-3 text-xs font-semibold text-crm-error">{sendError}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-crm-hairline px-4 py-2 text-xs font-bold text-crm-ink"
          >
            {sent ? "Close" : "Cancel"}
          </button>
          {!sent && preview && (
            <button
              type="button"
              disabled={sending || !validRecipient}
              onClick={() => void send()}
              className="rounded bg-crm-primary px-4 py-2 text-xs font-bold text-crm-on-primary hover:bg-crm-primary-active disabled:opacity-40"
            >
              {sending ? "Sending…" : "Send email"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function PortalInviteModal({
  customer,
  onClose,
}: {
  customer: LiveCustomer;
  onClose: () => void;
}) {
  const [recipientEmail, setRecipientEmail] = useState(customer.email || "");
  const [subject, setSubject] = useState(PORTAL_INVITE_DEFAULT_SUBJECT);
  const [message, setMessage] = useState(() => buildPortalInviteDefaultMessage(customer.name, customer.contact || ""));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setSending(true);
    setError("");
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/contact?operation=send-customer-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ customerId: customer.id, recipientEmail, subject, message }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Portal invitation could not be sent.");
      const domainNote = result.approvedDomain
        ? result.alreadyApproved
          ? ` @${result.approvedDomain} was already an approved domain.`
          : ` @${result.approvedDomain} was added to ${customer.name}'s approved domains so they can self-register (you still approve each person).`
        : result.approvedDomainSkipped === "personal_email"
          ? " Note: that is a personal email address, so no domain was approved and they cannot self-register with it. Ask them to use a company email, or add their domain under Client Requests > Organizations."
          : result.approvedDomainSkipped === "other_company"
            ? " Note: that email domain already belongs to a different company, so it was not added."
            : "";
      alert(`Customer portal invite sent to ${result.email}.${domainNote}`);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Portal invitation could not be sent.");
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/70 p-4">
      <div className="w-full max-w-2xl rounded border border-crm-hairline bg-crm-canvas p-6 shadow-2xl">
        <h2 className="text-sm font-bold text-crm-ink">Invite to customer portal</h2>
        <p className="mt-1 text-[10px] text-crm-muted">
          Multiple people at {customer.name} can each get their own invite -- change the
          recipient below to send to someone other than the main contact. Review and edit the
          email before sending -- nothing goes out until you click Send.
        </p>
        <p className="mt-1 text-[10px] text-crm-muted">
          Sending also adds the recipient's email domain to {customer.name}'s approved domains so
          colleagues can self-register at /client. Every registration still needs your approval.
          Personal addresses (gmail, yahoo, etc.) are skipped.
        </p>
        <div className="mt-4 space-y-3">
          <label className="block text-[10px] font-bold uppercase text-crm-muted">
            Send to
            <input
              type="email"
              value={recipientEmail}
              onChange={(event) => setRecipientEmail(event.target.value)}
              placeholder="name@company.com"
              className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
            />
          </label>
          <label className="block text-[10px] font-bold uppercase text-crm-muted">
            Subject
            <input
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-xs font-normal normal-case text-crm-body"
            />
          </label>
          <label className="block text-[10px] font-bold uppercase text-crm-muted">
            Message
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              rows={16}
              className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 font-mono text-[11px] font-normal normal-case leading-relaxed text-crm-body"
            />
          </label>
        </div>
        {error && <p className="mt-3 text-[10px] font-bold text-crm-error">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={sending} className="rounded px-4 py-2 text-xs font-bold text-crm-muted hover:bg-crm-surface-soft">
            Cancel
          </button>
          <button onClick={() => void send()} disabled={sending} className="rounded bg-crm-success px-4 py-2 text-xs font-bold text-white disabled:opacity-60">
            {sending ? "Sending…" : "Send invite"}
          </button>
        </div>
      </div>
    </div>
  );
}

const customerPersonnelRoleLabels: Record<string, string> = {
  primary_contact: "Primary contact",
  owner: "Owner",
  requester: "Requester",
  sales: "Sales",
  project_manager: "Project manager",
  payroll: "Payroll",
  accounts_payable: "Accounts payable",
  manager: "Manager",
  other: "Other",
};

function CustomerEditModal({
  customer,
  onClose,
}: {
  customer: LiveCustomer;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    name: customer.name || "",
    contact: customer.contact || "",
    email: customer.email || "",
    phone: customer.phone || "",
    lifetimeValue: String(customer.lifetimeValue || ""),
    depositPolicy: (customer.depositPolicy || "") as "" | "required" | "waived",
    agreementPolicy: (customer.agreementPolicy || "") as "" | "required" | "waived",
    depositHours: String(customer.depositHours || ""),
    invoiceCc: (customer.invoiceCcEmails || []).join(", "),
  });
  const [personnel, setPersonnel] = useState<CustomerPersonnel[]>(
    customer.personnel?.length ? customer.personnel.map((p) => ({ ...p, active: p.active !== false })) : [],
  );
  const [saving, setSaving] = useState(false);
  const updatePerson = (index: number, field: keyof CustomerPersonnel, value: string) =>
    setPersonnel((current) => current.map((p, i) => (i === index ? { ...p, [field]: value } : p)));
  const removePerson = (index: number) => setPersonnel((current) => current.filter((_, i) => i !== index));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const cleanPersonnel = personnel
      .filter((p) => p.name.trim() || p.email.trim())
      .map((p) => ({ id: p.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: p.name.trim(), email: p.email.trim().toLowerCase(), role: p.role || "other", active: p.active !== false }));
    const invoiceCcEmails: string[] = Array.from(new Set<string>(form.invoiceCc.split(/[\s,;]+/).map((value) => value.trim().toLowerCase()).filter(Boolean)));
    const badCc = invoiceCcEmails.find((value) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
    if (badCc) { alert(`"${badCc}" is not a valid email address in the invoice copy list.`); return; }
    const incomplete = cleanPersonnel.find((p) => !p.name || !p.email);
    if (incomplete) { alert("Each person needs both a name and an email address."); return; }
    setSaving(true);
    try {
      await updateDoc(doc(db, "customers", customer.id), {
        name: form.name.trim(),
        contact: form.contact.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        lifetimeValue: Number(form.lifetimeValue || 0),
        personnel: cleanPersonnel,
        invoiceCcEmails,
        ...(form.depositPolicy ? { depositPolicy: form.depositPolicy } : {}),
        ...(form.agreementPolicy ? { agreementPolicy: form.agreementPolicy } : {}),
        depositHours: Number(form.depositHours) > 0 ? Number(form.depositHours) : null,
        updatedAt: serverTimestamp(),
      });
      await recordAudit("updated", "customer", customer.id, `Updated customer ${form.name.trim()}`, {
        ...(form.depositPolicy !== (customer.depositPolicy || "") ? { depositPolicy: form.depositPolicy } : {}),
        ...(form.agreementPolicy !== (customer.agreementPolicy || "") ? { agreementPolicy: form.agreementPolicy } : {}),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={save}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded border border-crm-hairline bg-crm-canvas p-6 text-crm-ink shadow-2xl"
      >
        <div className="flex items-start justify-between">
          <h2 className="crm-display-sm">Edit customer</h2>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3">
          <Field label="Customer name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} required />
          <Field label="Primary contact" value={form.contact} onChange={(v) => setForm({ ...form, contact: v })} />
          <Field label="Email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} type="email" />
          <Field label="Phone" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />
          <div>
            <Field label="Also copy invoices to (e.g. their AP department)" value={form.invoiceCc} onChange={(v) => setForm({ ...form, invoiceCc: v })} />
            <p className="mt-1 text-[9px] text-crm-muted">Separate several addresses with commas. They are copied (Cc) on every invoice and overdue reminder, never on quotes.</p>
          </div>
          <Field label="Lifetime value" value={form.lifetimeValue} onChange={(v) => setForm({ ...form, lifetimeValue: v })} type="number" />
        </div>
        <div className="mt-5 rounded border border-crm-hairline bg-crm-surface-soft p-3">
          <p className="text-[10px] font-bold uppercase tracking-wide text-crm-muted">First-job deposit</p>
          <p className="mb-2 mt-1 text-[9px] text-crm-muted">
            When required, technicians can't clock in on this customer's first job until its deposit invoice is paid. Defaults to the first {customer.rateAgreement?.minimumHours || 2} hours at the job's bill rate.
            {customer.depositEstablishedAt ? " Deposit already paid, so later jobs are never blocked." : ""}
            {customer.creditBalance ? ` Credit on account: ${customer.creditBalance.toLocaleString(undefined, { style: "currency", currency: "USD" })}.` : ""}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[9px] font-bold uppercase text-crm-muted">
              Deposit policy
              <select value={form.depositPolicy} onChange={(e) => setForm({ ...form, depositPolicy: e.target.value as "" | "required" | "waived" })} className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-canvas px-2 py-2.5 text-xs normal-case text-crm-ink">
                <option value="">Not set (no deposit)</option>
                <option value="required">Deposit required</option>
                <option value="waived">Waived</option>
              </select>
            </label>
            <Field label="Deposit hours (optional)" value={form.depositHours} onChange={(v) => setForm({ ...form, depositHours: v })} type="number" />
          </div>
        </div>
        <div className="mt-5 rounded border border-crm-hairline bg-crm-surface-soft p-3">
          <p className="text-[10px] font-bold uppercase tracking-wide text-crm-muted">Service agreement</p>
          <p className="mb-2 mt-1 text-[9px] text-crm-muted">
            When required, this customer can't submit new requests in the client portal (or by bulk import or their portal link) until they've signed the service agreement. Waived never blocks.
            {customer.serviceAgreement?.status === "signed" ? " Already signed, so nothing is blocked." : ""}
          </p>
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Agreement before requests
            <select value={form.agreementPolicy} onChange={(e) => setForm({ ...form, agreementPolicy: e.target.value as "" | "required" | "waived" })} className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-canvas px-2 py-2.5 text-xs normal-case text-crm-ink">
              <option value="">Not set (not required)</option>
              <option value="required">Required</option>
              <option value="waived">Waived</option>
            </select>
          </label>
        </div>
        <div className="mt-5 rounded border border-crm-hairline bg-crm-surface-soft p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[10px] font-bold uppercase tracking-wide text-crm-muted">People at this company</p>
            <button type="button" onClick={() => setPersonnel((current) => [...current, { name: "", email: "", role: "other", active: true }])} className="rounded border border-crm-hairline px-2 py-1 text-[9px] font-bold text-crm-ink">+ Add person</button>
          </div>
          <p className="mb-2 text-[9px] text-crm-muted">The company stays on file even if the people here change — reassign roles instead of recreating the customer.</p>
          <div className="space-y-2">
            {personnel.map((person, index) => (
              <div key={person.id || index} className="grid gap-2 rounded border border-crm-hairline bg-crm-canvas p-2 md:grid-cols-[1fr_1.3fr_1fr_auto]">
                <input value={person.name} onChange={(e) => updatePerson(index, "name", e.target.value)} placeholder="Name" className="rounded border border-crm-hairline px-2 py-1.5 text-xs" />
                <input type="email" value={person.email} onChange={(e) => updatePerson(index, "email", e.target.value)} placeholder="Email" className="rounded border border-crm-hairline px-2 py-1.5 text-xs" />
                <select value={person.role} onChange={(e) => updatePerson(index, "role", e.target.value)} className="rounded border border-crm-hairline px-2 py-1.5 text-xs">
                  {Object.entries(customerPersonnelRoleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button type="button" onClick={() => removePerson(index)} className="rounded border border-crm-error/30 px-2 py-1.5 text-[9px] font-bold text-crm-error">Remove</button>
              </div>
            ))}
            {!personnel.length && <p className="py-2 text-center text-[10px] text-crm-muted">No one added yet.</p>}
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-xs">
            Cancel
          </button>
          <button disabled={saving} className="rounded bg-crm-primary hover:bg-crm-primary-active px-5 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40">
            {saving ? "Saving…" : "Save customer"}
          </button>
        </div>
      </form>
    </div>
  );
}

function RemindersView({ customers, jobs, quotes, invoices, assets, deliveries, onOpenJob }: { customers: LiveCustomer[]; jobs: LiveJob[]; quotes: LiveQuote[]; invoices: LiveInvoice[]; assets: CustomerAsset[]; deliveries: ReminderDelivery[]; onOpenJob: (job: LiveJob) => void }) {
  const [sending, setSending] = useState("");
  const closeoutAlerts = jobsNeedingCloseout(jobs);
  const invoiceAlerts = jobsNeedingInvoice(jobs, invoices);
  const [preferenceCustomer, setPreferenceCustomer] = useState("");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86400000).toISOString().slice(0, 10);
  const maintenanceLimit = new Date(today.getTime() + 14 * 86400000).toISOString().slice(0, 10);
  const items = [
    ...jobs.filter((job) => (job.schedule?.date || job.targetCompletion) === tomorrow).map((job) => ({ type: "appointment", id: job.id, title: job.workOrderNumber || job.id, detail: `${job.vendorName || "Customer"} · ${job.schedule?.date || job.targetCompletion}` })),
    ...quotes.filter((quote) => ["Pending", "Sent", "Draft"].includes(quote.status)).map((quote) => ({ type: "quote", id: quote.id, title: quote.quoteNumber || quote.id, detail: `${quote.customer} · ${quote.total.toLocaleString(undefined, { style: "currency", currency: "USD" })}` })),
    ...invoices.filter((invoice) => invoice.balance > 0 && invoice.dueDate && new Date(`${invoice.dueDate}T00:00:00`) < today).map((invoice) => {
      const daysOverdue = Math.max(0, Math.floor((today.getTime() - new Date(`${invoice.dueDate}T00:00:00`).getTime()) / 86400000));
      const stage = daysOverdue >= 30 ? "urgent" : daysOverdue >= 14 ? "firm" : "gentle";
      return { type: "invoice", id: invoice.id, title: invoice.invoiceNumber || invoice.id, detail: `${invoice.customer} · ${invoice.balance.toLocaleString(undefined, { style: "currency", currency: "USD" })} overdue · ${daysOverdue}d overdue · ${stage}`, stage };
    }),
    ...assets.filter((asset) => asset.status === "Active" && asset.maintenance?.enabled && asset.maintenance.nextServiceDate >= today.toISOString().slice(0, 10) && asset.maintenance.nextServiceDate <= maintenanceLimit).map((asset) => ({ type: "maintenance", id: asset.id, title: asset.name, detail: `${asset.customerName} · due ${asset.maintenance?.nextServiceDate}` })),
  ];
  const send = async (item: { type: string; id: string }) => {
    setSending(`${item.type}-${item.id}`);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/contact?operation=send-reminder", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ type: item.type, entityId: item.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Reminder could not be sent.");
      alert(`Reminder sent to ${result.email}.`);
    } catch (error) { alert(error instanceof Error ? error.message : "Reminder could not be sent."); }
    finally { setSending(""); }
  };
  const selected = customers.find((customer) => customer.id === preferenceCustomer);
  const togglePreference = async (key: "enabled" | "appointment" | "quote" | "invoice" | "maintenance") => {
    if (!selected) return;
    const current = selected.reminderPreferences || {};
    const next = { ...current, [key]: current[key] === false };
    await updateDoc(doc(db, "customers", selected.id), { reminderPreferences: next, updatedAt: serverTimestamp() });
    await recordAudit("reminder-preferences-updated", "customer", selected.id, `Updated reminder preferences for ${selected.name}`, { preference: key, enabled: next[key] });
  };
  const recent = [...deliveries].sort((a, b) => String(b.sentAt || b.createdAt || "").localeCompare(String(a.sentAt || a.createdAt || ""))).slice(0, 12);
  return <div className="space-y-5">
    <section className="rounded border border-crm-hairline bg-crm-canvas p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded bg-crm-warning-soft-bg text-crm-warning-soft-text"><AlertTriangle className="h-5 w-5" /></span>
        <div>
          <h2 className="text-sm font-bold">Job alerts (internal)</h2>
          <p className="mt-1 text-[10px] text-crm-muted">Daily at 8:00 AM Pacific, bundled with the reminder run above · goes to the office, not the customer</p>
        </div>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-wider text-crm-muted">Needs closeout — past scheduled date ({closeoutAlerts.length})</p>
          {closeoutAlerts.length ? (
            <div className="mt-2 max-h-72 divide-y divide-crm-hairline-soft overflow-y-auto rounded border border-crm-hairline">
              {closeoutAlerts.map(({ job, daysOverdue }) => (
                <button key={job.id} type="button" onClick={() => onOpenJob(job)} className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-crm-surface-soft">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-bold text-crm-ink">{job.workOrderNumber || job.name || job.id}</p>
                    <p className="truncate text-[9px] text-crm-muted">{job.vendorName || "Customer pending"}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-crm-error-soft-bg px-2 py-1 text-[9px] font-bold text-crm-error-soft-text">{daysOverdue}d overdue</span>
                </button>
              ))}
            </div>
          ) : <p className="mt-2 text-[10px] text-crm-muted">Nothing overdue to close out.</p>}
        </div>
        <div>
          <p className="text-[9px] font-bold uppercase tracking-wider text-crm-muted">Needs invoicing — closed out, not yet billed ({invoiceAlerts.length})</p>
          {invoiceAlerts.length ? (
            <div className="mt-2 max-h-72 divide-y divide-crm-hairline-soft overflow-y-auto rounded border border-crm-hairline">
              {invoiceAlerts.map(({ job, daysWaiting }) => (
                <button key={job.id} type="button" onClick={() => onOpenJob(job)} className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-crm-surface-soft">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-bold text-crm-ink">{job.workOrderNumber || job.name || job.id}</p>
                    <p className="truncate text-[9px] text-crm-muted">{job.vendorName || "Customer pending"}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-crm-warning-soft-bg px-2 py-1 text-[9px] font-bold text-crm-warning-soft-text">{daysWaiting}d waiting</span>
                </button>
              ))}
            </div>
          ) : <p className="mt-2 text-[10px] text-crm-muted">Nothing closed out is waiting on an invoice.</p>}
        </div>
      </div>
    </section>
    <section className="rounded border border-crm-hairline bg-crm-canvas p-5 shadow-sm"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded bg-crm-surface-card text-crm-ink"><Clock3 className="h-5 w-5"/></span><div><h2 className="text-sm font-bold">Automated customer reminders</h2><p className="mt-1 text-[10px] text-crm-muted">Daily at 8:00 AM Pacific · appointments, quotes, overdue invoices and recurring maintenance</p><p className="mt-1 text-[10px] text-crm-muted">Overdue invoices escalate: weekly &amp; friendly for the first 2 weeks, weekly &amp; firmer through day 29, then every 3 days &amp; urgent (office CC'd) from day 30 on.</p></div></div><div className="mt-4 grid gap-3 sm:grid-cols-4">{["appointment", "quote", "invoice", "maintenance"].map((type) => <div key={type} className="rounded bg-crm-surface-soft p-3"><p className="text-[8px] font-bold uppercase text-crm-muted">{type}</p><p className="mt-1 crm-display-sm">{items.filter((item) => item.type === type).length}</p><p className="text-[8px] text-crm-muted">currently actionable</p></div>)}</div></section>
    <div className="grid gap-5 xl:grid-cols-2"><section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm"><header className="border-b border-crm-hairline-soft p-4"><h3 className="text-sm font-bold">Send reminder now</h3><p className="mt-1 text-[9px] text-crm-muted">Manual sends are separately recorded and do not disable scheduled duplicate protection.</p></header>{items.length ? <div className="max-h-[520px] divide-y divide-crm-hairline-soft overflow-y-auto">{items.map((item) => <div key={`${item.type}-${item.id}`} className="flex items-center justify-between gap-3 p-4"><div><span className="rounded bg-crm-surface-card px-2 py-1 text-[8px] font-bold uppercase text-crm-muted">{item.type}</span><p className="mt-2 text-[11px] font-bold">{item.title}</p><p className="mt-1 text-[9px] text-crm-muted">{item.detail}</p></div><button onClick={() => void send(item)} disabled={sending === `${item.type}-${item.id}`} className="whitespace-nowrap rounded bg-crm-primary hover:bg-crm-primary-active px-3 py-2 text-[9px] font-bold text-crm-on-primary disabled:opacity-40">{sending === `${item.type}-${item.id}` ? "Sending…" : "Send now"}</button></div>)}</div> : <ReportEmpty text="No reminders currently require action."/>}</section>
    <section className="rounded border border-crm-hairline bg-crm-canvas p-5 shadow-sm"><h3 className="text-sm font-bold">Customer preferences</h3><p className="mt-1 text-[9px] text-crm-muted">All reminder types are enabled unless explicitly turned off.</p><select value={preferenceCustomer} onChange={(event) => setPreferenceCustomer(event.target.value)} className="mt-4 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"><option value="">Select customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select>{selected && <div className="mt-4 divide-y divide-crm-hairline-soft">{(["enabled", "appointment", "quote", "invoice", "maintenance"] as const).map((key) => { const enabled = selected.reminderPreferences?.[key] !== false; return <button key={key} onClick={() => void togglePreference(key)} className="flex w-full items-center justify-between py-3 text-left"><span className="text-[10px] font-semibold capitalize">{key === "enabled" ? "All reminders" : `${key} reminders`}</span><span className={`rounded-full px-2.5 py-1 text-[8px] font-bold uppercase ${enabled ? "bg-crm-success-soft-bg text-crm-success-soft-text" : "bg-crm-surface-card text-crm-muted"}`}>{enabled ? "Enabled" : "Off"}</span></button>; })}</div>}</section></div>
    <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm"><header className="border-b border-crm-hairline-soft p-4"><h3 className="text-sm font-bold">Recent reminder delivery</h3></header>{recent.length ? <div className="divide-y divide-crm-hairline-soft">{recent.map((delivery) => <div key={delivery.id} className="grid gap-2 p-4 sm:grid-cols-[120px_1fr_120px] sm:items-center"><span className="text-[8px] font-bold uppercase text-crm-muted">{delivery.type}{delivery.manual ? " · manual" : ""}{delivery.escalation ? ` · ${delivery.escalation}` : ""}</span><div><p className="text-[10px] font-semibold">{delivery.email}</p>{delivery.error && <p className="mt-1 text-[8px] text-crm-error">{delivery.error}</p>}</div><span className={`text-[9px] font-bold uppercase sm:text-right ${delivery.status === "sent" ? "text-crm-success" : delivery.status === "failed" ? "text-crm-error" : "text-crm-warning"}`}>{delivery.status}</span></div>)}</div> : <ReportEmpty text="No reminders have been delivered yet."/>}</section>
  </div>;
}

function AuditTrailView({ logs }: { logs: AuditLog[] }) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const timestamp = (value: unknown) => {
    if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate: () => Date }).toDate === "function") return (value as { toDate: () => Date }).toDate();
    const date = new Date(typeof value === "string" ? value : 0);
    return Number.isNaN(date.getTime()) ? new Date(0) : date;
  };
  const visible = logs
    .filter((log) => filter === "all" || log.entityType === filter)
    .filter((log) => `${log.summary} ${log.actorEmail} ${log.action} ${log.entityType}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => timestamp(b.createdAt).getTime() - timestamp(a.createdAt).getTime());
  const categories = Array.from(new Set(logs.map((log) => log.entityType).filter(Boolean))).sort();
  return (
    <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <header className="flex flex-col justify-between gap-4 border-b border-crm-hairline-soft p-5 lg:flex-row lg:items-center">
        <div>
          <div className="flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.18em] text-crm-ink"><ShieldCheck className="h-3.5 w-3.5" /> Immutable history</div>
          <h2 className="mt-2 text-base font-bold">Administrator audit trail</h2>
          <p className="mt-1 text-[10px] text-crm-muted">Creation, changes, approvals, scheduling, billing, customer delivery and QuickBooks activity.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search activity…" className="rounded border border-crm-hairline px-3 py-2 text-xs outline-none focus:border-crm-ink" />
          <select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded border border-crm-hairline px-3 py-2 text-xs"><option value="all">All records</option>{categories.map((category) => <option key={category} value={category}>{category.replace(/-/g, " ")}</option>)}</select>
        </div>
      </header>
      {visible.length ? <div className="divide-y divide-crm-hairline-soft">{visible.slice(0, 250).map((log) => {
        const date = timestamp(log.createdAt);
        return <article key={log.id} className="grid gap-3 p-4 sm:grid-cols-[150px_1fr_180px] sm:items-center">
          <div><p className="text-[10px] font-semibold text-crm-body">{date.getTime() ? date.toLocaleDateString() : "Pending"}</p><p className="text-[9px] text-crm-muted">{date.getTime() ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Saving…"}</p></div>
          <div><div className="flex flex-wrap items-center gap-2"><span className="rounded bg-crm-surface-card px-2 py-1 text-[8px] font-bold uppercase text-crm-ink">{log.entityType}</span><span className="text-[9px] font-semibold uppercase text-crm-muted">{log.action.replace(/-/g, " ")}</span></div><p className="mt-2 text-[11px] font-semibold">{log.summary}</p>{log.entityId && <p className="mt-1 font-mono text-[8px] text-crm-muted">{log.entityId}</p>}</div>
          <div className="sm:text-right"><p className="truncate text-[10px] font-semibold">{log.actorLabel || log.actorEmail || "System"}</p><p className="mt-1 text-[8px] uppercase text-crm-muted">{log.source || "CRM"}</p></div>
        </article>;
      })}</div> : <div className="grid min-h-56 place-items-center p-6 text-center"><div><ClipboardCheck className="mx-auto h-8 w-8 text-crm-muted-soft"/><p className="mt-3 text-xs font-semibold">No matching audit activity</p><p className="mt-1 text-[10px] text-crm-muted">New administrator actions will appear here automatically.</p></div></div>}
    </section>
  );
}

export function ReportsView({
  jobs,
  quotes,
  invoices,
  assets,
  technicians,
  timeEntries,
}: {
  jobs: LiveJob[];
  quotes: LiveQuote[];
  invoices: LiveInvoice[];
  assets: CustomerAsset[];
  technicians: Technician[];
  timeEntries: BillingTimeEntry[];
}) {
  const demo = useContext(DispatchDemoContext);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [plPreset, setPlPreset] = useState<"month" | "lastMonth" | "quarter" | "ytd" | "custom">("month");
  const [plCustomStart, setPlCustomStart] = useState(() => localDate());
  const [plCustomEnd, setPlCustomEnd] = useState(() => localDate());
  const [plSortBy, setPlSortBy] = useState<"profit" | "revenue">("profit");
  const money = (value = 0) =>
    value.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const accepted = quotes.filter((quote) => ['Accepted', 'Converted'].includes(quote.status));
  const decidedQuotes = quotes.filter((quote) => ["Accepted", "Converted", "Rejected"].includes(quote.status));
  const quoteConversion = decidedQuotes.length ? (accepted.length / decidedQuotes.length) * 100 : 0;
  const receivables = invoices.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.balance || 0)), 0);
  const overdueInvoices = invoices.filter((invoice) => invoice.balance > 0 && invoice.dueDate && new Date(`${invoice.dueDate}T00:00:00`) < today);
  const overdueBalance = overdueInvoices.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0);
  const billed = invoices.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
  const collected = invoices.reduce((sum, invoice) => sum + Number(invoice.amountPaid || 0), 0);
  const activeJobs = jobs.filter((job) => !isClosedJob(job));
  const completedJobs = jobs.filter((job) => isClosedJob(job) && !['Cancelled', 'voided'].includes(job.status || ''));
  // Live per-job margin (invoiced revenue vs. technician cost), never the
  // figure saved on the job document, which goes stale after the last Save.
  const marginJobs = jobs
    .filter((job) => !['voided', 'cancelled'].includes((job.status || '').toLowerCase()))
    .map((job) => jobMargin(job, invoices, timeEntries))
    .filter((m) => m.marginPct !== null);
  const averageMargin = marginJobs.length ? marginJobs.reduce((sum, m) => sum + (m.marginPct as number), 0) / marginJobs.length : 0;
  const unassigned = activeJobs.filter(needsDispatch).length;
  const maintenanceAssets = assets.filter((asset) => asset.maintenance?.enabled);
  const dueMaintenance = maintenanceAssets.filter((asset) => asset.maintenance?.nextServiceDate && new Date(`${asset.maintenance.nextServiceDate}T00:00:00`) <= new Date(today.getTime() + 30 * 86400000));

  const stages = ["New", "Scheduled", "In Progress", "Complete"].map((label) => ({
    label,
    value: jobs.filter((job) => {
      const status = (job.status || "New").toLowerCase();
      if (label === "In Progress") return status.includes("progress") || status.includes("onsite") || status.includes("on site");
      if (label === "Complete") return ['complete', 'completed', 'closed', 'field complete', 'ready to invoice', 'invoiced', 'paid', 'partially paid'].includes(status);
      return status === label.toLowerCase();
    }).length,
  }));
  const maxStage = Math.max(1, ...stages.map((stage) => stage.value));
  const workloads = technicians.map((technician) => {
    const name = technician.name || technician.companyName || "Technician";
    const assigned = activeJobs.filter((job) => job.assignedTechIds?.includes(technician.id) || job.assignedTechId === technician.id || job.assignedTechName === name);
    const scheduledHours = assigned.reduce((sum, job) => sum + Number(job.estimatedHours || 0), 0);
    return { id: technician.id, name, jobs: assigned.length, hours: scheduledHours };
  }).sort((a, b) => b.jobs - a.jobs);
  const aging = [
    { label: "Current", min: -Infinity, max: 0 },
    { label: "1–30 days", min: 1, max: 30 },
    { label: "31–60 days", min: 31, max: 60 },
    { label: "61+ days", min: 61, max: Infinity },
  ].map((bucket) => ({
    label: bucket.label,
    value: invoices.reduce((sum, invoice) => {
      if (!invoice.balance) return sum;
      const due = invoice.dueDate ? new Date(`${invoice.dueDate}T00:00:00`) : today;
      const days = Math.floor((today.getTime() - due.getTime()) / 86400000);
      return days >= bucket.min && days <= bucket.max ? sum + Number(invoice.balance) : sum;
    }, 0),
  }));
  const maxAging = Math.max(1, ...aging.map((bucket) => bucket.value));

  // Job Profitability -- revenue vs. direct technician labor/materials cost.
  // Not a true P&L: this app has no visibility into overhead (rent,
  // insurance, software, fuel, etc.), which lives only in the real books.
  const plToday = localDate();
  const plRange = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const pad = (n: number) => String(n).padStart(2, "0");
    const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (plPreset === "lastMonth") return { start: fmt(new Date(y, m - 1, 1)), end: fmt(new Date(y, m, 0)) };
    if (plPreset === "quarter") return { start: fmt(new Date(y, Math.floor(m / 3) * 3, 1)), end: plToday };
    if (plPreset === "ytd") return { start: `${y}-01-01`, end: plToday };
    if (plPreset === "custom") return { start: plCustomStart, end: plCustomEnd };
    return { start: fmt(new Date(y, m, 1)), end: plToday };
  })();
  const plInvoices = invoices.filter((invoice) => invoice.issueDate && invoice.issueDate >= plRange.start && invoice.issueDate <= plRange.end);
  const plEntries = timeEntries.filter((entry) => entry.status !== "voided" && entry.date && entry.date >= plRange.start && entry.date <= plRange.end);
  const plRevenue = plInvoices.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
  const plCost = plEntries.reduce((sum, entry) => sum + getEntryTotals(entry).totalGross, 0);
  const plProfit = plRevenue - plCost;
  const plMargin = plRevenue ? (plProfit / plRevenue) * 100 : 0;
  const plByJob = (() => {
    const byJob = new Map<string, { jobId: string; name: string; revenue: number; cost: number }>();
    const ensure = (jobId: string, fallbackName: string) => {
      const key = jobId || `unlinked:${fallbackName}`;
      const existing = byJob.get(key) || { jobId: key, name: jobs.find((j) => j.id === jobId)?.name || fallbackName || "Unlinked work", revenue: 0, cost: 0 };
      byJob.set(key, existing);
      return existing;
    };
    plInvoices.forEach((invoice) => { ensure(invoice.jobId || "", invoice.workOrderNumber || invoice.customer || "Unlinked invoice").revenue += Number(invoice.total || 0); });
    plEntries.forEach((entry) => { ensure(entry.jobId || "", entry.jobSite || "Unlinked time entry").cost += getEntryTotals(entry).totalGross; });
    return Array.from(byJob.values())
      .map((row) => ({ ...row, profit: row.revenue - row.cost }))
      .sort((a, b) => (plSortBy === "revenue" ? b.revenue - a.revenue : a.profit - b.profit));
  })();

  const exportCsv = () => {
    const rows = [
      ["TechSavvy live operations report", new Date().toISOString()],
      ["Active jobs", activeJobs.length],
      ["Completed jobs", completedJobs.length],
      ["Unassigned jobs", unassigned],
      ["Average job margin", `${averageMargin.toFixed(1)}%`],
      ["Quote conversion", `${quoteConversion.toFixed(1)}%`],
      ["Total billed", billed],
      ["Collected", collected],
      ["Receivables", receivables],
      ["Overdue receivables", overdueBalance],
      ["Maintenance due within 30 days", dueMaintenance.length],
      ["Approved labor hours", laborSummary(timeEntries).approved],
      ["Pending labor hours", laborSummary(timeEntries).pending],
    ];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = `techsavvy-operations-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="space-y-5">
      <section className="flex flex-col justify-between gap-3 rounded border border-crm-hairline bg-crm-canvas p-5 shadow-sm sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.18em] text-crm-ink"><Activity className="h-3.5 w-3.5" /> {demo ? "Sample data" : "Live Firestore data"}</div>
          <h2 className="mt-2 text-base font-bold">Operational performance</h2>
          <p className="mt-1 text-[10px] text-crm-muted">{demo ? "Built from the demo's sample jobs, quotes, invoices, timecards and assets. Change anything on the other tabs and these numbers follow." : "Updated automatically from CRM jobs, quotes, invoices, technicians and assets. Includes test records; margins use saved job costing."}</p>
        </div>
        <button onClick={exportCsv} className="flex items-center justify-center gap-2 rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2.5 text-[10px] font-bold uppercase tracking-wide text-crm-on-primary"><Archive className="h-3.5 w-3.5" /> Download snapshot</button>
      </section>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <ReportKpi label="Active jobs" value={String(activeJobs.length)} detail={`${unassigned} unassigned`} tone={unassigned ? "orange" : "green"} />
        <ReportKpi label="Average margin" value={`${averageMargin.toFixed(1)}%`} detail={`${marginJobs.length} costed jobs`} tone={averageMargin >= 30 ? "green" : "orange"} />
        <ReportKpi label="Quote conversion" value={`${quoteConversion.toFixed(1)}%`} detail={`${accepted.length} accepted of ${decidedQuotes.length} decided`} tone="sky" />
        <ReportKpi label="Receivables" value={money(receivables)} detail={`${money(overdueBalance)} overdue`} tone={overdueBalance ? "red" : "green"} />
        <ReportKpi label="Maintenance due" value={String(dueMaintenance.length)} detail={`Next 30 days · ${maintenanceAssets.length} plans`} tone={dueMaintenance.length ? "violet" : "green"} />
      </section>
      <section className="rounded border border-crm-hairline bg-crm-canvas p-5 shadow-sm">
        <header className="flex flex-col justify-between gap-3 border-b border-crm-hairline-soft pb-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="text-sm font-bold">Job profitability</h3>
            <p className="mt-1 text-[9px] text-crm-muted">Revenue vs. direct technician labor &amp; materials cost only — excludes overhead (rent, insurance, software, fuel). Not a substitute for the real books.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(["month", "lastMonth", "quarter", "ytd", "custom"] as const).map((preset) => (
              <button key={preset} onClick={() => setPlPreset(preset)} className={`rounded px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-wide ${plPreset === preset ? "bg-crm-primary text-crm-on-primary" : "border border-crm-hairline text-crm-muted"}`}>
                {preset === "month" ? "This month" : preset === "lastMonth" ? "Last month" : preset === "quarter" ? "This quarter" : preset === "ytd" ? "YTD" : "Custom"}
              </button>
            ))}
            {plPreset === "custom" && (
              <>
                <input type="date" value={plCustomStart} onChange={(e) => setPlCustomStart(e.target.value)} className="rounded border border-crm-hairline px-2 py-1.5 text-[10px]" />
                <input type="date" value={plCustomEnd} onChange={(e) => setPlCustomEnd(e.target.value)} className="rounded border border-crm-hairline px-2 py-1.5 text-[10px]" />
              </>
            )}
          </div>
        </header>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <ReportKpi label="Revenue" value={money(plRevenue)} detail={`${plInvoices.length} invoice${plInvoices.length === 1 ? "" : "s"}`} tone="sky" />
          <ReportKpi label="Direct cost" value={money(plCost)} detail={`${plEntries.length} timecard${plEntries.length === 1 ? "" : "s"}`} tone="orange" />
          <ReportKpi label="Gross profit" value={money(plProfit)} detail={`${plRange.start} – ${plRange.end}`} tone={plProfit >= 0 ? "green" : "red"} />
          <ReportKpi label="Gross margin" value={`${plMargin.toFixed(1)}%`} detail="Profit ÷ revenue" tone={plMargin >= 30 ? "green" : plMargin >= 0 ? "orange" : "red"} />
        </div>
        <div className="mt-5 flex items-center justify-between">
          <p className="text-[10px] font-bold uppercase tracking-wide text-crm-muted">By job</p>
          <div className="flex gap-2">
            <button onClick={() => setPlSortBy("profit")} className={`rounded px-2 py-1 text-[9px] font-bold uppercase ${plSortBy === "profit" ? "bg-crm-primary text-crm-on-primary" : "border border-crm-hairline text-crm-muted"}`}>Lowest profit first</button>
            <button onClick={() => setPlSortBy("revenue")} className={`rounded px-2 py-1 text-[9px] font-bold uppercase ${plSortBy === "revenue" ? "bg-crm-primary text-crm-on-primary" : "border border-crm-hairline text-crm-muted"}`}>Highest revenue first</button>
          </div>
        </div>
        {plByJob.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left">
              <thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
                <tr><th className="px-3 py-2">Job</th><th className="px-3 py-2 text-right">Revenue</th><th className="px-3 py-2 text-right">Cost</th><th className="px-3 py-2 text-right">Profit</th></tr>
              </thead>
              <tbody className="divide-y divide-crm-hairline-soft">
                {plByJob.map((row) => (
                  <tr key={row.jobId}>
                    <td className="px-3 py-3 text-[10px] font-bold">{row.name}</td>
                    <td className="px-3 py-3 text-right text-[10px]">{money(row.revenue)}</td>
                    <td className="px-3 py-3 text-right text-[10px]">{money(row.cost)}</td>
                    <td className={`px-3 py-3 text-right text-[10px] font-bold ${row.profit < 0 ? "text-crm-error" : "text-crm-success"}`}>{money(row.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ReportEmpty text="No invoiced revenue or logged hours in this date range." />
        )}
      </section>
      <div className="grid gap-5 xl:grid-cols-2">
        <ReportPanel title="Job pipeline" subtitle={`${jobs.length} total work orders`}>
          <div className="space-y-4">{stages.map((stage) => <ReportBar key={stage.label} label={stage.label} value={stage.value} width={(stage.value / maxStage) * 100} display={String(stage.value)} />)}</div>
        </ReportPanel>
        <ReportPanel title="Accounts receivable aging" subtitle={`${money(collected)} collected of ${money(billed)} billed`}>
          <div className="space-y-4">{aging.map((bucket) => <ReportBar key={bucket.label} label={bucket.label} value={bucket.value} width={(bucket.value / maxAging) * 100} display={money(bucket.value)} danger={bucket.label === "61+ days" && bucket.value > 0} />)}</div>
        </ReportPanel>
        <ReportPanel title="Recorded labor by job" subtitle="Approved and pending submitted hours; voided, rejected and running entries excluded">
          {jobs.map((job) => { const summary = laborSummary(timeEntries.filter((entry) => entry.jobId === job.id)); return <div key={job.id} className="border-b border-crm-hairline-soft py-3 text-xs"><strong>{job.name || job.id}</strong><p>{summary.approved.toFixed(2)} approved hours · {summary.pending.toFixed(2)} pending hours</p></div>; })}
        </ReportPanel>
        <ReportPanel title="Technician workload" subtitle="Active assigned work and estimated hours">
          {workloads.length ? <div className="divide-y divide-crm-hairline-soft">{workloads.slice(0, 8).map((tech) => <div key={tech.id} className="flex items-center justify-between py-3"><div><p className="text-[11px] font-bold">{tech.name}</p><p className="text-[9px] text-crm-muted">{tech.hours ? `${tech.hours.toFixed(1)} estimated hours` : "Hours not estimated"}</p></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${tech.jobs >= 5 ? "bg-crm-error-soft-bg text-crm-error-soft-text" : tech.jobs ? "bg-crm-success-soft-bg text-crm-success-soft-text" : "bg-crm-surface-card text-crm-muted"}`}>{tech.jobs} jobs</span></div>)}</div> : <ReportEmpty text="No technician records are available." />}
        </ReportPanel>
        <ReportPanel title="Maintenance forecast" subtitle="Recurring customer service due within 30 days">
          {dueMaintenance.length ? <div className="divide-y divide-crm-hairline-soft">{dueMaintenance.slice(0, 8).map((asset) => <div key={asset.id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-[11px] font-bold">{asset.name}</p><p className="text-[9px] text-crm-muted">{asset.customerName} · {asset.site}</p></div><span className="whitespace-nowrap text-[9px] font-bold text-crm-ink">{asset.maintenance?.nextServiceDate}</span></div>)}</div> : <ReportEmpty text="No recurring maintenance is due in the next 30 days." />}
        </ReportPanel>
      </div>
      {overdueInvoices.length > 0 && <ReportPanel title="Receivables requiring attention" subtitle={`${overdueInvoices.length} overdue invoice${overdueInvoices.length === 1 ? "" : "s"}`}><div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left"><thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted"><tr><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Due</th><th className="px-3 py-2 text-right">Balance</th></tr></thead><tbody className="divide-y divide-crm-hairline-soft">{overdueInvoices.map((invoice) => <tr key={invoice.id}><td className="px-3 py-3 text-[10px] font-bold">{invoice.invoiceNumber || invoice.id}</td><td className="px-3 py-3 text-[10px]">{invoice.customer}</td><td className="px-3 py-3 text-[10px] text-crm-error">{invoice.dueDate}</td><td className="px-3 py-3 text-right text-[10px] font-bold">{money(invoice.balance)}</td></tr>)}</tbody></table></div></ReportPanel>}
    </div>
  );
}

function ReportKpi({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: keyof typeof tones }) {
  return <section className="rounded border border-crm-hairline bg-crm-canvas p-4 shadow-sm"><div className="flex items-center justify-between"><p className="text-[9px] font-bold uppercase tracking-wide text-crm-muted">{label}</p><span className={`h-2 w-2 rounded-full border ${tones[tone]}`} /></div><p className="mt-3 crm-display-sm">{value}</p><p className="mt-1 text-[9px] text-crm-muted">{detail}</p></section>;
}
function ReportPanel({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <section className="rounded border border-crm-hairline bg-crm-canvas p-5 shadow-sm"><header className="mb-5 border-b border-crm-hairline-soft pb-4"><h3 className="text-sm font-bold">{title}</h3><p className="mt-1 text-[9px] text-crm-muted">{subtitle}</p></header>{children}</section>;
}
function ReportBar({ label, width, display, danger = false }: { key?: string; label: string; value: number; width: number; display: string; danger?: boolean }) {
  return <div><div className="mb-1.5 flex justify-between text-[10px]"><span className="font-semibold text-crm-body">{label}</span><b>{display}</b></div><div className="h-2 overflow-hidden rounded-full bg-crm-surface-card"><div className={`h-full rounded-full ${danger ? "bg-crm-error" : "bg-crm-primary"}`} style={{ width: `${Math.max(width, width > 0 ? 3 : 0)}%` }} /></div></div>;
}
function ReportEmpty({ text }: { text: string }) { return <div className="grid min-h-36 place-items-center rounded border border-dashed border-crm-hairline bg-crm-surface-soft p-5 text-center text-[10px] text-crm-muted">{text}</div>; }

function CatalogView({
  items,
  jobs,
  onOpenJob,
}: {
  items: CatalogItem[];
  jobs: LiveJob[];
  onOpenJob: (job: LiveJob) => void;
}) {
  const [search, setSearch] = useState("");
  const [editingItem, setEditingItem] = useState<CatalogItem | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const money = (value = 0) => value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  const visible = items.filter((item) =>
    [item.name, item.sku, item.category].filter(Boolean).join(" ").toLowerCase().includes(search.toLowerCase()),
  );
  const lowStock = items.filter((item) => (item.quantityOnHand ?? 0) <= (item.reorderThreshold ?? 5));
  const stockValue = items.reduce((sum, item) => sum + (item.unitPrice || 0) * (item.quantityOnHand || 0), 0);
  const remove = async (item: CatalogItem) => {
    if (!confirm(`Remove ${item.name} from the catalog?`)) return;
    await deleteDoc(doc(db, "catalog_items", item.id));
    await recordAudit("deleted", "catalog_item", item.id, `Removed catalog item ${item.name}`, {});
  };
  return (
    <div className="space-y-5">
      <section className="rounded border border-crm-hairline bg-crm-canvas shadow-sm">
        <header className="flex flex-col justify-between gap-3 border-b border-crm-hairline-soft p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-bold">Materials & stock catalog</h2>
            <p className="text-[10px] text-crm-muted">Pricing and on-hand quantity for parts and materials</p>
          </div>
          <div className="flex gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search catalog…"
              className="rounded border border-crm-hairline px-3 py-2 text-xs outline-none focus:border-crm-ink"
            />
            <button onClick={() => setImporting(true)} className="rounded border border-crm-hairline px-3 py-2 text-[10px] font-bold text-crm-ink hover:bg-crm-surface-soft">
              <Upload className="mr-1 inline h-3 w-3" /> Import price list
            </button>
            <button onClick={() => setEditingItem("new")} className="rounded bg-crm-primary hover:bg-crm-primary-active px-3 py-2 text-[10px] font-bold text-crm-on-primary">
              <Plus className="mr-1 inline h-3 w-3" /> Add item
            </button>
          </div>
        </header>
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <div className="rounded border border-crm-hairline bg-crm-surface-soft p-4">
            <p className="text-[9px] font-bold uppercase text-crm-muted">Catalog items</p>
            <p className="mt-1 crm-display-sm">{items.length}</p>
          </div>
          <div className="rounded border border-crm-hairline bg-crm-surface-soft p-4">
            <p className="text-[9px] font-bold uppercase text-crm-muted">Low stock</p>
            <p className={`mt-1 crm-display-sm ${lowStock.length ? "text-crm-warning" : ""}`}>{lowStock.length}</p>
          </div>
          <div className="rounded border border-crm-hairline bg-crm-surface-soft p-4">
            <p className="text-[9px] font-bold uppercase text-crm-muted">Stock value</p>
            <p className="mt-1 crm-display-sm">{money(stockValue)}</p>
          </div>
        </div>
        {visible.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left">
              <thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
                <tr>
                  {["Item", "SKU", "Category", "Unit price", "On hand", "Status", "Actions"].map((h) => (
                    <th key={h} className="px-4 py-3">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-crm-hairline-soft">
                {visible.map((item) => {
                  const low = (item.quantityOnHand ?? 0) <= (item.reorderThreshold ?? 5);
                  return (
                    <tr key={item.id} className="hover:bg-crm-surface-soft">
                      <td className="px-4 py-3 text-[11px] font-semibold">{item.name}</td>
                      <td className="px-4 py-3 text-[10px] text-crm-muted">{item.sku || "—"}</td>
                      <td className="px-4 py-3 text-[10px] text-crm-muted">{item.category || "—"}</td>
                      <td className="px-4 py-3 text-[10px]">{money(item.unitPrice)}</td>
                      <td className="px-4 py-3 text-[10px] font-semibold">{item.quantityOnHand ?? 0}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-1 text-[9px] ${low ? "bg-crm-warning-soft-bg text-crm-warning-soft-text" : "bg-crm-success-soft-bg text-crm-success-soft-text"}`}>
                          {low ? "Low stock" : "In stock"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          <button onClick={() => setEditingItem(item)} className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold">Edit</button>
                          <button onClick={() => void remove(item)} className="rounded border border-crm-error/30 px-2 py-1.5 text-[9px] font-bold text-crm-error">Delete</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid min-h-48 place-items-center p-6 text-center">
            <div>
              <Boxes className="mx-auto h-8 w-8 text-crm-muted-soft" />
              <p className="mt-3 text-xs font-semibold">{items.length ? "No items match your search" : "No catalog items yet"}</p>
              <p className="mt-1 text-[10px] text-crm-muted">Add parts and materials to track pricing and on-hand quantity.</p>
            </div>
          </div>
        )}
      </section>
      <MaterialAllocations jobs={jobs} onOpen={onOpenJob} />
      {editingItem && (
        <CatalogItemModal item={editingItem === "new" ? null : editingItem} onClose={() => setEditingItem(null)} />
      )}
      {importing && <CatalogImportModal items={items} onClose={() => setImporting(false)} />}
    </div>
  );
}

const importFieldLabels: Record<ImportField, string> = {
  name: "Item name",
  sku: "SKU / part #",
  category: "Category",
  unitPrice: "Price",
  quantityOnHand: "Quantity on hand",
};

function CatalogImportModal({ items, onClose }: { items: CatalogItem[]; onClose: () => void }) {
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [fileName, setFileName] = useState("");
  const [columns, setColumns] = useState<ColumnMap>({});
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const money = (value = 0) => value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  const plan = useMemo(() => (parsed ? buildImportPlan(parsed, columns, items) : null), [parsed, columns, items]);
  const changeCount = plan ? plan.creates.length + plan.updates.length : 0;

  const onFile = async (file: File | undefined) => {
    setError("");
    setDone("");
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("That file is over 5 MB. Split it into smaller price lists.");
    const result = parseCsv(await file.text());
    if (!result.headers.length || !result.rows.length) return setError("No rows found. Make sure the file is a CSV with a header row.");
    setFileName(file.name);
    setParsed(result);
    setColumns(detectColumns(result.headers));
  };

  const runImport = async () => {
    if (!plan || !changeCount) return;
    setImporting(true);
    setError("");
    try {
      // Firestore batches cap at 500 writes; stay well under.
      type Batch = ReturnType<typeof writeBatch>;
      const operations: Array<(batch: Batch) => void> = [
        ...plan.creates.map((row) => (batch: Batch) =>
          batch.set(doc(collection(db, "catalog_items")), { ...row, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })),
        ...plan.updates.map((row) => (batch: Batch) =>
          batch.update(doc(db, "catalog_items", row.id), { ...row.patch, updatedAt: serverTimestamp() })),
      ];
      for (let start = 0; start < operations.length; start += 400) {
        const batch = writeBatch(db);
        operations.slice(start, start + 400).forEach((apply) => apply(batch));
        await batch.commit();
      }
      await recordAudit("imported", "catalog_item", "price-list", `Imported price list ${fileName}: ${plan.creates.length} added, ${plan.updates.length} updated`, {
        file: fileName, created: plan.creates.length, updated: plan.updates.length, unchanged: plan.unchanged, skipped: plan.skipped.length,
      });
      setDone(`Imported ${fileName}: ${plan.creates.length} added, ${plan.updates.length} updated.`);
      setParsed(null);
    } catch {
      setError("The import could not be fully saved. Run it again to finish: rows that already went in will show as unchanged, so nothing is duplicated.");
    } finally {
      setImporting(false);
    }
  };

  const columnSelect = (field: ImportField) => (
    <label key={field} className="text-[9px] font-bold uppercase text-crm-muted">
      {importFieldLabels[field]}
      <select
        value={columns[field] ?? ""}
        onChange={(e) => setColumns({ ...columns, [field]: e.target.value === "" ? undefined : Number(e.target.value) })}
        className="mt-1.5 w-full rounded border border-crm-hairline bg-crm-canvas px-2 py-2 text-xs normal-case text-crm-ink"
      >
        <option value="">— not in file —</option>
        {parsed?.headers.map((header, index) => <option key={index} value={index}>{header || `Column ${index + 1}`}</option>)}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded border border-crm-hairline bg-crm-canvas p-6 text-crm-ink shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="crm-display-sm">Import supplier price list</h2>
            <p className="mt-1 text-[11px] text-crm-muted">
              Upload a CSV from your supplier. Existing items are matched by SKU (or by name when there is no SKU) and only their price is updated; new items are added. Stock counts stay as they are unless you map a Quantity column. You review everything before anything is saved.
            </p>
          </div>
          <button type="button" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>

        <div className="mt-5">
          <input type="file" accept=".csv,text/csv" onChange={(e) => void onFile(e.target.files?.[0])} className="text-xs" />
        </div>
        {error && <p className="mt-3 rounded border border-crm-error/30 bg-crm-error-soft-bg p-2 text-[11px] text-crm-error">{error}</p>}
        {done && <p className="mt-3 rounded border border-crm-success/30 bg-crm-success-soft-bg p-2 text-[11px] text-crm-success-soft-text">{done}</p>}

        {parsed && plan && (
          <>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              {(["sku", "name", "unitPrice", "category", "quantityOnHand"] as ImportField[]).map(columnSelect)}
            </div>
            {plan.warnings.map((warning) => <p key={warning} className="mt-2 text-[10px] text-crm-warning">{warning}</p>)}
            <div className="mt-5 grid grid-cols-4 gap-3 text-center">
              {([
                ["New items", plan.creates.length],
                ["Changes", plan.updates.length],
                ["Unchanged", plan.unchanged],
                ["Skipped", plan.skipped.length],
              ] as const).map(([label, value]) => (
                <div key={label} className="rounded border border-crm-hairline bg-crm-surface-soft p-3">
                  <p className="text-[9px] font-bold uppercase text-crm-muted">{label}</p>
                  <p className="crm-display-sm">{value}</p>
                </div>
              ))}
            </div>
            {changeCount > 0 && (
              <div className="mt-4 max-h-64 overflow-y-auto rounded border border-crm-hairline">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
                    <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">SKU</th><th className="px-3 py-2">Change</th></tr>
                  </thead>
                  <tbody className="divide-y divide-crm-hairline-soft">
                    {plan.updates.slice(0, 200).map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2">{row.name}</td>
                        <td className="px-3 py-2 text-crm-muted">{row.sku || "—"}</td>
                        <td className="px-3 py-2">
                          {row.patch.unitPrice !== undefined && <span>{money(row.previousPrice)} → <strong>{money(row.unitPrice)}</strong></span>}
                          {row.patch.quantityOnHand !== undefined && <span className="ml-2 text-crm-muted">on hand → {row.patch.quantityOnHand}</span>}
                        </td>
                      </tr>
                    ))}
                    {plan.creates.slice(0, 200).map((row, index) => (
                      <tr key={`new-${index}`}>
                        <td className="px-3 py-2">{row.name}</td>
                        <td className="px-3 py-2 text-crm-muted">{row.sku || "—"}</td>
                        <td className="px-3 py-2"><span className="rounded-full bg-crm-success-soft-bg px-2 py-0.5 text-[9px] text-crm-success-soft-text">New</span> {money(row.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(plan.updates.length > 200 || plan.creates.length > 200) && <p className="p-2 text-[10px] text-crm-muted">Showing the first 200 of each; every change will be imported.</p>}
              </div>
            )}
            {plan.skipped.length > 0 && (
              <details className="mt-3 text-[11px]">
                <summary className="cursor-pointer font-semibold text-crm-warning">{plan.skipped.length} row{plan.skipped.length === 1 ? "" : "s"} skipped</summary>
                <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-crm-muted">
                  {plan.skipped.slice(0, 100).map((row) => <li key={row.line}>Line {row.line}: {row.reason}</li>)}
                </ul>
              </details>
            )}
          </>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-xs">{done ? "Close" : "Cancel"}</button>
          <button
            type="button"
            disabled={importing || !changeCount}
            onClick={() => void runImport()}
            className="rounded bg-crm-primary px-5 py-2 text-xs font-bold text-crm-on-primary hover:bg-crm-primary-active disabled:opacity-40"
          >
            {importing ? "Importing…" : changeCount ? `Import ${changeCount} change${changeCount === 1 ? "" : "s"}` : "Import"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CatalogItemModal({ item, onClose }: { item: CatalogItem | null; onClose: () => void }) {
  const [form, setForm] = useState({
    name: item?.name || "",
    sku: item?.sku || "",
    category: item?.category || "",
    unitPrice: String(item?.unitPrice ?? ""),
    quantityOnHand: String(item?.quantityOnHand ?? "0"),
    reorderThreshold: String(item?.reorderThreshold ?? "5"),
  });
  const [saving, setSaving] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const data = {
        name: form.name.trim(),
        sku: form.sku.trim(),
        category: form.category.trim(),
        unitPrice: Number(form.unitPrice || 0),
        quantityOnHand: Number(form.quantityOnHand || 0),
        reorderThreshold: Number(form.reorderThreshold || 0),
        updatedAt: serverTimestamp(),
      };
      if (item) {
        await updateDoc(doc(db, "catalog_items", item.id), data);
        await recordAudit("updated", "catalog_item", item.id, `Updated catalog item ${data.name}`, {});
      } else {
        const created = await addDoc(collection(db, "catalog_items"), { ...data, createdAt: serverTimestamp() });
        await recordAudit("created", "catalog_item", created.id, `Added catalog item ${data.name}`, {});
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form onSubmit={save} className="w-full max-w-md rounded border border-crm-hairline bg-crm-canvas p-6 text-crm-ink shadow-2xl">
        <div className="flex items-start justify-between">
          <h2 className="crm-display-sm">{item ? "Edit catalog item" : "Add catalog item"}</h2>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3">
          <Field label="Item name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} required />
          <div className="grid grid-cols-2 gap-3">
            <Field label="SKU" value={form.sku} onChange={(v) => setForm({ ...form, sku: v })} />
            <Field label="Category" value={form.category} onChange={(v) => setForm({ ...form, category: v })} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Unit price" value={form.unitPrice} onChange={(v) => setForm({ ...form, unitPrice: v })} type="number" />
            <Field label="On hand" value={form.quantityOnHand} onChange={(v) => setForm({ ...form, quantityOnHand: v })} type="number" />
            <Field label="Reorder at" value={form.reorderThreshold} onChange={(v) => setForm({ ...form, reorderThreshold: v })} type="number" />
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-xs">Cancel</button>
          <button disabled={saving} className="rounded bg-crm-primary hover:bg-crm-primary-active px-5 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40">
            {saving ? "Saving…" : "Save item"}
          </button>
        </div>
      </form>
    </div>
  );
}

function MaterialAllocations({ jobs, onOpen }: { jobs: LiveJob[]; onOpen: (job: LiveJob) => void }) {
  const allocations = jobs.flatMap((job) => (job.equipment || []).map((item, index) => ({ job, item, index })));
  return <section className="rounded border bg-crm-canvas p-5"><h2 className="font-bold">Job materials & equipment</h2><p className="my-3 text-xs text-crm-muted">Live allocations from work orders. These are job requirements, not warehouse stock counts.</p>{allocations.length ? allocations.map(({ job, item, index }) => <div key={`${job.id}-${index}`} className="flex justify-between gap-3 border-b py-3 text-xs"><div><strong>{item.description}</strong><p>Qty {item.quantity || '—'} · {item.providedBy === 'client' || item.fulfillmentSource === 'customer_shipped' ? 'Client provided' : item.providedBy === 'techsavvy' || item.fulfillmentSource === 'techsavvy_supplied' ? 'TechSavvy provided' : 'Provider not specified'}</p></div><button onClick={() => onOpen(job)} className="text-crm-success underline">{job.name || job.id}</button></div>) : <p>No materials allocated to jobs.</p>}</section>;
}


function QuotesView({
  quotes,
  customers,
  onCreate,
}: {
  quotes: LiveQuote[];
  customers: LiveCustomer[];
  onCreate: () => void;
}) {
  const [working, setWorking] = useState("");
  const [emailDoc, setEmailDoc] = useState<{ type: "invoice" | "quote"; id: string; label: string } | null>(null);
  const [editingQuote, setEditingQuote] = useState<LiveQuote | null>(null);
  const [viewingQuote, setViewingQuote] = useState<LiveQuote | null>(null);
  const [editingItemsQuote, setEditingItemsQuote] = useState<LiveQuote | null>(null);
  const [editingBasicsQuote, setEditingBasicsQuote] = useState<LiveQuote | null>(null);
  const deleteQuote = async (quote: LiveQuote) => {
    if (quote.status === "Converted") return;
    if (!confirm(`Delete quote ${quote.quoteNumber || quote.id}? This cannot be undone.`)) return;
    setWorking(`delete-${quote.id}`);
    try {
      await deleteDoc(doc(db, "quotes", quote.id));
      await recordAudit("deleted", "quote", quote.id, `Deleted quote ${quote.quoteNumber || quote.id} for ${quote.customer}`, { total: quote.total });
      setViewingQuote(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not delete this quote.");
    } finally {
      setWorking("");
    }
  };
  const downloadQuotePdf = async (quote: LiveQuote) => {
    // Same generator as the PDF attached to the customer email.
    const { buildInvoicePdfDocument } = await import("../../api/_lib/invoice-pdf.js");
    buildInvoicePdfDocument(quote, undefined, await loadQuotePhotosForPdf(quote)).save(`${quote.quoteNumber || "TechSavvy-Quote"}.pdf`);
  };
  const convert = async (quote: LiveQuote) => {
    setWorking(quote.id);
    try {
      const created = await saveJob({
        workOrderNumber: `WO-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`,
        sourceQuoteId: quote.id,
        sourceSurveyId: quote.sourceSurveyId || null,
        sourceSurveyNumber: quote.sourceSurveyNumber || null,
        customerId: quote.customerId || null,
        vendorName: quote.customer,
        name: quote.title,
        address: quote.site,
        status: "New",
        quotedValue: quote.total,
        equipment: quote.lineItems.map((item) => ({
          description: item.description,
          quantity: String(item.quantity),
          unitPrice: item.unitPrice,
        })),
        assignedTechIds: ["ALL"],
        actorUid: auth.currentUser?.uid || "",
      });
      await updateDoc(doc(db, "quotes", quote.id), {
        status: "Converted",
        convertedJobId: created.id,
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit("converted", "quote", quote.id, `Converted ${quote.quoteNumber || quote.id} to job ${created.id}`, { jobId: created.id, customer: quote.customer });
      // Mark the QuickBooks estimate Accepted. The job is already created, so a failure here is only logged.
      if (quote.qboSync?.id) await syncQuoteToQuickBooks(quote.id).catch((error) => console.warn("QuickBooks estimate update failed", error));
    } finally {
      setWorking("");
    }
  };
  return (
    <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <header className="flex items-center justify-between border-b border-crm-hairline-soft p-4">
        <div>
          <h2 className="text-sm font-bold">Quotes & estimates</h2>
          <p className="text-[10px] text-crm-muted">
            Live pricing, approval and job conversion
          </p>
        </div>
        <button
          onClick={onCreate}
          className="rounded bg-crm-primary hover:bg-crm-primary-active px-3 py-2 text-[10px] font-bold text-crm-on-primary"
        >
          <Plus className="mr-1 inline h-3 w-3" /> New quote
        </button>
      </header>
      {quotes.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left">
            <thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
              <tr>
                {[
                  "Quote",
                  "Customer / Site",
                  "Scope",
                  "Status",
                  "Total",
                  "Action",
                ].map((h) => (
                  <th key={h} className="px-4 py-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-crm-hairline-soft">
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setViewingQuote(q)}
                      className="font-mono text-[10px] font-bold text-crm-ink underline decoration-dotted underline-offset-2"
                    >
                      {q.quoteNumber || q.id}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-[11px] font-semibold">{q.customer}</p>
                    <p className="text-[9px] text-crm-muted">{q.site}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-[10px]">{q.title}</p>
                    <p className="text-[9px] text-crm-muted">
                      {q.lineItems?.length || 0} line items
                      {q.photos?.length ? ` · ${q.photos.length} photo${q.photos.length === 1 ? "" : "s"}` : ""}
                    </p>
                    {q.sourceSurveyId && (
                      <a href={`/surveys/${q.sourceSurveyId}`} className="mt-1 inline-block text-[9px] font-semibold text-crm-success underline">
                        From {q.sourceSurveyNumber || "site survey"}
                      </a>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-crm-warning-soft-bg px-2 py-1 text-[9px] text-crm-warning">
                      {q.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[11px] font-bold">
                    ${(q.total || 0).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <button
                        onClick={() => setViewingQuote(q)}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                      >
                        View
                      </button>
                      <button
                        onClick={() => void downloadQuotePdf(q)}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                      >
                        PDF
                      </button>
                      <button
                        disabled={q.status === "Converted"}
                        onClick={() =>
                          setEmailDoc({ type: "quote", id: q.id, label: q.quoteNumber || q.id })
                        }
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold disabled:opacity-40"
                      >
                        {q.customerDelivery?.status === "sent" ? "Resend" : "Email"}
                      </button>
                      <button
                        onClick={() => setEditingQuote(q)}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold disabled:opacity-40"
                      >
                        Terms{q.stipulations?.length ? ` (${q.stipulations.length})` : ""}
                      </button>
                      <button
                        disabled={q.status === "Converted"}
                        onClick={() => setEditingBasicsQuote(q)}
                        title={q.status === "Converted" ? "Converted quotes can't be edited." : "Edit customer, site, and title"}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold disabled:opacity-40"
                      >
                        Edit
                      </button>
                      <button
                        disabled={q.status === "Converted" || working === `delete-${q.id}`}
                        onClick={() => void deleteQuote(q)}
                        title={q.status === "Converted" ? "Converted quotes can't be deleted." : "Delete this quote"}
                        className="rounded border border-crm-error/30 px-2 py-1.5 text-[9px] font-bold text-crm-error disabled:opacity-40"
                      >
                        {working === `delete-${q.id}` ? "Deleting…" : "Delete"}
                      </button>
                      <button
                        disabled={q.status !== "Accepted" || working === q.id}
                        onClick={() => void convert(q)}
                        title={
                          q.status !== "Accepted"
                            ? "Customer approval is required before job conversion."
                            : "Create work order"
                        }
                        className="rounded bg-crm-primary px-3 py-1.5 text-[9px] font-bold text-crm-on-primary disabled:opacity-40"
                      >
                        {q.status === "Converted"
                          ? "Job created"
                          : working === q.id
                            ? "Converting…"
                            : "Create job"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          label="No quotes yet"
          detail="Create an itemized estimate and convert it into a work order when accepted."
          onCreate={onCreate}
        />
      )}
      {emailDoc && (
        <DocumentEmailModal
          type={emailDoc.type}
          documentId={emailDoc.id}
          label={emailDoc.label}
          onClose={() => setEmailDoc(null)}
        />
      )}
      {editingQuote && (
        <StipulationsModal
          quote={editingQuote}
          onClose={() => setEditingQuote(null)}
        />
      )}
      {viewingQuote && (
        <QuoteDetailModal
          quote={viewingQuote}
          onClose={() => setViewingQuote(null)}
          onEditTerms={() => {
            setEditingQuote(viewingQuote);
            setViewingQuote(null);
          }}
          onEditItems={() => {
            setEditingItemsQuote(viewingQuote);
            setViewingQuote(null);
          }}
          onEditBasics={() => {
            setEditingBasicsQuote(viewingQuote);
            setViewingQuote(null);
          }}
          onDelete={() => void deleteQuote(viewingQuote)}
          deleting={working === `delete-${viewingQuote.id}`}
        />
      )}
      {editingItemsQuote && (
        <LineItemsModal
          quote={editingItemsQuote}
          onClose={() => setEditingItemsQuote(null)}
        />
      )}
      {editingBasicsQuote && (
        <QuoteEditModal
          quote={editingBasicsQuote}
          customers={customers}
          onClose={() => setEditingBasicsQuote(null)}
        />
      )}
    </section>
  );
}

function QuoteDetailModal({
  quote,
  onClose,
  onEditTerms,
  onEditItems,
  onEditBasics,
  onDelete,
  deleting,
}: {
  quote: LiveQuote;
  onClose: () => void;
  onEditTerms: () => void;
  onEditItems: () => void;
  onEditBasics: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const money = (value = 0) =>
    value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas shadow-2xl">
        <div className="flex items-start justify-between border-b border-crm-hairline-soft p-6">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              {quote.quoteNumber || quote.id}
            </p>
            <h2 className="crm-display-sm">{quote.title}</h2>
            <p className="mt-1 text-xs text-crm-muted">
              {quote.customer} · {quote.site}
            </p>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">
          <div className="mb-5 flex items-center justify-between">
            <span
              className={`rounded-full px-2.5 py-1 text-[9px] font-bold uppercase ${
                quote.status === "Accepted" || quote.status === "Converted"
                  ? "bg-crm-success-soft-bg text-crm-success-soft-text"
                  : quote.status === "Rejected"
                    ? "bg-crm-error-soft-bg text-crm-error-soft-text"
                    : "bg-crm-warning-soft-bg text-crm-warning-soft-text"
              }`}
            >
              {quote.status}
            </span>
            {quote.customerDelivery?.status && (
              <span className="text-[10px] text-crm-muted">
                {quote.customerDelivery.status === "sent" ? "Sent" : "Delivered"} to{" "}
                {quote.customerDelivery.email}
                {quote.customerDelivery.sentAt
                  ? ` · ${new Date(quote.customerDelivery.sentAt).toLocaleDateString()}`
                  : ""}
              </span>
            )}
          </div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">
              Line items
            </p>
            <button
              type="button"
              onClick={onEditItems}
              className="text-[9px] font-bold text-crm-ink"
            >
              Edit
            </button>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="text-[9px] uppercase text-crm-muted">
              <tr>
                <th className="pb-2">Description</th>
                <th className="pb-2 text-right">Qty</th>
                <th className="pb-2 text-right">Rate</th>
                <th className="pb-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-crm-hairline-soft">
              {quote.lineItems.map((item, index) => (
                <tr key={index}>
                  <td className="py-2.5">{item.description}</td>
                  <td className="py-2.5 text-right">{item.quantity}</td>
                  <td className="py-2.5 text-right">{money(item.unitPrice)}</td>
                  <td className="py-2.5 text-right font-semibold">
                    {money(item.quantity * item.unitPrice)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex justify-between border-t border-crm-hairline pt-3 text-sm">
            <span className="text-crm-muted">Total</span>
            <b className="crm-display-sm">{money(quote.total)}</b>
          </div>
          <div className="mt-6 border-t border-crm-hairline-soft pt-5">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[9px] font-bold uppercase text-crm-muted">
                Stipulations &amp; terms
              </p>
              <button
                type="button"
                onClick={onEditTerms}
                className="text-[9px] font-bold text-crm-ink"
              >
                Edit
              </button>
            </div>
            {quote.stipulations?.length ? (
              <ol className="space-y-1.5 text-xs text-crm-body">
                {quote.stipulations.map((line, index) => (
                  <li key={index} className="flex gap-2">
                    <span className="text-crm-muted">{index + 1}.</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[11px] text-crm-muted">
                No stipulations set — the customer sees scope and price only.
              </p>
            )}
          </div>
          <QuotePhotosPanel quoteId={quote.id} />
          <QuoteQuickBooksPanel quoteId={quote.id} qboSync={quote.qboSync} />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-crm-hairline-soft p-4">
          <div className="flex gap-2">
            <button
              type="button"
              disabled={quote.status === "Converted"}
              onClick={onEditBasics}
              title={quote.status === "Converted" ? "Converted quotes can't be edited." : "Edit customer, site, and title"}
              className="rounded border border-crm-hairline px-4 py-2 text-xs font-bold disabled:opacity-40"
            >
              Edit details
            </button>
            <button
              type="button"
              disabled={quote.status === "Converted" || deleting}
              onClick={onDelete}
              title={quote.status === "Converted" ? "Converted quotes can't be deleted." : "Delete this quote"}
              className="rounded border border-crm-error/30 px-4 py-2 text-xs font-bold text-crm-error disabled:opacity-40"
            >
              {deleting ? "Deleting…" : "Delete quote"}
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function QuoteEditModal({
  quote,
  customers,
  onClose,
}: {
  quote: LiveQuote;
  customers: LiveCustomer[];
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    customer: quote.customer,
    site: quote.site,
    title: quote.title,
  });
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateDoc(doc(db, "quotes", quote.id), {
        customer: form.customer,
        site: form.site,
        title: form.title,
        customerId: customerFor({ customer: form.customer }, customers)?.id || null,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        "updated",
        "quote",
        quote.id,
        `Updated details for ${quote.quoteNumber || quote.id}`,
        { customer: form.customer, site: form.site },
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="w-full max-w-lg rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              {quote.quoteNumber || quote.id}
            </p>
            <h2 className="crm-display-sm">Edit quote details</h2>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3">
          <label className="text-[9px] font-bold uppercase tracking-wider text-crm-muted">
            Customer
            <select
              required
              value={form.customer}
              onChange={(e) => setForm({ ...form, customer: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline p-2.5 text-xs"
            >
              <option value="">Select</option>
              {customers.map((c) => (
                <option key={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <Field
            label="Site address"
            value={form.site}
            onChange={(v) => setForm({ ...form, site: v })}
            required
          />
          <Field
            label="Quote title / scope"
            value={form.title}
            onChange={(v) => setForm({ ...form, title: v })}
            required
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}

function LineItemsModal({
  quote,
  onClose,
}: {
  quote: LiveQuote;
  onClose: () => void;
}) {
  const [items, setItems] = useState(
    quote.lineItems.length
      ? quote.lineItems.map((i) => ({
          description: i.description,
          quantity: String(i.quantity),
          unitPrice: String(i.unitPrice),
        }))
      : [{ description: "", quantity: "1", unitPrice: "" }],
  );
  const [saving, setSaving] = useState(false);
  const total = items.reduce(
    (sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0),
    0,
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const lineItems = items
        .filter((i) => i.description.trim())
        .map((i) => ({
          description: i.description.trim(),
          quantity: Number(i.quantity),
          unitPrice: Number(i.unitPrice),
        }));
      await updateDoc(doc(db, "quotes", quote.id), {
        lineItems,
        total,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        "updated",
        "quote",
        quote.id,
        `Updated line items for ${quote.quoteNumber || quote.id}`,
        { total },
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              {quote.quoteNumber || quote.id}
            </p>
            <h2 className="crm-display-sm">Edit line items</h2>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">
              Line items
            </p>
            <button
              type="button"
              onClick={() =>
                setItems([...items, { description: "", quantity: "1", unitPrice: "" }])
              }
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add item
            </button>
          </div>
          {items.map((item, index) => (
            <div key={index} className="mb-2 grid grid-cols-[1fr_70px_100px_24px] gap-2">
              <input
                required
                value={item.description}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, description: e.target.value } : x,
                    ),
                  )
                }
                placeholder="Labor or material"
                className="rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.quantity}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, quantity: e.target.value } : x,
                    ),
                  )
                }
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.unitPrice}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, unitPrice: e.target.value } : x,
                    ),
                  )
                }
                placeholder="$ each"
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <button
                type="button"
                disabled={items.length === 1}
                onClick={() => setItems(items.filter((_, i) => i !== index))}
                className="text-crm-error disabled:opacity-20"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-5 flex items-center justify-between border-t border-crm-hairline-soft pt-4">
          <span className="text-xs text-crm-muted">Quote total</span>
          <b className="crm-display-sm">${total.toLocaleString()}</b>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={saving || !items.some((i) => i.description.trim())}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save items"}
          </button>
        </div>
      </form>
    </div>
  );
}

function StipulationsModal({
  quote,
  onClose,
}: {
  quote: LiveQuote;
  onClose: () => void;
}) {
  const [lines, setLines] = useState<string[]>(
    quote.stipulations?.length ? quote.stipulations : [""],
  );
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleaned = lines.map((s) => s.trim()).filter(Boolean);
      await updateDoc(doc(db, "quotes", quote.id), {
        stipulations: cleaned,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        "updated",
        "quote",
        quote.id,
        `Updated stipulations for ${quote.quoteNumber || quote.id}`,
        { stipulationCount: cleaned.length },
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              {quote.quoteNumber || quote.id}
            </p>
            <h2 className="crm-display-sm">
              Stipulations &amp; terms
            </h2>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">
              Shown to {quote.customer} before they approve
            </p>
            <button
              type="button"
              onClick={() => setLines([...lines, ""])}
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add stipulation
            </button>
          </div>
          {lines.map((line, index) => (
            <div key={index} className="mb-2 flex gap-2">
              <span className="mt-2.5 text-[10px] text-crm-muted">{index + 1}.</span>
              <input
                value={line}
                onChange={(e) =>
                  setLines(lines.map((x, i) => (i === index ? e.target.value : x)))
                }
                placeholder="e.g. Quote valid for 15 days"
                className="flex-1 rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, i) => i !== index))}
                className="text-crm-error disabled:opacity-20"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-5 flex justify-end gap-2 border-t border-crm-hairline-soft pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save terms"}
          </button>
        </div>
      </form>
    </div>
  );
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, dow === 0 ? -6 : 1 - dow);
};
const DISPATCH_DRAG_TYPE = "application/x-techsavvy-job";
const DEFAULT_JOB_MINUTES = 120;
const SNAP_MINUTES = 30;

const toMinutes = (time?: string) => {
  if (!time || !/^\d{1,2}:\d{2}/.test(time)) return null;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
};
const fromMinutes = (total: number) =>
  `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;

export function TechWorkloadSummary({ jobs, technicians }: { jobs: LiveJob[]; technicians: Technician[] }) {
  const [open, setOpen] = useState(true);
  const today = localDate();
  // On weekends "this week" means the coming work week.
  const todayDow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const weekStart = mondayOf(addDays(today, todayDow === 6 ? 2 : todayDow === 0 ? 1 : 0));
  const weekEnd = addDays(weekStart, 6);
  const WEEK_CAPACITY_HOURS = 40;
  const active = jobs.filter((job) => !isClosedJob(job));
  const hoursOf = (job: LiveJob) => {
    const s0 = toMinutes(job.schedule?.start);
    const e0 = toMinutes(job.schedule?.end);
    return s0 !== null && e0 !== null && e0 > s0 ? (e0 - s0) / 60 : 0;
  };
  const rows = technicians
    .filter((t) => t.accessStatus !== "Offboarded")
    .map((tech) => {
      const mine = active.filter((job) => job.assignedTechIds?.includes(tech.id) || job.assignedTechId === tech.id);
      // A job counts on every day this technician is on it (multi-day jobs and per-technician days).
      const myDays = (job: LiveJob) => techDaysFor(job, tech.id) as string[];
      const scheduled = mine.filter((job) => myDays(job).length > 0);
      const todayJobs = scheduled.filter((job) => myDays(job).includes(today));
      const inWeek = (job: LiveJob) => myDays(job).filter((day) => day >= weekStart && day <= weekEnd);
      const weekJobs = scheduled.filter((job) => inWeek(job).length > 0);
      const weekHours = weekJobs.reduce((sum, job) => sum + hoursOf(job) * inWeek(job).length, 0);
      const nextDayOf = (job: LiveJob) => myDays(job).find((day) => day >= today) || "";
      const next = scheduled
        .filter((job) => nextDayOf(job))
        .sort((a, b) => `${nextDayOf(a)} ${a.schedule?.start || ""}`.localeCompare(`${nextDayOf(b)} ${b.schedule?.start || ""}`))[0];
      const clashes = weekJobs.filter((job) =>
        weekJobs.some((other) => {
          if (other.id === job.id || !inWeek(job).some((day) => inWeek(other).includes(day))) return false;
          const a0 = toMinutes(job.schedule?.start), a1 = toMinutes(job.schedule?.end);
          const b0 = toMinutes(other.schedule?.start), b1 = toMinutes(other.schedule?.end);
          return a0 !== null && a1 !== null && b0 !== null && b1 !== null && a0 < b1 && b0 < a1;
        }),
      ).length;
      return {
        tech,
        open: mine.length,
        unscheduled: mine.length - scheduled.length,
        today: todayJobs.length,
        week: weekJobs.length,
        weekHours,
        next,
        clashes,
      };
    })
    .sort((a, b) => b.weekHours - a.weekHours || b.open - a.open);
  const unassigned = active.filter((job) => needsDispatch(job)).length;
  return (
    <section className="rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between p-4 text-left">
        <div>
          <h2 className="text-sm font-bold">Technician workload</h2>
          <p className="text-[10px] text-crm-muted">
            Week of {weekStart} · capacity {WEEK_CAPACITY_HOURS}h per technician · {unassigned} job{unassigned === 1 ? "" : "s"} with no technician
          </p>
        </div>
        <span className="text-[10px] font-bold text-crm-muted">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="overflow-x-auto border-t border-crm-hairline">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="bg-crm-surface-soft text-[9px] font-bold uppercase text-crm-muted">
              <tr>
                <th className="p-3">Technician</th>
                <th className="p-3 text-center">Today</th>
                <th className="p-3">This week</th>
                <th className="p-3 text-center">Open jobs</th>
                <th className="p-3 text-center">Need a date</th>
                <th className="p-3">Next job</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-crm-hairline-soft">
              {rows.map(({ tech, open: openJobs, unscheduled, today: todayCount, week, weekHours, next, clashes }) => {
                const load = Math.min(100, (weekHours / WEEK_CAPACITY_HOURS) * 100);
                const over = weekHours > WEEK_CAPACITY_HOURS;
                return (
                  <tr key={tech.id}>
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        <TechAvatar name={tech.name || tech.companyName} photoUrl={tech.profilePhotoUrl} />
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{tech.name || tech.companyName || "Technician"}</p>
                          <p className="truncate text-[10px] text-crm-muted">{tech.specialty || "Field technician"}</p>
                        </div>
                      </div>
                    </td>
                    <td className="p-3 text-center font-mono">{todayCount}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-28 overflow-hidden rounded bg-crm-surface-card">
                          <div className={`h-full ${over ? "bg-crm-error" : load > 75 ? "bg-crm-warning" : "bg-crm-success"}`} style={{ width: `${load}%` }} />
                        </div>
                        <span className="font-mono text-[11px]">{weekHours.toFixed(1)}h · {week} job{week === 1 ? "" : "s"}</span>
                        {over && <span className="text-[9px] font-bold text-crm-error">OVER</span>}
                        {clashes > 0 && <span className="text-[9px] font-bold text-crm-warning">⚠ {clashes} overlapping</span>}
                      </div>
                    </td>
                    <td className="p-3 text-center font-mono">{openJobs}</td>
                    <td className="p-3 text-center font-mono">{unscheduled > 0 ? <span className="text-crm-warning">{unscheduled}</span> : 0}</td>
                    <td className="p-3 text-[11px]">
                      {next ? (
                        <>
                          <span className="font-mono">{next.workOrderNumber || next.id}</span> · {next.name || next.vendorName}
                          <span className="block text-[10px] text-crm-muted">{next.schedule?.date} {next.schedule?.start}–{next.schedule?.end}</span>
                        </>
                      ) : (
                        <span className="text-crm-muted">Nothing scheduled</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr><td colSpan={6} className="p-6 text-center text-crm-muted">No active technicians.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function LiveSchedulingQueue({
  jobs,
  onSchedule,
}: {
  jobs: LiveJob[];
  onSchedule: (job: LiveJob) => void;
}) {
  // Waiting for a technician OR for a date: both can be dragged onto the board.
  const queue = jobs.filter(
    (job) => !isClosedJob(job) && (needsDispatch(job) || !job.schedule?.date),
  );
  return (
    <section className="rounded border border-crm-hairline bg-crm-canvas p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold">Live dispatch queue</h2>
          <p className="text-[10px] text-crm-muted">
            Drag a job onto a technician and time on the board below, or click to pick manually
          </p>
        </div>
        <span className="rounded-full bg-crm-warning-soft-bg px-2 py-1 text-[9px] font-bold text-crm-warning">
          {queue.length} to schedule
        </span>
      </div>
      {queue.length ? (
        <div className="mt-3 flex gap-2 overflow-x-auto">
          {queue.map((job) => (
            <button
              key={job.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DISPATCH_DRAG_TYPE, job.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onClick={() => onSchedule(job)}
              className="min-w-52 cursor-grab rounded border border-crm-hairline p-3 text-left hover:border-crm-ink active:cursor-grabbing"
            >
              <p className="font-mono text-[9px] text-crm-ink">
                {job.workOrderNumber || job.id}
              </p>
              <p className="mt-1 text-[11px] font-semibold">
                {job.name || "Untitled job"}
              </p>
              <p className="mt-1 text-[9px] text-crm-muted">
                {job.vendorName || "Customer pending"}
              </p>
              <span className="mt-2 inline-block text-[9px] font-bold text-crm-ink">
                {needsDispatch(job) ? "Needs technician" : "Needs date"} · drag or click
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-[10px] text-crm-muted">
          Every active job has a technician and a date.
        </p>
      )}
    </section>
  );
}

export function LiveScheduleBoard({
  jobs,
  technicians,
  onSchedule,
}: {
  jobs: LiveJob[];
  technicians: Technician[];
  onSchedule: (job: LiveJob) => void;
}) {
  const [date, setDate] = useState(() => localDate());
  const demo = useContext(DispatchDemoContext);
  const [fullDay, setFullDay] = useState(false);
  const [view, setView] = useState<"day" | "week">("day");
  const step = view === "week" ? 7 : 1;
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(date), i));
  const [dropTarget, setDropTarget] = useState<{ techId: string; minutes: number } | null>(null);
  const [boardNotice, setBoardNotice] = useState("");
  const startHour = fullDay ? 0 : 6;
  const endHour = fullDay ? 24 : 21;
  const span = (endHour - startHour) * 60;
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const today = localDate();
  // The next scheduled day on or after today (a multi-day job is "upcoming" until its last day).
  const nextDayOf = (job: LiveJob): string => (scheduleDays(job) as string[]).find((day) => day >= today) || "";
  const upcoming = jobs
    .filter((job) => scheduleDays(job).some((day: string) => day >= today) && !isClosedJob(job))
    .sort((a, b) =>
      `${nextDayOf(a)} ${a.schedule?.start || ""}`.localeCompare(
        `${nextDayOf(b)} ${b.schedule?.start || ""}`,
      ),
    );
  // If nothing is on today's board, jump to the next day that has work so
  // freshly scheduled jobs are not hidden behind the default date.
  const [autoJumped, setAutoJumped] = useState(false);
  useEffect(() => {
    if (autoJumped || !upcoming.length) return;
    setAutoJumped(true);
    if (!upcoming.some((job) => jobOnDay(job, date)))
      setDate(nextDayOf(upcoming[0]));
  }, [autoJumped, upcoming, date]);
  const scheduled = jobs.filter((job) => jobOnDay(job, date));
  const rows: Technician[] = [
    ...technicians.filter((t) => t.accessStatus !== "Offboarded"),
    { id: "ALL", name: "All technicians / unassigned" },
  ];

  const pct = (minutes: number) =>
    (Math.max(0, Math.min(span, minutes - startHour * 60)) / span) * 100;

  const rowJobs = (tech: Technician) =>
    scheduled.filter((job) =>
      tech.id === "ALL"
        ? needsDispatch(job) || job.assignedTechIds?.includes("ALL")
        : (job.assignedTechIds?.includes(tech.id) || job.assignedTechId === tech.id) && techOnDay(job, tech.id, date),
    );

  const overlaps = (job: LiveJob, others: LiveJob[]) => {
    const s = toMinutes(job.schedule?.start);
    const e = toMinutes(job.schedule?.end);
    if (s === null || e === null) return false;
    return others.some((other) => {
      if (other.id === job.id) return false;
      const os = toMinutes(other.schedule?.start);
      const oe = toMinutes(other.schedule?.end);
      return os !== null && oe !== null && s < oe && os < e;
    });
  };

  const minutesFromEvent = (e: DragEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const raw = startHour * 60 + ratio * span;
    return Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
  };

  const dropJob = async (e: DragEvent<HTMLDivElement>, tech: Technician) => {
    e.preventDefault();
    const jobId = e.dataTransfer.getData(DISPATCH_DRAG_TYPE);
    setDropTarget(null);
    const job = jobs.find((item) => item.id === jobId);
    if (!job) return;
    const startMin = Math.min(minutesFromEvent(e), 24 * 60 - SNAP_MINUTES);
    const existingLength =
      (toMinutes(job.schedule?.end) ?? 0) - (toMinutes(job.schedule?.start) ?? 0);
    const length = job.schedule?.date && existingLength > 0 ? existingLength : DEFAULT_JOB_MINUTES;
    const endMin = Math.min(startMin + length, 24 * 60 - 1);
    await applySchedule(job, tech, date, fromMinutes(startMin), fromMinutes(endMin));
  };

  // Week view: dropping on a day cell keeps the job's time of day (or 08:00-10:00).
  const dropOnDay = async (e: DragEvent<HTMLDivElement>, tech: Technician, day: string) => {
    e.preventDefault();
    setDropTarget(null);
    const job = jobs.find((item) => item.id === e.dataTransfer.getData(DISPATCH_DRAG_TYPE));
    if (!job) return;
    const hasTime = toMinutes(job.schedule?.start) !== null && toMinutes(job.schedule?.end) !== null;
    await applySchedule(job, tech, day, hasTime ? job.schedule!.start! : "08:00", hasTime ? job.schedule!.end! : "10:00");
  };

  const applySchedule = async (job: LiveJob, tech: Technician, date: string, start: string, end: string) => {
    const isAll = tech.id === "ALL";
    const techName = tech.name || tech.companyName || "Technician";
    setBoardNotice("");
    // Dragging would collapse a multi-day job (and its per-technician days) to a single day.
    if (isMultiDay(job)) {
      setBoardNotice(`${job.workOrderNumber || job.name || "This job"} runs ${scheduleDays(job).length} days. Click it to change its days or technicians.`);
      return;
    }
    if (demo) {
      demo.updateJob(job.id, {
        ...(isAll ? {} : { assignedTechId: tech.id, assignedTechIds: [tech.id], assignedTechName: techName }),
        targetCompletion: date,
        schedule: { date, start, end },
        status: !job.status || job.status === "New" ? "Scheduled" : job.status,
      });
      setBoardNotice(`${job.workOrderNumber || job.name || "Job"} → ${techName}, ${date} ${start}–${end}`);
      return;
    }
    try {
      await updateDoc(doc(db, "jobs", job.id), {
        ...(isAll
          ? {}
          : {
              assignedTechId: tech.id,
              assignedTechIds: [tech.id],
              assignedTechName: techName,
              assignedTechNames: [techName],
              technicianLeadId: tech.id,
            }),
        targetCompletion: date,
        schedule: { date, start, end },
        status: !job.status || job.status === "New" ? "Scheduled" : job.status,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        "scheduled",
        "job",
        job.id,
        `Dispatched ${job.workOrderNumber || job.id} to ${isAll ? "unassigned" : techName} on ${date} ${start}-${end}`,
        { technicianId: isAll ? "" : tech.id, date, start, end },
      );
      // Keep client-portal appointments in step; best effort (admin-only route).
      if (job.sourceRequestId) {
        try {
          const token = await auth.currentUser?.getIdToken();
          await fetch("/api/admin/client-portal?action=sync-job-appointment", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ jobId: job.id, date, start, end, technicianId: isAll ? "" : tech.id }),
          });
        } catch {
          /* the job itself is already saved */
        }
      }
      setBoardNotice(`${job.workOrderNumber || job.name || "Job"} → ${techName}, ${date} ${start}–${end}`);
    } catch (error) {
      setBoardNotice(error instanceof Error ? error.message : "Could not schedule this job.");
    }
  };

  return (
    <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <header className="flex flex-col justify-between gap-3 border-b border-crm-hairline p-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-sm font-bold">Live schedule board</h2>
          <p className="text-[10px] text-crm-muted">
            Drag jobs from the queue onto a technician's row, or drag a block to reschedule or reassign
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDate(addDays(date, -step))}
            className="rounded border border-crm-hairline px-2 py-2 text-xs"
            aria-label={view === "week" ? "Previous week" : "Previous day"}
          >
            ‹
          </button>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* unsupported */ } }}
            style={{ colorScheme: "dark" }}
            className="rounded border border-crm-hairline px-3 py-2 text-xs"
          />
          <button
            type="button"
            onClick={() => setDate(addDays(date, step))}
            className="rounded border border-crm-hairline px-2 py-2 text-xs"
            aria-label={view === "week" ? "Next week" : "Next day"}
          >
            ›
          </button>
          <button
            type="button"
            onClick={() => setDate(localDate())}
            className="rounded border border-crm-hairline px-3 py-2 text-xs font-bold"
          >
            Today
          </button>
          {view === "day" && (
            <button
              type="button"
              onClick={() => setFullDay((v) => !v)}
              className="rounded border border-crm-hairline px-3 py-2 text-xs"
            >
              {fullDay ? "Work hours" : "Full 24h"}
            </button>
          )}
          <div className="flex overflow-hidden rounded border border-crm-hairline text-xs font-bold">
            {(["day", "week"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setView(mode)}
                className={`px-3 py-2 capitalize ${view === mode ? "bg-crm-ink text-crm-canvas" : ""}`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </header>
      {upcoming.length > 0 && (
        <div className="flex gap-2 overflow-x-auto border-b border-crm-hairline px-4 py-3">
          <span className="shrink-0 text-[9px] font-bold uppercase text-crm-muted">Upcoming</span>
          {upcoming.map((job) => (
            <button
              key={job.id}
              onClick={() => setDate(nextDayOf(job))}
              className={`shrink-0 rounded border px-2 py-1 text-left text-[9px] ${jobOnDay(job, date) ? "border-crm-ink" : "border-crm-hairline"}`}
            >
              <span className="font-mono">{job.workOrderNumber || job.id}</span> · {job.name || job.vendorName} · {isMultiDay(job) ? describeDays(scheduleDays(job)) : job.schedule?.date} {job.schedule?.start}
            </button>
          ))}
        </div>
      )}
      {boardNotice && (
        <p className="border-b border-crm-hairline bg-crm-surface-soft px-4 py-2 text-[10px] text-crm-body">
          {boardNotice}
        </p>
      )}
      {view === "week" ? (
        <div className="overflow-x-auto">
          <div className="min-w-[1000px]">
            <div className="grid grid-cols-[190px_repeat(7,minmax(0,1fr))] border-b border-crm-hairline bg-crm-surface-soft">
              <div className="border-r border-crm-hairline px-4 py-3 text-[9px] font-bold uppercase text-crm-muted">
                Technician
              </div>
              {weekDays.map((day) => {
                const count = jobs.filter((job) => jobOnDay(job, day)).length;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => { setDate(day); setView("day"); }}
                    title="Open this day"
                    className={`border-r border-crm-hairline px-2 py-2 text-center text-[10px] hover:bg-crm-surface-card ${day === today ? "font-bold text-crm-ink" : "text-crm-muted"}`}
                  >
                    <span className="block uppercase">
                      {new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}
                    </span>
                    <span className="block text-xs">
                      {new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                    </span>
                    <span className="block text-[9px] font-normal">{count} job{count === 1 ? "" : "s"}</span>
                  </button>
                );
              })}
            </div>
            {rows.map((tech) => (
              <div key={tech.id} className="grid min-h-20 grid-cols-[190px_repeat(7,minmax(0,1fr))] border-b border-crm-hairline-soft">
                <div className="flex items-center gap-3 border-r border-crm-hairline px-4">
                  {tech.id === "ALL" ? (
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-crm-surface-card text-[10px] font-bold text-crm-muted">?</span>
                  ) : (
                    <TechAvatar name={tech.name || tech.companyName} photoUrl={tech.profilePhotoUrl} />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-semibold">{tech.name || tech.companyName || "Technician"}</p>
                    <p className="truncate text-[9px] text-crm-muted">
                      {tech.id === "ALL" ? "Unassigned" : tech.specialty || "Field technician"}
                    </p>
                  </div>
                </div>
                {weekDays.map((day) => {
                  const cellJobs = jobs
                    .filter((job) => jobOnDay(job, day))
                    .filter((job) =>
                      tech.id === "ALL"
                        ? needsDispatch(job) || job.assignedTechIds?.includes("ALL")
                        : (job.assignedTechIds?.includes(tech.id) || job.assignedTechId === tech.id) && techOnDay(job, tech.id, day),
                    )
                    .sort((a, b) => (a.schedule?.start || "").localeCompare(b.schedule?.start || ""));
                  const key = `${tech.id}|${day}`;
                  return (
                    <div
                      key={day}
                      className={`space-y-1 border-r border-crm-hairline-soft p-1 ${dropTarget?.techId === key ? "bg-crm-ink/10 outline outline-1 outline-dashed outline-crm-ink" : day === today ? "bg-crm-surface-soft" : ""}`}
                      onDragOver={(e) => {
                        if (!e.dataTransfer.types.includes(DISPATCH_DRAG_TYPE)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        setDropTarget({ techId: key, minutes: 0 });
                      }}
                      onDragLeave={() => setDropTarget((t) => (t?.techId === key ? null : t))}
                      onDrop={(e) => void dropOnDay(e, tech, day)}
                    >
                      {cellJobs.map((job) => {
                        const clash = overlaps(job, cellJobs);
                        return (
                          <button
                            key={job.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(DISPATCH_DRAG_TYPE, job.id);
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onClick={() => onSchedule(job)}
                            title={clash ? "Overlaps another job for this technician" : isMultiDay(job) ? "Multi-day job: click to change its days" : "Drag to another day or technician"}
                            className={`block w-full cursor-grab overflow-hidden rounded border px-1.5 py-1 text-left text-[9px] active:cursor-grabbing ${
                              clash
                                ? "border-crm-warning bg-crm-warning-soft-bg text-crm-warning"
                                : "border-crm-success/30 bg-crm-success-soft-bg text-crm-success-soft-text"
                            }`}
                          >
                            <span className="block truncate font-semibold">
                              {clash ? "⚠ " : ""}{job.schedule?.start}–{job.schedule?.end}
                            </span>
                            <span className="block truncate font-mono">{job.workOrderNumber || job.id}</span>
                            <span className="block truncate">{job.name || job.vendorName}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ))}
            {!technicians.length && (
              <div className="p-8 text-center text-xs text-crm-muted">
                Add contractors in the Contractor Portal before scheduling jobs.
              </div>
            )}
          </div>
        </div>
      ) : (
      <div className="overflow-x-auto">
        <div className="min-w-[1000px]">
          <div className="grid grid-cols-[190px_1fr] border-b border-crm-hairline bg-crm-surface-soft">
            <div className="border-r border-crm-hairline px-4 py-3 text-[9px] font-bold uppercase text-crm-muted">
              Technician
            </div>
            <div className="grid" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
              {hours.map((h) => (
                <div
                  key={h}
                  className="border-r border-crm-hairline py-3 text-center text-[9px] text-crm-muted"
                >
                  {h}:00
                </div>
              ))}
            </div>
          </div>
          {rows.map((tech) => {
            const techJobs = rowJobs(tech);
            const laneHeight = Math.max(80, techJobs.length * 70);
            return (
              <div
                key={tech.id}
                className="grid min-h-20 grid-cols-[190px_1fr] border-b border-crm-hairline-soft"
              >
                <div className="flex items-center gap-3 border-r border-crm-hairline px-4">
                  {tech.id === "ALL" ? (
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-crm-surface-card text-[10px] font-bold text-crm-muted">?</span>
                  ) : (
                    <TechAvatar name={tech.name || tech.companyName} photoUrl={tech.profilePhotoUrl} />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-semibold">
                      {tech.name || tech.companyName || "Technician"}
                    </p>
                    <p className="truncate text-[9px] text-crm-muted">
                      {tech.id === "ALL" ? "Drop here to schedule without a technician" : tech.specialty || "Field technician"}
                    </p>
                  </div>
                </div>
                <div
                  className="relative"
                  style={{
                    minHeight: laneHeight,
                    backgroundImage: "linear-gradient(to right, rgba(128,128,128,0.25) 1px, transparent 1px)",
                    backgroundSize: `${100 / hours.length}% 100%`,
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(DISPATCH_DRAG_TYPE)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDropTarget({ techId: tech.id, minutes: minutesFromEvent(e) });
                  }}
                  onDragLeave={() => setDropTarget((t) => (t?.techId === tech.id ? null : t))}
                  onDrop={(e) => void dropJob(e, tech)}
                >
                  {dropTarget?.techId === tech.id && (
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 z-10 rounded border border-dashed border-crm-ink bg-crm-ink/10"
                      style={{
                        left: `${pct(dropTarget.minutes)}%`,
                        width: `${(DEFAULT_JOB_MINUTES / span) * 100}%`,
                      }}
                    >
                      <span className="m-1 inline-block rounded bg-crm-ink px-1 text-[9px] text-crm-canvas">
                        {fromMinutes(dropTarget.minutes)}
                      </span>
                    </div>
                  )}
                  {techJobs.map((job, index) => {
                    const startMin = toMinutes(job.schedule?.start) ?? 8 * 60;
                    const endMin = toMinutes(job.schedule?.end) ?? startMin + DEFAULT_JOB_MINUTES;
                    const left = pct(startMin);
                    const width = Math.max(3, pct(endMin) - left);
                    const clash = overlaps(job, techJobs);
                    return (
                      <button
                        key={job.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DISPATCH_DRAG_TYPE, job.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onClick={() => onSchedule(job)}
                        title={clash ? "Overlaps another job for this technician" : "Drag to reschedule or reassign"}
                        style={{ left: `${left}%`, width: `${width}%`, top: index * 70 + 4, height: 62 }}
                        className={`absolute cursor-grab overflow-hidden rounded border px-2 text-left text-[9px] font-semibold active:cursor-grabbing ${
                          clash
                            ? "border-crm-warning bg-crm-warning-soft-bg text-crm-warning"
                            : "border-crm-success/30 bg-crm-success-soft-bg text-crm-success-soft-text"
                        }`}
                      >
                        <span className="block truncate">
                          {clash ? "⚠ " : ""}
                          {job.workOrderNumber || job.id}
                        </span>
                        <span className="block truncate">{job.name}</span>
                        <span className="block truncate font-normal">{job.vendorName}</span>
                        <span className="block truncate font-normal">
                          {job.schedule?.start}–{job.schedule?.end}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {!technicians.length && (
            <div className="p-8 text-center text-xs text-crm-muted">
              Add contractors in the Contractor Portal before scheduling jobs.
            </div>
          )}
        </div>
      </div>
      )}
      <footer className="border-t border-crm-hairline-soft bg-crm-surface-soft px-4 py-3 text-[9px] text-crm-muted">
        {view === "week"
          ? `${jobs.filter((job) => weekDays.includes(job.schedule?.date || "")).length} scheduled this week · Drag a job to another day or technician (keeps its time) · Click a day header to open that day`
          : `${scheduled.length} scheduled job${scheduled.length === 1 ? "" : "s"} on this date · Drag a block to move it · Click a block for full details`}
      </footer>
    </section>
  );
}

function LiveJobsView({
  jobs,
  onOpen,
  onSchedule,
  profit,
  onProfit,
  invoices,
}: {
  jobs: LiveJob[];
  onOpen: (job: LiveJob) => void;
  onSchedule: (job: LiveJob) => void;
  // Present only for roles allowed to see money (Admin, Assistant Admin, Office/Billing).
  profit?: Record<string, ProfitHeadline>;
  onProfit?: (job: LiveJob) => void;
  invoices: LiveInvoice[];
}) {
  const allJobs = jobs;
  const [company, setCompany] = useState("");
  const [tab, setTab] = useState<(typeof JOB_STAGE_TABS)[number]["id"]>("active");
  const companyOf = (job: LiveJob) => String(job.vendorName || "").trim() || "Not assigned";
  const today = localDate();
  const stageOf = useMemo(() => {
    const byJob = new Map<string, LiveInvoice[]>();
    for (const invoice of invoices) if (invoice.jobId) byJob.set(invoice.jobId, [...(byJob.get(invoice.jobId) || []), invoice]);
    const stages = new Map<string, JobStage>();
    for (const job of allJobs) stages.set(job.id, jobStage(job, byJob.get(job.id) || [], today));
    return (job: LiveJob) => stages.get(job.id) || "upcoming";
  }, [allJobs, invoices, today]);
  const inTab = (job: LiveJob, id: typeof tab) => {
    const stage = stageOf(job);
    return id === "active" ? ["upcoming", "attention", "invoice"].includes(stage) : stage === id;
  };
  const tabJobs = allJobs.filter((job) => inTab(job, tab));
  const companies = useMemo(() => {
    const counts = new Map<string, number>();
    for (const job of tabJobs) counts.set(companyOf(job), (counts.get(companyOf(job)) || 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [tabJobs]);
  // A company with no jobs in this tab (or renamed, or last job deleted) falls back to all.
  const activeCompany = companies.some(([name]) => name === company) ? company : "";
  // Upcoming work reads soonest-first; everything else shows the most recent first.
  const soonestFirst = tab === "upcoming";
  jobs = (activeCompany ? tabJobs.filter((job) => companyOf(job) === activeCompany) : tabJobs)
    .slice()
    .sort((a, b) => {
      const order = (job: LiveJob) => jobLastDay(job) || (soonestFirst ? "9999" : "0000");
      return soonestFirst ? order(a).localeCompare(order(b)) : order(b).localeCompare(order(a));
    });
  const tabInfo = JOB_STAGE_TABS.find((item) => item.id === tab)!;
  return (
    <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <nav aria-label="Job stages" className="flex gap-1 overflow-x-auto border-b border-crm-hairline-soft px-3 pt-3">
        {JOB_STAGE_TABS.map((item) => {
          const tabCount = allJobs.filter((job) => inTab(job, item.id)).length;
          const urgent = item.id === "attention" && tabCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              title={item.hint}
              aria-pressed={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`shrink-0 rounded-t border-b-2 px-3 pb-2 pt-1.5 text-[10px] font-bold ${tab === item.id ? "border-crm-primary text-crm-ink" : "border-transparent text-crm-muted hover:text-crm-ink"}`}
            >
              {item.label}
              <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[9px] ${urgent ? "bg-crm-warning-soft-bg text-crm-warning-soft-text" : "bg-crm-surface-soft text-crm-muted"}`}>{tabCount}</span>
            </button>
          );
        })}
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-crm-hairline-soft p-4">
        <div>
          <h2 className="text-sm font-bold">{tabInfo.label} jobs</h2>
          <p className="text-[10px] text-crm-muted">{tabInfo.hint}</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-[10px] text-crm-muted">
            Company
            <select
              value={activeCompany}
              onChange={(event) => setCompany(event.target.value)}
              className="h-8 max-w-[220px] rounded border border-crm-hairline bg-crm-canvas px-2 text-[11px] font-semibold text-crm-ink"
            >
              <option value="">All companies ({tabJobs.length})</option>
              {companies.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
          </label>
          <span className="text-[10px] text-crm-muted">
            {activeCompany ? `${jobs.length} of ${tabJobs.length}` : `${jobs.length} total`}
          </span>
        </div>
      </header>
      {jobs.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-left">
            <thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
              <tr>
                {[
                  "Work order",
                  "Customer / Site",
                  "Status",
                  "Technician",
                  "Schedule",
                  "Quoted",
                  ...(profit ? ["Margin"] : []),
                  "Actions",
                ].map((h) => (
                  <th key={h} className="px-4 py-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-crm-hairline-soft">
              {jobs.map((job) => (
                <tr key={job.id} className="hover:bg-crm-surface-soft">
                  <td className="px-4 py-3">
                    <button
                      onClick={() => onOpen(job)}
                      className="font-mono text-[10px] font-bold text-crm-ink hover:underline"
                    >
                      {job.workOrderNumber || job.id}
                    </button>
                    <p className="mt-1 text-[10px]">
                      {job.name || "Untitled job"}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-[10px] font-semibold">
                      {job.vendorName || "Not assigned"}
                    </p>
                    <p className="text-[9px] text-crm-muted">
                      {job.address || "Address pending"}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-1 text-[9px] font-bold ${jobStatusTone(job.status)}`}>
                      {formatJobStatus(job.status)}
                    </span>
                    {stageOf(job) === "attention" && (
                      <p className="mt-1.5 text-[9px] font-bold text-crm-warning">Past date: complete or void</p>
                    )}
                    {stageOf(job) === "done" && !["paid", "closed"].includes((job.status || "").toLowerCase()) && (
                      <p className="mt-1.5 text-[9px] font-bold text-crm-success">Invoice paid</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[10px]">
                    {job.assignedTechName || "Unassigned"}
                  </td>
                  <td className="px-4 py-3 text-[9px]">
                    {job.schedule?.date ? (
                      <>
                        {isMultiDay(job) ? describeDays(scheduleDays(job)) : job.schedule.date}
                        <br />
                        {job.schedule.start}–{job.schedule.end}
                      </>
                    ) : (
                      "Not scheduled"
                    )}
                  </td>
                  <td className="px-4 py-3 text-[10px] font-semibold">
                    ${(job.quotedValue || 0).toLocaleString()}
                  </td>
                  {profit && (() => {
                    const headline = profit[job.id];
                    const tone = headline?.verdict === "good" ? "text-crm-success" : headline?.verdict === "thin" ? "text-crm-warning" : headline?.verdict === "losing" ? "text-crm-error" : "text-crm-muted";
                    return (
                      <td className="px-4 py-3 text-[10px]">
                        {headline && headline.basis !== "none" ? (
                          <button type="button" onClick={() => onProfit?.(job)} className={`font-bold ${tone}`} title={`${headline.basis === "estimate" ? "Estimated" : headline.basis === "projected" ? "Projected" : "Actual"} profit $${headline.profit.toLocaleString()}`}>
                            {headline.marginPct === null ? "—" : `${headline.marginPct.toFixed(0)}%`}
                            <span className="block text-[8px] font-medium text-crm-muted">{headline.basis}</span>
                          </button>
                        ) : (
                          <button type="button" onClick={() => onProfit?.(job)} className="text-crm-muted underline">Plan</button>
                        )}
                      </td>
                    );
                  })()}
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <button
                        onClick={() => onOpen(job)}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                      >
                        Open
                      </button>
                      <button
                        onClick={() => onSchedule(job)}
                        className="rounded bg-crm-primary hover:bg-crm-primary-active px-2 py-1.5 text-[9px] font-bold text-crm-on-primary"
                      >
                        Schedule
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-10 text-center text-xs text-crm-muted">
          {allJobs.length
            ? `Nothing in ${tabInfo.label}.`
            : "No jobs yet. Create one directly or convert an accepted quote."}
        </div>
      )}
    </section>
  );
}

// First-job deposit status/actions for a job. Renders nothing unless the
// customer is deposit-required (existing customers are unaffected).
// Jobs whose work is done, so asking the customer for a review makes sense.
const REVIEWABLE_STATUSES = new Set(["completed", "complete", "field complete", "ready to invoice", "invoiced", "paid", "partially paid", "closed"]);

function ReviewRequestPanel({ job, customer }: { job: LiveJob; customer?: LiveCustomer }) {
  const [busy, setBusy] = useState(false);
  if (!REVIEWABLE_STATUSES.has(String(job.status || "").toLowerCase())) return null;
  const request = job.reviewRequest;
  const when = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

  const send = async () => {
    const suggested = request?.email || customer?.email || "";
    const email = prompt(`Email a review request for ${job.name || "this job"} to:`, suggested);
    if (email === null) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { alert("Enter a valid email address."); return; }
    setBusy(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/contact?operation=send-review-request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jobId: job.id, email: email.trim(), resend: Boolean(request?.sentAt) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The review request could not be sent.");
      await recordAudit("updated", "job", job.id, `Requested a customer review for ${job.workOrderNumber || job.id} from ${data.email}`, {});
      alert(`Review request sent to ${data.email}.`);
    } catch (error) {
      alert(error instanceof Error ? error.message : "The review request could not be sent.");
    } finally {
      setBusy(false);
    }
  };

  const box = "mt-4 flex flex-wrap items-center justify-between gap-3 rounded border p-3 text-xs";
  if (request?.receivedAt) {
    return (
      <div className={`${box} border-crm-success/30 bg-crm-success-soft-bg text-crm-success-soft-text`}>
        <p><span className="font-bold">Review received</span> {when(request.receivedAt)}{request.rating ? ` · ${request.rating} of 5 stars` : ""}. Approve it in Blog Studio → Testimonials.</p>
      </div>
    );
  }
  return (
    <div className={`${box} border-crm-hairline bg-crm-surface-soft text-crm-body`}>
      <p>
        {request?.sentAt
          ? <>Review requested {when(request.sentAt)} from <span className="font-semibold">{request.email}</span>{(request.count || 1) > 1 ? ` (${request.count} times)` : ""}. No review yet.</>
          : <>Work is done. Ask {customer?.name || job.vendorName || "the customer"} for a review.</>}
      </p>
      <button type="button" disabled={busy} onClick={() => void send()} className="rounded bg-crm-primary px-3 py-1.5 text-[10px] font-bold text-crm-on-primary disabled:opacity-40">
        {busy ? "Sending…" : request?.sentAt ? "Send again" : "Request review"}
      </button>
    </div>
  );
}

function DepositBanner({ job, customer, invoices, canBill, canWaive }: { job: LiveJob; customer?: LiveCustomer; invoices: LiveInvoice[]; canBill: boolean; canWaive: boolean }) {
  const [busy, setBusy] = useState(false);
  if (!customer || customer.depositPolicy !== "required" || customer.depositEstablishedAt || job.status === "voided") return null;
  const money = (value = 0) => value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  const deposits = invoices.filter(isDepositInvoice);
  const gate = depositBlocksClockIn({ customer, job: job as Record<string, unknown>, depositInvoices: deposits });
  const open = deposits.find((invoice) => !isDepositPaid(invoice));
  const { hours, rate, amount } = depositAmount(job, customer);
  const box = "mt-4 rounded border p-3 text-xs";
  if (job.depositWaived) return <div className={`${box} border-crm-hairline bg-crm-surface-soft text-crm-muted`}>Deposit waived for this job.</div>;
  if (!gate.blocked) return <div className={`${box} border-crm-success/30 bg-crm-success-soft-bg text-crm-success-soft-text`}>Deposit paid. Technicians can clock in.</div>;

  const send = async () => {
    if (!confirm(`Create a ${money(amount)} deposit invoice for ${customer.name}, sync it to QuickBooks, and email it to ${customer.email || "the customer"}?`)) return;
    setBusy(true);
    try {
      const result = await requestDeposit(job as never, customer as never);
      await recordAudit("created", "invoice", result.invoiceId, `Requested ${money(result.amount)} deposit ${result.invoiceNumber} from ${customer.name}`, { jobId: job.id, hours: result.hours });
      alert(`Deposit invoice ${result.invoiceNumber} (${money(result.amount)}) was created and emailed.`);
    } catch (error) {
      alert(error instanceof Error ? error.message : "The deposit could not be requested.");
    } finally {
      setBusy(false);
    }
  };
  const waive = async () => {
    if (!confirm("Let technicians clock in on this job without a deposit? This is recorded in the audit trail.")) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, "jobs", job.id), { depositWaived: true, updatedAt: serverTimestamp() });
      await recordAudit("updated", "job", job.id, `Waived the first-job deposit on ${job.workOrderNumber || job.id}`, {});
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${box} border-crm-warning/40 bg-crm-warning-soft-bg text-crm-warning-soft-text`}>
      <p className="font-bold">Deposit due before work can start: technicians can't clock in yet.</p>
      {open ? (
        <p className="mt-1">Requested: invoice {open.invoiceNumber} for {money(open.total)} is awaiting payment. It clears here as soon as it is marked paid (or after the next QuickBooks sync).</p>
      ) : amount > 0 ? (
        <p className="mt-1">{money(amount)} = first {hours} hours at {money(rate)}/hr.</p>
      ) : (
        <p className="mt-1">Set a customer bill rate on this job (or send a rate agreement) to calculate the deposit.</p>
      )}
      <div className="mt-2 flex gap-2">
        {canBill && !open && amount > 0 && (
          <button type="button" disabled={busy} onClick={() => void send()} className="rounded bg-crm-primary px-3 py-1.5 text-[10px] font-bold text-crm-on-primary disabled:opacity-40">
            {busy ? "Working…" : "Send deposit invoice"}
          </button>
        )}
        {canWaive && (
          <button type="button" disabled={busy} onClick={() => void waive()} className="rounded border border-crm-hairline px-3 py-1.5 text-[10px] font-bold text-crm-ink disabled:opacity-40">
            Waive for this job
          </button>
        )}
      </div>
    </div>
  );
}

// Lets Admin/Assistant Admin log or close out hours for a technician who
// forgot to (onsite emergency, phone handed off, etc.) without the hours
// landing on whoever is doing the paperwork instead of the assigned tech.
// The server enforces this: technicianUid on the entry is always the chosen
// technician's, and who actually submitted it is recorded separately.
function AdminLogHoursPanel({ job, technicianOptions, onCompleted }: { job: LiveJob; technicianOptions: Technician[]; onCompleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [contractorId, setContractorId] = useState(technicianOptions[0]?.id || "");
  // Default to the job's own scheduled date, not today -- if the job already
  // has an entry (the normal case: a tech logged progress, this panel is just
  // closing it out), that's the date it's filed under. Defaulting to today
  // instead silently created a second, duplicate entry for a day nobody
  // actually worked (this happened in production).
  const [date, setDate] = useState(() => job.schedule?.date || job.targetCompletion || new Date().toISOString().slice(0, 10));
  const [clockIn, setClockIn] = useState("07:00");
  const [clockOut, setClockOut] = useState("15:30");
  const [breakMinutes, setBreakMinutes] = useState("30");
  const [notes, setNotes] = useState("");
  const [markComplete, setMarkComplete] = useState(false);
  const [keepInternal, setKeepInternal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!technicianOptions.length || job.status === "voided") return null;
  const totalHours = (() => {
    const [inH, inM] = clockIn.split(":").map(Number);
    const [outH, outM] = clockOut.split(":").map(Number);
    const raw = (outH * 60 + outM - (inH * 60 + inM)) / 60;
    return Math.max(0, raw - Number(breakMinutes || 0) / 60).toFixed(2);
  })();
  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      const technicianName = technicianOptions.find((tech) => tech.id === contractorId)?.name || contractorId;
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/portal/time-clock", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: "submit_manual_log",
          onBehalfOfContractorId: contractorId,
          jobId: job.id,
          jobSite: job.name,
          address: job.address,
          date,
          clockIn,
          clockOut,
          breakMinutes: Number(breakMinutes || 0),
          totalHours,
          notes: notes.trim(),
          customerHidden: keepInternal,
          completionIntent: markComplete ? "final" : "progress",
          ...(markComplete ? { signatureExceptionReason: "other", signatureExceptionNotes: "Logged administratively by staff on the technician's behalf; see audit trail." } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not log hours.");
      await recordAudit("hours-logged-on-behalf", "job", job.id, `Logged ${totalHours} hr for ${technicianName} on ${job.workOrderNumber || job.id}${markComplete ? " and marked it complete" : ""}`, { onBehalfOfContractorId: contractorId, totalHours, markComplete });
      // Marking the job complete happens server-side, outside this modal's own
      // form state -- the Job Details form's "Status" field was captured when
      // the modal opened and has no idea this just changed. Leaving the modal
      // open risks a later "Save job" silently reverting the job back to its
      // old status with stale data (this already happened once in production).
      // Closing it forces a fresh reopen instead.
      if (markComplete) { onCompleted(); return; }
      setOpen(false);
      setNotes("");
      setKeepInternal(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not log hours.");
    } finally {
      setSaving(false);
    }
  };
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 rounded border border-crm-hairline px-3 py-2 text-[10px] font-bold text-crm-body hover:bg-crm-surface-soft"
      >
        Log hours for a technician…
      </button>
    );
  }
  return (
    <div className="mt-4 rounded border border-crm-hairline bg-crm-surface-soft p-4">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-wider text-crm-muted">Log hours on behalf of a technician</p>
        <button type="button" onClick={() => setOpen(false)} className="text-[10px] text-crm-muted">Cancel</button>
      </div>
      <p className="mt-1 text-[10px] text-crm-muted">
        For when staff closes a job out for a tech who couldn't. Hours are credited to the technician you pick below, not to you; the audit trail records that you logged it.
      </p>
      <p className="mt-1 text-[10px] text-crm-warning">
        If this job already has hours logged, keep the same date below to update that entry — a different date creates a second, separate one.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-[10px] font-semibold text-crm-body">
          Technician
          <select value={contractorId} onChange={(e) => setContractorId(e.target.value)} className="rounded border border-crm-hairline bg-crm-canvas px-2 py-2 text-xs">
            {technicianOptions.map((tech) => <option key={tech.id} value={tech.id}>{tech.name || tech.id}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[10px] font-semibold text-crm-body">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded border border-crm-hairline bg-crm-canvas px-2 py-2 text-xs" />
        </label>
        <div className="grid gap-1 text-[10px] font-semibold text-crm-body">
          Clock in
          <TimeSelect label="Clock in" value={clockIn} onChange={setClockIn} className="min-w-0 rounded border border-crm-hairline bg-crm-canvas px-1.5 py-2 text-xs" />
        </div>
        <div className="grid gap-1 text-[10px] font-semibold text-crm-body">
          Clock out
          <TimeSelect label="Clock out" value={clockOut} onChange={setClockOut} className="min-w-0 rounded border border-crm-hairline bg-crm-canvas px-1.5 py-2 text-xs" />
        </div>
        <label className="grid gap-1 text-[10px] font-semibold text-crm-body">
          Break (minutes)
          <input type="number" min="0" value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} className="rounded border border-crm-hairline bg-crm-canvas px-2 py-2 text-xs" />
        </label>
        <div className="grid gap-1 text-[10px] font-semibold text-crm-body">
          Total hours
          <p className="rounded border border-crm-hairline bg-crm-canvas px-2 py-2 text-xs">{totalHours}</p>
        </div>
      </div>
      <label className="mt-2 grid gap-1 text-[10px] font-semibold text-crm-body">
        Notes (the customer sees these in the client portal)
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="rounded border border-crm-hairline bg-crm-canvas p-2 text-xs" />
      </label>
      <label className="mt-2 flex items-center gap-2 text-[10px] font-semibold text-crm-body">
        <input type="checkbox" checked={keepInternal} onChange={(e) => setKeepInternal(e.target.checked)} />
        Keep these notes internal (don't show the customer)
      </label>
      <label className="mt-2 flex items-center gap-2 text-[10px] font-semibold text-crm-body">
        <input type="checkbox" checked={markComplete} onChange={(e) => setMarkComplete(e.target.checked)} />
        Also mark this job complete
      </label>
      {error && <p className="mt-2 text-[10px] font-bold text-crm-error">{error}</p>}
      <button
        type="button"
        disabled={saving}
        onClick={submit}
        className="mt-3 rounded bg-crm-primary px-4 py-2 text-[10px] font-bold text-crm-on-primary hover:bg-crm-primary-active disabled:opacity-40"
      >
        {saving ? "Saving…" : "Log hours"}
      </button>
    </div>
  );
}

function JobDetailModal({
  job,
  customers,
  technicians,
  assignableTechnicians,
  timeEntries,
  onClose,
  onPreview,
  canMessage,
  canSendClientVisible,
  depositInvoices,
  canBill,
  canWaive,
  canLogHours,
  onOpenProfit,
}: {
  onOpenProfit?: () => void;
  job: LiveJob;
  customers: LiveCustomer[];
  technicians: Technician[];
  assignableTechnicians: Technician[];
  timeEntries: BillingTimeEntry[];
  onClose: () => void;
  onPreview: (job: LiveJob) => void;
  canMessage: boolean;
  canSendClientVisible: boolean;
  depositInvoices: LiveInvoice[];
  canBill: boolean;
  canWaive: boolean;
  canLogHours: boolean;
}) {
  const [form, setForm] = useState({
    name: job.name || "",
    customer: job.vendorName || "",
    address: job.address || "",
    status: job.status || "New",
    notes: job.notes || "",
    quotedValue: String(job.quotedValue || ""),
    hourlyRate: String(job.hourlyRate || ""),
    customerBillRate: String(job.customerBillRate || ""),
    customerNightBillRate: String(job.customerNightBillRate || ""),
    estimatedHours: String(job.estimatedHours || ""),
    workOrderNumber: job.workOrderNumber || "",
    clientReference: job.clientReference || "",
    clientProjectManager: job.clientProjectManager || "",
    workOrderTemplate: job.workOrderTemplate || "general",
    travelRate: String(job.travelRate ?? ""),
    technicianLeadId: job.technicianLeadId || "",
    siteContact: job.siteContact || "",
    targetCompletion: job.targetCompletion || "",
    signatureRequired: job.signatureRequired ?? false,
  });
  // The status the form was opened with. If the dropdown is never touched,
  // save() re-reads the live status instead of blindly writing this back --
  // otherwise a completion that happened elsewhere while this modal sat open
  // (e.g. "Log hours for a technician...", or a technician completing it
  // live) gets silently reverted to whatever was stale on open. This already
  // happened once in production.
  const [initialStatus] = useState(job.status || "New");
  const [materials, setMaterials] = useState(
    job.equipment?.length
      ? job.equipment.map((item) => ({
          ...item,
          description: item.description,
          quantity: item.quantity || "1",
          unitPrice: String(item.unitPrice || ""),
        }))
      : [{ description: "", quantity: "1", unitPrice: "" }],
  );
  const [tasks, setTasks] = useState(
    job.scopeTasks?.length ? job.scopeTasks : [""],
  );
  const [qaChecklist, setQaChecklist] = useState(
    job.qaChecklist?.length ? job.qaChecklist : [""],
  );
  const [assignedTechIds, setAssignedTechIds] = useState<string[]>(
    job.assignedTechIds?.length ? job.assignedTechIds : ["ALL"],
  );
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const materialCost = materials.reduce(
    (sum, item) =>
      sum + Number(item.quantity || 0) * Number(item.unitPrice || 0),
    0,
  );
  const recordedHours = laborSummary(timeEntries);
  // Labor cost from what each time entry actually paid (its own rate), not
  // today's rate on the job form, so editing the job can't rewrite history.
  const laborCost = timeEntries
    .filter((entry) => entry.status !== "voided" && entry.status !== "rejected")
    .reduce((sum, entry) => sum + getEntryTotals(entry).labor, 0);
  const quoted = Number(form.quotedValue || 0);
  const margin = quoted
    ? Math.round(((quoted - laborCost - materialCost) / quoted) * 100)
    : 0;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const selectedCustomer = customerFor({ vendorName: form.customer }, customers);
    if (!selectedCustomer) { alert('Select an existing CRM customer before saving this job.'); return; }
    if (!assignedTechIds.includes("ALL") && assignedTechIds.length === 0) {
      alert('Assign at least one technician, or choose anyone.');
      return;
    }
    setSaving(true);
    try {
      // If the admin never touched the Status dropdown, don't blindly write
      // back whatever it was when the modal opened -- re-check what the job's
      // status actually is right now, in case it changed elsewhere (a
      // technician completing it, or an admin logging hours on their behalf)
      // while this modal sat open. Only a deliberate change to the dropdown
      // itself should ever overwrite status.
      // The live document is also the base for the save, so fields written
      // elsewhere while the modal was open (e.g. reviewRequest from the
      // "Request review" button) are kept instead of being overwritten.
      const liveJob = await getDoc(doc(db, "jobs", job.id));
      const liveData = liveJob.data() || {};
      let statusToSave = form.status;
      if (form.status === initialStatus) {
        statusToSave = liveData.status || form.status;
      }
      const equipment = materials
        .filter((x) => x.description.trim())
        .map((x) => ({
          ...x,
          description: x.description.trim(),
          quantity: x.quantity,
          unitPrice: Number(x.unitPrice || 0),
        }));
      const uploaded = await Promise.all(
        newFiles.map(async (file) => {
          const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
          const fileRef = ref(storage, `work-order-documents/${job.id}/${Date.now()}-${safeName}`);
          await uploadBytes(fileRef, file, { contentType: file.type || "application/octet-stream" });
          return {
            name: file.name,
            url: await getDownloadURL(fileRef),
            size: file.size,
            contentType: file.type || "Document",
            uploadedAt: new Date().toISOString(),
          };
        }),
      );
      await saveJob(
        {
          id: job.id,
          name: form.name.trim(),
          vendorName: form.customer.trim(),
          customerId: selectedCustomer.id,
          address: form.address.trim(),
          status: statusToSave,
          notes: form.notes.trim(),
          quotedValue: quoted,
          hourlyRate: Number(form.hourlyRate || 0),
          customerBillRate: Number(form.customerBillRate || 0),
          customerNightBillRate: Number(form.customerNightBillRate || 0),
          workOrderNumber: form.workOrderNumber.trim(),
          clientReference: form.clientReference.trim(),
          clientProjectManager: form.clientProjectManager.trim(),
          workOrderTemplate: form.workOrderTemplate,
          travelRate: Number(form.travelRate || 0),
          technicianLeadId: form.technicianLeadId,
          siteContact: form.siteContact.trim(),
          targetCompletion: form.targetCompletion,
          signatureRequired: form.signatureRequired,
          equipment,
          scopeTasks: tasks.map((x) => x.trim()).filter(Boolean),
          qaChecklist: qaChecklist.map((x) => x.trim()).filter(Boolean),
          assignedTechIds,
          attachments: [...(job.attachments || []), ...uploaded],
        },
        { ...(job as unknown as Record<string, unknown>), ...liveData },
      );
      // estimatedHours/estimatedCost/margin are CRM-only computed fields, not
      // part of buildJobRecord's shared schema, so they're merged separately.
      await updateDoc(doc(db, "jobs", job.id), {
        estimatedHours: Number(form.estimatedHours || 0),
        estimatedCost: laborCost + materialCost,
        margin,
      });
      await recordAudit("updated", "job", job.id, `Updated job ${job.workOrderNumber || job.id}`, { status: statusToSave, margin });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  const voidWorkOrder = async () => {
    const reason = window.prompt("Reason for voiding this work order?");
    if (!reason?.trim()) return;
    setVoiding(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/portal/time-clock", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "void_job", jobId: job.id, reason: reason.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not void this work order.");
      await recordAudit("voided", "job", job.id, `Voided job ${job.workOrderNumber || job.id}`, { reason: reason.trim() });
      onClose();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not void this work order.");
    } finally {
      setVoiding(false);
    }
  };
  const deleteWorkOrder = async () => {
    const label = job.workOrderNumber || job.id;
    if (!window.confirm(`Permanently delete ${label}${job.name ? ` (${job.name})` : ""}? This also removes its appointments, messages and activity, and cannot be undone.`)) return;
    setVoiding(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/admin/client-portal?action=delete-job", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jobId: job.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not delete this work order.");
      await recordAudit("deleted", "job", job.id, `Deleted job ${label}`, { removed: data.removed });
      onClose();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not delete this work order.");
    } finally {
      setVoiding(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <form
        onSubmit={save}
        className="h-full w-full max-w-2xl overflow-y-auto bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between border-b border-crm-hairline-soft pb-5">
          <div>
            <p className="font-mono text-[9px] text-crm-ink">
              {job.workOrderNumber || job.id}
            </p>
            <h2 className="mt-1 crm-display-sm">Job details</h2>
            {onOpenProfit && job.status !== "voided" && (
              <button type="button" onClick={onOpenProfit} className="mr-3 mt-1 text-[10px] font-bold text-crm-ink underline">
                Profit and costs
              </button>
            )}
            {job.status !== "voided" && (
              <button type="button" onClick={() => onPreview(job)} className="mt-1 text-[10px] font-bold text-crm-ink underline">
                Preview technician view
              </button>
            )}
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <DepositBanner job={job} customer={customerFor(job, customers) as LiveCustomer | undefined} invoices={depositInvoices} canBill={canBill} canWaive={canWaive} />
        {canBill && <ReviewRequestPanel job={job} customer={customerFor(job, customers) as LiveCustomer | undefined} />}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Field
            label="Job name"
            value={form.name}
            onChange={(v) => setForm({ ...form, name: v })}
            required
          />
          <label className="text-xs">Customer<select required value={form.customer} onChange={(event) => {
            const name = event.target.value;
            const rates = customers.find((c) => c.name === name)?.rateAgreement;
            setForm((current) => ({
              ...current,
              customer: name,
              // Only auto-fill from the customer's agreed rates when this job
              // doesn't already have rates set (new job, or an unrelated
              // customer change) -- never clobber a rate an admin already typed.
              customerBillRate: rates && !current.customerBillRate ? String(rates.standardRate) : current.customerBillRate,
              customerNightBillRate: rates && !current.customerNightBillRate ? String(rates.nightRate) : current.customerNightBillRate,
            }));
          }} className="mt-1 w-full rounded border p-2"><option value="">Select customer</option>{customers.map((customer) => <option key={customer.id} value={customer.name}>{customer.name}</option>)}</select></label>
          <div className="sm:col-span-2">
            <Field
              label="Site address"
              value={form.address}
              onChange={(v) => setForm({ ...form, address: v })}
            />
          </div>
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Status
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              {[
                "New",
                "Scheduled",
                "In Progress",
                "On Hold",
                "Field Complete",
                "Ready to Invoice",
                "Complete",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <Field
            label="Quoted value"
            value={form.quotedValue}
            onChange={(v) => setForm({ ...form, quotedValue: v })}
            type="number"
          />
          <Field
            label="Hourly cost (paid to tech)"
            value={form.hourlyRate}
            onChange={(v) => setForm({ ...form, hourlyRate: v })}
            type="number"
          />
          <Field
            label="Customer bill rate (per hour, standard 7am-5pm)"
            value={form.customerBillRate}
            onChange={(v) => setForm({ ...form, customerBillRate: v })}
            type="number"
          />
          <Field
            label="Customer night bill rate (per hour, after 5pm/before 7am)"
            value={form.customerNightBillRate}
            onChange={(v) => setForm({ ...form, customerNightBillRate: v })}
            type="number"
          />
          <Field
            label="Estimated labor hours"
            value={form.estimatedHours}
            onChange={(v) => setForm({ ...form, estimatedHours: v })}
            type="number"
          />
          <Field
            label="Work order number"
            value={form.workOrderNumber}
            onChange={(v) => setForm({ ...form, workOrderNumber: v })}
          />
          <Field
            label="Client PO / project reference #"
            value={form.clientReference}
            onChange={(v) => setForm({ ...form, clientReference: v })}
          />
          <Field
            label="Client project manager"
            value={form.clientProjectManager}
            onChange={(v) => setForm({ ...form, clientProjectManager: v })}
          />
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Work order template
            <select
              value={form.workOrderTemplate}
              onChange={(e) => setForm({ ...form, workOrderTemplate: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              {["general", "nextivity", "security", "low-voltage", "network"].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          <Field
            label="Travel rate ($/hr)"
            value={form.travelRate}
            onChange={(v) => setForm({ ...form, travelRate: v })}
            type="number"
          />
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Technician lead
            <select
              value={form.technicianLeadId}
              onChange={(e) => setForm({ ...form, technicianLeadId: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              <option value="">Unassigned</option>
              {assignableTechnicians
                .filter((tech) => assignedTechIds.includes("ALL") || assignedTechIds.includes(tech.id))
                .map((tech) => (
                  <option key={tech.id} value={tech.id}>{tech.name || tech.companyName || tech.id}</option>
                ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <label className="text-[9px] font-bold uppercase text-crm-muted">Assign technicians</label>
            <div className="mt-1.5 max-h-40 divide-y divide-crm-hairline-soft overflow-y-auto rounded border border-crm-hairline">
              <label className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-crm-warning cursor-pointer hover:bg-crm-surface-soft">
                <input
                  type="checkbox"
                  checked={assignedTechIds.includes("ALL")}
                  onChange={(e) => setAssignedTechIds(e.target.checked ? ["ALL"] : [])}
                />
                Anyone (all technicians)
              </label>
              {assignableTechnicians.map((tech) => (
                <label key={tech.id} className="flex items-center gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-crm-surface-soft">
                  <input
                    type="checkbox"
                    checked={!assignedTechIds.includes("ALL") && assignedTechIds.includes(tech.id)}
                    disabled={assignedTechIds.includes("ALL")}
                    onChange={(e) =>
                      setAssignedTechIds((current) => {
                        const withoutAll = current.filter((id) => id !== "ALL");
                        return e.target.checked ? [...withoutAll, tech.id] : withoutAll.filter((id) => id !== tech.id);
                      })
                    }
                    className="disabled:opacity-40"
                  />
                  <span>{tech.name || tech.companyName || tech.id}</span>
                </label>
              ))}
            </div>
            {!assignedTechIds.includes("ALL") && assignedTechIds.length === 0 && (
              <p className="mt-1 text-[10px] text-crm-error">Select at least one technician or choose anyone.</p>
            )}
          </div>
          <Field
            label="Site contact"
            value={form.siteContact}
            onChange={(v) => setForm({ ...form, siteContact: v })}
          />
          <Field
            label="Target completion"
            value={form.targetCompletion}
            onChange={(v) => setForm({ ...form, targetCompletion: v })}
            type="date"
          />
          <label className="flex items-center gap-2 text-[9px] font-bold uppercase text-crm-muted">
            <input
              type="checkbox"
              checked={form.signatureRequired}
              onChange={(e) => setForm({ ...form, signatureRequired: e.target.checked })}
            />
            Signature required before completion
          </label>
          <div className="rounded border p-3 text-xs"><strong>Timecard labor hours</strong><p>{recordedHours.approved.toFixed(2)} approved · {recordedHours.pending.toFixed(2)} pending</p><a className="text-crm-success underline" href="/crm">Review timecards</a></div>
          <label className="sm:col-span-2 text-[9px] font-bold uppercase text-crm-muted">
            Job and site notes
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={4}
              className="mt-1.5 w-full rounded border border-crm-hairline p-3 text-xs outline-none focus:border-crm-ink"
            />
          </label>
        </div>
        <div className="mt-6">
          <div className="flex justify-between">
            <h3 className="text-[10px] font-bold uppercase text-crm-muted">
              Materials & equipment
            </h3>
            <button
              type="button"
              onClick={() =>
                setMaterials([
                  ...materials,
                  { description: "", quantity: "1", unitPrice: "" },
                ])
              }
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add material
            </button>
          </div>
          {materials.map((item, index) => (
            <div
              key={index}
              className="mt-2 grid grid-cols-[1fr_70px_100px_24px] gap-2"
            >
              <input
                value={item.description}
                onChange={(e) =>
                  setMaterials(
                    materials.map((x, i) =>
                      i === index ? { ...x, description: e.target.value } : x,
                    ),
                  )
                }
                placeholder="Description"
                className="rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <input
                value={item.quantity}
                onChange={(e) =>
                  setMaterials(
                    materials.map((x, i) =>
                      i === index ? { ...x, quantity: e.target.value } : x,
                    ),
                  )
                }
                placeholder="Qty"
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <input
                type="number"
                value={item.unitPrice}
                onChange={(e) =>
                  setMaterials(
                    materials.map((x, i) =>
                      i === index ? { ...x, unitPrice: e.target.value } : x,
                    ),
                  )
                }
                placeholder="Unit cost"
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  setMaterials(materials.filter((_, i) => i !== index))
                }
                className="text-crm-error"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-6">
          <div className="flex justify-between">
            <h3 className="text-[10px] font-bold uppercase text-crm-muted">
              Scope tasks
            </h3>
            <button
              type="button"
              onClick={() => setTasks([...tasks, ""])}
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add task
            </button>
          </div>
          {tasks.map((task, index) => (
            <div key={index} className="mt-2 flex gap-2">
              <input
                value={task}
                onChange={(e) =>
                  setTasks(
                    tasks.map((x, i) => (i === index ? e.target.value : x)),
                  )
                }
                placeholder="Installation step or deliverable"
                className="flex-1 rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={() => setTasks(tasks.filter((_, i) => i !== index))}
                className="text-crm-error"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-6">
          <div className="flex justify-between">
            <h3 className="text-[10px] font-bold uppercase text-crm-muted">
              QA checklist
            </h3>
            <button
              type="button"
              onClick={() => setQaChecklist([...qaChecklist, ""])}
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add checklist item
            </button>
          </div>
          {qaChecklist.map((item, index) => (
            <div key={index} className="mt-2 flex gap-2">
              <input
                value={item}
                onChange={(e) =>
                  setQaChecklist(
                    qaChecklist.map((x, i) => (i === index ? e.target.value : x)),
                  )
                }
                placeholder="Completion verification step"
                className="flex-1 rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={() => setQaChecklist(qaChecklist.filter((_, i) => i !== index))}
                className="text-crm-error"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-6">
          <h3 className="text-[10px] font-bold uppercase text-crm-muted">SOW and work order documents</h3>
          {job.attachments?.length ? (
            <ul className="mt-2 space-y-1">
              {job.attachments.map((file, index) => (
                <li key={index} className="text-xs">
                  <JobFileLink jobId={job.id} index={index} file={file} className="text-crm-ink underline">
                    📎 {file.name}
                  </JobFileLink>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[10px] text-crm-muted">No documents uploaded yet.</p>
          )}
          <input
            type="file"
            multiple
            onChange={(e) => setNewFiles(Array.from(e.target.files ?? []))}
            className="mt-2 w-full text-xs"
          />
          <p className="mt-1 text-[10px] text-crm-muted">PDF, Word, text, or image files. Uploads become available to signed-in technicians.</p>
        </div>
        <div className="mt-6 grid grid-cols-3 gap-3 rounded bg-crm-surface-soft p-4 text-center">
          <div>
            <p className="text-[9px] uppercase text-crm-muted">Labor cost</p>
            <b className="text-sm">${laborCost.toLocaleString()}</b>
          </div>
          <div>
            <p className="text-[9px] uppercase text-crm-muted">Material cost</p>
            <b className="text-sm">${materialCost.toLocaleString()}</b>
          </div>
          <div>
            <p className="text-[9px] uppercase text-crm-muted">Est. margin</p>
            <b
              className={
                margin >= 30
                  ? "text-sm text-crm-success"
                  : "text-sm text-crm-warning"
              }
            >
              {margin}%
            </b>
          </div>
        </div>
        {canLogHours && (
          <AdminLogHoursPanel
            job={job}
            technicianOptions={technicians.filter(
              (tech) => job.assignedTechIds?.includes(tech.id) || job.assignedTechId === tech.id || job.technicianLeadId === tech.id,
            )}
            onCompleted={onClose}
          />
        )}
        {canMessage && (
          <div className="mt-6">
            <CrmJobMessagesPanel jobId={job.id} canSendClientVisible={canSendClientVisible} />
          </div>
        )}
        <div className="sticky bottom-0 mt-6 flex items-center justify-between gap-2 border-t border-crm-hairline-soft bg-crm-canvas py-4">
          <div className="flex items-center gap-2">
            {job.status !== "voided" ? (
              <button
                type="button"
                disabled={voiding}
                onClick={voidWorkOrder}
                className="rounded border border-crm-error/30 px-4 py-2 text-xs font-bold text-crm-error disabled:opacity-40"
              >
                {voiding ? "Working…" : "Void work order"}
              </button>
            ) : (
              <span className="text-[10px] font-bold uppercase text-crm-muted">Voided</span>
            )}
            <button
              type="button"
              disabled={voiding}
              onClick={deleteWorkOrder}
              className="rounded bg-crm-error px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
            >
              Delete
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border px-4 py-2 text-xs"
            >
              Cancel
            </button>
            <button
              disabled={saving}
              className="rounded bg-crm-primary hover:bg-crm-primary-active px-5 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save job"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function InvoicesView({
  invoices,
  jobs,
  timeEntries,
  onCreate,
  onPayment,
}: {
  invoices: LiveInvoice[];
  jobs: LiveJob[];
  timeEntries: BillingTimeEntry[];
  onCreate: (job: LiveJob) => void;
  onPayment: (invoice: LiveInvoice) => void;
}) {
  const demo = useContext(DispatchDemoContext);
  const invoicedJobs = new Set(
    invoices.filter((invoice) => invoice.type !== "deposit").map((invoice) => invoice.jobId).filter(Boolean),
  );
  const [earlyBilling, setEarlyBilling] = useState(false);
  const billingReadyJobs = jobs.filter((job) => job.status === "Ready to Invoice" && !invoicedJobs.has(job.id));
  const overrideJobs = jobs.filter((job) => job.status !== "Ready to Invoice" && !invoicedJobs.has(job.id));
  const candidates = earlyBilling ? [...billingReadyJobs, ...overrideJobs] : billingReadyJobs;
  // Completed jobs that can't reach "Ready to Invoice" yet because a technician
  // entry still needs approval in Timecard Approval -- otherwise they just vanish.
  const waitingOnApproval = jobs.flatMap((job) => {
    if (invoicedJobs.has(job.id)) return [];
    if (!["complete", "completed", "field complete"].includes((job.status || "").toLowerCase())) return [];
    const pending = timeEntries.filter((entry) => {
      if (entry.jobId !== job.id || entry.status === "voided") return false;
      const lines: Array<[boolean, string | undefined]> = [
        [Number(entry.totalHours || 0) > 0, entry.laborStatus],
        [Number(entry.suppliesCost || 0) > 0, entry.suppliesStatus],
        [Number(entry.travelCost || 0) > 0, entry.travelStatus],
      ];
      return lines.some(([active, status]) => active && status !== "approved");
    });
    return pending.length ? [{ job, pending: pending.length }] : [];
  });
  const [syncing, setSyncing] = useState("");
  const [emailDoc, setEmailDoc] = useState<{ type: "invoice" | "quote"; id: string; label: string } | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [refreshingReadiness, setRefreshingReadiness] = useState(false);
  const [viewingInvoice, setViewingInvoice] = useState<LiveInvoice | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<LiveInvoice | null>(null);
  const [deletingId, setDeletingId] = useState("");
  const money = (value = 0) =>
    value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  // Company filter for the invoice list only; billing readiness above stays global.
  const [company, setCompany] = useState("");
  const companyOf = (invoice: LiveInvoice) => String(invoice.customer || "").trim() || "No customer";
  const companies = useMemo(() => {
    const counts = new Map<string, number>();
    for (const invoice of invoices) counts.set(companyOf(invoice), (counts.get(companyOf(invoice)) || 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [invoices]);
  const activeCompany = companies.some(([name]) => name === company) ? company : "";
  const visibleInvoices = activeCompany ? invoices.filter((invoice) => companyOf(invoice) === activeCompany) : invoices;
  const visibleBalance = visibleInvoices.reduce((sum, invoice) => sum + (invoice.status === "voided" ? 0 : Number(invoice.balance || 0)), 0);
  const isLocked = (invoice: LiveInvoice) => invoice.qboSync?.status === "synced" || Number(invoice.amountPaid || 0) > 0;
  const deleteInvoice = async (invoice: LiveInvoice) => {
    if (isLocked(invoice)) return;
    if (demo?.deleteInvoice) {
      demo.deleteInvoice(invoice.id);
      setViewingInvoice(null);
      return;
    }
    if (!confirm(`Delete invoice ${invoice.invoiceNumber || invoice.id}? This cannot be undone.`)) return;
    setDeletingId(invoice.id);
    try {
      await deleteDoc(doc(db, "invoices", invoice.id));
      if (invoice.jobId && invoice.type !== "deposit") {
        try {
          await updateDoc(doc(db, "jobs", invoice.jobId), { status: "Ready to Invoice", updatedAt: serverTimestamp() });
        } catch (error) {
          console.error("Could not revert job status after invoice delete:", error);
        }
      }
      await recordAudit("deleted", "invoice", invoice.id, `Deleted invoice ${invoice.invoiceNumber || invoice.id} for ${invoice.customer}`, { total: invoice.total, jobId: invoice.jobId || null });
      setViewingInvoice(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not delete this invoice.");
    } finally {
      setDeletingId("");
    }
  };
  const syncToQuickBooks = async (invoice: LiveInvoice) => {
    setSyncing(invoice.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch(
        "/api/admin/quickbooks/status?operation=sync-invoice",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ invoiceId: invoice.id }),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "QuickBooks synchronization failed.");
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "QuickBooks synchronization failed.",
      );
    } finally {
      setSyncing("");
    }
  };
  const reconcileInvoices = async () => {
    setReconciling(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch("/api/admin/quickbooks/status?operation=reconcile-invoices", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "QuickBooks reconciliation failed.");
      alert(`QuickBooks reconciliation complete: ${result.checked} checked, ${result.updated} balance${result.updated === 1 ? "" : "s"} changed, ${result.imported || 0} new invoice${result.imported === 1 ? "" : "s"} imported.`);
    } catch (error) { alert(error instanceof Error ? error.message : "QuickBooks reconciliation failed."); }
    finally { setReconciling(false); }
  };
  const refreshBillingReadiness = async () => {
    setRefreshingReadiness(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch('/api/portal/time-clock', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: 'refresh_billing_readiness' }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Billing readiness could not be refreshed.');
      alert(`Billing review complete: ${result.checked} jobs checked, ${result.ready} ready to invoice.`);
    } catch (error) { alert(error instanceof Error ? error.message : 'Billing readiness could not be refreshed.'); }
    finally { setRefreshingReadiness(false); }
  };
  const download = async (invoice: LiveInvoice) => {
    // Same generator as the PDF attached to the customer email.
    const { buildInvoicePdfDocument } = await import("../../api/_lib/invoice-pdf.js");
    const pdf = buildInvoicePdfDocument(invoice);
    pdf.save(`${invoice.invoiceNumber || "TechSavvy-Invoice"}.pdf`);
  };
  return (
    <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm">
      <header className="flex flex-col justify-between gap-3 border-b border-crm-hairline-soft p-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-sm font-bold">Invoices & payments</h2>
          <p className="text-[10px] text-crm-muted">
            Generate billing from job labor and materials, then track collection
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
        <button onClick={()=>void refreshBillingReadiness()} disabled={refreshingReadiness || Boolean(demo)} title={demo ? "Disabled in the demo" : undefined} className="rounded border border-crm-badge-violet/30 bg-crm-violet-soft-bg px-3 py-2 text-[9px] font-bold text-crm-badge-violet disabled:opacity-40">{refreshingReadiness ? 'Checking…' : 'Refresh billing readiness'}</button>
        <label className="flex items-center gap-2 rounded border border-crm-warning/30 bg-crm-warning-soft-bg px-3 py-2 text-[9px] font-bold text-crm-warning-soft-text"><input type="checkbox" checked={earlyBilling} onChange={(event)=>setEarlyBilling(event.target.checked)} className="accent-amber-500"/>Early billing override</label>
        <button onClick={() => void reconcileInvoices()} disabled={reconciling || Boolean(demo)} title={demo ? "Disabled in the demo" : undefined} className="rounded border border-crm-hairline bg-crm-surface-card px-3 py-2 text-[10px] font-bold text-crm-ink disabled:opacity-40">{reconciling ? "Reconciling…" : "Reconcile QuickBooks"}</button>
        <select
          defaultValue=""
          onChange={(e) => {
            const job = jobs.find((item) => item.id === e.target.value);
            if (job) onCreate(job);
            e.currentTarget.value = "";
          }}
          className="rounded bg-crm-primary hover:bg-crm-primary-active px-3 py-2 text-[10px] font-bold text-crm-on-primary"
        >
          <option value="" disabled>
            {candidates.length ? "Create invoice from billing-ready job" : earlyBilling ? "No uninvoiced jobs available" : "No billing-ready jobs"}
          </option>
          {candidates.map((job) => (
            <option key={job.id} value={job.id}>
              {job.workOrderNumber || job.id} · {job.vendorName || job.name}{job.status !== "Ready to Invoice" ? ` · OVERRIDE (${formatJobStatus(job.status)})` : ""}
            </option>
          ))}
        </select>
        </div>
      </header>
      {waitingOnApproval.length > 0 && (
        <div className="border-b border-crm-warning/30 bg-crm-warning-soft-bg p-3 text-[10px] text-crm-warning-soft-text">
          <p className="font-bold">{waitingOnApproval.length} completed job{waitingOnApproval.length === 1 ? " is" : "s are"} waiting on timecard approval before {waitingOnApproval.length === 1 ? "it" : "they"} can be invoiced</p>
          <ul className="mt-1 space-y-0.5">
            {waitingOnApproval.map(({ job, pending }) => (
              <li key={job.id}>{job.workOrderNumber || job.id} · {job.vendorName || job.name} · {pending} entr{pending === 1 ? "y" : "ies"} to approve</li>
            ))}
          </ul>
          <p className="mt-1">Approve them in Timecard Approval and the job moves here automatically. Or tick Early billing override to invoice now.</p>
        </div>
      )}
      {invoices.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-crm-hairline-soft px-4 py-2">
          <label className="flex items-center gap-2 text-[10px] text-crm-muted">
            Company
            <select
              value={activeCompany}
              onChange={(event) => setCompany(event.target.value)}
              className="h-8 max-w-[220px] rounded border border-crm-hairline bg-crm-canvas px-2 text-[11px] font-semibold text-crm-ink"
            >
              <option value="">All companies ({invoices.length})</option>
              {companies.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
          </label>
          <span className="text-[10px] text-crm-muted">
            {activeCompany ? `${visibleInvoices.length} of ${invoices.length} invoices` : `${invoices.length} invoices`} · {money(visibleBalance)} outstanding
          </span>
        </div>
      )}
      {invoices.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-left">
            <thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
              <tr>
                {[
                  "Invoice",
                  "Customer / Job",
                  "Issued / Due",
                  "Status",
                  "Total",
                  "Paid",
                  "Balance",
                  "Actions",
                ].map((h) => (
                  <th key={h} className="px-4 py-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-crm-hairline-soft">
              {visibleInvoices.map((invoice) => (
                <tr key={invoice.id} className="hover:bg-crm-surface-soft">
                  <td className="px-4 py-3 font-mono text-[10px] font-bold text-crm-ink">
                    {invoice.invoiceNumber || invoice.id}
                    {invoice.type === "deposit" && <span className="ml-2 rounded-full bg-crm-warning-soft-bg px-2 py-0.5 font-sans text-[8px] font-bold uppercase text-crm-warning-soft-text">Deposit{invoice.depositCredit?.status === "credit" ? " · credit" : invoice.depositCredit?.status === "applied" ? " · applied" : ""}</span>}
                    {invoice.qboSync?.lastReconciledAt && <span className="mt-1 block font-sans text-[8px] font-normal text-crm-muted">QB checked {new Date(invoice.qboSync.lastReconciledAt).toLocaleDateString()}</span>}
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-[10px] font-semibold">
                      {invoice.customer}
                    </p>
                    <p className="text-[9px] text-crm-muted">
                      {invoice.workOrderNumber}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-[9px]">
                    {invoice.issueDate}
                    <br />
                    <span className="text-crm-muted">
                      Due {invoice.dueDate}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-1 text-[9px] ${invoice.status === "Paid" ? "bg-crm-success-soft-bg text-crm-success-soft-text" : invoice.status === "Partially Paid" ? "bg-crm-accent-soft-bg text-crm-accent-soft-text" : invoice.status === "Overdue" ? "bg-crm-error-soft-bg text-crm-error-soft-text" : "bg-crm-warning-soft-bg text-crm-warning-soft-text"}`}
                    >
                      {invoice.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[10px] font-semibold">
                    {money(invoice.total)}
                  </td>
                  <td className="px-4 py-3 text-[10px] text-crm-success">
                    {money(invoice.amountPaid)}
                  </td>
                  <td className="px-4 py-3 text-[10px] font-bold">
                    {money(invoice.balance)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      <button
                        onClick={() => setViewingInvoice(invoice)}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                      >
                        View
                      </button>
                      <button
                        disabled={Boolean(demo)}
                        title={demo ? "Email is disabled in the demo" : undefined}
                        onClick={() =>
                          setEmailDoc({ type: "invoice", id: invoice.id, label: invoice.invoiceNumber || invoice.id })
                        }
                        className="rounded border border-crm-accent/30 bg-crm-accent-soft-bg px-2 py-1.5 text-[9px] font-bold text-crm-accent"
                      >
                        {invoice.customerDelivery?.status === "sent" ? "Resend" : "Email"}
                      </button>
                      <button
                        disabled={
                          Boolean(demo) || syncing === invoice.id ||
                          invoice.qboSync?.status === "synced"
                        }
                        onClick={() => void syncToQuickBooks(invoice)}
                        title={
                          invoice.qboSync?.error ||
                          "Export to QuickBooks Online"
                        }
                        className="rounded border border-crm-success/30 bg-crm-success-soft-bg px-2 py-1.5 text-[9px] font-bold text-crm-success disabled:opacity-50"
                      >
                        {invoice.qboSync?.status === "synced"
                          ? "QB synced"
                          : syncing === invoice.id
                            ? "Syncing…"
                            : "Sync QB"}
                      </button>
                      <button
                        onClick={() => void download(invoice)}
                        className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                      >
                        PDF
                      </button>
                      <button
                        disabled={invoice.balance <= 0}
                        onClick={() => onPayment(invoice)}
                        className="rounded bg-crm-primary px-2 py-1.5 text-[9px] font-bold text-crm-on-primary disabled:opacity-30"
                      >
                        Payment
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid min-h-64 place-items-center p-6 text-center">
          <div>
            <ReceiptText className="mx-auto h-8 w-8 text-crm-muted-soft" />
            <p className="mt-3 text-xs font-semibold">No invoices yet</p>
            <p className="mt-1 text-[10px] text-crm-muted">
              Choose a completed job above to generate the first invoice.
            </p>
          </div>
        </div>
      )}
      {viewingInvoice && (
        <InvoiceDetailModal
          invoice={viewingInvoice}
          locked={isLocked(viewingInvoice)}
          deleting={deletingId === viewingInvoice.id}
          onClose={() => setViewingInvoice(null)}
          onEdit={() => {
            setEditingInvoice(viewingInvoice);
            setViewingInvoice(null);
          }}
          onDelete={() => void deleteInvoice(viewingInvoice)}
          demoMode={Boolean(demo)}
        />
      )}
      {editingInvoice && (
        <InvoiceEditModal invoice={editingInvoice} onClose={() => setEditingInvoice(null)} />
      )}
      {emailDoc && (
        <DocumentEmailModal
          type={emailDoc.type}
          documentId={emailDoc.id}
          label={emailDoc.label}
          onClose={() => setEmailDoc(null)}
        />
      )}
    </section>
  );
}

function InvoiceDetailModal({
  invoice,
  locked,
  deleting,
  onClose,
  onEdit,
  onDelete,
  demoMode = false,
}: {
  demoMode?: boolean;
  invoice: LiveInvoice;
  locked: boolean;
  deleting: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const money = (value = 0) =>
    value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas shadow-2xl">
        <div className="flex items-start justify-between border-b border-crm-hairline-soft p-6">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">{invoice.invoiceNumber || invoice.id}</p>
            <h2 className="crm-display-sm">{invoice.customer}</h2>
            <p className="mt-1 text-xs text-crm-muted">
              {invoice.site || "Address on file"}{invoice.workOrderNumber ? ` · ${invoice.workOrderNumber}` : ""}
            </p>
            {(invoice.clientReference || invoice.clientProjectManager) && (
              <p className="mt-1 text-[10px] text-crm-muted">
                {invoice.clientReference && <>Client ref: <strong className="text-crm-ink">{invoice.clientReference}</strong></>}
                {invoice.clientReference && invoice.clientProjectManager && " · "}
                {invoice.clientProjectManager && <>PM: <strong className="text-crm-ink">{invoice.clientProjectManager}</strong></>}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <span
              className={`rounded-full px-2.5 py-1 text-[9px] font-bold uppercase ${invoice.status === "Paid" ? "bg-crm-success-soft-bg text-crm-success-soft-text" : invoice.status === "Partially Paid" ? "bg-crm-accent-soft-bg text-crm-accent-soft-text" : invoice.status === "Overdue" ? "bg-crm-error-soft-bg text-crm-error-soft-text" : "bg-crm-warning-soft-bg text-crm-warning-soft-text"}`}
            >
              {invoice.status}
            </span>
            <span className="text-[10px] text-crm-muted">
              Issued {invoice.issueDate} · Due {invoice.dueDate}{invoice.serviceDate ? ` · Service ${invoice.serviceDate}` : ""}
            </span>
            {invoice.qboSync?.status === "synced" && (
              <span className="text-[10px] font-bold text-crm-success">Synced to QuickBooks</span>
            )}
            {invoice.customerDelivery?.status && (
              <span className="text-[10px] text-crm-muted">
                {invoice.customerDelivery.status === "sent" ? "Sent" : "Delivered"} to {invoice.customerDelivery.email}
              </span>
            )}
          </div>
          <p className="mb-2 text-[9px] font-bold uppercase text-crm-muted">Line items</p>
          <table className="w-full text-left text-xs">
            <thead className="text-[9px] uppercase text-crm-muted">
              <tr>
                <th className="pb-2">Description</th>
                <th className="pb-2 text-right">Qty</th>
                <th className="pb-2 text-right">Rate</th>
                <th className="pb-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-crm-hairline-soft">
              {invoice.lineItems.map((item, index) => (
                <tr key={index}>
                  <td className="py-2.5">{item.description}</td>
                  <td className="py-2.5 text-right">{item.quantity}</td>
                  <td className="py-2.5 text-right">{money(item.unitPrice)}</td>
                  <td className="py-2.5 text-right font-semibold">{money(item.quantity * item.unitPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 space-y-1.5 border-t border-crm-hairline pt-3 text-xs">
            <div className="flex justify-between text-crm-muted">
              <span>Subtotal</span>
              <span>{money(invoice.subtotal)}</span>
            </div>
            {Number(invoice.discount || 0) > 0 && (
              <div className="flex justify-between text-crm-muted">
                <span>Discount</span>
                <span>-{money(invoice.discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-crm-muted">
              <span>Tax ({invoice.taxRate}%)</span>
              <span>{money(invoice.tax)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-crm-muted">Total</span>
              <b className="crm-display-sm">{money(invoice.total)}</b>
            </div>
            <div className="flex justify-between text-crm-muted">
              <span>Paid</span>
              <span className="text-crm-success">{money(invoice.amountPaid)}</span>
            </div>
            <div className="flex justify-between font-bold">
              <span>Balance due</span>
              <span>{money(invoice.balance)}</span>
            </div>
          </div>
          {invoice.payments?.length ? (
            <div className="mt-6 border-t border-crm-hairline-soft pt-5">
              <p className="mb-2 text-[9px] font-bold uppercase text-crm-muted">Payment history</p>
              <ul className="space-y-1.5 text-xs text-crm-body">
                {invoice.payments.map((payment, index) => (
                  <li key={index} className="flex justify-between">
                    <span>{new Date(payment.receivedAt).toLocaleDateString()} · {payment.method}{payment.reference ? ` · ${payment.reference}` : ""}</span>
                    <span className="font-semibold">{money(payment.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-crm-hairline-soft p-4">
          <div className="flex gap-2">
            <button
              type="button"
              disabled={locked || demoMode}
              onClick={onEdit}
              title={demoMode ? "Editing is disabled in the demo" : locked ? "Synced or paid invoices can't be edited." : "Edit line items and terms"}
              className="rounded border border-crm-hairline px-4 py-2 text-xs font-bold disabled:opacity-40"
            >
              Edit
            </button>
            <button
              type="button"
              disabled={locked || deleting}
              onClick={onDelete}
              title={locked ? "Synced or paid invoices can't be deleted." : "Delete this invoice"}
              className="rounded border border-crm-error/30 px-4 py-2 text-xs font-bold text-crm-error disabled:opacity-40"
            >
              {deleting ? "Deleting…" : "Delete invoice"}
            </button>
          </div>
          <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-xs">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function InvoiceEditModal({ invoice, onClose }: { invoice: LiveInvoice; onClose: () => void }) {
  const [items, setItems] = useState(
    invoice.lineItems.map((item) => ({
      description: item.description,
      quantity: String(item.quantity),
      unitPrice: String(item.unitPrice),
      kind: item.kind || "service",
    })),
  );
  const [dates, setDates] = useState({ issueDate: invoice.issueDate, dueDate: invoice.dueDate });
  const [taxRate, setTaxRate] = useState(String(invoice.taxRate || 0));
  const [discount, setDiscount] = useState(String(invoice.discount || 0));
  const [paymentTerms, setPaymentTerms] = useState(invoice.paymentTerms || DEFAULT_PAYMENT_TERMS);
  const [customerMessage, setCustomerMessage] = useState(invoice.customerMessage || "");
  const [saving, setSaving] = useState(false);
  const subtotal = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0);
  const discountValue = Math.min(subtotal, Number(discount || 0));
  const tax = ((subtotal - discountValue) * Number(taxRate || 0)) / 100;
  const total = subtotal - discountValue + tax;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const balance = Math.max(0, total - Number(invoice.amountPaid || 0));
      await updateDoc(doc(db, "invoices", invoice.id), {
        lineItems: items
          .filter((item) => item.description.trim())
          .map((item) => ({
            description: item.description.trim(),
            quantity: Number(item.quantity),
            unitPrice: Number(item.unitPrice),
            kind: item.kind || "service",
          })),
        ...dates,
        taxRate: Number(taxRate || 0),
        discount: discountValue,
        tax,
        subtotal,
        total,
        balance,
        paymentTerms,
        customerMessage: customerMessage.trim(),
        status: balance <= 0 ? "Paid" : Number(invoice.amountPaid || 0) > 0 ? "Partially Paid" : "Open",
        updatedAt: serverTimestamp(),
      });
      await recordAudit("updated", "invoice", invoice.id, `Updated invoice ${invoice.invoiceNumber || invoice.id}`, { total });
      await syncJobPaidStatus(invoice.jobId);
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="font-mono text-[9px] text-crm-ink">{invoice.invoiceNumber || invoice.id}</p>
            <h2 className="mt-1 crm-display-sm">Edit invoice</h2>
            <p className="text-xs text-crm-muted">{invoice.customer}</p>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Field label="Issue date" type="date" value={dates.issueDate} onChange={(v) => setDates({ ...dates, issueDate: v })} required />
          <Field label="Due date" type="date" value={dates.dueDate} onChange={(v) => setDates({ ...dates, dueDate: v })} required />
        </div>
        <div className="mt-5">
          <div className="mb-2 flex justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">Line items</p>
            <button
              type="button"
              onClick={() => setItems([...items, { description: "", quantity: "1", unitPrice: "", kind: "service" }])}
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add item
            </button>
          </div>
          {items.map((item, index) => (
            <div key={index} className="mb-2 grid grid-cols-[1fr_70px_100px_24px] gap-2">
              <input
                required
                value={item.description}
                onChange={(e) => setItems(items.map((x, i) => (i === index ? { ...x, description: e.target.value } : x)))}
                placeholder="Labor or material"
                className="rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.quantity}
                onChange={(e) => setItems(items.map((x, i) => (i === index ? { ...x, quantity: e.target.value } : x)))}
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.unitPrice}
                onChange={(e) => setItems(items.map((x, i) => (i === index ? { ...x, unitPrice: e.target.value } : x)))}
                placeholder="$ each"
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <button
                type="button"
                disabled={items.length === 1}
                onClick={() => setItems(items.filter((_, i) => i !== index))}
                className="text-crm-error disabled:opacity-20"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Field label="Tax rate (%)" type="number" value={taxRate} onChange={setTaxRate} />
          <Field label="Discount ($)" type="number" value={discount} onChange={setDiscount} />
          <Field label="Payment terms" value={paymentTerms} onChange={setPaymentTerms} />
        </div>
        <label className="mt-3 block text-[9px] font-bold uppercase tracking-wider text-crm-muted">
          Customer message
          <textarea
            value={customerMessage}
            onChange={(e) => setCustomerMessage(e.target.value)}
            rows={2}
            className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs outline-none focus:border-crm-ink"
          />
        </label>
        <div className="mt-5 flex items-center justify-between border-t border-crm-hairline-soft pt-4">
          <span className="text-xs text-crm-muted">Invoice total</span>
          <b className="crm-display-sm">${total.toLocaleString()}</b>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded border px-4 py-2 text-xs">
            Cancel
          </button>
          <button
            disabled={saving || !items.some((i) => i.description.trim())}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}

function InvoiceModal({ job, timeEntries, customers, invoices, onClose }: { job: LiveJob; timeEntries: BillingTimeEntry[]; customers: LiveCustomer[]; invoices: LiveInvoice[]; onClose: () => void }) {
  const approvedEntries = timeEntries.filter((entry) => entry.active !== true && !['voided', 'rejected'].includes(entry.status || '') && (approvedLabor(entry) || entry.suppliesStatus === 'approved' || entry.travelStatus === 'approved'));
  const defaultItems: InvoiceLine[] = [];
  const invoiceCustomer = customerFor(job, customers) as LiveCustomer | undefined;
  // What the CUSTOMER is billed: the job's bill rate, else the customer's signed
  // rate agreement. Never job.hourlyRate -- that is what the technician is paid.
  const billRate = Number(job.customerBillRate) || Number(invoiceCustomer?.rateAgreement?.standardRate) || 0;
  // One line per calendar date worked, not per technician: the customer
  // sees headcount and hours, never who specifically worked. Billed at the
  // customer rate, which is deliberately a different number than what the
  // technician is paid (job.hourlyRate) -- never conflate the two here.
  // Night/weekend hours bill at the night rate and the agreement's minimum
  // applies per technician (see features/billing/laborLines.ts).
  const laborEntries = approvedEntries.filter(approvedLabor);
  buildLaborLines(laborEntries, {
    billRate,
    nightRate: Number(job.customerNightBillRate) || Number(invoiceCustomer?.rateAgreement?.nightRate) || 0,
    minimumHours: Number(invoiceCustomer?.rateAgreement?.minimumHours) || 0,
  }).forEach((line) => defaultItems.push(line));
  const laborDates = laborEntries.filter((entry) => Number(entry.totalHours || 0)).map((entry) => entry.date || "Unspecified date");
  approvedEntries.forEach((entry, index) => {
    if (entry.travelStatus === 'approved' && Number(entry.travelCost || 0) > 0) defaultItems.push({ description: `Approved travel${entry.technicianName ? ` · ${entry.technicianName}` : ` ${index + 1}`}`, quantity: 1, unitPrice: Number(entry.travelCost), kind: 'service' });
    if (entry.suppliesStatus === 'approved' && Number(entry.suppliesCost || 0) > 0) defaultItems.push({ description: `Approved field supplies${entry.technicianName ? ` · ${entry.technicianName}` : ` ${index + 1}`}`, quantity: 1, unitPrice: Number(entry.suppliesCost), kind: 'material' });
  });
  (job.equipment || []).filter((item) => item.providedBy !== 'client' && item.fulfillmentSource !== 'customer_shipped').forEach((item) =>
    defaultItems.push({
      description: item.description,
      quantity: Number(item.quantity || 1),
      unitPrice: item.unitPrice || 0,
      kind: "material",
    }),
  );
  if (!defaultItems.length)
    defaultItems.push({
      description: job.name || "Professional field services",
      quantity: 1,
      unitPrice: job.quotedValue || 0,
      kind: "service",
    });
  // Credits: this job's paid first-job deposit, then any credit on account
  // (e.g. a cancelled job's deposit). Shown as ordinary negative lines so the
  // admin can see, edit or remove them; capped so the invoice never goes below $0.
  const heldDeposit = invoices.find((invoice) => invoice.jobId === job.id && isDepositPaid(invoice) && (invoice.depositCredit?.status || "held") === "held");
  const depositPaidAmount = heldDeposit ? Number(heldDeposit.amountPaid ?? heldDeposit.total ?? 0) : 0;
  let creditRoom = defaultItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  if (heldDeposit) {
    const applied = creditToApply(depositPaidAmount, creditRoom);
    if (applied > 0) {
      defaultItems.push({ description: `Deposit applied (${heldDeposit.invoiceNumber || heldDeposit.id})`, quantity: 1, unitPrice: -applied, kind: "credit" });
      creditRoom -= applied;
    }
  }
  if (invoiceCustomer?.creditBalance) {
    const applied = creditToApply(invoiceCustomer.creditBalance, creditRoom);
    if (applied > 0) defaultItems.push({ description: "Credit on account applied", quantity: 1, unitPrice: -applied, kind: "credit" });
  }
  const [items, setItems] = useState(
    defaultItems.map((item) => ({
      ...item,
      quantity: String(item.quantity),
      unitPrice: String(item.unitPrice),
    })),
  );
  const today = localDate();
  const dueDefault = dueDateFor(localDate(), DEFAULT_PAYMENT_TERMS);
  // Some customers' AP departments require an explicit "date of service" on
  // the invoice, not just billing issue/due dates -- default to the earliest
  // approved labor date worked, falling back to the job's target completion.
  const earliestServiceDate = [...laborDates].sort()[0] || job.targetCompletion || today;
  const [dates, setDates] = useState({ issueDate: today, dueDate: dueDefault, serviceDate: earliestServiceDate });
  const [taxRate, setTaxRate] = useState("0");
  const [accounting, setAccounting] = useState({
    paymentTerms: DEFAULT_PAYMENT_TERMS,
    discount: "0",
    customerMessage: "Thank you for choosing TechSavvy.",
  });
  const [saving, setSaving] = useState(false);
  const subtotal = items.reduce(
    (sum, item) =>
      sum + Number(item.quantity || 0) * Number(item.unitPrice || 0),
    0,
  );
  const discount = Math.min(subtotal, Number(accounting.discount || 0));
  const tax = ((subtotal - discount) * Number(taxRate || 0)) / 100;
  const total = subtotal - discount + tax;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const invoiceNumber = `INV-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
      const created = await addDoc(collection(db, "invoices"), {
        invoiceNumber,
        jobId: job.id,
        customerId: job.customerId || null,
        workOrderNumber: job.workOrderNumber || job.id,
        clientReference: job.clientReference || "",
        clientProjectManager: job.clientProjectManager || "",
        customer: job.vendorName || "Customer",
        site: job.address || "",
        status: "Open",
        ...dates,
        lineItems: items
          .filter((item) => item.description.trim())
          .map((item) => ({
            description: item.description.trim(),
            quantity: Number(item.quantity),
            unitPrice: Number(item.unitPrice),
            kind: item.kind || "service",
          })),
        subtotal,
        discount,
        paymentTerms: accounting.paymentTerms,
        customerMessage: accounting.customerMessage.trim(),
        taxRate: Number(taxRate || 0),
        tax,
        total,
        amountPaid: 0,
        balance: total,
        payments: [],
        earlyBillingOverride: job.status !== 'Ready to Invoice',
        sourceTimeEntryIds: approvedEntries.map((entry)=>entry.id),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "jobs", job.id), {
        status: "Invoiced",
        invoiceCreatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Settle whatever credit ended up on the invoice (the admin may have
      // edited or removed the lines): the deposit is used first, any unused
      // part of it moves to the customer's credit, and credit on account is
      // drawn down by whatever the deposit didn't cover.
      const creditUsed = Math.round(-items.filter((item) => item.kind === "credit").reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) * 100) / 100;
      if (creditUsed > 0) {
        const fromDeposit = Math.min(creditUsed, depositPaidAmount);
        const depositLeftover = heldDeposit ? depositPaidAmount - fromDeposit : 0;
        const delta = Math.round((depositLeftover - (creditUsed - fromDeposit)) * 100) / 100;
        if (heldDeposit) await updateDoc(doc(db, "invoices", heldDeposit.id), { depositCredit: { status: "applied", appliedToInvoiceId: created.id }, updatedAt: serverTimestamp() });
        if (delta !== 0 && invoiceCustomer) await updateDoc(doc(db, "customers", invoiceCustomer.id), { creditBalance: increment(delta), updatedAt: serverTimestamp() });
      }
      await recordAudit("created", "invoice", created.id, `Created invoice ${invoiceNumber} for ${job.vendorName || "customer"}`, { jobId: job.id, total, ...(creditUsed > 0 ? { creditApplied: creditUsed } : {}) });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="font-mono text-[9px] text-crm-ink">
              {job.workOrderNumber || job.id}
            </p>
            <h2 className="mt-1 crm-display-sm">
              Generate invoice
            </h2>
            <p className="text-xs text-crm-muted">
              {job.vendorName} · {job.name}
            </p>
            {job.status !== 'Ready to Invoice' && <p className="mt-2 rounded border border-crm-warning/30 bg-crm-warning-soft-bg p-2 text-[10px] font-bold text-crm-warning-soft-text">Early billing override · current job status: {formatJobStatus(job.status)}</p>}
            {!billRate && <p className="mt-2 rounded border border-crm-error/30 bg-crm-error-soft-bg p-2 text-[10px] font-bold text-crm-error">No customer bill rate set on this job or in this customer's rate agreement —labor lines below are $0/hr. Set it on the job (Customer bill rate field) or edit the line items manually before saving.</p>}
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Field
            label="Issue date"
            value={dates.issueDate}
            onChange={(v) => setDates({ ...dates, issueDate: v })}
            type="date"
            required
          />
          <Field
            label="Due date"
            value={dates.dueDate}
            onChange={(v) => setDates({ ...dates, dueDate: v })}
            type="date"
            required
          />
          <Field
            label="Date of service"
            value={dates.serviceDate}
            onChange={(v) => setDates({ ...dates, serviceDate: v })}
            type="date"
          />
          {(job.clientReference || job.clientProjectManager) && (
            <div className="col-span-2 rounded border border-crm-hairline bg-crm-surface-soft p-3 text-[10px] text-crm-muted">
              {job.clientReference && <p><strong className="text-crm-ink">Client reference:</strong> {job.clientReference}</p>}
              {job.clientProjectManager && <p><strong className="text-crm-ink">Client PM:</strong> {job.clientProjectManager}</p>}
              <p className="mt-1">Carried onto this invoice automatically.</p>
            </div>
          )}
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Payment terms
            <select
              value={accounting.paymentTerms}
              onChange={(e) => {
                setAccounting({ ...accounting, paymentTerms: e.target.value });
                setDates((current) => ({ ...current, dueDate: dueDateFor(current.issueDate, e.target.value) }));
              }}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              {PAYMENT_TERM_OPTIONS.map(
                (term) => (
                  <option key={term}>{term}</option>
                ),
              )}
            </select>
          </label>
          <Field
            label="Discount amount"
            value={accounting.discount}
            onChange={(value) =>
              setAccounting({ ...accounting, discount: value })
            }
            type="number"
          />
          <label className="col-span-2 text-[9px] font-bold uppercase text-crm-muted">
            Customer message
            <textarea
              value={accounting.customerMessage}
              onChange={(e) =>
                setAccounting({
                  ...accounting,
                  customerMessage: e.target.value,
                })
              }
              rows={2}
              className="mt-1.5 w-full rounded border border-crm-hairline p-3 text-xs"
            />
          </label>
        </div>
        <div className="mt-5">
          <div className="flex justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">
              Invoice lines
            </p>
            <button
              type="button"
              onClick={() =>
                setItems([
                  ...items,
                  {
                    description: "",
                    quantity: "1",
                    unitPrice: "",
                    kind: "service",
                  },
                ])
              }
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add line
            </button>
          </div>
          {items.map((item, index) => (
            <div
              key={index}
              className="mt-2 grid grid-cols-[1fr_70px_100px_24px] gap-2"
            >
              <input
                required
                value={item.description}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, description: e.target.value } : x,
                    ),
                  )
                }
                className="rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.quantity}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, quantity: e.target.value } : x,
                    ),
                  )
                }
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <input
                type="number"
                // Only credit lines (deposit / credit on account) may be negative.
                min={item.kind === "credit" ? undefined : "0"}
                step=".01"
                value={item.unitPrice}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, unitPrice: e.target.value } : x,
                    ),
                  )
                }
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <button
                type="button"
                onClick={() => setItems(items.filter((_, i) => i !== index))}
                className="text-crm-error"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-5 ml-auto grid max-w-xs gap-2 border-t border-crm-hairline-soft pt-4 text-xs">
          <div className="flex justify-between">
            <span className="text-crm-muted">Subtotal</span>
            <b>${subtotal.toLocaleString()}</b>
          </div>
          <div className="flex justify-between">
            <span className="text-crm-muted">Discount</span>
            <b>-${discount.toLocaleString()}</b>
          </div>
          <label className="flex items-center justify-between text-crm-muted">
            Tax rate{" "}
            <span>
              <input
                type="number"
                min="0"
                step=".01"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                className="w-16 rounded border border-crm-hairline px-2 py-1 text-right text-crm-ink"
              />{" "}
              %
            </span>
          </label>
          <div className="flex justify-between text-base">
            <span>Total</span>
            <b>${total.toLocaleString()}</b>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={saving || total <= 0}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-5 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Creating…" : "Create invoice"}
          </button>
        </div>
      </form>
    </div>
  );
}

// After an invoice's balance changes, move its job between Invoiced and Paid
// (same rule the QuickBooks reconcile applies on the server).
async function syncJobPaidStatus(jobId?: string) {
  if (!jobId) return;
  try {
    const [jobSnap, invoiceSnap] = await Promise.all([
      getDoc(doc(db, "jobs", jobId)),
      getDocs(firestoreQuery(collection(db, "invoices"), where("jobId", "==", jobId))),
    ]);
    if (!jobSnap.exists()) return;
    const next = nextPaidStatus(jobSnap.data().status, invoiceSnap.docs.map((item) => item.data()));
    if (!next) return;
    await updateDoc(doc(db, "jobs", jobId), {
      status: next,
      ...(next === "Paid" ? { paidAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.error("Could not update the job's paid status", error);
  }
}

function PaymentModal({
  invoice,
  onClose,
}: {
  invoice: LiveInvoice;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    amount: String(invoice.balance),
    method: "ACH",
    reference: "",
  });
  const [saving, setSaving] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const amount = Math.min(Number(form.amount || 0), invoice.balance);
    if (amount <= 0) return;
    setSaving(true);
    try {
      const amountPaid = (invoice.amountPaid || 0) + amount;
      const balance = Math.max(0, invoice.total - amountPaid);
      await updateDoc(doc(db, "invoices", invoice.id), {
        amountPaid,
        balance,
        status: balance === 0 ? "Paid" : "Partially Paid",
        payments: arrayUnion({
          amount,
          method: form.method,
          reference: form.reference.trim(),
          receivedAt: new Date().toISOString(),
        }),
        updatedAt: serverTimestamp(),
      });
      // Paying a deposit never closes the job; the rule lives in nextPaidStatus().
      if (invoice.type !== "deposit") await syncJobPaidStatus(invoice.jobId);
      await recordAudit("payment-recorded", "invoice", invoice.id, `Recorded ${form.method} payment on ${invoice.invoiceNumber || invoice.id}`, { amount, balance, reference: form.reference.trim() });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
      <form
        onSubmit={save}
        className="w-full max-w-md rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="font-mono text-[9px] text-crm-ink">
              {invoice.invoiceNumber || invoice.id}
            </p>
            <h2 className="crm-display-sm">Record payment</h2>
            <p className="text-xs text-crm-muted">
              Balance: ${invoice.balance.toLocaleString()}
            </p>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 space-y-3">
          <Field
            label="Amount received"
            value={form.amount}
            onChange={(v) => setForm({ ...form, amount: v })}
            type="number"
            required
          />
          <label className="block text-[9px] font-bold uppercase text-crm-muted">
            Payment method
            <select
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              {["ACH", "Credit Card", "Check", "Cash", "Wire", "Other"].map(
                (x) => (
                  <option key={x}>{x}</option>
                ),
              )}
            </select>
          </label>
          <Field
            label="Reference / confirmation"
            value={form.reference}
            onChange={(v) => setForm({ ...form, reference: v })}
          />
        </div>
        <button
          disabled={
            saving ||
            Number(form.amount) <= 0 ||
            Number(form.amount) > invoice.balance
          }
          className="mt-5 w-full rounded bg-crm-primary px-4 py-3 text-xs font-bold text-crm-on-primary disabled:opacity-40"
        >
          {saving ? "Recording…" : "Record payment"}
        </button>
      </form>
    </div>
  );
}

function QuoteModal({
  customers: records,
  onClose,
}: {
  customers: LiveCustomer[];
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    customer: "",
    site: "",
    title: "",
    status: "Pending",
  });
  const [items, setItems] = useState([
    { description: "", quantity: "1", unitPrice: "" },
  ]);
  const [stipulations, setStipulations] = useState<string[]>([
    "This quote is valid for 15 days from the issue date above.",
    "Assumes all cabling, conduit, and power are existing, tested, and in working order at each device location.",
    "Work beyond the scope listed above will be quoted separately as a change order before proceeding.",
    "Customer to provide clear, safe access to all installation locations during scheduled work hours.",
    "Equipment or materials not listed above are provided by others unless noted.",
    "Payment terms: Net 15 from the invoice date unless other terms are agreed to in writing.",
  ]);
  const [saving, setSaving] = useState(false);
  const total = items.reduce(
    (sum, item) =>
      sum + Number(item.quantity || 0) * Number(item.unitPrice || 0),
    0,
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const quoteNumber = `QT-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
      const created = await addDoc(collection(db, "quotes"), {
        quoteNumber,
        ...form,
        customerId: customerFor({ customer: form.customer }, records)?.id || null,
        lineItems: items
          .filter((i) => i.description.trim())
          .map((i) => ({
            description: i.description.trim(),
            quantity: Number(i.quantity),
            unitPrice: Number(i.unitPrice),
          })),
        total,
        stipulations: stipulations.map((s) => s.trim()).filter(Boolean),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit("created", "quote", created.id, `Created quote ${quoteNumber} for ${form.customer}`, { total, site: form.site });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              Itemized estimate
            </p>
            <h2 className="crm-display-sm">New quote</h2>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Customer
            <select
              required
              value={form.customer}
              onChange={(e) => setForm({ ...form, customer: e.target.value })}
              className="mt-1 w-full rounded border border-crm-hairline p-2.5 text-xs"
            >
              <option value="">Select</option>
              {records.map((c) => (
                <option key={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <Field
            label="Site address"
            value={form.site}
            onChange={(v) => setForm({ ...form, site: v })}
            required
          />
          <div className="sm:col-span-2">
            <Field
              label="Quote title / scope"
              value={form.title}
              onChange={(v) => setForm({ ...form, title: v })}
              required
            />
          </div>
        </div>
        <div className="mt-5">
          <div className="mb-2 flex justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">
              Line items
            </p>
            <button
              type="button"
              onClick={() =>
                setItems([
                  ...items,
                  { description: "", quantity: "1", unitPrice: "" },
                ])
              }
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add item
            </button>
          </div>
          {items.map((item, index) => (
            <div
              key={index}
              className="mb-2 grid grid-cols-[1fr_70px_100px_24px] gap-2"
            >
              <input
                required
                value={item.description}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, description: e.target.value } : x,
                    ),
                  )
                }
                placeholder="Labor or material"
                className="rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.quantity}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, quantity: e.target.value } : x,
                    ),
                  )
                }
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <input
                type="number"
                min="0"
                step=".01"
                value={item.unitPrice}
                onChange={(e) =>
                  setItems(
                    items.map((x, i) =>
                      i === index ? { ...x, unitPrice: e.target.value } : x,
                    ),
                  )
                }
                placeholder="$ each"
                className="rounded border border-crm-hairline px-2 text-xs"
              />
              <button
                type="button"
                disabled={items.length === 1}
                onClick={() => setItems(items.filter((_, i) => i !== index))}
                className="text-crm-error disabled:opacity-20"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-5 border-t border-crm-hairline-soft pt-5">
          <div className="mb-2 flex justify-between">
            <p className="text-[9px] font-bold uppercase text-crm-muted">
              Stipulations &amp; terms
            </p>
            <button
              type="button"
              onClick={() => setStipulations([...stipulations, ""])}
              className="text-[9px] font-bold text-crm-ink"
            >
              + Add stipulation
            </button>
          </div>
          {stipulations.map((line, index) => (
            <div key={index} className="mb-2 flex gap-2">
              <span className="mt-2.5 text-[10px] text-crm-muted">{index + 1}.</span>
              <input
                value={line}
                onChange={(e) =>
                  setStipulations(
                    stipulations.map((x, i) => (i === index ? e.target.value : x)),
                  )
                }
                placeholder="e.g. Quote valid for 15 days"
                className="flex-1 rounded border border-crm-hairline px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={() => setStipulations(stipulations.filter((_, i) => i !== index))}
                className="text-crm-error"
              >
                ×
              </button>
            </div>
          ))}
          {!stipulations.length && (
            <p className="text-[11px] text-crm-muted">
              No stipulations added — the customer will see the scope and price only.
            </p>
          )}
        </div>
        <div className="mt-5 flex items-center justify-between border-t border-crm-hairline-soft pt-4">
          <span className="text-xs text-crm-muted">Quote total</span>
          <b className="crm-display-sm">${total.toLocaleString()}</b>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={saving || !items.some((i) => i.description.trim())}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save quote"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ScheduleModal({
  job,
  jobs,
  technicians,
  onClose,
  onOpenJob,
}: {
  job: LiveJob;
  jobs: LiveJob[];
  technicians: Technician[];
  onClose: () => void;
  onOpenJob: (job: LiveJob) => void;
}) {
  const [techIds, setTechIds] = useState<string[]>((job.assignedTechIds?.length ? job.assignedTechIds : job.assignedTechId ? [job.assignedTechId] : []).filter((id) => id !== "ALL"));
  const [date, setDate] = useState(job.schedule?.date || job.targetCompletion || "");
  const [start, setStart] = useState(job.schedule?.start || "08:00");
  const [end, setEnd] = useState(job.schedule?.end || "12:00");
  // Multi-day scheduling: first day + last day, weekends opt-in, single days can be switched off,
  // and each technician can be off on some of the days (everyone works every day by default).
  const existingDays = scheduleDays(job) as string[];
  const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  const [endDate, setEndDate] = useState(existingDays.length > 1 ? existingDays[existingDays.length - 1] : "");
  const [weekends, setWeekends] = useState(existingDays.some(isWeekend));
  const rangeDays: string[] = useMemo(() => (date ? (expandRange(date, endDate || date, { weekends }) as string[]) : []), [date, endDate, weekends]);
  const [offDays, setOffDays] = useState<string[]>(() => {
    if (existingDays.length < 2) return [];
    return (expandRange(existingDays[0], existingDays[existingDays.length - 1], { weekends: existingDays.some(isWeekend) }) as string[]).filter((day) => !existingDays.includes(day));
  });
  const [techOff, setTechOff] = useState<Record<string, string[]>>(() => {
    const techDays = job.schedule?.techDays || {};
    return Object.fromEntries(Object.entries(techDays).map(([id, mine]) => [id, existingDays.filter((day) => !mine.includes(day))]));
  });
  const finalDays = rangeDays.filter((day) => !offDays.includes(day));
  const toggleIn = (list: string[], day: string) => (list.includes(day) ? list.filter((item) => item !== day) : [...list, day]);
  const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }).slice(0, 2);
  const dayNum = (day: string) => Number(day.slice(8, 10));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [techSearch, setTechSearch] = useState("");
  const demo = useContext(DispatchDemoContext);
  const isScheduled = Boolean(job.schedule?.date);
  const job_ = job as LiveJob & { siteContact?: string; clientVisibleNotes?: string; clientProjectManager?: string };

  const toMin = (t: string) => (/^\d{1,2}:\d{2}/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);
  const shiftEnd = (minutes: number) => {
    const s0 = toMin(start);
    if (s0 === null) return;
    const total = Math.min(s0 + minutes, 24 * 60 - 1);
    setEnd(`${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`);
  };
  // Other jobs already booked for a selected technician in this window.
  const conflicts = techIds.flatMap((id) => {
    const s0 = toMin(start);
    const e0 = toMin(end);
    if (!finalDays.length || s0 === null || e0 === null) return [];
    const tech = technicians.find((t) => t.id === id);
    const myDays = finalDays.filter((day) => !(techOff[id] || []).includes(day));
    return jobs
      .filter((other) => other.id !== job.id && (other.assignedTechIds?.includes(id) || other.assignedTechId === id))
      .flatMap((other) => {
        const os = toMin(other.schedule?.start || "");
        const oe = toMin(other.schedule?.end || "");
        if (os === null || oe === null || !(s0 < oe && os < e0)) return [];
        const shared = myDays.filter((day) => techOnDay(other, id, day));
        if (!shared.length) return [];
        return [`${tech?.name || "Technician"} is already on ${other.workOrderNumber || other.id} (${other.schedule?.start}–${other.schedule?.end}) ${describeDays(shared)}`];
      });
  });
  const visibleTechs = technicians.filter((t) =>
    `${t.name || ""} ${t.companyName || ""} ${t.specialty || ""}`.toLowerCase().includes(techSearch.toLowerCase()),
  );

  const syncPortalAppointment = async (technicianId: string, d: string, s0: string, e0: string) => {
    if (!(job as LiveJob & { sourceRequestId?: string }).sourceRequestId) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      await fetch("/api/admin/client-portal?action=sync-job-appointment", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jobId: job.id, date: d, start: s0, end: e0, technicianId }),
      });
    } catch {
      /* the job itself is already saved */
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const selectedTechs = techIds.map((id) => technicians.find((technician) => technician.id === id)).filter((tech): tech is Technician => Boolean(tech));
    if (selectedTechs.length !== techIds.length) { setError("One or more assigned technicians are no longer active. Review the assignment before saving."); return; }
    if (end <= start) { setError("Finish must be after start."); return; }
    if (!selectedTechs.length) return;
    if (!finalDays.length) { setError("Pick at least one day."); return; }
    const noDays = selectedTechs.find((tech) => finalDays.every((day) => (techOff[tech.id] || []).includes(day)));
    if (noDays) { setError(`${noDays.name || "A technician"} is off every day. Untick them from the job instead.`); return; }
    const schedule = normalizeSchedule({
      start, end, days: finalDays,
      techDays: Object.fromEntries(selectedTechs.map((tech) => [tech.id, finalDays.filter((day) => !(techOff[tech.id] || []).includes(day))])),
      assignedTechIds: selectedTechs.map((tech) => tech.id),
    });
    const lastDate = finalDays[finalDays.length - 1];
    const leadTech = selectedTechs[0];
    const techNames = selectedTechs.map((tech) => tech.name || tech.companyName || "Technician");
    if (demo) {
      demo.updateJob(job.id, {
        assignedTechId: leadTech.id,
        assignedTechIds: selectedTechs.map((tech) => tech.id),
        assignedTechName: techNames.join(", "),
        targetCompletion: lastDate,
        schedule,
        status: !job.status || job.status === "New" ? "Scheduled" : job.status,
      });
      onClose();
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, "jobs", job.id), {
        assignedTechId: leadTech.id,
        assignedTechIds: selectedTechs.map((tech) => tech.id),
        assignedTechName: techNames.join(", "),
        assignedTechNames: techNames,
        technicianLeadId: leadTech.id,
        targetCompletion: lastDate,
        schedule,
        status: !job.status || job.status === 'New' ? 'Scheduled' : job.status,
        updatedAt: serverTimestamp(),
      });
      await recordAudit("scheduled", "job", job.id, `Scheduled ${job.workOrderNumber || job.id} with ${techNames.join(", ")}`, { technicianIds: selectedTechs.map((tech) => tech.id), leadTechnicianId: leadTech.id, date: schedule.date, days: finalDays, start, end });
      await syncPortalAppointment(leadTech.id, schedule.date, start, end);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this schedule.");
    } finally {
      setSaving(false);
    }
  };

  const unschedule = async () => {
    if (demo) {
      demo.updateJob(job.id, { schedule: { date: "", start: "", end: "" }, targetCompletion: "" });
      onClose();
      return;
    }
    if (!window.confirm(`Remove ${job.workOrderNumber || job.id} from the schedule? It goes back to the dispatch queue.`)) return;
    setSaving(true);
    setError("");
    try {
      await updateDoc(doc(db, "jobs", job.id), {
        schedule: { date: "", start: "", end: "" },
        targetCompletion: "",
        updatedAt: serverTimestamp(),
      });
      await recordAudit("unscheduled", "job", job.id, `Removed ${job.workOrderNumber || job.id} from the schedule`, {});
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unschedule this job.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-crm-hairline bg-crm-canvas shadow-2xl">
      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-crm-hairline p-5">
          <div className="min-w-0">
            <p className="font-mono text-[10px] text-crm-success">{job.workOrderNumber || job.id}</p>
            <h2 className="mt-1 truncate text-base font-bold">{job.name || "Untitled job"}</h2>
            <p className="text-xs text-crm-muted">{job.vendorName || "Customer pending"}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close panel" className="rounded p-1 hover:bg-crm-surface-soft">
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <section className="space-y-1 rounded border border-crm-hairline-soft bg-crm-surface-soft p-3 text-[11px]">
            {job.status && <p><span className="text-crm-muted">Status:</span> <strong>{formatJobStatus(job.status)}</strong></p>}
            {job.address && <p><span className="text-crm-muted">Site:</span> {job.address}</p>}
            {job_.siteContact && <p><span className="text-crm-muted">Contact:</span> {job_.siteContact}</p>}
            {job.clientReference && <p><span className="text-crm-muted">Client ref:</span> {job.clientReference}</p>}
            {(job_.clientVisibleNotes || job.notes) && <p className="whitespace-pre-line text-crm-body">{job_.clientVisibleNotes || job.notes}</p>}
            {!demo && (
              <button type="button" onClick={() => { onClose(); onOpenJob(job); }} className="pt-1 text-[10px] font-bold underline underline-offset-2">
                Open full job details →
              </button>
            )}
          </section>

          <section>
            <h3 className="text-[10px] font-bold uppercase text-crm-muted">When</h3>
            <div className="mt-2 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="First day" value={date} onChange={(value: string) => { setDate(value); if (endDate && endDate < value) setEndDate(""); }} type="date" required />
                <Field label="Last day (optional)" value={endDate} onChange={setEndDate} type="date" />
              </div>
              <label className="flex items-center gap-2 text-[11px] text-crm-body">
                <input type="checkbox" checked={weekends} onChange={(e) => setWeekends(e.target.checked)} className="accent-green-500" />
                Include Saturday and Sunday
              </label>
              {finalDays.length > 1 && (
                <div>
                  <p className="mb-1 text-[10px] text-crm-muted">{finalDays.length} days: {describeDays(finalDays)}. Tap a day to skip it.</p>
                  <div className="flex flex-wrap gap-1">
                    {rangeDays.map((day) => (
                      <button key={day} type="button" onClick={() => setOffDays((current) => toggleIn(current, day))} title={day} className={`h-10 w-9 rounded border text-center text-[9px] leading-tight ${offDays.includes(day) ? "border-crm-hairline text-crm-muted-soft line-through" : "border-crm-ink bg-crm-surface-soft font-bold"}`}>
                        {dayLabel(day)}<span className="block text-[11px]">{dayNum(day)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Start" value={start} onChange={setStart} type="time" required />
                <Field label="Finish" value={end} onChange={setEnd} type="time" required />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span className="self-center text-[10px] text-crm-muted">Length:</span>
                {[[60, "1h"], [120, "2h"], [240, "4h"], [480, "8h"]].map(([mins, label]) => (
                  <button key={label} type="button" onClick={() => shiftEnd(mins as number)} className="rounded border border-crm-hairline px-2 py-1 text-[10px] font-bold hover:border-crm-ink">
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-[10px] font-bold uppercase text-crm-muted">
              Technicians ({techIds.length} selected)
            </h3>
            <p className="mt-1 text-[10px] text-crm-muted">The first selected technician is the lead.</p>
            <input
              value={techSearch}
              onChange={(e) => setTechSearch(e.target.value)}
              placeholder="Search technicians"
              className="mt-2 h-9 w-full rounded border border-crm-hairline bg-crm-canvas px-3 text-xs outline-none focus:border-crm-ink"
            />
            <div className="mt-2 max-h-64 space-y-1 overflow-y-auto rounded border border-crm-hairline p-1">
              {visibleTechs.map((technician) => (
                <Fragment key={technician.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded p-2 text-xs hover:bg-crm-surface-soft">
                  <input
                    type="checkbox"
                    checked={techIds.includes(technician.id)}
                    onChange={() => setTechIds((current) => (current.includes(technician.id) ? current.filter((id) => id !== technician.id) : [...current, technician.id]))}
                    className="accent-green-500"
                  />
                  <TechAvatar name={technician.name || technician.companyName} photoUrl={technician.profilePhotoUrl} size={28} />
                  <span className="min-w-0">
                    <strong className="block truncate">{technician.name || technician.companyName || technician.id}</strong>
                    {technician.specialty && <span className="block truncate text-[10px] text-crm-muted">{technician.specialty}</span>}
                  </span>
                  {techIds[0] === technician.id && <span className="ml-auto rounded bg-crm-surface-card px-1.5 py-0.5 text-[9px] font-bold">Lead</span>}
                </label>
                {techIds.includes(technician.id) && finalDays.length > 1 && (
                  <div className="-mt-1 mb-1 flex flex-wrap items-center gap-1 pl-12">
                    <span className="mr-1 text-[9px] text-crm-muted">Days:</span>
                    {finalDays.map((day) => {
                      const off = (techOff[technician.id] || []).includes(day);
                      return (
                        <button key={day} type="button" onClick={() => setTechOff((current) => ({ ...current, [technician.id]: toggleIn(current[technician.id] || [], day) }))} title={`${technician.name || "Technician"} ${off ? "is off" : "works"} ${day}`} className={`h-6 w-8 rounded border text-[9px] ${off ? "border-crm-hairline text-crm-muted-soft line-through" : "border-crm-ink font-bold"}`}>
                          {dayLabel(day)[0]}{dayNum(day)}
                        </button>
                      );
                    })}
                  </div>
                )}
                </Fragment>
              ))}
              {!visibleTechs.length && <p className="p-2 text-[11px] text-crm-muted">No technicians match.</p>}
            </div>
          </section>

          {conflicts.length > 0 && (
            <div className="rounded border border-crm-warning bg-crm-warning-soft-bg p-3 text-[11px] text-crm-warning">
              <p className="font-bold">Schedule conflict</p>
              {conflicts.map((message) => <p key={message}>{message}</p>)}
              <p className="mt-1 font-normal">You can still save; the jobs will overlap.</p>
            </div>
          )}
          {error && <p className="text-xs font-semibold text-crm-error">{error}</p>}
        </div>
        <footer className="flex items-center gap-2 border-t border-crm-hairline p-4">
          {isScheduled && (
            <button type="button" disabled={saving} onClick={() => void unschedule()} className="rounded border border-crm-error/30 px-3 py-3 text-xs font-bold text-crm-error disabled:opacity-40">
              Unschedule
            </button>
          )}
          <button
            disabled={saving || techIds.length === 0}
            className="flex-1 rounded bg-crm-primary px-4 py-3 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : isScheduled ? "Save changes" : "Confirm assignment"}
          </button>
        </footer>
      </form>
    </div>
  );
}

function AssetsView({
  assets,
  jobs,
  customers,
  onOpenJob,
  onCreate,
}: {
  assets: CustomerAsset[];
  jobs: LiveJob[];
  customers: LiveCustomer[];
  onOpenJob: (job: LiveJob) => void;
  onCreate: () => void;
}) {
  const [generating, setGenerating] = useState(false);
  const [serviceAsset, setServiceAsset] = useState<CustomerAsset | null>(null);
  const [editingAsset, setEditingAsset] = useState<CustomerAsset | null>(null);
  const today = localDate();
  const dueAssets = assets.filter(
    (asset) =>
      asset.status === "Active" &&
      asset.maintenance?.enabled &&
      asset.maintenance.nextServiceDate <= today,
  );
  const readyToGenerate = dueAssets.filter(
    (asset) =>
      asset.lastGeneratedDueDate !== asset.maintenance?.nextServiceDate,
  );
  const generateJobs = async () => {
    if (!readyToGenerate.length) return;
    setGenerating(true);
    try {
      const batch = writeBatch(db);
      const now = new Date().toISOString();
      readyToGenerate.forEach((asset, index) => {
        const jobRef = doc(collection(db, "jobs"));
        const workOrderNumber = `PM-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}-${index + 1}`;
        // Built via buildJobRecord (not a hand-rolled object literal) so this
        // gets the same full field set - hourlyRate, signatureRequired,
        // assignedTechIds, etc. - as every other job-creation path, instead
        // of leaving them undefined/empty the way this batch write used to.
        const record = buildJobRecord(
          {
            id: jobRef.id,
            workOrderNumber,
            vendorName: asset.customerName,
            customerId: asset.customerId,
            name: asset.maintenance?.description || `Preventative maintenance · ${asset.name}`,
            address: asset.site,
            notes: `Asset: ${asset.name}\nManufacturer/model: ${asset.manufacturer || "—"} ${asset.model || ""}\nSerial: ${asset.serialNumber || "—"}`,
            targetCompletion: asset.maintenance?.nextServiceDate,
            hourlyRate: 55,
            assignedTechIds: ["ALL"],
            status: "New",
            scopeTasks: [
              "Inspect asset condition",
              "Perform scheduled maintenance",
              "Record test results and exceptions",
              "Update customer asset service history",
            ],
          },
          null,
          now,
        );
        batch.set(jobRef, {
          ...record,
          assetId: asset.id,
          recurringMaintenance: true,
          estimatedHours: asset.maintenance?.estimatedHours || 1,
        });
        batch.update(doc(db, "customer_assets", asset.id), {
          lastGeneratedDueDate: asset.maintenance?.nextServiceDate,
          lastGeneratedJobId: jobRef.id,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      await recordAudit("maintenance-jobs-generated", "customer-asset", "batch", `Generated ${readyToGenerate.length} recurring maintenance job${readyToGenerate.length === 1 ? "" : "s"}`, { assetIds: readyToGenerate.map((asset) => asset.id) });
    } finally {
      setGenerating(false);
    }
  };
  return (
    <>
      <section className="overflow-hidden rounded border border-crm-hairline bg-crm-canvas shadow-sm">
        <header className="flex flex-col justify-between gap-3 border-b border-crm-hairline-soft p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-bold">
              Customer assets & recurring maintenance
            </h2>
            <p className="text-[10px] text-crm-muted">
              Installed equipment, warranty coverage, service history and
              preventative work
            </p>
          </div>
          <div className="flex gap-2">
            <button
              disabled={!readyToGenerate.length || generating}
              onClick={() => void generateJobs()}
              className="rounded border border-crm-warning/30 bg-crm-warning-soft-bg px-3 py-2 text-[10px] font-bold text-crm-warning disabled:opacity-40"
            >
              {generating
                ? "Generating…"
                : `Generate due jobs (${readyToGenerate.length})`}
            </button>
            <button
              onClick={onCreate}
              className="rounded bg-crm-primary hover:bg-crm-primary-active px-3 py-2 text-[10px] font-bold text-crm-on-primary"
            >
              <Plus className="mr-1 inline h-3 w-3" /> Add asset
            </button>
          </div>
        </header>
        <div className="grid grid-cols-2 gap-px border-b border-crm-hairline-soft bg-crm-surface-card sm:grid-cols-4">
          <AssetMetric label="Registered assets" value={assets.length} />
          <AssetMetric
            label="Active"
            value={assets.filter((asset) => asset.status === "Active").length}
          />
          <AssetMetric
            label="Service due"
            value={dueAssets.length}
            warning={dueAssets.length > 0}
          />
          <AssetMetric
            label="Under warranty"
            value={
              assets.filter(
                (asset) =>
                  asset.warrantyExpiration && asset.warrantyExpiration >= today,
              ).length
            }
          />
        </div>
        {assets.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left">
              <thead className="bg-crm-surface-soft text-[9px] uppercase text-crm-muted">
                <tr>
                  {[
                    "Asset",
                    "Customer / Site",
                    "Identification",
                    "Warranty",
                    "Maintenance",
                    "History",
                    "Actions",
                  ].map((head) => (
                    <th key={head} className="px-4 py-3">
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-crm-hairline-soft">
                {assets.map((asset) => {
                  const isDue = Boolean(
                    asset.maintenance?.enabled &&
                    asset.maintenance.nextServiceDate <= today,
                  );
                  return (
                    <tr key={asset.id} className="hover:bg-crm-surface-soft">
                      <td className="px-4 py-3">
                        <p className="text-[11px] font-semibold">
                          {asset.name}
                        </p>
                        <p className="text-[9px] text-crm-muted">
                          {asset.category} · {asset.status}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-[10px] font-semibold">
                          {customerFor(asset, customers)?.name || 'Customer link needs review'}
                        </p>
                        <p className="text-[9px] text-crm-muted">
                          {asset.site}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-[10px]">
                          {asset.manufacturer} {asset.model}
                        </p>
                        <p className="font-mono text-[9px] text-crm-muted">
                          S/N {asset.serialNumber || "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[9px]">
                        {asset.warrantyExpiration || "Not recorded"}
                        <br />
                        {asset.warrantyExpiration && (
                          <span
                            className={
                              asset.warrantyExpiration >= today
                                ? "text-crm-success"
                                : "text-crm-error"
                            }
                          >
                            {asset.warrantyExpiration >= today
                              ? "Covered"
                              : "Expired"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-1 text-[9px] ${isDue ? "bg-crm-warning-soft-bg text-crm-warning-soft-text" : "bg-crm-success-soft-bg text-crm-success-soft-text"}`}
                        >
                          {asset.maintenance?.enabled
                            ? isDue
                              ? "Due now"
                              : `Next ${asset.maintenance.nextServiceDate}`
                            : "Not scheduled"}
                        </span>
                        <p className="mt-1 text-[9px] text-crm-muted">
                          {asset.maintenance?.enabled
                            ? `Every ${asset.maintenance.frequencyMonths} month(s)`
                            : "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[10px]">
                        {asset.serviceHistory?.length || 0} service event
                        {asset.serviceHistory?.length === 1 ? "" : "s"}
                        {!!asset.serviceHistory?.length && <details><summary className="cursor-pointer text-crm-success">View history</summary>{asset.serviceHistory.map((event, index) => <div key={index} className="mt-2"><p>{event.date}: {event.notes}</p>{event.jobId && jobs.find((job) => job.id === event.jobId) ? <button className="underline" onClick={() => onOpenJob(jobs.find((job) => job.id === event.jobId)!)}>{event.workOrderNumber || 'Open work order'}</button> : <span>{event.workOrderNumber || 'No linked work order'}</span>}</div>)}</details>}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setEditingAsset(asset)}
                          className="rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => setServiceAsset(asset)}
                          className="ml-1 rounded border border-crm-hairline px-2 py-1.5 text-[9px] font-bold"
                        >
                          Record service
                        </button>
                        {asset.jobId && (() => { const linkedJob = jobs.find((job) => job.id === asset.jobId); return linkedJob ? <button onClick={() => onOpenJob(linkedJob)} className="ml-2 text-xs text-crm-success underline">Open job {linkedJob.workOrderNumber || linkedJob.id}</button> : <span className="text-xs text-crm-error">Linked job unavailable</span>; })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid min-h-64 place-items-center p-6 text-center">
            <div>
              <Wrench className="mx-auto h-8 w-8 text-crm-muted-soft" />
              <p className="mt-3 text-xs font-semibold">
                No customer assets yet
              </p>
              <p className="mt-1 text-[10px] text-crm-muted">
                Register installed equipment to begin recurring maintenance
                planning.
              </p>
              <button
                onClick={onCreate}
                className="mt-4 rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-[10px] font-bold text-crm-on-primary"
              >
                Add first asset
              </button>
            </div>
          </div>
        )}
      </section>
      {serviceAsset && (
        <ServiceRecordModal
          asset={serviceAsset}
          jobs={jobs.filter((job) => customerFor(job, customers)?.id === serviceAsset.customerId)}
          onClose={() => setServiceAsset(null)}
        />
      )}
      {editingAsset && (
        <AssetModal
          customers={customers}
          asset={editingAsset}
          onClose={() => setEditingAsset(null)}
        />
      )}
    </>
  );
}

function AssetMetric({
  label,
  value,
  warning = false,
}: {
  label: string;
  value: number;
  warning?: boolean;
}) {
  return (
    <div className="bg-crm-canvas p-4">
      <p className="text-[9px] font-semibold uppercase text-crm-muted">
        {label}
      </p>
      <p
        className={`mt-1 crm-display-sm ${warning ? "text-crm-warning" : "text-crm-ink"}`}
      >
        {value}
      </p>
    </div>
  );
}

function AssetModal({
  customers,
  asset,
  onClose,
}: {
  customers: LiveCustomer[];
  asset?: CustomerAsset | null;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    customerId: asset?.customerId || "",
    site: asset?.site || "",
    name: asset?.name || "",
    category: asset?.category || "Network Equipment",
    manufacturer: asset?.manufacturer || "",
    model: asset?.model || "",
    serialNumber: asset?.serialNumber || "",
    installDate: asset?.installDate || "",
    warrantyExpiration: asset?.warrantyExpiration || "",
    status: asset?.status || "Active",
    maintenanceEnabled: asset?.maintenance?.enabled ?? true,
    frequencyMonths: String(asset?.maintenance?.frequencyMonths ?? "12"),
    nextServiceDate: asset?.maintenance?.nextServiceDate || "",
    maintenanceDescription: asset?.maintenance?.description || "Preventative inspection and service",
    estimatedHours: String(asset?.maintenance?.estimatedHours ?? "1"),
  });
  const [saving, setSaving] = useState(false);
  const selectedCustomer = customers.find(
    (customer) => customer.id === form.customerId,
  );
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    setSaving(true);
    try {
      const data = {
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        site: form.site.trim(),
        name: form.name.trim(),
        category: form.category,
        manufacturer: form.manufacturer.trim(),
        model: form.model.trim(),
        serialNumber: form.serialNumber.trim(),
        installDate: form.installDate,
        warrantyExpiration: form.warrantyExpiration,
        status: form.status,
        maintenance: {
          enabled: form.maintenanceEnabled,
          frequencyMonths: Number(form.frequencyMonths || 12),
          nextServiceDate: form.nextServiceDate,
          description: form.maintenanceDescription.trim(),
          estimatedHours: Number(form.estimatedHours || 1),
        },
        updatedAt: serverTimestamp(),
      };
      if (asset) {
        await updateDoc(doc(db, "customer_assets", asset.id), data);
        await recordAudit("updated", "customer-asset", asset.id, `Updated asset ${form.name.trim()}`, { site: form.site, maintenanceEnabled: form.maintenanceEnabled });
      } else {
        const created = await addDoc(collection(db, "customer_assets"), {
          ...data,
          serviceHistory: [],
          createdAt: serverTimestamp(),
        });
        await recordAudit("created", "customer-asset", created.id, `Created asset ${form.name.trim()} for ${selectedCustomer.name}`, { site: form.site, maintenanceEnabled: form.maintenanceEnabled });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={save}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              Customer equipment register
            </p>
            <h2 className="crm-display-sm">{asset ? "Edit asset" : "New asset"}</h2>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Customer
            <select
              required
              value={form.customerId}
              onChange={(e) =>
                setForm({ ...form, customerId: e.target.value, site: "" })
              }
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              <option value="">Select customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Customer site
            <select
              required
              value={form.site}
              onChange={(e) => setForm({ ...form, site: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              <option value="">Select site</option>
              {(selectedCustomer?.sites || []).map((site) => (
                <option key={site}>{site}</option>
              ))}
              <option value="Address on file">Address on file</option>
            </select>
          </label>
          <Field
            label="Asset name"
            value={form.name}
            onChange={(value) => setForm({ ...form, name: value })}
            required
          />
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Category
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              {[
                "Network Equipment",
                "Low Voltage",
                "Security System",
                "Cell Booster",
                "Server / Storage",
                "Power / UPS",
                "Other",
              ].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <Field
            label="Manufacturer"
            value={form.manufacturer}
            onChange={(value) => setForm({ ...form, manufacturer: value })}
          />
          <Field
            label="Model"
            value={form.model}
            onChange={(value) => setForm({ ...form, model: value })}
          />
          <Field
            label="Serial number"
            value={form.serialNumber}
            onChange={(value) => setForm({ ...form, serialNumber: value })}
          />
          <label className="text-[9px] font-bold uppercase text-crm-muted">
            Status
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
            >
              {["Active", "Out of Service", "Retired"].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <Field
            label="Installation date"
            value={form.installDate}
            onChange={(value) => setForm({ ...form, installDate: value })}
            type="date"
          />
          <Field
            label="Warranty expiration"
            value={form.warrantyExpiration}
            onChange={(value) =>
              setForm({ ...form, warrantyExpiration: value })
            }
            type="date"
          />
        </div>
        <div className="mt-6 rounded border border-crm-success/30 bg-crm-success-soft-bg p-4">
          <label className="flex items-center gap-2 text-xs font-bold text-crm-success-soft-text">
            <input
              type="checkbox"
              checked={form.maintenanceEnabled}
              onChange={(e) =>
                setForm({ ...form, maintenanceEnabled: e.target.checked })
              }
            />{" "}
            Enable recurring maintenance
          </label>
          {form.maintenanceEnabled && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field
                label="Frequency in months"
                value={form.frequencyMonths}
                onChange={(value) =>
                  setForm({ ...form, frequencyMonths: value })
                }
                type="number"
                required
              />
              <Field
                label="Next service date"
                value={form.nextServiceDate}
                onChange={(value) =>
                  setForm({ ...form, nextServiceDate: value })
                }
                type="date"
                required
              />
              <div className="sm:col-span-2">
                <Field
                  label="Maintenance scope"
                  value={form.maintenanceDescription}
                  onChange={(value) =>
                    setForm({ ...form, maintenanceDescription: value })
                  }
                  required
                />
              </div>
              <Field
                label="Estimated hours"
                value={form.estimatedHours}
                onChange={(value) =>
                  setForm({ ...form, estimatedHours: value })
                }
                type="number"
                required
              />
            </div>
          )}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-5 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save asset"}
          </button>
        </div>
      </form>
    </div>
  );
}

function ServiceRecordModal({
  asset,
  jobs,
  onClose,
}: {
  asset: CustomerAsset;
  jobs: LiveJob[];
  onClose: () => void;
}) {
  const today = localDate();
  const [form, setForm] = useState({
    date: today,
    notes: "Scheduled maintenance completed",
    workOrderNumber: "",
    jobId: "",
  });
  const [saving, setSaving] = useState(false);
  const nextDate = () => {
    const date = new Date(`${form.date}T12:00:00`);
    date.setMonth(date.getMonth() + (asset.maintenance?.frequencyMonths || 12));
    return date.toISOString().slice(0, 10);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateDoc(doc(db, "customer_assets", asset.id), {
        serviceHistory: arrayUnion({
          date: form.date,
          workOrderNumber: form.workOrderNumber.trim(),
          ...(form.jobId ? { jobId: form.jobId } : {}),
          notes: form.notes.trim(),
        }),
        "maintenance.nextServiceDate": nextDate(),
        lastGeneratedDueDate: null,
        lastServicedAt: form.date,
        updatedAt: serverTimestamp(),
      });
      await recordAudit("service-recorded", "customer-asset", asset.id, `Recorded service for ${asset.name}`, { serviceDate: form.date, nextServiceDate: nextDate(), workOrderNumber: form.workOrderNumber.trim() });
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/60 p-4">
      <form
        onSubmit={save}
        className="w-full max-w-md rounded bg-crm-canvas p-6 shadow-2xl"
      >
        <div className="flex justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase text-crm-ink">
              {asset.customerName}
            </p>
            <h2 className="crm-display-sm">
              Record asset service
            </h2>
            <p className="text-xs text-crm-muted">{asset.name}</p>
          </div>
          <button type="button" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 space-y-3">
          <Field
            label="Service date"
            value={form.date}
            onChange={(value) => setForm({ ...form, date: value })}
            type="date"
            required
          />
          <label className="block text-xs">Related work order (optional)<select value={form.jobId} onChange={(event) => { const job = jobs.find((item) => item.id === event.target.value); setForm({ ...form, jobId: job?.id || '', workOrderNumber: job?.workOrderNumber || job?.id || '' }); }} className="mt-2 w-full rounded border p-2"><option value="">No linked work order</option>{jobs.map((job) => <option key={job.id} value={job.id}>{job.workOrderNumber || job.id} — {job.name}</option>)}</select></label>
          <label className="block text-[9px] font-bold uppercase text-crm-muted">
            Service notes
            <textarea
              required
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={4}
              className="mt-1.5 w-full rounded border border-crm-hairline p-3 text-xs"
            />
          </label>
          <p className="rounded bg-crm-surface-soft p-3 text-[10px] text-crm-muted">
            Next maintenance date:{" "}
            <b className="text-crm-ink">{nextDate()}</b>
          </p>
        </div>
        <button
          disabled={saving}
          className="mt-5 w-full rounded bg-crm-primary px-4 py-3 text-xs font-bold text-crm-on-primary disabled:opacity-40"
        >
          {saving ? "Saving…" : "Complete service record"}
        </button>
      </form>
    </div>
  );
}

function AccessGate({
  access,
  login,
  setLogin,
  error,
  pending,
  onSubmit,
}: {
  access: "checking" | "signed-out" | "denied";
  login: { email: string; password: string };
  setLogin: (value: { email: string; password: string }) => void;
  error: string;
  pending: boolean;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <div className="grid min-h-screen place-items-center bg-[#0b0f0c] p-5 text-white">
      <div className="w-full max-w-md rounded border border-white/10 bg-[#151916] p-7 shadow-2xl">
        <img
          src="/logo-dark.png"
          alt="TechSavvy LLC — Wired for What's Next."
          className="mx-auto h-24 w-auto"
        />
        <div className="mt-4 h-0.5 bg-[#8DC63F]" />
        <p className="mt-6 text-[10px] font-mono uppercase tracking-[.25em] text-crm-ink">
          Protected workspace
        </p>
        <h1 className="mt-2 crm-display-sm">
          CRM administrator access
        </h1>
        {access === "checking" ? (
          <p className="mt-4 text-sm text-crm-muted">Checking your session…</p>
        ) : access === "denied" ? (
          <>
            <p className="mt-4 text-sm leading-relaxed text-crm-muted">
              This account is signed in but does not have the administrator
              claim required to view customer and job records.
            </p>
            <button
              onClick={() => { void clearSurveyCache(); void signOut(auth); }}
              className="mt-5 rounded bg-crm-canvas/10 px-4 py-2 text-xs font-bold"
            >
              Use another account
            </button>
          </>
        ) : (
          <form onSubmit={onSubmit} className="mt-5 space-y-3">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-crm-muted">
              Email
              <input
                type="email"
                required
                value={login.email}
                onChange={(e) => setLogin({ ...login, email: e.target.value })}
                className="mt-2 w-full rounded border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-crm-ink"
              />
            </label>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-crm-muted">
              Password
              <input
                type="password"
                required
                value={login.password}
                onChange={(e) =>
                  setLogin({ ...login, password: e.target.value })
                }
                className="mt-2 w-full rounded border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-crm-ink"
              />
            </label>
            {error && (
              <p className="rounded bg-crm-error-soft-bg p-3 text-xs text-crm-error-soft-text">
                {error}
              </p>
            )}
            <button
              disabled={pending}
              className="w-full rounded bg-crm-primary px-4 py-3 text-xs font-bold uppercase tracking-wider text-crm-on-primary disabled:opacity-50"
            >
              {pending ? "Signing in…" : "Open CRM"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function CreateRecordModal({
  type,
  customers: records,
  onClose,
}: {
  type: "customer" | "job";
  customers: LiveCustomer[];
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [customer, setCustomer] = useState({
    name: "",
    contact: "",
    email: "",
    phone: "",
    site: "",
  });
  const [job, setJob] = useState({
    customer: "",
    name: "",
    address: "",
    due: "",
    value: "",
    customerBillRate: "",
    customerNightBillRate: "",
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (type === "customer") {
        const created = await addDoc(collection(db, "customers"), {
          name: customer.name.trim(),
          contact: customer.contact.trim(),
          email: customer.email.trim(),
          phone: customer.phone.trim(),
          sites: customer.site.trim() ? [customer.site.trim()] : [],
          assets: 0,
          lifetimeValue: 0,
          // New customers establish payment (a first-job deposit) before a
          // technician can clock in; change to "Waived" in Edit customer.
          depositPolicy: "required",
          // New customers sign the service agreement before they can submit
          // requests in the portal; change to "Waived" in Edit customer.
          agreementPolicy: "required",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await recordAudit("created", "customer", created.id, `Created customer ${customer.name.trim()}`, { email: customer.email.trim(), site: customer.site.trim() });
      } else {
        const workOrderNumber = `WO-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
        const created = await saveJob({
          workOrderNumber,
          vendorName: job.customer,
          customerId: customerFor({ vendorName: job.customer }, records)?.id || null,
          name: job.name.trim(),
          address: job.address.trim(),
          targetCompletion: job.due,
          status: "New",
          quotedValue: Number(job.value || 0),
          customerBillRate: Number(job.customerBillRate || 0),
          customerNightBillRate: Number(job.customerNightBillRate || 0),
          assignedTechIds: ["ALL"],
          actorUid: auth.currentUser?.uid || "",
        });
        await recordAudit("created", "job", created.id, `Created job ${workOrderNumber} for ${job.customer}`, { value: Number(job.value || 0), due: job.due });
      }
      onClose();
    } catch {
      setError(
        "The record could not be saved. Confirm your administrator access and try again.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="w-full max-w-lg rounded border border-crm-hairline bg-crm-canvas p-6 text-crm-ink shadow-2xl"
      >
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[9px] font-bold uppercase tracking-[.2em] text-crm-ink">
              Live Firestore record
            </p>
            <h2 className="mt-1 crm-display-sm">New {type}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-2 hover:bg-crm-surface-card"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {type === "customer" ? (
            <>
              <Field
                label="Company / customer name"
                value={customer.name}
                onChange={(v) => setCustomer({ ...customer, name: v })}
                required
              />
              <Field
                label="Primary contact"
                value={customer.contact}
                onChange={(v) => setCustomer({ ...customer, contact: v })}
              />
              <Field
                label="Email"
                value={customer.email}
                onChange={(v) => setCustomer({ ...customer, email: v })}
                type="email"
              />
              <Field
                label="Phone"
                value={customer.phone}
                onChange={(v) => setCustomer({ ...customer, phone: v })}
              />
              <div className="sm:col-span-2">
                <Field
                  label="First site address"
                  value={customer.site}
                  onChange={(v) => setCustomer({ ...customer, site: v })}
                />
              </div>
            </>
          ) : (
            <>
              <label className="sm:col-span-2 text-[9px] font-bold uppercase tracking-wider text-crm-muted">
                Customer
                <select
                  required
                  value={job.customer}
                  onChange={(e) => {
                    const name = e.target.value;
                    const rates = records.find((c) => c.name === name)?.rateAgreement;
                    setJob((current) => ({
                      ...current,
                      customer: name,
                      customerBillRate: rates ? String(rates.standardRate) : current.customerBillRate,
                      customerNightBillRate: rates ? String(rates.nightRate) : current.customerNightBillRate,
                    }));
                  }}
                  className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs"
                >
                  <option value="">Select customer</option>
                  {records.map((c) => (
                    <option key={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              {job.customer && !records.find((c) => c.name === job.customer)?.rateAgreement && (
                <p className="sm:col-span-2 -mt-1 text-[9px] font-semibold text-crm-warning">
                  This customer has no signed service agreement on file — set bill rates
                  manually below, or send them an agreement first from Customers &amp; Sites.
                </p>
              )}
              <Field
                label="Customer bill rate (per hour, standard 7am-5pm)"
                value={job.customerBillRate}
                onChange={(v) => setJob({ ...job, customerBillRate: v })}
                type="number"
              />
              <Field
                label="Customer night bill rate (per hour, after 5pm/before 7am)"
                value={job.customerNightBillRate}
                onChange={(v) => setJob({ ...job, customerNightBillRate: v })}
                type="number"
              />
              <div className="sm:col-span-2">
                <Field
                  label="Job description"
                  value={job.name}
                  onChange={(v) => setJob({ ...job, name: v })}
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <Field
                  label="Site address"
                  value={job.address}
                  onChange={(v) => setJob({ ...job, address: v })}
                  required
                />
              </div>
              <Field
                label="Target completion"
                value={job.due}
                onChange={(v) => setJob({ ...job, due: v })}
                type="date"
              />
              <Field
                label="Quoted value"
                value={job.value}
                onChange={(v) => setJob({ ...job, value: v })}
                type="number"
              />
            </>
          )}
        </div>
        {error && (
          <p className="mt-3 rounded bg-crm-error-soft-bg p-3 text-xs text-crm-error-soft-text">
            {error}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-crm-hairline px-4 py-2 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            className="rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-xs font-bold text-crm-on-primary disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save record"}
          </button>
        </div>
      </form>
    </div>
  );
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="block text-[9px] font-bold uppercase tracking-wider text-crm-muted">
      {label}
      <input
        type={type}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded border border-crm-hairline px-3 py-2.5 text-xs outline-none focus:border-crm-ink"
      />
    </label>
  );
}
function EmptyState({
  label,
  detail,
  onCreate,
}: {
  label: string;
  detail: string;
  onCreate: () => void;
}) {
  return (
    <div className="grid min-h-64 place-items-center p-6 text-center">
      <div>
        <Building2 className="mx-auto h-8 w-8 text-crm-muted-soft" />
        <p className="mt-3 text-xs font-semibold">{label}</p>
        <p className="mt-1 text-[10px] text-crm-muted">{detail}</p>
        <button
          onClick={onCreate}
          className="mt-4 rounded bg-crm-primary hover:bg-crm-primary-active px-4 py-2 text-[10px] font-bold uppercase text-crm-on-primary"
        >
          <Plus className="mr-1 inline h-3 w-3" /> Create customer
        </button>
      </div>
    </div>
  );
}
