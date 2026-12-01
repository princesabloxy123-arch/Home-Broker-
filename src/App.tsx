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
  ForexRobotConfig,
  IntelligenceId,
  TickPoint,
  TradeOperationRecord,
} from './types/trading';
import { browserDerivEngine } from './services/browserForexEngine';
import { ClientAuthGate } from './components/ClientAuthGate';
import { getExitAlertState, OperationChartCanvas } from './components/OperationChartCanvas';
import { ForexRobotPanel } from './components/ForexRobotPanel';
import { OperationsLedgerView } from './components/OperationsLedgerView';
import { AccountDerivView } from './components/AccountDerivView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  BellRing,
  Clock,
  LogOut,
  Power,
  RefreshCw,
  XCircle,
} from 'lucide-react';

type WorkspaceTab = 'mesa' | 'robo' | 'resultados' | 'conta';
type TransportMode = 'server' | 'browser';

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
  const [transportMode, setTransportMode] = useState<TransportMode>('server');
  const [snapshot, setSnapshot] = useState<BrokerSnapshot>(() => browserDerivEngine.getSnapshot());
  const [cloudOperations, setCloudOperations] = useState<TradeOperationRecord[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastClosedNotice, setLastClosedNotice] = useState<TradeOperationRecord | null>(null);

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const transportModeRef = useRef<TransportMode>('server');
  const pendingSavedConfigRef = useRef<Partial<ForexRobotConfig> | null>(null);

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

  // 3. Connect to Node Backend (/api/state + /ws) OR seamlessly fall back to Direct Browser Deriv WebSocket
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const activateBrowserDirectMode = () => {
      if (disposed) return;
      transportModeRef.current = 'browser';
      setTransportMode('browser');
      browserDerivEngine.setCallbacks(
        (nextSnap) => {
          if (!disposed && transportModeRef.current === 'browser') {
            setSnapshot(nextSnap);
          }
        },
        (closed) => {
          if (disposed) return;
          setLastClosedNotice(closed);
          if (userRef.current) {
            void persistTradeOperation(userRef.current.uid, closed).catch(() => {});
          }
        }
      );
      if (pendingSavedConfigRef.current) {
        const saved = pendingSavedConfigRef.current;
        browserDerivEngine.updateConfig(saved);
        if (saved.symbol) {
          void browserDerivEngine.subscribeSymbol(saved.symbol);
        }
      }
      browserDerivEngine.start();
    };

    const connectServerWs = () => {
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${proto}//${window.location.host}/ws`);

        ws.onmessage = (evt) => {
          if (disposed || transportModeRef.current !== 'server') return;
          try {
            const msg = JSON.parse(evt.data);
            const { type, payload } = msg;

            if (type === 'snapshot') {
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
          if (!disposed && transportModeRef.current === 'server') {
            reconnectTimer = setTimeout(connectServerWs, 3500);
          }
        };
      } catch {
        activateBrowserDirectMode();
      }
    };

    const probeServer = async (attempt = 1): Promise<void> => {
      try {
        const res = await fetch('/api/state');
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as BrokerSnapshot;
          if (!disposed) {
            transportModeRef.current = 'server';
            setTransportMode('server');
            setSnapshot(data);
            connectServerWs();
          }
          return;
        }
        // Non-JSON / 404 means static hosting (e.g. Vercel): switch immediately to Direct Deriv WebSocket
        activateBrowserDirectMode();
      } catch {
        if (attempt < 2 && !disposed) {
          setTimeout(() => void probeServer(attempt + 1), 1200);
        } else {
          activateBrowserDirectMode();
        }
      }
    };

    void probeServer();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
      browserDerivEngine.stop();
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
            () => {}
          );
        }
      },
      (err) => {
        if (cancelled) return;
        clearTimeout(timeoutGuard);
        setAccessSyncError(
          err.message.includes('offline')
            ? 'Cliente sem conexão com o banco de dados. Verifique sua internet.'
            : 'Não foi possível validar seu acesso no banco de dados. Tente novamente.'
        );
      }
    );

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
        pendingSavedConfigRef.current = savedCfg;
        if (transportModeRef.current === 'browser') {
          browserDerivEngine.updateConfig(savedCfg);
          if (savedCfg.symbol) {
            void browserDerivEngine.subscribeSymbol(savedCfg.symbol);
          }
          return;
        }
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

  useEffect(() => {
    if (lockReason && snapshot.robotConfig.autoRunning) {
      if (transportMode === 'browser') {
        browserDerivEngine.updateConfig({ autoRunning: false });
      } else {
        void fetch('/api/robot/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ autoRunning: false }),
        }).catch(() => {});
      }
    }
  }, [lockReason, snapshot.robotConfig.autoRunning, transportMode]);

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
    if (transportMode === 'browser') {
      const updated = browserDerivEngine.updateConfig(patch);
      if (user) await saveClientRobotConfig(user.uid, updated);
      return;
    }
    const res = await fetch('/api/robot/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (data.ok && user) {
      await saveClientRobotConfig(user.uid, data.robotConfig as ForexRobotConfig);
    }
  };

  const toggleIntelligence = async (intelligenceId: IntelligenceId, enabled: boolean) => {
    setActionError(null);
    if (transportMode === 'browser') {
      const updated = browserDerivEngine.toggleIntelligence(intelligenceId, enabled);
      if (user) await saveClientRobotConfig(user.uid, updated);
      return;
    }
    const res = await fetch('/api/robot/intelligences/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intelligenceId, enabled }),
    });
    const data = await res.json();
    if (data.ok && user) {
      await saveClientRobotConfig(user.uid, data.robotConfig as ForexRobotConfig);
    }
  };

  const handleManualAction = async (action: 'CALL' | 'PUT' | 'EXIT') => {
    setActionError(null);
    if (transportMode === 'browser') {
      if (action === 'EXIT') {
        const closed = await browserDerivEngine.closeActiveOperation('Saída manual executada pelo cliente');
        if (!closed) setActionError('Nenhuma operação ativa para encerrar.');
      } else {
        const res = await browserDerivEngine.openOperation(action);
        if (!res.ok) setActionError(res.error || 'Falha ao enviar ordem.');
      }
      return;
    }
    const res = await fetch('/api/trade/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!data.ok) {
      setActionError(data.error || 'Falha ao enviar ordem.');
    }
  };

  const handleChangeSymbol = async (symbol: string) => {
    setActionError(null);
    if (transportMode === 'browser') {
      await browserDerivEngine.subscribeSymbol(symbol);
      if (user) await saveClientRobotConfig(user.uid, browserDerivEngine.getSnapshot().robotConfig);
      return;
    }
    const res = await fetch('/api/deriv/symbol', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol }),
    });
    const data = await res.json();
    if (data.ok && user) {
      await saveClientRobotConfig(user.uid, data.robotConfig as ForexRobotConfig);
    }
  };

  const handleRefreshAccounts = async () => {
    if (transportMode === 'browser') {
      await browserDerivEngine.refreshAccounts();
      return;
    }
    await fetch('/api/deriv/refresh-accounts', { method: 'POST' });
  };

  const handleSwitchMode = async (mode: 'demo' | 'real') => {
    if (transportMode === 'browser') {
      await browserDerivEngine.switchMode(mode);
      return;
    }
    await fetch('/api/deriv/switch-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
  };

  const handleUpdateDerivToken = async (token: string, appId?: string) => {
    if (transportMode === 'browser') {
      await browserDerivEngine.connectWithToken(token, appId);
      return;
    }
    const res = await fetch('/api/deriv/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, appId }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Erro ao conectar token');
  };

  const handleClearOperations = async () => {
    if (transportMode === 'browser') {
      browserDerivEngine.clearOperations();
    } else {
      await fetch('/api/operations/clear', { method: 'POST' }).catch(() => {});
    }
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
  const demoEquity =
    deriv.demoBalance + (activeOperation?.accountMode === 'demo' ? activeOperation.pnlUsd : 0);
  const realEquity =
    deriv.realBalance + (activeOperation?.accountMode === 'real' ? activeOperation.pnlUsd : 0);
  const lastQuote = ticks.length > 0 ? ticks[ticks.length - 1].quote : 0;
  const isTrialUser = !clientAccess.isAdmin && clientAccess.accessStatus === 'trial';
  const orderExitNotice = getExitAlertState(activeOperation, lastClosedNotice, nowMs);

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800 px-4 lg:px-8 py-2.5 lg:py-0">
        <div className="max-w-7xl mx-auto flex flex-wrap lg:flex-nowrap items-center justify-between gap-2.5 lg:gap-6 lg:h-16">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('mesa')}
              className="text-base font-bold tracking-tight text-white whitespace-nowrap hover:text-sky-300 transition-colors cursor-pointer"
            >
              RN Forex Desk
            </button>

            {activeTab !== 'mesa' && (
              <button
                type="button"
                onClick={() => setActiveTab('mesa')}
                className="lg:hidden px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar
              </button>
            )}
          </div>

          <nav className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-1 sm:gap-2 overflow-x-auto pb-0.5 lg:pb-0">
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

          <div className="order-2 lg:order-3 flex items-center gap-2 sm:gap-3 shrink-0">
            {isTrialUser && (
              <div
                title="Tempo restante do acesso de 2 horas"
                className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111827] border border-amber-500/40 text-xs font-mono text-amber-300"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{formatCountdown(remainingTrialMs)}</span>
              </div>
            )}

            <div className="flex items-center rounded-lg bg-[#111827] border border-slate-800 p-0.5 text-xs gap-0.5">
              <button
                type="button"
                disabled={Boolean(activeOperation)}
                onClick={() => void handleSwitchMode('demo')}
                className={`px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center gap-1 ${
                  deriv.activeMode === 'demo'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>DEMO</span>
                <span className="font-mono">${demoEquity.toFixed(2)}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(activeOperation)}
                onClick={() => void handleSwitchMode('real')}
                className={`px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center gap-1 ${
                  deriv.activeMode === 'real'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>REAL</span>
                <span className="font-mono">${realEquity.toFixed(2)}</span>
              </button>
            </div>

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => void handleSignOut()}
              title={user.email || 'Sair'}
              className="px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-600 text-xs text-slate-300 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{user.displayName?.split(' ')[0] || 'Cliente'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 lg:px-8 py-6 space-y-6">
        {transportMode === 'browser' && !deriv.authorized && (
          <div className="rounded-xl border border-sky-500/30 bg-[#111827] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <span className="text-slate-300">
              <strong className="text-white">Feed ao vivo Deriv ativo:</strong> gráfico, robô único e inteligências funcionando em tempo real. Para enviar ordens reais na sua conta Deriv, informe seu Token na aba{' '}
              <button
                type="button"
                onClick={() => setActiveTab('conta')}
                className="text-sky-400 underline hover:text-sky-300 cursor-pointer"
              >
                Conta & API
              </button>.
            </span>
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

                <div>
                  <OperationChartCanvas
                    candles={candles}
                    ticks={ticks}
                    activeOperation={activeOperation}
                    operations={mergedOperations}
                    telemetry={telemetry}
                    symbol={robotConfig.symbol}
                    lastClosedNotice={lastClosedNotice}
                  />
                </div>
              </div>

              <div className="xl:col-span-4 space-y-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Ordem de Compra e Venda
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

                  {/* Seletor Direto na Tela: Patrimônio Demo ou Real */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={Boolean(activeOperation)}
                      onClick={() => void handleSwitchMode('demo')}
                      className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                        deriv.activeMode === 'demo'
                          ? 'bg-sky-500/15 border-sky-500 text-white'
                          : 'bg-[#0D131F] border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      <span className="text-[10px] uppercase tracking-wider block">
                        Patrimônio Demo
                      </span>
                      <span className="font-mono text-sm font-semibold">
                        ${demoEquity.toFixed(2)}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(activeOperation)}
                      onClick={() => void handleSwitchMode('real')}
                      className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                        deriv.activeMode === 'real'
                          ? 'bg-emerald-500/15 border-emerald-500 text-white'
                          : 'bg-[#0D131F] border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      <span className="text-[10px] uppercase tracking-wider block">
                        Patrimônio Real
                      </span>
                      <span className="font-mono text-sm font-semibold">
                        ${realEquity.toFixed(2)}
                      </span>
                    </button>
                  </div>

                  {/* Luz de Entrada na Ordem de Compra e Venda */}
                  <div
                    className={`rounded-lg border px-3 py-2.5 flex items-center gap-2.5 text-xs ${
                      activeOperation
                        ? activeOperation.direction === 'CALL'
                          ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
                          : 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                        : telemetry.consensusSignal === 'CALL'
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                        : telemetry.consensusSignal === 'PUT'
                        ? 'bg-rose-500/15 border-rose-500/50 text-rose-200'
                        : 'bg-[#0D131F] border-slate-800 text-slate-400'
                    }`}
                  >
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      {(activeOperation || telemetry.consensusSignal !== 'AGUARDANDO') && (
                        <span
                          className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                            (activeOperation?.direction || telemetry.consensusSignal) === 'CALL'
                              ? 'bg-emerald-400'
                              : 'bg-rose-400'
                          }`}
                        />
                      )}
                      <span
                        className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                          activeOperation
                            ? activeOperation.direction === 'CALL'
                              ? 'bg-emerald-500'
                              : 'bg-rose-500'
                            : telemetry.consensusSignal === 'CALL'
                            ? 'bg-emerald-500'
                            : telemetry.consensusSignal === 'PUT'
                            ? 'bg-rose-500'
                            : 'bg-slate-600'
                        }`}
                      />
                    </span>
                    <span className="font-medium leading-snug">
                      {activeOperation
                        ? `Ordem aberta em ${activeOperation.direction === 'CALL' ? 'COMPRA' : 'VENDA'} (${formatPrice(activeOperation.entryPrice)})`
                        : telemetry.consensusSignal === 'CALL'
                        ? `Luz de Entrada: Sinal de COMPRA (${telemetry.consensusStrengthPct}%)`
                        : telemetry.consensusSignal === 'PUT'
                        ? `Luz de Entrada: Sinal de VENDA (${telemetry.consensusStrengthPct}%)`
                        : 'Luz de Entrada: Aguardando ponto ideal'}
                    </span>
                  </div>

                  {/* Notificação de Saída na Ordem de Compra e Venda */}
                  {orderExitNotice.phase !== 'none' && (
                    <div
                      className={`rounded-lg border px-3 py-2.5 flex items-start gap-2 text-xs ${
                        orderExitNotice.tone === 'emerald'
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                          : orderExitNotice.tone === 'rose'
                          ? 'bg-rose-500/15 border-rose-500/45 text-rose-200'
                          : 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                      }`}
                    >
                      <BellRing className="w-4 h-4 shrink-0 mt-0.5 animate-pulse" />
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold">{orderExitNotice.title}</div>
                        <div className="text-[11px] opacity-90">{orderExitNotice.detail}</div>
                      </div>
                    </div>
                  )}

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
                      className={`py-3 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer transition-shadow ${
                        !activeOperation && telemetry.consensusSignal === 'CALL'
                          ? 'ring-2 ring-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.45)]'
                          : ''
                      }`}
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      Entrada Compra
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(activeOperation)}
                      onClick={() => void handleManualAction('PUT')}
                      className={`py-3 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer transition-shadow ${
                        !activeOperation && telemetry.consensusSignal === 'PUT'
                          ? 'ring-2 ring-rose-300 shadow-[0_0_16px_rgba(244,63,94,0.45)]'
                          : ''
                      }`}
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

        {activeTab !== 'mesa' && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111827] border border-slate-800 rounded-xl px-4 py-3">
            <button
              type="button"
              onClick={() => setActiveTab('mesa')}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Voltar para Tela Principal (Mesa Forex)
            </button>
            <span className="text-xs text-slate-400">
              Suas configurações são aplicadas automaticamente na operação
            </span>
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

        {activeTab !== 'mesa' && (
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={() => setActiveTab('mesa')}
              className="px-5 py-2.5 rounded-lg bg-[#111827] border border-sky-500/50 hover:bg-sky-600 hover:border-sky-500 text-sky-300 hover:text-white text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Voltar para Tela Principal
            </button>
          </div>
        )}
      </main>
      <OfflineIndicator />
    </div>
  );
}

export default App;
