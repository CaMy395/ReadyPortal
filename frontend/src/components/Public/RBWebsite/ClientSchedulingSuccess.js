// ClientSchedulingSuccess.js
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import axios from "axios";
import { COURSE_TRACKS, TRAINING_SLOT_MINUTES, trainingEndTime } from "../../../courseSchedule";

const API_URL = process.env.REACT_APP_API_URL || "http://localhost:3001";
const TZ = "America/New_York";

function toYMD(d) {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

function parseYMD(ymd) {
  if (!ymd) return null;
  const [y, m, d] = String(ymd).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

function deriveCycleStartYMD(setScheduleLabel) {
  if (!setScheduleLabel) return "";
  const firstPart = String(setScheduleLabel).split("-")[0].trim();
  if (!firstPart) return "";

  const now = new Date();
  const thisYear = now.getUTCFullYear();

  const makeYMD = (year) => {
    const d = new Date(`${firstPart} ${year}`);
    if (isNaN(d.getTime())) return "";
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  };

  let candidateYMD = makeYMD(thisYear);
  if (!candidateYMD) return "";

  const candidateDate = parseYMD(candidateYMD) || new Date();
  const twoWeeksAgo = addDays(new Date(), -14);

  if (candidateDate < twoWeeksAgo) {
    const nextYearYMD = makeYMD(thisYear + 1);
    if (nextYearYMD) candidateYMD = nextYearYMD;
  }

  return candidateYMD;
}

function fmtWhen(dateStr, startStr, endStr, tz) {
  if (!dateStr || !startStr) return "";

  try {
    let cleanDate = String(dateStr).trim();

    // ✅ Handle range
    if (cleanDate.includes(" - ")) {
      cleanDate = deriveCycleStartYMD(cleanDate);
    }

    // ✅ Handle ISO string (THIS IS YOUR BUG)
    if (cleanDate.includes("T")) {
      cleanDate = cleanDate.split("T")[0];
    }

    // ✅ If still not valid, try parsing
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      const parsed = new Date(cleanDate);
      if (!Number.isNaN(parsed.getTime())) {
        cleanDate = toYMD(
          new Date(
            Date.UTC(
              parsed.getFullYear(),
              parsed.getMonth(),
              parsed.getDate(),
              12
            )
          )
        );
      } else {
        return "";
      }
    }

    const [yyyy, mm, dd] = cleanDate.split("-").map(Number);
    if (!yyyy || !mm || !dd) return "";

    const noonUTC = new Date(Date.UTC(yyyy, mm - 1, dd, 12, 0, 0));

    const dateLabel = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      month: "short",
      day: "2-digit",
      year: "numeric",
    }).format(noonUTC);

    const tzParts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      timeZoneName: "short",
    }).formatToParts(noonUTC);

    const tzShort =
      tzParts.find((p) => p.type === "timeZoneName")?.value || "ET";

    const to12h = (t) => {
      const [hStr, mStr = "0"] = String(t || "").split(":");
      let h = Number(hStr);
      if (!Number.isFinite(h)) return "";
      const m = String(Number(mStr || 0)).padStart(2, "0");
      const period = h >= 12 ? "PM" : "AM";
      h = h % 12 || 12;
      return `${h}:${m} ${period}`;
    };

    const start12 = to12h(startStr);
    const end12 = endStr ? to12h(endStr) : "";

    if (!start12) return "";

    return end12
      ? `${dateLabel} • ${start12} – ${end12} ${tzShort}`
      : `${dateLabel} • ${start12} ${tzShort}`;
  } catch {
    return "";
  }
}

function courseTrackFor(preference, time) {
  const value = String(preference || "").trim();
  if (Object.hasOwn(COURSE_TRACKS, value)) return COURSE_TRACKS[value];
  if (/weekend|saturday/i.test(value)) return COURSE_TRACKS.WEEKENDS;
  if (/evening|night|6:00|6\s*pm/i.test(value)) return COURSE_TRACKS.WEEKDAYS_EVENING;
  if (/noon|12:00|12\s*pm|afternoon/i.test(value) || /^12:/.test(time)) {
    return COURSE_TRACKS.WEEKDAYS_DAY;
  }
  if (/weekday/i.test(value) || /^18:/.test(time)) return COURSE_TRACKS.WEEKDAYS_EVENING;
  return null;
}

const norm = (s) => String(s || "").trim().toLowerCase();

const coalesceFromServer = (row) => ({
  id: row.id || row.appointmentId || row.appointment_id,
  title: row.title,
  date: row.date,
  time: row.time,
  end_time: row.end_time,
  client_email: row.client_email,
});

function safeString(s) {
  return (s ?? "").toString();
}

function extractAxiosErrorMessage(err) {
  const data = err?.response?.data;
  if (typeof data === "string") return data;
  if (data?.error) return data.error;
  if (data?.message) return data.message;
  if (data?.details) return data.details;
  const sq = data?.errors?.[0]?.detail;
  if (sq) return sq;
  return err?.message || "Unknown error";
}

export default function ClientSchedulingSuccess() {
  const [searchParams] = useSearchParams();
  const [finalizing, setFinalizing] = useState(true);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const onceRef = useRef(false);

  const paymentLinkId = searchParams.get("paymentLinkId") || "";
  const checkoutReference = searchParams.get("checkoutRef") || "";
  const emailParam = searchParams.get("email") || "";
  const titleParam = searchParams.get("title") || "";
  const itemNameParam = searchParams.get("itemName") || "";
  const amountParam = searchParams.get("amount") || "";
  const dateParam = searchParams.get("date") || "";
  const timeParam = searchParams.get("time") || "";
  const endParam = searchParams.get("end") || "";
  const cycleStartParam = searchParams.get("cycleStart") || "";
  const cycleLabelParam = searchParams.get("cycleLabel") || "";
  const setScheduleParam = searchParams.get("setSchedule") || "";
  const preferredTimeParam = searchParams.get("preferredTime") || "";
  const courseTrackParam = searchParams.get("courseTrack") || "";
  const courseParam = searchParams.get("course") || "";
  const rawCourseCode = searchParams.get("courseCode") || "";
  const redirectCourseCode = ["READY-24", "RAS", "RAS-MGR"].includes(rawCourseCode)
    ? rawCourseCode : "";
  const nameParam = searchParams.get("name") || "";

  const pendingAppointment = useMemo(() => {
    try {
      const raw = localStorage.getItem("pendingAppointment");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);

  const pendingCourse = useMemo(() => {
    try {
      const raw = localStorage.getItem("pendingBartendingCourse");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);

  function mergeFromLocalAndURL() {
    const b = pendingAppointment && (!redirectCourseCode || (
      pendingAppointment.courseCode === redirectCourseCode &&
      (!dateParam || pendingAppointment.date === dateParam) &&
      (!timeParam || pendingAppointment.time === timeParam)
    )) ? pendingAppointment : {};
    const c = pendingCourse && (!redirectCourseCode || (
      pendingCourse.courseCode === redirectCourseCode &&
      (!dateParam || pendingCourse.cycleStart === dateParam)
    )) ? pendingCourse : {};

    const emailFallback = (
      emailParam ||
      b.client_email ||
      b.email ||
      c.email ||
      ""
    ).trim();

    const setScheduleLabel =
      b.setSchedule ||
      c.setSchedule ||
      setScheduleParam ||
      cycleLabelParam ||
      "";

    const preferredTime =
      b.preferredTime ||
      c.preferredTime ||
      preferredTimeParam ||
      courseTrackParam ||
      "";

    const derivedCycleStart =
      b.cycleStart ||
      c.cycleStart ||
      cycleStartParam ||
      deriveCycleStartYMD(setScheduleLabel);

    const cleanDate =
      b.date ||
      c.date ||
      dateParam ||
      derivedCycleStart ||
      deriveCycleStartYMD(setScheduleLabel);

    return {
      ...c,
      ...b,
      title:
        ((redirectCourseCode && titleParam) || b.title || c.title || titleParam || itemNameParam || "").trim() ||
        "Bartending Course",
      client_name: (
        b.client_name ||
        c.fullName ||
        b.client_email ||
        nameParam ||
        emailFallback ||
        "Guest"
      ).trim(),
      client_email: emailFallback,
      client_phone:
  b.client_phone ||
  c.client_phone ||
  searchParams.get("phone") ||
  "",
      date: cleanDate,
      time: b.time || c.time || timeParam || "",
      end_time: b.end_time || c.end_time || endParam || "",
      price: Number(b.price || c.price || 0) || 0,
      cycleStart: derivedCycleStart,
      preferredTime,
      courseTrack: b.courseTrack || c.courseTrack || courseTrackParam || preferredTime,
      courseFlag:
        courseParam === "1" ||
        b.courseFlag ||
        c.courseFlag ||
        b.course ||
        c.course,
      setSchedule: setScheduleLabel,
      addons: b.addons || c.addons || [],
      guestCount: b.guestCount || c.guestCount,
      classCount: b.classCount || c.classCount,
      description: b.description || c.description || "",

      // Training-course metadata survives the Square redirect through localStorage.
      courseCode: redirectCourseCode || b.courseCode || c.courseCode || "",
      courseName: b.courseName || c.courseName || "",
      courseHours: Number(b.courseHours || c.courseHours || 0) || 0,
      curriculumVersion:
        b.curriculumVersion || c.curriculumVersion || "",
      isAdult: c.isAdult ?? b.isAdult ?? "",
      experience: c.experience ?? b.experience ?? "",
      referral: c.referral || b.referral || "",
      referralDetails:
        c.referralDetails || b.referralDetails || "",
      paymentPlan: c.paymentPlan || b.paymentPlan || "Full",
      depositOnly: c.depositOnly ?? b.deposit_only ?? b.depositOnly ?? false,
      depositAmount: Number(c.depositAmount || b.deposit_amount || b.depositAmount || 0) || 0,
      amountDueNow: Number(c.amountDueNow || b.amount_due_now || b.amountDueNow || 0) || 0,
      fullName:
        c.fullName || b.fullName || b.client_name || nameParam || "",
    };
  }

  function isCourseFrom(base) {
    const t = String(base?.title || "").toLowerCase();
    const itemT = String(itemNameParam || "").toLowerCase();
    const code = String(base?.courseCode || "")
      .trim()
      .toUpperCase();

    return (
      ["READY-24", "RAS", "RAS-MGR"].includes(code) ||
      t.includes("bartending course") ||
      t.includes("responsible alcohol service") ||
      t.includes("responsible vendor manager") ||
      itemT.includes("course") ||
      base?.courseFlag ||
      base?.course === true ||
      courseParam === "1"
    );
  }

  function requireBasicsOrThrow(p, label) {
    if (!p.title || !p.date || !p.time || !p.client_email) {
      throw new Error(
        `${label}: missing details. If you completed payment, please contact us.`
      );
    }
  }

  function isBarePaymentFlow() {
    const hasPayment = !!paymentLinkId || !!amountParam;
    if (!hasPayment) return false;

    const hasApptHints =
      !!pendingAppointment ||
      !!pendingCourse ||
      !!dateParam ||
      !!timeParam ||
      !!cycleStartParam ||
      !!setScheduleParam ||
      !!preferredTimeParam ||
      !!courseTrackParam ||
      courseParam === "1";

    return !hasApptHints;
  }

  async function rescueIfCreated(base, paidAmount) {
    try {
      const date = base?.date;
      const email = (base?.client_email || "").trim();
      if (!date || !email) return null;

      const trainingTitle = {
        RAS: "Responsible Alcohol Service",
        "RAS-MGR": "Responsible Vendor Manager Training",
      }[base?.courseCode];
      const existing = await lookupExisting({
        title: trainingTitle || base?.title,
        client_email: email,
        date,
        time: base?.time,
      }, { exact: Boolean(trainingTitle) });

      if (existing) {
        setResult({
          appointmentId: existing.id,
          title: existing.title || base.title,
          date: existing.date || base.date,
          start: existing.time || base.time,
          end: existing.end_time || base.end_time,
          amount: paidAmount,
        });
        return existing;
      }

      return null;
    } catch {
      return null;
    }
  }

  useEffect(() => {
    if (onceRef.current) return;
    onceRef.current = true;

    (async () => {
      const base = mergeFromLocalAndURL();

      try {
        const amountNum = Number(amountParam || NaN);
        const paidAmount = Number.isFinite(amountNum)
          ? amountNum
          : Number(base.price || 0) || 0;

        if (isBarePaymentFlow()) {
          setResult({
            appointmentId: null,
            title: itemNameParam || titleParam || base.title || "Payment Received",
            date: "",
            start: "",
            end: "",
            amount: paidAmount,
          });
          return;
        }

        if (paymentLinkId || amountParam) {
          if (isCourseFrom(base)) {
            await finalizeCourse(base, paidAmount);
          } else {
            await finalizePaid(base, paidAmount);
          }
          return;
        }

        if (emailParam) {
          if (isCourseFrom(base)) {
            await finalizeCourse(base, paidAmount);
          } else {
            await finalizeNoPayment(base);
          }
          return;
        }

        setError(
          "We couldn’t find booking details to finalize. If you completed payment, please contact us."
        );
      } catch (e) {
        const msg = extractAxiosErrorMessage(e);
        const paidAmountFallback = Number(amountParam || base.price || 0) || 0;
        const rescued = await rescueIfCreated(base, paidAmountFallback);

        if (!rescued) {
          setError(msg || "Something went wrong finalizing your booking.");
        }
      } finally {
        setFinalizing(false);
        localStorage.removeItem("pendingAppointment");
        localStorage.removeItem("pendingBartendingCourse");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function finalizePaid(preset, paidAmount) {
    const base = preset || mergeFromLocalAndURL();
    requireBasicsOrThrow(base, "Paid finalize");
    const amountAppliedToBalance = base.deposit_only || base.depositOnly
      ? Number(base.deposit_amount || base.depositAmount || paidAmount || 0) || 0
      : Number(base.amount_due_now || base.amountDueNow || base.price || paidAmount || 0) || 0;

    const created = await createOrFindAppointment({
      title: base.title,
      client_name: base.client_name || base.client_email,
      client_email: base.client_email,
      client_phone: base.client_phone,
      appointment_sms_opt_in: base.appointment_sms_opt_in === true,
      booking_email_offers_opt_in: base.booking_email_offers_opt_in === true,
      date: base.date,
      time: base.time,
      end_time: base.end_time,
      status: "confirmed",
      payment_method: "Square",
      amount_paid: amountAppliedToBalance,
      gross_amount: paidAmount,
      price: Number(base.price || paidAmount || 0) || 0,
      guestCount: base.guestCount,
      classCount: base.classCount,
      addons: base.addons,
      description: base.description || `Client booked a ${base.title} appointment`,
      checkout_reference: checkoutReference,
    });

    if (created) {
      setResult({
        appointmentId: created.id,
        title: created.title || base.title,
        date: created.date || base.date,
        start: created.time || base.time,
        end: created.end_time || base.end_time,
        amount: paidAmount,
      });
    }
  }

  async function finalizePaidCourseEnrollment(base, appointment, paidAmount) {
    const courseCode = String(base?.courseCode || "")
      .trim()
      .toUpperCase();

    if (!courseCode) {
      throw new Error(
        "Course enrollment could not be finalized because the course code is missing."
      );
    }

    const fullName = (
      base?.fullName ||
      base?.client_name ||
      base?.client_email ||
      ""
    ).trim();

    const enrollmentPayload = {
      fullName,
      email: (base?.client_email || "").trim(),
      phone: base?.client_phone || "",

      isAdult: base?.isAdult,
      experience: base?.experience,

      courseCode,
      courseName: base?.courseName || "",
      courseHours: Number(base?.courseHours || 0) || null,
      curriculumVersion: base?.curriculumVersion || "",

      setSchedule:
        base?.setSchedule ||
        (appointment?.date
          ? `${appointment.date} ${appointment.time || ""}`.trim()
          : ""),

      preferredTime:
        base?.preferredTime ||
        base?.courseTrack ||
        "",

      referral: base?.referral || "",
      referralDetails: base?.referralDetails || "",

      paymentPlan: base?.paymentPlan || "Full",
      addons: Array.isArray(base?.addons) ? base.addons : [],

      payment_method: "Square",
      amount_paid: Number(paidAmount || 0) || 0,

      appointment_id:
        appointment?.id ||
        appointment?.appointmentId ||
        appointment?.appointment_id ||
        null,

      appointment_date:
        appointment?.date || base?.date || null,

      appointment_time:
        appointment?.time || base?.time || null,

      appointment_end_time:
        appointment?.end_time || base?.end_time || null,
    };

    const response = await axios.post(
      `${API_URL}/api/bartending-course/paid-enrollment`,
      enrollmentPayload
    );

    return response?.data || null;
  }

  async function finalizeCourse(preset, paidAmount = 0) {
    const base = preset || mergeFromLocalAndURL();

    const email = (base.client_email || "").trim();
    if (!email) {
      throw new Error("Course finalize: missing client email.");
    }

    const courseCode = String(base.courseCode || "")
      .trim()
      .toUpperCase();

    // New course flow should always carry a courseCode.
    // This fallback preserves older READY-24 payments that were already in flight.
    const resolvedCourseCode =
      courseCode ||
      (/bartending course/i.test(base.title || itemNameParam || "")
        ? "READY-24"
        : "");

    if (!resolvedCourseCode) {
      throw new Error(
        "Course finalize: missing course selection. If you completed payment, please contact us."
      );
    }

    // =====================================================
    // READY-24
    // Keep the existing course-auto behavior that creates
    // the full bartending-course schedule from the chosen cycle.
    // =====================================================
    if (resolvedCourseCode === "READY-24") {
      const cycleStart =
        base.cycleStart ||
        deriveCycleStartYMD(base.setSchedule) ||
        base.date;

      const track = courseTrackFor(base.courseTrack || base.preferredTime, base.time);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cycleStart || "") || !track) {
        throw new Error(
          "Ready Bar Course finalize: missing class-cycle details."
        );
      }

      const first = { date: cycleStart, time: track.start, end_time: track.end };

      const createResp = await axios.post(`${API_URL}/appointments`, {
        title: "Bartending Course",
        client_name: base.client_name || email,
        client_email: email,
        client_phone: base.client_phone,
        appointment_sms_opt_in: base.appointment_sms_opt_in === true,
        booking_email_offers_opt_in: base.booking_email_offers_opt_in === true,

        date: first.date,
        time: first.time,
        end_time: first.end_time,

        status: "confirmed",
        payment_method: "Square",
        price: Number(base.price || paidAmount || 0) || 0,
        amount_paid: Number(base.amountDueNow || base.price || paidAmount || 0) || 0,
        gross_amount: paidAmount,

        source: "course-auto",
        isAdmin: true,

        preferredTime: base.preferredTime || base.courseTrack,
        courseTrack: base.courseTrack || base.preferredTime,
        setSchedule: base.setSchedule,
        cycleStart,

        course: true,
        courseCode: "READY-24",
        courseName: base.courseName || "The Ready Bar Course",
        courseHours: Number(base.courseHours || 24) || 24,
        curriculumVersion: base.curriculumVersion || "",

        addons: base.addons,
        guestCount: base.guestCount,
        classCount: base.classCount,
      });

      const appt = createResp?.data?.appointment;

      if (!appt) {
        throw new Error(
          "We couldn’t create the Ready Bar Course schedule automatically. If you completed payment, please contact us."
        );
      }

      await finalizePaidCourseEnrollment(
        {
          ...base,
          courseCode: "READY-24",
          courseName: base.courseName || "The Ready Bar Course",
          courseHours: Number(base.courseHours || 24) || 24,
        },
        appt,
        paidAmount
      );

      setResult({
        appointmentId: appt.id,
        title: "The Ready Bar Course",
        date: appt.date || first.date,
        start: appt.time || first.time,
        end: appt.end_time || first.end_time,
        amount: Number(base.price || paidAmount || 0) || 0,
      });

      return;
    }

    // =====================================================
    // RAS + RAS-MGR
    // These are ONE 3-hour appointment chosen from
    // weekly_availability. Do NOT generate READY-24 sessions.
    // =====================================================
    if (
      resolvedCourseCode === "RAS" ||
      resolvedCourseCode === "RAS-MGR"
    ) {
      requireBasicsOrThrow(base, "Training course finalize");

      const actualCourseTitle = resolvedCourseCode === "RAS-MGR"
        ? "Responsible Vendor Manager Training"
        : "Responsible Alcohol Service";
      const endTime = trainingEndTime(base.time);
      if (!endTime) throw new Error("Training course finalize: invalid start time.");

      const created = await createOrFindAppointment({
        title: actualCourseTitle,
        client_name: base.client_name || email,
        client_email: email,
        client_phone: base.client_phone,
        appointment_sms_opt_in: base.appointment_sms_opt_in === true,
        booking_email_offers_opt_in: base.booking_email_offers_opt_in === true,

        date: base.date,
        time: base.time,
        end_time: endTime,

        status: "confirmed",
        payment_method: "Square",
        amount_paid: Number(base.amountDueNow || base.price || paidAmount || 0) || 0,
        gross_amount: paidAmount,
        price: Number(base.price || paidAmount || 0) || 0,

        source: "course-auto",
        isAdmin: true,

        course: true,
        courseCode: resolvedCourseCode,
        courseName: actualCourseTitle,
        courseHours: TRAINING_SLOT_MINUTES / 60,
        curriculumVersion: base.curriculumVersion || "",

        preferredTime: base.preferredTime,
        courseTrack: base.courseTrack,
        setSchedule: base.setSchedule,

        addons: base.addons,
        description:
          base.description ||
          `Client booked ${actualCourseTitle}`,
        checkout_reference: checkoutReference,
      }, { training: true });

      if (!created) {
        throw new Error(
          "We couldn’t create the training appointment automatically. If you completed payment, please contact us."
        );
      }

      await finalizePaidCourseEnrollment(
        {
          ...base,
          courseCode: resolvedCourseCode,
          courseName: actualCourseTitle,
          courseHours: TRAINING_SLOT_MINUTES / 60,
        },
        created,
        paidAmount
      );

      setResult({
        appointmentId: created.id,
        title: actualCourseTitle,
        date: created.date || base.date,
        start: created.time || base.time,
        end: created.end_time || endTime,
        amount: Number(base.price || paidAmount || 0) || 0,
      });

      return;
    }

    throw new Error(
      `Unsupported training course: ${resolvedCourseCode}`
    );
  }

  async function finalizeNoPayment(preset) {
    const base = preset || mergeFromLocalAndURL();
    requireBasicsOrThrow(base, "Finalize");

    const created = await createOrFindAppointment({
      title: base.title,
      client_name: base.client_name || base.client_email || "Guest",
      client_email: base.client_email,
      client_phone: base.client_phone,
      appointment_sms_opt_in: base.appointment_sms_opt_in === true,
      booking_email_offers_opt_in: base.booking_email_offers_opt_in === true,
      date: base.date,
      time: base.time,
      end_time: base.end_time,
      status: "confirmed",
      payment_method: base.payment_method || "None",
      amount_paid: base.price || 0,
      price: base.price || 0,
      addons: base.addons,
      guestCount: base.guestCount,
      classCount: base.classCount,
      description: base.description || `Client booked a ${base.title} appointment`,
    });

    if (created) {
      setResult({
        appointmentId: created.id,
        title: created.title || base.title,
        date: created.date || base.date,
        start: created.time || base.time,
        end: created.end_time || base.end_time,
        amount: base.price || 0,
      });
    }
  }

  async function createOrFindAppointment(payload, { training = false } = {}) {
    // Training relies on the server's client + date + time + title uniqueness.
    // A different booking by the same client on that day cannot satisfy it.
    if (!training) {
      const existing = await lookupExisting(payload);
      if (existing) return existing;
    }

    const resp = await axios.post(`${API_URL}/appointments`, {
      ...payload,
      isAdmin: true,
    });

    if ((resp.status === 201 || resp.status === 200) && resp.data?.appointment) {
      return coalesceFromServer(resp.data.appointment);
    }

    throw new Error("Could not create appointment from payment.");
  }

  async function lookupExisting(payload, { exact = false } = {}) {
    const date = payload?.date;
    const email = (payload?.client_email || "").trim();
    if (!date || !email || String(date).includes(" - ")) return null;

    try {
      const r = await axios.get(`${API_URL}/appointments/by-date`, {
        params: { date },
      });

      const list = Array.isArray(r?.data) ? r.data : [];
      const emailN = norm(email);
      const timeN = norm(payload?.time);
      const titleN = norm(payload?.title);

      const match =
        list.find(
          (x) =>
            norm(x.client_email) === emailN &&
            norm(x.time) === timeN &&
            norm(x.title) === titleN
        ) ||
        (!exact && (
          list.find((x) => norm(x.client_email) === emailN && norm(x.time) === timeN) ||
          list.find((x) => norm(x.client_email) === emailN)
        ));

      return match ? coalesceFromServer(match) : null;
    } catch {
      return null;
    }
  }

  const safeTitle = useMemo(() => {
    if (result?.title && String(result.title).trim()) {
      return String(result.title).trim();
    }
    const merged = mergeFromLocalAndURL();
    return merged.title || "Unknown Appointment";
  }, [result]);

  const whenString = useMemo(() => {
    const b = mergeFromLocalAndURL();

    const rawDate = result?.date || b.date || b.cycleStart;
    const date =
      rawDate && String(rawDate).includes(" - ")
        ? b.cycleStart || deriveCycleStartYMD(rawDate)
        : rawDate;

    const start = result?.start || b.time;
    const end = result?.end || b.end_time;

    return fmtWhen(date, start, end, TZ);
  }, [result]);

  const amountDisplay = useMemo(() => {
    const n = Number(result?.amount ?? mergeFromLocalAndURL().price ?? 0);
    return Number.isFinite(n) ? n.toFixed(2) : "0.00";
  }, [result]);

  const emailDisplay = useMemo(() => {
    const b = mergeFromLocalAndURL();
    return safeString(b.client_email || emailParam).trim();
  }, [emailParam]);

  return (
    <div style={{ maxWidth: 760, margin: "20px auto", padding: "0 16px" }}>
      <h2 style={{ marginBottom: 12 }}>Payment / Booking Status</h2>

      {finalizing && (
        <div
          style={{
            background: "#fff3cd",
            border: "1px solid #ffeeba",
            color: "#856404",
            padding: 10,
            borderRadius: 8,
            marginBottom: 12,
          }}
        >
          <strong>Finalizing your booking…</strong> Please don’t close or navigate away.
        </div>
      )}

      {!!error && (
        <div
          style={{
            background: "#fdecea",
            border: "1px solid #f5c2c7",
            color: "#b02a37",
            padding: 10,
            borderRadius: 8,
            marginBottom: 12,
            lineHeight: 1.45,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>We hit a snag.</div>
          <div style={{ marginBottom: 10 }}>{error}</div>

          {!!emailDisplay && (
            <div style={{ fontSize: 13, opacity: 0.9 }}>
              If you already paid, please screenshot this page and email support.
              <br />
              <strong>Email on file:</strong> {emailDisplay}
            </div>
          )}
        </div>
      )}

      {!!result && (
        <div
          style={{
            background: "#e6ffed",
            border: "1px solid #b7eb8f",
            color: "#135200",
            padding: "12px 14px",
            borderRadius: 10,
            marginBottom: 12,
            lineHeight: 1.45,
          }}
        >
          <strong style={{ display: "block", marginBottom: 6 }}>
            You're all set! 🎉
          </strong>

          {result?.appointmentId && (
            <div>
              <strong>Appointment ID:</strong> {result.appointmentId}
            </div>
          )}

          <div>
            <strong>What:</strong> {safeTitle}
          </div>

          <div>
            <strong>When:</strong> {whenString || "—"}
          </div>

          <div>
            <strong>Amount recorded:</strong> ${amountDisplay}
          </div>

          <div style={{ marginTop: 10 }}>
            <Link to="/rb">Back to Portal</Link>
          </div>
        </div>
      )}

      {!finalizing && !error && !result && (
        <div
          style={{
            background: "#eef2ff",
            border: "1px solid #c7d2fe",
            color: "#1e3a8a",
            padding: 10,
            borderRadius: 8,
            marginBottom: 12,
          }}
        >
          We couldn’t find booking details to display. If you completed payment, please contact us.
        </div>
      )}
    </div>
  );
}

