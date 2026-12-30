export enum VaultPageNames {
  Vaults = 'Vaults',
  VaultsContainer = 'VaultsContainer',
  VaultDetails = 'VaultDetails',
}

export enum VaultStatuses {
  Opened = 'Opened',
  Closed = 'Closed',
  Liquidated = 'Liquidated',
}

export enum VaultEventTypes {
  Created = 'Created',
  DebtIncreased = 'DebtIncreased',
  CollateralDeposit = 'CollateralDeposit',
  DebtPayment = 'DebtPayment',
  Closed = 'Closed',
  Liquidated = 'Liquidated',
}

export const LtvTranslations = {
  success: 'SAFE',
  warning: 'RISKY',
  error: 'HIGH RISK',
};
