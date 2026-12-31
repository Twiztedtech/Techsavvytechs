import assert from 'node:assert/strict';
import test from 'node:test';
import { jobFilePath } from '../api/_lib/job-files.js';

const job = { assignedTechIds: ['t1'], attachments: [{ name: 'a.pdf', url: 'https://x' }, { name: 'b.dwg', storagePath: 'client-request-documents/s/b.dwg' }] };
const tech = { contractor: true };
const status = (statusCode: number) => (error: { statusCode?: number }) => error.statusCode === statusCode;

test('office staff and the assigned technician can open a customer file', () => {
  for (const user of [{ admin: true }, { staffRole: 'assistant_admin' }, { staffRole: 'dispatcher' }, { staffRole: 'office_billing' }])
    assert.equal(jobFilePath({ user, contractorId: undefined, job, index: '1' }), 'client-request-documents/s/b.dwg');
  assert.equal(jobFilePath({ user: tech, contractorId: 't1', job, index: '1' }), 'client-request-documents/s/b.dwg');
  assert.ok(jobFilePath({ user: tech, contractorId: 't9', job: { ...job, assignedTechIds: ['ALL'] }, index: '1' }));
});

test('nobody else can', () => {
  assert.throws(() => jobFilePath({ user: tech, contractorId: 't2', job, index: '1' }), status(403));
  assert.throws(() => jobFilePath({ user: { staffRole: 'other' }, contractorId: undefined, job, index: '1' }), status(403));
});

test('a missing job, file or position is a clear 404', () => {
  assert.throws(() => jobFilePath({ user: { admin: true }, contractorId: undefined, job: undefined, index: '0' }), status(404));
  for (const index of ['0', '2', '-1', '', undefined, 'length']) assert.throws(() => jobFilePath({ user: { admin: true }, contractorId: undefined, job, index }), status(404));
});
