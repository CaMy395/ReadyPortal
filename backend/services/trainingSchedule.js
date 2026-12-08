export const TRAINING_AVAILABILITY_TYPE = 'Training Course - 3 Hours';
export const TRAINING_SLOT_MINUTES = 180;
export const TRAINING_COURSES = {
  RAS: 'Responsible Alcohol Service',
  'RAS-MGR': 'Responsible Vendor Manager Training',
};
export const courseSessionOffsets = (track) => track === 'WEEKENDS'
  ? [0, 7, 14, 21]
  : [0, 1, 2, 3, 7, 8, 9, 10];

export function trainingCode(code, title) {
  if (Object.hasOwn(TRAINING_COURSES, code)) return code;
  const name = String(title || '').trim().toLowerCase();
  return Object.keys(TRAINING_COURSES).find(key => TRAINING_COURSES[key].toLowerCase() === name) || '';
}

function minutes(time) {
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time || '')) return NaN;
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function trainingEndTime(time) {
  const end = minutes(time) + TRAINING_SLOT_MINUTES;
  if (!Number.isFinite(end) || end >= 1440) return '';
  const pad = value => String(value).padStart(2, '0');
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}:00`;
}

export function isTrainingSlot(start, end) {
  // Validate inputs independently, including rejecting quiet midnight rollover.
  const expectedEnd = trainingEndTime(start);
  return Boolean(expectedEnd && minutes(end) === minutes(expectedEnd));
}
