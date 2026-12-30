import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import MarketShareWidget from '@/features/polkamarkt/components/MarketShareWidget.vue';
import {
  formatMarketShareValues,
  buildMarketShareSnapshot,
  buildMarketShareText,
  buildMarketShareUrl,
  buildPolkamarktTradeLink,
} from '@/features/polkamarkt/lib/share';

import type { PolkamarktMarket } from '@/features/polkamarkt/types';

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const market = {
  description: '',
  id: 'market-node-1',
  chainId: 42,
  title: 'Will the Straight of Hormuz remain open?',
  category: 'Geopolitics',
  status: 'Open',
  liquidity: 156.579,
  volume: 54.5,
  probability: 29,
  closeBlock: 26389173,
} satisfies PolkamarktMarket;

describe('polkamarkt share helpers', () => {
  it('distinguishes zero values from unindexed values in both outcomes and metrics', () => {
    const zero = formatMarketShareValues(
      { ...market, probability: 0, volume: 0, liquidity: NaN, closeBlock: undefined },
      'unavailable'
    );
    expect(zero).toEqual({
      outcomes: [
        { outcome: 'YES', percent: '0%', price: '0.00 KUSD', width: '0%' },
        { outcome: 'NO', percent: '100%', price: '1.00 KUSD', width: '100%' },
      ],
      liquidity: 'unavailable',
      volume: '$0',
      closeBlock: 'unavailable',
    });
    const unknown = formatMarketShareValues({ ...market, probability: undefined }, 'unavailable');
    for (const side of unknown.outcomes)
      expect(side).toMatchObject({ price: 'unavailable', percent: 'unavailable', width: '50%' });
  });

  it('builds static hash trade links for selected markets', () => {
    expect(buildPolkamarktTradeLink(market, 'https://polkaswap.io/ipfs/root/#/polkamarkt')).toBe(
      'https://polkaswap.io/ipfs/root/#/polkamarkt/42'
    );
  });

  it('creates a compact market snapshot and copy text with a trade link', () => {
    const link = buildPolkamarktTradeLink(market, 'https://polkaswap.io/#/polkamarkt');
    const snapshot = buildMarketShareSnapshot(market);
    const text = buildMarketShareText(market, link);

    expect(snapshot).toContain(market.title);
    expect(snapshot).toContain('YES 29% (0.29 KUSD)');
    expect(snapshot).toContain('NO 71% (0.71 KUSD)');
    expect(snapshot).toContain('Liquidity $157');
    expect(snapshot).toContain('Close block 26,389,173');
    expect(text).toContain(`Trade on Polkaswap: ${link}`);
  });

  it('marks share snapshots as closed after the close block passes', () => {
    expect(buildMarketShareSnapshot(market, market.closeBlock)).toContain('Geopolitics · Closed');
  });

  it('preserves sub-percent odds and complementary rounding in shared snapshots', () => {
    expect(buildMarketShareSnapshot({ ...market, probability: 0.8 })).toContain('YES <1%');
    expect(buildMarketShareSnapshot({ ...market, probability: 0.8 })).toContain('NO >99%');
    expect(buildMarketShareSnapshot({ ...market, probability: 50.5 })).toContain('YES 51%');
    expect(buildMarketShareSnapshot({ ...market, probability: 50.5 })).toContain('NO 49%');
  });

  it('builds Telegram and X intent URLs with encoded snapshot and link', () => {
    const link = buildPolkamarktTradeLink(market, 'https://polkaswap.io/#/polkamarkt');
    const snapshot = buildMarketShareSnapshot(market);

    expect(buildMarketShareUrl('telegram', snapshot, link)).toContain('https://t.me/share/url?');
    expect(buildMarketShareUrl('telegram', snapshot, link)).toContain(encodeURIComponent(link));
    expect(buildMarketShareUrl('x', snapshot, link)).toContain('https://twitter.com/intent/tweet?');
    expect(buildMarketShareUrl('x', snapshot, link)).toContain(encodeURIComponent(snapshot));
  });
});

describe('Polkamarkt share card', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('draws complementary series in observation order without modifying the input history', () => {
    const history = [
      { id: 'b', timestamp: 2, probability: 75 },
      { id: 'missing', timestamp: 1, probability: NaN },
      { id: 'a', timestamp: 1, probability: 25 },
    ];
    const wrapper = mount(MarketShareWidget, { props: { market, history } });
    const lines = wrapper.findAll('.market-share__chart-line').map((line) => line.attributes('d'));
    expect(lines).toEqual(['M 24.00 123.00 L 616.00 57.00', 'M 24.00 57.00 L 616.00 123.00']);
    expect(history.map((point) => point.id)).toEqual(['b', 'missing', 'a']);
  });

  /** Keep the image encoder pending to exercise market changes without opening a native share sheet. */
  function prepareShare() {
    const share = vi.fn();
    const write = vi.fn();
    vi.stubGlobal('navigator', { share, canShare: () => true, clipboard: { write } });
    vi.stubGlobal('ClipboardItem', class {});
    vi.stubGlobal('Image', undefined);
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const draw = vi.fn();
    const context = {
      beginPath: draw,
      moveTo: draw,
      lineTo: draw,
      quadraticCurveTo: draw,
      closePath: draw,
      fill: draw,
      arc: draw,
      stroke: draw,
      setLineDash: draw,
      fillRect: draw,
      fillText: draw,
      measureText: (value: string) => ({ width: value.length * 8 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => undefined);
    const wrapper = mount(MarketShareWidget, {
      props: { compact: true, market, baseUrl: 'https://polkaswap.io/ipfs/root/' },
    });
    const button = wrapper.get('[data-testid="market-share-native"]');
    const finish = () => encode.mock.calls[0][0](new Blob(['png'], { type: 'image/png' }));
    return { wrapper, button, finish, share, write, download };
  }

  it('keeps the title, link and PNG filename together if the selected market changes during export', async () => {
    const { wrapper, button, finish, share } = prepareShare();
    await button.trigger('click');
    expect(button.attributes('disabled')).toBeDefined();
    await wrapper.setProps({ market: { ...market, chainId: 17, title: 'Another market' } });
    finish();
    await flushPromises();
    expect(share).toHaveBeenCalledWith({
      title: market.title,
      text: buildMarketShareSnapshot(market),
      url: 'https://polkaswap.io/ipfs/root/#/polkamarkt/42',
      files: [expect.objectContaining({ name: 'polkamarkt-market-42.png' })],
    });
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it.each(['AbortError', 'NotAllowedError'])('respects native share rejection %s', async (name) => {
    const { wrapper, button, finish, share, write, download } = prepareShare();
    share.mockRejectedValue(new DOMException('', name));
    await button.trigger('click');
    finish();
    await flushPromises();
    expect(share).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
    if (name === 'AbortError') {
      expect(write).not.toHaveBeenCalled();
      expect(wrapper.find('.market-share__status').exists()).toBe(false);
    } else {
      expect(write).toHaveBeenCalledOnce();
      expect(wrapper.get('.market-share__status').text()).toBe('polkamarkt.share.imageCopied');
    }
  });
});
