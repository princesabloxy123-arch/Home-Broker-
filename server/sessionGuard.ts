import {
  BlockedParallelEvent,
  PurchaseTelemetryEvent,
  SessionGuardState,
} from '../src/types/trading.ts';

class SessionGuardShim {
  private rawDemo = 0;
  private rawReal = 0;
  private sessionContracts = new Set<number>();

  public getDisplayedBalance(mode: 'demo' | 'real'): number {
    return mode === 'demo' ? this.rawDemo : this.rawReal;
  }

  public isSessionOnlyAccounting(): boolean {
    return false;
  }

  public isWinOnlySessionRelease(): boolean {
    return false;
  }

  public isPostWinLockActive(): boolean {
    return false;
  }

  public isAutoNeutralizeEnabled(): boolean {
    return false;
  }

  public recordSessionTrade(_mode: 'demo' | 'real', _pnl: number): void {}

  public reanchorBalancesFromDeriv(demo?: number, real?: number): void {
    if (typeof demo === 'number' && Number.isFinite(demo)) this.rawDemo = demo;
    if (typeof real === 'number' && Number.isFinite(real)) this.rawReal = real;
  }

  public syncRawDerivBalance(mode: 'demo' | 'real', bal: number): void {
    if (!Number.isFinite(bal)) return;
    if (mode === 'demo') this.rawDemo = bal;
    else this.rawReal = bal;
  }

  public setStreamGuardActive(_active: boolean): void {}

  public registerSessionContract(contractId: number, _mode: 'demo' | 'real', _stake: number): void {
    if (contractId) this.sessionContracts.add(contractId);
  }

  public isSessionContract(contractId: number): boolean {
    return this.sessionContracts.has(contractId);
  }

  public incrementBlockedPacket(): void {}
  public incrementNeutralized(): void {}
  public recordPostWinExternalOrder(_params: unknown): null {
    return null;
  }
  public recordLossServerEntry(_entry: unknown): void {}
  public expelParallelOrder(_order: unknown): boolean {
    return false;
  }
  public recordBlockedAttempt(params: {
    sourceTabId: string;
    sourceLabel: string;
    actionAttempted: string;
    contractId?: number;
    symbol?: string;
    amount?: number;
    blockedWhere: string;
    reason: string;
  }): BlockedParallelEvent {
    return {
      id: `blk_${Date.now()}`,
      ...params,
      timestamp: Date.now(),
    };
  }

  public hasPurchaseContract(_contractId: number): boolean {
    return false;
  }

  public recordPurchaseTelemetry(ev: PurchaseTelemetryEvent): PurchaseTelemetryEvent {
    return ev;
  }

  public getOwnerGeo() {
    return {
      country: 'BR',
      region: 'N/D',
      city: 'Cloud',
      serverHost: 'api.derivws.com',
    };
  }

  public getState(_mode: 'demo' | 'real'): SessionGuardState {
    return {
      activeSessionTabId: 'main',
      sessionOnlyAccounting: false,
      winOnlySessionRelease: false,
      autoNeutralizeParallelOnDeriv: false,
      postWinLockEnabled: false,
      postWinLockActive: false,
      derivStreamGuardActive: false,
      blockedDerivPacketsCount: 0,
      neutralizedOnDerivCount: 0,
      sessionBalanceDemo: this.rawDemo,
      sessionBalanceReal: this.rawReal,
      rawDerivBalanceDemo: this.rawDemo,
      rawDerivBalanceReal: this.rawReal,
      sessionNetPnlDemo: 0,
      sessionNetPnlReal: 0,
      sessionStartedAt: Date.now(),
    };
  }
}

export const sessionGuard = new SessionGuardShim();
