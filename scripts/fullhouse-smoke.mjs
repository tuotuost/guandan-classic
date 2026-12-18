/**
 * Smoke tests for 三带二 with 逢人配 (wild) and full-house comparison.
 * Run: node scripts/fullhouse-smoke.mjs
 */

import { createCard } from '../js/cards.js';
import { analyzeCombo, canBeat, COMBO } from '../js/rules.js';

let failed = 0;
function assert(cond, msg) {
  if (!cond) { failed += 1; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const card = (rank, suit) => createCard(rank, suit);
const level = '2'; // 级牌 2，红桃 2 是逢人配
const kkk88 = ['8S', '8D', 'KS', 'KH', 'KC'].map(s => card(s.slice(0, -1), s.slice(-1)));
const prev = analyzeCombo(kkk88, level);

assert(prev?.type === COMBO.FULLHOUSE && prev.rank === 'K' && prev.meta.pair === '8',
  'KKK 带 88 识别为三带二 rank=K');

// 回归核心：JS 对象的整数型键 '10' 排在 'A' 前面，曾经让这手被判成 101010 带 AA。
const aaa1010 = ['2H', 'AD', 'AH', '10H', '10D'].map(s => card(s.slice(0, -1), s.slice(-1)));
const mine = analyzeCombo(aaa1010, level);
assert(mine?.type === COMBO.FULLHOUSE && mine.rank === 'A' && mine.meta.pair === '10',
  '逢人配+AA+1010 判为 AAA 带 1010（不是 101010 带 AA）');
assert(canBeat(prev, mine, level) === true, 'AAA1010 能压 KKK88');
assert(canBeat(mine, prev, level) === false, 'KKK88 不能反压 AAA1010');

// 无逢人配的普通三带二不变
const plain = ['AS', 'AH', 'AC', '10H', '10D'].map(s => card(s.slice(0, -1), s.slice(-1)));
const plainCombo = analyzeCombo(plain, level);
assert(plainCombo?.rank === 'A' && canBeat(prev, plainCombo, level), '普通 AAA1010 能压 KKK88');

// 逢人配补三条时应取牌力最大的解释，但不能凭空变大
const qq1010 = analyzeCombo(['2H', 'QD', 'QH', '10H', '10D'].map(s => card(s.slice(0, -1), s.slice(-1))), level);
assert(qq1010?.rank === 'Q' && !canBeat(prev, qq1010, level), 'QQQ1010 仍然压不住 KKK88');
const low = analyzeCombo(['2H', '8D', '8H', '4H', '4D'].map(s => card(s.slice(0, -1), s.slice(-1))), level);
assert(low?.rank === '8' && !canBeat(prev, low, level), '88844 仍然压不住 KKK88');

// 级牌三条最大（级牌 2 > A > K）
const lvl = analyzeCombo(['2D', '2C', '2H', '8H', '8D'].map(s => card(s.slice(0, -1), s.slice(-1))), level);
assert(lvl?.rank === '2' && canBeat(mine, lvl, level), '级牌三张带对子能压 AAA1010');

// 6 张不是三带二，避免误判
const six = analyzeCombo(['2H', '2D', 'AD', 'AH', '10H', '10D'].map(s => card(s.slice(0, -1), s.slice(-1))), level);
assert(six === null, '6 张（含两张 2）不是合法三带二');

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll fullhouse smoke tests passed');
