// All Ready course dates and times are Miami time, regardless of where
// someone opens the website. Dates are carried to checkout as YYYY-MM-DD.
const zone = "America/New_York";
const localParts = new Intl.DateTimeFormat("en-US", {
  timeZone: zone,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const shortDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric",
});
const dayMs = 86400000;
const hoursAhead = 12;
export const TRAINING_SLOT_MINUTES = 180;
export const TRAINING_AVAILABILITY_TYPE = "Training Course - 3 Hours";

const weekdays = [0, 1, 2, 3, 7, 8, 9, 10];
export const COURSE_TRACKS = {
  WEEKDAYS_DAY: {
    label: "Mon–Thurs, noon–3 PM",
    start: "12:00:00", end: "15:00:00", offsets: weekdays,
    anchor: "2026-12-07", interval: 14,
  },
  WEEKDAYS_EVENING: {
    label: "Mon–Thurs, 6–9 PM",
    start: "18:00:00", end: "21:00:00", offsets: weekdays,
    anchor: "2026-12-07", interval: 14,
  },
  WEEKENDS: {
    label: "Saturdays, noon–6:30 PM",
    start: "12:00:00", end: "18:30:00", offsets: [0, 7, 14, 21],
    anchor: "2026-12-12", interval: 28,
  },
};

const asDate = (date) => new Date(date + "T00:00:00Z");
const isoDay = (value) => new Date(value).toISOString().slice(0, 10);
const dateLabel = (date) => shortDate.format(asDate(date));
function localDateTime(date) {
  const { year, month, day, hour, minute } = Object.fromEntries(
    localParts.formatToParts(date).map(({ type, value }) => [type, value])
  );
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

export const miamiDate = (now = new Date()) => localDateTime(now).date;

const toMinutes = (time) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time || "")) return NaN;
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export function hasBookingLeadTime(date, start, now = new Date()) {
  const startMinutes = toMinutes(start);
  const at = asDate(date);
  if (!Number.isFinite(startMinutes) || !Number.isFinite(+at) || isoDay(at) !== date) {
    return false;
  }
  const cutoff = localDateTime(new Date(+now + hoursAhead * 3600000));
  return date > cutoff.date || (date === cutoff.date && startMinutes > toMinutes(cutoff.time));
}

export function trainingEndTime(start) {
  const end = toMinutes(start) + TRAINING_SLOT_MINUTES;
  if (!Number.isFinite(end) || end >= 1440) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}:00`;
}

export function isTrainingSlot(slot) {
  const end = trainingEndTime(slot?.start_time);
  return Boolean(end && toMinutes(end) === toMinutes(slot?.end_time));
}

export function courseSessionDates(trackCode, start) {
  const track = COURSE_TRACKS[trackCode];
  const date = asDate(start);
  return track && Number.isFinite(+date) && isoDay(date) === start
    ? track.offsets.map((offset) => isoDay(+date + offset * dayMs))
    : [];
}

export function upcomingCourseCycles(trackCode, now = new Date(), count = 3) {
  const track = COURSE_TRACKS[trackCode];
  if (!track) return [];
  // Start from the existing intake's December cadence rather than
  // shifting the cohorts each time a new week begins.
  const anchor = +asDate(track.anchor);
  const interval = track.interval * dayMs;
  const today = +asDate(miamiDate(now));
  let start = anchor + Math.floor((today - anchor) / interval) * interval;
  if (!hasBookingLeadTime(isoDay(start), track.start, now)) start += interval;

  return Array.from({ length: count }, (_, index) => {
    const startDate = isoDay(start + index * interval);
    const dates = courseSessionDates(trackCode, startDate);
    const endDate = dates[dates.length - 1];
    const startYear = startDate.slice(0, 4);
    const endYear = endDate.slice(0, 4);
    const label = startYear === endYear
      ? `${dateLabel(startDate)} – ${dateLabel(endDate)}, ${endYear}`
      : `${dateLabel(startDate)}, ${startYear} – ${dateLabel(endDate)}, ${endYear}`;
    return { startDate, dates, label };
  });
}
