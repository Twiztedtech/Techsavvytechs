// Site photos on a quote. Files live in Storage under quote-photos/{quoteId}/,
// which the storage rules keep closed to browsers: everything goes through the
// API, which hands out short-lived signed links. The quote document keeps the
// list in `photos`. The same photos appear in the CRM, on the customer's
// approval page, and in the quote PDF.

import { randomUUID } from 'node:crypto';
import { adminDb, adminStorage } from './firebase-admin.js';
import { writeAudit } from './audit.js';

export const MAX_QUOTE_PHOTOS = 12;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

function httpError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

/** Validates a compressed photo data URL; returns { contentType, buffer }. */
export function parsePhotoDataUrl(dataUrl) {
  const match = DATA_URL.exec(String(dataUrl || ''));
  if (!match) throw httpError('Only JPEG, PNG, or WebP photos are supported.', 400);
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) throw httpError('The photo is empty.', 400);
  if (buffer.length > MAX_PHOTO_BYTES) throw httpError('The photo is larger than 3 MB after compression.', 413);
  return { contentType: match[1], buffer };
}

/** Converted quotes are locked; everything else can take photos. */
export function quotePhotosEditable(quote) {
  return Boolean(quote) && quote.status !== 'Converted';
}

async function loadQuote(quoteId) {
  const id = String(quoteId || '').trim();
  if (!id) throw httpError('A quote is required.', 400);
  const ref = adminDb.collection('quotes').doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw httpError('The quote was not found.', 404);
  return { ref, quote: snapshot.data() };
}

export async function addQuotePhoto({ quoteId, dataUrl, caption }, actor) {
  const { ref, quote } = await loadQuote(quoteId);
  if (!quotePhotosEditable(quote)) throw httpError('Photos on a converted quote cannot be changed.', 409);
  if ((quote.photos || []).length >= MAX_QUOTE_PHOTOS) throw httpError(`A quote can hold up to ${MAX_QUOTE_PHOTOS} photos.`, 409);
  const { contentType, buffer } = parsePhotoDataUrl(dataUrl);
  const id = randomUUID();
  const path = `quote-photos/${ref.id}/${id}.${contentType.split('/')[1].replace('jpeg', 'jpg')}`;
  await adminStorage.file(path).save(buffer, { resumable: false, contentType, metadata: { metadata: { quoteId: ref.id, uploadedBy: actor.uid } } });
  const photo = {
    id,
    path,
    caption: String(caption || '').trim().slice(0, 300),
    contentType,
    size: buffer.length,
    uploadedAt: new Date().toISOString(),
    uploadedByUid: actor.uid,
  };
  // Re-read inside a transaction so two uploads at once don't overwrite each other.
  await adminDb.runTransaction(async (transaction) => {
    const current = (await transaction.get(ref)).data() || {};
    const photos = Array.isArray(current.photos) ? current.photos : [];
    if (photos.length >= MAX_QUOTE_PHOTOS) throw httpError(`A quote can hold up to ${MAX_QUOTE_PHOTOS} photos.`, 409);
    transaction.update(ref, { photos: [...photos, photo], updatedAt: new Date().toISOString() });
  }).catch(async (error) => {
    await adminStorage.file(path).delete().catch(() => {});
    throw error;
  });
  await writeAudit({ actor, action: 'updated', entityType: 'quote', entityId: ref.id, summary: `Added a site photo to ${quote.quoteNumber || ref.id}`, details: { photoId: id }, source: 'api' });
  return photo;
}

export async function removeQuotePhoto({ quoteId, photoId }, actor) {
  const { ref, quote } = await loadQuote(quoteId);
  if (!quotePhotosEditable(quote)) throw httpError('Photos on a converted quote cannot be changed.', 409);
  const photo = (quote.photos || []).find((item) => item.id === photoId);
  if (!photo) throw httpError('The photo was not found.', 404);
  await ref.update({ photos: (quote.photos || []).filter((item) => item.id !== photoId), updatedAt: new Date().toISOString() });
  await adminStorage.file(photo.path).delete().catch(() => {});
  await writeAudit({ actor, action: 'updated', entityType: 'quote', entityId: ref.id, summary: `Removed a site photo from ${quote.quoteNumber || ref.id}`, details: { photoId }, source: 'api' });
}

export async function updateQuotePhotoCaption({ quoteId, photoId, caption }, actor) {
  const { ref, quote } = await loadQuote(quoteId);
  if (!quotePhotosEditable(quote)) throw httpError('Photos on a converted quote cannot be changed.', 409);
  const photos = quote.photos || [];
  if (!photos.some((item) => item.id === photoId)) throw httpError('The photo was not found.', 404);
  const clean = String(caption || '').trim().slice(0, 300);
  await ref.update({ photos: photos.map((item) => (item.id === photoId ? { ...item, caption: clean } : item)), updatedAt: new Date().toISOString() });
  await writeAudit({ actor, action: 'updated', entityType: 'quote', entityId: ref.id, summary: `Updated a site photo caption on ${quote.quoteNumber || ref.id}`, details: { photoId }, source: 'api' });
}

/** Short-lived read links, for the CRM and the customer's approval page. */
export async function signedQuotePhotos(photos, minutes = 60) {
  const list = Array.isArray(photos) ? photos : [];
  return Promise.all(list.map(async (photo) => {
    const [url] = await adminStorage.file(photo.path).getSignedUrl({ action: 'read', expires: Date.now() + minutes * 60 * 1000 });
    return { id: photo.id, caption: photo.caption || '', url };
  }));
}

export async function listQuotePhotos(quoteId) {
  const { quote } = await loadQuote(quoteId);
  return { editable: quotePhotosEditable(quote), max: MAX_QUOTE_PHOTOS, photos: await signedQuotePhotos(quote.photos) };
}

/**
 * Photos as data URLs for the PDF. A photo that can't be read is skipped so a
 * storage hiccup never stops a quote from going out.
 */
export async function quotePhotoDataUrls(photos) {
  const list = Array.isArray(photos) ? photos : [];
  const loaded = await Promise.all(list.map(async (photo) => {
    try {
      const [buffer] = await adminStorage.file(photo.path).download();
      return { caption: photo.caption || '', dataUrl: `data:${photo.contentType || 'image/jpeg'};base64,${buffer.toString('base64')}` };
    } catch (error) {
      console.error('Quote photo could not be read for the PDF:', photo.path, error?.message);
      return null;
    }
  }));
  return loaded.filter(Boolean);
}
