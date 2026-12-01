import {
  ActiveForexOperation,
  AgentConsensusTelemetry,
  CandlePoint,
  ForexOptionId,
  ForexOptionSpec,
  TickPoint,
  TradeOperationRecord,
} from '../src/types/trading.ts';
import {
  AGENT_INTELLIGENCES,
  evaluateForexAgent,
  FOREX_OPTIONS,
  getForexOptionSpec,
} from '../src/utils/forexAgentMath.ts';
import { derivClient } from './derivClient.ts';
import { store } from './store.ts';

export { AGENT_INTELLIGENCES, FOREX_OPTIONS };

type EngineEventMap = {
  'operation:opened': (op: ActiveForexOperation) => void;
  'operation:updated': (op: ActiveForexOperation | null) => void;
  'operation:closed': (record: TradeOperationRecord) => void;
  'telemetry:update': (telemetry: AgentConsensusTelemetry) => void;
};

class ForexRobotEngine {
  private activeOperation: ActiveForexOperation | null = null;
  private listeners: Partial<EngineEventMap> = {};
  private lastTradeClosedAt = 0;
  private isOpening = false;
  private isClosing = false;
  private latestPrice = 0;
  private telemetry: AgentConsensusTelemetry;

  constructor() {
    this.telemetry = evaluateForexAgent({
      cfg: store.get().robotConfig,
      ticks: [],
      candles: [],
      activeOperation: null,
      latestPrice: 0,
    });
  }

  public on<K extends keyof EngineEventMap>(event: K, cb: EngineEventMap[K]): void {
    this.listeners[event] = cb;
  }

  public getForexOptions(): ForexOptionSpec[] {
    return FOREX_OPTIONS;
  }

  public getOptionSpec(id: ForexOptionId): ForexOptionSpec {
    return getForexOptionSpec(id);
  }

  public getActiveOperation(): ActiveForexOperation | null {
    return this.activeOperation;
  }

  public getTelemetry(): AgentConsensusTelemetry {
    return this.telemetry;
  }

  public refreshTelemetry(): AgentConsensusTelemetry {
    this.telemetry = evaluateForexAgent({
      cfg: store.get().robotConfig,
      ticks: derivClient.getTicks(),
      candles: derivClient.getCandles(),
      activeOperation: this.activeOperation,
      latestPrice: this.latestPrice,
    });
    this.listeners['telemetry:update']?.(this.telemetry);
    return this.telemetry;
  }

  public onTick(tick: TickPoint, ticks: TickPoint[], candles: CandlePoint[]): void {
    this.latestPrice = tick.quote;
    this.telemetry = evaluateForexAgent({
      cfg: store.get().robotConfig,
      ticks,
      candles,
      activeOperation: this.activeOperation,
      latestPrice: this.latestPrice,
    });
    this.listeners['telemetry:update']?.(this.telemetry);

    if (this.activeOperation && this.activeOperation.symbol === tick.symbol) {
      void this.updateActiveOperationOnTick(tick);
    } else if (!this.activeOperation && store.get().robotConfig.autoRunning) {
      void this.tryAutoEntry();
    }
  }

  public onContractUpdate(poc: {
    contractId: number;
    isSold: boolean;
    profit: number;
    sellPrice: number;
    currentSpot: number;
    isValidToSell: boolean;
  }): void {
    const op = this.activeOperation;
    if (!op || op.contractId !== poc.contractId) return;

    if (poc.currentSpot > 0) {
      op.currentPrice = poc.currentSpot;
    }
    op.pnlUsd = Number(poc.profit.toFixed(2));
    op.pnlPct = Number(((op.pnlUsd / Math.max(0.01, op.stakeUsd)) * 100).toFixed(2));
    op.isValidToSell = poc.isValidToSell;
    if (op.pnlUsd > op.peakPnlUsd) {
      op.peakPnlUsd = op.pnlUsd;
    }

    this.updateTrailingFloor(op);
    this.listeners['operation:updated']?.(op);

    if (poc.isSold) {
      void this.finalizeActiveOperation(
        poc.currentSpot > 0 ? poc.currentSpot : op.currentPrice,
        op.pnlUsd,
        op.pnlUsd >= 0
          ? 'Saída liquidada na Deriv (WIN)'
          : 'Saída liquidada na Deriv (Stop/Expiração)'
      );
      return;
    }

    void this.evaluateExitConditions(op);
  }

  private async tryAutoEntry(): Promise<void> {
    if (this.isOpening || this.activeOperation) return;
    if (Date.now() - this.lastTradeClosedAt < 3500) return;

    const cfg = store.get().robotConfig;
    if (!cfg.autoRunning) return;
    if (this.telemetry.enabledCount === 0) return;
    if (this.telemetry.consensusSignal === 'AGUARDANDO') return;

    const nexus = this.telemetry.intelligences.find((i) => i.id === 'nexus_volatility');
    if (nexus && nexus.enabled && nexus.signal === 'NEUTRAL' && cfg.forexOptionId === 'volatility_breakout') {
      return;
    }

    await this.openOperation(this.telemetry.consensusSignal, 'auto');
  }

  public async openOperation(
    direction: 'CALL' | 'PUT',
    triggerSource: 'auto' | 'manual'
  ): Promise<{ ok: boolean; operation?: ActiveForexOperation; error?: string }> {
    if (this.isOpening) {
      return { ok: false, error: 'Abertura de operação em andamento.' };
    }
    if (this.activeOperation) {
      return { ok: false, error: 'Já existe uma operação aberta. Encerre-a antes de abrir outra.' };
    }

    this.isOpening = true;
    try {
      const data = store.get();
      const cfg = data.robotConfig;
      const spec = getForexOptionSpec(cfg.forexOptionId);
      const activeNames = AGENT_INTELLIGENCES.filter((i) =>
        cfg.activeIntelligenceIds.includes(i.id)
      ).map((i) => i.name);

      if (triggerSource === 'auto' && activeNames.length === 0) {
        return { ok: false, error: 'Ative ao menos uma inteligência no agente.' };
      }

      const ticks = derivClient.getTicks();
      const fallbackSpot = ticks.length > 0 ? ticks[ticks.length - 1].quote : this.latestPrice;

      const buyResult = await derivClient.buyContract({
        symbol: cfg.symbol,
        direction,
        stake: cfg.stakeUsd,
        durationTicks: cfg.durationTicks,
        contractEngine: cfg.contractEngine,
        multiplierValue: cfg.multiplierValue,
        targetGainPercent: cfg.takeProfitPct,
        maxLossPercent: cfg.stopLossPct,
      });

      if (!buyResult.isRealDerivContract && buyResult.errorReason && derivClient.getState().authorized) {
        return { ok: false, error: buyResult.errorReason };
      }

      const entryPrice = buyResult.entryPrice || fallbackSpot || 1;
      const takeProfitUsd = Number(((cfg.stakeUsd * cfg.takeProfitPct) / 100).toFixed(2));
      const stopLossUsd = Number(((cfg.stakeUsd * cfg.stopLossPct) / 100).toFixed(2));

      const op: ActiveForexOperation = {
        id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: cfg.symbol,
        forexOptionId: spec.id,
        forexOptionName: spec.name,
        direction,
        stakeUsd: cfg.stakeUsd,
        entryPrice,
        currentPrice: entryPrice,
        peakPnlUsd: 0,
        pnlUsd: 0,
        pnlPct: 0,
        takeProfitUsd,
        stopLossUsd,
        trailingFloorUsd: null,
        activeIntelligences:
          activeNames.length > 0 ? activeNames : ['Execução Manual Direta'],
        accountMode: data.derivConfig.activeMode,
        isRealDerivContract: buyResult.isRealDerivContract,
        contractId: buyResult.contractId,
        isValidToSell: buyResult.isValidToSell,
        entryAt: Date.now(),
        ticksElapsed: 0,
        durationTicks: cfg.durationTicks,
      };

      this.activeOperation = op;
      this.listeners['operation:opened']?.(op);
      this.listeners['operation:updated']?.(op);
      return { ok: true, operation: op };
    } finally {
      this.isOpening = false;
    }
  }

  private updateTrailingFloor(op: ActiveForexOperation): void {
    const cfg = store.get().robotConfig;
    const apexEnabled = cfg.activeIntelligenceIds.includes('apex_exit');
    if (cfg.forexOptionId !== 'smart_trailing' && !apexEnabled) return;

    const triggerThreshold = op.takeProfitUsd * 0.45;
    if (op.peakPnlUsd >= triggerThreshold && op.peakPnlUsd > 0.05) {
      const nextFloor = Number((op.peakPnlUsd * 0.65).toFixed(2));
      if (op.trailingFloorUsd === null || nextFloor > op.trailingFloorUsd) {
        op.trailingFloorUsd = nextFloor;
      }
    }
  }

  private async updateActiveOperationOnTick(tick: TickPoint): Promise<void> {
    const op = this.activeOperation;
    if (!op || this.isClosing) return;

    op.ticksElapsed += 1;
    op.currentPrice = tick.quote;

    if (!op.isRealDerivContract) {
      const cfg = store.get().robotConfig;
      const moveRatio =
        (tick.quote - op.entryPrice) / Math.max(0.00001, op.entryPrice);
      const signed = op.direction === 'CALL' ? moveRatio : -moveRatio;
      const mult = cfg.contractEngine === 'multiplier' ? cfg.multiplierValue : 25;
      op.pnlUsd = Number((op.stakeUsd * signed * mult).toFixed(2));
      op.pnlPct = Number(((op.pnlUsd / Math.max(0.01, op.stakeUsd)) * 100).toFixed(2));
      if (op.pnlUsd > op.peakPnlUsd) op.peakPnlUsd = op.pnlUsd;
      this.updateTrailingFloor(op);
    } else if (op.contractId && op.ticksElapsed % 2 === 0) {
      const poc = await derivClient.fetchContractStatus(op.contractId);
      if (poc && this.activeOperation?.id === op.id) {
        op.pnlUsd = Number(poc.profit.toFixed(2));
        op.pnlPct = Number(((op.pnlUsd / Math.max(0.01, op.stakeUsd)) * 100).toFixed(2));
        op.isValidToSell = poc.isValidToSell;
        if (poc.currentSpot > 0) op.currentPrice = poc.currentSpot;
        if (op.pnlUsd > op.peakPnlUsd) op.peakPnlUsd = op.pnlUsd;
        this.updateTrailingFloor(op);
        if (poc.isSold) {
          await this.finalizeActiveOperation(
            op.currentPrice,
            op.pnlUsd,
            op.pnlUsd >= 0 ? 'Alvo atingido na Deriv (WIN)' : 'Stop atingido na Deriv'
          );
          return;
        }
      }
    }

    this.listeners['operation:updated']?.(op);
    await this.evaluateExitConditions(op);
  }

  private async evaluateExitConditions(op: ActiveForexOperation): Promise<void> {
    if (this.isClosing) return;
    const cfg = store.get().robotConfig;
    const aegisEnabled = cfg.activeIntelligenceIds.includes('aegis_risk');

    if (op.pnlUsd >= op.takeProfitUsd) {
      await this.closeActiveOperation(
        `Saída WIN — Alvo ${cfg.takeProfitPct}% atingido (+$${op.pnlUsd.toFixed(2)})`
      );
      return;
    }

    if (op.trailingFloorUsd !== null && op.pnlUsd <= op.trailingFloorUsd) {
      await this.closeActiveOperation(
        `Saída WIN (Apex/Trailing) — Lucro travado em +$${op.pnlUsd.toFixed(2)}`
      );
      return;
    }

    if (aegisEnabled && op.pnlUsd <= -op.stopLossUsd) {
      await this.closeActiveOperation(
        `Aegis Risk Stop — Proteção acionada (-$${Math.abs(op.pnlUsd).toFixed(2)})`
      );
      return;
    }

    if (!op.isRealDerivContract && op.ticksElapsed >= op.durationTicks) {
      await this.closeActiveOperation(
        op.pnlUsd >= 0
          ? `Saída no tempo (${op.durationTicks} ticks) com WIN`
          : `Saída no tempo (${op.durationTicks} ticks)`
      );
    }
  }

  public async closeActiveOperation(
    reason = 'Saída manual pelo operador'
  ): Promise<TradeOperationRecord | null> {
    const op = this.activeOperation;
    if (!op || this.isClosing) return null;

    this.isClosing = true;
    try {
      let finalPnl = op.pnlUsd;
      const exitPrice = op.currentPrice || this.latestPrice || op.entryPrice;

      if (op.isRealDerivContract && op.contractId) {
        if (op.isValidToSell) {
          const sellRes = await derivClient.sellContractEarly(op.contractId);
          if (sellRes.soldFor !== null) {
            finalPnl = Number((sellRes.soldFor - op.stakeUsd).toFixed(2));
          } else {
            const poc = await derivClient.fetchContractStatus(op.contractId);
            if (poc) {
              finalPnl = Number(poc.profit.toFixed(2));
            }
          }
        } else {
          const poc = await derivClient.fetchContractStatus(op.contractId);
          if (poc) {
            finalPnl = Number(poc.profit.toFixed(2));
          }
        }
      }

      return await this.finalizeActiveOperation(exitPrice, finalPnl, reason, true);
    } finally {
      this.isClosing = false;
    }
  }

  private async finalizeActiveOperation(
    exitPrice: number,
    pnlUsd: number,
    exitReason: string,
    alreadyLocked = false
  ): Promise<TradeOperationRecord | null> {
    if (!alreadyLocked && this.isClosing) return null;
    const op = this.activeOperation;
    if (!op) return null;

    this.activeOperation = null;
    this.lastTradeClosedAt = Date.now();
    const roundedPnl = Number(pnlUsd.toFixed(2));
    const exitAt = Date.now();

    const record: TradeOperationRecord = {
      id: op.id,
      symbol: op.symbol,
      forexOptionId: op.forexOptionId,
      forexOptionName: op.forexOptionName,
      direction: op.direction,
      stakeUsd: op.stakeUsd,
      entryPrice: op.entryPrice,
      exitPrice,
      pnlUsd: roundedPnl,
      pnl: roundedPnl,
      outcome: roundedPnl >= 0 ? 'win' : 'loss',
      exitReason,
      activeIntelligences: op.activeIntelligences,
      accountMode: op.accountMode,
      isRealDerivContract: op.isRealDerivContract,
      contractId: op.contractId,
      entryAt: op.entryAt,
      exitAt,
      timestamp: exitAt,
    };

    const data = store.get();
    data.operations = [record, ...data.operations].slice(0, 120);
    store.save();

    if (op.isRealDerivContract) {
      derivClient.refreshAccountsAndBalances(false).catch(() => {});
    }

    this.listeners['operation:updated']?.(null);
    this.listeners['operation:closed']?.(record);
    return record;
  }
}

export const forexRobotEngine = new ForexRobotEngine();
