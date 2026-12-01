import {
  ActiveForexOperation,
  AgentConsensusTelemetry,
  AgentIntelligenceSpec,
  AgentIntelligenceStatus,
  CandlePoint,
  ForexOptionId,
  ForexOptionSpec,
  IntelligenceId,
  TickPoint,
  TradeOperationRecord,
} from '../src/types/trading.ts';
import { derivClient } from './derivClient.ts';
import { store } from './store.ts';

export const FOREX_OPTIONS: ForexOptionSpec[] = [
  {
    id: 'scalping_pip',
    name: 'Scalping Pip Rápido',
    tagline: 'Ganhos curtos de alta frequência',
    description:
      'Captura micro-impulsos consecutivos com saída ágil ao atingir o alvo de pips positivos.',
    defaultTakeProfitPct: 10,
    defaultStopLossPct: 8,
    defaultDurationTicks: 6,
    recommendedIntelligences: ['valkyrie_flow', 'nexus_volatility', 'apex_exit', 'aegis_risk'],
  },
  {
    id: 'trend_breakout',
    name: 'Tendência Macro & Rompimento',
    tagline: 'Acompanha rompimento direcional forte',
    description:
      'Opera a favor da quebra de máxima ou mínima do canal quando tendência e fluxo alinham.',
    defaultTakeProfitPct: 18,
    defaultStopLossPct: 12,
    defaultDurationTicks: 10,
    recommendedIntelligences: ['sentinel_trend', 'atlas_breakout', 'chronos_candle', 'aegis_risk'],
  },
  {
    id: 'london_ny_reversal',
    name: 'Reversão Londres / Nova York',
    tagline: 'Retorno após esticamento extremo',
    description:
      'Identifica exaustão de movimento e entra na virada de fluxo com proteção anti-loss imediata.',
    defaultTakeProfitPct: 14,
    defaultStopLossPct: 9,
    defaultDurationTicks: 8,
    recommendedIntelligences: ['chronos_candle', 'orion_pullback', 'aegis_risk', 'apex_exit'],
  },
  {
    id: 'ema_pullback',
    name: 'Pullback de Média Móvel (EMA)',
    tagline: 'Entrada na retomada da tendência',
    description:
      'Aguarda um recuo curto até a EMA rápida e dispara na continuação do movimento dominante.',
    defaultTakeProfitPct: 15,
    defaultStopLossPct: 10,
    defaultDurationTicks: 9,
    recommendedIntelligences: ['sentinel_trend', 'orion_pullback', 'valkyrie_flow', 'apex_exit'],
  },
  {
    id: 'volatility_breakout',
    name: 'Breakout de Sessão & Volatilidade',
    tagline: 'Explosão de liquidez e amplitude',
    description:
      'Filtra mercados laterais e só autoriza operação quando a expansão de preço acelera.',
    defaultTakeProfitPct: 20,
    defaultStopLossPct: 12,
    defaultDurationTicks: 8,
    recommendedIntelligences: ['nexus_volatility', 'atlas_breakout', 'valkyrie_flow', 'aegis_risk'],
  },
  {
    id: 'smart_trailing',
    name: 'Trailing Stop Inteligente (WIN)',
    tagline: 'Trava o lucro progressivamente',
    description:
      'Sobe o piso de saída conforme o lucro avança para garantir fechamento positivo em viradas.',
    defaultTakeProfitPct: 22,
    defaultStopLossPct: 9,
    defaultDurationTicks: 10,
    recommendedIntelligences: ['sentinel_trend', 'aegis_risk', 'apex_exit', 'chronos_candle'],
  },
];

export const AGENT_INTELLIGENCES: AgentIntelligenceSpec[] = [
  {
    id: 'sentinel_trend',
    name: 'Sentinel Trend',
    role: 'Tendência Macro (EMA 5/14)',
    description: 'Lê a inclinação entre média rápida e média lenta para validar direção dominante.',
  },
  {
    id: 'valkyrie_flow',
    name: 'Valkyrie Flow',
    role: 'Fluxo de Liquidez',
    description: 'Mede a sequência de pressão compradora ou vendedora nos últimos ticks.',
  },
  {
    id: 'chronos_candle',
    name: 'Chronos Candle',
    role: 'Leitura de Velas',
    description: 'Analisa corpo, força de fechamento e rejeição de pavios nos candles recentes.',
  },
  {
    id: 'aegis_risk',
    name: 'Aegis Risk',
    role: 'Escudo Anti-Loss',
    description: 'Monitora rebaixamento em tempo real e aciona stop de proteção na operação.',
  },
  {
    id: 'atlas_breakout',
    name: 'Atlas Breakout',
    role: 'Rompimento de Canal',
    description: 'Detecta quebra de máxima ou mínima dos últimos 8 ticks com aceleração.',
  },
  {
    id: 'orion_pullback',
    name: 'Orion Pullback',
    role: 'Correção & Retomada',
    description: 'Identifica recuos curtos saudáveis para entrada em ponto descontado.',
  },
  {
    id: 'nexus_volatility',
    name: 'Nexus Volatility',
    role: 'Filtro de Volatilidade',
    description: 'Bloqueia mercado travado e valida se há amplitude suficiente para ganho.',
  },
  {
    id: 'apex_exit',
    name: 'Apex Exit',
    role: 'Realização & Trailing WIN',
    description: 'Calcula o ponto ideal de saída no lucro e ativa trailing stop acima do alvo parcial.',
  },
];

type EngineEventMap = {
  'operation:opened': (op: ActiveForexOperation) => void;
  'operation:updated': (op: ActiveForexOperation | null) => void;
  'operation:closed': (record: TradeOperationRecord) => void;
  'telemetry:update': (telemetry: AgentConsensusTelemetry) => void;
};

function computeEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

class ForexRobotEngine {
  private activeOperation: ActiveForexOperation | null = null;
  private listeners: Partial<EngineEventMap> = {};
  private lastTradeClosedAt = 0;
  private isOpening = false;
  private isClosing = false;
  private latestPrice = 0;
  private telemetry: AgentConsensusTelemetry;

  constructor() {
    this.telemetry = this.buildInitialTelemetry();
  }

  public on<K extends keyof EngineEventMap>(event: K, cb: EngineEventMap[K]): void {
    this.listeners[event] = cb;
  }

  public getForexOptions(): ForexOptionSpec[] {
    return FOREX_OPTIONS;
  }

  public getOptionSpec(id: ForexOptionId): ForexOptionSpec {
    return FOREX_OPTIONS.find((o) => o.id === id) || FOREX_OPTIONS[0];
  }

  public getActiveOperation(): ActiveForexOperation | null {
    return this.activeOperation;
  }

  public getTelemetry(): AgentConsensusTelemetry {
    return this.telemetry;
  }

  private buildInitialTelemetry(): AgentConsensusTelemetry {
    const cfg = store.get().robotConfig;
    const spec = this.getOptionSpec(cfg.forexOptionId);
    const enabledSet = new Set(cfg.activeIntelligenceIds);
    return {
      forexOptionId: spec.id,
      forexOptionName: spec.name,
      consensusSignal: 'AGUARDANDO',
      consensusStrengthPct: 0,
      enabledCount: enabledSet.size,
      callVotes: 0,
      putVotes: 0,
      neutralVotes: enabledSet.size,
      emaFast: 0,
      emaSlow: 0,
      channelHigh: 0,
      channelLow: 0,
      volatilityPipSpan: 0,
      lastDecisionNote: 'Aguardando fluxo de ticks para análise do agente.',
      intelligences: AGENT_INTELLIGENCES.map((specItem) => ({
        ...specItem,
        enabled: enabledSet.has(specItem.id),
        signal: 'NEUTRAL',
        confidencePct: 50,
        reason: 'Aguardando dados de mercado',
      })),
    };
  }

  public refreshTelemetry(): AgentConsensusTelemetry {
    const ticks = derivClient.getTicks();
    const candles = derivClient.getCandles();
    this.evaluateAgent(ticks, candles);
    this.listeners['telemetry:update']?.(this.telemetry);
    return this.telemetry;
  }

  public onTick(tick: TickPoint, ticks: TickPoint[], candles: CandlePoint[]): void {
    this.latestPrice = tick.quote;
    this.evaluateAgent(ticks, candles);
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
        op.pnlUsd >= 0 ? 'Saída liquidada na Deriv (WIN)' : 'Saída liquidada na Deriv (Stop/Expiração)'
      );
      return;
    }

    void this.evaluateExitConditions(op);
  }

  private evaluateAgent(ticks: TickPoint[], candles: CandlePoint[]): void {
    const cfg = store.get().robotConfig;
    const spec = this.getOptionSpec(cfg.forexOptionId);
    const enabledSet = new Set<IntelligenceId>(cfg.activeIntelligenceIds);

    const quotes = ticks.slice(-30).map((t) => t.quote);
    const recentTicks = ticks.slice(-10);
    const lastPrice = quotes[quotes.length - 1] || this.latestPrice || 0;
    const emaFast = computeEma(quotes.slice(-15), 5);
    const emaSlow = computeEma(quotes, 14);
    const channelSlice = quotes.slice(-9, -1);
    const channelHigh = channelSlice.length > 0 ? Math.max(...channelSlice) : lastPrice;
    const channelLow = channelSlice.length > 0 ? Math.min(...channelSlice) : lastPrice;
    const span = Math.max(0, channelHigh - channelLow);
    const relEmaDiffPct = emaSlow > 0 ? ((emaFast - emaSlow) / emaSlow) * 100 : 0;

    let upPulses = 0;
    let downPulses = 0;
    for (const t of recentTicks.slice(-5)) {
      if (t.pulseDir === 1) upPulses += 1;
      if (t.pulseDir === -1) downPulses += 1;
    }

    const lastCandle = candles[candles.length - 1];
    const prevCandle = candles[candles.length - 2];

    const statuses: AgentIntelligenceStatus[] = AGENT_INTELLIGENCES.map((item) => {
      const enabled = enabledSet.has(item.id);
      let signal: 'CALL' | 'PUT' | 'NEUTRAL' = 'NEUTRAL';
      let confidencePct = 52;
      let reason = 'Analisando microestrutura';

      if (quotes.length < 4) {
        return { ...item, enabled, signal, confidencePct: 45, reason: 'Coletando histórico mínimo' };
      }

      switch (item.id) {
        case 'sentinel_trend': {
          if (relEmaDiffPct > 0.002) {
            signal = 'CALL';
            confidencePct = Math.min(96, Math.round(62 + Math.abs(relEmaDiffPct) * 600));
            reason = `EMA5 acima da EMA14 (+${relEmaDiffPct.toFixed(4)}%)`;
          } else if (relEmaDiffPct < -0.002) {
            signal = 'PUT';
            confidencePct = Math.min(96, Math.round(62 + Math.abs(relEmaDiffPct) * 600));
            reason = `EMA5 abaixo da EMA14 (${relEmaDiffPct.toFixed(4)}%)`;
          } else {
            reason = 'Médias alinhadas em equilíbrio';
          }
          break;
        }
        case 'valkyrie_flow': {
          if (upPulses >= 3 && upPulses > downPulses) {
            signal = 'CALL';
            confidencePct = 60 + upPulses * 7;
            reason = `Fluxo comprador dominante (${upPulses}/5 ticks)`;
          } else if (downPulses >= 3 && downPulses > upPulses) {
            signal = 'PUT';
            confidencePct = 60 + downPulses * 7;
            reason = `Fluxo vendedor dominante (${downPulses}/5 ticks)`;
          } else {
            reason = `Fluxo misto (${upPulses} alta / ${downPulses} baixa)`;
          }
          break;
        }
        case 'chronos_candle': {
          if (lastCandle) {
            const body = lastCandle.close - lastCandle.open;
            const range = Math.max(1e-8, lastCandle.high - lastCandle.low);
            const ratio = body / range;
            if (ratio > 0.25) {
              signal = 'CALL';
              confidencePct = Math.min(92, Math.round(60 + ratio * 35));
              reason = 'Vela atual com força compradora de fechamento';
            } else if (ratio < -0.25) {
              signal = 'PUT';
              confidencePct = Math.min(92, Math.round(60 + Math.abs(ratio) * 35));
              reason = 'Vela atual com pressão vendedora predominante';
            } else if (prevCandle && lastCandle.close > prevCandle.high) {
              signal = 'CALL';
              confidencePct = 74;
              reason = 'Superação da máxima da vela anterior';
            } else {
              reason = 'Vela em consolidação / pavio equilibrado';
            }
          }
          break;
        }
        case 'aegis_risk': {
          if (this.activeOperation) {
            const op = this.activeOperation;
            if (op.pnlUsd < -op.stopLossUsd * 0.7) {
              signal = op.direction === 'CALL' ? 'PUT' : 'CALL';
              confidencePct = 90;
              reason = 'Alerta de proteção próximo ao limite de Stop';
            } else {
              signal = op.direction;
              confidencePct = 78;
              reason = 'Risco controlado dentro da faixa protegida';
            }
          } else {
            signal = relEmaDiffPct >= 0 ? 'CALL' : 'PUT';
            confidencePct = 66;
            reason = 'Escudo armado para limitar stop na entrada';
          }
          break;
        }
        case 'atlas_breakout': {
          if (lastPrice > channelHigh && channelHigh > 0) {
            signal = 'CALL';
            confidencePct = 86;
            reason = 'Rompimento de máxima do canal (8 ticks)';
          } else if (lastPrice < channelLow && channelLow > 0) {
            signal = 'PUT';
            confidencePct = 86;
            reason = 'Rompimento de mínima do canal (8 ticks)';
          } else {
            reason = 'Preço trabalhando dentro do canal recente';
          }
          break;
        }
        case 'orion_pullback': {
          if (relEmaDiffPct > 0.001 && lastPrice <= emaFast && lastPrice >= emaSlow) {
            signal = 'CALL';
            confidencePct = 81;
            reason = 'Pullback na zona de compra da tendência de alta';
          } else if (relEmaDiffPct < -0.001 && lastPrice >= emaFast && lastPrice <= emaSlow) {
            signal = 'PUT';
            confidencePct = 81;
            reason = 'Pullback na zona de venda da tendência de baixa';
          } else if (cfg.forexOptionId === 'london_ny_reversal' && span > 0) {
            const posInRange = (lastPrice - channelLow) / span;
            if (posInRange >= 0.92 && downPulses >= 1) {
              signal = 'PUT';
              confidencePct = 76;
              reason = 'Exaustão no topo do canal (reversão)';
            } else if (posInRange <= 0.08 && upPulses >= 1) {
              signal = 'CALL';
              confidencePct = 76;
              reason = 'Exaustão no fundo do canal (reversão)';
            } else {
              reason = 'Aguardando toque de correção na média';
            }
          } else {
            reason = 'Sem recuo limpo no momento';
          }
          break;
        }
        case 'nexus_volatility': {
          const avgPrice = emaSlow || lastPrice || 1;
          const volPct = (span / avgPrice) * 100;
          if (volPct >= 0.004) {
            signal = upPulses >= downPulses ? 'CALL' : 'PUT';
            confidencePct = Math.min(90, Math.round(62 + volPct * 500));
            reason = `Amplitude ativa (${volPct.toFixed(4)}%) favorável`;
          } else {
            signal = 'NEUTRAL';
            confidencePct = 48;
            reason = `Mercado estreito (${volPct.toFixed(4)}%) — filtro cauteloso`;
          }
          break;
        }
        case 'apex_exit': {
          if (this.activeOperation) {
            const op = this.activeOperation;
            signal = op.direction;
            confidencePct = op.pnlUsd >= 0 ? 88 : 60;
            reason =
              op.trailingFloorUsd !== null
                ? `Trailing ativo travando WIN mínimo de +$${op.trailingFloorUsd.toFixed(2)}`
                : `Monitorando alvo +$${op.takeProfitUsd.toFixed(2)}`;
          } else {
            signal = relEmaDiffPct > 0 ? 'CALL' : relEmaDiffPct < 0 ? 'PUT' : 'NEUTRAL';
            confidencePct = 68;
            reason = 'Pronto para gerenciar saída parcial ou em alvo WIN';
          }
          break;
        }
      }

      return {
        ...item,
        enabled,
        signal,
        confidencePct,
        reason,
      };
    });

    const activeOnly = statuses.filter((s) => s.enabled);
    let callVotes = 0;
    let putVotes = 0;
    let neutralVotes = 0;
    let weightedCall = 0;
    let weightedPut = 0;

    for (const st of activeOnly) {
      if (st.signal === 'CALL') {
        callVotes += 1;
        weightedCall += st.confidencePct;
      } else if (st.signal === 'PUT') {
        putVotes += 1;
        weightedPut += st.confidencePct;
      } else {
        neutralVotes += 1;
      }
    }

    let consensusSignal: 'CALL' | 'PUT' | 'AGUARDANDO' = 'AGUARDANDO';
    let consensusStrengthPct = 0;

    if (activeOnly.length > 0) {
      const minVotesNeeded = cfg.forexOptionId === 'scalping_pip' ? 2 : Math.max(2, Math.ceil(activeOnly.length * 0.4));
      if (callVotes >= minVotesNeeded && callVotes > putVotes) {
        consensusSignal = 'CALL';
        consensusStrengthPct = Math.min(99, Math.round(weightedCall / callVotes));
      } else if (putVotes >= minVotesNeeded && putVotes > callVotes) {
        consensusSignal = 'PUT';
        consensusStrengthPct = Math.min(99, Math.round(weightedPut / putVotes));
      } else {
        consensusStrengthPct = Math.round(
          ((Math.max(callVotes, putVotes) / Math.max(1, activeOnly.length)) * 100)
        );
      }
    }

    const lastDecisionNote =
      activeOnly.length === 0
        ? 'Ative ao menos 1 inteligência no agente para liberar operações automáticas.'
        : consensusSignal === 'AGUARDANDO'
        ? `${spec.name}: ${callVotes} CALL · ${putVotes} PUT · ${neutralVotes} Neutras (aguardando consenso).`
        : `${spec.name}: Consenso ${consensusSignal} (${consensusStrengthPct}%) com ${
            consensusSignal === 'CALL' ? callVotes : putVotes
          }/${activeOnly.length} inteligências alinhadas.`;

    this.telemetry = {
      forexOptionId: spec.id,
      forexOptionName: spec.name,
      consensusSignal,
      consensusStrengthPct,
      enabledCount: activeOnly.length,
      callVotes,
      putVotes,
      neutralVotes,
      emaFast: Number(emaFast.toFixed(6)),
      emaSlow: Number(emaSlow.toFixed(6)),
      channelHigh: Number(channelHigh.toFixed(6)),
      channelLow: Number(channelLow.toFixed(6)),
      volatilityPipSpan: Number(span.toFixed(6)),
      lastDecisionNote,
      intelligences: statuses,
    };
  }

  private async tryAutoEntry(): Promise<void> {
    if (this.isOpening || this.activeOperation) return;
    if (Date.now() - this.lastTradeClosedAt < 3500) return;

    const cfg = store.get().robotConfig;
    if (!cfg.autoRunning) return;
    if (this.telemetry.enabledCount === 0) return;
    if (this.telemetry.consensusSignal === 'AGUARDANDO') return;

    // Require Nexus Volatility approval if enabled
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
      const spec = this.getOptionSpec(cfg.forexOptionId);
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
