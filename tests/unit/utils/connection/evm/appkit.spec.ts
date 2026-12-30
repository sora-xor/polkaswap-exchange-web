import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { externalOverlayOpen } from '@/lib/soramitsu-ui/composables/externalOverlay';
import { WALLET_CONNECT_Z_INDEX } from '@/lib/soraneo-wallet/src/services/walletconnect/config';

const mockAppKit = vi.hoisted(() => ({
  setRequestedCaipNetworks: vi.fn(),
  getCaipNetwork: vi.fn(() => ({ id: 1 })),
  subscribeState: vi.fn((_callback: (state: { open: boolean }) => void) => () => undefined),
}));

const createAppKitMock = vi.hoisted(() => vi.fn((_options: any) => mockAppKit));
const getWalletConnectProjectIdMock = vi.hoisted(() => vi.fn(async () => 'project-1'));

let ensureAppKit: (typeof import('@/utils/connection/evm/appkit'))['ensureAppKit'];
let resetAppKitCache: (typeof import('@/utils/connection/evm/appkit'))['resetAppKitCache'];

vi.mock('@reown/appkit/vue', () => ({
  createAppKit: createAppKitMock,
}));

vi.mock('@/utils/connection/evm/walletconnectProject', () => ({
  getWalletConnectProjectId: getWalletConnectProjectIdMock,
}));

describe('AppKit integration', () => {
  beforeEach(async () => {
    const module = await import('@/utils/connection/evm/appkit');
    ensureAppKit = module.ensureAppKit;
    resetAppKitCache = module.resetAppKitCache;

    resetAppKitCache();
    vi.clearAllMocks();
    mockAppKit.getCaipNetwork.mockImplementation(() => ({ id: 1 }));
    (globalThis as any).window = {
      location: {
        origin: 'https://app.example',
        href: 'https://app.example/ipfs/QmCid/index.html#/swap',
      },
    };
  });

  afterEach(() => {
    delete (globalThis as any).window;
  });

  it('creates AppKit once per project id and initialises requested networks', async () => {
    await ensureAppKit({ chains: [1], optionalChains: [137] } as any);

    expect(createAppKitMock).toHaveBeenCalledTimes(1);

    const metadata = createAppKitMock.mock.calls[0][0].metadata;

    expect(metadata).toMatchObject({
      url: 'https://app.example/ipfs/QmCid/index.html#/swap',
      icons: ['https://app.example/ipfs/QmCid/favicon.ico'],
    });
    expect(mockAppKit.setRequestedCaipNetworks).toHaveBeenCalledWith(expect.any(Array), 'eip155');
    expect(mockAppKit.getCaipNetwork).toHaveBeenCalled();
  });

  it('opens above dialogs and tells them while it is on screen', async () => {
    await ensureAppKit({ chains: [1] } as any);

    expect(createAppKitMock.mock.calls[0][0].themeVariables).toMatchObject({
      '--w3m-z-index': WALLET_CONNECT_Z_INDEX,
    });

    const [reportState] = mockAppKit.subscribeState.mock.calls[0];

    reportState({ open: true });
    expect(externalOverlayOpen.value).toBe(true);

    reportState({ open: false });
    expect(externalOverlayOpen.value).toBe(false);
  });

  it('recreates AppKit when the project id changes', async () => {
    await ensureAppKit({ chains: [1] } as any);

    getWalletConnectProjectIdMock.mockResolvedValueOnce('project-2');

    await ensureAppKit({ chains: [1] } as any);

    expect(createAppKitMock).toHaveBeenCalledTimes(2);
  });
});
