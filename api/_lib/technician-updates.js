// Turns a job's timecards (time_entries) into the "Technician updates" a
// customer sees in the client portal: the visit date, the technician's public
// name, their notes and their job photos. Everything else on a timecard (pay
// rate, hours, supplies, travel, receipts, signature-exception notes) is
// internal and is never copied out here.
//
// Notes and photos are shared by default. A technician or the office can tick
// "Keep internal" on the log form, which saves `customerHidden: true` on the
// entry and keeps the whole update out of the portal.

const MAX_NOTES = 5000;
const MAX_PHOTOS = 30;

function clean(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

// Only show photos the field app actually uploaded to our own Storage bucket
// under time-entry-photos/<this job>/. The time-clock API accepts photo URLs
// from the client, so anything else (a typo, a pasted link) is dropped rather
// than shown to a customer.
export function isJobPhotoUrl(url, { bucket, jobId }) {
  if (typeof url !== "string" || !bucket || !jobId) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "firebasestorage.googleapis.com") return false;
  const prefix = `/v0/b/${bucket}/o/`;
  if (!parsed.pathname.startsWith(prefix)) return false;
  let objectPath;
  try {
    objectPath = decodeURIComponent(parsed.pathname.slice(prefix.length));
  } catch {
    return false;
  }
  return objectPath.startsWith(`time-entry-photos/${jobId}/`) && !objectPath.includes("..");
}

export function technicianPublicName(contractor) {
  if (!contractor) return "TechSavvy technician";
  if (contractor.publicDisplayName) return clean(contractor.publicDisplayName, 100);
  const parts = clean(contractor.name, 100).split(/\s+/).filter(Boolean);
  if (!parts.length) return "TechSavvy technician";
  return [parts[0], parts[1] ? `${parts[1][0]}.` : ""].filter(Boolean).join(" ");
}

function entryDate(entry) {
  if (entry.date) return clean(entry.date, 20);
  const stamp = entry.clockInAt || entry.createdAt || "";
  return clean(stamp, 10);
}

/**
 * @param {Array<{id: string} & Record<string, any>>} entries time_entries docs for one job
 * @param {{ jobId: string, bucket: string, contractorsByUid: Map<string, any> }} options
 */
export function customerTechnicianUpdates(entries, { jobId, bucket, contractorsByUid }) {
  return (entries || [])
    .filter((entry) => entry && entry.jobId === jobId)
    .filter((entry) => String(entry.status || "").toLowerCase() !== "voided")
    .filter((entry) => entry.customerHidden !== true)
    .map((entry) => {
      const photos = (Array.isArray(entry.photos) ? entry.photos : [])
        .filter((url) => isJobPhotoUrl(url, { bucket, jobId }))
        .slice(0, MAX_PHOTOS);
      return {
        id: entry.id,
        date: entryDate(entry),
        technicianName: technicianPublicName(contractorsByUid?.get(entry.technicianUid)),
        notes: clean(entry.notes, MAX_NOTES),
        photos,
        jobCompleted: entry.completionIntent === "final",
        updatedAt: clean(entry.updatedAt || entry.createdAt, 40),
      };
    })
    .filter((update) => update.notes || update.photos.length)
    .sort((a, b) => `${b.date}|${b.updatedAt}`.localeCompare(`${a.date}|${a.updatedAt}`));
}
