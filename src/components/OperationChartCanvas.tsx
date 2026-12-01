import React, { useEffect, useMemo, useRef } from 'react';
import {
  ActiveForexOperation,
  AgentConsensusTelemetry,
  CandlePoint,
  TickPoint,
  TradeOperationRecord,
} from '../types/trading';
import { BellRing } from 'lucide-react';

interface OperationChartCanvasProps {
  candles: CandlePoint[];
  ticks: TickPoint[];
  activeOperation: ActiveForexOperation | null;
  operations: TradeOperationRecord[];
  telemetry: AgentConsensusTelemetry;
  symbol: string;
  lastClosedNotice?: TradeOperationRecord | null;
}

function formatP(p: number): string {
  if (!Number.isFinite(p) || p === 0) return '—';
  return p.toFixed(p > 100 ? 2 : p > 10 ? 3 : 5);
}

export interface ExitAlertState {
  phase: 'approaching' | 'exited' | 'none';
  tone: 'emerald' | 'rose' | 'amber';
  title: string;
  detail: string;
}

export function getExitAlertState(
  activeOperation: ActiveForexOperation | null,
  lastClosedNotice: TradeOperationRecord | null | undefined,
  nowMs: number
): ExitAlertState {
  if (activeOperation) {
    const tpRatio =
      activeOperation.takeProfitUsd > 0
        ? activeOperation.pnlUsd / activeOperation.takeProfitUsd
        : 0;
    const slRatio =
      activeOperation.stopLossUsd > 0
        ? -activeOperation.pnlUsd / activeOperation.stopLossUsd
        : 0;
    const ticksRemaining = Math.max(
      0,
      activeOperation.durationTicks - activeOperation.ticksElapsed
    );
    const sideLabel = activeOperation.direction === 'CALL' ? 'COMPRA' : 'VENDA';

    if (activeOperation.trailingFloorUsd !== null) {
      return {
        phase: 'approaching',
        tone: 'emerald',
        title: `Vai sair em breve (${sideLabel}) — Trailing WIN ativo`,
        detail: `Lucro travado em +$${activeOperation.trailingFloorUsd.toFixed(2)} (Atual: ${activeOperation.pnlUsd >= 0 ? '+' : '-'}$${Math.abs(activeOperation.pnlUsd).toFixed(2)})`,
      };
    }
    if (tpRatio >= 0.7) {
      return {
        phase: 'approaching',
        tone: 'emerald',
        title: `Vai sair no WIN (${sideLabel}) — Alvo próximo`,
        detail: `${Math.min(99, Math.round(tpRatio * 100))}% do Take Profit atingido (+$${activeOperation.pnlUsd.toFixed(2)} / +$${activeOperation.takeProfitUsd.toFixed(2)})`,
      };
    }
    if (slRatio >= 0.7) {
      return {
        phase: 'approaching',
        tone: 'rose',
        title: `Alerta de Saída (${sideLabel}) — Próximo ao Stop`,
        detail: `Proteção Aegis monitorando saída (-$${Math.abs(activeOperation.pnlUsd).toFixed(2)} / -$${activeOperation.stopLossUsd.toFixed(2)})`,
      };
    }
    if (!activeOperation.isRealDerivContract && ticksRemaining <= 2) {
      return {
        phase: 'approaching',
        tone: 'amber',
        title: `Vai sair na ordem de ${sideLabel} em ${ticksRemaining} tick(s)`,
        detail: `Entrada ${formatP(activeOperation.entryPrice)} → Atual ${formatP(activeOperation.currentPrice)}`,
      };
    }
  }

  if (lastClosedNotice) {
    const ageMs = nowMs - (lastClosedNotice.exitAt || lastClosedNotice.timestamp);
    if (ageMs <= 30000) {
      const sideLabel = lastClosedNotice.direction === 'CALL' ? 'COMPRA' : 'VENDA';
      const isWin = lastClosedNotice.outcome === 'win';
      return {
        phase: 'exited',
        tone: isWin ? 'emerald' : 'rose',
        title: `Saída Executada na ${sideLabel} (${isWin ? 'WIN' : 'LOSS'})`,
        detail: `Entrou ${formatP(lastClosedNotice.entryPrice)} → Saiu ${formatP(lastClosedNotice.exitPrice)} · ${isWin ? '+' : '-'}$${Math.abs(lastClosedNotice.pnlUsd).toFixed(2)}`,
      };
    }
  }

  return { phase: 'none', tone: 'amber', title: '', detail: '' };
}

export const OperationChartCanvas: React.FC<OperationChartCanvasProps> = ({
  candles,
  ticks,
  activeOperation,
  operations,
  telemetry,
  symbol,
  lastClosedNotice,
}) => {
  const candleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const candleBoxRef = useRef<HTMLDivElement | null>(null);
  const lineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lineBoxRef = useRef<HTMLDivElement | null>(null);

  const latestRef = useRef({
    candles,
    ticks,
    activeOperation,
    operations,
    telemetry,
    symbol,
    lastClosedNotice,
  });
  latestRef.current = {
    candles,
    ticks,
    activeOperation,
    operations,
    telemetry,
    symbol,
    lastClosedNotice,
  };

  const exitAlert = useMemo(
    () => getExitAlertState(activeOperation, lastClosedNotice, Date.now()),
    [activeOperation, lastClosedNotice, ticks.length]
  );

  const entryLight = useMemo(() => {
    if (activeOperation) {
      const isCall = activeOperation.direction === 'CALL';
      return {
        mode: 'active' as const,
        color: isCall ? 'emerald' : 'rose',
        label: `ENTROU EM ${isCall ? 'COMPRA (CALL)' : 'VENDA (PUT)'} @ ${formatP(activeOperation.entryPrice)}`,
      };
    }
    if (telemetry.consensusSignal === 'CALL') {
      return {
        mode: 'ready' as const,
        color: 'emerald',
        label: `LUZ DE ENTRADA: VAI ENTRAR EM COMPRA (${telemetry.consensusStrengthPct}%)`,
      };
    }
    if (telemetry.consensusSignal === 'PUT') {
      return {
        mode: 'ready' as const,
        color: 'rose',
        label: `LUZ DE ENTRADA: VAI ENTRAR EM VENDA (${telemetry.consensusStrengthPct}%)`,
      };
    }
    return {
      mode: 'idle' as const,
      color: 'slate',
      label: 'LUZ DE ENTRADA: ANALISANDO PRÓXIMA ENTRADA...',
    };
  }, [activeOperation, telemetry.consensusSignal, telemetry.consensusStrengthPct]);

  // Gráfico 1: Candles Deriv (1m) + Linhas horizontais de Entrada, Alvo WIN e Saída
  const drawCandleChart = () => {
    const canvas = candleCanvasRef.current;
    const container = candleBoxRef.current;
    if (!canvas || !container) return;

    const {
      candles: cData,
      ticks: tData,
      activeOperation: op,
      operations: opsData,
      telemetry: tel,
      symbol: sym,
      lastClosedNotice: closedNotice,
    } = latestRef.current;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0D131F';
    ctx.fillRect(0, 0, width, height);

    const padLeft = 14;
    const padRight = 78;
    const padTop = 18;
    const padBottom = 22;
    const plotW = Math.max(100, width - padLeft - padRight);
    const plotH = Math.max(80, height - padTop - padBottom);

    const recentCandles = cData.slice(-45);
    const lastTick = tData[tData.length - 1];
    const recentClosed =
      closedNotice && closedNotice.symbol === sym
        ? closedNotice
        : opsData.find((o) => o.symbol === sym && o.exitPrice > 0) || null;

    if (recentCandles.length === 0 && !lastTick) {
      ctx.fillStyle = '#64748B';
      ctx.font = '12px "DM Sans", sans-serif';
      ctx.fillText(`Conectando feed Deriv (Gráfico 1 — Candles) para ${sym}...`, 20, height / 2);
      return;
    }

    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of recentCandles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    if (lastTick) {
      minP = Math.min(minP, lastTick.quote);
      maxP = Math.max(maxP, lastTick.quote);
    }
    if (op) {
      minP = Math.min(minP, op.entryPrice, op.currentPrice);
      maxP = Math.max(maxP, op.entryPrice, op.currentPrice);
    }
    if (recentClosed && Date.now() - (recentClosed.exitAt || recentClosed.timestamp) <= 45000) {
      minP = Math.min(minP, recentClosed.entryPrice, recentClosed.exitPrice);
      maxP = Math.max(maxP, recentClosed.entryPrice, recentClosed.exitPrice);
    }
    if (tel.channelHigh > 0 && tel.channelLow > 0) {
      minP = Math.min(minP, tel.channelLow);
      maxP = Math.max(maxP, tel.channelHigh);
    }

    const span = Math.max(maxP - minP, 0.0002);
    minP -= span * 0.14;
    maxP += span * 0.14;
    const totalSpan = maxP - minP;
    const priceToY = (p: number) => padTop + ((maxP - p) / totalSpan) * plotH;

    // Grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    for (let i = 0; i <= 4; i++) {
      const y = padTop + (plotH / 4) * i;
      const pVal = maxP - (totalSpan / 4) * i;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.fillStyle = '#64748B';
      ctx.fillText(formatP(pVal), width - padRight + 6, y + 3.5);
    }

    // Channel corridor
    if (tel.channelHigh > 0 && tel.channelLow > 0) {
      const yHigh = priceToY(tel.channelHigh);
      const yLow = priceToY(tel.channelLow);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.04)';
      ctx.fillRect(padLeft, yHigh, plotW, Math.max(2, yLow - yHigh));
    }

    // Candlesticks
    if (recentCandles.length > 0) {
      const slotW = plotW / recentCandles.length;
      const bodyW = Math.max(3, Math.min(10, slotW * 0.62));
      recentCandles.forEach((c, idx) => {
        const cx = padLeft + idx * slotW + slotW / 2;
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const bullish = c.close >= c.open;
        const color = bullish ? '#10B981' : '#EF4444';

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx, yHigh);
        ctx.lineTo(cx, yLow);
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.fillRect(cx - bodyW / 2, Math.min(yOpen, yClose), bodyW, Math.max(2, Math.abs(yClose - yOpen)));
      });
    }

    // Current price line passing across Gráfico 1
    if (lastTick) {
      const ly = priceToY(lastTick.quote);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, ly);
      ctx.lineTo(width - padRight, ly);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#0EA5E9';
      ctx.fillRect(width - padRight + 2, ly - 8.5, padRight - 4, 17);
      ctx.fillStyle = '#082F49';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(formatP(lastTick.quote), width - padRight + 5, ly + 3.5);
    }

    // Entry horizontal line passing across Gráfico 1
    if (op) {
      const entryY = priceToY(op.entryPrice);
      const isCall = op.direction === 'CALL';
      ctx.strokeStyle = isCall ? '#10B981' : '#EF4444';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, entryY);
      ctx.lineTo(width - padRight, entryY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isCall ? '#34D399' : '#FB7185';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(
        `LINHA ENTRADA ${isCall ? 'COMPRA' : 'VENDA'} @ ${formatP(op.entryPrice)}`,
        padLeft + 6,
        Math.max(padTop + 11, entryY - 5)
      );
    } else if (recentClosed && Date.now() - (recentClosed.exitAt || recentClosed.timestamp) <= 45000) {
      const entryY = priceToY(recentClosed.entryPrice);
      const exitY = priceToY(recentClosed.exitPrice);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, entryY);
      ctx.lineTo(width - padRight, entryY);
      ctx.stroke();

      ctx.strokeStyle = recentClosed.outcome === 'win' ? '#10B981' : '#EF4444';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(padLeft, exitY);
      ctx.lineTo(width - padRight, exitY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = recentClosed.outcome === 'win' ? '#34D399' : '#FB7185';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(
        `SAÍDA (${recentClosed.outcome.toUpperCase()}) @ ${formatP(recentClosed.exitPrice)}`,
        padLeft + 6,
        Math.max(padTop + 11, exitY - 5)
      );
    }

    ctx.fillStyle = '#64748B';
    ctx.font = '10px "DM Sans", sans-serif';
    ctx.fillText('Gráfico 1 · Candles Deriv (1m) com Linha de Entrada/Saída', padLeft, height - 6);
  };

  // Gráfico 2: Gráfico de Linha em Tempo Real com Linha de Entrada → Saída e Luz de Entrada
  const drawLineChart = () => {
    const canvas = lineCanvasRef.current;
    const container = lineBoxRef.current;
    if (!canvas || !container) return;

    const {
      ticks: tData,
      activeOperation: op,
      operations: opsData,
      telemetry: tel,
      symbol: sym,
      lastClosedNotice: closedNotice,
    } = latestRef.current;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#090E17';
    ctx.fillRect(0, 0, width, height);

    const padLeft = 14;
    const padRight = 78;
    const padTop = 20;
    const padBottom = 24;
    const plotW = Math.max(100, width - padLeft - padRight);
    const plotH = Math.max(80, height - padTop - padBottom);

    const recentTicks = tData.slice(-65);
    if (recentTicks.length < 2) {
      ctx.fillStyle = '#64748B';
      ctx.font = '12px "DM Sans", sans-serif';
      ctx.fillText(`Aguardando ticks em linha para ${sym}...`, 20, height / 2);
      return;
    }

    const recentClosed =
      closedNotice && closedNotice.symbol === sym
        ? closedNotice
        : opsData.find((o) => o.symbol === sym && o.exitPrice > 0) || null;

    let minP = Infinity;
    let maxP = -Infinity;
    for (const t of recentTicks) {
      if (t.quote < minP) minP = t.quote;
      if (t.quote > maxP) maxP = t.quote;
    }
    if (op) {
      minP = Math.min(minP, op.entryPrice, op.currentPrice);
      maxP = Math.max(maxP, op.entryPrice, op.currentPrice);
    }
    if (recentClosed && Date.now() - (recentClosed.exitAt || recentClosed.timestamp) <= 60000) {
      minP = Math.min(minP, recentClosed.entryPrice, recentClosed.exitPrice);
      maxP = Math.max(maxP, recentClosed.entryPrice, recentClosed.exitPrice);
    }

    const span = Math.max(maxP - minP, 0.00015);
    minP -= span * 0.18;
    maxP += span * 0.18;
    const totalSpan = maxP - minP;

    const priceToY = (p: number) => padTop + ((maxP - p) / totalSpan) * plotH;
    const indexToX = (idx: number) =>
      padLeft + (idx / Math.max(1, recentTicks.length - 1)) * plotW;

    const findClosestTickIdx = (epochSec: number): number => {
      let bestIdx = recentTicks.length - 1;
      let bestDiff = Infinity;
      for (let i = 0; i < recentTicks.length; i++) {
        const diff = Math.abs(recentTicks[i].epoch - epochSec);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      return bestIdx;
    };

    // Grid + Price axis
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    for (let i = 0; i <= 3; i++) {
      const y = padTop + (plotH / 3) * i;
      const pVal = maxP - (totalSpan / 3) * i;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.fillText(formatP(pVal), width - padRight + 6, y + 3.5);
    }

    // Area fill under the line
    ctx.beginPath();
    recentTicks.forEach((t, idx) => {
      const x = indexToX(idx);
      const y = priceToY(t.quote);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(indexToX(recentTicks.length - 1), padTop + plotH);
    ctx.lineTo(indexToX(0), padTop + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Real-time continuous line
    ctx.beginPath();
    recentTicks.forEach((t, idx) => {
      const x = indexToX(idx);
      const y = priceToY(t.quote);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2;
    ctx.stroke();

    const firstEpoch = recentTicks[0].epoch;
    const lastEpoch = recentTicks[recentTicks.length - 1].epoch;

    // Closed operations: draw horizontal Entry & Exit lines + direct connecting line Entrada -> Saída
    const visibleClosed = opsData
      .filter((o) => o.symbol === sym && o.exitPrice > 0)
      .slice(0, 6);

    for (let k = 0; k < visibleClosed.length; k++) {
      const item = visibleClosed[k];
      const exitEpoch = Math.floor((item.exitAt || item.timestamp) / 1000);
      const entryEpoch = Math.floor((item.entryAt || item.exitAt || item.timestamp) / 1000);
      if (exitEpoch < firstEpoch - 5) continue;

      const entryIdx = entryEpoch < firstEpoch ? 0 : findClosestTickIdx(entryEpoch);
      const exitIdx = Math.max(entryIdx, findClosestTickIdx(exitEpoch));
      const x1 = indexToX(entryIdx);
      const y1 = priceToY(item.entryPrice);
      const x2 = indexToX(exitIdx);
      const y2 = priceToY(item.exitPrice);
      const isWin = item.outcome === 'win';
      const lineColor = isWin ? '#10B981' : '#EF4444';

      // Most recent closed trade gets full-width Entry & Exit horizontal lines passing across Gráfico 2
      if (k === 0 && !op) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padLeft, y1);
        ctx.lineTo(width - padRight, y1);
        ctx.stroke();

        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(padLeft, y2);
        ctx.lineTo(width - padRight, y2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Direct trajectory line connecting Entry -> Exit
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Entry dot
      ctx.beginPath();
      ctx.arc(x1, y1, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = item.direction === 'CALL' ? '#38BDF8' : '#F59E0B';
      ctx.fill();
      ctx.strokeStyle = '#090E17';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Exit glow dot
      ctx.beginPath();
      ctx.arc(x2, y2, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = isWin ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x2, y2, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.fill();
      ctx.strokeStyle = '#090E17';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = 'bold 9px "JetBrains Mono", monospace';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(`ENTROU`, Math.max(padLeft, x1 - 18), Math.min(padTop + plotH - 4, y1 + 12));

      ctx.fillStyle = isWin ? '#34D399' : '#FB7185';
      ctx.fillText(
        `SAIU ${isWin ? 'WIN' : 'LOSS'} ${isWin ? '+' : '-'}$${Math.abs(item.pnlUsd).toFixed(2)}`,
        Math.max(padLeft, Math.min(width - padRight - 100, x2 - 28)),
        isWin ? Math.max(padTop + 11, y2 - 10) : Math.min(padTop + plotH - 4, y2 + 13)
      );
    }

    // Active operation: full Entry horizontal line, vertical entry marker & live Entry -> Current connecting line
    if (op) {
      const entryEpoch = Math.floor(op.entryAt / 1000);
      const entryIdx = entryEpoch <= firstEpoch ? 0 : findClosestTickIdx(entryEpoch);
      const ex = indexToX(entryIdx);
      const ey = priceToY(op.entryPrice);
      const cx = indexToX(recentTicks.length - 1);
      const cy = priceToY(recentTicks[recentTicks.length - 1].quote);
      const isCall = op.direction === 'CALL';
      const entryColor = isCall ? '#10B981' : '#EF4444';

      // Horizontal Entry line passing across entire Gráfico 2
      ctx.strokeStyle = entryColor;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, ey);
      ctx.lineTo(width - padRight, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      // Vertical Entry marker line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ex, padTop);
      ctx.lineTo(ex, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      // Live line connecting Entry point -> Current price point
      const pnlColor = op.pnlUsd >= 0 ? '#10B981' : '#EF4444';
      ctx.strokeStyle = pnlColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(cx, cy);
      ctx.stroke();

      // Glowing Entry Beacon
      ctx.beginPath();
      ctx.arc(ex, ey, 8, 0, Math.PI * 2);
      ctx.fillStyle = isCall ? 'rgba(16, 185, 129, 0.30)' : 'rgba(239, 68, 68, 0.30)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex, ey, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = entryColor;
      ctx.fill();

      ctx.fillStyle = isCall ? '#34D399' : '#FB7185';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(
        `ENTRADA ${isCall ? 'COMPRA' : 'VENDA'} @ ${formatP(op.entryPrice)}`,
        padLeft + 6,
        Math.max(padTop + 12, ey - 6)
      );
    }

    // Live Price Tip + "Luz de Entrada" Beacon on Gráfico 2
    const lastTick = recentTicks[recentTicks.length - 1];
    const tipX = indexToX(recentTicks.length - 1);
    const tipY = priceToY(lastTick.quote);

    if (!op && tel.consensusSignal !== 'AGUARDANDO') {
      const isCall = tel.consensusSignal === 'CALL';
      // Outer light halo ("luz quando vai entrar")
      ctx.beginPath();
      ctx.arc(tipX, tipY, 13, 0, Math.PI * 2);
      ctx.fillStyle = isCall ? 'rgba(16, 185, 129, 0.25)' : 'rgba(239, 68, 68, 0.25)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(tipX, tipY, 8, 0, Math.PI * 2);
      ctx.fillStyle = isCall ? 'rgba(16, 185, 129, 0.48)' : 'rgba(239, 68, 68, 0.48)';
      ctx.fill();

      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillStyle = isCall ? '#34D399' : '#FB7185';
      ctx.fillText(
        `LUZ ENTRADA: ${isCall ? 'COMPRA' : 'VENDA'}`,
        Math.max(padLeft, tipX - 130),
        Math.max(padTop + 12, tipY - 14)
      );
    }

    ctx.beginPath();
    ctx.arc(tipX, tipY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle =
      !op && tel.consensusSignal === 'CALL'
        ? '#10B981'
        : !op && tel.consensusSignal === 'PUT'
        ? '#EF4444'
        : '#38BDF8';
    ctx.fill();
    ctx.strokeStyle = '#090E17';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Right price badge
    ctx.fillStyle = '#0EA5E9';
    ctx.fillRect(width - padRight + 2, tipY - 8.5, padRight - 4, 17);
    ctx.fillStyle = '#082F49';
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    ctx.fillText(formatP(lastTick.quote), width - padRight + 5, tipY + 3.5);

    ctx.fillStyle = '#64748B';
    ctx.font = '10px "DM Sans", sans-serif';
    ctx.fillText(
      `Gráfico 2 · Linha em Tempo Real (Entrada → Saída · ${Math.max(0, lastEpoch - firstEpoch)}s)`,
      padLeft,
      height - 6
    );
  };

  useEffect(() => {
    drawCandleChart();
    drawLineChart();
  }, [candles, ticks, activeOperation, operations, telemetry, symbol, lastClosedNotice]);

  useEffect(() => {
    const c1 = candleBoxRef.current;
    const c2 = lineBoxRef.current;
    const ro = new ResizeObserver(() => {
      drawCandleChart();
      drawLineChart();
    });
    if (c1) ro.observe(c1);
    if (c2) ro.observe(c2);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="space-y-3">
      {/* Luz de Entrada + Notificação de Saída no Gráfico */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#090E17] border border-slate-800 rounded-lg px-3.5 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="relative flex h-3 w-3 shrink-0">
            {entryLight.mode !== 'idle' && (
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  entryLight.color === 'emerald' ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
            )}
            <span
              className={`relative inline-flex rounded-full h-3 w-3 ${
                entryLight.color === 'emerald'
                  ? 'bg-emerald-500 shadow-[0_0_10px_#10B981]'
                  : entryLight.color === 'rose'
                  ? 'bg-rose-500 shadow-[0_0_10px_#EF4444]'
                  : 'bg-slate-600'
              }`}
            />
          </span>
          <span
            className={`text-xs font-mono font-semibold truncate ${
              entryLight.color === 'emerald'
                ? 'text-emerald-300'
                : entryLight.color === 'rose'
                ? 'text-rose-300'
                : 'text-slate-400'
            }`}
          >
            {entryLight.label}
          </span>
        </div>

        {exitAlert.phase !== 'none' && (
          <div
            className={`flex items-center gap-2 px-2.5 py-1 rounded-md border text-[11px] font-medium ${
              exitAlert.tone === 'emerald'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : exitAlert.tone === 'rose'
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
            }`}
          >
            <BellRing className="w-3.5 h-3.5 shrink-0 animate-pulse" />
            <span className="truncate">
              <strong>{exitAlert.title}:</strong> {exitAlert.detail}
            </span>
          </div>
        )}
      </div>

      {/* Gráfico 1: Candles */}
      <div
        ref={candleBoxRef}
        className="relative w-full h-[210px] rounded-lg overflow-hidden border border-slate-800/80 select-none"
      >
        <canvas ref={candleCanvasRef} className="block w-full h-full" />
      </div>

      {/* Gráfico 2: Linha em Tempo Real com Trajetória Entrada -> Saída */}
      <div
        ref={lineBoxRef}
        className="relative w-full h-[185px] rounded-lg overflow-hidden border border-slate-800/80 select-none"
      >
        <canvas ref={lineCanvasRef} className="block w-full h-full" />
      </div>
    </div>
  );
};
