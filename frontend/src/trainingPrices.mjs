export const TRAINING_PRICE = Object.freeze({
  "READY-24": 500, RAS: 100, "RAS-MGR": 120, REFRESHER: 50,
});

export const REFRESHER_TITLE = "Bartending Class (2 hours)";
export const REFRESHER_LABEL = "Bartender Refresher Class";

export function refresherTotal(quantity) {
  const count = Number(quantity);
  const total = count * TRAINING_PRICE.REFRESHER;
  return Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(total) ? total : 0;
}
