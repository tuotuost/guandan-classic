/** Shared timing policy for local and authoritative multiplayer games. */
export const TURN_SECONDS = 30;
/** 进贡/还贡每位玩家 30 秒，超时由权威状态自动托管，避免有人卡住整局。 */
export const TRIBUTE_SECONDS = 30;
export const AI_MIN_SECONDS = 2;
export const AI_MAX_SECONDS = 2;
/** 进贡/还贡阶段 AI 固定等 5 秒，方便看清进贡、还贡提示与牌动画。 */
export const AI_TRIBUTE_SECONDS = 5;

/** AI 出牌/过牌统一等待 2 秒；choose once per turn, never re-sampled on refresh. */
export function randomAITurnDelay(rng = Math.random) {
  return (AI_MIN_SECONDS + Math.floor(rng() * (AI_MAX_SECONDS - AI_MIN_SECONDS + 1))) * 1000;
}
export const createTurnClock = () => ({key: null, deadline: null, paused: false, remaining: TURN_SECONDS * 1000});
export function turnKey(state) {
  return [state.roomId, state.history?.length || 0, state.currentSeat, state.turnSerial ?? 0].join(':');
}
export function syncTurnClock(state, clock, now = Date.now()) {
  if (state.phase !== 'play') {
    Object.assign(clock, createTurnClock());
    state.turnDeadline = null;
    return;
  }
  const key = turnKey(state);
  if (clock.key !== key) Object.assign(clock, {key, deadline: now + TURN_SECONDS * 1000, paused: false, remaining: TURN_SECONDS * 1000});
  clock.paused = false;
  state.turnDeadline = clock.deadline;
}
export const createAIClock = () => ({key: null, due: null});
/** Rescheduling UI/room updates cannot sample a new delay or postpone the same AI turn. */
export function aiWaitForState(state, clock, now = Date.now(), rng = Math.random) {
  let key = null;
  let delay = null;
  if (['tribute','return_tribute'].includes(state.phase)) {
    const steps = state.phase === 'tribute' ? state.tributeState?.steps : state.tributeState?.returnSteps;
    if (steps?.some(step => !step.card && state.seats[step.from]?.isAI)) {
      key = state.phase + ':' + steps.filter(step => step.card).length; delay = AI_TRIBUTE_SECONDS * 1000;
    }
  } else if (state.phase === 'play' && state.seats[state.currentSeat]?.isAI && !state.finished[state.currentSeat]) {
    key = 'play:' + turnKey(state);
  }
  if (!key) {Object.assign(clock, createAIClock()); return null;}
  if (clock.key !== key) {
    clock.key = key;
    clock.due = now + (delay ?? randomAITurnDelay(rng));
  }
  return Math.max(0, clock.due - now);
}
