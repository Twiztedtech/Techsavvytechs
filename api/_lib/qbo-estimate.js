// Builds the QuickBooks Estimate for a CRM quote. Pure (no network) so it can
// be tested; qbo-estimate-sync.js does the QuickBooks calls.

/** CRM quote status -> QuickBooks estimate status (Pending, Accepted, Rejected). */
export function qboEstimateStatus(quoteStatus) {
  if (quoteStatus === 'Accepted' || quoteStatus === 'Converted') return 'Accepted';
  if (quoteStatus === 'Rejected') return 'Rejected';
  return 'Pending';
}

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value === 'object' && typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** YYYY-MM-DD in Pacific time, which is how QuickBooks shows the business's dates. */
export function pacificDate(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Reads "valid for N days" from the quote's terms, if it has one. */
export function quoteValidDays(stipulations) {
  for (const term of stipulations || []) {
    const match = /valid for (\d{1,3}) days/i.exec(String(term));
    if (match) return Number(match[1]);
  }
  return null;
}

export function buildQboEstimatePayload(quote, qboCustomer, item, { email } = {}) {
  const issued = toDate(quote.customerDelivery?.sentAt) || toDate(quote.createdAt) || new Date();
  const lines = (quote.lineItems || []).map((line) => {
    const qty = Number(line.quantity || 0);
    const unitPrice = Number(line.unitPrice || 0);
    return {
      Amount: Math.round(qty * unitPrice * 100) / 100,
      Description: String(line.description || '').slice(0, 4000),
      DetailType: 'SalesItemLineDetail',
      SalesItemLineDetail: { ItemRef: { value: item.Id, name: item.Name }, Qty: qty, UnitPrice: unitPrice },
    };
  });
  const terms = (quote.stipulations || []).map((term) => `- ${term}`).join('\n');
  const memo = [quote.title, terms].filter(Boolean).join('\n\n').slice(0, 1000);
  const payload = {
    CustomerRef: { value: qboCustomer.Id, name: qboCustomer.DisplayName },
    DocNumber: String(quote.quoteNumber || '').slice(0, 21) || undefined,
    TxnDate: pacificDate(issued),
    TxnStatus: qboEstimateStatus(quote.status),
    PrivateNote: `TechSavvy CRM quote ${quote.id}`,
    Line: lines,
  };
  const validDays = quoteValidDays(quote.stipulations);
  if (validDays) payload.ExpirationDate = pacificDate(new Date(issued.getTime() + validDays * 86400000));
  if (memo) payload.CustomerMemo = { value: memo };
  if (quote.site) payload.ShipAddr = { Line1: String(quote.site).slice(0, 500) };
  if (email) payload.BillEmail = { Address: email };
  if (!payload.DocNumber) delete payload.DocNumber;
  return payload;
}
