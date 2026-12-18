/** 底部「同花顺 ♠♥♣♦」花色标记的候选检测。
 *  按花色找出手牌里所有「5 张连续点数、同一花色」的组合；
 *  逢人配（红桃级牌 wild）是万能牌，可以补进任意花色的缺失点数 —— 与
 *  rules.js 的 tryAssignStraight 一致（组内 wild 数必须正好等于缺失点数），
 *  所以夹了一张逢人配组成的同花顺，对应花色标记也要亮起。
 *  与 rules.js 的顺子窗口一致：A2345 也算同花顺。 */
import {RANKS, SUITS, isWild} from './cards.js';

export const SF_SUITS = SUITS.filter(s => ['S', 'H', 'C', 'D'].includes(s));

function straightFlushWindows() {
  const windows = [['A', '2', '3', '4', '5']]; // A 作最小
  for (let start = 0; start <= RANKS.length - 5; start++) windows.push(RANKS.slice(start, start + 5));
  return windows;
}

/** @returns {{S: Array<Array>, H: Array<Array>, C: Array<Array>, D: Array<Array>}} 每个花色下的候选五张牌 */
export function findStraightFlushGroups(hand, levelRank) {
  const out = Object.fromEntries(SF_SUITS.map(s => [s, []]));
  const windows = straightFlushWindows();
  const wilds = (hand || []).filter(c => !c.isJoker && isWild(c, levelRank));
  for (const suit of SF_SUITS) {
    const byRank = new Map();
    for (const c of hand || []) {
      if (c.suit !== suit || c.isJoker || isWild(c, levelRank)) continue;
      if (!byRank.has(c.rank)) byRank.set(c.rank, []);
      byRank.get(c.rank).push(c);
    }
    for (const w of windows) {
      const choices = w.map(r => byRank.get(r) || []);
      const missing = [];
      for (let i = 0; i < choices.length; i++) if (!choices[i].length) missing.push(i);
      // 缺几个点数就用几张逢人配，多出来的 wild 不放进组，
      // 保证选中的 5 张牌能通过 analyzeCombo 的同花顺校验。
      if (missing.length > wilds.length) continue;
      const fill = new Map(missing.map((idx, k) => [idx, wilds[k]]));
      const build = (i, acc) => {
        if (i === choices.length) { out[suit].push(acc.slice()); return; }
        if (choices[i].length) {
          for (const c of choices[i]) build(i + 1, [...acc, c]);
        } else if (fill.has(i)) {
          build(i + 1, [...acc, fill.get(i)]);
        }
      };
      build(0, []);
    }
  }
  return out;
}
