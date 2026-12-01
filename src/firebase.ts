import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  ClientAccessRecord,
  ClientAccessStatus,
  ForexRobotConfig,
  IntelligenceId,
  TradeOperationRecord,
} from './types/trading';

export const TRIAL_DURATION_MS = 2 * 60 * 60 * 1000; // 2 horas de uso
export const ADMIN_EMAIL = 'pricianeoliveira32@gmail.com';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifique a configuração do Firebase — cliente offline.');
    }
  }
}

void testConnection();

export async function signInClientWithGoogle(): Promise<User> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export async function signOutClient(): Promise<void> {
  await signOut(auth);
}

function timestampToMs(val: unknown): number | null {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return null;
}

function parseAccessRecord(
  uid: string,
  raw: Record<string, unknown>,
  isAdminUser: boolean
): ClientAccessRecord {
  const rawStatus = raw.accessStatus;
  const accessStatus: ClientAccessStatus =
    rawStatus === 'approved' || rawStatus === 'blocked' || rawStatus === 'trial'
      ? rawStatus
      : 'trial';
  const trialStartedAtMs = timestampToMs(raw.trialStartedAt) ?? Date.now();
  const accessApprovedAtMs = timestampToMs(raw.accessApprovedAt);

  return {
    uid,
    displayName: String(raw.displayName || 'Cliente Forex'),
    accessStatus: isAdminUser ? 'approved' : accessStatus,
    trialStartedAtMs,
    accessApprovedAtMs,
    isAdmin: isAdminUser,
  };
}

export async function checkIsAdminUser(uid: string, email: string | null): Promise<boolean> {
  if (email?.toLowerCase() === ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureClientProfileDocs(
  user: User,
  preferredMode: 'demo' | 'real',
  activeSymbol: string
): Promise<ClientAccessRecord> {
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Cliente Forex').slice(0, 100);
  const safeSymbol = /^[a-zA-Z0-9_\-]{2,32}$/.test(activeSymbol) ? activeSymbol : 'R_100';
  const isAdminUser = await checkIsAdminUser(user.uid, user.email);

  let resolvedRecord: ClientAccessRecord = {
    uid: user.uid,
    displayName,
    accessStatus: isAdminUser ? 'approved' : 'trial',
    trialStartedAtMs: Date.now(),
    accessApprovedAtMs: null,
    isAdmin: isAdminUser,
  };

  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        preferredMode,
        activeSymbol: safeSymbol,
        accessStatus: isAdminUser ? 'approved' : 'trial',
        trialStartedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data() || {};
      const needsTrial = !existingData.trialStartedAt;
      const needsCreatedAt = !existingData.createdAt;

      if (needsTrial || needsCreatedAt) {
        const updatePayload: Record<string, unknown> = {
          displayName,
          preferredMode,
          activeSymbol: safeSymbol,
          updatedAt: serverTimestamp(),
        };
        if (needsTrial) {
          updatePayload.accessStatus = isAdminUser ? 'approved' : 'trial';
          updatePayload.trialStartedAt = serverTimestamp();
        }
        if (needsCreatedAt) {
          updatePayload.createdAt = serverTimestamp();
        }
        await updateDoc(userRef, updatePayload);
      } else {
        await updateDoc(userRef, {
          displayName,
          preferredMode,
          activeSymbol: safeSymbol,
          updatedAt: serverTimestamp(),
        });
      }

      const freshSnap = await getDoc(userRef);
      if (freshSnap.exists()) {
        resolvedRecord = parseAccessRecord(
          user.uid,
          freshSnap.data() as Record<string, unknown>,
          isAdminUser
        );
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  if (user.email) {
    try {
      const privRef = doc(db, 'users', user.uid, 'private', 'info');
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        await setDoc(privRef, {
          uid: user.uid,
          email: user.email.slice(0, 200),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privRef, {
          email: user.email.slice(0, 200),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }

  return resolvedRecord;
}

export function subscribeClientAccess(
  user: User,
  onAccess: (record: ClientAccessRecord) => void,
  onErr?: (err: Error) => void
): Unsubscribe {
  const userPath = `users/${user.uid}`;
  let isAdminUser = user.email?.toLowerCase() === ADMIN_EMAIL;
  void checkIsAdminUser(user.uid, user.email).then((res) => {
    isAdminUser = res;
  });

  return onSnapshot(
    doc(db, 'users', user.uid),
    (snap) => {
      if (!snap.exists()) return;
      onAccess(parseAccessRecord(user.uid, snap.data() as Record<string, unknown>, isAdminUser));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, userPath);
      } catch (wrapped) {
        onErr?.(wrapped as Error);
      }
    }
  );
}

export async function refreshClientAccessFromServer(
  user: User
): Promise<ClientAccessRecord | null> {
  const userPath = `users/${user.uid}`;
  const isAdminUser = await checkIsAdminUser(user.uid, user.email);
  try {
    const snap = await getDocFromServer(doc(db, 'users', user.uid));
    if (!snap.exists()) return null;
    return parseAccessRecord(user.uid, snap.data() as Record<string, unknown>, isAdminUser);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }
}

export function subscribeAllClientsForAdmin(
  onList: (clients: ClientAccessRecord[]) => void,
  onErr?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'users'), orderBy('updatedAt', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const clients = snapshot.docs.map((d) =>
        parseAccessRecord(d.id, d.data() as Record<string, unknown>, false)
      );
      onList(clients);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'users');
      } catch (wrapped) {
        onErr?.(wrapped as Error);
      }
    }
  );
}

export async function adminSetClientAccess(
  targetUid: string,
  nextStatus: ClientAccessStatus
): Promise<void> {
  const targetPath = `users/${targetUid}`;
  try {
    const ref = doc(db, 'users', targetUid);
    if (nextStatus === 'approved') {
      await updateDoc(ref, {
        accessStatus: 'approved',
        accessApprovedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (nextStatus === 'trial') {
      await updateDoc(ref, {
        accessStatus: 'trial',
        trialStartedAt: serverTimestamp(),
        accessApprovedAt: null,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        accessStatus: 'blocked',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, targetPath);
  }
}

export async function loadClientRobotConfig(uid: string): Promise<Partial<ForexRobotConfig> | null> {
  const cfgPath = `users/${uid}/robotConfig/main`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'robotConfig', 'main'));
    if (!snap.exists()) return null;
    const raw = snap.data();
    return {
      forexOptionId: raw.forexOptionId,
      symbol: raw.symbol,
      stakeUsd: Number(raw.stakeUsd),
      multiplierValue: Number(raw.multiplierValue),
      durationTicks: Number(raw.durationTicks),
      takeProfitPct: Number(raw.takeProfitPct),
      stopLossPct: Number(raw.stopLossPct),
      autoRunning: Boolean(raw.autoRunning),
      activeIntelligenceIds: Array.isArray(raw.activeIntelligenceIds)
        ? (raw.activeIntelligenceIds as IntelligenceId[])
        : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, cfgPath);
  }
}

export async function saveClientRobotConfig(
  uid: string,
  cfg: ForexRobotConfig
): Promise<void> {
  const cfgPath = `users/${uid}/robotConfig/main`;
  const ref = doc(db, 'users', uid, 'robotConfig', 'main');
  const payload = {
    forexOptionId: cfg.forexOptionId,
    symbol: /^[a-zA-Z0-9_\-]{2,32}$/.test(cfg.symbol) ? cfg.symbol : 'R_100',
    stakeUsd: Math.min(50000, Math.max(0.35, Number(cfg.stakeUsd || 5))),
    multiplierValue: Math.min(1000, Math.max(10, Math.round(cfg.multiplierValue || 100))),
    durationTicks: Math.min(100, Math.max(1, Math.round(cfg.durationTicks || 10))),
    takeProfitPct: Math.min(500, Math.max(0.5, Number(cfg.takeProfitPct || 12))),
    stopLossPct: Math.min(100, Math.max(0.5, Number(cfg.stopLossPct || 10))),
    autoRunning: Boolean(cfg.autoRunning),
    activeIntelligenceIds: (cfg.activeIntelligenceIds || []).slice(0, 16),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        ...payload,
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, cfgPath);
  }
}

export async function persistTradeOperation(
  uid: string,
  op: TradeOperationRecord
): Promise<void> {
  const safeId = op.id.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  const opPath = `users/${uid}/operations/${safeId}`;
  const ref = doc(db, 'users', uid, 'operations', safeId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return;

    const payload: Record<string, unknown> = {
      id: safeId,
      uid,
      symbol: op.symbol.slice(0, 32),
      forexOptionId: op.forexOptionId.slice(0, 64),
      forexOptionName: op.forexOptionName.slice(0, 100),
      direction: op.direction,
      stakeUsd: Math.min(50000, Math.max(0.35, Number(op.stakeUsd || 1))),
      entryPrice: Number(op.entryPrice || 0),
      exitPrice: Number(op.exitPrice || 0),
      pnlUsd: Number(op.pnlUsd ?? op.pnl ?? 0),
      outcome: op.outcome,
      exitReason: (op.exitReason || 'Operação concluída').slice(0, 240),
      activeIntelligences: (op.activeIntelligences || []).slice(0, 16),
      accountMode: op.accountMode,
      isRealDerivContract: Boolean(op.isRealDerivContract),
      entryAt: Number(op.entryAt || op.timestamp || Date.now()),
      exitAt: Number(op.exitAt || op.timestamp || Date.now()),
      createdAt: serverTimestamp(),
    };
    if (typeof op.contractId === 'number' && Number.isFinite(op.contractId)) {
      payload.contractId = op.contractId;
    }

    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, opPath);
  }
}

export function subscribeClientOperations(
  uid: string,
  onData: (ops: TradeOperationRecord[]) => void,
  onErr?: (err: Error) => void
): Unsubscribe {
  const colPath = `users/${uid}/operations`;
  const q = query(
    collection(db, 'users', uid, 'operations'),
    orderBy('exitAt', 'desc'),
    limit(120)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: TradeOperationRecord[] = snapshot.docs.map((d) => {
        const raw = d.data();
        const pnlUsd = Number(raw.pnlUsd ?? 0);
        const exitAt = Number(raw.exitAt ?? Date.now());
        return {
          id: String(raw.id || d.id),
          symbol: String(raw.symbol || ''),
          forexOptionId: raw.forexOptionId,
          forexOptionName: String(raw.forexOptionName || ''),
          direction: raw.direction === 'PUT' ? 'PUT' : 'CALL',
          stakeUsd: Number(raw.stakeUsd ?? 0),
          entryPrice: Number(raw.entryPrice ?? 0),
          exitPrice: Number(raw.exitPrice ?? 0),
          pnlUsd,
          pnl: pnlUsd,
          outcome: raw.outcome === 'win' ? 'win' : 'loss',
          exitReason: String(raw.exitReason || ''),
          activeIntelligences: Array.isArray(raw.activeIntelligences)
            ? raw.activeIntelligences.map(String)
            : [],
          accountMode: raw.accountMode === 'real' ? 'real' : 'demo',
          isRealDerivContract: Boolean(raw.isRealDerivContract),
          contractId: typeof raw.contractId === 'number' ? raw.contractId : undefined,
          entryAt: Number(raw.entryAt ?? exitAt),
          exitAt,
          timestamp: exitAt,
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        onErr?.(wrapped as Error);
      }
    }
  );
}

export async function clearClientOperations(uid: string): Promise<void> {
  const colPath = `users/${uid}/operations`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'operations'));
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, colPath);
  }
}
