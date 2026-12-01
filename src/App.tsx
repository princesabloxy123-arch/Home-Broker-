import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  ADMIN_EMAIL,
  adminSetClientAccess,
  auth,
  clearClientOperations,
  ensureClientProfileDocs,
  loadClientRobotConfig,
  persistTradeOperation,
  refreshClientAccessFromServer,
  saveClientRobotConfig,
  signInClientWithGoogle,
  signOutClient,
  subscribeAllClientsForAdmin,
  subscribeClientAccess,
  subscribeClientOperations,
  TRIAL_DURATION_MS,
} from './firebase';
import {
  ActiveForexOperation,
  AgentConsensusTelemetry,
  BrokerSnapshot,
  CandlePoint,
  ClientAccessRecord,
  ClientAccessStatus,
  DerivConnectionState,
  DerivSymbolInfo,
  ForexOptionSpec,
  ForexRobotConfig,
  IntelligenceId,
  TickPoint,
  TradeOperationRecord,
} from './types/trading';
import { ClientAuthGate } from './components/ClientAuthGate';
import { OperationChartCanvas } from './components/OperationChartCanvas';
import { ForexRobotPanel } from './components/ForexRobotPanel';
import { OperationsLedgerView } from './components/OperationsLedgerView';
import { AccountDerivView } from './components/AccountDerivView';
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  LogOut,
  Power,
  RefreshCw,
  XCircle,
} from 'lucide-react';

type WorkspaceTab = 'mesa' | 'robo' | 'resultados' | 'conta';

const FALLBACK_FOREX_OPTIONS: ForexOptionSpec[] = [
  {
    id: 'scalping_pip',
    name: 'Scalping Pip Rápido',
    tagline: 'Ganhos curtos de alta frequência',
    description: 'Captura micro-impulsos consecutivos com saída ágil ao atingir o alvo.',
    defaultTakeProfitPct: 10,
    defaultStopLossPct: 8,
    defaultDurationTicks: 6,
    recommendedIntelligences: ['valkyrie_flow', 'nexus_volatility', 'apex_exit', 'aegis_risk'],
  },
  {
    id: 'trend_breakout',
    name: 'Tendência Macro & Rompimento',
    tagline: 'Acompanha rompimento direcional forte',
    description: 'Opera a favor da quebra de máxima ou mínima do canal.',
    defaultTakeProfitPct: 18,
    defaultStopLossPct: 12,
    defaultDurationTicks: 10,
    recommendedIntelligences: ['sentinel_trend', 'atlas_breakout', 'chronos_candle', 'aegis_risk'],
  },
  {
    id: 'london_ny_reversal',
    name: 'Reversão Londres / Nova York',
    tagline: 'Retorno após esticamento extremo',
    description: 'Identifica exaustão de movimento e entra na virada de fluxo.',
    defaultTakeProfitPct: 14,
    defaultStopLossPct: 9,
    defaultDurationTicks: 8,
    recommendedIntelligences: ['chronos_candle', 'orion_pullback', 'aegis_risk', 'apex_exit'],
  },
  {
    id: 'ema_pullback',
    name: 'Pullback de Média Móvel (EMA)',
    tagline: 'Entrada na retomada da tendência',
    description: 'Aguarda recuo curto até a EMA rápida e dispara na continuação.',
    defaultTakeProfitPct: 15,
    defaultStopLossPct: 10,
    defaultDurationTicks: 9,
    recommendedIntelligences: ['sentinel_trend', 'orion_pullback', 'valkyrie_flow', 'apex_exit'],
  },
  {
    id: 'volatility_breakout',
    name: 'Breakout de Sessão & Volatilidade',
    tagline: 'Explosão de liquidez e amplitude',
    description: 'Filtra mercados laterais e autoriza operação quando o preço acelera.',
    defaultTakeProfitPct: 20,
    defaultStopLossPct: 12,
    defaultDurationTicks: 8,
    recommendedIntelligences: ['nexus_volatility', 'atlas_breakout', 'valkyrie_flow', 'aegis_risk'],
  },
  {
    id: 'smart_trailing',
    name: 'Trailing Stop Inteligente (WIN)',
    tagline: 'Trava o lucro progressivamente',
    description: 'Sobe o piso de saída conforme o lucro avança para travar o WIN.',
    defaultTakeProfitPct: 22,
    defaultStopLossPct: 9,
    defaultDurationTicks: 10,
    recommendedIntelligences: ['sentinel_trend', 'aegis_risk', 'apex_exit', 'chronos_candle'],
  },
];

function createFallbackSnapshot(): BrokerSnapshot {
  return {
    deriv: {
      wsConnected: false,
      authorized: false,
      authStatus: 'authorizing',
      authMessage: 'Aguardando conexão com o servidor de operações Deriv...',
      email: '',
      accountId: '',
      appId: '',
      tokenMasked: 'Conectando...',
      activeLoginId: '',
      activeMode: 'demo',
      demoBalance: 0,
      realBalance: 0,
      accounts: [],
      autoReconnect: true,
      lastSyncEpoch: Math.floor(Date.now() / 1000),
      openPositionsCount: 0,
      lastOrderError: null,
    },
    robotConfig: {
      forexOptionId: 'scalping_pip',
      symbol: 'R_100',
      stakeUsd: 5,
      multiplierValue: 100,
      durationTicks: 10,
      takeProfitPct: 12,
      stopLossPct: 10,
      autoRunning: false,
      activeIntelligenceIds: [
        'sentinel_trend',
        'valkyrie_flow',
        'chronos_candle',
        'aegis_risk',
        'atlas_breakout',
        'orion_pullback',
        'nexus_volatility',
        'apex_exit',
      ],
      contractEngine: 'multiplier',
    },
    forexOptions: FALLBACK_FOREX_OPTIONS,
    activeOperation: null,
    operations: [],
    ticks: [],
    candles: [],
    symbols: [
      {
        symbol: 'R_100',
        displayName: 'Volatility 100 Index',
        market: 'synthetic_index',
        marketDisplay: 'Índices Sintéticos',
        submarket: 'random_index',
        submarketDisplay: 'Volatility',
        exchangeOpen: true,
        pip: 0.01,
      },
      {
        symbol: 'frxEURUSD',
        displayName: 'EUR/USD',
        market: 'forex',
        marketDisplay: 'Forex',
        submarket: 'major_pairs',
        submarketDisplay: 'Pares Principais',
        exchangeOpen: true,
        pip: 0.0001,
      },
    ],
    telemetry: {
      forexOptionId: 'scalping_pip',
      forexOptionName: 'Scalping Pip Rápido',
      consensusSignal: 'AGUARDANDO',
      consensusStrengthPct: 0,
      enabledCount: 8,
      callVotes: 0,
      putVotes: 0,
      neutralVotes: 8,
      emaFast: 0,
      emaSlow: 0,
      channelHigh: 0,
      channelLow: 0,
      volatilityPipSpan: 0,
      lastDecisionNote: 'Aguardando fluxo de ticks do servidor Deriv.',
      intelligences: [
        { id: 'sentinel_trend', name: 'Sentinel Trend', role: 'Tendência Macro', description: 'EMA 5/14', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'valkyrie_flow', name: 'Valkyrie Flow', role: 'Fluxo de Liquidez', description: 'Pressão de ticks', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'chronos_candle', name: 'Chronos Candle', role: 'Leitura de Velas', description: 'Corpo e pavios', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'aegis_risk', name: 'Aegis Risk', role: 'Escudo Anti-Loss', description: 'Proteção de stop', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'atlas_breakout', name: 'Atlas Breakout', role: 'Rompimento', description: 'Canal de 8 ticks', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'orion_pullback', name: 'Orion Pullback', role: 'Pullback', description: 'Recuo na média', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'nexus_volatility', name: 'Nexus Volatility', role: 'Volatilidade', description: 'Filtro de spread', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
        { id: 'apex_exit', name: 'Apex Exit', role: 'Realização WIN', description: 'Trailing stop', enabled: true, signal: 'NEUTRAL', confidencePct: 50, reason: 'Aguardando ticks' },
      ],
    },
  };
}

function formatPrice(p: number): string {
  if (!Number.isFinite(p) || p === 0) return '—';
  return p.toFixed(p > 100 ? 2 : p > 10 ? 3 : 5);
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [clientAccess, setClientAccess] = useState<ClientAccessRecord | null>(null);
  const [accessSyncError, setAccessSyncError] = useState<string | null>(null);
  const [accessRetryCounter, setAccessRetryCounter] = useState(0);
  const [adminClients, setAdminClients] = useState<ClientAccessRecord[]>([]);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [trialNoticeDismissed, setTrialNoticeDismissed] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('mesa');
  const [snapshot, setSnapshot] = useState<BrokerSnapshot>(() => createFallbackSnapshot());
  const [backendAvailable, setBackendAvailable] = useState(true);
  const [cloudOperations, setCloudOperations] = useState<TradeOperationRecord[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastClosedNotice, setLastClosedNotice] = useState<TradeOperationRecord | null>(null);

  const userRef = useRef<User | null>(null);
  userRef.current = user;

  // 1. Firebase Client Authentication State
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setTrialNoticeDismissed(false);
      setAccessSyncError(null);
      if (!currentUser) {
        setClientAccess(null);
        setAdminClients([]);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // 2. Live 1-second timer for 2-hour usage countdown
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [user?.uid]);

  // 3. Load initial broker state & open live WebSocket (non-blocking if static host)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const loadHttp = async () => {
      try {
        const res = await fetch('/api/state');
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as BrokerSnapshot;
          if (!disposed) {
            setSnapshot(data);
            setBackendAvailable(true);
          }
        } else if (!disposed) {
          setBackendAvailable(false);
        }
      } catch {
        if (!disposed) setBackendAvailable(false);
      }
    };

    const connectWs = () => {
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${proto}//${window.location.host}/ws`);

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            const { type, payload } = msg;

            if (type === 'snapshot') {
              setBackendAvailable(true);
              setSnapshot(payload as BrokerSnapshot);
              return;
            }

            setSnapshot((prev) => {
              switch (type) {
                case 'tick': {
                  const tick = payload as TickPoint;
                  const nextTicks = [...prev.ticks, tick].slice(-120);
                  return { ...prev, ticks: nextTicks };
                }
                case 'ticks':
                  return { ...prev, ticks: payload as TickPoint[] };
                case 'candles':
                  return { ...prev, candles: payload as CandlePoint[] };
                case 'connection':
                  return { ...prev, deriv: payload as DerivConnectionState };
                case 'symbols':
                  return { ...prev, symbols: payload as DerivSymbolInfo[] };
                case 'robot:config':
                  return { ...prev, robotConfig: payload as ForexRobotConfig };
                case 'telemetry:update':
                  return { ...prev, telemetry: payload as AgentConsensusTelemetry };
                case 'operation:opened':
                case 'operation:updated':
                  return {
                    ...prev,
                    activeOperation: payload as ActiveForexOperation | null,
                  };
                case 'operation:closed': {
                  const closed = payload as TradeOperationRecord;
                  setLastClosedNotice(closed);
                  if (userRef.current) {
                    void persistTradeOperation(userRef.current.uid, closed).catch(() => {});
                  }
                  return {
                    ...prev,
                    activeOperation: null,
                    operations: [closed, ...prev.operations.filter((o) => o.id !== closed.id)].slice(0, 120),
                  };
                }
                case 'operations:sync':
                  return {
                    ...prev,
                    operations: payload as TradeOperationRecord[],
                  };
                default:
                  return prev;
              }
            });
          } catch {
            // Ignore malformed frame
          }
        };

        ws.onclose = () => {
          if (!disposed) {
            reconnectTimer = setTimeout(connectWs, 4000);
          }
        };
      } catch {
        // Ignore WS failure on static host
      }
    };

    void loadHttp();
    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  // 4. Sync authenticated user profile, 2h access status, saved Forex Robot config & Firestore operations
  useEffect(() => {
    if (!user) {
      setCloudOperations([]);
      return;
    }

    let cancelled = false;
    setAccessSyncError(null);
    const mode = snapshot.deriv.activeMode || 'demo';
    const sym = snapshot.robotConfig.symbol || 'R_100';

    let unsubAdmin: (() => void) | undefined;

    // Timeout guard so UI never hangs indefinitely during Firestore handshake
    const timeoutGuard = setTimeout(() => {
      if (cancelled) return;
      setClientAccess((prev) => {
        if (prev) return prev;
        if (user.email?.toLowerCase() === ADMIN_EMAIL) {
          return {
            uid: user.uid,
            displayName: user.displayName || 'Administrador',
            accessStatus: 'approved',
            trialStartedAtMs: Date.now(),
            accessApprovedAtMs: Date.now(),
            isAdmin: true,
          };
        }
        setAccessSyncError(
          'A verificação no banco de dados demorou mais que o esperado. Verifique sua conexão e tente novamente.'
        );
        return prev;
      });
    }, 7000);

    // Subscribe to real-time access immediately
    const unsubAccess = subscribeClientAccess(
      user,
      (rec) => {
        if (cancelled) return;
        clearTimeout(timeoutGuard);
        setAccessSyncError(null);
        setClientAccess(rec);
        if (rec.isAdmin && !unsubAdmin) {
          unsubAdmin = subscribeAllClientsForAdmin(
            (list) => {
              if (!cancelled) setAdminClients(list);
            },
            () => {
              // Ignore transient list errors
            }
          );
        }
      },
      (err) => {
        if (cancelled) return;
        clearTimeout(timeoutGuard);
        setAccessSyncError(
          err.message.includes('offline')
            ? 'Cliente sem conexão com o banco de dados. Verifique sua internet.'
            : 'Não foi possível validar seu acesso no banco de dados. Confirme se seu e-mail está verificado ou tente novamente.'
        );
      }
    );

    // Ensure profile & 2h trial doc exists (resolves directly into clientAccess as well)
    void ensureClientProfileDocs(user, mode, sym)
      .then((rec) => {
        if (cancelled) return;
        clearTimeout(timeoutGuard);
        setAccessSyncError(null);
        setClientAccess(rec);
        if (rec.isAdmin && !unsubAdmin) {
          unsubAdmin = subscribeAllClientsForAdmin(
            (list) => {
              if (!cancelled) setAdminClients(list);
            },
            () => {}
          );
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        clearTimeout(timeoutGuard);
        const msg = err instanceof Error ? err.message : String(err);
        if (user.email?.toLowerCase() === ADMIN_EMAIL) {
          setClientAccess({
            uid: user.uid,
            displayName: user.displayName || 'Administrador',
            accessStatus: 'approved',
            trialStartedAtMs: Date.now(),
            accessApprovedAtMs: Date.now(),
            isAdmin: true,
          });
          return;
        }
        setAccessSyncError(
          msg.includes('offline')
            ? 'Banco de dados indisponível (offline). Tente novamente.'
            : 'Falha ao registrar sessão no banco de dados. Clique em Tentar Novamente.'
        );
      });

    void loadClientRobotConfig(user.uid)
      .then((savedCfg) => {
        if (cancelled || !savedCfg) return;
        void fetch('/api/robot/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(savedCfg),
        }).catch(() => {});
        if (savedCfg.symbol && snapshot.robotConfig.symbol && savedCfg.symbol !== snapshot.robotConfig.symbol) {
          void fetch('/api/deriv/symbol', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbol: savedCfg.symbol }),
          }).catch(() => {});
        }
      })
      .catch(() => {});

    const unsubOps = subscribeClientOperations(
      user.uid,
      (ops) => {
        if (!cancelled) setCloudOperations(ops);
      },
      () => {}
    );

    return () => {
      cancelled = true;
      clearTimeout(timeoutGuard);
      unsubAccess();
      unsubAdmin?.();
      unsubOps();
    };
  }, [user?.uid, accessRetryCounter]);

  // Compute 2-hour trial status & lock condition
  const remainingTrialMs = useMemo(() => {
    if (!clientAccess) return TRIAL_DURATION_MS;
    return Math.max(0, clientAccess.trialStartedAtMs + TRIAL_DURATION_MS - nowMs);
  }, [clientAccess, nowMs]);

  const lockReason: 'expired' | 'blocked' | null = useMemo(() => {
    if (!user || !clientAccess) return null;
    if (clientAccess.isAdmin || clientAccess.accessStatus === 'approved') return null;
    if (clientAccess.accessStatus === 'blocked') return 'blocked';
    if (remainingTrialMs <= 0) return 'expired';
    return null;
  }, [user, clientAccess, remainingTrialMs]);

  // Automatically stop robot if 2-hour window expires
  useEffect(() => {
    if (lockReason && snapshot.robotConfig.autoRunning) {
      void fetch('/api/robot/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoRunning: false }),
      }).catch(() => {});
    }
  }, [lockReason, snapshot.robotConfig.autoRunning]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInClientWithGoogle();
    } catch (err: any) {
      setAuthError(err?.message || 'Não foi possível concluir o login Google.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOutClient();
  };

  const handleVerifyAccess = async () => {
    if (!user) return;
    setCheckingAccess(true);
    setAuthError(null);
    try {
      const updated = await refreshClientAccessFromServer(user);
      if (updated) {
        setClientAccess(updated);
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Erro ao verificar liberação.');
    } finally {
      setCheckingAccess(false);
    }
  };

  const handleAdminChangeAccess = async (targetUid: string, status: ClientAccessStatus) => {
    await adminSetClientAccess(targetUid, status);
  };

  const updateRobotConfig = async (
    patch: Partial<ForexRobotConfig> & {
      applyOptionDefaults?: boolean;
      applyRecommendedIntelligences?: boolean;
    }
  ) => {
    setActionError(null);
    try {
      const res = await fetch('/api/robot/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (data.ok && user) {
        await saveClientRobotConfig(user.uid, data.robotConfig as ForexRobotConfig);
      }
    } catch {
      setActionError('Servidor de operações indisponível neste endereço.');
    }
  };

  const toggleIntelligence = async (intelligenceId: IntelligenceId, enabled: boolean) => {
    setActionError(null);
    try {
      const res = await fetch('/api/robot/intelligences/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intelligenceId, enabled }),
      });
      const data = await res.json();
      if (data.ok && user) {
        await saveClientRobotConfig(user.uid, data.robotConfig as ForexRobotConfig);
      }
    } catch {
      setActionError('Servidor de operações indisponível neste endereço.');
    }
  };

  const handleManualAction = async (action: 'CALL' | 'PUT' | 'EXIT') => {
    setActionError(null);
    try {
      const res = await fetch('/api/trade/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!data.ok) {
        setActionError(data.error || 'Falha ao enviar ordem.');
      }
    } catch {
      setActionError('Servidor de operações indisponível neste endereço.');
    }
  };

  const handleChangeSymbol = async (symbol: string) => {
    setActionError(null);
    try {
      const res = await fetch('/api/deriv/symbol', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol }),
      });
      const data = await res.json();
      if (data.ok && user) {
        await saveClientRobotConfig(user.uid, data.robotConfig as ForexRobotConfig);
      }
    } catch {
      setActionError('Servidor de operações indisponível neste endereço.');
    }
  };

  const handleRefreshAccounts = async () => {
    await fetch('/api/deriv/refresh-accounts', { method: 'POST' });
  };

  const handleSwitchMode = async (mode: 'demo' | 'real') => {
    await fetch('/api/deriv/switch-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
  };

  const handleUpdateDerivToken = async (token: string, appId?: string) => {
    const res = await fetch('/api/deriv/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, appId }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Erro ao conectar token');
  };

  const handleClearOperations = async () => {
    await fetch('/api/operations/clear', { method: 'POST' }).catch(() => {});
    if (user) {
      await clearClientOperations(user.uid);
    }
    setLastClosedNotice(null);
  };

  const mergedOperations = useMemo(() => {
    const map = new Map<string, TradeOperationRecord>();
    for (const op of cloudOperations) map.set(op.id, op);
    for (const op of snapshot.operations) {
      if (!map.has(op.id)) map.set(op.id, op);
    }
    return Array.from(map.values()).sort(
      (a, b) => (b.exitAt || b.timestamp) - (a.exitAt || a.timestamp)
    );
  }, [cloudOperations, snapshot.operations]);

  const sortedSymbols = useMemo(() => {
    const list = snapshot.symbols || [];
    return [...list].sort((a, b) => {
      const aForex = a.market === 'forex' || a.market === 'commodities' ? 0 : 1;
      const bForex = b.market === 'forex' || b.market === 'commodities' ? 0 : 1;
      if (aForex !== bForex) return aForex - bForex;
      if (a.exchangeOpen !== b.exchangeOpen) return a.exchangeOpen ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [snapshot.symbols]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-300 flex items-center justify-center text-sm">
        Verificando sessão do cliente...
      </div>
    );
  }

  if (!user) {
    return (
      <ClientAuthGate
        loading={authLoading}
        error={authError}
        onSignIn={() => void handleGoogleSignIn()}
      />
    );
  }

  if (!clientAccess) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-white">
            {accessSyncError ? 'Falha ao Validar Sessão' : 'Abrindo Sessão do Cliente...'}
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            {accessSyncError ||
              `Conectado como ${user.email || user.displayName || 'cliente'}. Sincronizando janela de acesso de 2 horas no banco de dados...`}
          </p>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                setAccessSyncError(null);
                setAccessRetryCounter((n) => n + 1);
              }}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Tentar Novamente
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-4 py-2 rounded-lg bg-[#0D131F] border border-slate-700 hover:border-slate-500 text-slate-300 text-xs font-medium cursor-pointer"
            >
              Voltar ao Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Return to initial screen with Lock Screen when 2-hour trial expires or blocked
  if (lockReason) {
    return (
      <ClientAuthGate
        loading={authLoading}
        error={authError}
        lockedInfo={{
          email: user.email,
          displayName: user.displayName,
          reason: lockReason,
        }}
        checkingAccess={checkingAccess}
        onSignIn={() => void handleGoogleSignIn()}
        onCheckAccess={() => void handleVerifyAccess()}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  const { deriv, robotConfig, forexOptions, activeOperation, ticks, candles, telemetry } = snapshot;
  const activeBalance = deriv.activeMode === 'real' ? deriv.realBalance : deriv.demoBalance;
  const lastQuote = ticks.length > 0 ? ticks[ticks.length - 1].quote : 0;
  const isTrialUser = !clientAccess.isAdmin && clientAccess.accessStatus === 'trial';

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800 px-4 lg:px-8 h-16 flex items-center justify-between gap-8">
        <div className="flex items-center gap-8 min-w-0">
          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
            RN Forex Desk
          </span>

          <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto">
            {(
              [
                { id: 'mesa', label: 'Mesa Forex' },
                { id: 'robo', label: 'Robô & Inteligências' },
                { id: 'resultados', label: 'Resultados' },
                { id: 'conta', label: 'Conta & API' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'bg-[#131F33] text-sky-400 border border-sky-500/40'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {isTrialUser && (
            <div
              title="Tempo restante do acesso de 2 horas"
              className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111827] border border-amber-500/40 text-xs font-mono text-amber-300"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formatCountdown(remainingTrialMs)}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleSwitchMode(deriv.activeMode === 'demo' ? 'real' : 'demo')}
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-700 text-xs cursor-pointer"
          >
            <span className="uppercase text-slate-400">{deriv.activeMode}</span>
            <span className="font-mono font-semibold text-white">
              ${activeBalance.toFixed(2)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            title={user.email || 'Sair'}
            className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-600 text-xs text-slate-300 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{user.displayName?.split(' ')[0] || 'Cliente'}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 lg:px-8 py-6 space-y-6">
        {!backendAvailable && (
          <div className="rounded-xl border border-slate-700 bg-[#111827] px-4 py-3 text-xs text-slate-300">
            Motor de ordens Deriv não detectado neste endereço estático. Para operar em tempo real com sua API e Token Deriv conectados, utilize o servidor completo da plataforma.
          </div>
        )}

        {/* 2-Hour Usage Notification right after Firebase login */}
        {isTrialUser && !trialNoticeDismissed && (
          <div className="rounded-xl border border-amber-500/40 bg-[#171B26] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start sm:items-center gap-3">
              <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <div className="space-y-0.5">
                <p className="text-slate-100 font-semibold">
                  Notificação de Uso: Sessão de teste de 2 horas ativa — Restam{' '}
                  <span className="font-mono text-amber-300">
                    {formatCountdown(remainingTrialMs)}
                  </span>
                </p>
                <p className="text-slate-400">
                  Ao completar 2 horas de uso, a plataforma retornará para a tela de bloqueio para liberação com o administrador Raimundo Netto (PIX CPF 330.048.558.44 · Zap 96 98115-3517).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTrialNoticeDismissed(true)}
              className="px-3 py-1.5 rounded-lg bg-[#0D131F] border border-slate-700 hover:border-slate-500 text-slate-300 self-end sm:self-auto shrink-0 cursor-pointer"
            >
              Entendi
            </button>
          </div>
        )}

        {actionError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-rose-300 hover:text-white ml-4 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {activeTab === 'mesa' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <select
                      value={robotConfig.symbol}
                      onChange={(e) => void handleChangeSymbol(e.target.value)}
                      className="bg-[#0D131F] border border-slate-700 rounded-lg px-3 py-2 text-sm font-medium text-white focus:outline-none focus:border-sky-500"
                    >
                      {sortedSymbols.map((s) => (
                        <option key={s.symbol} value={s.symbol}>
                          {s.displayName} ({s.symbol}) {s.exchangeOpen ? '' : '— Mercado Fechado'}
                        </option>
                      ))}
                    </select>

                    <div className="text-right">
                      <span className="text-[11px] text-slate-400 block">Cotação Atual</span>
                      <span className="text-base font-mono font-semibold text-sky-400">
                        {formatPrice(lastQuote)}
                      </span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-400">
                    Opção Ativa:{' '}
                    <span className="text-white font-medium">{telemetry.forexOptionName}</span> ·{' '}
                    <span className="font-mono text-sky-400">
                      {telemetry.enabledCount}/8 inteligências
                    </span>
                  </div>
                </div>

                <div className="rounded-lg overflow-hidden border border-slate-800/80">
                  <OperationChartCanvas
                    candles={candles}
                    ticks={ticks}
                    activeOperation={activeOperation}
                    operations={mergedOperations}
                    telemetry={telemetry}
                    symbol={robotConfig.symbol}
                  />
                </div>
              </div>

              <div className="xl:col-span-4 space-y-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Controle do Robô Único
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        void updateRobotConfig({ autoRunning: !robotConfig.autoRunning })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                        robotConfig.autoRunning
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#0D131F] border border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      {robotConfig.autoRunning ? 'Auto Ligado' : 'Auto Desligado'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3">
                      <span className="text-slate-400 block">Stake</span>
                      <span className="font-mono font-semibold text-white text-sm">
                        ${robotConfig.stakeUsd.toFixed(2)}
                      </span>
                    </div>
                    <div className="bg-[#0D131F] border border-slate-800 rounded-lg p-3">
                      <span className="text-slate-400 block">Consenso Agente</span>
                      <span
                        className={`font-mono font-semibold text-sm ${
                          telemetry.consensusSignal === 'CALL'
                            ? 'text-emerald-400'
                            : telemetry.consensusSignal === 'PUT'
                            ? 'text-rose-400'
                            : 'text-slate-300'
                        }`}
                      >
                        {telemetry.consensusSignal}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={Boolean(activeOperation)}
                      onClick={() => void handleManualAction('CALL')}
                      className="py-3 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      Entrada Compra
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(activeOperation)}
                      onClick={() => void handleManualAction('PUT')}
                      className="py-3 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ArrowDownRight className="w-4 h-4" />
                      Entrada Venda
                    </button>
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                    Resultado de Entrada e Saída
                  </h3>

                  {activeOperation ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">
                          {activeOperation.symbol} · {activeOperation.direction}
                        </span>
                        <span
                          className={`font-mono font-semibold text-base ${
                            activeOperation.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {activeOperation.pnlUsd >= 0 ? '+' : '-'}$
                          {Math.abs(activeOperation.pnlUsd).toFixed(2)} ({activeOperation.pnlPct}%)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-[#0D131F] border border-slate-800 rounded-lg p-3">
                        <div>
                          <span className="text-slate-400 block">Preço Entrada</span>
                          <span className="font-mono text-white">
                            {formatPrice(activeOperation.entryPrice)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Preço Atual</span>
                          <span className="font-mono text-sky-400">
                            {formatPrice(activeOperation.currentPrice)}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-400">
                        Inteligências: {activeOperation.activeIntelligences.join(', ')}
                      </p>

                      <button
                        type="button"
                        onClick={() => void handleManualAction('EXIT')}
                        className="w-full py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        Encerrar Operação (Saída Manual)
                      </button>
                    </div>
                  ) : lastClosedNotice ? (
                    <div className="space-y-2 text-xs bg-[#0D131F] border border-slate-800 rounded-lg p-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-300 font-medium">
                          Última Saída ({lastClosedNotice.symbol})
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            lastClosedNotice.outcome === 'win'
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {lastClosedNotice.pnlUsd >= 0 ? '+' : '-'}$
                          {Math.abs(lastClosedNotice.pnlUsd).toFixed(2)}{' '}
                          ({lastClosedNotice.outcome.toUpperCase()})
                        </span>
                      </div>
                      <div className="font-mono text-slate-400 flex justify-between">
                        <span>Entrada: {formatPrice(lastClosedNotice.entryPrice)}</span>
                        <span>Saída: {formatPrice(lastClosedNotice.exitPrice)}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{lastClosedNotice.exitReason}</p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Nenhuma operação aberta no momento. Use Entrada Compra/Venda ou ative o robô automático.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  Inteligências do Agente em Tempo Real (clique para ativar/desativar na operação)
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('robo')}
                  className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  Configurar Opção Forex →
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                {telemetry.intelligences.map((intel) => (
                  <button
                    key={intel.id}
                    type="button"
                    onClick={() => void toggleIntelligence(intel.id, !intel.enabled)}
                    className={`text-left rounded-lg p-2.5 border transition-colors cursor-pointer ${
                      intel.enabled
                        ? 'bg-[#0D131F] border-slate-700 hover:border-sky-500'
                        : 'bg-[#0B0F17] border-slate-800/70 opacity-55 hover:opacity-85'
                    }`}
                  >
                    <div className="text-xs font-semibold text-white truncate">{intel.name}</div>
                    <div
                      className={`text-[11px] font-mono mt-1 ${
                        !intel.enabled
                          ? 'text-slate-500'
                          : intel.signal === 'CALL'
                          ? 'text-emerald-400'
                          : intel.signal === 'PUT'
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {intel.enabled ? `${intel.signal} ${intel.confidencePct}%` : 'Inativa'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  Últimas Entradas e Saídas
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('resultados')}
                  className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  Ver Histórico Completo →
                </button>
              </div>
              <OperationsLedgerView
                operations={mergedOperations.slice(0, 5)}
                onClearOperations={() => void handleClearOperations()}
              />
            </div>
          </div>
        )}

        {activeTab === 'robo' && (
          <ForexRobotPanel
            robotConfig={robotConfig}
            forexOptions={forexOptions}
            telemetry={telemetry}
            onUpdateConfig={(patch) => void updateRobotConfig(patch)}
            onToggleIntelligence={(id, enabled) => void toggleIntelligence(id, enabled)}
          />
        )}

        {activeTab === 'resultados' && (
          <OperationsLedgerView
            operations={mergedOperations}
            onClearOperations={() => void handleClearOperations()}
          />
        )}

        {activeTab === 'conta' && (
          <AccountDerivView
            user={user}
            deriv={deriv}
            clientAccess={clientAccess}
            adminClients={adminClients}
            onRefreshAccounts={handleRefreshAccounts}
            onSwitchMode={handleSwitchMode}
            onUpdateDerivToken={handleUpdateDerivToken}
            onAdminChangeAccess={handleAdminChangeAccess}
            onSignOut={handleSignOut}
          />
        )}
      </main>
    </div>
  );
}

export default App;
