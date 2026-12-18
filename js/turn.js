/** Authoritative play-turn identity, shared by local play, AI and the server. */
export function beginPlayTurn(state, seat) {
  // Cards stay on the felt for a whole round: clear only this seat's own area
  // when the turn comes back to it.
  if (Array.isArray(state.played)) state.played[seat] = [];
  state.currentSeat = seat;
  state.turnSerial = (state.turnSerial ?? 0) + 1;
  return state;
}
