// Service-agreement requirement. A customer whose agreementPolicy is
// "required" can't submit new job requests (client portal, bulk import, or the
// emailed customer-portal link) until their service agreement is signed.
// "waived", or no policy at all (customers that existed before this rule),
// never blocks. Dependency-free so the CRM, the portals and the API share it.

export const AGREEMENT_POLICIES = ['required', 'waived'];

export function agreementSigned(customer) {
  return customer?.serviceAgreement?.status === 'signed';
}

/** True when this customer must sign before submitting another request. */
export function agreementBlocksRequests(customer) {
  return customer?.agreementPolicy === 'required' && !agreementSigned(customer);
}

/** What the customer sees, and what the API returns, when blocked. */
export function agreementBlockedMessage(customer) {
  const sent = customer?.serviceAgreement?.status === 'sent' && customer?.serviceAgreement?.email;
  const how = sent
    ? `We emailed it to ${customer.serviceAgreement.email}; open that email and choose "Review & sign agreement".`
    : 'TechSavvy will email it to you shortly.';
  return `Please sign your TechSavvy service agreement before submitting a new request. ${how} Questions? Call (707) 653-6702 or email support@techsavvytechs.com.`;
}

/** Short status for the CRM customer card. */
export function agreementStatusLabel(customer) {
  if (agreementSigned(customer)) return 'Agreement signed';
  if (customer?.agreementPolicy === 'waived') return 'Agreement waived';
  if (customer?.agreementPolicy === 'required') return customer?.serviceAgreement?.status === 'sent' ? 'Agreement required: awaiting signature' : 'Agreement required: not sent';
  return customer?.serviceAgreement?.status === 'sent' ? 'Agreement awaiting signature' : 'No service agreement';
}
