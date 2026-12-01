import React from 'react';
import {
  AgentConsensusTelemetry,
  ForexOptionId,
  ForexOptionSpec,
  ForexRobotConfig,
  IntelligenceId,
} from '../types/trading';
import { Power, Check, SlidersHorizontal, Cpu } from 'lucide-react';

interface ForexRobotPanelProps {
  robotConfig: ForexRobotConfig;
  forexOptions: ForexOptionSpec[];
  telemetry: AgentConsensusTelemetry;
  onUpdateConfig: (patch: Partial<ForexRobotConfig> & {
    applyOptionDefaults?: boolean;
    applyRecommendedIntelligences?: boolean;
  }) => void;
  onToggleIntelligence: (id: IntelligenceId, enabled: boolean) => void;
}

export const ForexRobotPanel: React.FC<ForexRobotPanelProps> = ({
  robotConfig,
  forexOptions,
  telemetry,
  onUpdateConfig,
  onToggleIntelligence,
}) => {
  const selectOption = (optId: ForexOptionId) => {
    onUpdateConfig({
      forexOptionId: optId,
      applyOptionDefaults: true,
      applyRecommendedIntelligences: true,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Single Robot Status */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-sky-400" />
            <h2 className="text-lg font-semibold text-white">
              Robô Único Forex — {telemetry.forexOptionName}
            </h2>
          </div>
          <p className="text-sm text-slate-400">
            {telemetry.lastDecisionNote}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="px-3.5 py-2 rounded-lg bg-[#0D131F] border border-slate-800 text-xs">
            <span className="text-slate-400 mr-2">Consenso:</span>
            <span
              className={`font-mono font-semibold ${
                telemetry.consensusSignal === 'CALL'
                  ? 'text-emerald-400'
                  : telemetry.consensusSignal === 'PUT'
                  ? 'text-rose-400'
                  : 'text-slate-300'
              }`}
            >
              {telemetry.consensusSignal}{' '}
              {telemetry.consensusSignal !== 'AGUARDANDO' ? `(${telemetry.consensusStrengthPct}%)` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onUpdateConfig({ autoRunning: !robotConfig.autoRunning })}
            className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
              robotConfig.autoRunning
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
            }`}
          >
            <Power className="w-4 h-4" />
            {robotConfig.autoRunning ? 'Robô Automático Ligado' : 'Ligar Robô Automático'}
          </button>
        </div>
      </div>

      {/* 6 Forex Gain Options */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider">
            Opções de Ganho no Formato Forex (6 Estratégias)
          </h3>
          <span className="text-xs text-slate-400">
            Selecione uma opção para ajustar metas e inteligências recomendadas
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {forexOptions.map((opt) => {
            const isSelected = robotConfig.forexOptionId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => selectOption(opt.id)}
                className={`text-left rounded-xl p-4 border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#131F33] border-sky-500'
                    : 'bg-[#111827] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <span className="text-sm font-semibold text-white">{opt.name}</span>
                  {isSelected && (
                    <span className="text-[11px] font-mono text-sky-400 flex items-center gap-1 shrink-0">
                      <Check className="w-3.5 h-3.5" /> Ativa
                    </span>
                  )}
                </div>
                <p className="text-xs text-sky-300/90 font-medium mb-1">{opt.tagline}</p>
                <p className="text-xs text-slate-400 leading-relaxed mb-3">{opt.description}</p>
                <div className="flex items-center gap-4 text-[11px] font-mono text-slate-400 pt-2 border-t border-slate-800/80">
                  <span>Alvo: +{opt.defaultTakeProfitPct}%</span>
                  <span>Stop: -{opt.defaultStopLossPct}%</span>
                  <span>Ticks: {opt.defaultDurationTicks}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Robot Risk & Order Parameters */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider">
          Parâmetros da Operação Forex
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="text-slate-400 block">Stake (USD)</span>
            <input
              type="number"
              min={0.35}
              step={0.5}
              value={robotConfig.stakeUsd}
              onChange={(e) => onUpdateConfig({ stakeUsd: Number(e.target.value) })}
              className="w-full bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-sky-500"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-slate-400 block">Multiplicador</span>
            <input
              type="number"
              min={10}
              max={1000}
              step={10}
              value={robotConfig.multiplierValue}
              onChange={(e) => onUpdateConfig({ multiplierValue: Number(e.target.value) })}
              className="w-full bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-sky-500"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-slate-400 block">Take Profit (%)</span>
            <input
              type="number"
              min={0.5}
              max={500}
              step={0.5}
              value={robotConfig.takeProfitPct}
              onChange={(e) => onUpdateConfig({ takeProfitPct: Number(e.target.value) })}
              className="w-full bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-emerald-400 focus:outline-none focus:border-sky-500"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-slate-400 block">Stop Loss (%)</span>
            <input
              type="number"
              min={0.5}
              max={100}
              step={0.5}
              value={robotConfig.stopLossPct}
              onChange={(e) => onUpdateConfig({ stopLossPct: Number(e.target.value) })}
              className="w-full bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-rose-400 focus:outline-none focus:border-sky-500"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-slate-400 block">Duração (Ticks)</span>
            <input
              type="number"
              min={1}
              max={100}
              value={robotConfig.durationTicks}
              onChange={(e) => onUpdateConfig({ durationTicks: Number(e.target.value) })}
              className="w-full bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-sky-500"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="text-slate-400 block">Tipo Contrato</span>
            <select
              value={robotConfig.contractEngine}
              onChange={(e) =>
                onUpdateConfig({
                  contractEngine: e.target.value === 'risefall' ? 'risefall' : 'multiplier',
                })
              }
              className="w-full bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
            >
              <option value="multiplier">Multiplier</option>
              <option value="risefall">Rise / Fall</option>
            </select>
          </label>
        </div>
      </section>

      {/* Agent with 8 Named Intelligences */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider">
              Agente Interno — Inteligências Ativáveis ({telemetry.enabledCount}/8 ativas)
            </h3>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                onUpdateConfig({
                  activeIntelligenceIds: telemetry.intelligences.map((i) => i.id),
                })
              }
              className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-700 hover:border-slate-500 text-slate-200 cursor-pointer"
            >
              Ativar Todas
            </button>
            <button
              type="button"
              onClick={() => onUpdateConfig({ activeIntelligenceIds: [] })}
              className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-600 text-slate-400 cursor-pointer"
            >
              Desativar Todas
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {telemetry.intelligences.map((intel) => (
            <div
              key={intel.id}
              className={`rounded-xl p-4 border flex flex-col justify-between gap-3 ${
                intel.enabled
                  ? 'bg-[#111827] border-slate-700'
                  : 'bg-[#0D131F] border-slate-800/80 opacity-75'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-white">{intel.name}</h4>
                    <p className="text-[11px] text-sky-400 font-medium">{intel.role}</p>
                  </div>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      intel.signal === 'CALL'
                        ? 'text-emerald-400'
                        : intel.signal === 'PUT'
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {intel.signal} · {intel.confidencePct}%
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">{intel.description}</p>
                <p className="text-[11px] font-mono text-slate-300 bg-[#0B0F17] border border-slate-800 rounded px-2.5 py-1.5">
                  {intel.reason}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onToggleIntelligence(intel.id, !intel.enabled)}
                className={`w-full py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  intel.enabled
                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700 hover:text-white'
                }`}
              >
                {intel.enabled ? 'Ativada na Operação' : 'Desativada — Clique para Ativar'}
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
