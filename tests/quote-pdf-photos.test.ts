import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvoicePdfDocument } from '../api/_lib/invoice-pdf.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const quote = { quoteNumber: 'QT-TEST', customer: 'Test Co', site: 'Somewhere', total: 100, lineItems: [{ description: 'Labor', quantity: 1, unitPrice: 100 }] };

test('a quote with photos gets a site photos page', () => {
  const plain = buildInvoicePdfDocument(quote).getNumberOfPages();
  const withPhotos = buildInvoicePdfDocument(quote, undefined, [{ dataUrl: PNG, caption: 'Ceiling raceway' }, { dataUrl: PNG, caption: '' }]);
  assert.equal(withPhotos.getNumberOfPages(), plain + 1);
});

test('photos never break the PDF and are ignored on invoices', () => {
  const bad = buildInvoicePdfDocument(quote, undefined, [{ dataUrl: 'data:image/webp;base64,AAAA', caption: 'x' }, { dataUrl: 'not an image', caption: '' }]);
  assert.equal(bad.getNumberOfPages(), buildInvoicePdfDocument(quote).getNumberOfPages());
  const invoice = { invoiceNumber: 'INV-1', customer: 'Test Co', total: 100, lineItems: [] };
  assert.equal(
    buildInvoicePdfDocument(invoice, undefined, [{ dataUrl: PNG, caption: '' }]).getNumberOfPages(),
    buildInvoicePdfDocument(invoice).getNumberOfPages(),
  );
});

test('fourteen photos flow onto extra pages', () => {
  const photos = Array.from({ length: 12 }, (_, index) => ({ dataUrl: PNG, caption: `Photo ${index + 1}` }));
  assert.ok(buildInvoicePdfDocument(quote, undefined, photos).getNumberOfPages() >= buildInvoicePdfDocument(quote).getNumberOfPages() + 2);
});

test('quote PDF header follows the validity term, defaulting to 15 days', async () => {
  const { buildInvoicePdfDocument } = await import('../api/_lib/invoice-pdf.js');
  const text = (q: Record<string, unknown>) => buildInvoicePdfDocument({ quoteNumber: 'QT-1', customer: 'A', lineItems: [], total: 0, ...q }).output();
  assert.match(text({ stipulations: ['This quote is valid for 15 days from the issue date.'] }), /Valid for 15 days/);
  assert.match(text({ stipulations: ['This quote is valid for 45 days.'] }), /Valid for 45 days/);
  assert.match(text({}), /Valid for 15 days/);
});
