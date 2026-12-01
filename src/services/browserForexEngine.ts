import {
  ActiveForexOperation,
  BrokerSnapshot,
  CandlePoint,
  DerivAccountSummary,
  DerivSymbolInfo,
  ForexOptionId,
  ForexRobotConfig,
  IntelligenceId,
  TickPoint,
  TradeOperationRecord,
} from '../types/trading';
import {
  AGENT_INTELLIGENCES,
  ALL_INTELLIGENCE_IDS,
  evaluateForexAgent,
  FOREX_OPTIONS,
  getForexOptionSpec,
} from '../utils/forexAgentMath';

const FALLBACK_SYMBOLS: DerivSymbolInfo[] = [
  { symbol: 'R_100', displayName: 'Volatility 100 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.01 },
  { symbol: 'R_75', displayName: 'Volatility 75 Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.0001 },
  { symbol: '1HZ100V', displayName: 'Volatility 100 (1s) Index', market: 'synthetic_index', marketDisplay: 'Índices Sintéticos', submarket: 'random_index', submarketDisplay: 'Volatility', exchangeOpen: true, pip: 0.01 },
  { symbol: 'frxEURUSD', displayName: 'EUR/USD', market: 'forex', marketDisplay: 'Forex', submarket: 'major_pairs', submarketDisplay: 'Pares Principais', exchangeOpen: true, pip: 0.0001 },
  { symbol: 'frxGBPUSD', displayName: 'GBP/USD', market: 'forex', marketDisplay: 'Forex', submarket: 'major_pairs', submarketDisplay: 'Pares Principais', exchangeOpen: true, pip: 0.0001 },
  { symbol: 'frxXAUUSD', displayName: 'Gold/USD', market: 'commodities', marketDisplay: 'Commodities', submarket: 'metals', submarketDisplay: 'Metais Preciosos', exchangeOpen: true, pip: 0.01 },
  { symbol: 'cryBTCUSD', displayName: 'BTC/USD', market: 'cryptocurrency', marketDisplay: 'Criptomoedas', submarket: 'non_stable_coin', submarketDisplay: 'Cripto USD', exchangeOpen: true, pip: 0.01 },
];

type SnapshotListener = (snapshot: BrokerSnapshot) => void;
type ClosedListener = (record: TradeOperationRecord) => void;

export class BrowserDerivEngine {
  private ws: WebSocket | null = null;
  private reqId = 1;
  private pending = new Map<number, { resolve: (d: any) => void; reject: (e: Error) => void }>();
  private tickSubId: string | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;

  private token = '';
  private appId = '1089';
  private isOpening = false;
  private isClosing = false;
  private lastClosedAt = 0;

  private snapshot: BrokerSnapshot;
  private onSnapshot?: SnapshotListener;
  private onOperationClosed?: ClosedListener;

  constructor() {
    const initialCfg: ForexRobotConfig = {
      forexOptionId: 'scalping_pip',
      symbol: 'R_100',
      stakeUsd: 5,
      multiplierValue: 100,
      durationTicks: 10,
      takeProfitPct: 12,
      stopLossPct: 10,
      autoRunning: false,
      activeIntelligenceIds: [...ALL_INTELLIGENCE_IDS],
      contractEngine: 'multiplier',
    };
    this.snapshot = {
      deriv: {
        wsConnected: false,
        authorized: false,
        authStatus: 'public_stream',
        authMessage: 'Conectando feed ao vivo Deriv (Modo Web Direto)...',
        email: '',
        accountId: '',
        appId: '1089',
        tokenMasked: 'Simulação / Informe Token',
        activeLoginId: '',
        activeMode: 'demo',
        demoBalance: 10000,
        realBalance: 0,
        accounts: [],
        autoReconnect: true,
        lastSyncEpoch: Math.floor(Date.now() / 1000),
        openPositionsCount: 0,
        lastOrderError: null,
      },
      robotConfig: initialCfg,
      forexOptions: FOREX_OPTIONS,
      activeOperation: null,
      operations: [],
      ticks: [],
      candles: [],
      symbols: [...FALLBACK_SYMBOLS],
      telemetry: evaluateForexAgent({
        cfg: initialCfg,
        ticks: [],
        candles: [],
        activeOperation: null,
        latestPrice: 0,
      }),
    };
  }

  public setCallbacks(onSnapshot: SnapshotListener, onClosed: ClosedListener) {
    this.onSnapshot = onSnapshot;
    this.onOperationClosed = onClosed;
  }

  public getSnapshot(): BrokerSnapshot {
    return this.snapshot;
  }

  public start(): void {
    if (this.started) return;
    this.started = true;
    void this.connect();
  }

  public stop(): void {
    this.started = false;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private emit(): void {
    this.onSnapshot?.({
      ...this.snapshot,
      deriv: { ...this.snapshot.deriv },
      robotConfig: { ...this.snapshot.robotConfig },
      telemetry: { ...this.snapshot.telemetry },
      ticks: [...this.snapshot.ticks],
      candles: [...this.snapshot.candles],
      operations: [...this.snapshot.operations],
      symbols: [...this.snapshot.symbols],
    });
  }

  private maskToken(tok: string): string {
    if (!tok) return 'Não conectado (Simulação)';
    if (tok.length <= 10) return '••••••••';
    return `${tok.slice(0, 8)}••••••${tok.slice(-5)}`;
  }

  public async connectWithToken(token: string, appId?: string): Promise<void> {
    this.token = token.trim();
    if (appId && appId.trim()) {
      this.appId = appId.trim();
    }
    this.snapshot.deriv.tokenMasked = this.maskToken(this.token);
    this.snapshot.deriv.appId = this.appId;
    this.snapshot.deriv.authStatus = 'authorizing';
    this.snapshot.deriv.authMessage = 'Autenticando token na Deriv...';
    this.emit();
    await this.connect();
  }

  public async switchMode(mode: 'demo' | 'real'): Promise<void> {
    this.snapshot.deriv.activeMode = mode;
    this.emit();
    if (this.token) {
      await this.connect();
    }
  }

  public async refreshAccounts(): Promise<void> {
    if (!this.token) {
      this.emit();
      return;
    }
    await this.connect();
  }

  public async connect(forcePublicWs = false): Promise<void> {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    let wsUrl = 'wss://api.derivws.com/trading/v1/options/ws/public';
    let isPatAuthorized = false;

    if (!forcePublicWs && this.token.startsWith('pat_')) {
      try {
        const appHeader = this.appId || '34YIWVvmbL4jHXAqOHX1A';
        const accRes = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
          headers: {
            Authorization: `Bearer ${this.token}`,
            'Deriv-App-ID': appHeader,
          },
        });
        if (accRes.ok) {
          const accJson = (await accRes.json()) as { data?: any[] };
          const raw = Array.isArray(accJson.data) ? accJson.data : [];
          const mapped: DerivAccountSummary[] = raw.map((a) => ({
            loginid: String(a.account_id),
            currency: String(a.currency || 'USD'),
            isVirtual: a.account_type === 'demo',
            balance: Number(a.balance || 0),
            accountType: a.account_type === 'demo' ? 'Demo (Virtual)' : 'Real',
          }));
          const demoAcc = mapped.find((a) => a.isVirtual);
          const realAcc = mapped.find((a) => !a.isVirtual);
          if (demoAcc) this.snapshot.deriv.demoBalance = demoAcc.balance;
          if (realAcc) this.snapshot.deriv.realBalance = realAcc.balance;
          this.snapshot.deriv.accounts = mapped;

          const target =
            (this.snapshot.deriv.activeMode === 'real' ? realAcc : demoAcc) || mapped[0];
          if (target) {
            this.snapshot.deriv.activeLoginId = target.loginid;
            const otpRes = await fetch(
              `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(target.loginid)}/otp`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${this.token}`,
                  'Deriv-App-ID': appHeader,
                },
              }
            );
            if (otpRes.ok) {
              const otpJson = (await otpRes.json()) as { data?: { url?: string } };
              if (otpJson.data?.url) {
                wsUrl = otpJson.data.url;
                isPatAuthorized = true;
              }
            }
          }
        }
      } catch {
        this.snapshot.deriv.authMessage =
          'Feed Deriv ao vivo ativo. Para conectar token PAT neste endereço, verifique as permissões do app ou token.';
      }
    } else if (!forcePublicWs && this.token) {
      const numericAppId = /^\d+$/.test(this.appId) ? this.appId : '';
      wsUrl = numericAppId
        ? `wss://ws.derivws.com/websockets/v3?app_id=${numericAppId}`
        : 'wss://api.derivws.com/trading/v1/options/ws/public';
    }

    let didOpen = false;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = async () => {
      didOpen = true;
      this.snapshot.deriv.wsConnected = true;
      if (isPatAuthorized) {
        this.snapshot.deriv.authorized = true;
        this.snapshot.deriv.authStatus = 'connected';
        this.snapshot.deriv.authMessage = `Conectado na Deriv (${this.snapshot.deriv.activeLoginId})`;
        void this.sendRaw({ balance: 1, subscribe: 1 }).catch(() => {});
      } else if (this.token && !this.token.startsWith('pat_')) {
        try {
          const authRes = await this.sendRaw({ authorize: this.token });
          const auth = authRes.authorize;
          if (auth) {
            this.snapshot.deriv.authorized = true;
            this.snapshot.deriv.authStatus = 'connected';
            this.snapshot.deriv.activeLoginId = String(auth.loginid || '');
            this.snapshot.deriv.email = String(auth.email || '');
            const bal = Number(auth.balance || 0);
            if (auth.is_virtual) this.snapshot.deriv.demoBalance = bal;
            else this.snapshot.deriv.realBalance = bal;
            this.snapshot.deriv.authMessage = `Autorizado na Deriv (${auth.loginid})`;
            void this.sendRaw({ balance: 1, subscribe: 1 }).catch(() => {});
          }
        } catch (err: any) {
          this.snapshot.deriv.authorized = false;
          this.snapshot.deriv.authStatus = 'public_stream';
          this.snapshot.deriv.authMessage = `Feed ao vivo ativo (${err?.message || 'token recusado'})`;
        }
      } else {
        this.snapshot.deriv.authorized = false;
        this.snapshot.deriv.authStatus = 'public_stream';
        this.snapshot.deriv.authMessage =
          'Feed Deriv ao vivo ativo (Simulação local · Conecte seu Token Deriv em Conta & API para ordens reais)';
      }

      this.emit();
      void Promise.allSettled([
        this.subscribeSymbol(this.snapshot.robotConfig.symbol),
        this.loadActiveSymbols(),
      ]);

      this.pingTimer = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          void this.sendRaw({ ping: 1 }).catch(() => {});
        }
      }, 25000);
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data));
        if (msg.req_id && this.pending.has(msg.req_id)) {
          const p = this.pending.get(msg.req_id)!;
          this.pending.delete(msg.req_id);
          if (msg.error) p.reject(new Error(msg.error.message || 'Erro Deriv'));
          else p.resolve(msg);
          return;
        }

        if (msg.msg_type === 'tick' && msg.tick) {
          const t = msg.tick;
          const prev = this.snapshot.ticks[this.snapshot.ticks.length - 1];
          const quote = Number(t.quote);
          const delta = prev ? Number((quote - prev.quote).toFixed(6)) : 0;
          const point: TickPoint = {
            epoch: Number(t.epoch),
            quote,
            symbol: String(t.symbol),
            delta,
            pulseDir: delta > 0 ? 1 : delta < 0 ? -1 : 0,
          };
          this.snapshot.ticks = [...this.snapshot.ticks, point].slice(-120);
          this.updateLastCandle(point);
          this.onTickUpdate(point);
        } else if (msg.msg_type === 'balance' && msg.balance) {
          const bal = Number(msg.balance.balance || 0);
          if (this.snapshot.deriv.activeMode === 'real') this.snapshot.deriv.realBalance = bal;
          else this.snapshot.deriv.demoBalance = bal;
          this.emit();
        } else if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
          const poc = msg.proposal_open_contract;
          const op = this.snapshot.activeOperation;
          if (op && op.contractId === Number(poc.contract_id)) {
            op.pnlUsd = Number(Number(poc.profit || 0).toFixed(2));
            op.pnlPct = Number(((op.pnlUsd / Math.max(0.01, op.stakeUsd)) * 100).toFixed(2));
            op.isValidToSell = Boolean(poc.is_valid_to_sell);
            if (Number(poc.current_spot) > 0) op.currentPrice = Number(poc.current_spot);
            if (op.pnlUsd > op.peakPnlUsd) op.peakPnlUsd = op.pnlUsd;
            this.updateTrailingFloor(op);
            if (poc.is_sold) {
              void this.finalizeActiveOp(
                op.currentPrice,
                op.pnlUsd,
                op.pnlUsd >= 0 ? 'Saída liquidada na Deriv (WIN)' : 'Saída liquidada na Deriv'
              );
            } else {
              this.emit();
            }
          }
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      this.snapshot.deriv.wsConnected = false;
      this.snapshot.deriv.authMessage = 'Reconectando ao feed ao vivo Deriv...';
      this.emit();
    };

    ws.onclose = () => {
      this.snapshot.deriv.wsConnected = false;
      this.emit();
      if (this.started) {
        if (!didOpen && wsUrl.includes('ws.derivws.com')) {
          this.reconnectTimer = setTimeout(() => {
            void this.connect(true);
          }, 500);
          return;
        }
        this.reconnectTimer = setTimeout(() => {
          void this.connect();
        }, 3000);
      }
    };
  }

  private sendRaw(payload: Record<string, unknown>): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket Deriv desconectado'));
        return;
      }
      const id = this.reqId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ ...payload, req_id: id }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Tempo esgotado na resposta Deriv'));
        }
      }, 12000);
    });
  }

  private async loadActiveSymbols(): Promise<void> {
    try {
      const res = await this.sendRaw({ active_symbols: 'full' });
      const raw: any[] = Array.isArray(res.active_symbols) ? res.active_symbols : [];
      if (raw.length > 0) {
        this.snapshot.symbols = raw
          .filter((s) => s.is_trading_suspended !== 1)
          .map((s) => ({
            symbol: String(s.underlying_symbol || s.symbol),
            displayName: String(s.underlying_symbol_name || s.display_name || s.symbol),
            market: String(s.market || ''),
            marketDisplay: String(s.market_display_name || s.market || ''),
            submarket: String(s.submarket || ''),
            submarketDisplay: String(s.submarket_display_name || s.submarket || ''),
            exchangeOpen: s.exchange_is_open === 1 || s.exchange_is_open === true,
            pip: Number(s.pip_size || s.pip || 0.01),
          }));
        this.emit();
      }
    } catch {
      // Keep fallback symbols
    }
  }

  public async subscribeSymbol(symbol: string): Promise<void> {
    this.snapshot.robotConfig.symbol = symbol;
    this.snapshot.ticks = [];
    this.snapshot.candles = [];
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.emit();
      return;
    }

    if (this.tickSubId) {
      await this.sendRaw({ forget: this.tickSubId }).catch(() => {});
      this.tickSubId = null;
    }

    const [candlesRes, ticksRes] = await Promise.allSettled([
      this.sendRaw({
        ticks_history: symbol,
        adjust_start_time: 1,
        count: 60,
        end: 'latest',
        granularity: 60,
        style: 'candles',
      }),
      this.sendRaw({
        ticks_history: symbol,
        adjust_start_time: 1,
        count: 100,
        end: 'latest',
        style: 'ticks',
        subscribe: 1,
      }),
    ]);

    if (candlesRes.status === 'fulfilled' && Array.isArray(candlesRes.value?.candles)) {
      this.snapshot.candles = candlesRes.value.candles.map((c: any) => ({
        epoch: Number(c.epoch),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
      }));
    }

    if (ticksRes.status === 'fulfilled') {
      const tRes = ticksRes.value;
      if (tRes.subscription?.id) {
        this.tickSubId = String(tRes.subscription.id);
      }
      const prices: number[] = tRes.history?.prices || [];
      const times: number[] = tRes.history?.times || [];
      const loaded: TickPoint[] = prices.map((q, i) => {
        const val = Number(q);
        const prev = i > 0 ? Number(prices[i - 1]) : val;
        const d = Number((val - prev).toFixed(6));
        return {
          epoch: Number(times[i]),
          quote: val,
          symbol,
          delta: d,
          pulseDir: d > 0 ? 1 : d < 0 ? -1 : 0,
        };
      });
      this.snapshot.ticks = loaded;

      // Build fallback 1m candles from tick stream if candles endpoint returned empty
      if (this.snapshot.candles.length === 0 && loaded.length > 0) {
        const byMinute = new Map<number, CandlePoint>();
        for (const t of loaded) {
          const bucket = Math.floor(t.epoch / 60) * 60;
          const existing = byMinute.get(bucket);
          if (!existing) {
            byMinute.set(bucket, {
              epoch: bucket,
              open: t.quote,
              high: t.quote,
              low: t.quote,
              close: t.quote,
            });
          } else {
            existing.high = Math.max(existing.high, t.quote);
            existing.low = Math.min(existing.low, t.quote);
            existing.close = t.quote;
          }
        }
        this.snapshot.candles = Array.from(byMinute.values()).slice(-60);
      }
    }

    this.refreshTelemetry();
  }

  private updateLastCandle(tick: TickPoint): void {
    const candleEpoch = Math.floor(tick.epoch / 60) * 60;
    const list = this.snapshot.candles;
    const last = list[list.length - 1];
    if (last && last.epoch === candleEpoch) {
      last.close = tick.quote;
      if (tick.quote > last.high) last.high = tick.quote;
      if (tick.quote < last.low) last.low = tick.quote;
    } else {
      this.snapshot.candles = [
        ...list,
        { epoch: candleEpoch, open: tick.quote, high: tick.quote, low: tick.quote, close: tick.quote },
      ].slice(-60);
    }
  }

  public updateConfig(
    patch: Partial<ForexRobotConfig> & {
      applyOptionDefaults?: boolean;
      applyRecommendedIntelligences?: boolean;
    }
  ): ForexRobotConfig {
    const cfg = this.snapshot.robotConfig;
    if (patch.forexOptionId) {
      cfg.forexOptionId = patch.forexOptionId as ForexOptionId;
      if (patch.applyOptionDefaults) {
        const spec = getForexOptionSpec(cfg.forexOptionId);
        cfg.takeProfitPct = spec.defaultTakeProfitPct;
        cfg.stopLossPct = spec.defaultStopLossPct;
        cfg.durationTicks = spec.defaultDurationTicks;
        if (patch.applyRecommendedIntelligences) {
          cfg.activeIntelligenceIds = [...spec.recommendedIntelligences];
        }
      }
    }
    if (typeof patch.stakeUsd === 'number') cfg.stakeUsd = Math.max(0.35, patch.stakeUsd);
    if (typeof patch.multiplierValue === 'number') cfg.multiplierValue = Math.max(10, patch.multiplierValue);
    if (typeof patch.durationTicks === 'number') cfg.durationTicks = Math.max(1, patch.durationTicks);
    if (typeof patch.takeProfitPct === 'number') cfg.takeProfitPct = Math.max(0.5, patch.takeProfitPct);
    if (typeof patch.stopLossPct === 'number') cfg.stopLossPct = Math.max(0.5, patch.stopLossPct);
    if (typeof patch.autoRunning === 'boolean') cfg.autoRunning = patch.autoRunning;
    if (patch.contractEngine) cfg.contractEngine = patch.contractEngine;
    if (Array.isArray(patch.activeIntelligenceIds)) {
      cfg.activeIntelligenceIds = patch.activeIntelligenceIds;
    }
    this.refreshTelemetry();
    return { ...cfg };
  }

  public toggleIntelligence(id: IntelligenceId, enabled: boolean): ForexRobotConfig {
    const set = new Set(this.snapshot.robotConfig.activeIntelligenceIds);
    if (enabled) set.add(id);
    else set.delete(id);
    this.snapshot.robotConfig.activeIntelligenceIds = ALL_INTELLIGENCE_IDS.filter((x) => set.has(x));
    this.refreshTelemetry();
    return { ...this.snapshot.robotConfig };
  }

  private refreshTelemetry(): void {
    const last = this.snapshot.ticks[this.snapshot.ticks.length - 1];
    this.snapshot.telemetry = evaluateForexAgent({
      cfg: this.snapshot.robotConfig,
      ticks: this.snapshot.ticks,
      candles: this.snapshot.candles,
      activeOperation: this.snapshot.activeOperation,
      latestPrice: last?.quote || 0,
    });
    this.emit();
  }

  private onTickUpdate(tick: TickPoint): void {
    this.refreshTelemetry();
    const op = this.snapshot.activeOperation;
    if (op && op.symbol === tick.symbol) {
      op.ticksElapsed += 1;
      op.currentPrice = tick.quote;
      if (!op.isRealDerivContract) {
        const moveRatio = (tick.quote - op.entryPrice) / Math.max(0.00001, op.entryPrice);
        const signed = op.direction === 'CALL' ? moveRatio : -moveRatio;
        const mult = this.snapshot.robotConfig.contractEngine === 'multiplier'
          ? this.snapshot.robotConfig.multiplierValue
          : 25;
        op.pnlUsd = Number((op.stakeUsd * signed * mult).toFixed(2));
        op.pnlPct = Number(((op.pnlUsd / Math.max(0.01, op.stakeUsd)) * 100).toFixed(2));
        if (op.pnlUsd > op.peakPnlUsd) op.peakPnlUsd = op.pnlUsd;
        this.updateTrailingFloor(op);
      }
      this.emit();
      void this.checkExit(op);
    } else if (!op && this.snapshot.robotConfig.autoRunning && !this.isOpening) {
      if (Date.now() - this.lastClosedAt >= 3500 && this.snapshot.telemetry.consensusSignal !== 'AGUARDANDO') {
        void this.openOperation(this.snapshot.telemetry.consensusSignal);
      }
    }
  }

  private updateTrailingFloor(op: ActiveForexOperation): void {
    const cfg = this.snapshot.robotConfig;
    if (cfg.forexOptionId !== 'smart_trailing' && !cfg.activeIntelligenceIds.includes('apex_exit')) {
      return;
    }
    if (op.peakPnlUsd >= op.takeProfitUsd * 0.45 && op.peakPnlUsd > 0.05) {
      const next = Number((op.peakPnlUsd * 0.65).toFixed(2));
      if (op.trailingFloorUsd === null || next > op.trailingFloorUsd) {
        op.trailingFloorUsd = next;
      }
    }
  }

  public async openOperation(direction: 'CALL' | 'PUT'): Promise<{ ok: boolean; error?: string }> {
    if (this.isOpening || this.snapshot.activeOperation) {
      return { ok: false, error: 'Já existe uma operação aberta.' };
    }
    this.isOpening = true;
    try {
      const cfg = this.snapshot.robotConfig;
      const spec = getForexOptionSpec(cfg.forexOptionId);
      const lastTick = this.snapshot.ticks[this.snapshot.ticks.length - 1];
      let entryPrice = lastTick?.quote || 1;
      let contractId: number | undefined;
      let isRealDerivContract = false;
      let isValidToSell = true;

      if (this.snapshot.deriv.authorized && this.ws?.readyState === WebSocket.OPEN) {
        const isMult = cfg.contractEngine === 'multiplier';
        const cType = isMult ? (direction === 'CALL' ? 'MULTUP' : 'MULTDOWN') : direction;
        const propReq = isMult
          ? {
              proposal: 1,
              amount: Math.max(1, Number(cfg.stakeUsd.toFixed(2))),
              basis: 'stake',
              contract_type: cType,
              currency: 'USD',
              multiplier: cfg.multiplierValue,
              underlying_symbol: cfg.symbol,
            }
          : {
              proposal: 1,
              amount: cfg.stakeUsd,
              basis: 'stake',
              contract_type: cType,
              currency: 'USD',
              duration: Math.min(10, Math.max(1, cfg.durationTicks)),
              duration_unit: 't',
              underlying_symbol: cfg.symbol,
            };

        const propRes = await this.sendRaw(propReq);
        const propId = propRes.proposal?.id;
        const askPrice = Number(propRes.proposal?.ask_price || cfg.stakeUsd);
        if (!propId) return { ok: false, error: 'Proposta Deriv indisponível.' };

        const buyRes = await this.sendRaw({ buy: propId, price: askPrice });
        contractId = Number(buyRes.buy?.contract_id);
        entryPrice = Number(buyRes.buy?.entry_tick || propRes.proposal?.spot || entryPrice);
        isRealDerivContract = true;
        isValidToSell = isMult;
        if (contractId) {
          void this.sendRaw({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 }).catch(() => {});
        }
      }

      const activeNames = AGENT_INTELLIGENCES.filter((i) =>
        cfg.activeIntelligenceIds.includes(i.id)
      ).map((i) => i.name);

      this.snapshot.activeOperation = {
        id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: cfg.symbol,
        forexOptionId: spec.id,
        forexOptionName: spec.name,
        direction,
        stakeUsd: cfg.stakeUsd,
        entryPrice,
        currentPrice: entryPrice,
        peakPnlUsd: 0,
        pnlUsd: 0,
        pnlPct: 0,
        takeProfitUsd: Number(((cfg.stakeUsd * cfg.takeProfitPct) / 100).toFixed(2)),
        stopLossUsd: Number(((cfg.stakeUsd * cfg.stopLossPct) / 100).toFixed(2)),
        trailingFloorUsd: null,
        activeIntelligences: activeNames.length > 0 ? activeNames : ['Execução Manual Direta'],
        accountMode: this.snapshot.deriv.activeMode,
        isRealDerivContract,
        contractId,
        isValidToSell,
        entryAt: Date.now(),
        ticksElapsed: 0,
        durationTicks: cfg.durationTicks,
      };
      this.emit();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Erro ao abrir ordem na Deriv.' };
    } finally {
      this.isOpening = false;
    }
  }

  private async checkExit(op: ActiveForexOperation): Promise<void> {
    if (this.isClosing) return;
    const cfg = this.snapshot.robotConfig;
    if (op.pnlUsd >= op.takeProfitUsd) {
      await this.closeActiveOperation(`Saída WIN — Alvo ${cfg.takeProfitPct}% atingido`);
      return;
    }
    if (op.trailingFloorUsd !== null && op.pnlUsd <= op.trailingFloorUsd) {
      await this.closeActiveOperation(`Saída WIN (Apex/Trailing) — Lucro travado`);
      return;
    }
    if (cfg.activeIntelligenceIds.includes('aegis_risk') && op.pnlUsd <= -op.stopLossUsd) {
      await this.closeActiveOperation(`Aegis Risk Stop — Proteção acionada`);
      return;
    }
    if (!op.isRealDerivContract && op.ticksElapsed >= op.durationTicks) {
      await this.closeActiveOperation(
        op.pnlUsd >= 0 ? `Saída no tempo (${op.durationTicks} ticks) com WIN` : `Saída no tempo (${op.durationTicks} ticks)`
      );
    }
  }

  public async closeActiveOperation(reason = 'Saída manual pelo cliente'): Promise<TradeOperationRecord | null> {
    const op = this.snapshot.activeOperation;
    if (!op || this.isClosing) return null;
    this.isClosing = true;
    try {
      let pnl = op.pnlUsd;
      if (op.isRealDerivContract && op.contractId && op.isValidToSell) {
        const sellRes = await this.sendRaw({ sell: op.contractId, price: 0 }).catch(() => null);
        if (sellRes?.sell?.sold_for !== undefined) {
          pnl = Number((Number(sellRes.sell.sold_for) - op.stakeUsd).toFixed(2));
        }
      }
      return await this.finalizeActiveOp(op.currentPrice || op.entryPrice, pnl, reason);
    } finally {
      this.isClosing = false;
    }
  }

  private async finalizeActiveOp(
    exitPrice: number,
    pnlUsd: number,
    exitReason: string
  ): Promise<TradeOperationRecord | null> {
    const op = this.snapshot.activeOperation;
    if (!op) return null;
    this.snapshot.activeOperation = null;
    this.lastClosedAt = Date.now();
    const rounded = Number(pnlUsd.toFixed(2));

    if (!op.isRealDerivContract) {
      if (op.accountMode === 'real') {
        this.snapshot.deriv.realBalance = Number(Math.max(0, this.snapshot.deriv.realBalance + rounded).toFixed(2));
      } else {
        this.snapshot.deriv.demoBalance = Number(Math.max(0, this.snapshot.deriv.demoBalance + rounded).toFixed(2));
      }
    }

    const record: TradeOperationRecord = {
      id: op.id,
      symbol: op.symbol,
      forexOptionId: op.forexOptionId,
      forexOptionName: op.forexOptionName,
      direction: op.direction,
      stakeUsd: op.stakeUsd,
      entryPrice: op.entryPrice,
      exitPrice,
      pnlUsd: rounded,
      pnl: rounded,
      outcome: rounded >= 0 ? 'win' : 'loss',
      exitReason,
      activeIntelligences: op.activeIntelligences,
      accountMode: op.accountMode,
      isRealDerivContract: op.isRealDerivContract,
      contractId: op.contractId,
      entryAt: op.entryAt,
      exitAt: Date.now(),
      timestamp: Date.now(),
    };
    this.snapshot.operations = [record, ...this.snapshot.operations].slice(0, 120);
    this.onOperationClosed?.(record);
    this.emit();
    return record;
  }

  public clearOperations(): void {
    this.snapshot.operations = [];
    this.emit();
  }
}

export const browserDerivEngine = new BrowserDerivEngine();
