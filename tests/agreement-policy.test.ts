import assert from 'node:assert/strict';
import test from 'node:test';
import { agreementBlockedMessage, agreementBlocksRequests, agreementStatusLabel } from '../api/_lib/agreement-policy.js';

test('only required, unsigned customers are blocked', () => {
  assert.equal(agreementBlocksRequests({ agreementPolicy: 'required' }), true);
  assert.equal(agreementBlocksRequests({ agreementPolicy: 'required', serviceAgreement: { status: 'sent' } }), true);
  assert.equal(agreementBlocksRequests({ agreementPolicy: 'required', serviceAgreement: { status: 'signed' } }), false);
  assert.equal(agreementBlocksRequests({ agreementPolicy: 'waived' }), false);
  assert.equal(agreementBlocksRequests({}), false, 'customers from before the rule are never blocked');
  assert.equal(agreementBlocksRequests(null), false);
});

test('blocked message points to the emailed agreement when one was sent', () => {
  assert.match(agreementBlockedMessage({ serviceAgreement: { status: 'sent', email: 'a@b.co' } }), /emailed it to a@b\.co/);
  assert.match(agreementBlockedMessage({ agreementPolicy: 'required' }), /will email it to you shortly/);
});

test('status labels', () => {
  assert.equal(agreementStatusLabel({ agreementPolicy: 'required', serviceAgreement: { status: 'signed' } }), 'Agreement signed');
  assert.equal(agreementStatusLabel({ agreementPolicy: 'waived' }), 'Agreement waived');
  assert.equal(agreementStatusLabel({ agreementPolicy: 'required', serviceAgreement: { status: 'sent' } }), 'Agreement required: awaiting signature');
  assert.equal(agreementStatusLabel({ agreementPolicy: 'required' }), 'Agreement required: not sent');
  assert.equal(agreementStatusLabel({}), 'No service agreement');
});
