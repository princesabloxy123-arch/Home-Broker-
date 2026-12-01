import React, { useState } from 'react';
import {
  ShieldCheck,
  TrendingUp,
  Cpu,
  Database,
  Lock,
  Copy,
  Check,
  MessageCircle,
  RefreshCw,
  LogOut,
  Clock,
} from 'lucide-react';
import { OfflineIndicator, PWAInstallButton } from './PWAControls';

interface LockedAccessInfo {
  email: string | null;
  displayName: string | null;
  reason: 'expired' | 'blocked';
}

interface ClientAuthGateProps {
  loading: boolean;
  error: string | null;
  lockedInfo?: LockedAccessInfo | null;
  checkingAccess?: boolean;
  onSignIn: () => void;
  onCheckAccess?: () => void;
  onSignOut?: () => void;
}

const PIX_CPF = '330.048.558.44';
const WHATSAPP_DISPLAY = '96 98115-3517';
const WHATSAPP_URL =
  'https://wa.me/5596981153517?text=Ol%C3%A1%20Raimundo%20Netto%2C%20realizei%20o%20pagamento%20via%20PIX%20e%20solicito%20a%20libera%C3%A7%C3%A3o%20do%20meu%20acesso%20na%20plataforma.';

export const ClientAuthGate: React.FC<ClientAuthGateProps> = ({
  loading,
  error,
  lockedInfo,
  checkingAccess = false,
  onSignIn,
  onCheckAccess,
  onSignOut,
}) => {
  const [copiedPix, setCopiedPix] = useState(false);

  const handleCopyPix = async () => {
    try {
      await navigator.clipboard.writeText(PIX_CPF);
      setCopiedPix(true);
      setTimeout(() => setCopiedPix(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  if (lockedInfo) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#111827] border border-amber-500/40 rounded-xl p-8 space-y-6">
          <div className="flex items-start gap-3.5">
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 shrink-0">
              <Lock className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-mono uppercase tracking-wider text-amber-400">
                Tela de Bloqueio · RN Home Broker 3
              </p>
              <h1 className="text-xl font-bold text-white tracking-tight">
                {lockedInfo.reason === 'blocked'
                  ? 'Acesso Suspenso pelo Administrador'
                  : 'Período de 2 Horas de Uso Encerrado'}
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                Entre em contato com o administrador <strong className="text-white">Raimundo Netto</strong> para liberação do acesso após pagamento via PIX.
              </p>
            </div>
          </div>

          {lockedInfo.email && (
            <div className="bg-[#0D131F] border border-slate-800 rounded-lg px-4 py-2.5 text-xs text-slate-400 flex items-center justify-between gap-2">
              <span>Conta conectada:</span>
              <span className="font-mono text-slate-200 truncate">{lockedInfo.email}</span>
            </div>
          )}

          {/* PIX & WhatsApp Contact Card */}
          <div className="bg-[#0D131F] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <span className="text-xs text-slate-400 block">Administrador Responsável</span>
                <span className="text-base font-semibold text-white">Raimundo Netto</span>
              </div>
              <span className="text-xs font-mono text-emerald-400">Liberação via PIX</span>
            </div>

            <div className="space-y-2">
              <span className="text-xs text-slate-400 block">Chave PIX (CPF)</span>
              <div className="flex items-center justify-between gap-3 bg-[#111827] border border-slate-700 rounded-lg px-3.5 py-2.5">
                <span className="font-mono text-base font-semibold text-white tracking-wide">
                  {PIX_CPF}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyPix()}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPix ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copiar PIX
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs text-slate-400 block">WhatsApp (Zap) do Administrador</span>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111827] border border-slate-700 rounded-lg px-3.5 py-2.5">
                <span className="font-mono text-base font-semibold text-emerald-400">
                  {WHATSAPP_DISPLAY}
                </span>
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  Falar com Administrador
                </a>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            {onCheckAccess && (
              <button
                type="button"
                disabled={checkingAccess}
                onClick={onCheckAccess}
                className="flex-1 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${checkingAccess ? 'animate-spin' : ''}`} />
                {checkingAccess ? 'Verificando...' : 'Verificar Liberação'}
              </button>
            )}
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="py-2.5 px-4 rounded-lg bg-[#0D131F] border border-slate-700 hover:border-slate-500 text-slate-200 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Voltar ao Início
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-8 space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-mono uppercase tracking-wider text-sky-400">
            RN Home Broker 3 · Mesa Forex
          </p>
          <h1 className="text-2xl font-bold text-white tracking-tight">
            Acesso do Cliente à Plataforma Forex
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Entre com seu e-mail Google pela Firebase para liberar a sessão inicial de <strong className="text-slate-200">2 horas de uso</strong>, sincronizar suas opções Forex e registrar seus resultados de entrada e saída.
          </p>
        </div>

        <div className="bg-[#0D131F] border border-sky-500/30 rounded-lg p-3.5 flex items-center gap-3 text-xs text-slate-300">
          <Clock className="w-4 h-4 text-sky-400 shrink-0" />
          <span>
            Após entrar, você receberá uma notificação com o contador de <strong className="text-white">2 horas de uso</strong>. Ao término, será exibida a tela de liberação com o administrador.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-slate-200 font-medium">
              <Database className="w-3.5 h-3.5 text-sky-400" />
              Banco de Dados do Cliente
            </div>
            <p className="text-slate-400">
              Perfil, tempo de acesso e histórico completo salvos por usuário.
            </p>
          </div>
          <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-slate-200 font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              API & Token Deriv Preservados
            </div>
            <p className="text-slate-400">
              Conexão ativa mantida com suas contas Demo e Real.
            </p>
          </div>
          <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-slate-200 font-medium">
              <TrendingUp className="w-3.5 h-3.5 text-sky-400" />
              Robô Único + 6 Opções Forex
            </div>
            <p className="text-slate-400">
              Estratégias focadas em Forex sem telas ou robôs duplicados.
            </p>
          </div>
          <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-slate-200 font-medium">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              8 Inteligências Nomeadas
            </div>
            <p className="text-slate-400">
              Ative ou desative cada inteligência pelo nome na operação.
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={onSignIn}
          className="w-full py-3 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
        >
          {loading ? 'Autenticando cliente...' : 'Entrar com Google na Mesa Forex'}
        </button>

        <div className="flex justify-center">
          <PWAInstallButton />
        </div>
      </div>
      <OfflineIndicator />
    </div>
  );
};
