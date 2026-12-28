export const MIX_N_SIP_IN_PERSON_RATE = 75;
export const MIX_N_SIP_IN_PERSON_MINIMUM = 200;
export const MIX_N_SIP_VIRTUAL_RATE = 50;

export const mixNSipInPersonPricing = `$${MIX_N_SIP_IN_PERSON_RATE} per guest, with a $${MIX_N_SIP_IN_PERSON_MINIMUM} booking minimum. Selected experience add-ons count toward the minimum; travel fees are separate.`;

// In-person add-ons satisfy the booking minimum before any separate travel fees.
// Return only the base portion so the actual add-on prices remain itemized.
export function mixNSipBaseTotal(sessionMode, guestCount, addonTotal = 0) {
  return sessionMode === 'virtual'
    ? MIX_N_SIP_VIRTUAL_RATE * guestCount
    : Math.max(MIX_N_SIP_IN_PERSON_MINIMUM - addonTotal, MIX_N_SIP_IN_PERSON_RATE * guestCount);
}
