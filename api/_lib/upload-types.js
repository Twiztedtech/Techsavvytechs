// File types a customer can attach to a job request. Decided from the file name first for CAD drawings,
// because browsers report them as blank, octet-stream or one of several unofficial types.
// Dependency-free so it can be tested without Firebase.

const CAD_TYPES = { dwg: 'image/vnd.dwg', dxf: 'image/vnd.dxf' };
const ALLOWED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'text/plain']);

export const UPLOAD_TYPES_MESSAGE = 'Choose a PDF, CAD (DWG or DXF), JPG, PNG, or text file.';

/** The content type to store the file as, or '' when it isn't accepted. */
export function uploadContentType(name, reportedType) {
  const extension = /\.([a-z0-9]+)$/i.exec(String(name || '').trim())?.[1]?.toLowerCase() || '';
  if (Object.hasOwn(CAD_TYPES, extension)) return CAD_TYPES[extension];
  return ALLOWED.has(reportedType) ? reportedType : '';
}
