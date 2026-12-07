// Wallet Manager - main entry point
export * from "./walletManager";

// Wallet Store
export * from "./walletStore";

// Spark
export {
  initializeSdk as initializeSparkSdk,
  createAndConnectWallet as createSparkWallet,
  connectWallet as connectSparkWallet,
  disconnectWallet as disconnectSparkWallet,
  isSparkInitialized,
  isStableBalanceEnabled,
  setStableBalanceEnabled,
  refreshSparkUserSettings,
  getSparkBalance,
  sendSparkPayment,
  createSparkInvoice,
  createSparkUsdbInvoice,
  getSparkAddress,
  getSparkLightningAddress,
  hasSparkMnemonic,
  getSparkState,
  subscribeToSparkState,
  USDB_TOKEN_IDENTIFIER,
  USDB_LABEL,
  USDB_DECIMALS,
  formatTokenAmount,
  parseTokenAmount,
  parseSparkPaymentInput,
} from "./spark";

// Spark Backup
export {
  backupSparkToNostr,
  restoreSparkFromNostr,
  hasSparkBackupOnNostr,
  deleteSparkBackupFromNostr,
} from "./spark/backup";

// Bitcoin Connect
export {
  isBitcoinConnectEnabled,
  enableBitcoinConnect,
  disableBitcoinConnect,
  payWithBitcoinConnect,
  initBitcoinConnect,
  getBitcoinConnectState,
  subscribeToBitcoinConnectState,
} from "./bitcoinConnect";
