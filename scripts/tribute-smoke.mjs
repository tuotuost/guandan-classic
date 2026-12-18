/**
 * Smoke tests for 进贡/还贡 state machine (regression: stripped skill hooks).
 * Run: node scripts/tribute-smoke.mjs
 */

import * as G from '../js/game.js';
import { aiChooseTribute, aiChooseReturnTribute } from '../js/ai.js';

let failed = 0;
function assert(cond, msg) {
  if (!cond) { failed += 1; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

let s = G.createInitialState({ roomId: 'SIM' });
G.fillAI(s);
s = G.startMatch(s);
s.phase = G.PHASE.TRIBUTE;
s.tributeState = {
  pending: [{ from: 1, to: 0 }, { from: 3, to: 2 }],
  steps: [{ from: 1, to: 0 }, { from: 3, to: 2 }],
  returnSteps: [],
  firstLead: 0,
};

const before = [s.hands[0].length, s.hands[1].length];
let r = null;
let threw = false;
try { r = G.submitTribute(s, 1, aiChooseTribute(s.hands[1], s.bankLevel).id); }
catch (e) { threw = true; console.error('  threw:', e.message); }
assert(!threw, 'submitTribute 不抛异常（技能动画钩子已清干净）');
assert(r?.error === null && r.state.hands[1].length === before[1] - 1 &&
  r.state.hands[0].length === before[0] + 1, '进贡牌从进贡方转到收贡方');

s = r.state;
s.phase = G.PHASE.RETURN_TRIBUTE;
s.tributeState.returnSteps = [{ from: 0, to: 1 }, { from: 2, to: 3 }];
const beforeReturn = [s.hands[0].length, s.hands[1].length];
let r2 = null;
let threw2 = false;
try { r2 = G.submitReturnTribute(s, 0, aiChooseReturnTribute(s.hands[0], s.bankLevel).id); }
catch (e) { threw2 = true; console.error('  threw:', e.message); }
assert(!threw2, 'submitReturnTribute 不抛异常（技能动画钩子已清干净）');
assert(r2?.error === null && r2.state.hands[0].length === beforeReturn[0] - 1 &&
  r2.state.hands[1].length === beforeReturn[1] + 1, '还贡牌从收贡方回到进贡方');

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll tribute smoke tests passed');
