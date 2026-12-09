import { adminDb } from './firebase-admin.js';

// Keeps a billed job's status in step with its invoices: an "Invoiced" job
// whose final invoices are all paid in full becomes "Paid", and a "Paid" job
// whose invoice picks up a balance again (payment reversed, invoice edited)
// goes back to "Invoiced". Only billed or field-complete jobs are touched, and
// deposit invoices don't count, so a paid deposit can't close a job that hasn't
// been worked or billed yet. Mirrors src/features/crm/job-stage.ts.
const BILLED = new Set(['invoiced', 'partially paid', 'completed', 'complete', 'field complete', 'ready to invoice']);

function paidInFull(invoices) {
  const billing = invoices.filter((invoice) => invoice.type !== 'deposit' && !/^void/i.test(String(invoice.status || '')));
  return billing.length > 0 && billing.every((invoice) => Number(invoice.balance ?? invoice.total ?? 0) <= 0);
}

export async function syncJobPaidStatus(jobId, { by = 'invoice payment' } = {}) {
  if (!jobId) return null;
  const jobRef = adminDb.collection('jobs').doc(jobId);
  const job = await jobRef.get();
  if (!job.exists) return null;
  const status = String(job.data().status || '').toLowerCase();
  if (!BILLED.has(status) && status !== 'paid') return null;
  const invoices = (await adminDb.collection('invoices').where('jobId', '==', jobId).get()).docs.map((doc) => doc.data());
  const paid = paidInFull(invoices);
  const hasBilling = invoices.some((invoice) => invoice.type !== 'deposit' && !/^void/i.test(String(invoice.status || '')));
  const next = paid ? 'Paid' : status === 'paid' && hasBilling ? 'Invoiced' : null;
  if (!next || next.toLowerCase() === status) return null;
  const at = new Date().toISOString();
  await jobRef.update({ status: next, updatedAt: at, ...(next === 'Paid' ? { paidAt: at } : {}), statusChangedBy: by });
  return { jobId, from: job.data().status, to: next };
}
