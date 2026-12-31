import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanSurveyDetails, deliverablesWithSurvey, notesWithSurveyDetails, surveyDetailRows } from '../api/_lib/survey-request.js';
import { uploadContentType } from '../api/_lib/upload-types.js';
import { requestForPrompt } from '../api/_lib/triage-core.js';

const answers = {
  carriers: ['Verizon', 'AT&T'], bands: ' 2, 12, 66 ', readings: 'Indoor grid readings only', gridSpacing: 'every 20 ft',
  floors: '2', squareFootage: '48,000', areaIncluded: 'Yes, all of it', areaNotes: 'Skip the holding cells',
  testEquipment: 'We will supply it', reports: ['Heat map', 'Photos'], reportTemplate: 'ATG template', workingHours: 'Mon-Fri 8 to 5',
  escort: 'Yes', backgroundCheck: 'Not sure', roofAccess: 'Not needed', resultsNeededBy: '2027-01-29',
};

test('every survey answer is kept and shown', () => {
  const details = cleanSurveyDetails(answers, 'survey');
  assert.deepEqual(Object.keys(details).sort(), Object.keys(answers).sort());
  const rows = surveyDetailRows(details);
  assert.equal(rows.length, Object.keys(answers).length);
  assert.equal(rows[0].value, 'AT&T, Verizon');
  assert.equal(rows[1].value, '2, 12, 66');
});

test('unknown questions, invalid choices and blanks are dropped', () => {
  assert.deepEqual(cleanSurveyDetails({ escort: 'maybe', carriers: ['Nope'], floors: '  ', resultsNeededBy: 'soon', status: 'approved', bands: { a: 1 } }, 'survey'), {});
  assert.deepEqual(cleanSurveyDetails(null, 'survey'), {});
  assert.equal(cleanSurveyDetails({ bands: 'x'.repeat(900) }, 'survey').bands.length, 500);
});

test('answers left over from another service type are not saved', () => {
  assert.deepEqual(cleanSurveyDetails(answers, 'low-voltage'), {});
  assert.equal(cleanSurveyDetails(answers, 'cell-boosting').floors, '2');
});

test('requests without survey details display and convert as before', () => {
  assert.deepEqual(surveyDetailRows(undefined), []);
  assert.equal(notesWithSurveyDetails('Check in at desk', undefined), 'Check in at desk');
  assert.deepEqual(deliverablesWithSurvey(['Signed form'], undefined), ['Signed form']);
});

test('the work order carries the answers and the ticked deliverables', () => {
  const notes = notesWithSurveyDetails('Check in at desk', { floors: '2', escort: 'Yes' });
  assert.equal(notes, 'Check in at desk\n\nSurvey details:\n- Number of floors: 2\n- Escort required?: Yes');
  assert.deepEqual(deliverablesWithSurvey(['heat map'], { reports: ['Heat map', 'Photos'] }), ['heat map', 'Photos']);
});

test('the triage assistant sees the answers', () => {
  assert.deepEqual(requestForPrompt({ surveyDetails: { floors: '2' } }).surveyDetails, ['Number of floors: 2']);
});

test('CAD floor plans are accepted whatever type the browser reports', () => {
  for (const type of ['', 'application/octet-stream', 'application/acad']) assert.equal(uploadContentType('Level 1.DWG', type), 'image/vnd.dwg');
  assert.equal(uploadContentType('plan.dxf', ''), 'image/vnd.dxf');
  assert.equal(uploadContentType('plan.pdf', 'application/pdf'), 'application/pdf');
  assert.equal(uploadContentType('run.exe', 'application/octet-stream'), '');
  assert.equal(uploadContentType('dwg', ''), '');
  assert.equal(uploadContentType('x.constructor', ''), '');
});
