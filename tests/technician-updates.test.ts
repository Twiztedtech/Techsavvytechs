import assert from "node:assert/strict";
import { test } from "node:test";
import { customerTechnicianUpdates, isJobPhotoUrl, technicianPublicName } from "../api/_lib/technician-updates.js";

const bucket = "demo-bucket.firebasestorage.app";
const jobId = "job-1";
const photo = (path: string) => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=abc`;
const contractorsByUid = new Map([["tech-uid", { name: "Will Jackson" }]]);

const base = {
  id: "e1",
  jobId,
  technicianUid: "tech-uid",
  date: "2026-12-16",
  status: "pending",
  notes: "Terminated 12 drops and tested.",
  photos: [photo("time-entry-photos/job-1/1-rack.jpg")],
  rate: 55,
  totalHours: "2.00",
  suppliesCost: 40,
  travelCost: 12,
  receipts: [{ path: "receipts/x.jpg" }],
  signatureExceptionNotes: "internal reason",
};

test("shares notes and photos with the customer and nothing else from the timecard", () => {
  const [update] = customerTechnicianUpdates([base], { jobId, bucket, contractorsByUid });
  assert.deepEqual(Object.keys(update).sort(), ["date", "id", "jobCompleted", "notes", "photos", "technicianName", "updatedAt"]);
  assert.equal(update.notes, "Terminated 12 drops and tested.");
  assert.equal(update.photos.length, 1);
  assert.equal(update.technicianName, "Will J.");
});

test("pending timecards still show (customers see updates right away)", () => {
  assert.equal(customerTechnicianUpdates([base], { jobId, bucket, contractorsByUid }).length, 1);
});

test("voided and internal-only entries are hidden", () => {
  assert.equal(customerTechnicianUpdates([{ ...base, status: "voided" }], { jobId, bucket, contractorsByUid }).length, 0);
  assert.equal(customerTechnicianUpdates([{ ...base, customerHidden: true }], { jobId, bucket, contractorsByUid }).length, 0);
});

test("entries for another job, or with no notes and no photos, are left out", () => {
  assert.equal(customerTechnicianUpdates([{ ...base, jobId: "job-2" }], { jobId, bucket, contractorsByUid }).length, 0);
  assert.equal(customerTechnicianUpdates([{ ...base, notes: " ", photos: [] }], { jobId, bucket, contractorsByUid }).length, 0);
});

test("only this job's uploaded photos are shown", () => {
  assert.equal(isJobPhotoUrl(photo("time-entry-photos/job-1/a.jpg"), { bucket, jobId }), true);
  assert.equal(isJobPhotoUrl(photo("time-entry-photos/job-2/a.jpg"), { bucket, jobId }), false);
  assert.equal(isJobPhotoUrl(photo("receipts/job-1/a.jpg"), { bucket, jobId }), false);
  assert.equal(isJobPhotoUrl("https://evil.example/a.jpg", { bucket, jobId }), false);
  assert.equal(isJobPhotoUrl(photo("time-entry-photos/job-1/a.jpg").replace(bucket, "other-bucket"), { bucket, jobId }), false);
});

test("newest visit comes first", () => {
  const updates = customerTechnicianUpdates(
    [{ ...base, id: "old", date: "2026-12-10" }, { ...base, id: "new", date: "2026-12-16" }],
    { jobId, bucket, contractorsByUid },
  );
  assert.deepEqual(updates.map((u) => u.id), ["new", "old"]);
});

test("technician name falls back gracefully", () => {
  assert.equal(technicianPublicName(undefined), "TechSavvy technician");
  assert.equal(technicianPublicName({ publicDisplayName: "Sam" }), "Sam");
});
