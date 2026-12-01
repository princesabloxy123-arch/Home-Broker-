import React, { useEffect, useRef } from 'react';
import {
  ActiveForexOperation,
  AgentConsensusTelemetry,
  CandlePoint,
  TickPoint,
  TradeOperationRecord,
} from '../types/trading';

interface OperationChartCanvasProps {
  candles: CandlePoint[];
  ticks: TickPoint[];
  activeOperation: ActiveForexOperation | null;
  operations: TradeOperationRecord[];
  telemetry: AgentConsensusTelemetry;
  symbol: string;
}

export const OperationChartCanvas: React.FC<OperationChartCanvasProps> = ({
  candles,
  ticks,
  activeOperation,
  operations,
  telemetry,
  symbol,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const latestRef = useRef({
    candles,
    ticks,
    activeOperation,
    operations,
    telemetry,
    symbol,
  });
  latestRef.current = {
    candles,
    ticks,
    activeOperation,
    operations,
    telemetry,
    symbol,
  };

  const draw = () => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const {
      candles: cData,
      ticks: tData,
      activeOperation: op,
      operations: opsData,
      telemetry: tel,
      symbol: sym,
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
    const padRight = 76;
    const padTop = 18;
    const padBottom = 24;
    const plotW = Math.max(100, width - padLeft - padRight);
    const plotH = Math.max(80, height - padTop - padBottom);

    const recentCandles = cData.slice(-36);
    const recentTicks = tData.slice(-38);

    if (recentCandles.length === 0 && recentTicks.length === 0) {
      ctx.fillStyle = '#64748B';
      ctx.font = '12px "DM Sans", sans-serif';
      ctx.fillText(`Conectando feed Deriv para ${sym}...`, 20, height / 2);
      return;
    }

    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of recentCandles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    for (const t of recentTicks) {
      if (t.quote < minP) minP = t.quote;
      if (t.quote > maxP) maxP = t.quote;
    }
    if (op) {
      minP = Math.min(minP, op.entryPrice, op.currentPrice);
      maxP = Math.max(maxP, op.entryPrice, op.currentPrice);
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
    const formatP = (p: number) => p.toFixed(p > 100 ? 2 : p > 10 ? 3 : 5);

    // Grid lines and price axis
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

    // Channel corridor from Atlas Breakout
    if (tel.channelHigh > 0 && tel.channelLow > 0) {
      const yHigh = priceToY(tel.channelHigh);
      const yLow = priceToY(tel.channelLow);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.04)';
      ctx.fillRect(padLeft + plotW * 0.64, yHigh, plotW * 0.36, Math.max(2, yLow - yHigh));

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.30)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft + plotW * 0.64, yHigh);
      ctx.lineTo(width - padRight, yHigh);
      ctx.moveTo(padLeft + plotW * 0.64, yLow);
      ctx.lineTo(width - padRight, yLow);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Candlesticks (left 62%)
    const candleZoneW = plotW * 0.62;
    if (recentCandles.length > 0) {
      const slotW = candleZoneW / recentCandles.length;
      const bodyW = Math.max(3, Math.min(9, slotW * 0.62));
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
        const top = Math.min(yOpen, yClose);
        const h = Math.max(2, Math.abs(yClose - yOpen));
        ctx.fillRect(cx - bodyW / 2, top, bodyW, h);
      });
    }

    // Divider
    const tickZoneStart = padLeft + plotW * 0.64;
    const tickZoneW = plotW * 0.34;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.moveTo(tickZoneStart - 6, padTop);
    ctx.lineTo(tickZoneStart - 6, padTop + plotH);
    ctx.stroke();

    // Ticks curve (right 34%)
    if (recentTicks.length > 1) {
      ctx.beginPath();
      recentTicks.forEach((t, idx) => {
        const x = tickZoneStart + (idx / (recentTicks.length - 1)) * tickZoneW;
        const y = priceToY(t.quote);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Recent Win/Loss exit markers
      const epochMin = recentTicks[0].epoch;
      const epochMax = recentTicks[recentTicks.length - 1].epoch;
      const recentOps = opsData.filter((o) => o.symbol === sym && o.exitPrice > 0).slice(0, 8);
      for (const item of recentOps) {
        const opEpoch = Math.floor((item.exitAt || item.timestamp) / 1000);
        if (opEpoch < epochMin || opEpoch > epochMax + 5) continue;
        let bestIdx = recentTicks.length - 1;
        let bestDiff = Infinity;
        for (let i = 0; i < recentTicks.length; i++) {
          const d = Math.abs(recentTicks[i].epoch - opEpoch);
          if (d < bestDiff) {
            bestDiff = d;
            bestIdx = i;
          }
        }
        const mx = tickZoneStart + (bestIdx / (recentTicks.length - 1)) * tickZoneW;
        const my = priceToY(recentTicks[bestIdx].quote);
        const isWin = item.outcome === 'win';
        ctx.beginPath();
        ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = isWin ? '#10B981' : '#EF4444';
        ctx.fill();
        ctx.strokeStyle = '#0D131F';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.fillStyle = isWin ? '#34D399' : '#FB7185';
        ctx.fillText(
          `${isWin ? 'WIN' : 'LOSS'} ${isWin ? '+' : ''}${item.pnlUsd.toFixed(2)}`,
          Math.max(tickZoneStart, mx - 20),
          isWin ? Math.max(padTop + 10, my - 8) : Math.min(padTop + plotH - 4, my + 13)
        );
      }

      // Current price badge on right axis
      const lastTick = recentTicks[recentTicks.length - 1];
      const lastY = priceToY(lastTick.quote);
      ctx.fillStyle = '#0EA5E9';
      ctx.fillRect(width - padRight + 2, lastY - 8.5, padRight - 4, 17);
      ctx.fillStyle = '#082F49';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(formatP(lastTick.quote), width - padRight + 5, lastY + 3.5);
    }

    // Active Operation Entry Line
    if (op) {
      const entryY = priceToY(op.entryPrice);
      ctx.strokeStyle = op.direction === 'CALL' ? '#10B981' : '#EF4444';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, entryY);
      ctx.lineTo(width - padRight, entryY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = op.direction === 'CALL' ? '#34D399' : '#FB7185';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(
        `ENTRADA ${op.direction} @ ${formatP(op.entryPrice)}`,
        padLeft + 6,
        Math.max(padTop + 11, entryY - 5)
      );
    }

    ctx.fillStyle = '#64748B';
    ctx.font = '10px "DM Sans", sans-serif';
    ctx.fillText('Candles Deriv (1m)', padLeft, height - 6);
    ctx.fillText('Microestrutura de Ticks & Saídas', tickZoneStart, height - 6);
  };

  useEffect(() => {
    draw();
  }, [candles, ticks, activeOperation, operations, telemetry, symbol]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="relative w-full h-[290px] select-none">
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
