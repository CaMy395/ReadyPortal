export function gigCreateRequest(previous, gig) {
  const payload = JSON.stringify(gig);
  return previous?.payload === payload ? previous : { payload, id: crypto.randomUUID() };
}
