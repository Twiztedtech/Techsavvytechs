// Who may open a file attached to a work order, and which file. No database imports, so the rules can be tested directly.

const failure = (message, statusCode) => Object.assign(new Error(message), { statusCode });

const STAFF = new Set(['assistant_admin', 'dispatcher', 'office_billing']);

/** Office staff who can already read work orders in the CRM. */
export function isJobFileStaff(user) {
  return user?.admin === true || STAFF.has(user?.staffRole);
}

/** The storage path of the job's file at `index`, once the caller is allowed to open it. */
export function jobFilePath({ user, contractorId, job, index }) {
  if (!job) throw failure('Job not found.', 404);
  if (!isJobFileStaff(user)) {
    const assigned = Array.isArray(job.assignedTechIds) ? job.assignedTechIds : [job.assignedTechId || 'ALL'];
    if (!contractorId || (!assigned.includes('ALL') && !assigned.includes(contractorId))) throw failure('You are not assigned to this job.', 403);
  }
  const position = /^\d{1,4}$/.test(String(index ?? '')) ? Number(index) : -1;
  const path = job.attachments?.[position]?.storagePath;
  if (!path) throw failure('File not found.', 404);
  return path;
}
