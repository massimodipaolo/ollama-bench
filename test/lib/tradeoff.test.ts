/**
 * The speed vs quality chart's best trade-off (tradeoff): the models no other model beats on both speed and score,
 * what each is the best at, and the log axis ticks.
 */
import { describe, expect, it } from 'vitest';
import { logTicks, tradeoff } from '@/lib/tradeoff';

const p = (model: string, x: number, score: number) => ({ model, x, score });

describe('tradeoff', () => {
  const points = [
    p('slow-best', 5, 9),
    p('mid', 60, 8.5),
    p('beaten', 40, 8), // mid is faster and better
    p('fast', 160, 7),
    p('fastest-poor', 170, 1),
    p('tied-slower', 30, 8.5), // as good as mid, but slower
  ];

  it('throughput: higher is faster; best trade-offs best score first, with what each is the best at', () => {
    const { frontier, others } = tradeoff(points);
    expect(frontier.map((f) => [f.model, f.role])).toEqual([
      ['slow-best', 'quality'],
      ['mid', 'between'],
      ['fast', 'between'],
      ['fastest-poor', 'speed'],
    ]);
    expect(others.map((o) => o.model).sort()).toEqual(['beaten', 'tied-slower']);
  });

  it('latency: lower is faster', () => {
    const { frontier } = tradeoff([p('quick', 10, 6), p('slow-good', 50, 9), p('slow-poor', 60, 5)], true);
    expect(frontier.map((f) => [f.model, f.role])).toEqual([
      ['slow-good', 'quality'],
      ['quick', 'speed'],
    ]);
  });

  it('one model both fastest and best', () => {
    expect(tradeoff([p('a', 100, 9), p('b', 50, 8)]).frontier.map((f) => [f.model, f.role])).toEqual([['a', 'both']]);
  });

  it('two identical models are both best trade-offs (neither beats the other)', () => {
    expect(tradeoff([p('a', 50, 8), p('b', 50, 8)]).frontier).toHaveLength(2);
  });
});

describe('logTicks', () => {
  it('1, 2, 5 × 10^k inside the range', () => {
    expect(logTicks(4, 240)).toEqual([5, 10, 20, 50, 100, 200]);
  });
  it('only the powers of ten over a wide range', () => {
    expect(logTicks(0.5, 50_000)).toEqual([1, 10, 100, 1000, 10000]);
  });
});
