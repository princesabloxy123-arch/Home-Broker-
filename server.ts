import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { derivClient } from './server/derivClient.ts';
import {
  ALL_INTELLIGENCE_IDS,
  store,
} from './server/store.ts';
import {
  FOREX_OPTIONS,
  forexRobotEngine,
} from './server/forexRobotEngine.ts';
import {
  BrokerSnapshot,
  ForexOptionId,
  IntelligenceId,
} from './src/types/trading.ts';

const PORT = Number(process.env.PORT || 3000);
const VALID_FOREX_IDS = new Set<ForexOptionId>(FOREX_OPTIONS.map((o) => o.id));

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (type: string, payload: unknown) => {
    const msg = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  };

  const buildSnapshot = (): BrokerSnapshot => {
    const data = store.get();
    return {
      deriv: derivClient.getState(),
      robotConfig: data.robotConfig,
      forexOptions: FOREX_OPTIONS,
      activeOperation: forexRobotEngine.getActiveOperation(),
      operations: data.operations.slice(0, 120),
      ticks: derivClient.getTicks(),
      candles: derivClient.getCandles(),
      symbols: derivClient.getSymbols(),
      telemetry: forexRobotEngine.getTelemetry(),
    };
  };

  // Wire Deriv WebSocket events -> Forex Robot Engine -> UI WebSocket
  derivClient.on('tick', (tick) => {
    forexRobotEngine.onTick(
      tick,
      derivClient.getTicks(),
      derivClient.getCandles()
    );
    broadcast('tick', tick);
  });

  derivClient.on('candles', (candles) => {
    broadcast('candles', candles);
  });

  derivClient.on('connection', (conn) => {
    broadcast('connection', conn);
  });

  derivClient.on('symbols', (symbols) => {
    broadcast('symbols', symbols);
  });

  derivClient.on('contractUpdate', (poc) => {
    forexRobotEngine.onContractUpdate(poc);
  });

  forexRobotEngine.on('operation:opened', (op) => {
    broadcast('operation:opened', op);
  });

  forexRobotEngine.on('operation:updated', (op) => {
    broadcast('operation:updated', op);
  });

  forexRobotEngine.on('operation:closed', (record) => {
    broadcast('operation:closed', record);
    broadcast('operations:sync', store.get().operations.slice(0, 120));
  });

  forexRobotEngine.on('telemetry:update', (telemetry) => {
    broadcast('telemetry:update', telemetry);
  });

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'snapshot', payload: buildSnapshot() }));
  });

  // --- API Routes ---

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      derivConnected: derivClient.getState().wsConnected,
      derivAuthorized: derivClient.getState().authorized,
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(buildSnapshot());
  });

  app.post('/api/deriv/connect', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const appId = typeof req.body?.appId === 'string' ? req.body.appId.trim() : undefined;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : undefined;

    if (!token) {
      return res.status(400).json({ ok: false, error: 'Informe um token Deriv válido.' });
    }

    const cfg = store.get().derivConfig;
    cfg.token = token;
    if (appId) cfg.appId = appId;
    if (email) cfg.email = email;
    store.save();

    await derivClient.connect();
    const conn = derivClient.getState();
    broadcast('connection', conn);
    res.json({ ok: true, deriv: conn });
  });

  app.post('/api/deriv/refresh-accounts', async (_req, res) => {
    const conn = await derivClient.refreshAccountsAndBalances(true);
    broadcast('connection', conn);
    res.json({ ok: true, deriv: conn });
  });

  app.post('/api/deriv/switch-mode', async (req, res) => {
    const mode = req.body?.mode === 'real' ? 'real' : 'demo';
    const cfg = store.get().derivConfig;
    cfg.activeMode = mode;
    store.save();
    await derivClient.connect();
    const conn = derivClient.getState();
    broadcast('connection', conn);
    res.json({ ok: true, deriv: conn });
  });

  app.post('/api/deriv/symbol', async (req, res) => {
    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim() : '';
    if (!symbol) {
      return res.status(400).json({ ok: false, error: 'Símbolo inválido.' });
    }
    const data = store.get();
    data.robotConfig.symbol = symbol;
    store.save();

    await derivClient.subscribeSymbol(symbol);
    const telemetry = forexRobotEngine.refreshTelemetry();
    broadcast('robot:config', data.robotConfig);
    broadcast('candles', derivClient.getCandles());
    broadcast('ticks', derivClient.getTicks());
    res.json({ ok: true, robotConfig: data.robotConfig, telemetry });
  });

  app.post('/api/robot/config', (req, res) => {
    const data = store.get();
    const body = req.body || {};

    if (
      typeof body.forexOptionId === 'string' &&
      VALID_FOREX_IDS.has(body.forexOptionId as ForexOptionId)
    ) {
      const optId = body.forexOptionId as ForexOptionId;
      data.robotConfig.forexOptionId = optId;
      if (body.applyOptionDefaults === true) {
        const spec = forexRobotEngine.getOptionSpec(optId);
        data.robotConfig.takeProfitPct = spec.defaultTakeProfitPct;
        data.robotConfig.stopLossPct = spec.defaultStopLossPct;
        data.robotConfig.durationTicks = spec.defaultDurationTicks;
        if (body.applyRecommendedIntelligences === true) {
          data.robotConfig.activeIntelligenceIds = [...spec.recommendedIntelligences];
        }
      }
    }

    if (typeof body.stakeUsd === 'number' && Number.isFinite(body.stakeUsd)) {
      data.robotConfig.stakeUsd = Math.min(50000, Math.max(0.35, Number(body.stakeUsd.toFixed(2))));
    }
    if (typeof body.multiplierValue === 'number' && Number.isFinite(body.multiplierValue)) {
      data.robotConfig.multiplierValue = Math.min(1000, Math.max(10, Math.round(body.multiplierValue)));
    }
    if (typeof body.durationTicks === 'number' && Number.isFinite(body.durationTicks)) {
      data.robotConfig.durationTicks = Math.min(100, Math.max(1, Math.round(body.durationTicks)));
    }
    if (typeof body.takeProfitPct === 'number' && Number.isFinite(body.takeProfitPct)) {
      data.robotConfig.takeProfitPct = Math.min(500, Math.max(0.5, Number(body.takeProfitPct.toFixed(1))));
    }
    if (typeof body.stopLossPct === 'number' && Number.isFinite(body.stopLossPct)) {
      data.robotConfig.stopLossPct = Math.min(100, Math.max(0.5, Number(body.stopLossPct.toFixed(1))));
    }
    if (typeof body.autoRunning === 'boolean') {
      data.robotConfig.autoRunning = body.autoRunning;
    }
    if (body.contractEngine === 'risefall' || body.contractEngine === 'multiplier') {
      data.robotConfig.contractEngine = body.contractEngine;
    }
    if (Array.isArray(body.activeIntelligenceIds)) {
      data.robotConfig.activeIntelligenceIds = body.activeIntelligenceIds.filter(
        (id: unknown): id is IntelligenceId => ALL_INTELLIGENCE_IDS.includes(id as IntelligenceId)
      );
    }

    store.save();
    const telemetry = forexRobotEngine.refreshTelemetry();
    broadcast('robot:config', data.robotConfig);
    res.json({ ok: true, robotConfig: data.robotConfig, telemetry });
  });

  app.post('/api/robot/intelligences/toggle', (req, res) => {
    const id = req.body?.intelligenceId as IntelligenceId;
    if (!ALL_INTELLIGENCE_IDS.includes(id)) {
      return res.status(400).json({ ok: false, error: 'Inteligência não reconhecida.' });
    }
    const data = store.get();
    const current = new Set<IntelligenceId>(data.robotConfig.activeIntelligenceIds);
    const desired = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !current.has(id);
    if (desired) current.add(id);
    else current.delete(id);

    data.robotConfig.activeIntelligenceIds = ALL_INTELLIGENCE_IDS.filter((item) =>
      current.has(item)
    );
    store.save();

    const telemetry = forexRobotEngine.refreshTelemetry();
    broadcast('robot:config', data.robotConfig);
    res.json({ ok: true, robotConfig: data.robotConfig, telemetry });
  });

  app.post('/api/trade/manual', async (req, res) => {
    const action = String(req.body?.action || '').toUpperCase();
    if (action === 'EXIT') {
      const record = await forexRobotEngine.closeActiveOperation('Saída manual executada pelo cliente');
      if (!record) {
        return res.status(400).json({ ok: false, error: 'Nenhuma operação ativa para encerrar.' });
      }
      return res.json({ ok: true, closed: record });
    }

    if (action !== 'CALL' && action !== 'PUT') {
      return res.status(400).json({ ok: false, error: 'Ação inválida. Use CALL, PUT ou EXIT.' });
    }

    const result = await forexRobotEngine.openOperation(action, 'manual');
    if (!result.ok) {
      return res.status(400).json({ ok: false, error: result.error });
    }
    res.json({ ok: true, operation: result.operation });
  });

  app.post('/api/operations/clear', (_req, res) => {
    const data = store.get();
    data.operations = [];
    store.save();
    broadcast('operations:sync', []);
    res.json({ ok: true });
  });

  // --- Vite Dev / Production Static Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[RN Forex Desk] Servidor ativo em http://localhost:${PORT}`);
    derivClient.connect();
  });
}

bootstrap().catch((err) => {
  console.error('Falha ao inicializar servidor:', err);
  process.exit(1);
});
