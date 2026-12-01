import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  ClientAccessRecord,
  ClientAccessStatus,
  DerivConnectionState,
} from '../types/trading';
import {
  RefreshCw,
  ShieldCheck,
  KeyRound,
  UserCheck,
  ArrowLeftRight,
  Users,
} from 'lucide-react';
import { TRIAL_DURATION_MS } from '../firebase';

interface AccountDerivViewProps {
  user: User;
  deriv: DerivConnectionState;
  clientAccess: ClientAccessRecord | null;
  adminClients: ClientAccessRecord[];
  onRefreshAccounts: () => Promise<void>;
  onSwitchMode: (mode: 'demo' | 'real') => Promise<void>;
  onUpdateDerivToken: (token: string, appId?: string) => Promise<void>;
  onAdminChangeAccess: (uid: string, status: ClientAccessStatus) => Promise<void>;
  onSignOut: () => Promise<void>;
}

function formatRemaining(trialStartedAtMs: number): string {
  const diff = trialStartedAtMs + TRIAL_DURATION_MS - Date.now();
  if (diff <= 0) return 'Expirado (2h)';
  const totalSec = Math.floor(diff / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m restantes`;
}

export const AccountDerivView: React.FC<AccountDerivViewProps> = ({
  user,
  deriv,
  clientAccess,
  adminClients,
  onRefreshAccounts,
  onSwitchMode,
  onUpdateDerivToken,
  onAdminChangeAccess,
  onSignOut,
}) => {
  const [newToken, setNewToken] = useState('');
  const [newAppId, setNewAppId] = useState(deriv.appId || '');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleRefresh = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onRefreshAccounts();
      setFeedback('Contas Demo e Real sincronizadas com a Deriv.');
    } finally {
      setBusy(false);
    }
  };

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newToken.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateDerivToken(newToken.trim(), newAppId.trim() || undefined);
      setNewToken('');
      setFeedback('Token API atualizado e reconectado na Deriv.');
    } catch (err: any) {
      setFeedback(err?.message || 'Erro ao atualizar token.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Authenticated Client Database Card */}
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <UserCheck className="w-5 h-5 text-sky-400" />
              <h2 className="text-base font-semibold text-white">
                Cliente Conectado (Banco de Dados)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0D131F] border border-slate-700 hover:border-slate-500 text-slate-300 cursor-pointer"
            >
              Trocar / Sair da Conta
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5">
              <span className="text-slate-400 block mb-1">Nome do Cliente</span>
              <span className="text-sm font-medium text-white">
                {user.displayName || 'Cliente Forex'}
              </span>
            </div>
            <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5">
              <span className="text-slate-400 block mb-1">E-mail Verificado</span>
              <span className="text-sm font-medium text-slate-200 break-all">
                {user.email || '—'}
              </span>
            </div>
            <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5">
              <span className="text-slate-400 block mb-1">Status de Acesso</span>
              <span
                className={`text-sm font-semibold ${
                  clientAccess?.isAdmin || clientAccess?.accessStatus === 'approved'
                    ? 'text-emerald-400'
                    : clientAccess?.accessStatus === 'blocked'
                    ? 'text-rose-400'
                    : 'text-sky-400'
                }`}
              >
                {clientAccess?.isAdmin
                  ? 'Administrador'
                  : clientAccess?.accessStatus === 'approved'
                  ? 'Acesso Liberado'
                  : clientAccess?.accessStatus === 'blocked'
                  ? 'Bloqueado'
                  : 'Teste Inicial (2 horas)'}
              </span>
            </div>
            <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5">
              <span className="text-slate-400 block mb-1">Identificador</span>
              <span className="text-xs font-mono text-slate-300 break-all">{user.uid}</span>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Todas as escolhas de estratégia Forex, inteligências ativadas e registros de entrada e saída são gravados automaticamente para este usuário autenticado.
          </p>
        </div>

        {/* Preserved Deriv API & Accounts Card */}
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">
                Conexão API & Token Deriv
              </h2>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefresh()}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              Atualizar Contas
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div
              className={`rounded-lg p-4 border ${
                deriv.activeMode === 'demo'
                  ? 'bg-[#131F33] border-sky-500'
                  : 'bg-[#0D131F] border-slate-800'
              }`}
            >
              <span className="text-xs text-slate-400 block">Saldo Demo</span>
              <span className="text-xl font-mono font-semibold text-white mt-1 block">
                ${deriv.demoBalance.toFixed(2)}
              </span>
            </div>
            <div
              className={`rounded-lg p-4 border ${
                deriv.activeMode === 'real'
                  ? 'bg-[#131F33] border-emerald-500'
                  : 'bg-[#0D131F] border-slate-800'
              }`}
            >
              <span className="text-xs text-slate-400 block">Saldo Real</span>
              <span className="text-xl font-mono font-semibold text-emerald-400 mt-1 block">
                ${deriv.realBalance.toFixed(2)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0D131F] border border-slate-800 rounded-lg p-3.5 text-xs">
            <div className="space-y-0.5">
              <div className="text-slate-300">
                Token Ativo: <span className="font-mono text-white">{deriv.tokenMasked}</span>
              </div>
              <div className="text-slate-400">
                Status: <span className="text-slate-200">{deriv.authMessage}</span> · Login{' '}
                <span className="font-mono">{deriv.activeLoginId || '—'}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => void onSwitchMode(deriv.activeMode === 'demo' ? 'real' : 'demo')}
              className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-700 hover:border-sky-500 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Mudar para {deriv.activeMode === 'demo' ? 'Conta Real' : 'Conta Demo'}
            </button>
          </div>

          <form onSubmit={handleTokenSubmit} className="space-y-3 pt-2 border-t border-slate-800">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <KeyRound className="w-3.5 h-3.5 text-slate-400" />
              Atualizar Token API Deriv (opcional — token atual preservado)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="password"
                placeholder="Novo Token Deriv (opcional)"
                value={newToken}
                onChange={(e) => setNewToken(e.target.value)}
                className="sm:col-span-2 bg-[#0D131F] border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              <input
                type="text"
                placeholder="App ID"
                value={newAppId}
                onChange={(e) => setNewAppId(e.target.value)}
                className="bg-[#0D131F] border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !newToken.trim()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white cursor-pointer"
            >
              Salvar Novo Token
            </button>
          </form>

          {feedback && <p className="text-xs text-sky-300">{feedback}</p>}
        </div>
      </div>

      {/* Admin Liberation Table (only visible to Admin Raimundo Netto) */}
      {clientAccess?.isAdmin && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-amber-400" />
              <div>
                <h3 className="text-base font-semibold text-white">
                  Painel do Administrador — Liberação de Clientes (PIX / 2h)
                </h3>
                <p className="text-xs text-slate-400">
                  Libere o acesso permanente após confirmação do PIX (CPF 330.048.558.44) ou renove por mais 2 horas.
                </p>
              </div>
            </div>
            <span className="text-xs font-mono text-slate-400">
              {adminClients.length} cliente(s) cadastrado(s)
            </span>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0D131F] border-b border-slate-800 text-slate-400 uppercase text-[11px]">
                  <th className="py-2.5 px-4 font-medium">Cliente</th>
                  <th className="py-2.5 px-4 font-medium">UID</th>
                  <th className="py-2.5 px-4 font-medium">Situação</th>
                  <th className="py-2.5 px-4 font-medium">Janela 2h</th>
                  <th className="py-2.5 px-4 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {adminClients.map((c) => (
                  <tr key={c.uid} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-medium text-white">{c.displayName}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-400 text-[11px]">
                      {c.uid.slice(0, 14)}…
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`font-semibold ${
                          c.accessStatus === 'approved'
                            ? 'text-emerald-400'
                            : c.accessStatus === 'blocked'
                            ? 'text-rose-400'
                            : 'text-sky-400'
                        }`}
                      >
                        {c.accessStatus === 'approved'
                          ? 'Liberado'
                          : c.accessStatus === 'blocked'
                          ? 'Bloqueado'
                          : 'Em Teste 2h'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">
                      {c.accessStatus === 'approved'
                        ? 'Ilimitado'
                        : formatRemaining(c.trialStartedAtMs)}
                    </td>
                    <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void onAdminChangeAccess(c.uid, 'approved')}
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                      >
                        Liberar Acesso
                      </button>
                      <button
                        type="button"
                        onClick={() => void onAdminChangeAccess(c.uid, 'trial')}
                        className="px-2.5 py-1 rounded bg-sky-600/20 border border-sky-500/40 hover:bg-sky-600/30 text-sky-300 font-medium cursor-pointer"
                      >
                        Renovar 2h
                      </button>
                      <button
                        type="button"
                        onClick={() => void onAdminChangeAccess(c.uid, 'blocked')}
                        className="px-2.5 py-1 rounded bg-rose-600/20 border border-rose-500/40 hover:bg-rose-600/30 text-rose-300 font-medium cursor-pointer"
                      >
                        Bloquear
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
