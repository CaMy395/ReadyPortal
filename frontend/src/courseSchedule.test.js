import {
  COURSE_TRACKS, courseSessionDates, hasBookingLeadTime, isTrainingSlot,
  miamiDate, trainingEndTime, upcomingCourseCycles,
} from "./courseSchedule";

const now = new Date("2026-12-08T22:00:00Z");

test("only three upcoming cycles per track with actual last session dates", () => {
  const [day, evening, weekend] = Object.keys(COURSE_TRACKS)
    .map(track => upcomingCourseCycles(track, now));
  for (const cycles of [day, evening, weekend]) expect(cycles).toHaveLength(3);
  expect(day).toEqual(evening);
  expect(evening[0]).toEqual({
    startDate: "2026-12-21",
    dates: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24",
      "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"],
    label: "Dec 21 – Dec 31, 2026",
  });
  expect(evening[1].startDate).toBe("2027-01-04");
  expect(weekend[0]).toEqual({
    startDate: "2026-12-12",
    dates: ["2026-12-12", "2026-12-19", "2026-12-26", "2027-01-02"],
    label: "Dec 12, 2026 – Jan 2, 2027",
  });
  expect(weekend[1].startDate).toBe("2027-01-09");
});

test("a week rollover does not offer a competing cohort", () => {
  const nextWeek = new Date("2026-12-14T16:00:00Z");
  expect(upcomingCourseCycles("WEEKDAYS_EVENING", nextWeek)[0].startDate)
    .toBe("2026-12-21");
  expect(courseSessionDates("WEEKENDS", "2027-10-30"))
    .toEqual(["2027-10-30", "2027-11-06", "2027-11-13", "2027-11-20"]);
});

test("training must be exactly three hours, with an Eastern lead time", () => {
  expect(miamiDate(new Date("2027-01-01T00:30:00Z"))).toBe("2026-12-31");
  expect(hasBookingLeadTime("2026-12-09", "06:00", now)).toBe(true);
  expect(hasBookingLeadTime("2026-12-09", "04:00", now)).toBe(false);
  expect(trainingEndTime("15:00")).toBe("18:00:00");
  expect(isTrainingSlot({ start_time: "15:00:00", end_time: "18:00" })).toBe(true);
  expect(isTrainingSlot({ start_time: "15:00:00", end_time: "16:00" })).toBe(false);
  expect(trainingEndTime("22:00")).toBe("");
});
