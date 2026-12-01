import fs from 'fs';
import path from 'path';
import {
  ForexOptionId,
  ForexRobotConfig,
  IntelligenceId,
  TradeOperationRecord,
} from '../src/types/trading.ts';

export interface StoredDerivConfig {
  email: string;
  accountId: string;
  appId: string;
  token: string;
  activeLoginId: string;
  activeMode: 'demo' | 'real';
  autoReconnect: boolean;
  demoBalance: number;
  realBalance: number;
}

export interface PersistedStore {
  derivConfig: StoredDerivConfig;
  robotConfig: ForexRobotConfig;
  operations: TradeOperationRecord[];
  knownContractIds: number[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'rn-broker-store.json');

const DEFAULT_TOKEN = (process.env.DERIV_API_TOKEN || '').trim();

export const ALL_INTELLIGENCE_IDS: IntelligenceId[] = [
  'sentinel_trend',
  'valkyrie_flow',
  'chronos_candle',
  'aegis_risk',
  'atlas_breakout',
  'orion_pullback',
  'nexus_volatility',
  'apex_exit',
];

const VALID_FOREX_OPTIONS = new Set<ForexOptionId>([
  'scalping_pip',
  'trend_breakout',
  'london_ny_reversal',
  'ema_pullback',
  'volatility_breakout',
  'smart_trailing',
]);

function createDefaultRobotConfig(): ForexRobotConfig {
  return {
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
    scannerWinOnlyEnabled: false,
  };
}

function createDefaultStore(): PersistedStore {
  return {
    derivConfig: {
      email: 'pricianeoliveira32@gmail.com',
      accountId: '34YIWVvmbL4jHXAqOHX1A',
      appId: process.env.DERIV_APP_ID || '34YIWVvmbL4jHXAqOHX1A',
      token: DEFAULT_TOKEN,
      activeLoginId: '',
      activeMode: 'demo',
      autoReconnect: true,
      demoBalance: 0,
      realBalance: 0,
    },
    robotConfig: createDefaultRobotConfig(),
    operations: [],
    knownContractIds: [],
  };
}

class StoreManager {
  private data: PersistedStore;

  constructor() {
    this.data = this.load();
  }

  private load(): PersistedStore {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (!fs.existsSync(STORE_PATH)) {
        const initial = createDefaultStore();
        fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
        return initial;
      }

      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, any>;
      const fallback = createDefaultStore();

      // CRITICAL: Always preserve existing Deriv API token, appId, activeMode, balances
      const mergedDeriv: StoredDerivConfig = {
        ...fallback.derivConfig,
        ...(parsed.derivConfig || {}),
      };
      if (!mergedDeriv.token?.trim() && DEFAULT_TOKEN) {
        mergedDeriv.token = DEFAULT_TOKEN;
      }
      if (mergedDeriv.token?.startsWith('pat_') && mergedDeriv.appId === '1089') {
        mergedDeriv.appId = mergedDeriv.accountId || '34YIWVvmbL4jHXAqOHX1A';
      }

      const oldRobot = parsed.robotConfig || {};
      const defaultRobot = createDefaultRobotConfig();
      const optionId: ForexOptionId = VALID_FOREX_OPTIONS.has(oldRobot.forexOptionId)
        ? oldRobot.forexOptionId
        : defaultRobot.forexOptionId;

      const validIds = Array.isArray(oldRobot.activeIntelligenceIds)
        ? oldRobot.activeIntelligenceIds.filter((id: unknown): id is IntelligenceId =>
            ALL_INTELLIGENCE_IDS.includes(id as IntelligenceId)
          )
        : defaultRobot.activeIntelligenceIds;

      const mergedRobot: ForexRobotConfig = {
        forexOptionId: optionId,
        symbol: typeof oldRobot.symbol === 'string' && oldRobot.symbol ? oldRobot.symbol : defaultRobot.symbol,
        stakeUsd:
          typeof oldRobot.stakeUsd === 'number' && oldRobot.stakeUsd >= 0.35
            ? oldRobot.stakeUsd
            : defaultRobot.stakeUsd,
        multiplierValue:
          typeof oldRobot.multiplierValue === 'number' && oldRobot.multiplierValue >= 10
            ? oldRobot.multiplierValue
            : defaultRobot.multiplierValue,
        durationTicks:
          typeof oldRobot.durationTicks === 'number' && oldRobot.durationTicks >= 1
            ? oldRobot.durationTicks
            : defaultRobot.durationTicks,
        takeProfitPct:
          typeof oldRobot.takeProfitPct === 'number' && oldRobot.takeProfitPct >= 0.5
            ? oldRobot.takeProfitPct
            : defaultRobot.takeProfitPct,
        stopLossPct:
          typeof oldRobot.stopLossPct === 'number' && oldRobot.stopLossPct >= 0.5
            ? oldRobot.stopLossPct
            : defaultRobot.stopLossPct,
        autoRunning: Boolean(oldRobot.autoRunning),
        activeIntelligenceIds: validIds.length > 0 ? validIds : [...ALL_INTELLIGENCE_IDS],
        contractEngine: oldRobot.contractEngine === 'risefall' ? 'risefall' : 'multiplier',
        scannerWinOnlyEnabled: false,
      };

      const cleanOps: TradeOperationRecord[] = Array.isArray(parsed.operations)
        ? parsed.operations
            .filter(
              (o: any) =>
                o &&
                typeof o.id === 'string' &&
                typeof o.entryPrice === 'number' &&
                typeof o.exitPrice === 'number' &&
                typeof o.forexOptionId === 'string'
            )
            .slice(0, 120)
        : [];

      return {
        derivConfig: mergedDeriv,
        robotConfig: mergedRobot,
        operations: cleanOps,
        knownContractIds: Array.isArray(parsed.knownContractIds)
          ? parsed.knownContractIds.slice(0, 300)
          : [],
      };
    } catch (err) {
      console.error('Erro ao carregar store:', err);
      return createDefaultStore();
    }
  }

  public save(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmp, STORE_PATH);
    } catch (err) {
      console.error('Erro ao salvar store:', err);
    }
  }

  public get(): PersistedStore {
    return this.data;
  }

  public maskToken(token: string): string {
    if (!token) return 'Não configurado';
    if (token.length <= 10) return '••••••••';
    return `${token.slice(0, 8)}••••••${token.slice(-5)}`;
  }
}

export const store = new StoreManager();
