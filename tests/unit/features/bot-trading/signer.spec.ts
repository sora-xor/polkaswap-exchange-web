import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createBotLiveExecutor, lookingFirst } from '@/features/bot-trading/live';
import { executionBot, executionStatus } from './execution-fixtures';
import { BotFlagged } from '@/features/bot-trading/execution-faults';
import type { BotLiveExecutor } from '@/features/bot-trading/live';
import type { BotStorage } from '@/features/bot-trading/storage';
import type { AgentPreparedSwap, PolkaswapAgentApi } from '@/features/agent-trading/types';

const signing = vi.hoisted(() => {
  const original = { isLocked: true, decodePkcs8: vi.fn(), lock: vi.fn() };
  const privatePair = { address: 'cn-account', decodePkcs8: vi.fn(), lock: vi.fn() };
  const json = {
    address: 'cn-account',
    encoded: 'encrypted-existing-key',
    encoding: { type: ['scrypt', 'xsalsa20-poly1305'] },
    meta: {},
  };
  return {
    original,
    privatePair,
    json,
    createFromJson: vi.fn((_json: unknown) => privatePair),
    getWallet: vi.fn(),
    approvePrepared: vi.fn(),
    externalSigner: { signPayload: vi.fn() },
    api: {
      api: { rpc: { system: { accountNextIndex: vi.fn(async () => 7) } } },
      accountPair: original,
      keyring: { accounts: { subject: { getValue: () => ({ account: { json } }) } } },
    },
  };
});
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: signing.api, connection: {} }));
vi.mock('@/lib/soraneo-wallet/src/services/wallet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/soraneo-wallet/src/services/wallet')>()),
  getWallet: signing.getWallet,
}));
vi.mock('@/features/bot-trading/policy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/bot-trading/policy')>()),
  // Envelope validation has its own integration tests; this suite isolates the actual wallet signer adapter.
  assertPrepared: signing.approvePrepared,
}));
vi.mock('@polkadot/keyring', () => ({
  Keyring: class {
    createFromJson = signing.createFromJson;
  },
}));

let executor: BotLiveExecutor | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  signing.getWallet.mockResolvedValue({
    getAccounts: async () => [{ address: 'cn-account' }],
    signer: signing.externalSigner,
  });
  signing.approvePrepared.mockResolvedValue(undefined);
});
afterEach(() => {
  executor?.dispose();
  vi.useRealTimers();
});

function harness(source = 'sora') {
  const status = executionStatus();
  status.wallet.source = source;
  const bot = executionBot();
  const allocate = vi.fn(async () => undefined);
  const storage = { listBots: async () => [bot], allocate } as unknown as BotStorage;
  const agent = { status: () => status } as PolkaswapAgentApi;
  executor = createBotLiveExecutor(storage, agent, {
    acquire: async () => () => undefined,
    balances: async () => bot.portfolio.holdings,
  });
  return { executor, bot, allocate };
}

describe('same existing wallet session key', () => {
  it('unlocks only a private clone of the encrypted existing account and locks it on Stop', async () => {
    const h = harness();
    await h.executor.authorize(h.bot, 'existing-wallet-password');
    expect(signing.createFromJson).toHaveBeenCalledWith(signing.json);
    expect(signing.createFromJson.mock.calls[0][0]).not.toBe(signing.json);
    expect(signing.privatePair.decodePkcs8).toHaveBeenCalledWith('existing-wallet-password');
    expect(signing.original.decodePkcs8).not.toHaveBeenCalled();
    expect(signing.original.isLocked).toBe(true);
    const persisted = JSON.stringify(h.allocate.mock.calls);
    expect(persisted).not.toContain('existing-wallet-password');
    expect(persisted).not.toContain('encrypted-existing-key');
    h.executor.stop(h.bot.id);
    expect(signing.privatePair.lock).toHaveBeenCalled();
  });
  it('unlocks the existing Google Drive account privately without expecting an external signer', async () => {
    const h = harness('google-drive');
    await h.executor.authorize(h.bot, 'existing-google-backup-password');
    expect(signing.createFromJson).toHaveBeenCalledWith(signing.json);
    expect(signing.privatePair.decodePkcs8).toHaveBeenCalledWith('existing-google-backup-password');
    expect(signing.original.decodePkcs8).not.toHaveBeenCalled();
    expect(h.allocate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.allocate.mock.calls)).not.toContain('existing-google-backup-password');
    h.executor.stop(h.bot.id);
    expect(signing.privatePair.lock).toHaveBeenCalled();
  });
  it('locks the clone when password verification fails and does not save a live allocation', async () => {
    const h = harness();
    signing.privatePair.decodePkcs8.mockImplementationOnce(() => {
      throw new Error('incorrect');
    });
    await expect(h.executor.authorize(h.bot, 'wrong')).rejects.toThrow('bots.errors.wallet');
    expect(h.allocate).not.toHaveBeenCalled();
    expect(signing.privatePair.lock).toHaveBeenCalled();
    expect(signing.original.decodePkcs8).not.toHaveBeenCalled();
  });
  it('expires the private signing key without requiring a subsequent trade', async () => {
    vi.useFakeTimers();
    const h = harness();
    h.bot.policy.sessionDurationMs = 60_000;
    await h.executor.authorize(h.bot, 'password');
    await vi.advanceTimersByTimeAsync(60_001);
    expect(signing.privatePair.lock).toHaveBeenCalled();
  });
});

describe('existing external wallet signing', () => {
  it('uses the matching external account without cloning or unlocking the in-app key', async () => {
    const h = harness('polkadot-js');
    await h.executor.authorize(h.bot);
    expect(signing.getWallet).toHaveBeenCalledWith('polkadot-js');
    expect(h.allocate).toHaveBeenCalledTimes(1);
    expect(signing.createFromJson).not.toHaveBeenCalled();
    expect(signing.privatePair.decodePkcs8).not.toHaveBeenCalled();
    expect(signing.original.decodePkcs8).not.toHaveBeenCalled();
  });
  it('refuses an unavailable signer or an account not authorized by the extension', async () => {
    for (const wallet of [
      { getAccounts: async () => [{ address: 'cn-account' }], signer: null },
      { getAccounts: async () => [{ address: 'different-account' }], signer: signing.externalSigner },
    ]) {
      const h = harness('polkadot-js');
      signing.getWallet.mockResolvedValueOnce(wallet);
      await expect(h.executor.authorize(h.bot)).rejects.toThrow('bots.errors.wallet');
      expect(h.allocate).not.toHaveBeenCalled();
      h.executor.dispose();
    }
    expect(signing.createFromJson).not.toHaveBeenCalled();
  });
  it('passes the external signer to signAsync and waits for the user confirmation before any broadcast', async () => {
    const status = executionStatus();
    const bot = executionBot();
    let stored = bot;
    let reservedOrder: Parameters<BotStorage['reserve']>[0] | undefined;
    const storage = {
      listBots: async () => [stored],
      listOrders: vi.fn(async () => (reservedOrder ? [reservedOrder] : [])),
      allocate: async (next: typeof bot) => {
        stored = next;
      },
      reserve: vi.fn(async (order: Parameters<BotStorage['reserve']>[0]) => {
        reservedOrder = structuredClone(order);
      }),
      settle: vi.fn(async () => {
        reservedOrder!.status = 'failed';
      }),
      saveBot: vi.fn(async (next: typeof bot) => {
        stored = next;
      }),
    } as unknown as BotStorage;
    const prepared = {
      intentId: 'prepared-intent',
      quote: { minMaxCodec: '1' },
      envelope: {
        feeCeilings: [{ assetAddress: bot.policy.feeAsset.address, amountCodec: '1' }],
        preparedAt: Date.now(),
        expiresAt: Date.now() + 30_000,
        preparedAtBlock: 42,
        expiresAtBlock: 47,
        network: { genesisHash: bot.network, runtimeSpecVersion: status.node.runtimeSpecVersion },
        signer: { address: bot.account, source: status.wallet.source },
      },
    } as AgentPreparedSwap;
    const agent = { status: () => status, prepareSwap: async () => prepared } as unknown as PolkaswapAgentApi;
    let rejectConfirmation!: (reason: Error) => void;
    signing.externalSigner.signPayload.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectConfirmation = reject;
        })
    );
    const tx = {
      method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x1234' },
      paymentInfo: async () => ({ partialFee: { toString: () => '1' } }),
      signAsync: vi.fn(async (_account: string, options: { signer: typeof signing.externalSigner }) =>
        options.signer.signPayload({ address: bot.account })
      ),
      send: vi.fn(),
    };
    executor = createBotLiveExecutor(storage, agent, {
      acquire: async () => () => undefined,
      balances: async () => bot.portfolio.holdings,
      block: async () => 42,
      build: () => tx as never,
    });
    await executor.authorize(bot);
    const execution = executor.execute(bot, { action: 'buy', amount: '1', reason: 'test' });
    const result = execution.then(
      () => null,
      (error) => error
    );
    await vi.waitFor(() => expect(signing.externalSigner.signPayload).toHaveBeenCalledTimes(1));
    // The wallet's signer is handed over behind a look, and still answers the question itself.
    expect(tx.signAsync).toHaveBeenCalledWith(bot.account, {
      nonce: 7,
      era: 64,
      signer: { signPayload: expect.any(Function) },
    });
    expect(signing.externalSigner.signPayload).toHaveBeenCalledWith({ address: bot.account });
    expect(tx.send).not.toHaveBeenCalled();
    expect(signing.createFromJson).not.toHaveBeenCalled();
    expect(signing.original.decodePkcs8).not.toHaveBeenCalled();
    rejectConfirmation(new Error('user rejected signature'));
    // This storage has no `flagBot`, so the executor stored `attention` with a full save and leaves the reason to
    // the scheduler. The message is the wallet's own.
    expect(await result).toEqual(new BotFlagged('user rejected signature', false));
    expect(stored.status).toBe('attention');
    expect(tx.send).not.toHaveBeenCalled();
    expect(storage.settle).toHaveBeenCalledExactlyOnceWith(reservedOrder!.id, {
      success: false,
      outputCodec: '0',
      actualFeeCodec: '0',
      unbroadcast: true,
    });
  });
});

describe('a wallet signer that looks first', () => {
  /** A signer whose methods need their own object, as the methods of a wallet extension's class do. */
  class Wallet {
    asked: string[] = [];
    async signPayload(payload: { address: string }) {
      this.asked.push(`payload ${payload.address}`);
      return { id: 1, signature: '0x01' as const };
    }
    async signRaw(raw: { data: string }) {
      this.asked.push(`raw ${raw.data}`);
      return { id: 2, signature: '0x02' as const };
    }
    update(id: number) {
      this.asked.push(`update ${id}`);
    }
  }

  it('looks before each question and passes the question and the answer on', async () => {
    const wallet = new Wallet();
    const order: string[] = [];
    const guarded = lookingFirst(wallet as never, () => order.push(`look ${wallet.asked.length}`));
    await expect(guarded.signPayload?.({ address: 'a' } as never)).resolves.toEqual({ id: 1, signature: '0x01' });
    await expect(guarded.signRaw?.({ data: '0xff' } as never)).resolves.toEqual({ id: 2, signature: '0x02' });
    guarded.update?.(3, '0x' as never);
    expect(wallet.asked).toEqual(['payload a', 'raw 0xff', 'update 3']);
    // One look per question, each before the wallet heard it. An update is no question.
    expect(order).toEqual(['look 0', 'look 1']);
  });

  it.each(['signPayload', 'signRaw'] as const)(
    'does not ask the wallet through %s when the look throws',
    async (how) => {
      const wallet = new Wallet();
      const guarded = lookingFirst(wallet as never, () => {
        throw new Error('bots.errors.session');
      });
      await expect(guarded[how]?.({} as never)).rejects.toThrow('bots.errors.session');
      expect(wallet.asked).toEqual([]);
    }
  );

  it('offers only the ways of signing that the wallet has, so that the SDK picks the same one', () => {
    const rawOnly = { signRaw: async () => ({ id: 1, signature: '0x01' as const }) };
    expect(Object.keys(lookingFirst(rawOnly as never, () => undefined))).toEqual(['signRaw']);
    const payloadOnly = { signPayload: async () => ({ id: 1, signature: '0x01' as const }) };
    expect(Object.keys(lookingFirst(payloadOnly as never, () => undefined))).toEqual(['signPayload']);
  });
});

describe('the look as the signer turns to the wallet', () => {
  afterEach(() => {
    signing.externalSigner.signPayload.mockReset();
  });

  /**
   * A prepared order of an extension wallet with the production signer. The nonce read is held back, and so are
   * the reads that the SDK makes itself between the call to sign and its question to the wallet.
   */
  async function waitingForTheNonce(startsAfterMs = 0) {
    const status = executionStatus();
    const bot = executionBot();
    // The shortest session that the policy allows.
    bot.policy.sessionDurationMs = 60_000;
    let stored = bot;
    let reservedOrder: Parameters<BotStorage['reserve']>[0] | undefined;
    const storage = {
      listBots: async () => [stored],
      listOrders: vi.fn(async () => (reservedOrder ? [reservedOrder] : [])),
      allocate: async (next: typeof bot) => {
        stored = next;
      },
      reserve: vi.fn(async (order: Parameters<BotStorage['reserve']>[0]) => {
        reservedOrder = structuredClone(order);
      }),
      settle: vi.fn(async () => {
        if (reservedOrder) reservedOrder.status = 'failed';
      }),
      saveBot: vi.fn(async (next: typeof bot) => {
        stored = next;
      }),
    } as unknown as BotStorage;
    const prepare = async () =>
      ({
        intentId: 'prepared-intent',
        quote: { minMaxCodec: '1' },
        envelope: {
          feeCeilings: [{ assetAddress: bot.policy.feeAsset.address, amountCodec: '1' }],
          preparedAt: Date.now(),
          // Longer than the rule of 30 seconds, which counts from `preparedAt`.
          expiresAt: Date.now() + 300_000,
          preparedAtBlock: 42,
          expiresAtBlock: 47,
          network: { genesisHash: bot.network, runtimeSpecVersion: status.node.runtimeSpecVersion },
          signer: { address: bot.account, source: status.wallet.source },
        },
      }) as AgentPreparedSwap;
    const agent = { status: () => status, prepareSwap: prepare } as unknown as PolkaswapAgentApi;
    const tx = {
      method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x1234' },
      paymentInfo: async () => ({ partialFee: { toString: () => '1' } }),
      // As the SDK does: it reads the chain first and only then asks the wallet.
      signAsync: vi.fn(async (_account: string, options: { signer: typeof signing.externalSigner }) => {
        await sdkReads;
        return options.signer.signPayload({ address: bot.account });
      }),
      send: vi.fn(),
    };
    let sdkRead!: () => void;
    const sdkReads = new Promise<void>((resolve) => {
      sdkRead = resolve;
    });
    // The wallet's answer does not matter here: the cases only ask whether the wallet was reached.
    signing.externalSigner.signPayload.mockImplementation(async () => {
      throw new Error('the wallet was asked');
    });
    let release!: (nonce: number) => void;
    const nonceRead = signing.api.api.rpc.system.accountNextIndex;
    nonceRead.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        })
    );
    executor = createBotLiveExecutor(storage, agent, {
      acquire: async () => () => undefined,
      balances: async () => bot.portfolio.holdings,
      block: async () => 42,
      build: () => tx as never,
    });
    await executor.authorize(bot);
    if (startsAfterMs) vi.setSystemTime(Date.now() + startsAfterMs);
    let ended = false;
    const watch = { withdrawn: vi.fn(() => ended) };
    const execution = executor.execute(bot, { action: 'buy', amount: '1', reason: 'test' }, watch);
    await vi.waitFor(() => expect(nonceRead).toHaveBeenCalledTimes(1));
    return {
      storage,
      tx,
      watch,
      execution,
      stored: () => stored,
      /** The scheduler ends the run while the nonce is still being read. */
      end: () => {
        ended = true;
      },
      release: () => release(7),
      /** Lets the SDK finish its own reads, once it was called. */
      sdkRead: async () => {
        await vi.waitFor(() => expect(tx.signAsync).toHaveBeenCalledTimes(1));
        sdkRead();
      },
      /** Ends the bot's session in the executor alone. The scheduler's answer stays no. */
      stop: () => executor?.stop(bot.id),
    };
  }

  it('does not reach the wallet when the run is withdrawn while the nonce is read', async () => {
    const h = await waitingForTheNonce();
    // Asked once the order was prepared and again before the signature.
    expect(h.watch.withdrawn).toHaveBeenCalledTimes(2);
    h.end();
    h.release();
    await expect(h.execution).resolves.toBeUndefined();
    expect(h.watch.withdrawn).toHaveBeenCalledTimes(3);
    expect(h.tx.signAsync).not.toHaveBeenCalled();
    expect(signing.externalSigner.signPayload).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.storage.settle).toHaveBeenCalledWith(expect.any(String), {
      success: false,
      outputCodec: '0',
      actualFeeCodec: '0',
      unbroadcast: true,
    });
    expect(h.stored().status).not.toBe('attention');
  });

  it('does not reach the wallet when the run is withdrawn while the SDK reads the chain', async () => {
    const h = await waitingForTheNonce();
    h.release();
    await vi.waitFor(() => expect(h.tx.signAsync).toHaveBeenCalledTimes(1));
    // Asked when prepared, before the signature and after the nonce read.
    expect(h.watch.withdrawn).toHaveBeenCalledTimes(3);
    h.end();
    await h.sdkRead();
    await expect(h.execution).resolves.toBeUndefined();
    // The fourth question comes as the SDK turns to the wallet.
    expect(h.watch.withdrawn).toHaveBeenCalledTimes(4);
    expect(signing.externalSigner.signPayload).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.storage.settle).toHaveBeenCalledWith(expect.any(String), {
      success: false,
      outputCodec: '0',
      actualFeeCodec: '0',
      unbroadcast: true,
    });
    expect(h.stored().status).not.toBe('attention');
  });

  it('does not reach the wallet when the session ended in the executor while the SDK reads the chain', async () => {
    const h = await waitingForTheNonce();
    h.release();
    await vi.waitFor(() => expect(h.tx.signAsync).toHaveBeenCalledTimes(1));
    h.stop();
    await h.sdkRead();
    await expect(h.execution).rejects.toThrow('bots.errors.session');
    expect(signing.externalSigner.signPayload).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
  });

  it('reaches the wallet with the nonce it read when the run still stands', async () => {
    const h = await waitingForTheNonce();
    h.release();
    await h.sdkRead();
    await expect(h.execution).rejects.toThrow('the wallet was asked');
    // Prepared, before the signature, after the nonce read, at the wallet, and once for the failure.
    expect(h.watch.withdrawn).toHaveBeenCalledTimes(5);
    expect(h.tx.signAsync).toHaveBeenCalledWith(h.stored().account, {
      nonce: 7,
      era: 64,
      signer: { signPayload: expect.any(Function) },
    });
    expect(signing.externalSigner.signPayload).toHaveBeenCalledTimes(1);
    expect(h.tx.send).not.toHaveBeenCalled();
  });

  it('does not reach the wallet with a prepared order that grew older than 30 seconds in the nonce read', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const h = await waitingForTheNonce();
    vi.setSystemTime(Date.now() + 30_001);
    h.release();
    await expect(h.execution).rejects.toThrow('bots.errors.intent');
    expect(h.tx.signAsync).not.toHaveBeenCalled();
    expect(h.stored().status).toBe('attention');
  });

  it('does not reach the wallet when the session ran out in the nonce read', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The order starts 50 seconds into a session of one minute. Ten seconds later the session is over, the
    // prepared order is still young enough, and the timer that locks the key has not run yet.
    const h = await waitingForTheNonce(50_000);
    vi.setSystemTime(Date.now() + 10_000);
    h.release();
    await expect(h.execution).rejects.toThrow('bots.errors.session');
    expect(h.tx.signAsync).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
  });
});
