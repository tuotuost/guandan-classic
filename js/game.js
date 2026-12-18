/**
 * Guandan game state machine (local + host authority for multiplayer).
 */

import {
  createDeck, shuffle, deal, isWild, isLevelCard, sortHand, displayRank, cardLabel, RANKS, RANK_VALUE, weakestHandSeat, hasDoubleBigJoker,
  isLegalTributeCard, isLegalReturnTributeCard,
} from './cards.js';
import {
  analyzeCombo, canBeat, settleHand, advanceLevel, comboLabel, COMBO, singleStrength,
} from './rules.js';
import { aiChoosePlay, aiChooseTribute, aiChooseReturnTribute } from './ai.js';
import { defaultArrange } from './arrange.js';
import {beginPlayTurn} from './turn.js';
import {TRIBUTE_SECONDS} from './timing.js';

export const PHASE = {
  LOBBY: 'lobby',
  DEALING: 'dealing',
  TRIBUTE: 'tribute',
  RETURN_TRIBUTE: 'return_tribute',
  PLAY: 'play',
  SETTLE: 'settle',
};

const NAMES = ['玩家', '东家', '对家', '西家'];

export function createInitialState(opts = {}) {
  return {
    roomId: opts.roomId || null,
    phase: PHASE.LOBBY,
    seats: [null, null, null, null], // { id, name, isAI, isHost }
    localSeat: 0,
    level: { us: '2', them: '2' }, // team0 (seats 0,2) vs team1 (1,3) — mapped to local view
    bankLevel: '2', // current playing level = winner's level
    playingTeam: 0, // whose level is being played
    goal: 'A',
    hands: [[], [], [], []],
    arranged: [null, null, null, null],
    currentSeat: 0,
    turnSerial: 0,
    leadSeat: 0,
    firstLead: 0, // 本局首出座位（整局不变，供「首」标识使用）
    scoresBySeat: [0, 0, 0, 0], // 每人的累计分数，默认 0
    headWins: [0, 0, 0, 0], // 每人拿到头游的局数（总结算「头游:N」）
    handWins: [0, 0, 0, 0], // 每人所在队伍获胜的局数（总结算「胜局:N」）
    pendingScores: null, // 上一局结算出的分数，下一局开始前累加
    lastCombo: null,
    lastComboSeat: null,
    passCount: 0,
    played: [[], [], [], []], // cards on the felt per seat, cleared when that seat's turn returns
    finishOrder: [],
    finished: [false, false, false, false],
    settlement: null,
    // 结算页四家「继续」准备状态：四家全部准备好才开下一把，避免一人点了就开。
    rematchReady: [false, false, false, false],
    tributeState: null,
    history: [],
    scores: { us: 0, them: 0 }, // hand wins count optional
    message: '',
    turnDeadline: null,
  };
}

export function teamOf(seat) {
  return seat % 2;
}

export function addPlayer(state, seat, player) {
  const s = cloneState(state);
  s.seats[seat] = { ...player, seat };
  return s;
}

export function addAI(state, seat) {
  return addPlayer(state, seat, {
    id: `ai-${seat}-${Date.now()}`,
    name: `人机${seat + 1}`,
    isAI: true,
    isHost: false,
  });
}

export function fillAI(state) {
  let s = state;
  for (let i = 0; i < 4; i++) {
    if (!s.seats[i]) s = addAI(s, i);
  }
  return s;
}

/** 发牌并重置本局牌桌状态，但不决定阶段。 */
export function dealHandForMatch(state) {
  let s = cloneState(state);
  // 上一局按掼蛋名次挣到的分数，在下一局发牌前加到每个人的累计分数上。
  if (s.pendingScores) {
    s.scoresBySeat = (s.scoresBySeat || [0, 0, 0, 0]).map((v, i) => (v || 0) + (s.pendingScores[i] || 0));
    s.pendingScores = null;
  }
  const deck = shuffle(createDeck());
  s.hands = deal(deck).map((h) => sortHand(h, s.bankLevel));
  // 首出不是固定房主：有进贡时按进贡结果，否则用牌库牌力口径找发到的牌最差的一家。
  s.firstLead = s.tributeState?.firstLead ?? weakestHandSeat(s.hands, s.bankLevel);
  // Default: unsorted layout — player chooses 一键理 / 自主理
  s.arranged = s.hands.map((h) => defaultArrange(h, s.bankLevel));
  s.played = [[], [], [], []];
  s.finishOrder = [];
  s.finished = [false, false, false, false];
  s.lastCombo = null;
  s.lastComboSeat = null;
  s.passCount = 0;
  s.settlement = null;
  s.rematchReady = [false, false, false, false];
  s.kanggong = false;
  s.message = '';
  s.history = [];
  s.turnSerial = 0;
  return s;
}

function beginHandPlay(state, { withTribute = false } = {}) {
  let s = cloneState(state);
  if (withTribute && s.tributeState?.pending?.length) {
    // 抗贡：进贡方（上局末游/三游）这一把抓到双大王，本局免进贡还贡，直接开打。
    const contributors = s.tributeState.pending.map((t) => t.from);
    if (contributors.some((seat) => hasDoubleBigJoker(s.hands[seat]))) {
      s.kanggong = true;
      s.phase = PHASE.PLAY;
      beginPlayTurn(s, s.firstLead ?? s.tributeState?.firstLead ?? 0);
      s.leadSeat = s.currentSeat;
      s.tributeState = null;
      s.message = '抗贡：本局不用进贡还贡';
    } else {
      s.phase = PHASE.TRIBUTE;
      s.message = '进贡阶段';
      s.tributeDeadline = Date.now() + TRIBUTE_SECONDS * 1000;
    }
  } else {
    s.phase = PHASE.PLAY;
    s.tributeDeadline = null;
    // 首出者由 dealHandForMatch 按手牌牌力（或进贡结果）算好，HUD 的「首」标识读同一个值。
    beginPlayTurn(s, s.firstLead ?? s.tributeState?.firstLead ?? 0);
    s.leadSeat = s.currentSeat;
    s.tributeState = null;
    s.message = `${seatName(s, s.currentSeat)} 出牌`;
  }
  return s;
}

export function startMatch(state, {withTribute = false} = {}) {
  return beginHandPlay(dealHandForMatch(state), {withTribute});
}

export function startHand(state, { withTribute = false } = {}) {
  return beginHandPlay(dealHandForMatch(state), { withTribute });
}

export function seatName(state, seat) {
  return state.seats[seat]?.name || NAMES[seat];
}

/** Local view: team "us" = localSeat's team */
export function levelView(state) {
  const myTeam = teamOf(state.localSeat);
  return {
    us: myTeam === 0 ? state.level.us : state.level.them,
    them: myTeam === 0 ? state.level.them : state.level.us,
    bank: state.bankLevel,
  };
}

export function playCards(state, seat, cards) {
  let s = cloneState(state);
  if (s.phase !== PHASE.PLAY) return { state: s, error: '非出牌阶段' };
  if (seat !== s.currentSeat) return { state: s, error: '未轮到该玩家' };
  if (s.finished[seat]) return { state: s, error: '已出完' };

  const hand = s.hands[seat];
  const ids = new Set(cards.map((c) => c.id));
  const selected = hand.filter((c) => ids.has(c.id));
  if (selected.length !== cards.length) return { state: s, error: '手牌不匹配' };

  const combo = analyzeCombo(selected, s.bankLevel);
  if (!combo) return { state: s, error: '不是合法牌型' };

  const mustBeat = s.lastCombo && s.lastComboSeat !== seat;
  // After everyone passes, lastCombo cleared — free lead
  if (mustBeat && !canBeat(s.lastCombo, combo, s.bankLevel)) {
    return { state: s, error: '压不住上家' };
  }
  if (!mustBeat && s.lastCombo && s.lastComboSeat === null) {
    // free
  }

  // Remove from hand
  s.hands[seat] = hand.filter((c) => !ids.has(c.id));
  s.arranged[seat] = defaultArrange(s.hands[seat], s.bankLevel);
  // Keep the rest of the round's cards on the felt; only this seat's area is replaced.
  s.played[seat] = selected;
  // 有人真的压牌了，才清掉更早出完的人留在桌面上的最后一手牌；
  // 在此之前它必须一直可见，否则压牌的人不知道要压什么。
  clearFinishedPlayed(s);
  s.lastCombo = combo;
  s.lastComboSeat = seat;
  s.passCount = 0;
  s.leadSeat = seat;
  s.history.push({ seat, action: 'play', combo: { ...combo, cards: selected }, label: comboLabel(combo) });

  for (let i = 0; i < 4; i++) {
    s.arranged[i] = defaultArrange(s.hands[i], s.bankLevel);
  }

  const fin = resolveFinish(s);
  s = fin.state;
  if (fin.ended) return { state: s, error: null };

  s = advanceTurn(s);
  return { state: s, error: null };
}

export function pass(state, seat) {
  let s = cloneState(state);
  if (s.phase !== PHASE.PLAY) return { state: s, error: '非出牌阶段' };
  if (seat !== s.currentSeat) return { state: s, error: '未轮到' };
  if (s.finished[seat]) return { state: s, error: '已出完' };
  if (!s.lastCombo || s.lastComboSeat === seat) return { state: s, error: '首家出牌不能过' };

  s.played[seat] = [];
  s.passCount += 1;
  s.history.push({ seat, action: 'pass' });
  s.message = `${seatName(s, seat)} 不出`;

  // If all other active players passed, clear and leader continues
  const active = [0, 1, 2, 3].filter((i) => !s.finished[i]);
  const others = active.filter((i) => i !== s.lastComboSeat);
  if (s.passCount >= others.length) {
    const lastPlayer = s.lastComboSeat ?? s.leadSeat;
    s.lastCombo = null;
    s.lastComboSeat = null;
    s.passCount = 0;
    // The round's cards stay visible; beginPlayTurn clears only the new leader's own area.
    // 接风：最后一手牌的人已出完，其余三家都要不起 → 牌权交给他的对家（队友）；
    // 队友也出完时退化为下一个未出完的玩家。
    let leader = lastPlayer;
    if (s.finished[lastPlayer]) {
      const partner = (lastPlayer + 2) % 4;
      leader = !s.finished[partner] ? partner : nextActive(s, lastPlayer);
      s.message = `${seatName(s, leader)} 接风出牌`;
    } else {
      s.message = `${seatName(s, leader)} 继续出牌`;
    }
    s.leadSeat = leader;
    // 接风（其余人都不要）之后才清掉出完者最后一手牌。
    clearFinishedPlayed(s);
    beginPlayTurn(s, leader);
    return { state: s, error: null };
  }

  s = advanceTurn(s);
  return { state: s, error: null };
}

function advanceTurn(s) {
  beginPlayTurn(s, nextActive(s, s.currentSeat));
  s.message = `${seatName(s, s.currentSeat)} 出牌`;
  return s;
}

function nextActive(s, from) {
  for (let k = 1; k <= 4; k++) {
    const i = (from + k) % 4;
    if (!s.finished[i]) return i;
  }
  return from;
}

function finishTitle(n) {
  return ['', '头游', '二游', '三游', '末游'][n] || '';
}

/** 清掉已出完的人的桌面残牌。只在「有人压牌成功后」或「接风后」以及结算时调用：
 *  出完那一手必须一直留到别人能看清并压牌/接风为止，不能出完立刻消失。
 *  同时认 finished 与 finishOrder，避免两者不同步时漏清。 */
function clearFinishedPlayed(s) {
  if (!Array.isArray(s.played)) return s;
  for (let i = 0; i < 4; i++) {
    if (s.finished?.[i] || (s.finishOrder || []).includes(i)) s.played[i] = [];
  }
  return s;
}

function resolveFinish(s) {
  const newly = [];
  for (let seat = 0; seat < 4; seat++) {
    if (!s.finished[seat] && (s.hands[seat] || []).length === 0 && !s.finishOrder.includes(seat)) {
      s.finished[seat] = true;
      s.finishOrder.push(seat);
      newly.push(seat);
    }
  }
  // 兜底修复 finished / finishOrder 不同步：只要有一处漏记，双上判定就会失效，
  // 出现「我和队友拿头游二游却还在继续打」。两个标记必须永远一致。
  for (let seat = 0; seat < 4; seat++) {
    if (s.finished[seat] && !s.finishOrder.includes(seat)) s.finishOrder.push(seat);
  }
  for (const seat of s.finishOrder) if (!s.finished[seat]) s.finished[seat] = true;
  if (newly.length && s.finishOrder.length <= 3) {
    const last = newly[newly.length - 1];
    s.message = `${seatName(s, last)} ${finishTitle(s.finishOrder.indexOf(last) + 1)}`;
  }
  const rest = () => [0, 1, 2, 3].filter(i => !s.finished[i] && !s.finishOrder.includes(i));
  // 双上：头游与二游同队 → 本局立即结束。剩下两人不再打，手牌最多的是末游。
  if (s.finishOrder.length >= 2 && teamOf(s.finishOrder[0]) === teamOf(s.finishOrder[1])) {
    const byHandDesc = rest().slice().sort((a, b) => (s.hands[b]?.length || 0) - (s.hands[a]?.length || 0) || a - b);
    // 只在名次还没补齐时补三游/末游，避免已有 3、4 项时 push 出 5 项。
    if (s.finishOrder.length === 2 && byHandDesc.length >= 2) s.finishOrder.push(byHandDesc[1], byHandDesc[0]);
    else if (s.finishOrder.length < 4 && byHandDesc.length === 1) s.finishOrder.push(byHandDesc[0]);
    return { state: finishHand(clearFinishedPlayed(s)), ended: true, newly };
  }
  // 头游/二游分属两队：继续打，直到第三家出完，最后一家自动末游。
  if (s.finishOrder.length >= 3) {
    const remain = rest();
    if (remain.length) s.finishOrder.push(remain[0]);
    return { state: finishHand(clearFinishedPlayed(s)), ended: true, newly };
  }
  return { state: s, ended: false, newly };
}

export function maybeFinishHand(state) {
  if (!state || state.phase !== PHASE.PLAY) return state;
  const r = resolveFinish(cloneState(state));
  return r.ended || r.newly.length ? r.state : state;
}

/** 个人名次积分：头游 3 分、二游 2 分、三游 1 分、末游 0 分，
 *  同队两人不再同分，过 A 总结算按累计分数就能排出第 1~4 名。
 *  升级（settleHand 的 levelUp / advanceLevel）仍按原来的双上3、头三2、头末1，不受影响。
 *  下一把开始前累加到 scoresBySeat。 */
export const RANK_SCORE = [3, 2, 1, 0];
export function rankScores(finishOrder) {
  const points = [0, 0, 0, 0];
  (finishOrder || []).forEach((seat, idx) => {
    if (seat != null && idx < RANK_SCORE.length) points[seat] = RANK_SCORE[idx];
  });
  return points;
}

function finishHand(s) {
  s.phase = PHASE.SETTLE;
  const settlement = settleHand(s.finishOrder, teamOf);
  // 牌局结束后把没出完的人剩的牌公开成「点数」快照：叠在一起只露点数，
  // 不公开花色/完整牌面。放在 settlement 里，publicState 的手牌遮罩不影响它。
  settlement.remaining = [0, 1, 2, 3]
    .filter((seat) => (s.hands[seat] || []).length > 0)
    .map((seat) => {
      // 用同一副真实牌、按 sortHand 牌力升序（小牌→大牌→级牌→王）从左到右叠放，
      // 后面的盖住前面的，与手牌「大牌在上、小牌在下」的口径一致。
      const cards = sortHand(s.hands[seat], s.bankLevel);
      return { seat, name: seatName(s, seat), cards, ranks: cards.map((c) => displayRank(c)) };
    });
  s.settlement = settlement;
  s.pendingScores = rankScores(settlement.finishOrder);

  const winTeam = settlement.winnerTeam;
  // 总结算统计：本局头游次数与胜局数，四家各自累计。
  s.headWins = s.headWins || [0, 0, 0, 0];
  s.handWins = s.handWins || [0, 0, 0, 0];
  const head = settlement.finishOrder?.[0];
  if (head != null) s.headWins[head] = (s.headWins[head] || 0) + 1;
  for (let seat = 0; seat < 4; seat++) {
    if (teamOf(seat) === winTeam) s.handWins[seat] = (s.handWins[seat] || 0) + 1;
  }
  // 升级前先记下赢队的级数：advanceLevel 会把 A 封顶，升级后再反推是错的。
  const levelBefore = winTeam === 0 ? s.level.us : s.level.them;
  if (winTeam === 0) {
    s.level.us = advanceLevel(s.level.us, settlement.levelUp);
    s.scores.us += 1;
  } else {
    s.level.them = advanceLevel(s.level.them, settlement.levelUp);
    s.scores.them += 1;
  }

  // Next bank level = winner's current level
  s.playingTeam = winTeam;
  s.bankLevel = winTeam === 0 ? s.level.us : s.level.them;

  // Prepare tribute for next hand
  s.tributeState = {
    pending: settlement.tributes,
    steps: settlement.tributes.map((t) => ({ ...t, card: null })),
    returned: [],
    firstLead: settlement.finishOrder[0],
  };

  const lv = winTeam === 0 ? s.level.us : s.level.them;
  const kind = settlement.doubleDown ? '双下' : settlement.singleDown ? '单下' : '过级';
  s.message = `结算：${kind} +${settlement.levelUp} → 打${lv}`;

  // 过A：赢之前就已经在打 A、本局又赢，才进过A总结算（大结算页）。
  // 刚从 K/Q 升到 A 只是「到 A」，还要继续打，不跳大结算。
  // 不能用升级后的 lv 反推：advanceLevel() 把 A 封顶，A 上再赢 lv 仍是 A。
  if (levelBefore === 'A') {
    s.settlement.matchOver = true;
    s.settlement.winnerLabel = winTeam === 0 ? '我方' : '对方';
  } else {
    s.settlement.matchOver = false;
  }

  return s;
}

/** 进贡/还贡每人 30 秒的权威计时；完成一步就给下一步重新起算。 */
const resetTributeClock = s => { s.tributeDeadline = Date.now() + TRIBUTE_SECONDS * 1000; return s; };
function maybeFinishTribute(s) {
  if (s.phase !== PHASE.TRIBUTE || !s.tributeState?.steps?.every((t) => t.card)) return s;
  s.phase = PHASE.RETURN_TRIBUTE;
  s.message = '还贡阶段';
  s.tributeState.returnSteps = s.tributeState.steps.map((t) => ({ from: t.to, to: t.from, card: null }));
  return resetTributeClock(s);
}
function maybeFinishReturn(s) {
  if (s.phase !== PHASE.RETURN_TRIBUTE || !s.tributeState?.returnSteps?.every((t) => t.card)) return s;
  s.phase = PHASE.PLAY;
  s.tributeDeadline = null;
  beginPlayTurn(s, s.tributeState.firstLead);
  s.leadSeat = s.currentSeat;
  s.lastCombo = null;
  s.message = `${seatName(s, s.currentSeat)} 出牌`;
  return s;
}

/** 进贡/还贡超时托管：权威状态替当前需要操作的人自动选合法牌提交。
 *  没有合法牌就把该步跳过，绝不会因为一个人卡住让整局停摆。 */
export function runHostedTribute(state) {
  let s = cloneState(state);
  if (s.phase === PHASE.TRIBUTE) {
    for (const step of s.tributeState.steps) {
      if (step.card) continue;
      const card = aiChooseTribute(s.hands[step.from], s.bankLevel);
      if (card) {
        const r = submitTribute(s, step.from, card.id);
        if (!r.error) { s = r.state; continue; }
      }
      step.card = { id: '__skipped__' };
      s.message = `${seatName(s, step.from)} 进贡超时，自动跳过`;
    }
    maybeFinishTribute(s);
  } else if (s.phase === PHASE.RETURN_TRIBUTE) {
    for (const step of s.tributeState.returnSteps) {
      if (step.card) continue;
      const card = aiChooseReturnTribute(s.hands[step.from], s.bankLevel);
      if (card) {
        const r = submitReturnTribute(s, step.from, card.id);
        if (!r.error) { s = r.state; continue; }
      }
      step.card = { id: '__skipped__' };
      s.message = `${seatName(s, step.from)} 还贡超时，自动跳过`;
    }
    s = maybeFinishReturn(s);
  }
  return s;
}

export function submitTribute(state, fromSeat, cardId) {
  let s = cloneState(state);
  if (s.phase !== PHASE.TRIBUTE) return { state: s, error: '非进贡阶段' };
  const step = s.tributeState.steps.find((t) => t.from === fromSeat && !t.card);
  if (!step) return { state: s, error: '无需进贡' };
  const card = s.hands[fromSeat].find((c) => c.id === cardId);
  if (!card) return { state: s, error: '无此牌' };
  if (!isLegalTributeCard(card, s.hands[fromSeat], s.bankLevel)) {
    return { state: s, error: '进贡须出最大的牌' };
  }

  s.hands[fromSeat] = s.hands[fromSeat].filter((c) => c.id !== cardId);
  s.hands[step.to] = sortHand([...s.hands[step.to], card], s.bankLevel);
  step.card = card;
  s.arranged[fromSeat] = defaultArrange(s.hands[fromSeat], s.bankLevel);
  s.arranged[step.to] = defaultArrange(s.hands[step.to], s.bankLevel);
  // 收牌方的新牌在动画放行前由 pendingGainIds 挡住。
  recordCardEffect(s, {kind: 'transfer', seat: fromSeat, targetSeat: step.to,
    cards: [card], label: '进贡 ' + cardLabel(card)});

  maybeFinishTribute(s);
  if (s.phase === PHASE.TRIBUTE) s.tributeDeadline = Date.now() + TRIBUTE_SECONDS * 1000;
  return { state: s, error: null };
}

export function submitReturnTribute(state, fromSeat, cardId) {
  let s = cloneState(state);
  if (s.phase !== PHASE.RETURN_TRIBUTE) return { state: s, error: '非还贡' };
  const step = s.tributeState.returnSteps.find((t) => t.from === fromSeat && !t.card);
  if (!step) return { state: s, error: '无需还贡' };
  const card = s.hands[fromSeat].find((c) => c.id === cardId);
  if (!card) return { state: s, error: '无此牌' };
  if (!isLegalReturnTributeCard(card, s.bankLevel)) {
    return { state: s, error: '还贡只能还2–10点的牌（级牌/逢人配除外）' };
  }

  s.hands[fromSeat] = s.hands[fromSeat].filter((c) => c.id !== cardId);
  s.hands[step.to] = sortHand([...s.hands[step.to], card], s.bankLevel);
  step.card = card;
  s.arranged[fromSeat] = defaultArrange(s.hands[fromSeat], s.bankLevel);
  s.arranged[step.to] = defaultArrange(s.hands[step.to], s.bankLevel);
  recordCardEffect(s, {kind: 'transfer', seat: fromSeat, targetSeat: step.to,
    cards: [card], label: '还贡 ' + cardLabel(card)});

  s = maybeFinishReturn(s);
  return { state: s, error: null };
}

export function runAITurn(state) {
  let s = cloneState(state);
  if (s.phase !== PHASE.PLAY) return s;
  const seat = s.currentSeat;
  if (!s.seats[seat]?.isAI) return s;
  const prev = s.lastCombo && s.lastComboSeat !== seat ? s.lastCombo : null;
  const choice = aiChoosePlay(s.hands[seat], prev, s.bankLevel, {seat, lastComboSeat: s.lastComboSeat});
  const result = choice.action === 'pass' ? pass(s, seat) : playCards(s, seat, choice.cards);
  // 任何规则扩展都不该让 AI 的非法动作打挂服务端/单机循环：退化成不出，实在不行原地返回。
  if (result.error) {
    const fallback = pass(s, seat);
    return fallback.error ? s : fallback.state;
  }
  return result.state;
}

export function runAITribute(state) {
  let s = cloneState(state);
  if (s.phase === PHASE.TRIBUTE) {
    for (const step of s.tributeState.steps) {
      if (step.card) continue;
      if (!s.seats[step.from]?.isAI) continue;
      const card = aiChooseTribute(s.hands[step.from], s.bankLevel);
      const r = submitTribute(s, step.from, card.id);
      s = r.state;
    }
  }
  if (s.phase === PHASE.RETURN_TRIBUTE) {
    for (const step of s.tributeState.returnSteps) {
      if (step.card) continue;
      if (!s.seats[step.from]?.isAI) continue;
      const card = aiChooseReturnTribute(s.hands[step.from], s.bankLevel);
      const r = submitReturnTribute(s, step.from, card.id);
      s = r.state;
    }
  }
  return s;
}

/** 总结算名次：按累计分数降序，平分时依次比胜局、头游次数，最后按座位稳定排序。 */
export function finalRanking(state) {
  // 最后一局的得分还在 pendingScores 里，下一把发牌时才累加，这里要一并算上。
  const score = i => (state.scoresBySeat?.[i] || 0) + (state.pendingScores?.[i] || 0);
  const wins = i => state.handWins?.[i] || 0;
  const heads = i => state.headWins?.[i] || 0;
  return [0, 1, 2, 3].sort((a, b) =>
    score(b) - score(a) || wins(b) - wins(a) || heads(b) - heads(a) || a - b);
}

/** 结算页某一家点了「继续」：只登记准备状态，不立刻开下一把。 */
export function markRematchReady(state, seat) {
  let s = cloneState(state);
  if (s.phase !== PHASE.SETTLE || seat == null || seat < 0 || seat > 3) return s;
  s.rematchReady = Array.isArray(s.rematchReady) ? s.rematchReady.slice() : [false, false, false, false];
  while (s.rematchReady.length < 4) s.rematchReady.push(false);
  s.rematchReady[seat] = true;
  return s;
}

/** 四家都准备好才允许开下一把；AI 座位可在调用方补齐。 */
export function allRematchReady(state) {
  return Array.isArray(state.rematchReady) && state.rematchReady.length === 4
    && state.rematchReady.every(Boolean);
}

export function rematchSameRoom(state) {
  let s = cloneState(state);
  if (s.settlement?.matchOver) {
    s.level = {us: '2', them: '2'}; s.bankLevel = '2'; s.playingTeam = 0;
    s.scores = {us: 0, them: 0}; s.scoresBySeat = [0, 0, 0, 0]; s.pendingScores = null; s.tributeState = null;
    s.headWins = [0, 0, 0, 0]; s.handWins = [0, 0, 0, 0];
    return startMatch(s);
  }
  return startMatch(s, {withTribute: !!s.tributeState?.pending?.length});
}




export function dissolveToLobby(state) {
  const s = createInitialState({ roomId: null });
  return s;
}

export function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export function publicState(state, viewerSeat) {
  // Hide other hands
  const s = cloneState(state);
  s.localSeat = viewerSeat;
  s.hands = s.hands.map((h, i) => (i === viewerSeat ? h : h.map(() => ({ id: 'hidden', hidden: true }))));
  s.arranged = s.arranged.map((g, i) => (i === viewerSeat ? g : null));
  // turnDeadline 必须广播给所有客户端：四家 HUD 要在当前回合玩家思考时实时显示倒计时。
  return s;
}

export {
  comboLabel, analyzeCombo, canBeat, defaultArrange, isWild, isLevelCard,
};
