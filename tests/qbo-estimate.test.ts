import assert from 'node:assert/strict';
import test from 'node:test';
import { buildQboEstimatePayload, qboEstimateStatus, quoteValidDays } from '../api/_lib/qbo-estimate.js';

const customer = { Id: '58', DisplayName: 'Plan B Technology Corp.' };
const item = { Id: '1', Name: 'Services' };

test('maps CRM quote status to QuickBooks estimate status', () => {
  assert.equal(qboEstimateStatus('Draft'), 'Pending');
  assert.equal(qboEstimateStatus('Sent'), 'Pending');
  assert.equal(qboEstimateStatus('Accepted'), 'Accepted');
  assert.equal(qboEstimateStatus('Converted'), 'Accepted');
  assert.equal(qboEstimateStatus('Rejected'), 'Rejected');
});

test('reads the validity window from the terms', () => {
  assert.equal(quoteValidDays(['This quote is valid for 15 days from the issue date.']), 15);
  assert.equal(quoteValidDays(['Payment terms: Net 15']), null);
  assert.equal(quoteValidDays(undefined), null);
});

test('builds the estimate from the quote', () => {
  const payload = buildQboEstimatePayload({
    id: 'abc', quoteNumber: 'QT-2026-06068', status: 'Sent', title: 'Cat6 Pre-Wire', site: '1655 Grant St, Concord',
    lineItems: [{ description: 'Pre-wire labor', quantity: 32, unitPrice: 90 }],
    stipulations: ['This quote is valid for 15 days from the issue date.', 'Payment terms: Net 15 from the invoice date.'],
    customerDelivery: { sentAt: '2026-12-04T07:34:11.071Z', email: 'evelyn@planbtechnology.net' },
  }, customer, item, { email: 'evelyn@planbtechnology.net' });
  assert.equal(payload.DocNumber, 'QT-2026-06068');
  assert.equal(payload.TxnDate, '2026-12-03'); // 11:34 PM Pacific on Dec 3
  assert.equal(payload.ExpirationDate, '2026-12-18');
  assert.equal(payload.TxnStatus, 'Pending');
  assert.deepEqual(payload.CustomerRef, { value: '58', name: 'Plan B Technology Corp.' });
  assert.equal(payload.Line.length, 1);
  assert.equal(payload.Line[0].Amount, 2880);
  assert.equal(payload.Line[0].SalesItemLineDetail.Qty, 32);
  assert.match(payload.CustomerMemo.value, /Net 15/);
  assert.deepEqual(payload.BillEmail, { Address: 'evelyn@planbtechnology.net' });
  assert.equal(payload.PrivateNote, 'TechSavvy CRM quote abc');
});
