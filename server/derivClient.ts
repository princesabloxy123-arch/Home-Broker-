import WebSocket from 'ws';
import {
  BlockedParallelEvent,
  CandlePoint,
  DerivAccountSummary,
  DerivAuditReport,
  DerivConnectionState,
  DerivPortfolioSummaryItem,
  DerivStatementEntry,
  DerivSymbolInfo,
  PurchaseTelemetryEvent,
  SessionGuardState,
  TickPoint,
} from '../src/types/trading.ts';
import { sessionGuard } from './sessionGuard.ts';
import { store } from './store.ts';

type ListenerMap = {
  tick: (tick: TickPoint) => void;
  candles: (candles: CandlePoint[]) => void;
  connection: (state: DerivConnectionState) => void;
  symbols: (symbols: DerivSymbolInfo[]) => void;
  profitTable: (items: any[]) => void;
  auditReport: (report: DerivAuditReport) => void;
  sessionGuard: (state: SessionGuardState) => void;
  parallelBlocked: (ev: BlockedParallelEvent) => void;
  purchaseFeed: (ev: PurchaseTelemetryEvent) => void;
  externalBuyDetected: (ev: {
    contractId: number;
    symbol: string;
    direction: 'CALL' | 'PUT' | null;
    contractType: 'CALL' | 'PUT' | 'MULTUP' | 'MULTDOWN';
    contractEngine: 'multiplier' | 'risefall';
    amount: number;
    durationTicks?: number;
    multiplierValue?: number;
    source: 'stream_deriv' | 'extrato_deriv';
    isLive: boolean;
    pnl?: number;
    outcome?: 'win' | 'unknown';
  }) => void;
  contractUpdate: (poc: {
    contractId: number;
    isSold: boolean;
    profit: number;
    sellPrice: number;
    currentSpot: number;
    isValidToSell: boolean;
  }) => void;
};

const MARKET_DISPLAY_PT: Record<string, string> = {
  indices: 'Bolsas Globais (Índices)',
  forex: 'Forex (Moedas)',
  commodities: 'Commodities (Metais)',
  cryptocurrency: 'Criptomoedas',
  synthetic_index: 'Índices Sintéticos',
};

const SUBMARKET_DISPLAY_PT: Record<string, string> = {
  americas_OTC: 'Bolsas Américas (OTC)',
  europe_OTC: 'Bolsas Europa (OTC)',
  asia_oceania_OTC: 'Bolsas Ásia/Oceania (OTC)',
  major_pairs: 'Pares Principais',
  minor_pairs: 'Pares Secundários',
  forex_basket: 'Cestas Forex',
  metals: 'Metais Preciosos',
  commodity_basket: 'Cesta Commodities',
  non_stable_coin: 'Cripto USD',
  random_index: 'Volatility',
  crash_index: 'Crash & Boom',
  jump_index: 'Jump Index',
  step_index: 'Step Index',
  range_index: 'Range Break',
  random_daily: 'Daily Reset',
};

const FALLBACK_SYMBOLS: DerivSymbolInfo[] = [
  { symbol: 'R_100', displayName: 'Volatility 100 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.01 },
  { symbol: 'R_75', displayName: 'Volatility 75 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.0001 },
  { symbol: 'R_50', displayName: 'Volatility 50 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.0001 },
  { symbol: 'R_25', displayName: 'Volatility 25 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.001 },
  { symbol: 'R_10', displayName: 'Volatility 10 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.001 },
  { symbol: '1HZ100V', displayName: 'Volatility 100 (1s) Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.01 },
  { symbol: 'OTC_DJI', displayName: 'Wall Street 30', market: 'indices', marketDisplay: 'Bolsas Globais (Índices)', submarket: 'americas_OTC', submarketDisplay: 'Bolsas Américas (OTC)', exchangeOpen: true, pip: 0.01 },
  { symbol: 'frxXAUUSD', displayName: 'Gold/USD', market: 'commodities', marketDisplay: 'Commodities (Metais)', submarket: 'metals', submarketDisplay: 'Metais Preciosos', exchangeOpen: true, pip: 0.01 },
  { symbol: 'cryBTCUSD', displayName: 'BTC/USD', market: 'cryptocurrency', marketDisplay: 'Criptomoedas', submarket: 'non_stable_coin', submarketDisplay: 'Cripto USD', exchangeOpen: true, pip: 0.01 },
];

const DERIV_OPTIONS_BASE = 'https://api.derivws.com';
const DERIV_PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';

export class DerivClient {
  private ws: WebSocket | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reqCounter = 1;
  private pendingRequests = new Map<
    number,
    { resolve: (data: any) => void; reject: (err: Error) => void }
  >();
  private tickSubscriptionId: string | null = null;

  private ticks: TickPoint[] = [];
  private candles: CandlePoint[] = [];
  private symbols: DerivSymbolInfo[] = [...FALLBACK_SYMBOLS];

  private state: DerivConnectionState;
  private listeners: Partial<ListenerMap> = {};
  private connectSeq = 0;
  private lastAuditReport: DerivAuditReport | null = null;
  private circuitBreakerTripped = false;
  private circuitBreakerReason: string | null = null;
  private sessionStartEpoch = Math.floor(Date.now() / 1000);
  private pendingSessionBuy = false;
  private validMultiplierCache = new Map<string, number>();

  constructor() {
    const cfg = store.get().derivConfig;
    this.state = {
      wsConnected: false,
      authorized: false,
      authStatus: 'authorizing',
      authMessage: 'Conectando à Deriv Options API...',
      email: cfg.email,
      accountId: cfg.accountId,
      appId: cfg.appId || '34YIWVvmbL4jHXAqOHX1A',
      tokenMasked: store.maskToken(cfg.token),
      activeLoginId: cfg.activeLoginId,
      activeMode: cfg.activeMode,
      demoBalance: cfg.demoBalance,
      realBalance: cfg.realBalance,
      accounts: [],
      autoReconnect: cfg.autoReconnect,
      lastSyncEpoch: Math.floor(Date.now() / 1000),
      openPositionsCount: 0,
      lastOrderError: null,
    };
  }

  public on<K extends keyof ListenerMap>(event: K, cb: ListenerMap[K]) {
    this.listeners[event] = cb;
  }

  public getState(): DerivConnectionState {
    const demoDisplayed = sessionGuard.getDisplayedBalance('demo');
    const realDisplayed = sessionGuard.getDisplayedBalance('real');
    const isolate = sessionGuard.isSessionOnlyAccounting();
    return {
      ...this.state,
      demoBalance: demoDisplayed > 0 ? demoDisplayed : this.state.demoBalance,
      realBalance: realDisplayed > 0 ? realDisplayed : this.state.realBalance,
      accounts: this.state.accounts.map((a) => ({
        ...a,
        balance: isolate
          ? a.isVirtual
            ? demoDisplayed || a.balance
            : realDisplayed || a.balance
          : a.balance,
      })),
    };
  }

  public getAuditReport(): DerivAuditReport | null {
    return this.lastAuditReport;
  }

  public isCircuitBreakerTripped(): { tripped: boolean; reason: string | null } {
    return { tripped: this.circuitBreakerTripped, reason: this.circuitBreakerReason };
  }

  public resetCircuitBreaker(): DerivAuditReport | null {
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = null;
    if (this.lastAuditReport) {
      this.lastAuditReport = {
        ...this.lastAuditReport,
        circuitBreakerTripped: false,
        circuitBreakerReason: null,
      };
      this.listeners.auditReport?.(this.lastAuditReport);
    }
    return this.lastAuditReport;
  }

  public clearAuditLosses(): void {
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = null;
    if (this.lastAuditReport) {
      const updatedReport: DerivAuditReport = {
        ...this.lastAuditReport,
        mismatchedTradesCount: 0,
        duplicateOrdersDetected: 0,
        circuitBreakerTripped: false,
        circuitBreakerReason: null,
        findings: [
          'Varredura limpa.',
        ],
        statement: this.lastAuditReport.statement.map((s) => ({
          ...s,
          auditStatus: s.auditStatus === 'mismatch' ? 'ok' : s.auditStatus,
        })),
      };
      this.lastAuditReport = updatedReport;
      this.listeners.auditReport?.(updatedReport);
    }
  }

  public getTicks(): TickPoint[] {
    return this.ticks;
  }

  public getCandles(): CandlePoint[] {
    return this.candles;
  }

  public getSymbols(): DerivSymbolInfo[] {
    return this.symbols;
  }

  public getSymbolMeta(symbol: string): {
    marketDisplay: string;
    submarketDisplay: string;
  } {
    const found = this.symbols.find((s) => s.symbol === symbol);
    if (found) {
      return {
        marketDisplay: found.marketDisplay,
        submarketDisplay: found.submarketDisplay,
      };
    }
    return {
      marketDisplay: 'Deriv OTC',
      submarketDisplay: 'Mercado Deriv',
    };
  }

  public parseExternalOrderDetails(raw: {
    shortcode?: string;
    longcode?: string;
    display_name?: string;
    symbol?: string;
    amount?: number;
  }): {
    direction: 'CALL' | 'PUT' | null;
    contractType: 'CALL' | 'PUT' | 'MULTUP' | 'MULTDOWN';
    contractEngine: 'multiplier' | 'risefall';
    durationTicks?: number;
    multiplierValue?: number;
  } {
    const sc = String(raw.shortcode || '').toUpperCase();
    const lc = String(raw.longcode || '').toUpperCase();
    const dn = String(raw.display_name || '').toUpperCase();
    const combined = `${sc} ${lc} ${dn}`;

    const isMultUp = /\bMULTUP\b/.test(combined) || sc.startsWith('MULTUP_');
    const isMultDown = /\bMULTDOWN\b/.test(combined) || sc.startsWith('MULTDOWN_');
    const isCall = isMultUp || /\b(CALL|CALLE|HIGHER|RISE)\b/.test(combined) || sc.startsWith('CALL_');
    const isPut = isMultDown || /\b(PUT|PUTE|LOWER|FALL)\b/.test(combined) || sc.startsWith('PUT_');

    let direction: 'CALL' | 'PUT' | null = null;
    if (isMultUp || (isCall && !isPut)) direction = 'CALL';
    else if (isMultDown || isPut) direction = 'PUT';

    const contractEngine: 'multiplier' | 'risefall' =
      isMultUp || isMultDown ? 'multiplier' : 'risefall';
    const contractType: 'CALL' | 'PUT' | 'MULTUP' | 'MULTDOWN' =
      contractEngine === 'multiplier'
        ? direction === 'PUT'
          ? 'MULTDOWN'
          : 'MULTUP'
        : direction === 'PUT'
        ? 'PUT'
        : 'CALL';

    let durationTicks: number | undefined;
    const scTickMatch = sc.match(/_(\d+)T(?:_|$)/) || lc.match(/(\d+)\s+TICKS?/);
    if (scTickMatch) {
      const n = Number(scTickMatch[1]);
      if (Number.isFinite(n) && n >= 1 && n <= 30) durationTicks = n;
    }

    let multiplierValue: number | undefined;
    if (contractEngine === 'multiplier') {
      const multMatch = sc.match(/^MULT(?:UP|DOWN)_[A-Z0-9_]+?_[\d.]+_(\d{2,4})_/);
      if (multMatch) {
        const m = Number(multMatch[1]);
        if (Number.isFinite(m) && m >= 10 && m <= 1000) multiplierValue = m;
      }
    }

    return {
      direction,
      contractType,
      contractEngine,
      durationTicks,
      multiplierValue,
    };
  }

  public applyMirrorPnl(mode: 'demo' | 'real', pnl: number): DerivConnectionState {
    sessionGuard.recordSessionTrade(mode, pnl);
    const nextDemo = sessionGuard.getDisplayedBalance('demo');
    const nextReal = sessionGuard.getDisplayedBalance('real');
    const cfg = store.get().derivConfig;
    if (mode === 'demo') {
      const next = nextDemo > 0 ? nextDemo : Number((this.state.demoBalance + pnl).toFixed(2));
      this.state.demoBalance = next;
      cfg.demoBalance = next;
    } else {
      const next = nextReal > 0 ? nextReal : Number(Math.max(0, this.state.realBalance + pnl).toFixed(2));
      this.state.realBalance = next;
      cfg.realBalance = next;
    }
    store.save();
    this.emitConnection();
    this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
    return this.getState();
  }

  public async connect(): Promise<void> {
    this.cleanupTimers();
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.terminate();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const cfg = store.get().derivConfig;
    const appId = (cfg.appId || cfg.accountId || '34YIWVvmbL4jHXAqOHX1A').trim();
    const token = (cfg.token || '').trim();

    this.state = {
      ...this.state,
      wsConnected: false,
      authorized: false,
      authStatus: 'authorizing',
      authMessage: `Autenticando conta Deriv (App ID ${appId})...`,
      email: cfg.email,
      accountId: cfg.accountId,
      appId,
      tokenMasked: store.maskToken(token),
      activeMode: cfg.activeMode,
      demoBalance: cfg.demoBalance,
      realBalance: cfg.realBalance,
      autoReconnect: cfg.autoReconnect,
      lastOrderError: null,
    };
    this.emitConnection();

    let wsUrl = DERIV_PUBLIC_WS;
    let isPatOtpAuthorized = false;

    if (token.startsWith('pat_')) {
      try {
        const accRes = await fetch(`${DERIV_OPTIONS_BASE}/trading/v1/options/accounts`, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Deriv-App-ID': appId,
          },
        });

        if (accRes.ok) {
          const accJson = (await accRes.json()) as { data?: any[] };
          const rawAccounts = Array.isArray(accJson.data) ? accJson.data : [];

          const mapped: DerivAccountSummary[] = rawAccounts.map((a) => ({
            loginid: String(a.account_id),
            currency: String(a.currency || 'USD'),
            isVirtual: a.account_type === 'demo',
            balance: Number(a.balance || 0),
            accountType: a.account_type === 'demo' ? 'Demo (Virtual)' : 'Real',
          }));

          const demoAcc = mapped.find((a) => a.isVirtual);
          const realAcc = mapped.find((a) => !a.isVirtual);
          sessionGuard.reanchorBalancesFromDeriv(demoAcc?.balance, realAcc?.balance);
          if (demoAcc) {
            const dispDemo = sessionGuard.getDisplayedBalance('demo');
            this.state.demoBalance = dispDemo;
            cfg.demoBalance = dispDemo;
          }
          if (realAcc) {
            const dispReal = sessionGuard.getDisplayedBalance('real');
            this.state.realBalance = dispReal;
            cfg.realBalance = dispReal;
          }
          this.state.accounts = mapped;

          const targetAcc =
            (cfg.activeMode === 'real' ? realAcc : demoAcc) || mapped[0];

          if (targetAcc) {
            this.state.activeLoginId = targetAcc.loginid;
            cfg.activeLoginId = targetAcc.loginid;
            store.save();

            const otpRes = await fetch(
              `${DERIV_OPTIONS_BASE}/trading/v1/options/accounts/${encodeURIComponent(
                targetAcc.loginid
              )}/otp`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Deriv-App-ID': appId,
                },
              }
            );

            if (otpRes.ok) {
              const otpJson = (await otpRes.json()) as { data?: { url?: string } };
              if (otpJson.data?.url) {
                wsUrl = otpJson.data.url;
                isPatOtpAuthorized = true;
                this.state.authorized = true;
                this.state.authStatus = 'connected';
                this.state.authMessage = `Conectado na Deriv (${targetAcc.loginid} · ${targetAcc.accountType}) · Demo & Real atualizadas`;
              }
            } else {
              const errTxt = await otpRes.text();
              this.state.authMessage = `Contas carregadas (${mapped.length}), erro OTP: ${errTxt}`;
            }
          }
        } else {
          const errText = await accRes.text();
          this.state.authStatus = 'public_stream';
          this.state.authMessage = `Feed Deriv ao vivo ativo. Falha ao autenticar PAT (${accRes.status}: ${errText})`;
        }
      } catch (err: any) {
        this.state.authStatus = 'public_stream';
        this.state.authMessage = `Feed público Deriv ativo (${err.message})`;
      }
    } else if (token.length > 0) {
      const numericAppId = /^\d+$/.test(appId) ? appId : '1089';
      wsUrl = `wss://ws.derivws.com/websockets/v3?app_id=${numericAppId}`;
    }

    await this.openWebSocketAndWaitAuth(wsUrl, isPatOtpAuthorized, token);
  }

  public async refreshAccountsAndBalances(forceReanchor = true): Promise<DerivConnectionState> {
    const cfg = store.get().derivConfig;
    const appId = (cfg.appId || cfg.accountId || '34YIWVvmbL4jHXAqOHX1A').trim();
    const token = (cfg.token || '').trim();

    if (!token) {
      this.state.authMessage = 'Informe um token API da Deriv para puxar suas contas Demo e Real.';
      this.emitConnection();
      return this.getState();
    }

    if (token.startsWith('pat_')) {
      try {
        const accRes = await fetch(`${DERIV_OPTIONS_BASE}/trading/v1/options/accounts`, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Deriv-App-ID': appId,
          },
        });
        if (accRes.ok) {
          const accJson = (await accRes.json()) as { data?: any[] };
          const rawAccounts = Array.isArray(accJson.data) ? accJson.data : [];
          const mapped: DerivAccountSummary[] = rawAccounts.map((a) => ({
            loginid: String(a.account_id),
            currency: String(a.currency || 'USD'),
            isVirtual: a.account_type === 'demo',
            balance: Number(a.balance || 0),
            accountType: a.account_type === 'demo' ? 'Demo (Virtual)' : 'Real',
          }));
          const demoAcc = mapped.find((a) => a.isVirtual);
          const realAcc = mapped.find((a) => !a.isVirtual);
          if (forceReanchor) {
            sessionGuard.reanchorBalancesFromDeriv(demoAcc?.balance, realAcc?.balance);
          } else {
            if (demoAcc) sessionGuard.syncRawDerivBalance('demo', demoAcc.balance);
            if (realAcc) sessionGuard.syncRawDerivBalance('real', realAcc.balance);
          }
          if (demoAcc) {
            const dispDemo = sessionGuard.getDisplayedBalance('demo');
            this.state.demoBalance = dispDemo;
            cfg.demoBalance = dispDemo;
          }
          if (realAcc) {
            const dispReal = sessionGuard.getDisplayedBalance('real');
            this.state.realBalance = dispReal;
            cfg.realBalance = dispReal;
          }
          this.state.accounts = mapped;
          this.state.lastSyncEpoch = Math.floor(Date.now() / 1000);
          const targetAcc =
            (cfg.activeMode === 'real' ? realAcc : demoAcc) || mapped[0];
          if (targetAcc) {
            this.state.activeLoginId = targetAcc.loginid;
            cfg.activeLoginId = targetAcc.loginid;
            this.state.authMessage = `Contas Deriv sincronizadas (${mapped.length}) · Demo $${(demoAcc?.balance ?? 0).toFixed(2)} · Real $${(realAcc?.balance ?? 0).toFixed(2)}`;
          }
          store.save();
          await this.refreshPortfolioCount().catch(() => {});
          this.emitConnection();
          this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
          if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
            await this.connect();
          }
          return this.getState();
        }
        const errText = await accRes.text();
        this.state.authMessage = `Erro ao puxar contas Deriv (${accRes.status}: ${errText})`;
        this.emitConnection();
        return this.getState();
      } catch (err: any) {
        this.state.authMessage = `Falha ao atualizar contas Deriv: ${err?.message || err}`;
        this.emitConnection();
        return this.getState();
      }
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.state.authorized) {
      try {
        await this.syncClassicAllAccounts(forceReanchor);
        await this.refreshPortfolioCount().catch(() => {});
        return this.getState();
      } catch {
        // fallback to full reconnect
      }
    }
    await this.connect();
    return this.getState();
  }

  private async syncClassicAllAccounts(forceReanchor = false): Promise<void> {
    const balAll = await this.sendRaw({ balance: 1, account: 'all' });
    const accountsObj = balAll?.balance?.accounts as Record<string, any> | undefined;
    if (accountsObj && typeof accountsObj === 'object') {
      const mapped: DerivAccountSummary[] = Object.entries(accountsObj).map(([loginid, info]) => {
        const isVirtual =
          Number(info?.demo_account) === 1 ||
          loginid.startsWith('VRTC') ||
          loginid.startsWith('VRT') ||
          loginid.startsWith('DOT');
        return {
          loginid,
          currency: String(info?.currency || 'USD'),
          isVirtual,
          balance: Number(info?.balance || 0),
          accountType: isVirtual ? 'Demo (Virtual)' : 'Real',
        };
      });
      const demoAcc = mapped.find((a) => a.isVirtual);
      const realAcc = mapped.find((a) => !a.isVirtual);
      if (forceReanchor) {
        sessionGuard.reanchorBalancesFromDeriv(demoAcc?.balance, realAcc?.balance);
      } else {
        if (demoAcc) sessionGuard.syncRawDerivBalance('demo', demoAcc.balance);
        if (realAcc) sessionGuard.syncRawDerivBalance('real', realAcc.balance);
      }
      if (demoAcc) {
        const dispDemo = sessionGuard.getDisplayedBalance('demo');
        this.state.demoBalance = dispDemo;
        store.get().derivConfig.demoBalance = dispDemo;
      }
      if (realAcc) {
        const dispReal = sessionGuard.getDisplayedBalance('real');
        this.state.realBalance = dispReal;
        store.get().derivConfig.realBalance = dispReal;
      }
      this.state.accounts = mapped;
      this.state.lastSyncEpoch = Math.floor(Date.now() / 1000);
      store.save();
      this.emitConnection();
      this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
    }
  }

  private async openWebSocketAndWaitAuth(
    wsUrl: string,
    isPatOtpAuthorized: boolean,
    token: string
  ): Promise<void> {
    if (isPatOtpAuthorized || !token) {
      this.openWebSocket(wsUrl, isPatOtpAuthorized, token);
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = setTimeout(done, 4500);
      this.openWebSocket(wsUrl, isPatOtpAuthorized, token, () => {
        clearTimeout(timer);
        done();
      });
    });
  }

  private openWebSocket(
    wsUrl: string,
    isPatOtpAuthorized: boolean,
    token: string,
    onReady?: () => void
  ) {
    const mySeq = ++this.connectSeq;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.on('open', async () => {
      if (mySeq !== this.connectSeq) {
        onReady?.();
        return;
      }
      try {
        this.state.wsConnected = true;
        this.state.lastSyncEpoch = Math.floor(Date.now() / 1000);
        if (!isPatOtpAuthorized) {
          this.state.authStatus = 'public_stream';
          if (!token) {
            this.state.authMessage = 'Feed público Deriv ao vivo ativo.';
          }
        }
        this.emitConnection();

        this.pingTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.sendRaw({ ping: 1 }).catch(() => {});
          }
        }, 25000);

        await this.bootstrapMarketAndAuth(isPatOtpAuthorized, token);
      } catch (err: any) {
        console.warn('Deriv bootstrap interrompido:', err?.message || err);
      } finally {
        onReady?.();
      }
    });

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());
        this.handleMessage(msg);
      } catch (err) {
        console.error('Erro ao decodificar mensagem Deriv:', err);
      }
    });

    ws.on('close', () => {
      if (mySeq !== this.connectSeq) return;
      this.state.wsConnected = false;
      this.state.authorized = false;
      this.tickSubscriptionId = null;
      this.state.authMessage = 'Conexão Deriv encerrada. Reconectando automaticamente...';
      this.emitConnection();
      this.scheduleReconnect();
    });

    ws.on('error', (err) => {
      if (mySeq !== this.connectSeq) return;
      this.state.wsConnected = false;
      this.state.authMessage = `Erro WebSocket Deriv: ${err.message}`;
      this.emitConnection();
    });
  }

  private scheduleReconnect() {
    if (!store.get().derivConfig.autoReconnect) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, 4000);
  }

  private cleanupTimers() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const [, p] of this.pendingRequests) {
      p.reject(new Error('Conexão reiniciada'));
    }
    this.pendingRequests.clear();
  }

  private sendRaw(payload: Record<string, any>): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return reject(new Error('WebSocket Deriv desconectado'));
      }
      const req_id = this.reqCounter++;
      const timeout = setTimeout(() => {
        if (this.pendingRequests.has(req_id)) {
          this.pendingRequests.delete(req_id);
          reject(new Error(`Timeout Deriv (${Object.keys(payload)[0]})`));
        }
      }, 12000);

      this.pendingRequests.set(req_id, {
        resolve: (data) => {
          clearTimeout(timeout);
          resolve(data);
        },
        reject: (err) => {
          clearTimeout(timeout);
          reject(err);
        },
      });

      this.ws.send(JSON.stringify({ ...payload, req_id }));
    });
  }

  private handleMessage(msg: any) {
    if (msg.req_id && this.pendingRequests.has(msg.req_id)) {
      const pending = this.pendingRequests.get(msg.req_id)!;
      this.pendingRequests.delete(msg.req_id);
      if (msg.error) {
        pending.reject(new Error(`${msg.error.code || 'DerivError'}: ${msg.error.message}`));
      } else {
        pending.resolve(msg);
      }
    }

    if (msg.msg_type === 'tick' && msg.tick) {
      if (msg.subscription?.id) {
        this.tickSubscriptionId = msg.subscription.id;
      }
      const prev = this.ticks[this.ticks.length - 1];
      const quote = Number(msg.tick.quote);
      const delta = prev ? Number((quote - prev.quote).toFixed(6)) : 0;
      const pulseDir: 1 | -1 | 0 = delta > 0 ? 1 : delta < 0 ? -1 : 0;
      const point: TickPoint = {
        epoch: Number(msg.tick.epoch),
        quote,
        symbol: msg.tick.symbol,
        delta,
        pulseDir,
      };
      this.ticks.push(point);
      if (this.ticks.length > 160) {
        this.ticks = this.ticks.slice(-160);
      }
      this.updateLiveCandle(point);
      this.state.lastSyncEpoch = point.epoch;
      this.listeners.tick?.(point);
    } else if (msg.msg_type === 'balance' && msg.balance) {
      const bal = Number(msg.balance.balance);
      const loginid = String(msg.balance.loginid || this.state.activeLoginId);
      const isVirtual =
        loginid.startsWith('DOT') ||
        loginid.startsWith('VRTC') ||
        loginid.startsWith('VRT');
      const mode: 'demo' | 'real' = isVirtual ? 'demo' : 'real';
      sessionGuard.syncRawDerivBalance(mode, bal);
      const disp = sessionGuard.getDisplayedBalance(mode);

      if (sessionGuard.isSessionOnlyAccounting() && Math.abs(bal - disp) > 0.01) {
        sessionGuard.incrementBlockedPacket();
      }

      if (isVirtual) {
        this.state.demoBalance = disp;
        store.get().derivConfig.demoBalance = disp;
      } else {
        this.state.realBalance = disp;
        store.get().derivConfig.realBalance = disp;
      }
      this.state.accounts = this.state.accounts.map((a) =>
        a.loginid === loginid
          ? { ...a, balance: sessionGuard.isSessionOnlyAccounting() ? disp : bal }
          : a
      );
      store.save();
      this.emitConnection();
      this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
    } else if (msg.msg_type === 'transaction' && msg.transaction?.contract_id) {
      this.handleLiveDerivTransaction(msg.transaction).catch(() => {});
    } else if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
      const poc = msg.proposal_open_contract;
      const pocId = Number(poc.contract_id || 0);
      if (pocId && sessionGuard.isSessionContract(pocId)) {
        this.listeners.contractUpdate?.({
          contractId: pocId,
          isSold: Boolean(poc.is_sold),
          profit: Number(poc.profit || 0),
          sellPrice: Number(poc.sell_price || poc.bid_price || 0),
          currentSpot: Number(poc.current_spot || 0),
          isValidToSell: Boolean(poc.is_valid_to_sell),
        });
      }
    }
  }

  private updateLiveCandle(tick: TickPoint) {
    const bucketEpoch = Math.floor(tick.epoch / 60) * 60;
    const last = this.candles[this.candles.length - 1];
    if (!last || last.epoch < bucketEpoch) {
      this.candles.push({
        epoch: bucketEpoch,
        open: tick.quote,
        high: tick.quote,
        low: tick.quote,
        close: tick.quote,
      });
      if (this.candles.length > 80) {
        this.candles = this.candles.slice(-80);
      }
    } else {
      last.high = Math.max(last.high, tick.quote);
      last.low = Math.min(last.low, tick.quote);
      last.close = tick.quote;
    }
    this.listeners.candles?.(this.candles);
  }

  private async bootstrapMarketAndAuth(isPatOtpAuthorized: boolean, token: string) {
    try {
      const symRes = await this.sendRaw({ active_symbols: 'full' });
      if (Array.isArray(symRes.active_symbols)) {
        const marketOrder: Record<string, number> = {
          indices: 1,
          forex: 2,
          commodities: 3,
          cryptocurrency: 4,
          synthetic_index: 5,
        };
        const loaded: DerivSymbolInfo[] = symRes.active_symbols
          .filter((s: any) => s.is_trading_suspended !== 1)
          .map((s: any) => {
            const market = String(s.market || 'synthetic_index');
            const submarket = String(s.submarket || '');
            return {
              symbol: String(s.underlying_symbol || s.symbol),
              displayName: String(s.underlying_symbol_name || s.display_name || s.symbol),
              market,
              marketDisplay: MARKET_DISPLAY_PT[market] || String(s.market_display_name || market),
              submarket,
              submarketDisplay:
                SUBMARKET_DISPLAY_PT[submarket] ||
                String(s.submarket_display_name || submarket || 'Geral'),
              exchangeOpen: s.exchange_is_open === 1,
              pip: Number(s.pip_size || s.pip || 0.01),
            };
          })
          .sort((a: DerivSymbolInfo, b: DerivSymbolInfo) => {
            if (a.exchangeOpen !== b.exchangeOpen) return a.exchangeOpen ? -1 : 1;
            const mA = marketOrder[a.market] ?? 9;
            const mB = marketOrder[b.market] ?? 9;
            if (mA !== mB) return mA - mB;
            return a.displayName.localeCompare(b.displayName);
          });

        if (loaded.length > 0) {
          this.symbols = loaded;
          this.listeners.symbols?.(this.symbols);
        }
      }
    } catch (err: any) {
      console.warn('Deriv active_symbols aviso:', err.message);
    }

    await this.subscribeSymbol(store.get().robotConfig.symbol);

    if (isPatOtpAuthorized) {
      this.sendRaw({ balance: 1, subscribe: 1 })
        .then((balRes) => {
          if (balRes.balance) {
            const bal = Number(balRes.balance.balance);
            const loginid = String(balRes.balance.loginid || this.state.activeLoginId);
            const isVirtual = loginid.startsWith('DOT') || loginid.startsWith('VRTC');
            const mode: 'demo' | 'real' = isVirtual ? 'demo' : 'real';
            sessionGuard.syncRawDerivBalance(mode, bal);
            const disp = sessionGuard.getDisplayedBalance(mode);
            if (isVirtual) {
              this.state.demoBalance = disp;
              store.get().derivConfig.demoBalance = disp;
            } else {
              this.state.realBalance = disp;
              store.get().derivConfig.realBalance = disp;
            }
            store.save();
            this.emitConnection();
            this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
          }
        })
        .catch(() => {});

      // Live Deriv Transaction Stream Firewall (blocks parallel-tab orders in real time)
      this.sendRaw({ transaction: 1, subscribe: 1 })
        .then(() => {
          sessionGuard.setStreamGuardActive(true);
          this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
        })
        .catch(() => {});

      await this.refreshPortfolioCount();

      this.sendRaw({ profit_table: 1, description: 1, limit: 25, sort: 'DESC' })
        .then((pt) => {
          if (Array.isArray(pt.profit_table?.transactions)) {
            this.listeners.profitTable?.(pt.profit_table.transactions);
          }
        })
        .catch(() => {});

      // Run initial real audit scan against Deriv portfolio + profit_table + statement
      this.auditDerivAccount().catch(() => {});
    } else if (token && !token.startsWith('pat_')) {
      try {
        const authRes = await this.sendRaw({ authorize: token });
        if (authRes.authorize) {
          const auth = authRes.authorize;
          this.state.authorized = true;
          this.state.authStatus = 'connected';
          this.state.activeLoginId = auth.loginid;
          if (auth.email) {
            this.state.email = auth.email;
            store.get().derivConfig.email = auth.email;
          }
          const acctList = Array.isArray(auth.account_list) ? auth.account_list : [];
          if (acctList.length > 0) {
            this.state.accounts = acctList.map((a: any) => ({
              loginid: String(a.loginid),
              currency: String(a.currency || 'USD'),
              isVirtual: Number(a.is_virtual) === 1,
              balance: a.loginid === auth.loginid ? Number(auth.balance || 0) : 0,
              accountType: Number(a.is_virtual) === 1 ? 'Demo (Virtual)' : 'Real',
            }));
          }
          const isAuthVirtual = Number(auth.is_virtual) === 1;
          if (isAuthVirtual) {
            sessionGuard.reanchorBalancesFromDeriv(Number(auth.balance || 0), undefined);
          } else {
            sessionGuard.reanchorBalancesFromDeriv(undefined, Number(auth.balance || 0));
          }
          await this.syncClassicAllAccounts(true).catch(() => {});
          this.sendRaw({ balance: 1, subscribe: 1 }).catch(() => {});
          this.state.authMessage = `Conectado na Deriv (${auth.loginid}) · Demo & Real atualizadas`;
          store.save();
          this.emitConnection();
          this.sendRaw({ transaction: 1, subscribe: 1 })
            .then(() => sessionGuard.setStreamGuardActive(true))
            .catch(() => {});
          await this.refreshPortfolioCount();
          this.auditDerivAccount().catch(() => {});
        }
      } catch (err: any) {
        this.state.authMessage = `Falha ao autenticar token Deriv (${err.message})`;
        this.emitConnection();
      }
    }
  }

  private async handleLiveDerivTransaction(tx: any): Promise<void> {
    const contractId = Number(tx.contract_id || 0);
    if (!contractId) return;

    // Wait briefly if our own session buy is mid-flight so buyRes registers contractId first
    if (this.pendingSessionBuy) {
      await new Promise((r) => setTimeout(r, 250));
    }

    if (sessionGuard.isSessionContract(contractId)) {
      return;
    }

    // Parallel / external order detected directly on Deriv's live stream!
    const actionType = String(tx.action || tx.action_type || 'buy');
    const amount = Number(tx.amount || 0);
    const symbol = String(tx.symbol || store.get().robotConfig.symbol);
    const timeSec = Number(tx.transaction_time || Math.floor(Date.now() / 1000));
    let reason = 'Pacote Deriv de aba paralela bloqueado na contagem Demo/Real';

    sessionGuard.incrementBlockedPacket();

    let neutralized = false;
    const postWinActive = sessionGuard.isPostWinLockActive();
    if (
      actionType === 'buy' &&
      (sessionGuard.isAutoNeutralizeEnabled() || postWinActive) &&
      timeSec >= this.sessionStartEpoch
    ) {
      try {
        await this.sendRaw({ sell: contractId, price: 0 });
        sessionGuard.incrementNeutralized();
        neutralized = true;
        reason = postWinActive
          ? 'Trava Pós-WIN: ordem paralela interceptada e vendida na Deriv'
          : 'Ordem paralela interceptada e neutralizada (vendida) na Deriv';
      } catch {
        reason = postWinActive
          ? 'Trava Pós-WIN: ordem externa isolada da sessão (não vendável antecipadamente na Deriv)'
          : 'Ordem paralela bloqueada do painel (contrato não vendável antes do prazo na Deriv)';
      }
    }

    sessionGuard.recordPostWinExternalOrder({
      contractId,
      symbol,
      actionType,
      amountUsd: Math.abs(amount),
      neutralized,
      timestampMs: timeSec > 1e12 ? timeSec : timeSec * 1000,
    });

    if (
      !(store.get().robotConfig.scannerWinOnlyEnabled ?? true) &&
      (actionType === 'sell' || amount <= 0)
    ) {
      sessionGuard.recordLossServerEntry({
        id: `loss_ext_${tx.transaction_id || contractId}_${Date.now()}`,
        contractId,
        symbol,
        origin: 'externo_paralelo',
        actionType: actionType.toUpperCase(),
        stake: Math.abs(amount),
        lossAmount: Math.abs(amount),
        status: neutralized ? 'Bloqueado & Neutralizado' : 'Bloqueado da Sessão',
        reason,
        timestamp: timeSec > 1e12 ? timeSec : timeSec * 1000,
      });
    }

    const isNew = sessionGuard.expelParallelOrder({
      id: `live_tx_${tx.transaction_id || contractId}_${Date.now()}`,
      contractId,
      timeEpoch: timeSec > 1e12 ? timeSec : timeSec * 1000,
      symbol,
      actionType,
      amount,
      shortcode: String(tx.longcode || tx.display_name || `${actionType.toUpperCase()}_${symbol}`),
      reason,
    });

    if (isNew || timeSec >= this.sessionStartEpoch) {
      const blockedEv = sessionGuard.recordBlockedAttempt({
        sourceTabId: 'stream_deriv_paralelo',
        sourceLabel: `Aba/Instância Paralela Deriv (#${contractId})`,
        actionAttempted: `${actionType.toUpperCase()} ${symbol} (Contrato #${contractId})`,
        contractId,
        symbol,
        amount,
        blockedWhere: 'Stream Deriv',
        reason,
      });
      this.listeners.parallelBlocked?.(blockedEv);
    }

    if (actionType === 'buy') {
      const meta = this.getSymbolMeta(symbol);
      const pEv = sessionGuard.recordPurchaseTelemetry({
        id: `p_ext_${contractId}_${Date.now()}`,
        contractId,
        symbol,
        marketDisplay: meta.marketDisplay,
        submarketDisplay: meta.submarketDisplay,
        directionOrAction: 'BUY EXTERNO / PARALELO',
        amount: Math.abs(amount),
        syncedInSession: false,
        syncLabel: 'Não Sincronizada (Paralela/Externa)',
        originCountry: 'Oculto pela API Deriv',
        originCity: 'Não exposto pela Deriv',
        originRegion: 'Stream externo no mesmo token',
        serverHost: `api.derivws.com (Stream Externo · App ${this.state.appId})`,
        directOnExchange: 'Não — Contrato OTC Deriv (stream paralelo)',
        executiveStatus: 'Não verificável (Deriv não informa cargo/executivo externo)',
        timestamp: timeSec > 1e12 ? timeSec : timeSec * 1000,
      });
      this.listeners.purchaseFeed?.(pEv);

      const parsed = this.parseExternalOrderDetails({
        shortcode: tx.shortcode,
        longcode: tx.longcode,
        display_name: tx.display_name,
        symbol,
        amount,
      });
      this.listeners.externalBuyDetected?.({
        contractId,
        symbol,
        direction: parsed.direction,
        contractType: parsed.contractType,
        contractEngine: parsed.contractEngine,
        amount: Math.abs(amount),
        durationTicks: parsed.durationTicks,
        multiplierValue: parsed.multiplierValue,
        source: 'stream_deriv',
        isLive: timeSec >= this.sessionStartEpoch,
      });
    }

    this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
  }

  public async refreshPortfolioCount(): Promise<number> {
    if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return 0;
    }
    try {
      const pRes = await this.sendRaw({ portfolio: 1 });
      const count = Array.isArray(pRes.portfolio?.contracts)
        ? pRes.portfolio.contracts.length
        : 0;
      this.state.openPositionsCount = count;
      if (count < 100 && this.state.lastOrderError?.includes('OpenPositionLimit')) {
        this.state.lastOrderError = null;
      }
      this.emitConnection();
      return count;
    } catch {
      return this.state.openPositionsCount;
    }
  }

  public async auditDerivAccount(): Promise<DerivAuditReport | null> {
    if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return this.lastAuditReport;
    }

    try {
      const [portRes, ptRes, stRes] = await Promise.all([
        this.sendRaw({ portfolio: 1 }),
        this.sendRaw({ profit_table: 1, description: 1, limit: 40, sort: 'DESC' }),
        this.sendRaw({ statement: 1, description: 1, limit: 50 }),
      ]);

      const data = store.get();
      const knownSet = new Set<number>(data.knownContractIds || []);
      const contracts: any[] = Array.isArray(portRes.portfolio?.contracts)
        ? portRes.portfolio.contracts
        : [];
      const profitItems: any[] = Array.isArray(ptRes.profit_table?.transactions)
        ? ptRes.profit_table.transactions
        : [];
      const statementRaw: any[] = Array.isArray(stRes.statement?.transactions)
        ? stRes.statement.transactions
        : [];

      this.state.openPositionsCount = contracts.length;

      // 1. Portfolio Breakdown (detect external/orphan contracts like parallel tabs or 1HZ100V)
      const breakdownMap = new Map<string, DerivPortfolioSummaryItem>();
      let orphanContractsCount = 0;
      for (const c of contracts) {
        const cType = String(c.contract_type || 'UNKNOWN');
        const sym = String(c.underlying_symbol || c.symbol || 'N/D');
        const key = `${cType}:${sym}`;
        const cId = Number(c.contract_id);
        const owned = sessionGuard.isSessionContract(cId) || knownSet.has(cId);
        if (!sessionGuard.isSessionContract(cId)) {
          sessionGuard.expelParallelOrder({
            id: `port_${cId}`,
            contractId: cId,
            timeEpoch: Number(c.date_start || Math.floor(Date.now() / 1000)) * 1000,
            symbol: sym,
            actionType: cType,
            amount: -Number(c.buy_price || 0),
            shortcode: String(c.shortcode || `${cType}_${sym}`),
            reason: 'Contrato aberto fora desta aba/sessão (expulso da contagem)',
          });
        }
        if (!owned) orphanContractsCount++;

        const existing = breakdownMap.get(key) || {
          key,
          contractType: cType,
          symbol: sym,
          count: 0,
          totalBuyPrice: 0,
          ownedByAppCount: 0,
          externalCount: 0,
        };
        existing.count += 1;
        existing.totalBuyPrice = Number(
          (existing.totalBuyPrice + Number(c.buy_price || 0)).toFixed(2)
        );
        if (owned) existing.ownedByAppCount += 1;
        else existing.externalCount += 1;
        breakdownMap.set(key, existing);
      }

      // 2. Reconcile Profit Table with local operations & feed confirmed WINs to scanner
      const ptByContract = new Map<number, any>();
      for (const item of profitItems) {
        ptByContract.set(Number(item.contract_id), item);
      }
      if (profitItems.length > 0) {
        this.listeners.profitTable?.(profitItems);
      }

      const scannerWinOnly = data.robotConfig.scannerWinOnlyEnabled ?? true;
      let mismatchedTradesCount = 0;
      let reconciledAny = false;
      const purgedIds = new Set<string>();
      for (const op of data.operations) {
        if (!op.contractId || !op.isRealDerivContract) continue;
        const pt = ptByContract.get(Number(op.contractId));
        if (!pt) continue;
        const realPnl = Number((Number(pt.sell_price || 0) - Number(pt.buy_price || 0)).toFixed(2));
        if (scannerWinOnly && realPnl < 0) {
          purgedIds.add(op.id);
          reconciledAny = true;
          continue;
        }
        if (Math.abs(op.pnl - realPnl) > 0.05) {
          mismatchedTradesCount += 1;
          op.pnl = realPnl;
          op.outcome = realPnl >= 0 ? 'win' : 'loss';
          op.exitReason = `Auditado e corrigido pelo Extrato Deriv Real (${
            realPnl >= 0 ? '+' : ''
          }$${realPnl.toFixed(2)})`;
          reconciledAny = true;
        }
      }
      if (purgedIds.size > 0) {
        data.operations = data.operations.filter((o) => !purgedIds.has(o.id));
      }
      if (reconciledAny) {
        store.save();
      }

      // 3. Scan Statement for duplicate simultaneous orders & external buys
      const buyTimes = new Map<string, number>();
      let duplicateOrdersDetected = 0;
      const statementEntries: DerivStatementEntry[] = [];

      for (const tx of statementRaw) {
        const contractId = Number(tx.contract_id || 0);
        const timeSec = Number(tx.transaction_time || 0);
        const timeEpoch = timeSec > 1e12 ? timeSec : timeSec * 1000;
        const actionType = String(tx.action_type || '');
        const amount = Number(tx.amount || 0);
        const balanceAfter = Number(tx.balance_after || 0);
        const shortcode = String(tx.shortcode || '');
        const symMatch = shortcode.match(/^[A-Z]+_([A-Z0-9_]+?)_\d+(?:\.\d+)?_\d{9,}/);
        const symbol = symMatch ? symMatch[1] : data.robotConfig.symbol;

        let auditStatus: DerivStatementEntry['auditStatus'] = 'ok';
        let auditNote = 'Sincronizado';

        if (actionType === 'buy' && contractId > 0) {
          const dupKey = `${timeSec}:${shortcode.slice(0, 18)}`;
          const prevCount = buyTimes.get(dupKey) || 0;
          buyTimes.set(dupKey, prevCount + 1);
          const isInSession = sessionGuard.isSessionContract(contractId);
          if (!sessionGuard.hasPurchaseContract(contractId)) {
            const meta = this.getSymbolMeta(symbol);
            const geo = sessionGuard.getOwnerGeo();
            sessionGuard.recordPurchaseTelemetry({
              id: `p_st_${tx.transaction_id || contractId}`,
              contractId,
              symbol,
              marketDisplay: meta.marketDisplay,
              submarketDisplay: meta.submarketDisplay,
              directionOrAction: isInSession ? 'BUY SESSÃO' : 'BUY EXTRATO EXTERNO',
              amount: Math.abs(amount),
              syncedInSession: isInSession,
              syncLabel: isInSession
                ? 'Sincronizada na Sessão'
                : 'Não Sincronizada (Paralela/Externa)',
              originCountry: isInSession ? geo.country : 'Oculto pela API Deriv',
              originCity: isInSession ? geo.city : 'Não exposto pela Deriv',
              originRegion: isInSession ? geo.region : 'Extrato externo',
              serverHost: isInSession
                ? `${geo.serverHost} → api.derivws.com (App ${this.state.appId})`
                : `api.derivws.com (Outra sessão/token · ${this.state.activeLoginId})`,
              directOnExchange: 'Não — Contrato OTC Deriv (via api.derivws.com)',
              executiveStatus: isInSession
                ? 'Operador Sessão Titular (Não institucional)'
                : 'Não verificável (Deriv não expõe cargo externo)',
              timestamp: timeEpoch,
            });
          }
          if (prevCount >= 1) {
            duplicateOrdersDetected += 1;
            auditStatus = 'duplicate_suspect';
            auditNote = 'Ordem simultânea duplicada (<1s) detectada na Deriv';
            if (!isInSession) {
              sessionGuard.expelParallelOrder({
                id: `st_${tx.transaction_id}`,
                contractId,
                timeEpoch,
                symbol,
                actionType,
                amount,
                shortcode,
                reason: 'Compra paralela duplicada expulsa do painel de valor',
              });
            }
          } else if (!isInSession) {
            auditStatus = 'external_orphan';
            auditNote = 'Ordem aberta fora desta aba/sessão (expulsa)';
            sessionGuard.expelParallelOrder({
              id: `st_${tx.transaction_id}`,
              contractId,
              timeEpoch,
              symbol,
              actionType,
              amount,
              shortcode,
              reason: 'Ordem aberta em aba paralela/externa (excluída da sessão)',
            });
            const parsedSt = this.parseExternalOrderDetails({
              shortcode,
              longcode: tx.longcode,
              symbol,
              amount,
            });
            const ptMatch = ptByContract.get(contractId);
            const ptPnl = ptMatch
              ? Number((Number(ptMatch.sell_price || 0) - Number(ptMatch.buy_price || 0)).toFixed(2))
              : undefined;
            const allowInScanner = !scannerWinOnly || (ptPnl !== undefined && ptPnl > 0);
            if (parsedSt.direction && allowInScanner) {
              this.listeners.externalBuyDetected?.({
                contractId,
                symbol,
                direction: parsedSt.direction,
                contractType: parsedSt.contractType,
                contractEngine: parsedSt.contractEngine,
                amount: Math.abs(amount),
                durationTicks: parsedSt.durationTicks,
                multiplierValue: parsedSt.multiplierValue,
                source: 'extrato_deriv',
                isLive: false,
                pnl: ptPnl,
                outcome: ptPnl !== undefined && ptPnl > 0 ? 'win' : 'unknown',
              });
            }
          }
        } else if (actionType === 'sell' && contractId > 0) {
          const pt = ptByContract.get(contractId);
          if (!sessionGuard.isSessionContract(contractId)) {
            sessionGuard.expelParallelOrder({
              id: `st_sell_${tx.transaction_id}`,
              contractId,
              timeEpoch,
              symbol,
              actionType,
              amount,
              shortcode,
              reason: 'Liquidação externa/aba paralela (não somada ao valor da sessão)',
            });
          }
          if (pt && Number(pt.sell_price || 0) === 0 && Number(pt.buy_price || 0) >= 1) {
            auditStatus = 'mismatch';
            auditNote = `Liquidação Deriv -$${Number(pt.buy_price).toFixed(2)} (Rise/Fall sem venda antecipada)`;
          }
        }

        statementEntries.push({
          transactionId: Number(tx.transaction_id || 0),
          contractId,
          actionType,
          amount,
          balanceAfter,
          timeEpoch,
          shortcode,
          symbol,
          auditStatus,
          auditNote,
        });
      }

      const externalActivitySuspected =
        orphanContractsCount > 0 || duplicateOrdersDetected > 0;

      const findings: string[] = [];
      if (duplicateOrdersDetected > 0) {
        findings.push(
          `${duplicateOrdersDetected} ordem(ns) simultânea(s) duplicada(s) detectada(s) no extrato da Deriv (expulsa(s) do saldo da sessão).`
        );
      }
      if (orphanContractsCount > 0) {
        findings.push(
          `${orphanContractsCount} contrato(s) aberto(s) fora desta aba/sessão (expulso(s) da contagem de valor Real/Demo).`
        );
      }
      if (mismatchedTradesCount > 0) {
        findings.push(
          `${mismatchedTradesCount} operação(ões) corrigida(s) no histórico local para refletir o valor real debitado/creditado no extrato da Deriv.`
        );
      }
      if (findings.length === 0) {
        findings.push(
          'Varredura Deriv limpa: saldo, portfólio e extrato 100% compatíveis com o motor local.'
        );
      }

      // Non-stop mode: quarantine parallel/duplicate orders in sessionGuard WITHOUT freezing the robot
      const hasLiveDuplicate = statementEntries.some(
        (e) =>
          e.auditStatus === 'duplicate_suspect' &&
          Math.floor(e.timeEpoch / 1000) >= this.sessionStartEpoch
      );
      this.circuitBreakerTripped = false;
      this.circuitBreakerReason = hasLiveDuplicate
        ? 'Quarentena Ativa: duplicadas bloqueadas sem interromper o robô.'
        : null;

      const derivBalance =
        statementEntries.length > 0
          ? statementEntries[0].balanceAfter
          : this.state.activeMode === 'demo'
          ? this.state.demoBalance
          : this.state.realBalance;

      if (statementEntries.length > 0) {
        sessionGuard.syncRawDerivBalance(this.state.activeMode, derivBalance);
        const disp = sessionGuard.getDisplayedBalance(this.state.activeMode);
        if (this.state.activeMode === 'demo') {
          this.state.demoBalance = disp;
          data.derivConfig.demoBalance = disp;
        } else {
          this.state.realBalance = disp;
          data.derivConfig.realBalance = disp;
        }
        store.save();
      }

      const report: DerivAuditReport = {
        scannedAt: Date.now(),
        accountId: this.state.activeLoginId || this.state.accountId,
        accountMode: this.state.activeMode,
        derivBalance,
        portfolioCount: contracts.length,
        orphanContractsCount,
        duplicateOrdersDetected,
        mismatchedTradesCount,
        externalActivitySuspected,
        circuitBreakerTripped: this.circuitBreakerTripped,
        circuitBreakerReason: this.circuitBreakerReason,
        portfolioBreakdown: Array.from(breakdownMap.values()),
        findings,
        statement: statementEntries.slice(0, 35),
      };

      this.lastAuditReport = report;
      this.emitConnection();
      this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
      this.listeners.auditReport?.(report);
      return report;
    } catch (err: any) {
      console.warn('Erro na varredura Deriv:', err?.message || err);
      return this.lastAuditReport;
    }
  }

  public async closePortfolioContracts(limit = 15, onlyExternal = false): Promise<{
    closedCount: number;
    remainingCount: number;
    error?: string;
  }> {
    if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return {
        closedCount: 0,
        remainingCount: this.state.openPositionsCount,
        error: 'Conta Deriv não conectada.',
      };
    }

    try {
      const knownSet = new Set<number>(store.get().knownContractIds || []);
      const pRes = await this.sendRaw({ portfolio: 1 });
      const contracts: any[] = Array.isArray(pRes.portfolio?.contracts)
        ? pRes.portfolio.contracts
        : [];
      const filtered = onlyExternal
        ? contracts.filter((c) => !knownSet.has(Number(c.contract_id)))
        : contracts;
      const slice = filtered.slice(0, Math.max(1, limit));
      let closedCount = 0;

      for (const c of slice) {
        try {
          await this.sendRaw({ sell: Number(c.contract_id), price: 0 });
          closedCount++;
        } catch {
          // continue closing remaining eligible contracts
        }
      }

      const remainingCount = await this.refreshPortfolioCount();
      if (remainingCount < 100) {
        this.state.lastOrderError = null;
      }
      this.emitConnection();
      await this.auditDerivAccount();
      return { closedCount, remainingCount };
    } catch (err: any) {
      return {
        closedCount: 0,
        remainingCount: this.state.openPositionsCount,
        error: err.message,
      };
    }
  }

  public async subscribeSymbol(symbol: string): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    if (this.tickSubscriptionId) {
      this.sendRaw({ forget: this.tickSubscriptionId }).catch(() => {});
      this.tickSubscriptionId = null;
    }

    try {
      const candleRes = await this.sendRaw({
        ticks_history: symbol,
        adjust_start_time: 1,
        count: 60,
        end: 'latest',
        granularity: 60,
        style: 'candles',
      });
      if (Array.isArray(candleRes.candles)) {
        this.candles = candleRes.candles.map((c: any) => ({
          epoch: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        this.listeners.candles?.(this.candles);
      }

      const tickRes = await this.sendRaw({
        ticks_history: symbol,
        adjust_start_time: 1,
        count: 90,
        end: 'latest',
        style: 'ticks',
        subscribe: 1,
      });

      if (tickRes.subscription?.id) {
        this.tickSubscriptionId = tickRes.subscription.id;
      }

      if (tickRes.history?.prices && tickRes.history?.times) {
        const prices: number[] = tickRes.history.prices;
        const times: number[] = tickRes.history.times;
        const loaded: TickPoint[] = [];
        for (let i = 0; i < prices.length; i++) {
          const q = Number(prices[i]);
          const prevQ = i > 0 ? Number(prices[i - 1]) : q;
          const delta = Number((q - prevQ).toFixed(6));
          loaded.push({
            epoch: Number(times[i]),
            quote: q,
            symbol,
            delta,
            pulseDir: delta > 0 ? 1 : delta < 0 ? -1 : 0,
          });
        }
        this.ticks = loaded;
        if (loaded.length > 0) {
          this.listeners.tick?.(loaded[loaded.length - 1]);
        }
      }
    } catch (err: any) {
      console.error(`Erro ao assinar símbolo ${symbol}:`, err.message);
    }
  }

  public async buyContract(params: {
    symbol: string;
    direction: 'CALL' | 'PUT';
    stake: number;
    durationTicks: number;
    contractEngine: 'multiplier' | 'risefall';
    multiplierValue: number;
    targetGainPercent: number;
    maxLossPercent: number;
  }): Promise<{
    contractId?: number;
    contractType: 'CALL' | 'PUT' | 'MULTUP' | 'MULTDOWN';
    entryPrice?: number;
    isRealDerivContract: boolean;
    isValidToSell: boolean;
    commissionUsd?: number;
    errorReason?: string;
  }> {
    const isMult = params.contractEngine === 'multiplier';
    const contractType: 'CALL' | 'PUT' | 'MULTUP' | 'MULTDOWN' = isMult
      ? params.direction === 'CALL'
        ? 'MULTUP'
        : 'MULTDOWN'
      : params.direction;

    if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return {
        contractType,
        isRealDerivContract: false,
        isValidToSell: true,
        errorReason: 'Conta Deriv em modo espelho (não autorizada para envio remoto).',
      };
    }

    try {
      const multCacheKey = `${params.symbol}:${params.multiplierValue || 100}`;
      const effectiveMult = this.validMultiplierCache.get(multCacheKey) || params.multiplierValue || 100;
      const proposalReq: Record<string, any> = isMult
        ? {
            proposal: 1,
            amount: Math.max(1, Number(params.stake.toFixed(2))),
            basis: 'stake',
            contract_type: contractType,
            currency: 'USD',
            multiplier: effectiveMult,
            underlying_symbol: params.symbol,
          }
        : {
            proposal: 1,
            amount: params.stake,
            basis: 'stake',
            contract_type: contractType,
            currency: 'USD',
            duration: Math.min(10, Math.max(1, params.durationTicks)),
            duration_unit: 't',
            underlying_symbol: params.symbol,
          };

      let proposalRes: any;
      try {
        proposalRes = await this.sendRaw(proposalReq);
      } catch (propErr: any) {
        const errMsg = String(propErr?.message || '');
        if (
          isMult &&
          (errMsg.includes('Multiplier is not in acceptable range') ||
            (proposalReq.multiplier ?? 100) > 400)
        ) {
          const acceptsMatch = errMsg.match(/Accepts\s+([\d,\s]+)/i);
          const parsedValid = acceptsMatch
            ? acceptsMatch[1]
                .split(',')
                .map((n: string) => Number(n.trim()))
                .filter((n: number) => Number.isFinite(n) && n > 0)
            : [];
          const desired = Number(proposalReq.multiplier || 100);
          const candidates =
            parsedValid.length > 0
              ? [...parsedValid].sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired)).slice(0, 1)
              : [400];
          let fallbackRes: any = null;
          for (const candidateMult of candidates) {
            try {
              proposalReq.multiplier = candidateMult;
              fallbackRes = await this.sendRaw(proposalReq);
              if (fallbackRes?.proposal?.id) {
                this.validMultiplierCache.set(multCacheKey, candidateMult);
                break;
              }
            } catch {
              // continue fallback ladder
            }
          }
          if (!fallbackRes?.proposal?.id) throw propErr;
          proposalRes = fallbackRes;
        } else {
          throw propErr;
        }
      }
      const prop = proposalRes.proposal;
      const propId = prop?.id;
      const askPrice = Number(prop?.ask_price || params.stake);
      const commissionUsd = Number(prop?.commission || 0);

      if (!propId) {
        return {
          contractType,
          isRealDerivContract: false,
          isValidToSell: false,
          errorReason: 'Proposta Deriv indisponível.',
        };
      }

      // On Multipliers, attach real take_profit & tightest allowed stop_loss on Deriv's own server if requested
      let buyPropId = propId;
      if (isMult && prop?.validation_params?.take_profit) {
        const tpMin = Number(prop.validation_params.take_profit.min || 0.1);
        const tpMax = Number(prop.validation_params.take_profit.max || askPrice * 5);
        const desiredTp = Number(((askPrice * (params.targetGainPercent || 100)) / 100).toFixed(2));
        const clampedTp = Number(Math.min(tpMax, Math.max(tpMin, desiredTp)).toFixed(2));

        const slMin = Number(prop.validation_params.stop_loss?.min || 0);
        const slMax = Number(prop.validation_params.stop_loss?.max || askPrice);
        const desiredSl = Number(Math.max(0.01, (askPrice * (params.maxLossPercent || 0.1)) / 100).toFixed(2));
        const limitOrder: Record<string, number> = { take_profit: clampedTp };
        if (slMin > 0 && slMax >= slMin) {
          limitOrder.stop_loss = Number(Math.min(slMax, Math.max(slMin, desiredSl)).toFixed(2));
        }
        try {
          const limitedProp = await this.sendRaw({
            ...proposalReq,
            limit_order: limitOrder,
          });
          if (limitedProp.proposal?.id) {
            buyPropId = limitedProp.proposal.id;
          }
        } catch {
          // Fallback to base proposal if limit_order rejected on symbol
        }
      }

      this.pendingSessionBuy = true;
      let buyRes: any;
      try {
        buyRes = await this.sendRaw({
          buy: buyPropId,
          price: askPrice,
        });

        const contractId = Number(buyRes.buy?.contract_id);
        if (contractId) {
          sessionGuard.registerSessionContract(contractId, this.state.activeMode, params.stake);
          const data = store.get();
          data.knownContractIds = [contractId, ...(data.knownContractIds || [])].slice(0, 300);
          store.save();

          const meta = this.getSymbolMeta(params.symbol);
          const geo = sessionGuard.getOwnerGeo();
          const pEv = sessionGuard.recordPurchaseTelemetry({
            id: `p_sync_${contractId}`,
            contractId,
            symbol: params.symbol,
            marketDisplay: meta.marketDisplay,
            submarketDisplay: meta.submarketDisplay,
            directionOrAction: `${contractType} (${params.direction})`,
            amount: params.stake,
            syncedInSession: true,
            syncLabel: 'Sincronizada na Sessão',
            originCountry: geo.country,
            originCity: geo.city,
            originRegion: geo.region,
            serverHost: `${geo.serverHost} → api.derivws.com (App ${this.state.appId} · ${this.state.activeLoginId})`,
            directOnExchange: 'Não — Contrato OTC Deriv (via api.derivws.com)',
            executiveStatus: 'Operador Sessão Titular (Não institucional / API própria)',
            timestamp: Date.now(),
          });
          this.listeners.purchaseFeed?.(pEv);
          this.listeners.sessionGuard?.(sessionGuard.getState(this.state.activeMode));
        }
      } finally {
        this.pendingSessionBuy = false;
      }
      const contractId = Number(buyRes.buy?.contract_id);

      this.state.lastOrderError = null;
      this.state.openPositionsCount = Math.min(100, this.state.openPositionsCount + 1);
      this.emitConnection();

      // Subscribe to contract updates to get exact settlement PnL from Deriv
      if (contractId) {
        this.sendRaw({
          proposal_open_contract: 1,
          contract_id: contractId,
          subscribe: 1,
        }).catch(() => {});
      }

      return {
        contractId,
        contractType,
        entryPrice: Number(buyRes.buy?.entry_tick || prop?.spot || 0) || undefined,
        isRealDerivContract: true,
        isValidToSell: isMult,
        commissionUsd,
      };
    } catch (err: any) {
      const rawMsg = String(err.message || '');
      let friendly = rawMsg;
      if (rawMsg.includes('OpenPositionLimit')) {
        friendly =
          'Deriv bloqueou ordem real (OpenPositionLimit: 100/100 contratos abertos na conta Deriv). Use "Limpar Órfãos" na barra de extrato para liberar vagas.';
        this.refreshPortfolioCount().catch(() => {});
      } else if (rawMsg.includes('InsufficientBalance')) {
        friendly =
          'Saldo insuficiente na conta Deriv selecionada para este valor de entrada.';
      } else if (rawMsg.includes('TradingDurationNotAllowed')) {
        friendly =
          `TradingDurationNotAllowed: A Deriv não oferece essa duração de ticks para ${params.symbol} no modo ${params.contractEngine === 'multiplier' ? 'Multiplier' : 'Rise/Fall'}. Use Multiplier ou Índice Volatility (5–10 ticks no Rise/Fall).`;
      }
      this.state.lastOrderError = friendly;
      this.emitConnection();
      return {
        contractType,
        isRealDerivContract: false,
        isValidToSell: false,
        errorReason: friendly,
      };
    }
  }

  public async fetchContractStatus(contractId: number): Promise<{
    isSold: boolean;
    profit: number;
    sellPrice: number;
    currentSpot: number;
    isValidToSell: boolean;
  } | null> {
    if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return null;
    }
    try {
      const res = await this.sendRaw({
        proposal_open_contract: 1,
        contract_id: contractId,
      });
      const poc = res.proposal_open_contract;
      if (!poc) return null;
      return {
        isSold: Boolean(poc.is_sold),
        profit: Number(poc.profit || 0),
        sellPrice: Number(poc.sell_price || poc.bid_price || 0),
        currentSpot: Number(poc.current_spot || 0),
        isValidToSell: Boolean(poc.is_valid_to_sell),
      };
    } catch {
      return null;
    }
  }

  public async sellContractEarly(contractId: number): Promise<{
    soldFor: number | null;
    rejectedReason?: string;
  }> {
    if (!this.state.authorized || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { soldFor: null, rejectedReason: 'Desconectado' };
    }
    try {
      const res = await this.sendRaw({ sell: contractId, price: 0 });
      this.refreshPortfolioCount().catch(() => {});
      return { soldFor: Number(res.sell?.sold_for ?? null) };
    } catch (err: any) {
      return { soldFor: null, rejectedReason: err?.message || 'Venda antecipada recusada pela Deriv' };
    }
  }

  private emitConnection() {
    this.listeners.connection?.(this.getState());
  }
}

export const derivClient = new DerivClient();
