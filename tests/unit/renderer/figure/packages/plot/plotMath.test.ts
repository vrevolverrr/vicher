import { niceDomain, niceTicks, tickTexts } from '@/renderer/figure/packages/plot/plotMath';

describe('niceTicks', () => {
  it('steps by round numbers that stay inside the range', () => {
    expect(niceTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(-7, 7, 7)).toEqual([-6, -4, -2, 0, 2, 4, 6]);
    expect(niceTicks(0, 0.35, 5)).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('has no float noise in its values', () => {
    for (const tick of niceTicks(0, 1, 10)) expect(String(tick).length).toBeLessThan(5);
  });
});

describe('niceTicks far from zero and close to it', () => {
  it('ends where adding 1 to the counter changes nothing', () => {
    const ticks = niceTicks(1e20, 1e20 + 32768, 5);
    expect(ticks).toHaveLength(9);
  });

  it('keeps a range of 1e-12 from rounding to nothing', () => {
    expect(niceDomain(0, 1e-12)).toEqual([0, 1e-12]);
  });
});

describe('niceDomain', () => {
  it('widens a range to round ends that hold it', () => {
    expect(niceDomain(0.3, 8.7)).toEqual([0, 10]);
    expect(niceDomain(-3.2, 1)).toEqual([-4, 1]);
  });

  it('gives a flat range some height', () => {
    expect(niceDomain(5, 5)).toEqual([4.4, 5.6]);
  });
});

describe('tickTexts', () => {
  it('keeps tiny values apart instead of rounding them to 0', () => {
    expect(tickTexts([2e-13, 5e-4, -3e-7, 0, 0.25])).toEqual(['2e−13', '0.0005', '−3e−7', '0', '0.25']);
  });

  it('writes a whole axis in K once any tick reaches 10000, and leaves 0 alone', () => {
    expect(tickTexts([0, 5000, 10000, 12500])).toEqual(['0', '5K', '10K', '12.5K']);
    expect(tickTexts([0, 5000, 9000])).toEqual(['0', '5000', '9000']);
  });
});
