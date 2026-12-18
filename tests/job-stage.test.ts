import assert from 'node:assert/strict';
import test from 'node:test';
import { jobStage } from '../src/features/crm/job-stage.ts';

const today = '2026-12-14';

test('jobStage: a new, unscheduled job with a past target date is upcoming, not overdue', () => {
  assert.equal(jobStage({ status: 'New', targetCompletion: '2026-12-10' }, [], today), 'upcoming');
});

test('jobStage: a scheduled job whose date has passed still needs attention', () => {
  assert.equal(jobStage({ status: 'Scheduled', targetCompletion: '2026-12-10', schedule: { date: '2026-12-10' } }, [], today), 'attention');
  assert.equal(jobStage({ status: 'New', schedule: { date: '2026-12-10' } }, [], today), 'attention');
});

test('jobStage: a non-new job with only a past target date still needs attention', () => {
  assert.equal(jobStage({ status: 'In Progress', targetCompletion: '2026-12-10' }, [], today), 'attention');
});
