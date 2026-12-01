export type ClientAccessStatus = 'trial' | 'approved' | 'blocked';

export interface ClientAccessRecord {
  uid: string;
  displayName: string;
  accessStatus: ClientAccessStatus;
  trialStartedAtMs: number;
  accessApprovedAtMs: number | null;
  isAdmin: boolean;
}

export type ForexOptionId =
  | 'scalping_pip'
  | 'trend_breakout'
  | 'london_ny_reversal'
  | 'ema_pullback'
  | 'volatility_breakout'
  | 'smart_trailing';

export type IntelligenceId =
  | 'sentinel_trend'
  | 'valkyrie_flow'
  | 'chronos_candle'
  | 'aegis_risk'
  | 'atlas_breakout'
  | 'orion_pullback'
  | 'nexus_volatility'
  | 'apex_exit';

export interface ForexOptionSpec {
  id: ForexOptionId;
  name: string;
  tagline: string;
  description: string;
  defaultTakeProfitPct: number;
  defaultStopLossPct: number;
  defaultDurationTicks: number;
  recommendedIntelligences: IntelligenceId[];
}

export interface AgentIntelligenceSpec {
  id: IntelligenceId;
  name: string;
  role: string;
  description: string;
}

export interface AgentIntelligenceStatus extends AgentIntelligenceSpec {
  enabled: boolean;
  signal: 'CALL' | 'PUT' | 'NEUTRAL';
  confidencePct: number;
  reason: string;
}

export interface DerivAccountSummary {
  loginid: string;
  currency: string;
  isVirtual: boolean;
  balance: number;
  accountType: string;
}

export interface DerivConnectionState {
  wsConnected: boolean;
  authorized: boolean;
  authStatus: 'connected' | 'public_stream' | 'authorizing' | 'error';
  authMessage: string;
  email: string;
  accountId: string;
  appId: string;
  tokenMasked: string;
  activeLoginId: string;
  activeMode: 'demo' | 'real';
  demoBalance: number;
  realBalance: number;
  accounts: DerivAccountSummary[];
  autoReconnect: boolean;
  lastSyncEpoch: number;
  openPositionsCount: number;
  lastOrderError: string | null;
}

export interface DerivSymbolInfo {
  symbol: string;
  displayName: string;
  market: string;
  marketDisplay: string;
  submarket: string;
  submarketDisplay: string;
  exchangeOpen: boolean;
  pip: number;
}

export interface TickPoint {
  epoch: number;
  quote: number;
  symbol: string;
  delta: number;
  pulseDir: 1 | -1 | 0;
}

export interface CandlePoint {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface ForexRobotConfig {
  forexOptionId: ForexOptionId;
  symbol: string;
  stakeUsd: number;
  multiplierValue: number;
  durationTicks: number;
  takeProfitPct: number;
  stopLossPct: number;
  autoRunning: boolean;
  activeIntelligenceIds: IntelligenceId[];
  contractEngine: 'multiplier' | 'risefall';
  scannerWinOnlyEnabled?: boolean;
}

export interface ActiveForexOperation {
  id: string;
  symbol: string;
  forexOptionId: ForexOptionId;
  forexOptionName: string;
  direction: 'CALL' | 'PUT';
  stakeUsd: number;
  entryPrice: number;
  currentPrice: number;
  peakPnlUsd: number;
  pnlUsd: number;
  pnlPct: number;
  takeProfitUsd: number;
  stopLossUsd: number;
  trailingFloorUsd: number | null;
  activeIntelligences: string[];
  accountMode: 'demo' | 'real';
  isRealDerivContract: boolean;
  contractId?: number;
  isValidToSell: boolean;
  entryAt: number;
  ticksElapsed: number;
  durationTicks: number;
}

export interface TradeOperationRecord {
  id: string;
  symbol: string;
  forexOptionId: ForexOptionId;
  forexOptionName: string;
  direction: 'CALL' | 'PUT';
  stakeUsd: number;
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  pnl: number;
  outcome: 'win' | 'loss';
  exitReason: string;
  activeIntelligences: string[];
  accountMode: 'demo' | 'real';
  isRealDerivContract: boolean;
  contractId?: number;
  entryAt: number;
  exitAt: number;
  timestamp: number;
}

export interface AgentConsensusTelemetry {
  forexOptionId: ForexOptionId;
  forexOptionName: string;
  consensusSignal: 'CALL' | 'PUT' | 'AGUARDANDO';
  consensusStrengthPct: number;
  enabledCount: number;
  callVotes: number;
  putVotes: number;
  neutralVotes: number;
  emaFast: number;
  emaSlow: number;
  channelHigh: number;
  channelLow: number;
  volatilityPipSpan: number;
  lastDecisionNote: string;
  intelligences: AgentIntelligenceStatus[];
}

export interface BrokerSnapshot {
  deriv: DerivConnectionState;
  robotConfig: ForexRobotConfig;
  forexOptions: ForexOptionSpec[];
  activeOperation: ActiveForexOperation | null;
  operations: TradeOperationRecord[];
  ticks: TickPoint[];
  candles: CandlePoint[];
  symbols: DerivSymbolInfo[];
  telemetry: AgentConsensusTelemetry;
}

/* Minimal types kept solely for DerivClient internal compatibility */
export interface DerivPortfolioSummaryItem {
  key: string;
  contractType: string;
  symbol: string;
  count: number;
  totalBuyPrice: number;
  ownedByAppCount: number;
  externalCount: number;
}

export interface DerivStatementEntry {
  transactionId: number;
  contractId: number;
  timeEpoch: number;
  actionType: string;
  amount: number;
  balanceAfter: number;
  symbol: string;
  shortcode: string;
  auditStatus:
    | 'ok'
    | 'matched'
    | 'external'
    | 'external_orphan'
    | 'duplicate_suspect'
    | 'mismatch';
  auditNote?: string;
}

export interface DerivAuditReport {
  scannedAt: number;
  accountId: string;
  accountMode: 'demo' | 'real';
  derivBalance: number;
  portfolioCount: number;
  orphanContractsCount: number;
  duplicateOrdersDetected: number;
  mismatchedTradesCount: number;
  externalActivitySuspected: boolean;
  circuitBreakerTripped: boolean;
  circuitBreakerReason: string | null;
  portfolioBreakdown: DerivPortfolioSummaryItem[];
  findings: string[];
  statement: DerivStatementEntry[];
}

export interface PurchaseTelemetryEvent {
  id: string;
  contractId: number;
  symbol: string;
  marketDisplay: string;
  submarketDisplay: string;
  directionOrAction: string;
  amount: number;
  syncedInSession: boolean;
  syncLabel: string;
  originCountry: string;
  originCity: string;
  originRegion: string;
  serverHost: string;
  directOnExchange: string;
  executiveStatus: string;
  timestamp: number;
}

export interface BlockedParallelEvent {
  id: string;
  sourceTabId: string;
  sourceLabel: string;
  actionAttempted: string;
  contractId?: number;
  symbol?: string;
  amount?: number;
  blockedWhere: string;
  reason: string;
  timestamp: number;
}

export interface SessionGuardState {
  activeSessionTabId: string;
  sessionOnlyAccounting: boolean;
  winOnlySessionRelease: boolean;
  autoNeutralizeParallelOnDeriv: boolean;
  postWinLockEnabled: boolean;
  postWinLockActive: boolean;
  derivStreamGuardActive: boolean;
  blockedDerivPacketsCount: number;
  neutralizedOnDerivCount: number;
  sessionBalanceDemo: number;
  sessionBalanceReal: number;
  rawDerivBalanceDemo: number;
  rawDerivBalanceReal: number;
  sessionNetPnlDemo: number;
  sessionNetPnlReal: number;
  sessionStartedAt: number;
}
