/**
 * Where a job sits in the work-to-cash pipeline, derived from its status, its
 * schedule and its invoices rather than the status text alone. A status that
 * never got moved forward (a "Scheduled" job whose dates are long past, an
 * "Invoiced" job whose invoice is paid) still lands in the right place.
 */
export type JobStage = 'upcoming' | 'attention' | 'invoice' | 'payment' | 'done' | 'hidden';

type StageJob = {
  status?: string;
  workOrderNumber?: string;
  targetCompletion?: string;
  schedule?: { date?: string; days?: string[] };
};
type StageInvoice = { status?: string; type?: string; balance?: number; total?: number };

const HIDDEN = new Set(['voided', 'cancelled', 'canceled']);
const DONE = new Set(['paid', 'closed']);
const BILLED = new Set(['invoiced', 'partially paid']);
const FIELD_DONE = new Set(['completed', 'complete', 'field complete', 'ready to invoice']);

export const isDemoJob = (job: StageJob) => /^WO-DEMO-/i.test(job.workOrderNumber || '');

/** The last day the job is booked for (multi-day schedules use their final day). */
export function jobLastDay(job: StageJob): string {
  const days = job.schedule?.days || [];
  return days[days.length - 1] || job.schedule?.date || job.targetCompletion || '';
}

/** Final (non-deposit, non-void) invoices: the ones that say whether the work was billed and paid. */
export function billingInvoices<T extends StageInvoice>(invoices: T[]): T[] {
  return invoices.filter((invoice) => invoice.type !== 'deposit' && !/^void/i.test(invoice.status || ''));
}

/** True when the job has final invoices and every one of them is paid in full. */
export function invoicesPaidInFull(invoices: StageInvoice[]): boolean {
  const billing = billingInvoices(invoices);
  return billing.length > 0 && billing.every((invoice) => Number(invoice.balance ?? invoice.total ?? 0) <= 0);
}

export function jobStage(job: StageJob, invoices: StageInvoice[], today: string): JobStage {
  const status = (job.status || 'New').toLowerCase();
  if (HIDDEN.has(status) || isDemoJob(job)) return 'hidden';
  if (DONE.has(status)) return 'done';
  const billing = billingInvoices(invoices);
  if (BILLED.has(status) || (FIELD_DONE.has(status) && billing.length)) {
    return invoicesPaidInFull(invoices) ? 'done' : 'payment';
  }
  if (FIELD_DONE.has(status)) return 'invoice';
  // A New job that has never been scheduled only carries a target date (for a
  // converted client request, that is the requester's preferred date). Until
  // someone books it, it is still waiting to be scheduled, not overdue.
  const scheduled = Boolean(job.schedule?.date || job.schedule?.days?.length);
  if (status === 'new' && !scheduled) return 'upcoming';
  const lastDay = jobLastDay(job);
  return lastDay && lastDay < today ? 'attention' : 'upcoming';
}

/**
 * The status a job should move to after its invoices change, or null to leave it.
 * Billed or field-complete jobs become Paid once their final invoices are paid in
 * full; a Paid job whose invoice owes money again goes back to Invoiced. Any other
 * status (scheduled, in progress...) is left alone, so a paid deposit never closes
 * a job. Mirrors api/_lib/job-paid.js.
 */
export function nextPaidStatus(status: string | undefined, invoices: StageInvoice[]): 'Paid' | 'Invoiced' | null {
  const current = (status || '').toLowerCase();
  if (current === 'paid') return invoicesPaidInFull(invoices) || !billingInvoices(invoices).length ? null : 'Invoiced';
  if (!BILLED.has(current) && !FIELD_DONE.has(current)) return null;
  return invoicesPaidInFull(invoices) ? 'Paid' : null;
}

export const JOB_STAGE_TABS: Array<{ id: 'active' | Exclude<JobStage, 'hidden'> | 'hidden'; label: string; hint: string }> = [
  { id: 'active', label: 'Active', hint: 'Upcoming, needs attention and to invoice' },
  { id: 'upcoming', label: 'Upcoming', hint: 'New, or scheduled for today or later' },
  { id: 'attention', label: 'Needs attention', hint: 'Scheduled dates have passed but the job was never completed' },
  { id: 'invoice', label: 'To invoice', hint: 'Completed with no invoice yet' },
  { id: 'payment', label: 'Awaiting payment', hint: 'Invoiced with a balance due' },
  { id: 'done', label: 'Done', hint: 'Invoices paid in full' },
  { id: 'hidden', label: 'Voided & demo', hint: 'Voided or cancelled jobs and Google Play demo jobs' },
];
