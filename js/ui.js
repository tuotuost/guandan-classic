/**
 * DOM rendering for lobby, room, table, settlement.
 */

import {
  SUIT_SYMBOL, SUIT_COLOR, displayRank, isWild, isLevelCard, sortHand,
  isLegalTributeCard, isLegalReturnTributeCard,
} from './cards.js';
import { levelView, seatName, teamOf, PHASE, finalRanking } from './game.js';
import { findStraightFlushGroups, SF_SUITS } from './sf-legend.js';
import {orderFullhouseCards} from './arrange.js';

export function $(sel, root = document) { return root.querySelector(sel); }
export function $all(sel, root = document) { return [...root.querySelectorAll(sel)]; }

export function showScreen(name) {
  $all('.screen').forEach((el) => el.classList.add('hidden'));
  const el = $(`#screen-${name}`);
  if (el) el.classList.remove('hidden');
}

export function toast(msg, ms = 2000) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/** Real card art from assets/cards (基础牌面): 13 ranks x 4 suits + 2 jokers. */
export function cardFaceUrl(card) {
  if (card.suit === 'BJ') return 'assets/cards/BJ.png';
  if (card.suit === 'SJ') return 'assets/cards/SJ.png';
  return `assets/cards/${card.rank}-${card.suit}.png`;
}

export function renderCard(card, {
  tiny = false, selectable = false, selected = false, disabled = false, levelRank = '2',
} = {}) {
  const el = document.createElement('div');
  el.className = 'card';
  if (tiny) el.classList.add('tiny');
  if (selected) el.classList.add('selected');
  if (disabled) el.classList.add('disabled');
  if (card.hidden) {
    el.classList.add('back');
    return el;
  }
  if (card.suit === 'BJ' || card.suit === 'SJ') {
    el.classList.add('joker', 'red');
    el.innerHTML = `<div class="rank">${card.suit === 'BJ' ? '大' : '小'}</div><div class="suit">王</div>`;
  } else {
    const color = SUIT_COLOR[card.suit];
    el.classList.add(color);
    if (isWild(card, levelRank)) el.classList.add('wild');
    el.innerHTML = `<div class="rank">${displayRank(card)}</div><div class="suit">${SUIT_SYMBOL[card.suit]}</div>`;
    if (isLevelCard(card, levelRank)) {
      // Figma 1008:41655「级牌角标」: clean green corner plate + live 级 text.
      // Wild level cards get the orange 逢人配 group badge instead of a 配 pill.
      el.innerHTML += `<span class="level-mark">级</span>`;
    }
  }
  el.dataset.id = card.id;
  if (selectable && !disabled) el.dataset.selectable = '1';
  if (disabled) el.dataset.disabled = '1';
  // The CSS-drawn face above stays in the DOM as a fallback: if the art is
  // missing, dropping `photo` brings the original rank/suit back instantly.
  el.classList.add('photo');
  const face = document.createElement('img');
  face.className = 'card-face';
  face.src = cardFaceUrl(card);
  face.alt = card.suit === 'BJ' ? '大王' : card.suit === 'SJ' ? '小王'
    : `${SUIT_SYMBOL[card.suit]}${displayRank(card)}`;
  face.draggable = false;
  face.onerror = () => el.classList.remove('photo');
  el.appendChild(face);
  return el;
}

export function renderLobby(rooms, { connected }) {
  const grid = $('#room-grid');
  grid.innerHTML = '';
  if (!rooms.length) {
    grid.innerHTML = `<div style="opacity:0.7;padding:24px">暂无房间，创建一个开始吧</div>`;
  }
  for (const r of rooms) {
    const card = document.createElement('div');
    card.className = 'room-card';
    card.innerHTML = `
      <div class="room-card-head">
        <span class="room-card-title">房间 技能 · 过${escapeHtml(r.goal || 'A')}</span>
        <button class="room-card-detail" type="button" title="详情">详情</button>
        <span class="room-card-count">${r.count}/4</span>
      </div>
      <div class="room-card-body">
        <div class="room-avatar"><img src="assets/components/avatar-common.png" alt="" /></div>
        <div class="room-card-info">
          <div class="host">${escapeHtml(r.hostName || '房主')}</div>
          <div class="rid">房间号: ${escapeHtml(r.id)}</div>
        </div>
        <button class="btn btn-primary room-join" data-join="${escapeHtml(r.id)}">加入</button>
      </div>`;
    grid.appendChild(card);
  }
  const dot = $('#net-status');
  if (dot) {
    dot.classList.toggle('off', !connected);
    dot.title = connected ? '已连接服务器' : '单机模式 / 未连接';
  }
}

export function renderRoomWait(state) {
  showScreen('room');
  $('#room-id-display').textContent = `房间号 ${state.roomId}`;
  const row = $('#seat-row');
  row.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const p = state.seats[i];
    const slot = document.createElement('div');
    slot.className = 'seat-slot' + (p ? ' filled' : '') + (p?.isAI ? ' ai' : '');
    slot.innerHTML = p
      ? `<div class="av">${p.isAI ? 'AI' : escapeHtml(p.name[0] || '?')}</div><div>${escapeHtml(p.name)}</div><div style="font-size:0.7rem;opacity:0.7">${i === 0 ? '房主位' : `座位${i + 1}`}</div>`
      : `<div class="av">+</div><div>空位</div>`;
    row.appendChild(slot);
  }
  const filled = state.seats.filter(Boolean).length;
  // 只有房主能开始对局：非房主的「开始对局」置灰，并给出原因提示。
  const iAmHost = !!state.seats[state.localSeat]?.isHost;
  const startBtn = $('#btn-start');
  startBtn.disabled = filled < 4 || !iAmHost;
  startBtn.title = iAmHost ? (filled < 4 ? '需补满四位玩家' : '开始对局') : '仅房主可开始对局';
  startBtn.classList.toggle('not-host', !iAmHost);
  $('#btn-add-ai').disabled = filled >= 4;
}


/** 底部「同花顺」花色标记：手牌能组成该花色的同花顺就亮起，否则置灰。
 *  候选组合存进 ui.sfGroups，点击由 main.js 按「提示」的方式循环切换。 */
export function renderSfLegend(state, ui) {
  const host = $('#sf-legend');
  if (!host) return;
  const hand = state.hands?.[state.localSeat] || [];
  const groups = findStraightFlushGroups(hand, state.bankLevel);
  ui.sfGroups = groups;
  // 同花顺被拆掉/打出后，循环游标失效，下次点亮的另一花色从第一组开始
  if (ui.sfCycle && !groups[ui.sfCycle.suit]?.length) ui.sfCycle = null;
  for (const btn of $all('.sf-suit', host)) {
    const suit = btn.dataset.suit;
    const count = groups[suit]?.length || 0;
    btn.classList.toggle('off', !count);
    btn.disabled = !count;
    btn.title = count
      ? `${SUIT_SYMBOL[suit]} 同花顺 ${count} 组 · 点击选中（再次点击切换下一组）`
      : `${SUIT_SYMBOL[suit]} 暂无同花顺`;
    btn.setAttribute('aria-label', btn.title);
  }
}

let centerPromptText = null;
let centerPromptTimer = null;
let centerPromptPinned = false;
function flashCenterPrompt(state) {
  const box = $('.center-prompt');
  const msg = $('#center-msg');
  if (!box || !msg) return;
  const text = state.message || '';
  msg.textContent = text;
  const tributePhase = state.phase === PHASE.TRIBUTE || state.phase === PHASE.RETURN_TRIBUTE;
  if (tributePhase) {
    // 进贡提示常驻，避免玩家看不到「只能选最大的牌」等规则。
    if (centerPromptTimer) { clearTimeout(centerPromptTimer); centerPromptTimer = null; }
    centerPromptText = text;
    centerPromptPinned = true;
    box.classList.add('show');
    return;
  }
  // 刚退出进贡阶段：强制让下一条消息重新走一遍淡入/淡出，别把常驻状态带出来。
  if (centerPromptPinned) { centerPromptPinned = false; centerPromptText = null; }
  if (text === centerPromptText) return; // 同一条消息不重复重启淡入
  centerPromptText = text;
  if (centerPromptTimer) { clearTimeout(centerPromptTimer); centerPromptTimer = null; }
  box.classList.remove('show');
  if (!text) return;
  void box.offsetWidth; // 强制重排，让淡入过渡能重新触发
  box.classList.add('show');
  centerPromptTimer = setTimeout(() => {
    box.classList.remove('show');
    centerPromptTimer = null;
  }, 2000);
}

export function renderTable(state, ui) {
  showScreen('table');
  const lv = levelView(state);
  $('#score-us').textContent = displayLevel(lv.us);
  $('#score-them').textContent = displayLevel(lv.them);
  // 顶栏「目标」是实时 DOM：过A（state.goal），不再读烘焙了「过6」的整图。
  const goalVal = $('#tb-goal-val');
  if (goalVal) goalVal.textContent = `过${state.goal || 'A'}`;

  const felt = $('#felt');
  $all('.seat', felt).forEach((el) => {
    const pos = el.dataset.pos;
    const absSeat = (state.localSeat + { bottom: 0, right: 1, top: 2, left: 3 }[pos]) % 4;
    renderSeat(el, state, absSeat, pos, ui);
  });


  // Only the online host can kick everyone out mid-game (bug recovery / restart).
  const dissolveRoomBtn = $('#btn-dissolve-room');
  if (dissolveRoomBtn) {
    dissolveRoomBtn.classList.toggle('hidden', !(ui.online && state.seats[state.localSeat]?.isHost));
  }

  flashCenterPrompt(state);
  // 「1011:13941」 room info is live DOM text, not baked into the background art.
  const roomNum = $('#room-info-num');
  if (roomNum) roomNum.textContent = state.roomId || '------';

  const isMine = state.phase === PHASE.PLAY && state.currentSeat === state.localSeat;
  const blocked = false;
  const canPass = isMine && !!state.lastCombo && state.lastComboSeat !== state.localSeat && !blocked;
  $('#btn-play').disabled = !isMine || blocked;
  $('#btn-pass').disabled = !canPass;
  $('#btn-hint').disabled = !isMine || blocked;
  $('#btn-play').classList.toggle('hidden', state.phase !== PHASE.PLAY || !isMine);
  $('#btn-pass').classList.toggle('hidden', !isMine);
  $('#btn-hint').classList.toggle('hidden', !isMine);

  const timer = $('#turn-timer');
  if (timer) {
    // 只有自己的回合才显示倒计时；别人回合连数字都清空，避免残留他人的倒计时。
    const showTimer = isMine && ui.turnSecondsLeft != null && !blocked;
    timer.classList.toggle('hidden', !showTimer);
    const num = $('#turn-timer-num');
    if (num) num.textContent = showTimer ? String(ui.turnSecondsLeft) : '';
    timer.classList.toggle('urgent', showTimer && ui.turnSecondsLeft <= 5);
  }
  renderTurnTimers(state, ui.turnSecondsLeft);
  renderTributeBadges(state);
  renderSfLegend(state, ui);
  // 结算时淡化牌墙/工具栏/提示层，让中央胜负图与文案不被手牌压住
  $('#screen-table')?.classList.toggle('settling', state.phase === PHASE.SETTLE);
  // 进贡/还贡阶段中央提示下移，给贴「剩X张」位置的队友进贡中提示让位。
  $('#screen-table')?.classList.toggle('tribute-phase',
    state.phase === PHASE.TRIBUTE || state.phase === PHASE.RETURN_TRIBUTE);

  const tributeHint = $('#tribute-hint');
  if (state.phase === PHASE.TRIBUTE || state.phase === PHASE.RETURN_TRIBUTE) {
    // 只有「需要进贡 / 需要还贡」的玩家才显示进贡按钮与选牌提示；
    // 其他人只看到等待文案，不会误以为自己也在进还贡。
    const mine = isMyTributeStep(state);
    tributeHint.classList.remove('hidden');
    tributeHint.textContent = !mine
      ? (state.phase === PHASE.TRIBUTE ? '等待其他玩家进贡…' : '等待其他玩家还贡…')
      : (state.phase === PHASE.TRIBUTE ? '进贡：只能选最大的牌' : '还贡：只能还2–10的牌（级牌/逢人配除外）');
    $('#btn-play').textContent = state.phase === PHASE.TRIBUTE ? '进贡' : '还贡';
    $('#btn-play').disabled = !mine;
    $('#btn-play').classList.toggle('hidden', !mine);
    $('#btn-pass').classList.add('hidden');
    $('#btn-hint').classList.add('hidden');
    timer?.classList.add('hidden');
  } else {
    tributeHint.classList.add('hidden');
    $('#btn-play').textContent = '出牌';
  }

  // 过A后走总结算页（Figma 2011:18300），普通结算走小结算胜负页。
  const isFinal = state.phase === PHASE.SETTLE && !!state.settlement?.matchOver;
  $('#final-overlay')?.classList.toggle('hidden', !isFinal);
  if (isFinal) renderFinalSettlement(state);
  const settle = $('#settle-overlay');
  if (state.phase === PHASE.SETTLE && state.settlement && !isFinal) {
    settle.classList.remove('hidden');
    renderSettlement(state);
  } else {
    settle.classList.add('hidden');
  }
}

function displayLevel(r) {
  return r === '10' ? '10' : r;
}

/** 进贡中/还贡中提示：只给当前需要进贡或还贡的玩家显示，
 *  放在四家计时器 UI 的位置（该阶段计时器不显示，所以不会互相遮挡）。 */
export function renderTributeBadges(state) {
  const OFFSET = { bottom: 0, right: 1, top: 2, left: 3 };
  const isTribute = state.phase === PHASE.TRIBUTE;
  const isReturn = state.phase === PHASE.RETURN_TRIBUTE;
  const steps = isTribute ? state.tributeState?.steps
    : isReturn ? state.tributeState?.returnSteps : null;
  const needed = new Set((steps || []).filter((t) => !t.card).map((t) => t.from));
  const asset = isTribute ? 'tribute-jingong.png' : isReturn ? 'tribute-huangong.png' : '';
  for (const el of $all('.tribute-badge')) {
    const seat = (state.localSeat + OFFSET[el.dataset.tributePos]) % 4;
    const show = !!asset && needed.has(seat);
    el.classList.toggle('hidden', !show);
    if (show) {
      el.src = `assets/components/tribute/${asset}`;
      el.alt = isTribute ? '进贡中' : '还贡中';
    } else {
      el.removeAttribute('src');
      el.alt = '';
    }
  }
}

/** Everything put on the felt is public and visible at once; no animation holds it back. */
export function visiblePlayedCards(state, seat) {
  return state.played[seat] || [];
}

/** 四家回合倒计时：轮到谁就在参考稿标注的区域显示同款小鸡计时器。
 *  自己的回合用操作条里的中央计时器，三家 HUD 计时器全部隐藏。 */
export function renderTurnTimers(state, seconds) {
  // 进贡/还贡也要有倒计时：当前需要进贡/还贡的那一家 HUD 小鸡计时器亮起。
  const tribute = state.phase === PHASE.TRIBUTE || state.phase === PHASE.RETURN_TRIBUTE;
  const steps = state.phase === PHASE.TRIBUTE ? state.tributeState?.steps
    : state.phase === PHASE.RETURN_TRIBUTE ? state.tributeState?.returnSteps : null;
  const active = tribute
    ? ((steps || []).find((t) => !t.card)?.from ?? -1)
    : state.phase === PHASE.PLAY && seconds != null
      ? state.currentSeat : -1;
  const OFFSET = { bottom: 0, right: 1, top: 2, left: 3 };
  for (const el of $all('.hud-timer')) {
    const seat = (state.localSeat + OFFSET[el.dataset.timerPos]) % 4;
    const show = seat === active && seat !== state.localSeat;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('urgent', show && seconds <= 5);
    const num = el.querySelector('.hud-timer-num');
    if (num) num.textContent = show ? String(seconds) : '';
  }
}

function renderSeat(el, state, seat, pos, ui) {
  const p = state.seats[seat];
  const myTeam = teamOf(state.localSeat);
  const isOpp = teamOf(seat) !== myTeam;
  const badge = el.querySelector('.player-badge');
  badge.className = 'player-badge' + (isOpp ? ' opponent' : '') + (p?.disconnected ? ' offline' : '');
  badge.dataset.seat = String(seat); // 回合倒计时按绝对座位号定位
  // All HUD text is live DOM: no baked-in name / score / 剩7张 / 房 / 首 in the art.
  const name = seatName(state, seat);
  badge.querySelector('.hud-name').textContent = name;
  badge.querySelector('.hud-name').title = name;
  badge.querySelector('.hud-tag').textContent = seat === state.localSeat ? '自己' : isOpp ? '对手' : '队友';
  badge.querySelector('.hud-points').textContent = String(state.scoresBySeat?.[seat] ?? 0);
  // 房 only for the host, 首 only for the player who leads this hand.
  badge.querySelector('.hud-host').classList.toggle('hidden', !p?.isHost);
  badge.querySelector('.hud-first').classList.toggle('hidden', seat !== (state.firstLead ?? 0));
  // 剩X张 only when this player holds <= 10 cards; X is the live hand count.
  const count = state.hands[seat]?.length ?? 0;
  const remain = badge.querySelector('.hud-remain');
  const rankIdx = (state.finishOrder || []).indexOf(seat);
  const rankIcon = badge.querySelector('.hud-rank');
  // 出完手牌获得游次后，用 Figma 游次 icon 顶替「剩X张」的位置。
  remain.classList.toggle('hidden', rankIdx >= 0 || count > 10 || count === 0);
  badge.querySelector('.hud-remain-num').textContent = String(count);
  if (rankIcon) {
    rankIcon.classList.toggle('hidden', rankIdx < 0);
    if (rankIdx >= 0) {
      const file = ['rank-head.png', 'rank-second.png', 'rank-third.png', 'rank-last.png'][rankIdx];
      rankIcon.src = `assets/components/rank/${file}`;
      rankIcon.alt = ['头游', '二游', '三游', '末游'][rankIdx];
    } else rankIcon.removeAttribute('src');
  }

  const played = el.querySelector('.played-area');
  played.innerHTML = '';
  // 结算时没出完的人，剩下的牌叠在「自己这一家的出牌区」，只露点数。
  const remaining = state.phase === PHASE.SETTLE
    ? (state.settlement?.remaining || []).find((r) => r.seat === seat) : null;
  played.classList.toggle('has-remain', !!remaining);
  if (remaining) {
    // 用项目自己的牌面素材（renderCard → cardFaceUrl），只是缩小并叠放露出点数。
    for (const c of remaining.cards || []) {
      played.appendChild(renderCard(c, { tiny: true, levelRank: state.bankLevel }));
    }
  } else {
    const cards = visiblePlayedCards(state, seat);
    if (state.phase === PHASE.PLAY && state.currentSeat !== seat && cards.length === 0) {
      const last = [...state.history].reverse().find((h) => h.seat === seat);
      if (last?.action === 'pass' && state.lastCombo) {
        const flag = document.createElement('div');
        flag.className = 'pass-flag';
        flag.textContent = '不出';
        played.appendChild(flag);
      }
    }
    for (const c of cards) {
      played.appendChild(renderCard(c, { tiny: true, levelRank: state.bankLevel }));
    }
  }


  if (pos === 'bottom') {
    renderHand(el.querySelector('.hand-groups'), state, ui);
  }
}







const CN_NUM = {一:1, 两:2, 二:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 十:10};
// 长词优先，避免「三带二」被拆成「三张」之类；「」/【】内的原文片段不参与规范化。
const COMBO_WORDS = ['同花顺','三带二','三连对','钢板','顺子','连对','炸弹','三张','对子','单牌','王炸'];
const USES_RE = /[，,。\s]*(?:限\d+次|不限次数|无限次数(?:（[^）]*）)?)\s*$/u;
/** 次数/不限次数由下方蓝色元信息行统一展示，描述正文只保留效果本身。
 *  目录里的 sk.text 仍是导图原文（逐字沿用），这里只处理展示层。 */
/** 展示层规范化：数量统一阿拉伯数字、牌型套「」、手牌点数套【】。 */
/** 把描述切成带样式类的片段，供描述面板与选组卡片共用。 */
/** 选组卡片走 innerHTML 拼接，用转义后的片段 HTML。 */
/** 描述面板走 DOM 节点，textContent 仍是完整纯文本，便于回归断言。 */



/** Always-visible entry also works on small screens where left/right seats are hidden. */



/** 当前玩家是否是本阶段仍需进贡/还贡的人；其他人一律不可选牌。 */
export function isMyTributeStep(state) {
  const steps = state.phase === PHASE.TRIBUTE ? state.tributeState?.steps
    : state.phase === PHASE.RETURN_TRIBUTE ? state.tributeState?.returnSteps : null;
  return !!steps?.some((t) => t.from === state.localSeat && !t.card);
}

function cardSelectable(card, state) {
  const hand = state.hands[state.localSeat] || [];
  if (state.phase === PHASE.TRIBUTE || state.phase === PHASE.RETURN_TRIBUTE) {
    if (!isMyTributeStep(state)) return false;
  }
  if (state.phase === PHASE.TRIBUTE) {
    return isLegalTributeCard(card, hand, state.bankLevel);
  }
  if (state.phase === PHASE.RETURN_TRIBUTE) {
    return isLegalReturnTributeCard(card, state.bankLevel);
  }
  return true;
}

export function renderHand(container, state, ui) {
  container.innerHTML = '';
  const groups = ui.groups || state.arranged[state.localSeat] || [];
  const selected = ui.selected || new Set();
  const levelRank = state.bankLevel;
  const mode = ui.arrangeMode || 'none';

  container.classList.toggle('mode-smart', mode === 'smart' || mode === 'manual');
  container.classList.toggle('mode-auto', mode === 'auto');
  container.classList.toggle('mode-manual', mode === 'manual');
  container.classList.toggle('mode-none', mode === 'none');

  // Drop illegal selections during tribute phases
  if (state.phase === PHASE.TRIBUTE || state.phase === PHASE.RETURN_TRIBUTE) {
    for (const id of [...selected]) {
      const card = (state.hands[state.localSeat] || []).find((c) => c.id === id);
      if (!card || !cardSelectable(card, state)) selected.delete(id);
    }
  }

  // Leftmost group is at the bottom of the stack, every group to its right one
  // layer higher: the overlapping right card must cover the left card's edge.
  let layer = 0;
  for (const group of groups) {
    const g = {...group, cards: group.cards.filter(c => !ui.pendingGainIds?.has(c.id) || ui.selected?.has(c.id))};
    if (!g.cards.length) continue;
    const wrap = document.createElement('div');
    wrap.style.zIndex = String(++layer);
    // Only the unlabeled singles stream is horizontal; pairs/combos stack vertically
    // 只有单张流横排；顺子/同花顺/三带二等组合同样纵向堆叠（stack-col），
    // 只是组内牌按牌型顺序排列，不再摊平成一长条。
    const isComboStack = ['sf', 'straight', 'consec', 'plate', 'fullhouse'].includes(g.kind);
    const isStream = g.kind === 'singles' || (g.kind === 'single' && !g.label) ||
      (g.cards.length === 1 && !g.label);
    wrap.className = 'hand-group' + (isStream ? ' row' : ' stack-col');
    if (g.kind === 'bomb') wrap.classList.add('kind-bomb');
    if (g.kind === 'consec' || g.kind === 'plate' || g.kind === 'straight' || g.kind === 'sf' || g.kind === 'fullhouse') {
      wrap.classList.add('kind-combo');
    }
    const stack = document.createElement('div');
    stack.className = 'stack';
    let cardLayer = 0;
    // 纵向堆叠统一层叠口径：小牌或张数多的在下面（后渲染、z 更高、盖住上面的牌）。
    // 组合组保留牌型顺序只反转显示方向（同花顺 23456 → 从上到下 65432），
    // 三带二 [三条,对子] 反转后三张在下；其它组按牌力高→低。
    const ordered = isStream ? g.cards
      // 三带二无论来自一键理还是自主理，都统一为「对子在上、三张在下」。
      : g.kind === 'fullhouse' ? orderFullhouseCards(g.cards).reverse()
        : isComboStack ? g.cards.slice().reverse()
          : sortHand(g.cards, levelRank).reverse();
    for (const c of ordered) {
      const ok = cardSelectable(c, state);
      const element = renderCard(c, {
        selectable: ok,
        selected: selected.has(c.id),
        disabled: !ok,
        levelRank,
      });
      if ((ui.recentGainIds?.get(c.id) || 0) > Date.now()) element.classList.add('just-gained');
      // Same left-low / right-high (and top-low / bottom-high) layering inside a group.
      element.style.zIndex = String(++cardLayer);
      stack.appendChild(element);
    }
    wrap.appendChild(stack);
    if (g.label && !['王', '级牌'].includes(g.label)) {
      // 「牌型标识」(315:3360) / 「逢人配」(315:3359) is a vertical badge
      // overlaid on the group's LAST card, not a label below the stack. No
      // extra row under the cards, so the wall no longer has to be raised.
      // 单独的「王」组、以及级牌组按设计稿不需要任何牌型标识
      //（含逢人配的级牌组仍显示橙色「逢人配」标识）。
      const last = stack.lastElementChild;
      const mark = document.createElement('div');
      // 级牌组里含逢人配时（arrange.js 会给出「逢人配」或「级/配」标签），
      // 用 315:3359 的橙色竖牌 + 实时文字「逢人配」。
      const wild = g.label === '逢人配' || g.label === '级/配';
      mark.className = 'combo-mark' + (wild ? ' wild' : '');
      mark.textContent = wild ? '逢人配' : g.label;
      last.appendChild(mark);
    }
    container.appendChild(wrap);
  }
}

/** 过A总结算：按累计分数（含最后一局 pendingScores）→ 胜局 → 头游次数排序，
 *  四张卡依次显示第1~4名、名字、+分数、头游数、胜局数，文字全实时 DOM。 */
function renderFinalSettlement(state) {
  const host = $('#final-cards');
  if (!host) return;
  host.innerHTML = '';
  finalRanking(state).forEach((seat, idx) => {
    const score = (state.scoresBySeat?.[seat] || 0) + (state.pendingScores?.[seat] || 0);
    const card = document.createElement('div');
    card.className = 'final-card';
    card.innerHTML = `
      <img class="card-plate" src="assets/components/final/rank-card.png" alt="" />
      <img class="rank-art" src="assets/components/final/rank-${idx + 1}.png" alt="" />
      <div class="final-avatar"></div>
      <div class="final-name">${escapeHtml(seatName(state, seat))}</div>
      <div class="final-score"><img src="assets/components/final/icon-fen.png" alt="" /><span>+${score}</span></div>
      <div class="final-stat stat-head">头游:${state.headWins?.[seat] || 0}</div>
      <div class="final-stat stat-wins">胜局:${state.handWins?.[seat] || 0}</div>`;
    host.appendChild(card);
  });
}

function renderSettlement(state) {
  const s = state.settlement;
  // Figma「好友房小结算-胜利/失败」(2011:18625 / 2011:19104) 的分层合成板：
  // 金/蓝菱形、小鸡、绸缎艺术字、四星、橙光晕与干净六边形条都是拆出的 Figma 图层；
  // 示例得分已用 Figma 干净条盖掉，只有「我方/对方得X分」是实时 DOM 文字。
  const won = s.winnerTeam === teamOf(state.localSeat);
  const hero = $('#settle-hero');
  if (hero) {
    hero.classList.toggle('win', won);
    hero.classList.toggle('lose', !won);
  }
  const plate = $('#settle-plate');
  if (plate) plate.src = `assets/components/settle/settle-plate-${won ? 'win' : 'lose'}.png`;
  const who = won ? '我方' : '对方';
  const score = $('#settle-hero-score');
  if (score) score.textContent = `${who}得${s.levelUp || 0}分`;

  // 四家「继续」准备：自己点过就藏掉按钮，显示已准备人数；
  // 只有服务端确认四家全 ready 才会离开 SETTLE，按钮不会提前重开。
  const ready = Array.isArray(state.rematchReady) ? state.rematchReady : [];
  const mine = !!ready[state.localSeat];
  const count = ready.filter(Boolean).length;
  $('#btn-rematch')?.classList.toggle('hidden', mine);
  const wait = $('#settle-wait');
  if (wait) {
    wait.textContent = mine
      ? `已准备，等待其他玩家继续…（${count}/4）`
      : `等待玩家继续…（${count}/4）`;
  }
}

/**
 * Selection gestures.
 *
 * Mouse/pen: press-and-drag multi-select (unchanged desktop behaviour).
 * Touch (phones): a tap toggles one card; a horizontal swipe scrolls the hand
 * natively (touch-action: pan-x); a mostly-vertical drag multi-selects cards.
 * This split keeps both "scroll a 27-card hand" and "select several cards"
 * usable on a narrow screen.
 */
export function bindHandSelection(ui, onChange) {
  const area = $('#hand-groups');
  let dragging = false;
  let dragMode = null; // 'add' | 'remove'
  let suppressClick = false;
  let pendingTouch = false;
  let startCard = null;
  let startX = 0;
  let startY = 0;
  let startPointerId = null;
  const touched = new Set();

  const cardFromPoint = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest?.('.card[data-selectable]') || null;
  };

  const applyCard = (card) => {
    if (!card || card.dataset.disabled === '1') return;
    const id = card.dataset.id;
    if (!id || touched.has(id)) return;
    touched.add(id);
    if (dragMode === 'add') {
      ui.selected.add(id);
      card.classList.add('selected');
    } else if (dragMode === 'remove') {
      ui.selected.delete(id);
      card.classList.remove('selected');
    }
    onChange?.();
  };

  const beginDrag = (card, pointerId) => {
    dragging = true;
    suppressClick = true;
    touched.clear();
    dragMode = ui.selected.has(card.dataset.id) ? 'remove' : 'add';
    area.setPointerCapture?.(pointerId);
    applyCard(card);
  };

  const endDrag = () => {
    dragging = false;
    pendingTouch = false;
    startCard = null;
    startPointerId = null;
    dragMode = null;
    touched.clear();
  };

  area.onpointerdown = (e) => {
    const card = e.target.closest('.card[data-selectable]');
    if (!card) return;
    if (e.pointerType === 'touch') {
      // Do not preventDefault: the browser must keep pan-x scrolling available.
      pendingTouch = true;
      startCard = card;
      startX = e.clientX;
      startY = e.clientY;
      startPointerId = e.pointerId;
      return;
    }
    e.preventDefault();
    beginDrag(card, e.pointerId);
  };

  area.onpointermove = (e) => {
    if (pendingTouch) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      // Horizontal intent belongs to the native scroll; leave the cards alone.
      if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy)) {
        pendingTouch = false;
        suppressClick = true;
        return;
      }
      // Vertical intent becomes drag multi-select (pan-x does not consume it).
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) && startCard) {
        const card = startCard;
        const pointerId = startPointerId;
        pendingTouch = false;
        beginDrag(card, pointerId);
      }
    }
    if (!dragging) return;
    applyCard(cardFromPoint(e.clientX, e.clientY));
  };

  area.onpointerup = endDrag;
  area.onpointercancel = endDrag;
  area.onpointerleave = (e) => {
    if (dragging && e.buttons === 0) endDrag();
  };
  area.oncontextmenu = (e) => e.preventDefault();

  // Suppress the click that follows a drag or a swipe (avoids a double toggle).
  area.onclick = (e) => {
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const card = e.target.closest('.card[data-selectable]');
    if (!card) return;
    const id = card.dataset.id;
    if (ui.selected.has(id)) ui.selected.delete(id);
    else ui.selected.add(id);
    card.classList.toggle('selected');
    onChange?.();
  };

  // 点桌面空白处取消全部已选的牌（不干扰按钮、弹窗、头像、手牌等交互区域）。
  const clearAll = () => {
    if (!ui.selected?.size) return;
    ui.selected.clear();
    for (const el of area.querySelectorAll('.card.selected')) el.classList.remove('selected');
    onChange?.();
  };
  $('#screen-table')?.addEventListener('click', (e) => {
    if (e.target.closest('.card, button, input, select, label, .settle-overlay, .tool-bar, .action-bar, .table-topbar, .player-badge, .prompt-stack, .center-prompt')) return;
    clearAll();
  });
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function getSelectedCards(state, ui) {
  const hand = state.hands[state.localSeat] || [];
  return hand.filter((c) => ui.selected.has(c.id));
}
