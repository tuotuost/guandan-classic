/**
 * Card model & deck for Guandan (2 decks, 108 cards).
 * Rank order for sequential plays: 2..A (natural).
 * Level cards & jokers have special comparison rules elsewhere.
 */

export const SUITS = ['S', 'H', 'C', 'D']; // spade heart club diamond
export const SUIT_SYMBOL = { S: '♠', H: '♥', C: '♣', D: '♦' };
export const SUIT_COLOR = { S: 'black', H: 'red', C: 'black', D: 'red' };
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const RANK_VALUE = Object.fromEntries(RANKS.map((r, i) => [r, i]));

let _uid = 0;

export function createCard(rank, suit, deck = 0) {
  return {
    id: `${rank}${suit}${deck}-${++_uid}`,
    rank,
    suit, // 'S'|'H'|'C'|'D'|'BJ'|'SJ'
    deck,
    isJoker: suit === 'BJ' || suit === 'SJ',
  };
}

export function createDeck() {
  _uid = 0;
  const cards = [];
  for (let d = 0; d < 2; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        cards.push(createCard(rank, suit, d));
      }
    }
    cards.push(createCard('BJ', 'BJ', d)); // big joker
    cards.push(createCard('SJ', 'SJ', d)); // small joker
  }
  return cards;
}

export function shuffle(cards) {
  const a = cards.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function deal(cards) {
  const hands = [[], [], [], []];
  cards.forEach((c, i) => hands[i % 4].push(c));
  return hands;
}

/** Is this card a 逢人配 (hearts of current level)? */
export function isWild(card, levelRank) {
  return !card.isJoker && card.suit === 'H' && card.rank === levelRank;
}

/** Is this a level card (any suit of current level, including wild)? */
export function isLevelCard(card, levelRank) {
  return !card.isJoker && card.rank === levelRank;
}

export function cardLabel(card) {
  if (card.suit === 'BJ') return '大王';
  if (card.suit === 'SJ') return '小王';
  return `${SUIT_SYMBOL[card.suit]}${card.rank}`;
}

export function displayRank(card) {
  if (card.suit === 'BJ') return '王';
  if (card.suit === 'SJ') return '王';
  return card.rank;
}

/** Sort key for hand display (natural, jokers last). */
export function sortKey(card, levelRank) {
  if (card.suit === 'BJ') return 1000;
  if (card.suit === 'SJ') return 900;
  if (isLevelCard(card, levelRank)) return 800 + (card.suit === 'H' ? 1 : 0) + RANK_VALUE[card.rank] * 0.01;
  return RANK_VALUE[card.rank] * 10 + SUITS.indexOf(card.suit);
}

export function sortHand(cards, levelRank) {
  return cards.slice().sort((a, b) => sortKey(a, levelRank) - sortKey(b, levelRank));
}

/** 牌库自带的牌力口径：一手牌的 sortKey 总和，用来比较四家谁发到的牌最差。 */
export function handStrength(cards, levelRank) {
  return (cards || []).reduce((sum, c) => sum + sortKey(c, levelRank), 0);
}

/** 本局首出 = 发到的牌最差的一家（总牌力最低）；平手时取座位号小的。 */
export function weakestHandSeat(hands, levelRank) {
  let seat = 0, weakest = Infinity;
  for (let i = 0; i < 4; i++) {
    const score = handStrength(hands?.[i], levelRank);
    if (score < weakest) { weakest = score; seat = i; }
  }
  return seat;
}

export function cloneCard(c) {
  return { ...c };
}

export function cloneCards(cards) {
  return cards.map(cloneCard);
}

/**
 * Tribute rank band (suit-agnostic). Higher = must 进贡 first.
 * Big joker > small joker > level/wild > A > K > … > 2
 * Same band ⇒ different suits of that top rank are all legal.
 */
export function tributeRankBand(card, levelRank) {
  if (card.suit === 'BJ' || (card.isJoker && card.rank === 'BJ')) return 10000;
  if (card.suit === 'SJ' || (card.isJoker && card.rank === 'SJ')) return 9000;
  if (isWild(card, levelRank)) return 8000;
  if (isLevelCard(card, levelRank)) return 7000;
  return RANK_VALUE[card.rank] ?? 0;
}

/** Tie-break within a band (for AI preference only). */
export function tributeStrength(card, levelRank) {
  return tributeRankBand(card, levelRank) * 100 + (SUITS.indexOf(card.suit) + 1);
}

export function maxTributeRankBand(hand, levelRank) {
  let m = -Infinity;
  for (const c of hand) m = Math.max(m, tributeRankBand(c, levelRank));
  return m;
}

/**
 * 进贡: only the highest-rank card(s) in hand.
 * Same top rank, different suits all OK.
 */
export function isLegalTributeCard(card, hand, levelRank) {
  if (!card || !hand?.length) return false;
  const max = maxTributeRankBand(hand, levelRank);
  return tributeRankBand(card, levelRank) === max;
}

export function legalTributeCards(hand, levelRank) {
  return hand.filter((c) => isLegalTributeCard(c, hand, levelRank));
}

/**
 * 还贡：只能还 2–10 的牌（2 也可以，不是 3–10），且不能还级牌 / 逢人配
 * （即当前级牌点数的任意花色，含红桃级牌 wild）与大小王。
 */
const RETURN_TRIBUTE_RANKS = new Set(['2', '3', '4', '5', '6', '7', '8', '9', '10']);

export function isLegalReturnTributeCard(card, levelRank) {
  if (!card || card.isJoker || card.suit === 'BJ' || card.suit === 'SJ') return false;
  if (!RETURN_TRIBUTE_RANKS.has(card.rank)) return false;
  // 级牌（含逢人配）不能还，否则等于把主牌送回去。
  if (levelRank && isLevelCard(card, levelRank)) return false;
  return true;
}

export function legalReturnTributeCards(hand, levelRank) {
  return hand.filter((c) => isLegalReturnTributeCard(c, levelRank));
}

/** 双大王抗贡：进贡方任意一家抓到两张大王，本局就不用进贡还贡。 */
export function hasDoubleBigJoker(hand) {
  return (hand || []).filter((c) => c.suit === 'BJ' || c.rank === 'BJ').length >= 2;
}
