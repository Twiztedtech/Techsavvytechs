import { randomInt } from 'node:crypto';
import { handleAppCors } from '../_lib/cors.js';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, adminStorage } from '../_lib/firebase-admin.js';
import { createQBOBillForTimecard, reverseQBOTimecard } from '../_lib/qbo-helper.js';
import clientPortalHandler from '../_lib/client-api-handler.js';
import adminClientPortalHandler from '../_lib/admin-client-portal-handler.js';
import jobEventsHandler from '../_lib/job-events-handler.js';
import { businessDate, businessClock } from '../_lib/business-time.js';
import { depositBlocksClockIn, isDepositInvoice, isDepositPaid } from '../_lib/deposit-policy.js';
import { clean, completionRecipients, nowIso, normalizePhone, rateLimited, recordEvent, safeEqual, sendEmail, sendSms, verificationHash } from '../_lib/client-portal.js';
import surveyHandler from '../_lib/survey-handler.js';
import routeEstimateHandler from '../_lib/route-estimate-handler.js';
import triageHandler from '../_lib/triage-handler.js';
import communityHandler, { scrubCommunityContent } from '../_lib/community-handler.js';
import { isAcceptableReceiptFile, mergeReceipts, sanitizeReceiptRefs } from '../_lib/receipts.js';
import { writeAudit } from '../_lib/audit.js';
import { PAYMENT_METHODS, buildPaidNotice, entryPay, payrollState, summarizePayroll } from '../_lib/payroll.js';
import { technicianNotifiable } from '../_lib/notification-eligibility.js';
import { isRecentSignIn, retentionEnd, scrubbedContractorFields, unassignedJobFields } from '../_lib/account-deletion.js';

// Assistant Admin gets the same standing as a full Admin inside this file —
// the RBAC role matrix grants it full Timecard Approval access, which means
// the same visibility across every technician's entries/actions that Admin
// already has here, not just the technician's own data.
const isAdminTier = (user) => user.admin === true || user.staffRole === 'assistant_admin';

const getUser = async (req) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('Authentication required.');
  const user = await adminAuth.verifyIdToken(token);
  if (!isAdminTier(user) && user.contractor !== true) throw new Error('Contractor Portal access is required.');
  if (!isAdminTier(user)) {
    const contractor = await adminDb.collection('contractors').where('authUid', '==', user.uid).limit(1).get();
    if (contractor.empty) throw new Error('Your contractor profile is not linked to this account.');
    const data = contractor.docs[0].data();
    const accessStatus = data.accessStatus || (data.active === false ? 'Suspended' : 'Active');
    if (accessStatus === 'Suspended') throw new Error('Your contractor portal access is suspended.');
    if (accessStatus === 'Offboarded') throw new Error('Your contractor portal access has been offboarded.');
  }
  return user;
};

// Admin/Assistant Admin can log or complete hours for a technician who forgot
// to (a customer walkthrough, an onsite emergency, etc.) without the entry
// silently being attributed to whoever is signed in and doing the paperwork.
// `technicianUid` on the resulting entry always identifies whose hours these
// are; `loggedByUid` separately records who actually performed the write.
// Only usable on a technician genuinely assigned to the job, so an admin
// can't misattribute hours to an unrelated contractor.
async function resolveOnBehalfOf(contractorId, job) {
  const assignedIds = new Set([
    ...(Array.isArray(job.data().assignedTechIds) ? job.data().assignedTechIds : []),
    job.data().assignedTechId,
    job.data().technicianLeadId,
  ].filter(Boolean));
  if (!assignedIds.has(contractorId)) {
    throw Object.assign(new Error('That technician is not assigned to this work order.'), { status: 422 });
  }
  const contractorSnap = await adminDb.collection('contractors').doc(contractorId).get();
  if (!contractorSnap.exists) throw Object.assign(new Error('Technician not found.'), { status: 404 });
  const authUid = contractorSnap.data().authUid;
  if (!authUid) throw Object.assign(new Error('This technician has no portal account to attribute hours to.'), { status: 422 });
  return { technicianUid: authUid, technicianLabel: contractorSnap.data().name || contractorSnap.data().email || contractorId };
}

const workOrdersFor = async (user) => {
  const jobs = await adminDb.collection('jobs').get();
  if (isAdminTier(user)) return jobs.docs;
  const contractor = await adminDb.collection('contractors').where('authUid', '==', user.uid).limit(1).get();
  if (contractor.empty) throw new Error('Your contractor profile is not linked to this account.');
  const contractorId = contractor.docs[0].id;
  // Store-review / demo logins only ever see jobs explicitly marked as demo, so
  // they can never see (or act on) a real customer's work order, even one
  // assigned to "anyone".
  const demoOnly = contractor.docs[0].data().isTestAccount === true;
  return jobs.docs.filter((job) => {
    const data = job.data();
    if (demoOnly) return data.isDemo === true && (Array.isArray(data.assignedTechIds) ? data.assignedTechIds : []).includes(contractorId);
    const assigned = Array.isArray(data.assignedTechIds) ? data.assignedTechIds : [data.assignedTechId || 'ALL'];
    return assigned.includes('ALL') || assigned.includes(contractorId);
  });
};

const entriesFor = async (user) => {
  const isLead = !isAdminTier(user) && user.technicianLead === true;
  let leadJobIds = null;
  if (isLead) {
    const contractor = await adminDb.collection('contractors').where('authUid', '==', user.uid).limit(1).get();
    if (contractor.empty) throw new Error('Your contractor profile is not linked to this account.');
    const jobsSnapshot = await adminDb.collection('jobs').where('technicianLeadId', '==', contractor.docs[0].id).get();
    leadJobIds = new Set(jobsSnapshot.docs.map((jobDoc) => jobDoc.id));
  }
  const snapshot = (isAdminTier(user) || isLead)
    ? await adminDb.collection('time_entries').get()
    : await adminDb.collection('time_entries').where('technicianUid', '==', user.uid).get();
  const contractorByUid = new Map();
  if (isAdminTier(user) || isLead) {
    const contractors = await adminDb.collection('contractors').get();
    contractors.docs.forEach((contractor) => {
      const data = contractor.data();
      if (typeof data.authUid === 'string' && data.authUid) {
        contractorByUid.set(data.authUid, { id: contractor.id, name: data.name || '', email: data.email || '' });
      }
    });
  }
  return snapshot.docs
    .filter((entry) => !isLead || leadJobIds.has(entry.data().jobId) || entry.data().technicianUid === user.uid)
    .map((entry) => {
      const data = entry.data();
      const contractor = contractorByUid.get(data.technicianUid);
      return {
        id: entry.id,
        ...data,
        ...(data.clockInAt ? { date: businessDate(new Date(data.clockInAt)), clockIn: businessClock(new Date(data.clockInAt)) } : {}),
        ...(data.clockOutAt ? { clockOut: businessClock(new Date(data.clockOutAt)) } : {}),
        contractorId: contractor?.id || data.contractorId || '',
        technicianName: contractor?.name || data.technicianName || '',
        technicianEmail: contractor?.email || data.technicianEmail || '',
      };
    })
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
};

// A Technician Lead can approve/void only their own crew's entries — "crew"
// means the entry's job has technicianLeadId === the lead's own contractor
// doc id (see the RBAC plan's Phase 5). Admin always passes; anyone else
// (including a lead looking at an entry outside their crew) is rejected.
const requireLeadOrAdmin = async (user, entry) => {
  if (isAdminTier(user)) return;
  if (user.technicianLead !== true) {
    throw Object.assign(new Error('Administrator access required.'), { statusCode: 403 });
  }
  const contractor = await adminDb.collection('contractors').where('authUid', '==', user.uid).limit(1).get();
  if (contractor.empty) {
    throw Object.assign(new Error('Your contractor profile is not linked to this account.'), { statusCode: 403 });
  }
  const leadId = contractor.docs[0].id;
  if (!entry.jobId) throw Object.assign(new Error('This time entry is outside your crew.'), { statusCode: 403 });
  const job = await adminDb.collection('jobs').doc(entry.jobId).get();
  if (!job.exists || job.data().technicianLeadId !== leadId) {
    throw Object.assign(new Error('This time entry is outside your crew.'), { statusCode: 403 });
  }
};

const onboardingFor = (data) => {
  const onboarding = data.onboarding || {};
  return {
    status: onboarding.status || 'not_started',
    submittedAt: onboarding.submittedAt || null,
    reviewedAt: onboarding.reviewedAt || null,
    reviewNote: onboarding.reviewNote || '',
    agreementAcceptedAt: onboarding.agreementAcceptedAt || null,
    hasW9: Boolean(onboarding.w9?.storagePath),
    w9FileName: onboarding.w9?.fileName || null,
  };
};

const contractorProfileFor = async (user) => {
  if (user.contractor !== true) throw new Error('Contractor Portal access is required.');
  const contractor = await adminDb.collection('contractors').where('authUid', '==', user.uid).limit(1).get();
  if (contractor.empty) throw new Error('Your contractor profile is not linked to this account.');
  return contractor.docs[0];
};

const signatureFor = (contractor) => {
  const signature = contractor.data().signature || {};
  return typeof signature.dataUrl === 'string' ? signature.dataUrl : '';
};

const cleanReason = (value) => typeof value === 'string' ? value.trim().slice(0, 500) : '';

// Older jobs have no customerId, so fall back to matching the customer name,
// the same way the rest of the app links jobs to customers.
const customerRefForJob = async (job) => {
  if (job.customerId) return adminDb.collection('customers').doc(job.customerId);
  if (!job.vendorName) return null;
  const match = await adminDb.collection('customers').where('name', '==', job.vendorName).limit(1).get();
  return match.empty ? null : match.docs[0].ref;
};

// First-job deposit gate. Cheap for everyone who isn't deposit-required: one
// customer read and no invoice query. Checks the deposit invoice's own
// balance, so it works whether the payment came from "Record payment" in the
// CRM or from the QuickBooks reconcile.
const depositGateFor = async (jobDoc) => {
  const job = jobDoc.data();
  const customerRef = await customerRefForJob(job);
  if (!customerRef) return { blocked: false };
  const customerSnap = await customerRef.get();
  const customer = customerSnap.exists ? customerSnap.data() : null;
  if (!customer || customer.depositPolicy !== 'required') return { blocked: false };
  const invoices = (await adminDb.collection('invoices').where('jobId', '==', jobDoc.id).get()).docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter(isDepositInvoice);
  const result = depositBlocksClockIn({ customer, job, depositInvoices: invoices });
  // First paid deposit establishes the customer: later jobs are never blocked.
  if (result.establish) await customerRef.set({ depositEstablishedAt: nowIso() }, { merge: true });
  return result;
};

const DEPOSIT_DUE_MESSAGE = 'A deposit is required before work can start on this job. Please contact the office.';

// A clock-in/out GPS stamp is optional and must never block the action it's
// attached to -- a denied permission, an unsupported browser, or a junk
// payload all just result in no location being recorded, not a 4xx.
const cleanLocation = (value) => {
  const lat = Number(value?.lat);
  const lng = Number(value?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const accuracy = Number(value?.accuracy);
  return { lat, lng, ...(Number.isFinite(accuracy) ? { accuracy } : {}), capturedAt: new Date().toISOString() };
};

const timeEntryFullyApproved = (entry) => {
  const checks = [
    [Number(entry.totalHours || 0) > 0, entry.laborStatus],
    [Number(entry.suppliesCost || 0) > 0, entry.suppliesStatus],
    [Number(entry.travelCost || 0) > 0, entry.travelStatus],
    [Number(entry.bonusCost || 0) > 0, entry.bonusStatus],
  ];
  return checks.every(([active, status]) => !active || status === 'approved');
};

const refreshJobBillingReadiness = async (jobId) => {
  if (!jobId) return false;
  const jobRef = adminDb.collection('jobs').doc(jobId);
  const [jobSnapshot, entriesSnapshot] = await Promise.all([jobRef.get(), adminDb.collection('time_entries').where('jobId', '==', jobId).get()]);
  if (!jobSnapshot.exists) return false;
  const entries = entriesSnapshot.docs.map((entry) => entry.data()).filter((entry) => entry.status !== 'voided');
  const currentStatus = String(jobSnapshot.data().status || '').toLowerCase();
  const completed = ['complete', 'completed', 'field complete', 'ready to invoice'].includes(currentStatus);
  const approved = entries.length > 0 && entries.every(timeEntryFullyApproved);
  const now = new Date().toISOString();
  if (completed && approved) {
    await jobRef.set({ status: 'Ready to Invoice', billingStatus: 'ready', billingReadyAt: jobSnapshot.data().billingReadyAt || now, billingEntryIds: entriesSnapshot.docs.filter((entry) => entry.data().status !== 'voided').map((entry) => entry.id), updatedAt: now }, { merge: true });
    return true;
  } else if (currentStatus === 'ready to invoice' && !approved) {
    await jobRef.set({ status: 'Completed', billingStatus: 'review_required', billingReadyAt: '', updatedAt: now }, { merge: true });
  }
  return false;
};

const getApprovedTotal = (entry) => (
  (Number(entry.totalHours || 0) * Number(entry.rate || 75))
  + Number(entry.suppliesCost || 0)
  + Number(entry.travelCost || 0)
  + Number(entry.bonusCost || 0)
);

const escapeHtml = (value) => String(value || '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const sendPortalNotice = async ({ to, subject, heading, message, details = [] }) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !to) return false;
  const sender = process.env.EMAIL_FROM || 'TechSavvy Contractor Portal <support@techsavvytechs.com>';
  const supportEmail = process.env.SUPPORT_EMAIL || 'support@techsavvytechs.com';
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'TechSavvy-Contractor-Portal/1.0' },
      body: JSON.stringify({
        from: sender,
        reply_to: supportEmail,
        to: [to],
        subject,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;line-height:1.55"><h1 style="font-size:22px">${escapeHtml(heading)}</h1><p>${escapeHtml(message)}</p><div style="background:#f8fafc;padding:15px;border-radius:6px;border:1px solid #e2e8f0">${details.map(([label, value]) => `<strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}<br/>`).join('')}</div><p>This record remains available in portal history for your records.</p></div>`,
      }),
    });
    if (!response.ok) console.error('Portal notice email failed:', response.status, await response.text());
    return response.ok;
  } catch (error) {
    console.error('Portal notice email failed:', error);
    return false;
  }
};

/**
 * Fans out the single job-completion notice to assigned technicians, the
 * internal dispatch alert list, and opted-in client-portal participants.
 * Called at most once per job (guarded by the completionNotifiedAt
 * transaction in submit_manual_log) so a double-submit can't duplicate it.
 */
const sendCompletionNotifications = async ({ jobId, job, completedByUid, completedAt, totalHours, suppliesCost, travelCost, signatureStatus }) => {
  const recipients = await completionRecipients({ id: jobId, ...job });
  const completedByName = recipients.technicians.find((technician) => technician.authUid === completedByUid)?.name || 'A technician';
  const workOrderNumber = job.workOrderNumber || jobId;
  const siteName = job.name || 'the job site';
  const appUrl = (process.env.APP_URL || 'https://techsavvytechs.com').replace(/\/$/, '');
  const completedAtLocal = new Date(completedAt).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const deliverableCount = Array.isArray(job.requiredDeliverables) ? job.requiredDeliverables.length : 0;
  const hasSignedWorkOrder = Array.isArray(job.signedWorkOrders) && job.signedWorkOrders.length > 0;

  const smsBody = `TechSavvy: Work order ${workOrderNumber} at ${siteName} was completed on ${completedAtLocal}. View details in your portal.`;

  const sends = [];

  // Assigned technicians (including whoever just submitted, for their own record).
  for (const technician of recipients.technicians) {
    const portalLink = `${appUrl}/contractor/dashboard`;
    if (technician.email && technician.canEmail) {
      sends.push(sendEmail({
        to: technician.email,
        subject: `Work order ${workOrderNumber} completed`,
        text: `${completedByName} completed ${workOrderNumber} at ${siteName} on ${completedAtLocal}.\nHours: ${totalHours} | Supplies: $${Number(suppliesCost || 0).toFixed(2)} | Travel: $${Number(travelCost || 0).toFixed(2)}\nSignature: ${signatureStatus}\nRequired deliverables: ${deliverableCount} (${hasSignedWorkOrder ? 'signed work order attached' : 'no signed work order attached'})\n${portalLink}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;line-height:1.55"><h1 style="font-size:20px">Work order ${escapeHtml(workOrderNumber)} completed</h1><p>${escapeHtml(completedByName)} completed <strong>${escapeHtml(siteName)}</strong> on ${escapeHtml(completedAtLocal)}.</p><div style="background:#f8fafc;padding:15px;border-radius:6px;border:1px solid #e2e8f0"><strong>Hours:</strong> ${escapeHtml(String(totalHours))}<br/><strong>Supplies:</strong> $${Number(suppliesCost || 0).toFixed(2)}<br/><strong>Travel:</strong> $${Number(travelCost || 0).toFixed(2)}<br/><strong>Signature:</strong> ${escapeHtml(signatureStatus)}<br/><strong>Required deliverables:</strong> ${deliverableCount} (${hasSignedWorkOrder ? 'signed work order attached' : 'no signed work order attached'})</div><p><a href="${portalLink}">Open the portal</a></p></div>`,
        jobId,
        type: 'job_completion_notice',
      }).catch(() => null));
    }
    if (technician.phone && technician.canSms) {
      // Unlike a customer's completion text, this is the technician's own
      // confirmation that their submission went through - treat it like the
      // admin alert and bypass quiet hours rather than silently deferring it.
      sends.push(sendSms({ to: technician.phone, body: smsBody, jobId, type: 'job_completion_notice', important: true }).catch(() => null));
    }
  }

  // Internal admin/dispatch alert list.
  if (recipients.admin.emails.length) {
    sends.push(sendEmail({
      to: recipients.admin.emails,
      subject: `Work order ${workOrderNumber} completed`,
      text: `${completedByName} completed ${workOrderNumber} at ${siteName} on ${completedAtLocal}. Hours: ${totalHours}, supplies: $${Number(suppliesCost || 0).toFixed(2)}, travel: $${Number(travelCost || 0).toFixed(2)}. Signature: ${signatureStatus}.`,
      html: `<p>${escapeHtml(completedByName)} completed <strong>${escapeHtml(workOrderNumber)}</strong> at ${escapeHtml(siteName)} on ${escapeHtml(completedAtLocal)}.</p>`,
      jobId,
      type: 'job_completion_notice',
    }).catch(() => null));
  }
  for (const phone of recipients.admin.phones) {
    sends.push(sendSms({ to: phone, body: smsBody, jobId, type: 'job_completion_notice', important: true }).catch(() => null));
  }

  // Opted-in client-portal participants. SMS never includes cost details - smsBody above is fixed.
  for (const customer of recipients.customers) {
    if (customer.email) {
      sends.push(sendEmail({
        to: customer.email,
        subject: `${workOrderNumber} at ${siteName} is complete`,
        text: `Your service at ${siteName} (${workOrderNumber}) was completed on ${completedAtLocal}. View details in your portal: ${appUrl}/client`,
        html: `<p>Your service at <strong>${escapeHtml(siteName)}</strong> (${escapeHtml(workOrderNumber)}) was completed on ${escapeHtml(completedAtLocal)}.</p><p><a href="${appUrl}/client">Open your portal</a></p>`,
        jobId,
        type: 'job_completion_notice',
      }).catch(() => null));
    }
    if (customer.phone && customer.canSms) {
      sends.push(sendSms({ to: customer.phone, body: smsBody, jobId, type: 'job_completion_notice' }).catch(() => null));
    }
  }

  await Promise.allSettled(sends);
  await recordEvent({
    jobId,
    type: 'job_completion_notice',
    actorUid: completedByUid,
    actorRole: 'contractor',
    visibility: 'internal',
    message: `${completedByName} completed ${workOrderNumber} at ${siteName}.`,
    metadata: { workOrderNumber, siteName, completedAt, completedByUid, completedByName, totalHours, suppliesCost, travelCost, signatureStatus, requiredDeliverableCount: deliverableCount, hasSignedWorkOrder },
  });
};

const handleOnboarding = async (req, res, user) => {
  const contractor = await contractorProfileFor(user);
  if (req.method === 'GET') return res.status(200).json({ onboarding: onboardingFor(contractor.data()) });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  const w9 = req.body?.w9;
  if (req.body?.agreementAccepted !== true) {
    return res.status(422).json({ error: 'You must accept the contractor portal terms before submitting onboarding.' });
  }
  if (!w9 || typeof w9.storagePath !== 'string' || typeof w9.fileName !== 'string') {
    return res.status(422).json({ error: 'Upload a completed W-9 PDF before submitting onboarding.' });
  }
  const requiredPrefix = `contractor-onboarding/${user.uid}/w9/`;
  if (!w9.storagePath.startsWith(requiredPrefix)) {
    return res.status(403).json({ error: 'The uploaded W-9 file does not belong to your account.' });
  }
  const [metadata] = await adminStorage.file(w9.storagePath).getMetadata();
  if (metadata.contentType !== 'application/pdf' || Number(metadata.size) > 25 * 1024 * 1024) {
    return res.status(422).json({ error: 'Your W-9 must be a PDF smaller than 25 MB.' });
  }
  const now = new Date().toISOString();
  await contractor.ref.set({ onboarding: {
    status: 'submitted', submittedAt: now, agreementAcceptedAt: now, agreementVersion: '2026-08-04', reviewNote: '',
    w9: { storagePath: w9.storagePath, fileName: w9.fileName.slice(0, 180), uploadedAt: now, size: Number(metadata.size) },
  } }, { merge: true });
  return res.status(200).json({ success: true, onboarding: { status: 'submitted', submittedAt: now, agreementAcceptedAt: now, hasW9: true, w9FileName: w9.fileName } });
};

// Payroll: records that approved, QuickBooks-synced timecards were paid, and
// optionally tells each technician. No money moves here; payment happens in
// QuickBooks or the bank, and this keeps the CRM in step with it.
const handlePayroll = async (req, res, user, action) => {
  const runs = adminDb.collection('payroll_runs');
  if (action === 'list_payroll_runs') {
    const snapshot = await runs.orderBy('createdAt', 'desc').limit(20).get();
    return res.status(200).json({ runs: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) });
  }

  if (action === 'undo_payroll_run') {
    const runId = clean(req.body?.runId, 128);
    if (!runId) return res.status(400).json({ error: 'A payroll run is required.' });
    const runRef = runs.doc(runId);
    const run = await runRef.get();
    if (!run.exists) return res.status(404).json({ error: 'Payroll run not found.' });
    if (run.data().status === 'undone') return res.status(409).json({ error: 'This payroll run was already undone.' });
    const now = nowIso();
    const batch = adminDb.batch();
    for (const id of run.data().entryIds || []) {
      batch.update(adminDb.collection('time_entries').doc(id), { payout: FieldValue.delete(), updatedAt: now });
    }
    batch.update(runRef, { status: 'undone', undoneAt: now, undoneByUid: user.uid });
    await batch.commit();
    await writeAudit({ actor: user, action: 'payroll-undone', entityType: 'payroll_run', entityId: runId, summary: `Undid payroll run for ${run.data().from} to ${run.data().to} (${(run.data().entryIds || []).length} timecards)`, source: 'api' });
    return res.status(200).json({ success: true });
  }

  // mark_paid
  const ids = [...new Set((Array.isArray(req.body?.timecardIds) ? req.body.timecardIds : []).map((id) => clean(id, 128)).filter(Boolean))];
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one timecard to mark paid.' });
  if (ids.length > 400) return res.status(400).json({ error: 'Mark at most 400 timecards at a time.' });
  const paidDate = clean(req.body?.paidDate, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDate)) return res.status(400).json({ error: 'A payment date is required.' });
  const method = PAYMENT_METHODS.includes(req.body?.method) ? req.body.method : 'Other';
  const reference = clean(req.body?.reference, 120);
  const notify = req.body?.notify === true;
  const from = clean(req.body?.from, 10);
  const to = clean(req.body?.to, 10);

  const snapshots = await adminDb.getAll(...ids.map((id) => adminDb.collection('time_entries').doc(id)));
  const problems = [];
  for (const snapshot of snapshots) {
    if (!snapshot.exists) { problems.push(`${snapshot.id}: not found`); continue; }
    const state = payrollState({ id: snapshot.id, ...snapshot.data() });
    if (state !== 'ready') problems.push(`${snapshot.data().date || snapshot.id}: ${state === 'paid' ? 'already marked paid' : state === 'not_in_qbo' ? 'not in QuickBooks yet' : state === 'voided' ? 'voided' : 'not fully approved'}`);
  }
  if (problems.length) return res.status(409).json({ error: `Nothing was marked paid. Fix these first: ${problems.slice(0, 8).join('; ')}${problems.length > 8 ? '…' : ''}` });

  const entries = snapshots.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
  const contractorSnap = await adminDb.collection('contractors').get();
  const contractorByUid = new Map(contractorSnap.docs.map((doc) => [doc.data().authUid, { id: doc.id, ...doc.data() }]));
  const summary = summarizePayroll(entries, (entry) => contractorByUid.get(entry.technicianUid)?.name || entry.technicianName || 'Unknown technician');
  const now = nowIso();
  const runRef = runs.doc();
  const batch = adminDb.batch();
  for (const entry of entries) {
    batch.update(adminDb.collection('time_entries').doc(entry.id), {
      payout: { status: 'paid', paidDate, method, reference, amount: entryPay(entry).total, runId: runRef.id, markedAt: now, markedByUid: user.uid },
      updatedAt: now,
    });
  }
  batch.set(runRef, {
    status: 'paid', from: from || entries.map((entry) => entry.date).sort()[0], to: to || entries.map((entry) => entry.date).sort().at(-1),
    paidDate, method, reference, entryIds: ids, total: summary.totals.total, hours: summary.totals.hours,
    technicians: summary.technicians.map((person) => ({ technicianUid: person.technicianUid, name: person.name, days: person.days, hours: person.hours, total: person.total })),
    notify, createdAt: now, createdByUid: user.uid, createdByEmail: user.email || '',
  });
  await batch.commit();

  const notices = [];
  if (notify) {
    for (const person of summary.technicians) {
      const contractor = contractorByUid.get(person.technicianUid);
      if (!contractor) { notices.push({ name: person.name, email: false, sms: false, note: 'no contractor profile' }); continue; }
      const notice = buildPaidNotice({ name: person.name, amount: person.total, days: person.days, hours: person.hours, from: from || paidDate, to: to || paidDate, method, paidDate });
      const { canEmail, canSms } = technicianNotifiable(contractor);
      const result = { name: person.name, email: false, sms: false };
      if (canEmail && contractor.email) {
        try { await sendEmail({ to: contractor.email, subject: notice.subject, text: notice.text, html: notice.html, type: 'payroll_paid' }); result.email = true; } catch (error) { result.note = error.message; }
      }
      if (canSms && contractor.mobile) {
        try { await sendSms({ to: contractor.mobile, body: notice.sms, type: 'payroll_paid' }); result.sms = true; } catch (error) { result.note = error.message; }
      }
      notices.push(result);
    }
    await runRef.update({ notices });
  }
  await writeAudit({ actor: user, action: 'payroll-paid', entityType: 'payroll_run', entityId: runRef.id, summary: `Marked ${ids.length} timecards paid (${summary.technicians.length} technicians, $${summary.totals.total.toFixed(2)}) by ${method}`, details: { from, to, paidDate, reference, notify }, source: 'api' });
  return res.status(200).json({ success: true, runId: runRef.id, total: summary.totals.total, notices });
};

export default async function handler(req, res) {
  if (handleAppCors(req, res)) return;
  if (req.query?.portalOperation === 'surveys') return surveyHandler(req, res);
  if (req.query?.portalOperation === 'clientPortal') return clientPortalHandler(req, res);
  if (req.query?.portalOperation === 'adminClientPortal') return adminClientPortalHandler(req, res);
  if (req.query?.portalOperation === 'jobEvents') return jobEventsHandler(req, res);
  if (req.query?.portalOperation === 'routeEstimate') return routeEstimateHandler(req, res);
  if (req.query?.portalOperation === 'community') return communityHandler(req, res);
  if (req.query?.portalOperation === 'triage') return triageHandler(req, res);
  try {
    const user = await getUser(req);
    if (req.query?.portalOperation === 'onboarding') return await handleOnboarding(req, res, user);
    if (req.method === 'GET' && req.query?.action === 'notifications') {
      if (!isAdminTier(user)) return res.status(403).json({ error: 'Administrator access required.' });
      const jobId = clean(req.query?.jobId, 120);
      if (!jobId) return res.status(400).json({ error: 'jobId is required.' });
      const snapshot = await adminDb.collection('notification_deliveries').where('jobId', '==', jobId).limit(200).get();
      const deliveries = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
      return res.status(200).json({ deliveries });
    }
    if (req.method === 'GET') {
      const entries = await entriesFor(user);
      const assignedJobs = await workOrdersFor(user);
      // Admin accounts are bootstrapped with both admin and contractor claims.
      // They do not necessarily have a linked contractor document, and the
      // admin timecard response must not depend on one existing.
      const contractor = !isAdminTier(user) && user.contractor === true
        ? await contractorProfileFor(user)
        : null;
      const jobs = await Promise.all(assignedJobs.map(async (job) => {
        const data = job.data();
        const attachments = await Promise.all((data.attachments || []).map(async (attachment) => {
          if (!attachment.storagePath) return attachment;
          const [url] = await adminStorage.file(attachment.storagePath).getSignedUrl({ action: 'read', version: 'v4', expires: Date.now() + 15 * 60 * 1000 });
          return { ...attachment, url };
        }));
        // Lets the technician UI disable Clock In with the same rule the server enforces.
        const depositBlocked = (await depositGateFor(job)).blocked;
        return { id: job.id, ...data, attachments, depositBlocked };
      }));
      return res.status(200).json({
        entries,
        assignedJobIds: assignedJobs.map((job) => job.id),
        // Contractors receive their work orders through this authenticated
        // server endpoint. Do not expose the whole jobs collection to them.
        jobs,
        activeEntry: entries.find((entry) => entry.active === true) || null,
        technicianSignature: contractor ? signatureFor(contractor) : '',
        notificationProfile: contractor ? {
          mobile: contractor.data().mobile || '',
          mobileVerified: contractor.data().mobileVerified === true,
          mobileVerificationDeferred: contractor.data().mobileVerificationDeferred === true,
          notificationPreferences: {
            email: contractor.data().notificationPreferences?.email !== false,
            sms: contractor.data().notificationPreferences?.sms !== false,
          },
        } : null,
        // Read-only fields (name/rate/employmentType/specialty) are admin-
        // managed elsewhere; skills/tools/certifications are the one part of
        // this a technician can edit themselves, via update_self_profile.
        selfProfile: contractor ? {
          id: contractor.id,
          name: contractor.data().name || '',
          email: contractor.data().email || '',
          specialty: contractor.data().specialty || '',
          rate: Number(contractor.data().rate || 0),
          employmentType: contractor.data().employmentType === 'w2_employee' ? 'w2_employee' : '1099_contractor',
          skills: Array.isArray(contractor.data().skills) ? contractor.data().skills : [],
          tools: Array.isArray(contractor.data().tools) ? contractor.data().tools : [],
          certifications: Array.isArray(contractor.data().certifications) ? contractor.data().certifications : [],
          profilePhotoUrl: contractor.data().profilePhotoUrl || '',
        } : null,
      });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

    const action = req.body?.action;
    if (action === 'mark_paid' || action === 'undo_payroll_run' || action === 'list_payroll_runs') {
      if (!isAdminTier(user)) return res.status(403).json({ error: 'Administrator access required.' });
      return await handlePayroll(req, res, user, action);
    }
    if (action === 'refresh_billing_readiness') {
      if (!isAdminTier(user)) return res.status(403).json({ error: 'Administrator access required.' });
      const jobs = await adminDb.collection('jobs').get();
      let ready = 0;
      for (const job of jobs.docs) if (await refreshJobBillingReadiness(job.id)) ready += 1;
      return res.status(200).json({ success: true, checked: jobs.size, ready });
    }
    if (action === 'retry_notification') {
      if (!isAdminTier(user)) return res.status(403).json({ error: 'Administrator access required.' });
      const deliveryId = clean(req.body?.deliveryId, 120);
      if (!deliveryId) return res.status(400).json({ error: 'deliveryId is required.' });
      const deliveryRef = adminDb.collection('notification_deliveries').doc(deliveryId);
      const delivery = await deliveryRef.get();
      if (!delivery.exists) return res.status(404).json({ error: 'Notification record not found.' });
      const data = delivery.data();
      // Phone numbers are never stored on delivery records (only a hash), so
      // a failed SMS can't be re-sent to just that recipient - re-run the
      // whole completion fan-out instead, which is safe to repeat manually.
      if (data.channel === 'sms') {
        const jobSnap = data.jobId ? await adminDb.collection('jobs').doc(data.jobId).get() : null;
        if (!jobSnap?.exists) return res.status(404).json({ error: 'The related job no longer exists.' });
        await sendCompletionNotifications({
          jobId: data.jobId,
          job: jobSnap.data(),
          completedByUid: jobSnap.data().completedByUid || '',
          completedAt: jobSnap.data().completedAt || nowIso(),
          totalHours: '',
          suppliesCost: 0,
          travelCost: 0,
          signatureStatus: jobSnap.data().signatureStatus || 'unknown',
        });
        return res.status(200).json({ success: true, resent: 'all_sms_recipients' });
      }
      if (data.channel === 'email' && Array.isArray(data.recipients) && data.recipients.length) {
        await sendEmail({ to: data.recipients, subject: `Retry: ${data.type || 'notification'}`, text: 'This is a retry of a previously failed TechSavvy notification. See the portal for full details.', html: '<p>This is a retry of a previously failed TechSavvy notification. See the portal for full details.</p>', jobId: data.jobId, type: data.type || 'retry' });
        return res.status(200).json({ success: true, resent: 'email' });
      }
      return res.status(422).json({ error: 'This notification cannot be retried automatically.' });
    }
    if (action === 'save_signature') {
      const contractor = await contractorProfileFor(user);
      const signatureDataUrl = req.body?.signatureDataUrl;
      if (typeof signatureDataUrl !== 'string' || !signatureDataUrl.startsWith('data:image/png;base64,') || signatureDataUrl.length > 400000) {
        return res.status(422).json({ error: 'Please provide a valid PNG signature smaller than 300 KB.' });
      }
      await contractor.ref.set({ signature: { dataUrl: signatureDataUrl, updatedAt: new Date().toISOString() } }, { merge: true });
      return res.status(200).json({ success: true, technicianSignature: signatureDataUrl });
    }
    if (action === 'clear_signature') {
      const contractor = await contractorProfileFor(user);
      await contractor.ref.set({ signature: { dataUrl: '', updatedAt: new Date().toISOString() } }, { merge: true });
      return res.status(200).json({ success: true, technicianSignature: '' });
    }
    if (action === 'save_notification_preferences') {
      const contractor = await contractorProfileFor(user);
      const mobile = normalizePhone(req.body?.mobile);
      if (mobile && !/^\+?[1-9]\d{9,14}$/.test(mobile)) {
        return res.status(422).json({ error: 'Enter a valid mobile number, including area code.' });
      }
      const emailEnabled = req.body?.emailEnabled !== false;
      const smsEnabled = req.body?.smsEnabled !== false;
      const update = { notificationPreferences: { email: emailEnabled, sms: smsEnabled } };
      // Changing the number invalidates any prior verification; the technician must re-verify.
      if (mobile !== (contractor.data().mobile || '')) {
        update.mobile = mobile;
        update.mobileVerified = false;
        update.mobileVerificationDeferred = false;
        update.smsConsent = { optedIn: false };
      }
      await contractor.ref.set(update, { merge: true });
      return res.status(200).json({ success: true, notificationPreferences: update.notificationPreferences });
    }
    if (action === 'delete_account') {
      // Self-service deletion for technicians (what the app's "Delete my account" calls).
      if (user.contractor !== true || isAdminTier(user)) {
        return res.status(403).json({ error: 'Only technician accounts can be deleted here. An administrator account is removed by another administrator.' });
      }
      if (req.body?.confirm !== 'DELETE') return res.status(422).json({ error: 'Type DELETE to confirm.' });
      if (!isRecentSignIn(user.auth_time)) {
        return res.status(401).json({ error: 'For your security, please sign in again to confirm it is you.', reauthRequired: true });
      }
      const contractor = await contractorProfileFor(user);
      const previousName = contractor.data().name || '';
      const stillClockedIn = await adminDb.collection('time_entries').where('technicianUid', '==', user.uid).where('active', '==', true).limit(1).get();
      if (!stillClockedIn.empty) return res.status(409).json({ error: 'You are clocked in. Clock out first, then delete your account.' });

      const now = nowIso();
      const retainedUntil = retentionEnd();
      const finished = new Set(['completed', 'complete', 'ready to invoice', 'field complete', 'invoiced', 'paid', 'closed', 'voided', 'cancelled', 'canceled']);

      // 1. Open work orders stop pointing at a profile that is going away.
      const assigned = await adminDb.collection('jobs').where('assignedTechIds', 'array-contains', contractor.id).get();
      const openJobs = assigned.docs.filter((job) => !finished.has(String(job.data().status || '').toLowerCase()));
      for (const job of openJobs) await job.ref.set(unassignedJobFields(job.data(), contractor.id, now), { merge: true });

      // 2. Precise GPS stamps on their time entries are personal data we do not need to keep.
      const entries = await adminDb.collection('time_entries').where('technicianUid', '==', user.uid).get();
      for (let i = 0; i < entries.docs.length; i += 400) {
        const batch = adminDb.batch();
        entries.docs.slice(i, i + 400).forEach((entry) => batch.update(entry.ref, { clockInLocation: FieldValue.delete(), clockOutLocation: FieldValue.delete() }));
        await batch.commit();
      }

      // 2b. Forum posts stay but lose their name and photos; follows and training progress are removed.
      const community = await scrubCommunityContent(user.uid).catch((error) => { console.error('Community scrub failed:', error); return { threads: 0, replies: 0 }; });

      // 3. Scrub the profile (keeping the pay/tax record), 4. remove the login, 5. cut the link.
      await contractor.ref.set({ ...scrubbedContractorFields(now, retainedUntil), authUid: user.uid }, { merge: true });
      await adminAuth.revokeRefreshTokens(user.uid);
      await adminAuth.deleteUser(user.uid);
      await contractor.ref.set({ authUid: null }, { merge: true });

      await writeAudit({ actor: { uid: user.uid, email: 'Deleted account' }, action: 'account.deleted', entityType: 'contractor', entityId: contractor.id, summary: 'A technician deleted their own account', details: { openJobsUnassigned: openJobs.length, retainedUntil, communityThreadsAnonymized: community.threads, communityRepliesAnonymized: community.replies }, source: 'api' }).catch(() => null);
      await sendPortalNotice({
        to: process.env.SUPPORT_EMAIL || 'support@techsavvytechs.com',
        subject: 'Technician account deleted',
        heading: 'A technician deleted their account',
        message: 'Their login and personal profile data are gone. Pay history and the W-9 are kept for tax records.',
        details: [['Former name', previousName || 'Unknown'], ['Profile id', contractor.id], ['Open work orders unassigned', String(openJobs.length)], ['Records kept until', retainedUntil.slice(0, 10)], ['To do', 'Remove or archive their QuickBooks vendor if needed']],
      });
      return res.status(200).json({ success: true, retainedUntil, openJobsUnassigned: openJobs.length });
    }
    if (action === 'update_self_profile') {
      const contractor = await contractorProfileFor(user);
      // Whitelisted fields only -- a technician may update their own skills,
      // tools, and certifications, never rate/employmentType/name/email,
      // which stay admin-managed (see ContractorRosterAdmin's TechProfileModal).
      const sanitizeTags = (value) => (Array.isArray(value) ? value : [])
        .map((tag) => String(tag || '').trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 40);
      const sanitizeCertifications = (value) => (Array.isArray(value) ? value : [])
        .map((cert) => ({
          id: String(cert?.id || '').slice(0, 40) || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: String(cert?.name || '').trim().slice(0, 80),
          expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(cert?.expiryDate) ? cert.expiryDate : '',
        }))
        .filter((cert) => cert.name)
        .slice(0, 40);
      const update = {
        skills: sanitizeTags(req.body?.skills),
        tools: sanitizeTags(req.body?.tools),
        certifications: sanitizeCertifications(req.body?.certifications),
      };
      // Photo is optional in the request: omit the key to leave it alone, send
      // '' to remove it, or a resized image data URL to replace it.
      if (req.body?.profilePhotoUrl !== undefined) {
        const photo = String(req.body.profilePhotoUrl || '');
        if (photo && !(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) && photo.length <= 200000)) {
          return res.status(422).json({ error: 'Choose a smaller image (JPEG, PNG or WebP).' });
        }
        update.profilePhotoUrl = photo;
      }
      await contractor.ref.set(update, { merge: true });
      return res.status(200).json({ success: true, selfProfile: update });
    }
    if (action === 'send_mobile_code') {
      const contractor = await contractorProfileFor(user);
      if (rateLimited(req, `contractor-verify:${user.uid}`, 4, 30 * 60 * 1000)) {
        return res.status(429).json({ error: 'Please wait before requesting another code.' });
      }
      const mobile = contractor.data().mobile;
      if (!mobile) return res.status(422).json({ error: 'Save a mobile number before requesting a code.' });
      const code = String(randomInt(100000, 1000000));
      await contractor.ref.set({
        verificationCodeHash: verificationHash(user.uid, code),
        verificationExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verificationAttempts: 0,
      }, { merge: true });
      const delivery = await sendSms({
        to: mobile,
        body: `${code} is your TechSavvy technician portal verification code. It expires in 10 minutes.`,
        type: 'contractor_verification',
        important: true,
      }).catch(() => null);
      if (!delivery) return res.status(503).json({ error: 'The verification text could not be delivered. Please try again shortly or contact TechSavvy.' });
      if (delivery.skipped) return res.status(503).json({ error: 'Text verification is not configured yet.' });
      return res.status(202).json({ success: true });
    }
    if (action === 'verify_mobile_code') {
      const contractor = await contractorProfileFor(user);
      const data = contractor.data();
      if (!data.verificationCodeHash) return res.status(404).json({ error: 'Request a verification code first.' });
      if (Date.parse(data.verificationExpiresAt) < Date.now() || Number(data.verificationAttempts || 0) >= 5) {
        return res.status(410).json({ error: 'The code expired. Request a new one.' });
      }
      const valid = safeEqual(verificationHash(user.uid, clean(req.body?.code, 6)), data.verificationCodeHash);
      if (!valid) {
        await contractor.ref.set({ verificationAttempts: Number(data.verificationAttempts || 0) + 1 }, { merge: true });
        return res.status(422).json({ error: 'The verification code is incorrect.' });
      }
      await contractor.ref.set({
        mobileVerified: true,
        mobileVerificationDeferred: false,
        mobileVerifiedAt: nowIso(),
        smsConsent: { optedIn: true, consentedAt: nowIso() },
        verificationCodeHash: '',
        verificationExpiresAt: '',
      }, { merge: true });
      return res.status(200).json({ success: true });
    }
    if (action === 'defer_mobile_verification') {
      const contractor = await contractorProfileFor(user);
      await contractor.ref.set({
        mobileVerified: false,
        mobileVerificationDeferred: true,
        verificationCodeHash: '',
        verificationExpiresAt: '',
        smsConsent: { optedIn: false },
      }, { merge: true });
      return res.status(200).json({ success: true });
    }
    if (action === 'request_void_timecard') {
      if (user.contractor !== true || user.admin === true) return res.status(403).json({ error: 'Technician access required.' });
      const reason = cleanReason(req.body?.reason);
      if (!reason) return res.status(422).json({ error: 'Please explain why this submission should be voided.' });
      const docRef = adminDb.collection('time_entries').doc(String(req.body?.timecardId || ''));
      const snapshot = await docRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const entry = snapshot.data();
      if (entry.technicianUid !== user.uid) return res.status(403).json({ error: 'You can only request changes to your own submissions.' });
      if (entry.status !== 'rejected') return res.status(409).json({ error: 'A submission can be voided by agreement after it has been rejected.' });
      if (entry.active) return res.status(409).json({ error: 'Stop the active shift before requesting a void.' });
      if (entry.qbStatus === 'synced') return res.status(409).json({ error: 'QuickBooks-synced records cannot be voided in the portal.' });
      const now = new Date().toISOString();
      const update = { voidStatus: 'requested', voidRequestedAt: now, voidRequestedByUid: user.uid, voidRequestReason: reason, updatedAt: now };
      await docRef.set(update, { merge: true });
      const contractor = await contractorProfileFor(user);
      await sendPortalNotice({
        to: process.env.SUPPORT_EMAIL,
        subject: `Void requested: ${entry.jobSite || 'time submission'}`,
        heading: 'Technician requested a void',
        message: `${contractor.data().name || 'A technician'} requested that a rejected submission be voided.`,
        details: [['Job', entry.jobSite || 'Unknown'], ['Service date', entry.date || 'Unknown'], ['Reason', reason]],
      });
      return res.status(200).json({ success: true, entry: { id: snapshot.id, ...entry, ...update } });
    }
    // A technician can take back their own submission by mistake (wrong job, wrong day) until the
    // office starts approving it. It is recorded as a voided entry, never deleted.
    if (action === 'withdraw_timecard') {
      if (user.contractor !== true || user.admin === true) return res.status(403).json({ error: 'Technician access required.' });
      const docRef = adminDb.collection('time_entries').doc(String(req.body?.timecardId || ''));
      const snapshot = await docRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const entry = snapshot.data();
      if (entry.technicianUid !== user.uid) return res.status(403).json({ error: 'You can only withdraw your own submissions.' });
      if (entry.active) return res.status(409).json({ error: 'Stop the active shift before withdrawing it.' });
      if (entry.status === 'voided') return res.status(409).json({ error: 'This submission is already withdrawn.' });
      if (entry.qbStatus === 'synced') return res.status(409).json({ error: 'This entry is already in QuickBooks. Ask the office to correct it.' });
      const started = ['laborStatus', 'suppliesStatus', 'travelStatus', 'bonusStatus'].some((field) => entry[field] === 'approved') || entry.status === 'approved';
      if (started || entry.status !== 'pending') return res.status(409).json({ error: 'The office has already started reviewing this entry. Ask them to void it.' });
      if (entry.completionIntent === 'final') return res.status(409).json({ error: 'This entry marked the job complete. Ask the office to void it so the job status can be reset.' });
      if (entry.voidStatus === 'requested') return res.status(409).json({ error: 'A void is already requested for this entry.' });
      const now = new Date().toISOString();
      const update = { status: 'voided', voidStatus: 'voided', voidedAt: now, voidedByUid: user.uid, voidedByRole: 'technician', voidReason: 'Withdrawn by the technician before review', withdrawnByTechnician: true, updatedAt: now };
      await docRef.set(update, { merge: true });
      await refreshJobBillingReadiness(entry.jobId);
      const contractor = await contractorProfileFor(user).catch(() => null);
      await sendPortalNotice({
        to: process.env.SUPPORT_EMAIL,
        subject: `Time entry withdrawn: ${entry.jobSite || 'time submission'}`,
        heading: 'Technician withdrew a time entry',
        message: `${contractor?.data()?.name || 'A technician'} withdrew a pending submission before review. It is kept in voided history.`,
        details: [['Job', entry.jobSite || 'Unknown'], ['Service date', entry.date || 'Unknown'], ['Hours', String(entry.totalHours || '')]],
      }).catch((error) => console.error('Withdraw notice failed:', error));
      return res.status(200).json({ success: true, entry: { id: snapshot.id, ...entry, ...update } });
    }
    if (action === 'void_timecard') {
      if (!isAdminTier(user) && user.technicianLead !== true) return res.status(403).json({ error: 'Administrator access required.' });
      const reason = cleanReason(req.body?.reason);
      if (!reason) return res.status(422).json({ error: 'A reason is required to void this submission.' });
      const docRef = adminDb.collection('time_entries').doc(String(req.body?.timecardId || ''));
      const snapshot = await docRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const entry = snapshot.data();
      try {
        await requireLeadOrAdmin(user, entry);
      } catch (error) {
        return res.status(error.statusCode || 403).json({ error: error.message });
      }
      if (entry.active) return res.status(409).json({ error: 'An active shift cannot be voided.' });
      if (entry.qbStatus === 'synced') return res.status(409).json({ error: 'This entry is already synced to QuickBooks and cannot be voided in the portal.' });
      if (entry.status === 'voided') return res.status(409).json({ error: 'This submission is already voided.' });
      const now = new Date().toISOString();
      const agreed = entry.voidStatus === 'requested';
      const update = { status: 'voided', voidStatus: 'voided', voidedAt: now, voidedByUid: user.uid, voidedByRole: 'admin', voidReason: reason, voidAgreedByTechnician: agreed, updatedAt: now };
      await docRef.set(update, { merge: true });
      let techEmail = entry.technicianEmail;
      let techName = entry.technicianName;
      if (!techEmail && entry.technicianUid) {
        const contractor = await adminDb.collection('contractors').where('authUid', '==', entry.technicianUid).limit(1).get();
        if (!contractor.empty) ({ email: techEmail, name: techName } = contractor.docs[0].data());
      }
      await sendPortalNotice({
        to: techEmail,
        subject: `Submission voided: ${entry.jobSite || 'time entry'}`,
        heading: 'Time submission voided',
        message: `Hello ${techName || 'there'}, this submission has been removed from active review. It was not permanently deleted.`,
        details: [['Job', entry.jobSite || 'Unknown'], ['Service date', entry.date || 'Unknown'], ['Reason', reason], ['Agreement', agreed ? 'Technician requested the void' : 'Administrative void']],
      });
      return res.status(200).json({ success: true, entry: { id: snapshot.id, ...entry, ...update } });
    }
    if (action === 'reverse_synced_timecard') {
      if (!isAdminTier(user)) return res.status(403).json({ error: 'Administrator access required.' });
      const reason = cleanReason(req.body?.reason);
      if (!reason) return res.status(422).json({ error: 'Explain why this approved submission is being reversed.' });
      const docRef = adminDb.collection('time_entries').doc(String(req.body?.timecardId || ''));
      const snapshot = await docRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const entry = snapshot.data();
      if (entry.active) return res.status(409).json({ error: 'An active shift cannot be reversed.' });
      if (entry.qbStatus !== 'synced') return res.status(409).json({ error: 'Only a QuickBooks-synced submission can use this reversal.' });
      if (entry.payout?.status === 'paid') return res.status(409).json({ error: 'This timecard is marked paid. Undo its payroll run first, then reverse it.' });
      const now = new Date().toISOString();
      await docRef.set({ correctionStatus: 'reversing', correctionReason: reason, correctionRequestedAt: now, correctionRequestedByUid: user.uid, updatedAt: now }, { merge: true });
      try {
        const qboReversal = await reverseQBOTimecard({ id: snapshot.id, ...entry });
        const update = {
          status: 'correction_pending',
          ...(entry.laborStatus ? { laborStatus: entry.laborStatus === 'approved' ? 'reversed' : entry.laborStatus } : {}),
          ...(entry.suppliesStatus ? { suppliesStatus: entry.suppliesStatus === 'approved' ? 'reversed' : entry.suppliesStatus } : {}),
          ...(entry.travelStatus ? { travelStatus: entry.travelStatus === 'approved' ? 'reversed' : entry.travelStatus } : {}),
          ...(entry.bonusStatus ? { bonusStatus: entry.bonusStatus === 'approved' ? 'reversed' : entry.bonusStatus } : {}),
          qbStatus: 'reversed', qboReversedAt: now, qboReversedByUid: user.uid, qboReversal,
          correctionStatus: 'awaiting_technician', correctionReason: reason, updatedAt: now,
        };
        await docRef.set(update, { merge: true });
        let techEmail = entry.technicianEmail;
        let techName = entry.technicianName;
        if (!techEmail && entry.technicianUid) {
          const contractor = await adminDb.collection('contractors').where('authUid', '==', entry.technicianUid).limit(1).get();
          if (!contractor.empty) ({ email: techEmail, name: techName } = contractor.docs[0].data());
        }
        await sendPortalNotice({
          to: techEmail,
          subject: `Correction requires acknowledgment: ${entry.jobSite || 'time entry'}`,
          heading: 'Approved time entry corrected',
          message: `Hello ${techName || 'there'}, TechSavvy found an error in an approved submission. The incorrect QuickBooks transaction has been reversed. Please sign in to agree or dispute the correction.`,
          details: [['Job', entry.jobSite || 'Unknown'], ['Service date', entry.date || 'Unknown'], ['Submitted hours', `${entry.totalHours || 0}`], ['Reason', reason]],
        });
        return res.status(200).json({ success: true, entry: { id: snapshot.id, ...entry, ...update } });
      } catch (error) {
        await docRef.set({ correctionStatus: 'reversal_failed', correctionError: error.message, updatedAt: new Date().toISOString() }, { merge: true });
        return res.status(502).json({ error: `QuickBooks reversal failed. Nothing was voided in the portal. ${error.message}` });
      }
    }
    if (action === 'respond_timecard_correction') {
      if (user.contractor !== true || user.admin === true) return res.status(403).json({ error: 'Technician access required.' });
      const agreed = req.body?.agreed === true;
      const responseNote = cleanReason(req.body?.responseNote);
      if (!agreed && !responseNote) return res.status(422).json({ error: 'Explain why you dispute this correction.' });
      const docRef = adminDb.collection('time_entries').doc(String(req.body?.timecardId || ''));
      const snapshot = await docRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const entry = snapshot.data();
      if (entry.technicianUid !== user.uid) return res.status(403).json({ error: 'You can only respond to your own correction.' });
      if (entry.correctionStatus !== 'awaiting_technician') return res.status(409).json({ error: 'This correction is not awaiting your response.' });
      const now = new Date().toISOString();
      const update = agreed
        ? { status: 'voided', voidStatus: 'voided', voidedAt: now, voidReason: entry.correctionReason, voidAgreedByTechnician: true, correctionStatus: 'agreed', correctionRespondedAt: now, correctionResponseNote: responseNote, updatedAt: now }
        : { status: 'correction_disputed', correctionStatus: 'disputed', correctionRespondedAt: now, correctionResponseNote: responseNote, updatedAt: now };
      await docRef.set(update, { merge: true });
      await sendPortalNotice({
        to: process.env.SUPPORT_EMAIL,
        subject: `Time correction ${agreed ? 'accepted' : 'disputed'}: ${entry.jobSite || 'time entry'}`,
        heading: `Technician ${agreed ? 'accepted' : 'disputed'} a correction`,
        message: agreed ? 'The corrected entry is now closed and retained in voided history.' : 'The QuickBooks reversal remains in place, but this correction needs administrator review.',
        details: [['Job', entry.jobSite || 'Unknown'], ['Service date', entry.date || 'Unknown'], ['Reason', entry.correctionReason || 'Not provided'], ['Technician response', responseNote || 'Accepted']],
      });
      return res.status(200).json({ success: true, entry: { id: snapshot.id, ...entry, ...update } });
    }
    if (action === 'void_job') {
      if (!isAdminTier(user)) return res.status(403).json({ error: 'Administrator access required.' });
      const reason = cleanReason(req.body?.reason);
      if (!reason) return res.status(422).json({ error: 'A reason is required to void this work order.' });
      const jobRef = adminDb.collection('jobs').doc(String(req.body?.jobId || ''));
      const snapshot = await jobRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Work order not found.' });
      const job = snapshot.data();
      if (job.status === 'voided') return res.status(409).json({ error: 'This work order is already voided.' });
      const relatedEntries = await adminDb.collection('time_entries').where('jobId', '==', snapshot.id).get();
      if (relatedEntries.docs.some((entry) => entry.data().active === true)) return res.status(409).json({ error: 'A technician is currently clocked in to this work order. Stop that shift before voiding it.' });
      const now = new Date().toISOString();
      const update = { status: 'voided', voidStatus: 'voided', voidedAt: now, voidedByUid: user.uid, voidedByRole: 'admin', voidReason: reason, updatedAt: now };
      await jobRef.set(update, { merge: true });
      // A cancelled job keeps its paid deposit as a customer credit, applied
      // to their next invoice. Only deposits still "held" (not already applied
      // to a final invoice) convert, so this can never double-credit.
      const depositInvoices = (await adminDb.collection('invoices').where('jobId', '==', snapshot.id).get()).docs
        .filter((doc) => isDepositPaid({ id: doc.id, ...doc.data() }) && (doc.data().depositCredit?.status || 'held') === 'held');
      let creditedTotal = 0;
      for (const deposit of depositInvoices) {
        const customerRef = await customerRefForJob(job);
        if (!customerRef) break;
        const amount = Number(deposit.data().amountPaid ?? deposit.data().total ?? 0);
        await customerRef.set({ creditBalance: FieldValue.increment(amount) }, { merge: true });
        await deposit.ref.set({ depositCredit: { status: 'credit', creditedAt: now, creditedForVoidedJobId: snapshot.id } }, { merge: true });
        creditedTotal += amount;
      }
      const contractors = await adminDb.collection('contractors').get();
      const assigned = Array.isArray(job.assignedTechIds) ? job.assignedTechIds : [job.assignedTechId || 'ALL'];
      const recipients = contractors.docs.filter((contractor) => assigned.includes('ALL') || assigned.includes(contractor.id));
      await Promise.all(recipients.map((contractor) => sendPortalNotice({
        to: contractor.data().email,
        subject: `Work order voided: ${job.name || snapshot.id}`,
        heading: 'Work order voided',
        message: `Hello ${contractor.data().name || 'there'}, this work order has been removed from your active assignments.`,
        details: [['Work order', job.workOrderNumber || snapshot.id], ['Job', job.name || 'Unknown'], ['Reason', reason]],
      })));
      return res.status(200).json({ success: true, job: { id: snapshot.id, ...job, ...update }, depositCredited: creditedTotal });
    }
    if (action === 'start') {
      const jobId = req.body?.jobId;
      const job = (await workOrdersFor(user)).find((candidate) => candidate.id === jobId);
      if (!job) return res.status(403).json({ error: 'You are not assigned to this work order.' });
      if (job.data().status === 'voided') return res.status(409).json({ error: 'This work order has been voided and is no longer active.' });
      if ((await depositGateFor(job)).blocked) return res.status(409).json({ error: DEPOSIT_DUE_MESSAGE, depositRequired: true });
      const now = new Date();
      // The time clock is the default way to log a shift; manual entry is only
      // a fallback for when a tech forgot to clock in onsite. Whichever method
      // is used first for a job on a given day wins -- a second attempt via the
      // other method is rejected rather than creating a duplicate, double-paid,
      // double-billed entry.
      const alreadyLoggedToday = await adminDb.collection('time_entries')
        .where('technicianUid', '==', user.uid)
        .where('jobId', '==', jobId)
        .where('date', '==', businessDate(now))
        .get();
      if (alreadyLoggedToday.docs.some((doc) => doc.data().status !== 'voided')) {
        return res.status(409).json({ error: 'You already have hours logged for this job today. No need to clock in again.' });
      }
      const entry = {
        jobId,
        jobSite: job.data().name,
        address: job.data().address || 'Address on file',
        date: businessDate(now),
        clockIn: businessClock(now),
        clockInAt: now.toISOString(),
        clockOut: '',
        breakMinutes: 0,
        totalHours: '0.00',
        rate: Number(job.data().hourlyRate ?? 55),
        suppliesCost: 0,
        travelCost: 0,
        laborStatus: 'pending',
        suppliesStatus: 'pending',
        travelStatus: 'pending',
        status: 'pending',
        qbStatus: 'pending',
        photos: [],
        notes: '',
        technicianUid: user.uid,
        active: true,
        clockInLocation: cleanLocation(req.body?.location),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      // A transaction closes the window between checking for an active shift
      // and creating the new one, so two concurrent clock-ins can't both land.
      try {
        const created = await adminDb.runTransaction(async (tx) => {
          const activeSnap = await tx.get(
            adminDb.collection('time_entries').where('technicianUid', '==', user.uid).where('active', '==', true).limit(1),
          );
          if (!activeSnap.empty) {
            throw Object.assign(new Error(`You are already clocked in at ${activeSnap.docs[0].data().jobSite}.`), { status: 409 });
          }
          const ref = adminDb.collection('time_entries').doc();
          tx.set(ref, entry);
          return { id: ref.id, ...entry };
        });
        return res.status(201).json({ entry: created });
      } catch (error) {
        return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not start the shift.' });
      }
    }
    const existingEntries = await entriesFor(user);
    const activeEntry = existingEntries.find((entry) => entry.active === true);
    if (action === 'stop') {
      if (!activeEntry) return res.status(409).json({ error: 'There is no active shift to stop.' });
      const ended = new Date();
      const started = new Date(activeEntry.clockInAt || activeEntry.clockIn);
      const rawHours = Math.max(0, (ended.getTime() - started.getTime()) / 3600000);
      // The live clock has no break/pause control, so an unrecorded lunch would
      // otherwise be billed to the customer and paid to the technician as worked
      // time. Auto-deduct a standard 30-minute meal break for any shift long
      // enough to plausibly include one, matching the manual log form's default.
      const breakMinutes = rawHours > 5 ? 30 : 0;
      const totalHours = Math.max(0, rawHours - breakMinutes / 60).toFixed(2);
      const update = { clockOut: businessClock(ended), clockOutAt: ended.toISOString(), breakMinutes, totalHours, active: false, clockOutLocation: cleanLocation(req.body?.location), updatedAt: ended.toISOString() };
      await adminDb.collection('time_entries').doc(activeEntry.id).set(update, { merge: true });
      return res.status(200).json({ entry: { ...activeEntry, ...update } });
    }
    if (action === 'submit_manual_log') {
      const jobId = req.body?.jobId;
      const jobSite = req.body?.jobSite;
      const address = req.body?.address;
      const date = req.body?.date;
      const clockIn = req.body?.clockIn;
      const clockOut = req.body?.clockOut;
      const breakMinutes = Number(req.body?.breakMinutes) || 0;
      const totalHours = req.body?.totalHours;
      const requestedRate = Number(req.body?.rate) || 55;
      const suppliesCost = Number(req.body?.suppliesCost) || 0;
      const suppliesItems = Array.isArray(req.body?.suppliesItems) ? req.body.suppliesItems : [];
      const travelCost = Number(req.body?.travelCost) || 0;
      const notes = req.body?.notes || '';
      const photos = Array.isArray(req.body?.photos) ? req.body.photos : [];
      // Notes and photos are shown to the customer in the client portal unless
      // the technician or office ticks "keep internal" on the log form.
      const customerHidden = req.body?.customerHidden === true;
      const completionIntent = req.body?.completionIntent === 'final' ? 'final' : 'progress';
      const allowedExceptionReasons = new Set(['customer_unavailable', 'customer_declined', 'remote_unattended', 'not_required_for_visit', 'other']);
      const signatureExceptionReason = allowedExceptionReasons.has(req.body?.signatureExceptionReason) ? req.body.signatureExceptionReason : '';
      const signatureExceptionNotes = cleanReason(req.body?.signatureExceptionNotes);
      const onBehalfOfContractorId = clean(req.body?.onBehalfOfContractorId, 200);
      if (onBehalfOfContractorId && !isAdminTier(user)) {
        return res.status(403).json({ error: 'Only an administrator can log hours on behalf of another technician.' });
      }

      let assignedJob = null;
      let existingLiveEntry = null;
      let onBehalfOf = null;
      if (jobId) {
        assignedJob = (await workOrdersFor(user)).find((candidate) => candidate.id === jobId) || null;
        if (!assignedJob) return res.status(403).json({ error: 'You are not assigned to this work order.' });
        if (['voided', 'completed', 'closed', 'cancelled', 'canceled'].includes(String(assignedJob.data().status || '').toLowerCase())) {
          return res.status(409).json({ error: 'This work order is no longer open for new submissions.' });
        }
        if (onBehalfOfContractorId) {
          try {
            onBehalfOf = await resolveOnBehalfOf(onBehalfOfContractorId, assignedJob);
          } catch (error) {
            return res.status(error.status || 400).json({ error: error.message });
          }
        }
        // Manual entry creates the same billable hours as clocking in, so it
        // can't be used to get around the deposit.
        if ((await depositGateFor(assignedJob)).blocked) return res.status(409).json({ error: DEPOSIT_DUE_MESSAGE, depositRequired: true });
        // Techs routinely revisit today's entry for this job afterward to
        // attach supplies, travel, notes, photos, or mark it complete --
        // whether that entry came from the time clock or an earlier manual
        // submission. Either way this submission updates that same entry in
        // place (below, the clock-derived hours/times are always kept as-is
        // when one exists) rather than creating a second, competing entry, so
        // there's no double-counting risk from allowing it.
        const alreadyLoggedToday = await adminDb.collection('time_entries')
          .where('technicianUid', '==', onBehalfOf ? onBehalfOf.technicianUid : user.uid)
          .where('jobId', '==', jobId)
          .where('date', '==', date || businessDate(new Date()))
          .get();
        const existingNonVoided = alreadyLoggedToday.docs.find((doc) => doc.data().status !== 'voided');
        existingLiveEntry = existingNonVoided || null;
      }
      // A technician's self-reported rate is only used for ad-hoc entries with
      // no assigned work order. Once a real job is matched, its administrator-set
      // hourlyRate is authoritative so a contractor cannot inflate their own pay.
      const rate = assignedJob ? Number(assignedJob.data().hourlyRate ?? 55) : requestedRate;

      let completionUpdate = null;
      if (completionIntent === 'final') {
        if (!assignedJob) return res.status(422).json({ error: 'An administrator-issued work order is required for final completion.' });
        const job = assignedJob.data();
        const hasSignedWorkOrder = Array.isArray(job.signedWorkOrders) && job.signedWorkOrders.length > 0;
        if (job.signatureRequired === true && !hasSignedWorkOrder) {
          return res.status(409).json({ error: 'The administrator requires a signed work order before this job can be completed.' });
        }
        if (!hasSignedWorkOrder && !signatureExceptionReason) {
          return res.status(422).json({ error: 'Obtain the customer signature or document why it was not needed or available.' });
        }
        if (!hasSignedWorkOrder && signatureExceptionReason === 'other' && !signatureExceptionNotes) {
          return res.status(422).json({ error: 'Explain the customer-signature exception.' });
        }
        const completedAt = new Date().toISOString();
        // Hours logged against a job that is already invoiced/paid must not drag
        // it back to Completed (and from there to Ready to Invoice).
        const alreadyBilled = ['invoiced', 'paid'].includes(String(assignedJob.data().status || '').toLowerCase());
        completionUpdate = {
          ...(alreadyBilled ? {} : { status: 'Completed' }),
          completionStatus: 'completed',
          completedAt,
          completedByUid: user.uid,
          signatureStatus: hasSignedWorkOrder ? 'signed' : 'technician_exception',
          updatedAt: completedAt,
          ...(!hasSignedWorkOrder ? { signatureException: { reason: signatureExceptionReason, notes: signatureExceptionNotes, technicianUid: onBehalfOf ? onBehalfOf.technicianUid : user.uid, createdAt: completedAt } } : {}),
        };
      }

      const now = new Date();
      const existingData = existingLiveEntry?.data();
      // Receipt photos were uploaded from the phone into this technician's own folder.
      // Keep only references that point there for this job, and only files that really
      // exist in Storage as images, then add them to any receipts already on the timecard.
      const verifiedReceipts = [];
      for (const receipt of sanitizeReceiptRefs(req.body?.receipts, { jobId: jobId || '', uid: user.uid, bucket: adminStorage.name })) {
        try {
          const [metadata] = await adminStorage.file(receipt.path).getMetadata();
          if (isAcceptableReceiptFile(metadata)) verifiedReceipts.push({ ...receipt, contentType: metadata.contentType, size: Number(metadata.size), uploadedAt: new Date().toISOString() });
        } catch { /* a missing file is simply not attached */ }
      }
      // Adding supplies/travel/notes/photos/completion to an already-clocked
      // shift: keep the authoritative clock-derived hours untouched (don't
      // let the pre-filled form fields overwrite them), preserve laborStatus
      // as-is (hours haven't changed), and only put suppliesStatus/travelStatus
      // back to pending because this submission may be adding them for the
      // first time.
      const isLaborActive = Number(totalHours || existingData?.totalHours || 0) > 0;
      const isSuppliesActive = Number(suppliesCost) > 0;
      const isTravelActive = Number(travelCost) > 0;
      const laborStatus = existingData?.laborStatus || 'pending';
      const suppliesStatus = isSuppliesActive ? 'pending' : (existingData?.suppliesStatus || 'pending');
      const travelStatus = isTravelActive ? 'pending' : (existingData?.travelStatus || 'pending');
      const overallStatus = completionUpdate
        ? (existingData?.status || 'pending')
        : ((!isLaborActive || laborStatus === 'approved') && (!isSuppliesActive || suppliesStatus === 'approved') && (!isTravelActive || travelStatus === 'approved')
          ? 'approved'
          : (existingData?.status && existingData.status !== 'pending' ? existingData.status : 'pending'));
      const entry = {
        jobId: jobId || '',
        jobSite: jobSite || 'Custom Job Site',
        address: address || 'Address on file',
        date: date || businessDate(now),
        ...(existingLiveEntry ? {
          clockIn: existingData.clockIn,
          clockOut: existingData.clockOut,
          // A manual-origin entry never had these -- Firestore rejects an
          // explicit `undefined` field outright, so this must be `null`, not
          // left as whatever existingData.clockInAt happens to be.
          clockInAt: existingData.clockInAt ?? null,
          clockOutAt: existingData.clockOutAt ?? null,
          breakMinutes: existingData.breakMinutes,
          totalHours: existingData.totalHours,
        } : {
          clockIn: clockIn || '07:00',
          clockOut: clockOut || '15:30',
          breakMinutes,
          totalHours: totalHours || '8.50',
        }),
        rate,
        suppliesCost,
        suppliesItems,
        travelCost,
        laborStatus,
        suppliesStatus,
        travelStatus,
        notes,
        status: overallStatus,
        qbStatus: existingData?.qbStatus || 'pending',
        photos,
        customerHidden,
        receipts: mergeReceipts(existingData?.receipts, verifiedReceipts),
        completionIntent,
        signatureDisposition: completionIntent === 'final' ? (completionUpdate?.signatureStatus || 'signed') : 'not_applicable',
        ...(completionIntent === 'final' && completionUpdate?.signatureStatus === 'technician_exception' ? { signatureExceptionReason, signatureExceptionNotes } : {}),
        technicianUid: onBehalfOf ? onBehalfOf.technicianUid : user.uid,
        ...(onBehalfOf ? { loggedByUid: user.uid, loggedByLabel: user.email || user.name || 'Administrator', loggedOnBehalfOf: true } : {}),
        active: false,
        createdAt: existingData?.createdAt || now.toISOString(),
        updatedAt: now.toISOString(),
      };

      const entryRef = existingLiveEntry ? existingLiveEntry.ref : adminDb.collection('time_entries').doc();
      let notifyCompletion = false;
      if (assignedJob && completionUpdate) {
        // A transaction closes the window between checking completionNotifiedAt
        // and setting it, so a double-submit (double-click, retry) can only
        // ever trigger the notification fan-out once for this job.
        notifyCompletion = await adminDb.runTransaction(async (tx) => {
          const freshJob = await tx.get(assignedJob.ref);
          const alreadyNotified = Boolean(freshJob.data()?.completionNotifiedAt);
          tx.set(entryRef, entry);
          tx.set(assignedJob.ref, {
            ...completionUpdate,
            ...(alreadyNotified ? {} : { completionNotifiedAt: completionUpdate.completedAt }),
          }, { merge: true });
          return !alreadyNotified;
        });
      } else {
        await entryRef.set(entry);
      }
      // A job can be marked complete with its time entry already approved from
      // earlier (e.g. the tech logged progress, an admin approved the labor
      // line, then the tech comes back and finalizes it) -- completion alone
      // never used to re-check billing readiness, so a job could sit fully
      // done and fully approved but permanently stuck out of "Ready to
      // Invoice" until someone happened to touch an approval again.
      if (assignedJob && completionUpdate) await refreshJobBillingReadiness(assignedJob.id);

      if (notifyCompletion) {
        await sendCompletionNotifications({
          jobId: assignedJob.id,
          job: { ...assignedJob.data(), ...completionUpdate },
          completedByUid: user.uid,
          completedAt: completionUpdate.completedAt,
          totalHours: entry.totalHours,
          suppliesCost: entry.suppliesCost,
          travelCost: entry.travelCost,
          signatureStatus: completionUpdate.signatureStatus,
        }).catch((error) => console.error('Completion notification fan-out failed:', error));
      }

      if (assignedJob && completionUpdate?.signatureStatus === 'technician_exception') {
        await sendPortalNotice({
          to: process.env.SUPPORT_EMAIL || 'support@techsavvytechs.com',
          subject: `Customer signature exception: ${assignedJob.data().name || jobSite || 'completed work order'}`,
          heading: 'Work order completed without customer signature',
          message: 'A technician used the permitted exception workflow. Review the reason in the administrator work-order record.',
          details: [['Work order', assignedJob.data().workOrderNumber || assignedJob.id], ['Job', assignedJob.data().name || jobSite || 'Unknown'], ['Reason', signatureExceptionReason], ['Notes', signatureExceptionNotes || 'None provided']],
        });
      }
      return res.status(201).json({ entry: { id: entryRef.id, ...entry }, ...(assignedJob && completionUpdate ? { job: { id: assignedJob.id, ...assignedJob.data(), ...completionUpdate } } : {}) });
    }

    if (action === 'approve_item') {
      if (!isAdminTier(user) && user.technicianLead !== true) {
        return res.status(403).json({ error: 'Administrator access required.' });
      }

      const { timecardId, itemType, status, feedback } = req.body;
      if (!timecardId || !itemType || !status) {
        return res.status(400).json({ error: 'Missing required fields.' });
      }

      const docRef = adminDb.collection('time_entries').doc(timecardId);
      const snapshot = await docRef.get();
      if (!snapshot.exists) {
        return res.status(404).json({ error: 'Time entry not found.' });
      }
      try {
        await requireLeadOrAdmin(user, snapshot.data());
      } catch (error) {
        return res.status(error.statusCode || 403).json({ error: error.message });
      }
      if (snapshot.data().status === 'voided') {
        return res.status(409).json({ error: 'Voided submissions cannot be approved or changed.' });
      }

      const updates = {
        [`${itemType}Status`]: status,
        updatedAt: new Date().toISOString()
      };

      if (status === 'rejected' && feedback) {
        updates[`${itemType}Feedback`] = feedback;
      }

      await docRef.update(updates);

      const updatedSnap = await docRef.get();
      const updatedTimecard = { id: updatedSnap.id, ...updatedSnap.data() };

      const isLaborActive = updatedTimecard.totalHours && Number(updatedTimecard.totalHours) > 0;
      const isSuppliesActive = updatedTimecard.suppliesCost && Number(updatedTimecard.suppliesCost) > 0;
      const isTravelActive = updatedTimecard.travelCost && Number(updatedTimecard.travelCost) > 0;
      const isBonusActive = updatedTimecard.bonusCost && Number(updatedTimecard.bonusCost) > 0;

      const isLaborApproved = !isLaborActive || updatedTimecard.laborStatus === 'approved';
      const isSuppliesApproved = !isSuppliesActive || updatedTimecard.suppliesStatus === 'approved';
      const isTravelApproved = !isTravelActive || updatedTimecard.travelStatus === 'approved';
      const isBonusApproved = !isBonusActive || updatedTimecard.bonusStatus === 'approved';

      const isLaborRejected = isLaborActive && updatedTimecard.laborStatus === 'rejected';
      const isSuppliesRejected = isSuppliesActive && updatedTimecard.suppliesStatus === 'rejected';
      const isTravelRejected = isTravelActive && updatedTimecard.travelStatus === 'rejected';
      const isBonusRejected = isBonusActive && updatedTimecard.bonusStatus === 'rejected';

      let newOverallStatus = 'pending';
      if (isLaborApproved && isSuppliesApproved && isTravelApproved && isBonusApproved) {
        newOverallStatus = 'approved';
      } else if (isLaborRejected || isSuppliesRejected || isTravelRejected || isBonusRejected) {
        newOverallStatus = 'rejected';
      } else if (updatedTimecard.laborStatus === 'approved' || updatedTimecard.suppliesStatus === 'approved' || updatedTimecard.travelStatus === 'approved' || updatedTimecard.bonusStatus === 'approved') {
        newOverallStatus = 'approved';
      }

      await docRef.update({ status: newOverallStatus });
      updatedTimecard.status = newOverallStatus;

      const isFullyApproved = isLaborApproved && isSuppliesApproved && isTravelApproved && isBonusApproved;

      if (isFullyApproved) {
        const approvedAt = new Date().toISOString();
        await docRef.update({
          qbStatus: 'pending',
          qboReadyAt: updatedTimecard.qboReadyAt || approvedAt,
          updatedAt: approvedAt,
        });
        updatedTimecard.qbStatus = 'pending';
        updatedTimecard.qboReadyAt = updatedTimecard.qboReadyAt || approvedAt;
        const jobDate = new Date(updatedTimecard.date);
        const payoutDueDate = new Date(jobDate);
        payoutDueDate.setDate(payoutDueDate.getDate() + 15);
        const formattedDueDate = payoutDueDate.toLocaleDateString('en-US', {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        });

        let techEmail = updatedTimecard.technicianEmail;
        let techName = updatedTimecard.technicianName;
        if (!techEmail && updatedTimecard.technicianUid) {
          const contractorSnap = await adminDb.collection('contractors')
            .where('authUid', '==', updatedTimecard.technicianUid)
            .limit(1)
            .get();
          if (!contractorSnap.empty) {
            techEmail = contractorSnap.docs[0].data().email;
            techName = contractorSnap.docs[0].data().name;
          }
        }

        updatedTimecard.technicianEmail = techEmail;
        updatedTimecard.technicianName = techName;

        if (techEmail) {
          const apiKey = process.env.RESEND_API_KEY;
          const sender = process.env.EMAIL_FROM || 'TechSavvy Contractor Portal <support@techsavvytechs.com>';
          const supportEmail = process.env.SUPPORT_EMAIL || 'support@techsavvytechs.com';

          if (apiKey) {
            const totalPayable = getApprovedTotal(updatedTimecard);

            try {
              await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${apiKey}`,
                  'Content-Type': 'application/json',
                  'User-Agent': 'TechSavvy-Contractor-Portal/1.0',
                },
                body: JSON.stringify({
                  from: sender,
                  reply_to: supportEmail,
                  to: [techEmail],
                  subject: `Timecard Approved: ${updatedTimecard.jobSite} (${updatedTimecard.date})`,
                  html: `
                    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;line-height:1.55">
                      <h1 style="color:#628E1F;font-size:24px">Timecard Approved</h1>
                      <p>Hello ${techName || 'there'},</p>
                      <p>Your timecard and expense items for <strong>${updatedTimecard.jobSite}</strong> have been reviewed and approved.</p>
                      <div style="background:#f8fafc;padding:15px;border-radius:6px;margin:15px 0;border:1px solid #e2e8f0">
                        <strong>Job Site:</strong> ${updatedTimecard.jobSite}<br/>
                        <strong>Service Date:</strong> ${updatedTimecard.date}<br/>
                        <strong>Total Approved Payable:</strong> $${totalPayable.toFixed(2)}
                      </div>
                      <p><strong>Payment Terms:</strong> Payment will be disbursed within <strong>15 days</strong> of task completion.</p>
                      <p><strong>Estimated Payout Date:</strong> <span style="color:#628E1F;font-weight:700">${formattedDueDate}</span></p>
                    </div>
                  `
                })
              });
            } catch (emailErr) {
              console.error('Failed to send resend approval email:', emailErr);
            }
          }
        }

        if (!updatedTimecard.qboReminderSentAt) {
          const reminderSent = await sendPortalNotice({
            to: process.env.SUPPORT_EMAIL || 'support@techsavvytechs.com',
            subject: `QuickBooks sync required: ${updatedTimecard.jobSite || 'approved timecard'}`,
            heading: 'Approved timecard is ready for QuickBooks',
            message: 'An approved contractor timecard is waiting in the portal. Sign in to review it and select Sync to QuickBooks.',
            details: [
              ['Technician', techName || techEmail || 'Unknown technician'],
              ['Job', updatedTimecard.jobSite || 'Unknown'],
              ['Service date', updatedTimecard.date || 'Unknown'],
              ['Approved total', `$${getApprovedTotal(updatedTimecard).toFixed(2)}`],
            ],
          });
          if (reminderSent) {
            await docRef.update({ qboReminderSentAt: new Date().toISOString() });
          }
        }
      }

      await refreshJobBillingReadiness(updatedTimecard.jobId);
      return res.status(200).json({ success: true, status: newOverallStatus });
    }

    if (action === 'retry_qbo_sync') {
      if (!isAdminTier(user)) {
        return res.status(403).json({ error: 'Administrator access required.' });
      }

      const { timecardId } = req.body;
      if (!timecardId) {
        return res.status(400).json({ error: 'Missing timecard ID.' });
      }

      const docRef = adminDb.collection('time_entries').doc(timecardId);

      const preSnap = await docRef.get();
      if (!preSnap.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const preTechUid = preSnap.data().technicianUid;
      if (preTechUid) {
        const contractorSnap = await adminDb.collection('contractors').where('authUid', '==', preTechUid).limit(1).get();
        if (!contractorSnap.empty && contractorSnap.docs[0].data().employmentType === 'w2_employee') {
          return res.status(409).json({ error: 'This technician is a W-2 employee. W-2 pay runs through payroll, not QuickBooks Bills, so this entry cannot be synced to QuickBooks.' });
        }
      }

      // A transaction closes the check-then-act window: two concurrent retries
      // (or a double-click) must not both pass the status check and both create
      // a QuickBooks bill. The loser sees qbStatus 'syncing' and is rejected.
      let updatedTimecard;
      try {
        updatedTimecard = await adminDb.runTransaction(async (tx) => {
          const snapshot = await tx.get(docRef);
          if (!snapshot.exists) throw Object.assign(new Error('Time entry not found.'), { status: 404 });
          const data = snapshot.data();
          if (data.status === 'voided') throw Object.assign(new Error('Voided submissions cannot be synced to QuickBooks.'), { status: 409 });
          if (!timeEntryFullyApproved(data)) throw Object.assign(new Error('Only fully approved submissions can be synced to QuickBooks.'), { status: 409 });
          if (data.qbStatus === 'synced') throw Object.assign(new Error('This submission has already been synced to QuickBooks.'), { status: 409 });
          if (data.qbStatus === 'syncing') throw Object.assign(new Error('A QuickBooks sync is already in progress for this submission.'), { status: 409 });
          tx.update(docRef, { qbStatus: 'syncing', updatedAt: new Date().toISOString() });
          return { id: snapshot.id, ...data };
        });
      } catch (error) {
        return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not start the QuickBooks sync.' });
      }

      let techEmail = updatedTimecard.technicianEmail;
      let techName = updatedTimecard.technicianName;
      if (!techEmail && updatedTimecard.technicianUid) {
        const contractorSnap = await adminDb.collection('contractors')
          .where('authUid', '==', updatedTimecard.technicianUid)
          .limit(1)
          .get();
        if (!contractorSnap.empty) {
          techEmail = contractorSnap.docs[0].data().email;
          techName = contractorSnap.docs[0].data().name;
        }
      }
      updatedTimecard.technicianEmail = techEmail;
      updatedTimecard.technicianName = techName;

      const jobDate = new Date(updatedTimecard.date);
      const payoutDueDate = new Date(jobDate);
      payoutDueDate.setDate(payoutDueDate.getDate() + 15);

      try {
        const qboResult = await createQBOBillForTimecard(updatedTimecard, payoutDueDate);
        await docRef.update({
          qbStatus: 'synced',
          qboBillId: qboResult.Bill?.Id || '',
          qboTimeActivityId: qboResult.TimeActivity?.Id || '',
          qboSyncedAt: new Date().toISOString(),
          qboSyncError: null
        });
        return res.status(200).json({
          success: true,
          qbStatus: 'synced',
          qboBillId: qboResult.Bill?.Id || '',
          qboTimeActivityId: qboResult.TimeActivity?.Id || ''
        });
      } catch (qboError) {
        console.error('QBO Sync Error:', qboError);
        await docRef.update({
          qbStatus: 'failed',
          qboSyncError: qboError.message
        });
        return res.status(500).json({ error: qboError.message });
      }
    }

    if (action === 'correct_rate') {
      if (!isAdminTier(user)) {
        return res.status(403).json({ error: 'Administrator access required.' });
      }

      const timecardId = String(req.body?.timecardId || '');
      const newRate = Number(req.body?.rate);
      const reason = cleanReason(req.body?.reason);
      if (!timecardId || !Number.isFinite(newRate) || newRate <= 0) {
        return res.status(400).json({ error: 'A valid timecard ID and rate are required.' });
      }
      if (!reason) {
        return res.status(422).json({ error: 'A reason is required to correct a pay rate.' });
      }

      const docRef = adminDb.collection('time_entries').doc(timecardId);
      const snapshot = await docRef.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Time entry not found.' });
      const entry = snapshot.data();
      if (entry.status === 'voided') return res.status(409).json({ error: 'Voided submissions cannot be changed.' });
      if (entry.active) return res.status(409).json({ error: 'An active shift cannot have its rate corrected. Wait for the technician to clock out.' });
      if (entry.qbStatus === 'synced') return res.status(409).json({ error: 'This entry is already synced to QuickBooks. Use "Reverse synced timecard" first, then correct the rate.' });

      const previousRate = Number(entry.rate || 0);
      const now = new Date().toISOString();
      await docRef.set({
        rate: newRate,
        rateCorrection: { previousRate, newRate, reason, correctedAt: now, correctedByUid: user.uid },
        updatedAt: now,
      }, { merge: true });

      return res.status(200).json({ success: true, entry: { id: snapshot.id, ...entry, rate: newRate } });
    }
    if (action === 'add_bonus') {
      if (!isAdminTier(user)) {
        return res.status(403).json({ error: 'Administrator access required.' });
      }

      const { timecardId, amount } = req.body;
      if (!timecardId || typeof amount !== 'number' || amount <= 0) {
        return res.status(400).json({ error: 'Invalid timecard ID or bonus amount.' });
      }

      const docRef = adminDb.collection('time_entries').doc(timecardId);
      const snapshot = await docRef.get();
      if (!snapshot.exists) {
        return res.status(404).json({ error: 'Time entry not found.' });
      }
      if (snapshot.data().status === 'voided') {
        return res.status(409).json({ error: 'Voided submissions cannot be changed.' });
      }

      await docRef.update({
        bonusCost: amount,
        bonusStatus: 'approved',
        qbStatus: 'pending',
        qboSyncError: null
      });

      const updatedSnap = await docRef.get();
      const updatedTimecard = { id: updatedSnap.id, ...updatedSnap.data() };

      const isLaborActive = updatedTimecard.totalHours && Number(updatedTimecard.totalHours) > 0;
      const isSuppliesActive = updatedTimecard.suppliesCost && Number(updatedTimecard.suppliesCost) > 0;
      const isTravelActive = updatedTimecard.travelCost && Number(updatedTimecard.travelCost) > 0;
      const isBonusActive = updatedTimecard.bonusCost && Number(updatedTimecard.bonusCost) > 0;

      const isLaborApproved = !isLaborActive || updatedTimecard.laborStatus === 'approved';
      const isSuppliesApproved = !isSuppliesActive || updatedTimecard.suppliesStatus === 'approved';
      const isTravelApproved = !isTravelActive || updatedTimecard.travelStatus === 'approved';
      const isBonusApproved = !isBonusActive || updatedTimecard.bonusStatus === 'approved';

      const isLaborRejected = isLaborActive && updatedTimecard.laborStatus === 'rejected';
      const isSuppliesRejected = isSuppliesActive && updatedTimecard.suppliesStatus === 'rejected';
      const isTravelRejected = isTravelActive && updatedTimecard.travelStatus === 'rejected';
      const isBonusRejected = isBonusActive && updatedTimecard.bonusStatus === 'rejected';

      let newOverallStatus = 'pending';
      if (isLaborApproved && isSuppliesApproved && isTravelApproved && isBonusApproved) {
        newOverallStatus = 'approved';
      } else if (isLaborRejected || isSuppliesRejected || isTravelRejected || isBonusRejected) {
        newOverallStatus = 'rejected';
      } else if (updatedTimecard.laborStatus === 'approved' || updatedTimecard.suppliesStatus === 'approved' || updatedTimecard.travelStatus === 'approved' || updatedTimecard.bonusStatus === 'approved') {
        newOverallStatus = 'approved';
      }

      await docRef.update({ status: newOverallStatus });

      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Unsupported time-clock action.' });
  } catch (error) {
    const status = ['Authentication required.', 'Contractor Portal access is required.', 'Your contractor profile is not linked to this account.', 'Your contractor portal access is suspended.', 'Your contractor portal access has been offboarded.'].includes(error.message) ? 403 : 500;
    console.error('Time clock error:', error);
    return res.status(status).json({ error: status === 500 ? 'Could not update the time clock.' : error.message });
  }
}
