import { PSWAP, VAL } from '@/lib/substrate/sdk/assets/consts';
import { selectLiquidBotAssets } from '@/features/bot-trading/eligible-assets';

/** Synthetic finalized pool inputs for offline paper and backtesting controls. No history or fees are certified. */
export async function fetchLiquidBotAssets() {
  const catalog = [VAL, PSWAP];
  return selectLiquidBotAssets(
    catalog,
    catalog.map(({ address }) => ({ address, xorCodec: '2000000000000000000', targetCodec: '1000000000000000000' }))
  );
}
