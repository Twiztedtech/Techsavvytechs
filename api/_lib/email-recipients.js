// Extra recipients typed into the CRM's send screen ("Also send to"). Shared by
// the CRM (to validate as you type) and the API (to validate again).

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_EXTRA_RECIPIENTS = 5;

/** Splits on commas, semicolons or whitespace; lower-cases; drops duplicates. */
export function parseEmailList(value) {
  const parts = (Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/))
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean);
  const valid = [];
  const invalid = [];
  for (const item of parts) {
    if (!EMAIL.test(item)) invalid.push(item);
    else if (!valid.includes(item)) valid.push(item);
  }
  return { valid, invalid };
}

/**
 * Final Cc list: the customer's saved Cc addresses plus the extras, never the
 * main recipient, no duplicates. Throws (400) on a bad or excessive extra list.
 */
export function mergeCcRecipients(savedCc, extra, to) {
  const { valid, invalid } = parseEmailList(extra);
  if (invalid.length) throw Object.assign(new Error(`Not a valid email address: ${invalid.join(', ')}`), { statusCode: 400 });
  if (valid.length > MAX_EXTRA_RECIPIENTS) throw Object.assign(new Error(`Add at most ${MAX_EXTRA_RECIPIENTS} extra recipients.`), { statusCode: 400 });
  const main = String(to || '').trim().toLowerCase();
  const out = [];
  for (const item of [...(savedCc || []), ...valid]) {
    const email = String(item || '').trim().toLowerCase();
    if (email && email !== main && !out.includes(email)) out.push(email);
  }
  return out;
}
