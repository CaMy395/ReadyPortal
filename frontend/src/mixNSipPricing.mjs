export const MIX_N_SIP_IN_PERSON_RATE = 75;
export const MIX_N_SIP_IN_PERSON_MINIMUM = 200;
export const MIX_N_SIP_VIRTUAL_RATE = 50;

export const mixNSipInPersonPricing = `$${MIX_N_SIP_IN_PERSON_RATE} per guest, with a $${MIX_N_SIP_IN_PERSON_MINIMUM} booking minimum.`;

export function mixNSipBaseTotal(sessionMode, guestCount) {
  return sessionMode === 'virtual'
    ? MIX_N_SIP_VIRTUAL_RATE * guestCount
    : Math.max(MIX_N_SIP_IN_PERSON_MINIMUM, MIX_N_SIP_IN_PERSON_RATE * guestCount);
}
