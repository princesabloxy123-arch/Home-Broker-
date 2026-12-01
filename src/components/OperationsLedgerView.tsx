import React, { useMemo, useState } from 'react';
import { TradeOperationRecord } from '../types/trading';
import { Trash2, Search } from 'lucide-react';

interface OperationsLedgerViewProps {
  operations: TradeOperationRecord[];
  onClearOperations: () => void;
}

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function formatDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '--/--';
  }
}

function formatPrice(p: number): string {
  if (!Number.isFinite(p) || p === 0) return '—';
  return p.toFixed(p > 100 ? 2 : p > 10 ? 3 : 5);
}

export const OperationsLedgerView: React.FC<OperationsLedgerViewProps> = ({
  operations,
  onClearOperations,
}) => {
  const [filterOutcome, setFilterOutcome] = useState<'all' | 'win' | 'loss'>('all');
  const [queryText, setQueryText] = useState('');

  const summary = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let netPnl = 0;
    let bestWin = 0;

    for (const op of operations) {
      const val = op.pnlUsd ?? op.pnl ?? 0;
      netPnl += val;
      if (op.outcome === 'win') {
        wins += 1;
        if (val > bestWin) bestWin = val;
      } else {
        losses += 1;
      }
    }
    const total = operations.length;
    const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
    return { total, wins, losses, netPnl, bestWin, winRate };
  }, [operations]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return operations.filter((op) => {
      if (filterOutcome !== 'all' && op.outcome !== filterOutcome) return false;
      if (!q) return true;
      return (
        op.symbol.toLowerCase().includes(q) ||
        op.forexOptionName.toLowerCase().includes(q) ||
        op.exitReason.toLowerCase().includes(q) ||
        op.activeIntelligences.some((i) => i.toLowerCase().includes(q))
      );
    });
  }, [operations, filterOutcome, queryText]);

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Operações Concluídas</p>
          <p className="text-2xl font-mono font-semibold text-white mt-1">
            {summary.total}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Taxa de Acerto (WIN / LOSS)</p>
          <p className="text-2xl font-mono font-semibold text-sky-400 mt-1">
            {summary.winRate}%{' '}
            <span className="text-xs text-slate-400 font-normal">
              ({summary.wins}W / {summary.losses}L)
            </span>
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Resultado Líquido</p>
          <p
            className={`text-2xl font-mono font-semibold mt-1 ${
              summary.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {summary.netPnl >= 0 ? '+' : '-'}${Math.abs(summary.netPnl).toFixed(2)}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Maior Saída WIN</p>
          <p className="text-2xl font-mono font-semibold text-emerald-400 mt-1">
            +${summary.bestWin.toFixed(2)}
          </p>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'win', 'loss'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilterOutcome(tab)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                filterOutcome === tab
                  ? 'bg-sky-600 text-white'
                  : 'bg-[#0D131F] text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              {tab === 'all' ? 'Todas' : tab === 'win' ? 'Somente WIN' : 'Somente LOSS'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex-1 md:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filtrar par, opção ou inteligência..."
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              className="w-full bg-[#0D131F] border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          {operations.length > 0 && (
            <button
              type="button"
              onClick={onClearOperations}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0D131F] border border-slate-800 hover:border-rose-500/50 text-slate-400 hover:text-rose-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpar
            </button>
          )}
        </div>
      </div>

      {/* Entry & Exit Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400 uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4 font-medium">Entrada → Saída</th>
                <th className="py-3 px-4 font-medium">Ativo & Opção Forex</th>
                <th className="py-3 px-4 font-medium">Ordem</th>
                <th className="py-3 px-4 font-medium">Preço Entrada</th>
                <th className="py-3 px-4 font-medium">Preço Saída</th>
                <th className="py-3 px-4 font-medium">Inteligências Ativadas</th>
                <th className="py-3 px-4 font-medium text-right">Resultado</th>
                <th className="py-3 px-4 font-medium">Motivo da Saída</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Nenhuma operação registrada ainda. Execute uma entrada manual ou ligue o robô automático na Mesa Forex.
                  </td>
                </tr>
              ) : (
                filtered.map((op) => {
                  const pnl = op.pnlUsd ?? op.pnl ?? 0;
                  const isWin = op.outcome === 'win';
                  return (
                    <tr key={op.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">
                        <div>{formatDate(op.entryAt || op.timestamp)}</div>
                        <div className="text-[11px] text-slate-400">
                          {formatTime(op.entryAt || op.timestamp)} → {formatTime(op.exitAt || op.timestamp)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-white">{op.symbol}</div>
                        <div className="text-[11px] text-sky-400">{op.forexOptionName}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-mono font-semibold ${
                            op.direction === 'CALL' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {op.direction}
                        </span>
                        <div className="text-[11px] font-mono text-slate-400">
                          ${op.stakeUsd.toFixed(2)} · {op.accountMode.toUpperCase()}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-200 whitespace-nowrap">
                        {formatPrice(op.entryPrice)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-200 whitespace-nowrap">
                        {formatPrice(op.exitPrice)}
                      </td>
                      <td className="py-3 px-4 max-w-[260px]">
                        <p className="text-[11px] text-slate-300 leading-snug">
                          {op.activeIntelligences.join(', ')}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-right whitespace-nowrap">
                        <span className={isWin ? 'text-emerald-400' : 'text-rose-400'}>
                          {pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                        </span>
                        <div className="text-[10px] uppercase text-slate-400">
                          {isWin ? 'WIN' : 'LOSS'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-300 max-w-[220px]">
                        {op.exitReason}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
