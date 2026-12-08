import test from 'node:test';
import assert from 'node:assert/strict';
import { courseSessionOffsets, isTrainingSlot, trainingCode, trainingEndTime } from './trainingSchedule.js';

test('the four Saturdays and eight weekdays stay separate', () => {
  assert.deepEqual(courseSessionOffsets('WEEKENDS'), [0, 7, 14, 21]);
  assert.deepEqual(courseSessionOffsets('WEEKDAYS_EVENING'), [0, 1, 2, 3, 7, 8, 9, 10]);
});

test('a standalone RAS appointment does not use the full course', () => {
  assert.equal(trainingCode('RAS', 'Training Course - 3 Hours'), 'RAS');
  assert.equal(trainingCode(undefined, 'Responsible Alcohol Service'), 'RAS');
  assert.equal(trainingCode(undefined, 'Responsible Vendor Manager Training'), 'RAS-MGR');
  assert.equal(trainingCode('READY-24', 'Bartending Course'), '');
  assert.equal(trainingCode('toString', ''), '');
  assert.equal(trainingEndTime('15:00'), '18:00:00');
  assert.equal(trainingEndTime('18:00:00'), '21:00:00');
  assert.equal(trainingEndTime('22:00'), '');
  assert.equal(isTrainingSlot('15:00', '18:00:00'), true);
  assert.equal(isTrainingSlot('15:00', '16:00:00'), false);
  assert.equal(isTrainingSlot('15:00', '20:00:00'), false);
});
