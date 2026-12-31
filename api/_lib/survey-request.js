// The survey questions a customer answers on the job request form. One list drives the form
// (src/pages/BookJob.tsx), what the server accepts, and how the CRM shows the answers.
// Dependency-free so the browser can import it too.

const NOT_SURE = 'Not sure';

/** Service types where the survey questions are asked. */
export const SURVEY_SERVICE_TYPES = ['survey', 'cell-boosting'];

export const SURVEY_REQUEST_FIELDS = [
  { key: 'carriers', group: 'Scope', label: 'Carriers to test', type: 'multi', options: ['AT&T', 'T-Mobile', 'Verizon', 'Other'] },
  { key: 'bands', group: 'Scope', label: 'Bands or other carriers', type: 'text', placeholder: 'For example: bands 2, 12, 66, or "all available"' },
  { key: 'readings', group: 'Scope', label: 'Readings needed', type: 'select', options: ['Indoor grid readings only', 'Indoor grid plus rooftop / outdoor donor signal', NOT_SURE] },
  { key: 'gridSpacing', group: 'Grid', label: 'Grid spacing', type: 'text', placeholder: 'For example: every 20 ft' },
  { key: 'floors', group: 'Grid', label: 'Number of floors', type: 'text' },
  { key: 'squareFootage', group: 'Grid', label: 'Square footage', type: 'text', placeholder: 'For example: 48,000' },
  { key: 'areaIncluded', group: 'Grid', label: 'Is the full square footage included?', type: 'select', options: ['Yes, all of it', 'No, only part of it', NOT_SURE] },
  { key: 'areaNotes', group: 'Grid', label: 'Areas to include or skip', type: 'text' },
  { key: 'testEquipment', group: 'Equipment', label: 'Test equipment', type: 'select', options: ['We will supply it', 'TechSavvy to include it in the price', NOT_SURE] },
  { key: 'reports', group: 'Deliverables', label: 'What you need back', type: 'multi', options: ['Heat map', 'Raw data', 'Photos', 'Written report'] },
  { key: 'reportTemplate', group: 'Deliverables', label: 'Template or format to follow', type: 'text', placeholder: 'Describe it, or attach it below' },
  { key: 'workingHours', group: 'Access', label: 'Hours we can work', type: 'text', placeholder: 'For example: Mon-Fri, 8 AM to 5 PM' },
  { key: 'escort', group: 'Access', label: 'Escort required?', type: 'select', options: ['Yes', 'No', NOT_SURE] },
  { key: 'backgroundCheck', group: 'Access', label: 'Background check required?', type: 'select', options: ['Yes', 'No', NOT_SURE] },
  { key: 'roofAccess', group: 'Access', label: 'Roof access', type: 'select', options: ['Available', 'Available with approval or escort', 'Not available', 'Not needed', NOT_SURE] },
  { key: 'resultsNeededBy', group: 'Timing', label: 'Results needed by', type: 'date' },
];

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export function isSurveyRequest(serviceType) {
  return SURVEY_SERVICE_TYPES.includes(serviceType);
}

/** Keeps only known questions with valid answers. Unanswered questions are left out. */
export function cleanSurveyDetails(input, serviceType) {
  const details = {};
  if (!isSurveyRequest(serviceType) || !input || typeof input !== 'object') return details;
  for (const field of SURVEY_REQUEST_FIELDS) {
    const value = input[field.key];
    if (field.type === 'multi') {
      const chosen = Array.isArray(value) ? field.options.filter((option) => value.includes(option)) : [];
      if (chosen.length) details[field.key] = chosen;
    } else if (field.type === 'select') {
      if (field.options.includes(value)) details[field.key] = value;
    } else if (field.type === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) details[field.key] = value;
    } else {
      const answer = text(value, 500);
      if (answer) details[field.key] = answer;
    }
  }
  return details;
}

/** Answered questions in form order, ready to display: { key, group, label, value }. */
export function surveyDetailRows(details) {
  return SURVEY_REQUEST_FIELDS.flatMap(({ key, group, label }) => {
    const raw = details?.[key];
    const value = Array.isArray(raw) ? raw.join(', ') : text(raw, 500);
    return value ? [{ key, group, label, value }] : [];
  });
}

/** Work order notes: the usual notes, then the survey answers, so the technician sees them on site. */
export function notesWithSurveyDetails(notes, details) {
  const rows = surveyDetailRows(details);
  if (!rows.length) return notes || '';
  return [notes, `Survey details:\n${rows.map((row) => `- ${row.label}: ${row.value}`).join('\n')}`].filter(Boolean).join('\n\n');
}

/** The requested deliverables plus any survey outputs ticked on the form, without repeats. */
export function deliverablesWithSurvey(deliverables, details) {
  const listed = new Set(deliverables.map((item) => item.toLowerCase()));
  return [...deliverables, ...(details?.reports || []).filter((item) => !listed.has(item.toLowerCase()))];
}
