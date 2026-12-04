import { adminDb } from './firebase-admin.js';
import { getDefaultSalesItem, getOrCreateCustomer, getValidQboToken } from './qbo-helper.js';
import { qboCompanyBaseUrl } from './quickbooks-config.js';
import { buildQboEstimatePayload } from './qbo-estimate.js';
import { writeAudit } from './audit.js';

const httpError = (status, message) => Object.assign(new Error(message), { status, statusCode: status });
// A sync that died mid-way (function timeout) must not lock the quote forever.
const STALE_SYNC_MS = 2 * 60 * 1000;

/**
 * Creates the quote as a QuickBooks Estimate, or updates the one already
 * linked (line items, terms, status). Called after a quote is emailed, when
 * the customer accepts/declines, after conversion, and from the CRM button.
 */
export async function syncQuoteToQbo(quoteId, user) {
  const quoteRef = adminDb.collection('quotes').doc(String(quoteId || ''));
  let quote;
  try {
    quote = await adminDb.runTransaction(async (tx) => {
      const snapshot = await tx.get(quoteRef);
      if (!snapshot.exists) throw httpError(404, 'Quote not found.');
      const data = snapshot.data();
      const started = Date.parse(data.qboSync?.lastAttemptAt || '') || 0;
      if (data.qboSync?.status === 'syncing' && Date.now() - started < STALE_SYNC_MS)
        throw httpError(409, 'A QuickBooks sync is already in progress for this quote.');
      tx.update(quoteRef, { 'qboSync.status': 'syncing', 'qboSync.lastAttemptAt': new Date().toISOString(), 'qboSync.error': null });
      return { id: snapshot.id, ...data };
    });
  } catch (error) {
    if (error.status) throw error;
    throw httpError(500, 'Could not start the QuickBooks sync.');
  }

  try {
    const customerSnapshot = quote.customerId
      ? await adminDb.collection('customers').doc(quote.customerId).get()
      : null;
    const byName = customerSnapshot?.exists ? null : await adminDb.collection('customers').where('name', '==', quote.customer).limit(1).get();
    const saved = customerSnapshot?.exists ? customerSnapshot.data() : byName?.docs[0]?.data() || {};
    const customerData = { ...saved, name: quote.customer, address: saved.address || quote.site };
    const [{ accessToken, realmId }, qboCustomer, item] = await Promise.all([getValidQboToken(), getOrCreateCustomer(customerData), getDefaultSalesItem()]);
    const base = qboCompanyBaseUrl(realmId);
    const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'Content-Type': 'application/json' };
    const payload = buildQboEstimatePayload(quote, qboCustomer, item, { email: quote.customerDelivery?.email || saved.email });

    let estimate;
    let created = false;
    if (quote.qboSync?.id) {
      // Read the current SyncToken; the stored one goes stale after any edit in QuickBooks.
      const current = await fetch(`${base}/estimate/${quote.qboSync.id}?minorversion=75`, { headers });
      if (!current.ok) throw new Error('QuickBooks estimate lookup failed: ' + (await current.text()));
      const existing = (await current.json()).Estimate;
      if (existing.TxnStatus === 'Closed') {
        // Already turned into an invoice in QuickBooks; leave it alone.
        estimate = existing;
      } else {
        const response = await fetch(`${base}/estimate?minorversion=75`, { method: 'POST', headers, body: JSON.stringify({ ...payload, Id: existing.Id, SyncToken: existing.SyncToken, sparse: true }) });
        if (!response.ok) throw new Error('QuickBooks estimate update failed: ' + (await response.text()));
        estimate = (await response.json()).Estimate;
      }
    } else {
      const response = await fetch(`${base}/estimate?minorversion=75`, { method: 'POST', headers, body: JSON.stringify(payload) });
      if (!response.ok) throw new Error('QuickBooks estimate export failed: ' + (await response.text()));
      estimate = (await response.json()).Estimate;
      created = true;
    }

    const qboSync = {
      status: 'synced', id: estimate.Id, syncToken: estimate.SyncToken, docNumber: estimate.DocNumber || null,
      txnStatus: estimate.TxnStatus || payload.TxnStatus, customerId: qboCustomer.Id, total: Number(estimate.TotalAmt ?? quote.total ?? 0),
      lastSyncedAt: new Date().toISOString(), lastAttemptAt: new Date().toISOString(), error: null, syncedByUid: user?.uid || null,
    };
    await quoteRef.update({ qboSync });
    await writeAudit({ actor: user, action: 'synced', entityType: 'quote', entityId: quote.id, summary: `${created ? 'Created' : 'Updated'} QuickBooks estimate for ${quote.quoteNumber || quote.id}`, details: { qboEstimateId: estimate.Id, txnStatus: qboSync.txnStatus }, source: 'api' });
    return { qboSync, created };
  } catch (error) {
    await quoteRef.update({ 'qboSync.status': 'error', 'qboSync.error': String(error.message || error).slice(0, 1000), 'qboSync.lastAttemptAt': new Date().toISOString() });
    throw error;
  }
}

/** Same as syncQuoteToQbo but never throws; for follow-up steps that must not fail the main action. */
export async function trySyncQuoteToQbo(quoteId, user) {
  try {
    await syncQuoteToQbo(quoteId, user);
    return true;
  } catch (error) {
    console.error('QuickBooks estimate sync failed', quoteId, error?.message || error);
    return false;
  }
}
