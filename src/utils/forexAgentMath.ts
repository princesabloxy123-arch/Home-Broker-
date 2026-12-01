import {
  ActiveForexOperation,
  AgentConsensusTelemetry,
  AgentIntelligenceSpec,
  AgentIntelligenceStatus,
  CandlePoint,
  ForexOptionId,
  ForexOptionSpec,
  ForexRobotConfig,
  IntelligenceId,
  TickPoint,
} from '../types/trading';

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

export const ALL_INTELLIGENCE_IDS: IntelligenceId[] = AGENT_INTELLIGENCES.map((i) => i.id);

export function getForexOptionSpec(id: ForexOptionId): ForexOptionSpec {
  return FOREX_OPTIONS.find((o) => o.id === id) || FOREX_OPTIONS[0];
}

function computeEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function evaluateForexAgent(params: {
  cfg: ForexRobotConfig;
  ticks: TickPoint[];
  candles: CandlePoint[];
  activeOperation: ActiveForexOperation | null;
  latestPrice: number;
}): AgentConsensusTelemetry {
  const { cfg, ticks, candles, activeOperation, latestPrice } = params;
  const spec = getForexOptionSpec(cfg.forexOptionId);
  const enabledSet = new Set<IntelligenceId>(cfg.activeIntelligenceIds);

  const quotes = ticks.slice(-30).map((t) => t.quote);
  const recentTicks = ticks.slice(-10);
  const lastPrice = quotes[quotes.length - 1] || latestPrice || 0;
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
        if (activeOperation) {
          if (activeOperation.pnlUsd < -activeOperation.stopLossUsd * 0.7) {
            signal = activeOperation.direction === 'CALL' ? 'PUT' : 'CALL';
            confidencePct = 90;
            reason = 'Alerta de proteção próximo ao limite de Stop';
          } else {
            signal = activeOperation.direction;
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
        if (activeOperation) {
          signal = activeOperation.direction;
          confidencePct = activeOperation.pnlUsd >= 0 ? 88 : 60;
          reason =
            activeOperation.trailingFloorUsd !== null
              ? `Trailing ativo travando WIN mínimo de +$${activeOperation.trailingFloorUsd.toFixed(2)}`
              : `Monitorando alvo +$${activeOperation.takeProfitUsd.toFixed(2)}`;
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
    const minVotesNeeded =
      cfg.forexOptionId === 'scalping_pip' ? 2 : Math.max(2, Math.ceil(activeOnly.length * 0.4));
    if (callVotes >= minVotesNeeded && callVotes > putVotes) {
      consensusSignal = 'CALL';
      consensusStrengthPct = Math.min(99, Math.round(weightedCall / callVotes));
    } else if (putVotes >= minVotesNeeded && putVotes > callVotes) {
      consensusSignal = 'PUT';
      consensusStrengthPct = Math.min(99, Math.round(weightedPut / putVotes));
    } else {
      consensusStrengthPct = Math.round(
        (Math.max(callVotes, putVotes) / Math.max(1, activeOnly.length)) * 100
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

  return {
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
